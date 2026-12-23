import { createHash, randomBytes } from "node:crypto"
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore"
import { hashSecret, newToken, secretMatches } from "../api/tokens"
import type { McpGrant } from "../mcp/scope"
import { ACCESS_TTL_MS, CODE_TTL_MS, MAX_CLIENTS, MAX_GRANTS_PER_USER, OAUTH_SCOPES, REFRESH_IDLE_MS, REQUEST_TTL_MS, type OAuthScope } from "./config"
import { cleanName, parseRefresh, pkceMatches, redirectMatches, validChallenge, validRedirectUri, withParams } from "./pure"

// ── The OAuth flow, against Firestore ─────────────────────────────────────────
// oauthClients/{id}      apps that registered themselves (public clients)
// oauthRequests/{id}     a sign-in waiting for the person to approve it
// oauthCodes/{hash}      a one-time code, swapped for tokens
// oauthGrants/{id}       "this app is connected": the refresh token, its scopes and limits
// apiTokens/{id}         the short-lived access tokens, with oauthGrantId set
// None of these are readable from the app (no security rule matches them).
// Settings reads and revokes connected apps through callables.

export class OAuthError extends Error {
  constructor(public error: string, message: string, public status = 400) { super(message) }
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex")
const rand = (n = 24) => randomBytes(n).toString("base64url")
const asDate = (ms: number) => Timestamp.fromMillis(ms)

export interface ClientDoc { name: string, redirectUris: string[], createdAt: Timestamp }
export interface Choices { scopes: OAuthScope[], mcp: Omit<McpGrant, "enabled"> }

// ── Registration (RFC 7591) ──

export async function registerClient(db: Firestore, body: Record<string, unknown>) {
  const uris = body.redirect_uris
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every(validRedirectUri)) {
    throw new OAuthError("invalid_redirect_uri", "Send 1 to 5 redirect_uris. They must be https, or http on localhost")
  }
  if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== "none") throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method none) are supported")
  const count = (await db.collection("oauthClients").count().get()).data().count
  if (count >= MAX_CLIENTS) throw new OAuthError("temporarily_unavailable", "Too many registered apps right now. Try again later", 503)
  const clientId = `c_${rand(18)}`
  const name = cleanName(body.client_name)
  await db.doc(`oauthClients/${clientId}`).set({ name, redirectUris: [...new Set(uris as string[])], createdAt: Timestamp.now() } satisfies ClientDoc)
  return {
    client_id: clientId, client_name: name, redirect_uris: [...new Set(uris as string[])],
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(Date.now() / 1000)
  }
}

async function client(db: Firestore, id: unknown): Promise<ClientDoc & { id: string }> {
  if (typeof id !== "string" || !/^c_[\w-]{10,40}$/.test(id)) throw new OAuthError("invalid_client", "Unknown client_id", 401)
  const s = await db.doc(`oauthClients/${id}`).get()
  if (!s.exists) throw new OAuthError("invalid_client", "Unknown client_id", 401)
  return { id, ...(s.data() as ClientDoc) }
}

// ── The request: /authorize starts it, the person approves it in the app ──

export interface AuthorizeParams { client_id?: unknown, redirect_uri?: unknown, response_type?: unknown, code_challenge?: unknown, code_challenge_method?: unknown, state?: unknown, scope?: unknown, resource?: unknown }

