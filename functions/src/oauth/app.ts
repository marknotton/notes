import express, { type NextFunction, type Request, type Response } from "express"
import type { Firestore } from "firebase-admin/firestore"
import { RateLimiter } from "../api/ratelimit"
import { MCP_URL, OAUTH_ISSUER, OAUTH_SCOPES, WEB_URL } from "./config"
import { OAuthError, exchangeCode, refresh, registerClient, revokeToken, startAuthorize } from "./core"
import { withParams } from "./pure"

// ── The OAuth endpoints ───────────────────────────────────────────────────────
// Served at https://europe-west2-<project>.cloudfunctions.net/oauth/…
// Clients find them through the MCP server's /.well-known/oauth-protected-resource.
// Cloud Functions can't serve the usual /.well-known path on the root of the host,
// so the metadata is under this address, which clients also try (RFC 8414 §3 and
// OpenID Connect discovery, "appended" form).

export function createOAuthApp(db: Firestore, opts: { issuer?: string, mcpUrl?: string, webUrl?: string, registrations?: number } = {}) {
  const issuer = opts.issuer ?? OAUTH_ISSUER()
  const mcpUrl = opts.mcpUrl ?? MCP_URL()
  const webUrl = opts.webUrl ?? WEB_URL
  const app = express()
  app.disable("x-powered-by")
  app.set("trust proxy", true)
  const registrations = new RateLimiter(opts.registrations ?? 10) // 10 a minute per address
  const tokenLimit = new RateLimiter(60)
  const authLimit = new RateLimiter(60)

  // Public clients with no cookies: any website may call these, and none can do anything without a code or token
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Access-Control-Allow-Origin", "*")
    res.setHeader("Access-Control-Allow-Headers", "content-type, authorization")
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    res.setHeader("Cache-Control", "no-store")
    if (req.method === "OPTIONS") { res.status(204).end(); return }
    next()
  })
  app.use(express.urlencoded({ extended: false, limit: "16kb" }))
  app.use(express.json({ limit: "16kb" }))

  const metadata = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    revocation_endpoint: `${issuer}/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...OAUTH_SCOPES],
    resource_indicators_supported: true
  }
  // Some clients only try the OpenID Connect form and may check it for the OIDC fields. Notes doesn't issue ID tokens
  // (there are no keys to publish), so those fields are there only to make the document well formed
  const oidc = { ...metadata, jwks_uri: `${issuer}/jwks`, subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], response_modes_supported: ["query"], revocation_endpoint_auth_methods_supported: ["none"] }
  app.get("/.well-known/oauth-authorization-server", (_req, res) => { res.json(metadata) })
  app.get("/.well-known/openid-configuration", (_req, res) => { res.json(oidc) })
  app.get("/jwks", (_req, res) => { res.json({ keys: [] }) })

  const wait = (res: Response, limiter: RateLimiter, key: string) => {
    const s = limiter.take(key)
    if (s) { res.setHeader("Retry-After", String(s)); throw new OAuthError("temporarily_unavailable", "Too many requests. Try again shortly", 429) }
  }
  const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next) }

  app.post("/register", h(async (req, res) => {
    wait(res, registrations, req.ip ?? "unknown")
    res.status(201).json(await registerClient(db, (req.body ?? {}) as Record<string, unknown>))
  }))

  app.get("/authorize", h(async (req, res) => {
    wait(res, authLimit, req.ip ?? "unknown")
    const r = await startAuthorize(db, req.query as Record<string, unknown>, mcpUrl)
    if ("redirectError" in r) {
      const e = r.redirectError
      res.redirect(302, withParams(e.redirectUri, { error: e.error, error_description: e.description, state: e.state }))
      return
    }
    res.redirect(302, `${webUrl}/?connect=${encodeURIComponent(r.requestId)}`)
  }))

  app.post("/token", h(async (req, res) => {
    wait(res, tokenLimit, req.ip ?? "unknown")
    const b = (req.body ?? {}) as Record<string, unknown>
    if (b.grant_type === "authorization_code") { res.json(await exchangeCode(db, b, mcpUrl)); return }
    if (b.grant_type === "refresh_token") { res.json(await refresh(db, b)); return }
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token")
  }))

  app.post("/revoke", h(async (req, res) => {
    wait(res, tokenLimit, req.ip ?? "unknown")
    await revokeToken(db, (req.body as Record<string, unknown> | undefined)?.token)
    res.status(200).json({})
  }))

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof OAuthError) { res.status(err.status).json({ error: err.error, error_description: err.message }); return }
    const e = err as { type?: string }
    if (e?.type === "entity.too.large" || e?.type === "entity.parse.failed") { res.status(400).json({ error: "invalid_request", error_description: "That request body isn't valid" }); return }
    console.error("oauth request failed", (err as Error)?.message)
    res.status(500).json({ error: "server_error", error_description: "Something went wrong on our side" })
  })
  app.use((_req: Request, res: Response) => { res.status(404).json({ error: "not_found", error_description: "No such endpoint" }) })

  return { app }
}
