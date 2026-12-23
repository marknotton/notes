import { createHash } from "node:crypto"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import request from "supertest"
import { initializeApp, getApps } from "firebase-admin/app"
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore"
import { createApp } from "../api/app"
import { createMcpApp } from "../mcp/app"
import { createOAuthApp } from "./app"
import { approve, deny, describeRequest, listGrants, revokeOwnGrant } from "./core"

// The whole connect flow against the Firestore emulator, the way Claude would do it.

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run through the Firestore emulator")
if (!getApps().length) initializeApp({ projectId: "demo-notes" })
const db = getFirestore()

const ISSUER = "https://auth.example/oauth", MCP = "https://auth.example/mcp", WEB = "https://web.example"
const REDIRECT = "https://claude.ai/api/mcp/auth_callback"
const MARK = "mark"
const accept = "application/json, text/event-stream"
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "Claude", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} }
const verifier = "v".repeat(60)
const challenge = createHash("sha256").update(verifier).digest("base64url")

let oauth: ReturnType<typeof createOAuthApp>["app"]
let mcp: ReturnType<typeof createMcpApp>["app"]
let mcpCache: ReturnType<typeof createMcpApp>["cache"]
let rest: ReturnType<typeof createApp>["app"]

beforeAll(() => {
  oauth = createOAuthApp(db, { issuer: ISSUER, mcpUrl: MCP, webUrl: WEB, registrations: 1000 }).app
  ;({ app: mcp, cache: mcpCache } = createMcpApp(db, { perMinute: 1000, publicUrl: MCP, issuer: ISSUER }))
  rest = createApp(db, { perMinute: 1000 }).app
})
afterAll(async () => { await db.terminate() })
beforeEach(async () => {
  for (const c of ["oauthClients", "oauthRequests", "oauthCodes", "oauthGrants", "apiTokens", "notes", "users"]) await db.recursiveDelete(db.collection(c))
  mcpCache.clear()
  await db.doc("notes/car").set({
    ownerUid: MARK, readers: [MARK], sharedWith: [], groupIds: [], people: {}, type: "text", title: "Car", body: null, bodyText: "", items: [], labels: ["car"],
    colour: "default", pinned: false, archived: false, trashedAt: null, deletedAt: null, sensitivity: "none", cipher: null, reminderAt: null, attachments: [], links: [],
    rev: 1, recentOps: [], createdAt: 1, updatedAt: 1, updatedBy: MARK, conflictOf: null, serverUpdatedAt: FieldValue.serverTimestamp()
  })
})

const register = async (redirect = REDIRECT, name = "Claude") => (await request(oauth).post("/register").send({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none" })).body.client_id as string
const authorize = (clientId: string, extra: Record<string, string> = {}) => request(oauth).get("/authorize").query({
  client_id: clientId, redirect_uri: REDIRECT, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "xyz", scope: "notes:read notes:write", resource: MCP, ...extra
})
const requestIdOf = (loc: string) => new URL(loc).searchParams.get("connect")!
const codeOf = (loc: string) => new URL(loc).searchParams.get("code")!

/** Registers, authorises and approves, returning the code */
async function getCode(opts: { labels?: string[] | null, allowLocked?: boolean, allowShared?: boolean, scopes?: ("notes:read" | "notes:write")[] } = {}) {
  const clientId = await register()
  const a = await authorize(clientId)
  expect(a.status, a.text).toBe(302)
  expect(a.headers.location.startsWith(`${WEB}/?connect=`)).toBe(true)
  const { redirectTo } = await approve(db, MARK, requestIdOf(a.headers.location), { scopes: opts.scopes ?? ["notes:read", "notes:write"], mcp: { labels: opts.labels ?? null, allowLocked: !!opts.allowLocked, allowShared: !!opts.allowShared } })
  expect(redirectTo.startsWith(REDIRECT)).toBe(true)
  expect(new URL(redirectTo).searchParams.get("state")).toBe("xyz")
  return { clientId, code: codeOf(redirectTo) }
}
const token = (body: Record<string, string>) => request(oauth).post("/token").type("form").send(body)
const exchange = (clientId: string, code: string, v = verifier) => token({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: v, redirect_uri: REDIRECT, resource: MCP })
const mcpList = (t: string) => request(mcp).post("/").set({ accept, Authorization: `Bearer ${t}`, "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list" }).send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta } })

