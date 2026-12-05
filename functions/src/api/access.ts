import type { Firestore, Transaction } from "firebase-admin/firestore"
import type { Note } from "../../../shared/model"

// ── Live access checks ────────────────────────────────────────────────────────
// The same test as the security rules: you own the note, it's shared with you,
// or you're in one of its groups right now.

export async function canAccess(db: Firestore, n: Note, uid: string, tx?: Transaction): Promise<boolean> {
  if (n.ownerUid === uid || n.sharedWith.includes(uid)) return true
  if (!n.groupIds.length) return false
  const refs = n.groupIds.map((g) => db.doc(`groups/${g}`))
  const snaps = tx ? await tx.getAll(...refs) : await db.getAll(...refs)
  return snaps.some((s) => s.exists && ((s.get("memberUids") as string[] | undefined) ?? []).includes(uid))
}

/** Groups the user is in, by id */
export async function myGroupIds(db: Firestore, uid: string): Promise<Set<string>> {
  const snap = await db.collection("groups").where("memberUids", "array-contains", uid).select().get()
  return new Set(snap.docs.map((d) => d.id))
}
