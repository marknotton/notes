import { HttpsError, onCall } from "firebase-functions/v2/https"
import { onDocumentWritten } from "firebase-functions/v2/firestore"
import { z } from "zod"
import { auth, db, FieldValue, Timestamp } from "./admin"
import { refreshGroupNotes, refreshReaders, sameSet, untagLeavers } from "./readers"

// ── Groups and invitations ────────────────────────────────────────────────────
// Groups live in groups/{id} with memberUids. Invitations are separate
// documents (invites/{id}) that expire after 14 days. The inviter creates
// them (rules check they own the group or note); accepting goes through
// respondInvite, which checks the invitee's verified email and the expiry
// before adding them.

/** Membership changed or the group was deleted: fix readers on its notes */
export const onGroupWritten = onDocumentWritten({ document: "groups/{groupId}", maxInstances: 3 }, async (event) => {
  const before = event.data?.before.data()
  const after = event.data?.after.data()
  if (after && before && sameSet(before.memberUids, after.memberUids)) return
  const removed: string[] = (before?.memberUids ?? []).filter((u: string) => !(after?.memberUids ?? []).includes(u))
  if (removed.length) {
    const batch = db.batch()
    for (const u of removed) batch.set(db.doc(`users/${u}`), { aclVersion: FieldValue.increment(1) }, { merge: true })
    await batch.commit()
    if (after) await untagLeavers(event.params.groupId, removed)
  }
  await refreshGroupNotes(event.params.groupId)
  // A deleted group's pending invitations go too
  if (!after) {
    const inv = await db.collection("invites").where("targetId", "==", event.params.groupId).get()
    const b = db.batch()
    inv.docs.forEach((d) => b.delete(d.ref))
    await b.commit()
  }
})

const Respond = z.object({ inviteId: z.string().min(1).max(128), accept: z.boolean() })

export const respondInvite = onCall(async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")
  const { inviteId, accept } = Respond.parse(req.data)
  const user = await auth.getUser(uid)
  const email = user.email?.toLowerCase()
  if (!email) throw new HttpsError("failed-precondition", "Your account has no email address")
  if (!user.emailVerified) throw new HttpsError("failed-precondition", "Verify your email address first, then try again")

  const ref = db.doc(`invites/${inviteId}`)
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) throw new HttpsError("not-found", "This invitation doesn't exist any more")
    const inv = snap.data()!
    if (inv.emailLower !== email) throw new HttpsError("permission-denied", `This invitation was sent to a different email address`)
    if (inv.status !== "pending") throw new HttpsError("failed-precondition", `This invitation has already been ${inv.status}`)
    if ((inv.expiresAt as Timestamp).toMillis() < Date.now()) throw new HttpsError("deadline-exceeded", "This invitation has expired. Ask for a new one")
    if (!accept) { tx.update(ref, { status: "declined", respondedAt: FieldValue.serverTimestamp() }); return { type: inv.type, targetId: inv.targetId } }

    const me = { name: user.displayName ?? email.split("@")[0], email, photoURL: user.photoURL ?? null }
    if (inv.type === "group") {
      const gref = db.doc(`groups/${inv.targetId}`)
      const g = await tx.get(gref)
      if (!g.exists) throw new HttpsError("not-found", "That group was deleted")
      tx.update(gref, { memberUids: FieldValue.arrayUnion(uid), [`members.${uid}`]: me })
    } else {
      const nref = db.doc(`notes/${inv.targetId}`)
      const n = await tx.get(nref)
      if (!n.exists || n.get("deletedAt")) throw new HttpsError("not-found", "That note was deleted")
      tx.update(nref, { sharedWith: FieldValue.arrayUnion(uid), [`people.${uid}`]: me })
    }
    tx.update(ref, { status: "accepted", acceptedBy: uid, respondedAt: FieldValue.serverTimestamp() })
    return { type: inv.type as string, targetId: inv.targetId as string }
  })
  if (accept && result.type === "note") await refreshReaders(result.targetId)
  return { ok: true, ...result }
})

/** Fills in the invitee-facing details the inviter's client can't be trusted with */
export const onInviteCreated = onDocumentWritten({ document: "invites/{id}", maxInstances: 2 }, async (event) => {
  const after = event.data?.after
  if (!after?.exists || event.data?.before.exists) return
  const inv = after.data()!
  const inviter = await auth.getUser(inv.inviterUid).catch(() => null)
  let targetName = ""
  if (inv.type === "group") targetName = (await db.doc(`groups/${inv.targetId}`).get()).get("name") ?? "a group"
  else targetName = (await db.doc(`notes/${inv.targetId}`).get()).get("title") || "a note"
  await after.ref.update({ inviterName: inviter?.displayName ?? inviter?.email ?? "Someone", targetName })
})