describe("discovery and registration", () => {
  it("tells agents where to sign in", async () => {
    const r = await request(mcp).get("/.well-known/oauth-protected-resource").expect(200)
    expect(r.body).toMatchObject({ resource: MCP, authorization_servers: [ISSUER] })
    const c = await request(mcp).post("/").send({}).expect(401)
    expect(c.headers["www-authenticate"]).toContain(`resource_metadata="${MCP}/.well-known/oauth-protected-resource"`)
    for (const p of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
      const m = await request(oauth).get(p).expect(200)
      expect(m.body).toMatchObject({ issuer: ISSUER, token_endpoint: `${ISSUER}/token`, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] })
    }
    // The OpenID form carries the fields a strict OIDC reader expects
    const o = await request(oauth).get("/.well-known/openid-configuration").expect(200)
    expect(o.body).toMatchObject({ jwks_uri: `${ISSUER}/jwks`, subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] })
    expect((await request(oauth).get("/jwks").expect(200)).body).toEqual({ keys: [] })
  })
  it("registers only safe public clients", async () => {
    const ok = await request(oauth).post("/register").send({ client_name: "Claude", redirect_uris: [REDIRECT] }).expect(201)
    expect(ok.body.client_id).toMatch(/^c_/)
    for (const body of [{ redirect_uris: ["http://evil.example/cb"] }, { redirect_uris: [] }, {}, { redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" }]) {
      expect((await request(oauth).post("/register").send(body)).status).toBe(400)
    }
  })
})

describe("authorising", () => {
  it("won't redirect to an address the client didn't register", async () => {
    const id = await register()
    const r = await authorize(id, { redirect_uri: "https://evil.example/cb" })
    expect(r.status).toBe(400)
    expect(r.headers.location).toBeUndefined()
    expect((await authorize("c_unknown000000000", {})).status).toBe(401)
  })
  it("sends bad requests back to the client with an error", async () => {
    const id = await register()
    for (const [extra, error] of [[{ code_challenge_method: "plain" }, "invalid_request"], [{ response_type: "token" }, "unsupported_response_type"], [{ scope: "admin" }, "invalid_scope"], [{ resource: "https://other.example" }, "invalid_target"]] as const) {
      const r = await authorize(id, extra)
      expect(r.status).toBe(302)
      expect(new URL(r.headers.location).searchParams.get("error")).toBe(error)
      expect(new URL(r.headers.location).searchParams.get("state")).toBe("xyz")
    }
  })
  it("shows who is asking, and can be refused", async () => {
    const id = await register(REDIRECT, "Claude <script>")
    const a = await authorize(id)
    const info = await describeRequest(db, requestIdOf(a.headers.location))
    expect(info).toMatchObject({ redirectHost: "claude.ai" })
    expect(info.clientName).not.toMatch(/[<>]/)
    const d = await deny(db, requestIdOf(a.headers.location))
    expect(new URL(d.redirectTo).searchParams.get("error")).toBe("access_denied")
    await expect(describeRequest(db, requestIdOf(a.headers.location))).rejects.toThrow(/expired|valid/)
  })
  it("refuses an expired request, and one that's used twice", async () => {
    const id = await register()
    const a = await authorize(id)
    const rid = requestIdOf(a.headers.location)
    await approve(db, MARK, rid, { scopes: ["notes:read"], mcp: { labels: null, allowLocked: false, allowShared: false } })
    await expect(approve(db, MARK, rid, { scopes: ["notes:read"], mcp: { labels: null, allowLocked: false, allowShared: false } })).rejects.toThrow()
    const b = await authorize(id)
    await db.doc(`oauthRequests/${requestIdOf(b.headers.location)}`).update({ expireAt: Timestamp.fromMillis(Date.now() - 1000) })
    await expect(approve(db, MARK, requestIdOf(b.headers.location), { scopes: ["notes:read"], mcp: { labels: null, allowLocked: false, allowShared: false } })).rejects.toThrow()
  })
})

describe("getting tokens", () => {
  it("swaps a code for tokens that work with the MCP server, as approved", async () => {
    const { clientId, code } = await getCode({ labels: ["car"] })
    const t = await exchange(clientId, code)
    expect(t.status, t.text).toBe(200)
    expect(t.body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "notes:read notes:write" })
    expect(t.body.refresh_token).toMatch(/^ntr_/)
    const list = await mcpList(t.body.access_token)
    expect(list.status).toBe(200)
    expect(list.body.result.tools.length).toBe(11)
    // The label limit chosen on the approval screen applies
    const call = await request(mcp).post("/").set({ accept, Authorization: `Bearer ${t.body.access_token}`, "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "list_labels" })
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_labels", arguments: {}, _meta: meta } })
    expect(JSON.parse(call.body.result.content[0].text).data.restrictedTo).toEqual(["car"])
  })
  it("gives only the scopes approved", async () => {
    const { clientId, code } = await getCode({ scopes: ["notes:read"] })
    const t = await exchange(clientId, code)
    expect(t.body.scope).toBe("notes:read")
    expect((await mcpList(t.body.access_token)).body.result.tools.map((x: { name: string }) => x.name)).toEqual(["search_notes", "get_note", "list_labels"])
  })
  it("checks the PKCE verifier, client and redirect address", async () => {
    const { clientId, code } = await getCode()
    expect((await exchange(clientId, code, "w".repeat(60))).body.error).toBe("invalid_grant")
    const other = await register()
    expect((await exchange(other, code)).body.error).toBe("invalid_grant")
    expect((await token({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: "https://claude.ai/other" })).body.error).toBe("invalid_grant")
    expect((await exchange(clientId, code)).status).toBe(200)
  })
  it("treats a reused code as theft and signs the connection out", async () => {
    const { clientId, code } = await getCode()
    const first = await exchange(clientId, code)
    expect((await mcpList(first.body.access_token)).status).toBe(200)
    const again = await exchange(clientId, code)
    expect(again.status).toBe(400)
    expect((await mcpList(first.body.access_token)).status).toBe(401)
    expect((await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: first.body.refresh_token })).body.error).toBe("invalid_grant")
  })
  it("refuses expired codes and unknown grant types", async () => {
    const { clientId, code } = await getCode()
    const [c] = (await db.collection("oauthCodes").get()).docs
    await c.ref.update({ expireAt: Timestamp.fromMillis(Date.now() - 1000) })
    expect((await exchange(clientId, code)).body.error).toBe("invalid_grant")
    expect((await token({ grant_type: "password", client_id: clientId })).body.error).toBe("unsupported_grant_type")
  })
})