/** Checks the request and stores it. Throws a plain OAuthError for problems we must NOT redirect back for (bad client or redirect address) */
export async function startAuthorize(db: Firestore, p: AuthorizeParams, mcpUrl: string): Promise<{ requestId: string } | { redirectError: { redirectUri: string, error: string, description: string, state?: string } }> {
  const c = await client(db, p.client_id)
  if (typeof p.redirect_uri !== "string" || !redirectMatches(c.redirectUris, p.redirect_uri)) throw new OAuthError("invalid_request", "That redirect_uri isn't registered for this client")
  const redirectUri = p.redirect_uri
  const state = typeof p.state === "string" ? p.state.slice(0, 500) : undefined
  const bounce = (error: string, description: string) => ({ redirectError: { redirectUri, error, description, state } })
  if (p.response_type !== "code") return bounce("unsupported_response_type", "Only response_type=code is supported")
  if (p.code_challenge_method !== "S256" || !validChallenge(p.code_challenge)) return bounce("invalid_request", "PKCE with code_challenge_method=S256 is required")
  if (p.resource !== undefined && (typeof p.resource !== "string" || p.resource.replace(/\/$/, "") !== mcpUrl.replace(/\/$/, ""))) return bounce("invalid_target", "That resource isn't this server")
  const asked = typeof p.scope === "string" ? p.scope.split(/\s+/).filter(Boolean) : []
  if (asked.some((s) => !(OAUTH_SCOPES as readonly string[]).includes(s))) return bounce("invalid_scope", `Supported scopes: ${OAUTH_SCOPES.join(", ")}`)
  const requestId = rand(24)
  await db.doc(`oauthRequests/${requestId}`).set({
    clientId: c.id, redirectUri, state: state ?? null, codeChallenge: p.code_challenge, scopes: asked, expireAt: asDate(Date.now() + REQUEST_TTL_MS)
  })
  return { requestId }
}

async function liveRequest(db: Firestore, id: unknown) {
  if (typeof id !== "string" || !/^[\w-]{20,60}$/.test(id)) throw new OAuthError("invalid_request", "That sign-in link isn't valid", 404)
  const ref = db.doc(`oauthRequests/${id}`)
  const s = await ref.get()
  const d = s.data()
  if (!d || (d.expireAt as Timestamp).toMillis() < Date.now()) throw new OAuthError("invalid_request", "That sign-in link has expired. Start again from the app", 404)
  return { ref, d }
}

/** What the consent screen shows */
export async function describeRequest(db: Firestore, id: unknown) {
  const { d } = await liveRequest(db, id)
  const c = await client(db, d.clientId)
  return { clientName: c.name, redirectHost: new URL(d.redirectUri).host, scopes: d.scopes as string[] }
}

/** The person said yes: make the one-time code and say where to send them */
export async function approve(db: Firestore, uid: string, id: unknown, choices: Choices): Promise<{ redirectTo: string }> {
  const scopes = [...new Set(choices.scopes)].filter((s) => (OAUTH_SCOPES as readonly string[]).includes(s))
  if (!scopes.length) throw new OAuthError("invalid_request", "Choose at least one permission")
  const live = (await db.collection("oauthGrants").where("uid", "==", uid).where("revokedAt", "==", null).count().get()).data().count
  if (live >= MAX_GRANTS_PER_USER) throw new OAuthError("invalid_request", `You can have up to ${MAX_GRANTS_PER_USER} connected apps. Disconnect one first`)
  const code = rand(32)
  const redirectTo = await db.runTransaction(async (tx) => {
    const ref = db.doc(`oauthRequests/${String(id)}`)
    const s = await tx.get(ref)
    const d = s.data()
    if (!d || (d.expireAt as Timestamp).toMillis() < Date.now()) throw new OAuthError("invalid_request", "That sign-in link has expired. Start again from the app", 404)
    tx.delete(ref)
    tx.set(db.doc(`oauthCodes/${sha(code)}`), {
      clientId: d.clientId, uid, redirectUri: d.redirectUri, codeChallenge: d.codeChallenge, scopes, mcp: choices.mcp, used: false, grantId: null,
      expireAt: asDate(Date.now() + CODE_TTL_MS)
    })
    return withParams(d.redirectUri, { code, state: d.state ?? undefined })
  })
  return { redirectTo }
}

export async function deny(db: Firestore, id: unknown): Promise<{ redirectTo: string }> {
  const { ref, d } = await liveRequest(db, id)
  await ref.delete()
  return { redirectTo: withParams(d.redirectUri, { error: "access_denied", state: d.state ?? undefined }) }
}

// ── Tokens ──

