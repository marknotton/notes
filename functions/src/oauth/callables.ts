import { HttpsError, onCall } from "firebase-functions/v2/https"
import { z } from "zod"
import { db } from "../admin"
import { OAUTH_SCOPES } from "./config"
import { OAuthError, approve, deny, describeRequest, listGrants, revokeOwnGrant } from "./core"

// ── What the app calls: show the approval screen, approve or refuse, manage connected apps ──

const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
  try { return await fn() } catch (e) {
    if (e instanceof OAuthError) throw new HttpsError(e.status === 404 ? "not-found" : "invalid-argument", e.message)
    throw e
  }
}
const signedIn = (req: { auth?: { uid: string } }) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Sign in first")
  return req.auth.uid
}
const Id = z.object({ requestId: z.string().min(10).max(80) })

export const getConnectRequest = onCall(async (req) => {
  signedIn(req)
  return wrap(() => describeRequest(db, Id.parse(req.data).requestId))
})

const Approve = Id.extend({
  scopes: z.array(z.enum(OAUTH_SCOPES)).min(1),
  labels: z.array(z.string().trim().min(1).max(100)).max(20).nullable(),
  allowLocked: z.boolean(),
  allowShared: z.boolean()
}).strict()

export const approveConnect = onCall(async (req) => {
  const uid = signedIn(req)
  const p = Approve.safeParse(req.data)
  if (!p.success) throw new HttpsError("invalid-argument", "Choose at least one permission")
  return wrap(() => approve(db, uid, p.data.requestId, {
    scopes: p.data.scopes,
    mcp: { labels: p.data.labels?.length ? [...new Set(p.data.labels)] : null, allowLocked: p.data.allowLocked, allowShared: p.data.allowShared }
  }))
})

export const denyConnect = onCall(async (req) => {
  signedIn(req)
  return wrap(() => deny(db, Id.parse(req.data).requestId))
})

export const listConnectedApps = onCall(async (req) => ({ apps: await listGrants(db, signedIn(req)) }))

export const revokeConnectedApp = onCall(async (req) => {
  const uid = signedIn(req)
  await wrap(() => revokeOwnGrant(db, uid, (req.data as { id?: unknown })?.id))
  return { ok: true }
})
