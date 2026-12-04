import { HttpsError, onCall } from "firebase-functions/v2/https"
import { db, FieldValue } from "./admin"
import { deleteNoteFiles } from "./sync"

// ── Deleting an account ───────────────────────────────────────────────────────
// Removes everything the user owns: their notes (and files), groups they own
// (their members lose access to those notes), their memberships elsewhere,
// API tokens, webhooks and invitations. The client then deletes the login.

export const deleteAccount = onCall({ timeoutSeconds: 300 }, async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")

  const owned = await db.collection("notes").where("ownerUid", "==", uid).select().get()
  for (const d of owned.docs) { await deleteNoteFiles(d.id); await d.ref.delete() }

  const groups = await db.collection("groups").where("memberUids", "array-contains", uid).get()
  for (const g of groups.docs) {
    if (g.get("ownerUid") === uid) await g.ref.delete()
    else await g.ref.update({ memberUids: FieldValue.arrayRemove(uid), [`members.${uid}`]: FieldValue.delete() })
  }

  // Shared with them directly: take them off
  const shared = await db.collection("notes").where("sharedWith", "array-contains", uid).select().get()
  for (const d of shared.docs) await d.ref.update({ sharedWith: FieldValue.arrayRemove(uid) })

  const tokens = await db.collection("apiTokens").where("uid", "==", uid).get()
  const invites = await db.collection("invites").where("inviterUid", "==", uid).get()
  const batch = db.batch()
  tokens.docs.forEach((d) => batch.delete(d.ref))
  invites.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
  await db.recursiveDelete(db.doc(`users/${uid}`))
  return { ok: true }
})
