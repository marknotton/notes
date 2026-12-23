import express, { type NextFunction, type Request, type Response } from "express"
import { FieldValue, type Firestore } from "firebase-admin/firestore"
import { createMcpHandler } from "@modelcontextprotocol/server"
import { originValidation, toNodeHandler } from "@modelcontextprotocol/node"
import { NotesCache } from "../api/cache"
import { RateLimiter } from "../api/ratelimit"
import { bearer, parseToken, secretMatches, type TokenDoc } from "../api/tokens"
import { MCP_URL, OAUTH_ISSUER, OAUTH_SCOPES } from "../oauth/config"
import { allowedOriginHosts } from "./origin"
import { grantFrom, type McpGrant } from "./scope"
import { buildServer, type Who } from "./tools"

// ── The MCP endpoint ──────────────────────────────────────────────────────────
// POST only, one JSON-RPC message per request, no sessions. In order:
//   1. Origin check (browsers only: other clients send no Origin)
//   2. API token, which must have been made with "Allow AI agents"
//   3. Rate limits
//   4. The official SDK's handler, which speaks the protocol
// See docs/MCP.md.

type TokenDocMcp = TokenDoc & { mcp?: McpGrant }

const rpcError = (res: Response, status: number, code: number, message: string) => {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null })
}

export function createMcpApp(db: Firestore, opts: { originHosts?: string[], perMinute?: number, writesPerMinute?: number, publicUrl?: string, issuer?: string } = {}) {
  const app = express()
  const cache = new NotesCache(db)
  const limiter = new RateLimiter(opts.perMinute ?? 60)
  const badTokens = new RateLimiter(20)
  const writes = new RateLimiter(opts.writesPerMinute ?? 20)
  app.disable("x-powered-by")
  app.set("trust proxy", true)

  const publicUrl = opts.publicUrl ?? MCP_URL()
  const issuer = opts.issuer ?? OAUTH_ISSUER()
  const metadataUrl = `${publicUrl}/.well-known/oauth-protected-resource`
  const challenge = `Bearer resource_metadata="${metadataUrl}"`

  const handler = createMcpHandler((ctx) => buildServer({ db, cache, writes }, ctx.authInfo?.extra as unknown as Who), { legacy: "stateless", responseMode: "json" })
  const node = toNodeHandler(handler)
  const origin = originValidation(opts.originHosts ?? allowedOriginHosts())

  // Tells an agent where to sign in (RFC 9728). Public: it only names the OAuth server
  app.get("/.well-known/oauth-protected-resource", (_req: Request, res: Response) => {
    res.setHeader("Access-Control-Allow-Origin", "*")
    res.json({ resource: publicUrl, authorization_servers: [issuer], scopes_supported: [...OAUTH_SCOPES], bearer_methods_supported: ["header"] })
  })

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.on("finish", () => {
      const who = (req as Request & { mcpToken?: string }).mcpToken ?? null
      console.log(JSON.stringify({ mcp: true, method: req.header("mcp-method") ?? (req.body as { method?: string } | undefined)?.method ?? null, protocol: req.header("mcp-protocol-version") ?? null, status: res.statusCode, token: who }))
    })
    next()
  })

  // Nothing here streams, so only POST is served
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); res.status(405).end(); return }
    next()
  })

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!origin(req, res)) { console.warn(JSON.stringify({ mcp: true, rejectedOrigin: String(req.header("origin")).slice(0, 200) })); return }
    next()
  })

  app.use(async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = parseToken(bearer(req.header("authorization")))
      const ip = req.ip ?? "unknown"
      if (!parsed) {
        const wait = badTokens.take(ip)
        if (wait) { res.setHeader("Retry-After", String(wait)); return rpcError(res, 429, -32000, "Too many requests with a missing or invalid token") }
        res.setHeader("WWW-Authenticate", challenge)
        return rpcError(res, 401, -32001, "Send your API token as: Authorization: Bearer nts_…")
      }
      const snap = await db.doc(`apiTokens/${parsed.id}`).get()
      const t = snap.data() as TokenDocMcp | undefined
      const expired = !!t?.expiresAt && t.expiresAt.toMillis() < Date.now()
      if (!t || t.revokedAt || expired || !secretMatches(parsed.secret, t.hash)) {
        const wait = badTokens.take(ip)
        if (wait) res.setHeader("Retry-After", String(wait))
        res.setHeader("WWW-Authenticate", challenge)
        return rpcError(res, 401, -32001, "That token isn't valid, or it was revoked")
      }
      // A connected app's token is only good while its connection is, and only the newest one the connection made
      if (t.oauthGrantId) {
        const g = (await db.doc(`oauthGrants/${t.oauthGrantId}`).get()).data()
        if (!g || g.revokedAt || g.accessTokenId !== parsed.id) {
          res.setHeader("WWW-Authenticate", challenge)
          return rpcError(res, 401, -32001, "That connection was ended or the token was replaced")
        }
      }
      const grant = grantFrom(t.mcp)
      if (!grant) return rpcError(res, 403, -32002, "This token wasn't made for AI agents. Create a new one in Settings > API and tick “Allow AI agents”")
      const wait = limiter.take(parsed.id)
      if (wait) { res.setHeader("Retry-After", String(wait)); return rpcError(res, 429, -32000, `Slow down: up to ${opts.perMinute ?? 60} requests a minute. Try again in ${wait}s`) }
      const who: Who = {
        uid: t.uid, tokenId: parsed.id, tokenName: t.name, scopes: t.scopes, grant,
        userAgent: req.header("user-agent") ?? null, protocolVersion: req.header("mcp-protocol-version") ?? null
      }
      ;(req as Request & { auth: unknown, mcpToken: string }).auth = { token: "", clientId: parsed.id, scopes: t.scopes, extra: who }
      ;(req as Request & { mcpToken: string }).mcpToken = parsed.id
      if (!t.lastUsedAt || Date.now() - t.lastUsedAt.toMillis() > 3_600_000) void snap.ref.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => {})
      next()
    } catch (e) { next(e) }
  })

  app.use(express.json({ limit: "256kb" }))

  app.post(/.*/, (req: Request, res: Response) => {
    // One message per request: a batch would let a single call dodge the limits
    if (Array.isArray(req.body)) return rpcError(res, 400, -32600, "Send one JSON-RPC message per request")
    void node(req, res, req.body)
  })

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as { type?: string }
    if (e?.type === "entity.too.large") return rpcError(res, 413, -32600, "Requests can be up to 256 KB")
    if (e?.type === "entity.parse.failed") return rpcError(res, 400, -32700, "The request body isn't valid JSON")
    console.error("mcp request failed", (err as Error)?.message)
    rpcError(res, 500, -32603, "Something went wrong on our side")
  })

  return { app, cache }
}