describe("refreshing and ending a connection", () => {
  it("rotates the refresh token and retires the old access token", async () => {
    const { clientId, code } = await getCode()
    const t1 = (await exchange(clientId, code)).body
    const t2 = (await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: t1.refresh_token })).body
    expect(t2.access_token).toMatch(/^nts_/)
    expect(t2.access_token).not.toBe(t1.access_token)
    expect(t2.refresh_token).not.toBe(t1.refresh_token)
    expect((await mcpList(t1.access_token)).status).toBe(401)
    expect((await mcpList(t2.access_token)).status).toBe(200)
  })
  it("signs everything out if an old refresh token is replayed", async () => {
    const { clientId, code } = await getCode()
    const t1 = (await exchange(clientId, code)).body
    const t2 = (await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: t1.refresh_token })).body
    expect((await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: t1.refresh_token })).body.error).toBe("invalid_grant")
    expect((await mcpList(t2.access_token)).status).toBe(401)
    expect((await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: t2.refresh_token })).body.error).toBe("invalid_grant")
    // This connection is gone from the list (checked by its own id, so a leftover from another test can't fail it)
    const grantId = /^ntr_(g_[A-Za-z0-9]+)_/.exec(t1.refresh_token)![1]
    expect((await listGrants(db, MARK)).map((g) => g.id)).not.toContain(grantId)
  })
  it("won't refresh for another client, or after a long idle", async () => {
    const { clientId, code } = await getCode()
    const t = (await exchange(clientId, code)).body
    expect((await token({ grant_type: "refresh_token", client_id: await register(), refresh_token: t.refresh_token })).body.error).toBe("invalid_grant")
    const [g] = (await db.collection("oauthGrants").get()).docs
    await g.ref.update({ lastUsedAt: Timestamp.fromMillis(Date.now() - 91 * 86_400_000) })
    expect((await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: t.refresh_token })).body.error).toBe("invalid_grant")
  })
  it("stops working when the app revokes, or the person disconnects it in Settings", async () => {
    const a = await getCode()
    const t = (await exchange(a.clientId, a.code)).body
    await request(oauth).post("/revoke").type("form").send({ token: "garbage" }).expect(200)
    await request(oauth).post("/revoke").type("form").send({ token: t.refresh_token }).expect(200)
    expect((await mcpList(t.access_token)).status).toBe(401)
    const b = await getCode()
    const t2 = (await exchange(b.clientId, b.code)).body
    const [g] = await listGrants(db, MARK)
    expect(g).toMatchObject({ name: "Claude", host: "claude.ai", scopes: ["notes:read", "notes:write"] })
    await expect(revokeOwnGrant(db, "someone-else", g.id)).rejects.toThrow()
    await revokeOwnGrant(db, MARK, g.id)
    expect((await mcpList(t2.access_token)).status).toBe(401)
    expect(await listGrants(db, MARK)).toHaveLength(0)
  })
  it("rejects an access token once it has expired", async () => {
    const { clientId, code } = await getCode()
    const t = (await exchange(clientId, code)).body
    expect((await mcpList(t.access_token)).status).toBe(200)
    const id = t.access_token.split("_")[1]
    await db.doc(`apiTokens/${id}`).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) })
    expect((await mcpList(t.access_token)).status).toBe(401)
  })
  it("keeps connected-app tokens away from the REST API", async () => {
    const { clientId, code } = await getCode()
    const t = (await exchange(clientId, code)).body
    await request(rest).get("/v1/notes").set({ Authorization: `Bearer ${t.access_token}` }).expect(401)
  })
})
