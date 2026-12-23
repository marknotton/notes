import { HttpsError, onCall } from "firebase-functions/v2/https"
import { z } from "zod"
import { db, FieldValue } from "./admin"
import { hashSecret, newToken, SCOPES } from "./api/tokens"
import { deliver, safeWebhookUrl } from "./webhooks"

// ── API tokens and webhooks (callables used by Settings) ─────────────────────

const MAX_TOKENS = 20

// "Allow AI agents" (MCP) is chosen when the token is made and can't be changed later.
// Tokens made before it existed never work with the MCP server.
const McpOptions = z.object({
  labels: z.array(z.string().trim().min(1).max(100)).max(20).nullable().default(null),
  allowLocked: z.boolean().default(false),
  allowShared: z.boolean().default(false)
}).strict()
const Create = z.object({ name: z.string().trim().min(1).max(60), scopes: z.array(z.enum(SCOPES)).min(1), mcp: McpOptions.optional() })

/** Creates a token. The full token is returned this once and never stored */
export const createApiToken = onCall(async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")
  const parsed = Create.safeParse(req.data)
  if (!parsed.success) throw new HttpsError("invalid-argument", "Give the token a name and at least one permission")
  const { name, scopes, mcp } = parsed.data
  // Connected apps' short-lived tokens aren't the person's own tokens, so they don't count
  const live = (await db.collection("apiTokens").where("uid", "==", uid).where("revokedAt", "==", null).select("oauthGrantId").get()).docs.filter((d) => !d.get("oauthGrantId"))
  if (live.length >= MAX_TOKENS) throw new HttpsError("resource-exhausted", `You can have up to ${MAX_TOKENS} tokens. Revoke one you don't use`)
  const { id, secret, token } = newToken()
  await db.doc(`apiTokens/${id}`).set({
    uid, name, scopes: [...new Set(scopes)], hash: hashSecret(secret), prefix: token.slice(0, 12),
    createdAt: FieldValue.serverTimestamp(), lastUsedAt: null, revokedAt: null,
    ...(mcp ? { mcp: { enabled: true, labels: mcp.labels?.length ? [...new Set(mcp.labels)] : null, allowLocked: mcp.allowLocked, allowShared: mcp.allowShared } } : {})
  })
  return { id, token }
})

export const revokeApiToken = onCall(async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")
  const id = z.string().min(1).max(64).parse((req.data as { id?: string })?.id)
  const ref = db.doc(`apiTokens/${id}`)
  const snap = await ref.get()
  if (!snap.exists || snap.get("uid") !== uid) throw new HttpsError("not-found", "That token doesn't exist")
  await ref.update({ revokedAt: FieldValue.serverTimestamp() })
  return { ok: true }
})

/** Sends a test event to one of your webhooks and reports the response code */
export const testWebhook = onCall(async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")
  const id = z.string().min(1).max(128).parse((req.data as { id?: string })?.id)
  const snap = await db.doc(`users/${uid}/webhooks/${id}`).get()
  if (!snap.exists) throw new HttpsError("not-found", "That webhook doesn't exist")
  const w = snap.data()!
  if (!safeWebhookUrl(w.url)) throw new HttpsError("invalid-argument", "Webhook URLs must be public https addresses")
  let status = 0
  try {
    status = await deliver(w.url, w.secret, { event: "test", at: new Date().toISOString(), note: null })
  } catch (e) {
    await snap.ref.update({ lastStatus: 0, lastAt: FieldValue.serverTimestamp() })
    return { ok: false, status: 0, message: e instanceof Error ? e.message : "Couldn't connect" }
  }
  await snap.ref.update({ lastStatus: status, lastAt: FieldValue.serverTimestamp() })
  return { ok: status >= 200 && status < 300, status }
})