/** Makes an access token (a normal API token that expires) for a grant */
function accessTokenDoc(uid: string, grantId: string, clientName: string, scopes: string[], mcp: Omit<McpGrant, "enabled">) {
  const t = newToken()
  const expires = Date.now() + ACCESS_TTL_MS
  return {
    id: t.id, token: t.token, expires,
    doc: {
      uid, name: `${clientName} (connected app)`, scopes, hash: hashSecret(t.secret), prefix: t.token.slice(0, 12),
      createdAt: FieldValue.serverTimestamp(), lastUsedAt: null, revokedAt: null, oauthGrantId: grantId,
      expiresAt: asDate(expires), mcp: { enabled: true, ...mcp }
    }
  }
}

const tokenResponse = (access: string, refresh: string, scopes: string[]) => ({
  access_token: access, token_type: "Bearer", expires_in: Math.floor(ACCESS_TTL_MS / 1000), refresh_token: refresh, scope: scopes.join(" ")
})

export async function exchangeCode(db: Firestore, p: { code?: unknown, client_id?: unknown, redirect_uri?: unknown, code_verifier?: unknown, resource?: unknown }, mcpUrl: string) {
  const c = await client(db, p.client_id)
  if (typeof p.code !== "string" || typeof p.code_verifier !== "string") throw new OAuthError("invalid_request", "code and code_verifier are required")
  if (p.resource !== undefined && (typeof p.resource !== "string" || p.resource.replace(/\/$/, "") !== mcpUrl.replace(/\/$/, ""))) throw new OAuthError("invalid_target", "That resource isn't this server")
  const ref = db.doc(`oauthCodes/${sha(p.code)}`)
  // Letters and digits only, so the id can be told apart from the secret in ntr_<id>_<secret>
  const grantId = `g_${rand(12).replace(/[-_]/g, "x")}`
  const refreshSecret = rand(32)
  let out: ReturnType<typeof tokenResponse> | null = null
  let replayOf: string | null = null
  await db.runTransaction(async (tx) => {
    out = null; replayOf = null
    const s = await tx.get(ref)
    const d = s.data()
    if (!d || (d.expireAt as Timestamp).toMillis() < Date.now()) throw new OAuthError("invalid_grant", "That code is invalid or has expired")
    if (d.used) { replayOf = d.grantId as string | null; return }
    if (d.clientId !== c.id || d.redirectUri !== p.redirect_uri) throw new OAuthError("invalid_grant", "That code was issued to a different client or redirect_uri")
    if (!pkceMatches(p.code_verifier as string, d.codeChallenge)) throw new OAuthError("invalid_grant", "The code_verifier doesn't match")
    const at = accessTokenDoc(d.uid, grantId, c.name, d.scopes, d.mcp)
    tx.update(ref, { used: true, grantId })
    tx.set(db.doc(`oauthGrants/${grantId}`), {
      uid: d.uid, clientId: c.id, clientName: c.name, redirectHost: new URL(d.redirectUri).host, scopes: d.scopes, mcp: d.mcp,
      hash: hashSecret(refreshSecret), prevHash: null, accessTokenId: at.id, createdAt: FieldValue.serverTimestamp(), lastUsedAt: Timestamp.now(), revokedAt: null
    })
    tx.set(db.doc(`apiTokens/${at.id}`), at.doc)
    out = tokenResponse(at.token, `ntr_${grantId}_${refreshSecret}`, d.scopes)
  })
  // A code used twice means someone has a copy: sign out whatever it made
  if (replayOf) { await revokeGrant(db, replayOf); throw new OAuthError("invalid_grant", "That code was already used") }
  if (replayOf === null && !out) throw new OAuthError("invalid_grant", "That code was already used")
  return out!
}


export async function refresh(db: Firestore, p: { refresh_token?: unknown, client_id?: unknown }) {
  const c = await client(db, p.client_id)
  const parsed = parseRefresh(p.refresh_token)
  if (!parsed) throw new OAuthError("invalid_grant", "That refresh token isn't valid")
  const ref = db.doc(`oauthGrants/${parsed.grantId}`)
  const newSecret = rand(32)
  let out: ReturnType<typeof tokenResponse> | null = null
  let stolen = false
  await db.runTransaction(async (tx) => {
    out = null; stolen = false
    const s = await tx.get(ref)
    const g = s.data()
    if (!g || g.revokedAt || g.clientId !== c.id) throw new OAuthError("invalid_grant", "That refresh token isn't valid")
    if ((g.lastUsedAt as Timestamp).toMillis() + REFRESH_IDLE_MS < Date.now()) throw new OAuthError("invalid_grant", "That connection has expired. Connect again")
    if (!secretMatches(parsed.secret, g.hash)) {
      // The previous token turning up again means two parties hold it
      if (g.prevHash && secretMatches(parsed.secret, g.prevHash)) { stolen = true; return }
      throw new OAuthError("invalid_grant", "That refresh token isn't valid")
    }
    const at = accessTokenDoc(g.uid, parsed.grantId, g.clientName, g.scopes, g.mcp)
    tx.update(db.doc(`apiTokens/${g.accessTokenId}`), { revokedAt: FieldValue.serverTimestamp() })
    tx.set(db.doc(`apiTokens/${at.id}`), at.doc)
    tx.update(ref, { hash: hashSecret(newSecret), prevHash: g.hash, accessTokenId: at.id, lastUsedAt: Timestamp.now() })
    out = tokenResponse(at.token, `ntr_${parsed.grantId}_${newSecret}`, g.scopes)
  })
  if (stolen) { await revokeGrant(db, parsed.grantId); throw new OAuthError("invalid_grant", "That refresh token was already used. The connection has been signed out") }
  return out!
}

/** Signs an app out: the grant and every access token it made stop working at once */
export async function revokeGrant(db: Firestore, grantId: string) {
  const ref = db.doc(`oauthGrants/${grantId}`)
  const current = (await ref.get()).data()
  await ref.set({ revokedAt: FieldValue.serverTimestamp() }, { merge: true })
  // The current access token directly, then anything else the grant made. (The MCP server also checks the grant itself, so this is belt and braces)
  if (current?.accessTokenId) await db.doc(`apiTokens/${current.accessTokenId}`).set({ revokedAt: FieldValue.serverTimestamp() }, { merge: true })
  const live = await db.collection("apiTokens").where("oauthGrantId", "==", grantId).where("revokedAt", "==", null).get()
  await Promise.all(live.docs.map((d) => d.ref.update({ revokedAt: FieldValue.serverTimestamp() })))
}

/** RFC 7009. Whatever is sent, the answer is the same, so it can't be used to test tokens */
export async function revokeToken(db: Firestore, raw: unknown) {
  const r = parseRefresh(raw)
  if (r) {
    const g = (await db.doc(`oauthGrants/${r.grantId}`).get()).data()
    if (g && (secretMatches(r.secret, g.hash) || (g.prevHash && secretMatches(r.secret, g.prevHash)))) await revokeGrant(db, r.grantId)
    return
  }
  const m = /^nts_([A-Za-z0-9]{8,32})_([A-Za-z0-9_-]{40,60})$/.exec(typeof raw === "string" ? raw : "")
  if (!m) return
  const t = (await db.doc(`apiTokens/${m[1]}`).get()).data()
  if (t?.oauthGrantId && secretMatches(m[2], t.hash)) await revokeGrant(db, t.oauthGrantId)
}

// ── Connected apps (Settings) ──

export async function listGrants(db: Firestore, uid: string) {
  const snap = await db.collection("oauthGrants").where("uid", "==", uid).where("revokedAt", "==", null).get()
  const ms = (t: unknown) => (t && typeof (t as Timestamp).toMillis === "function" ? (t as Timestamp).toMillis() : null)
  return snap.docs.map((d) => {
    const g = d.data()
    return { id: d.id, name: g.clientName as string, host: g.redirectHost as string, scopes: g.scopes as string[], mcp: g.mcp as Omit<McpGrant, "enabled">, createdAt: ms(g.createdAt), lastUsedAt: ms(g.lastUsedAt) }
  }).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
}

export async function revokeOwnGrant(db: Firestore, uid: string, grantId: unknown) {
  if (typeof grantId !== "string") throw new OAuthError("invalid_request", "Say which app")
  const g = (await db.doc(`oauthGrants/${grantId}`).get()).data()
  if (!g || g.uid !== uid) throw new OAuthError("invalid_request", "That app isn't connected", 404)
  await revokeGrant(db, grantId)
}

