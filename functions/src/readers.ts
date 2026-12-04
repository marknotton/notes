import { db, FieldValue } from "./admin"

// ── Who can read a note ───────────────────────────────────────────────────────
// readers = owner + people it's shared with + members of its groups.
// Clients can't write it (rules); these functions keep it current whenever a
// note's sharing or a group's membership changes. Security rules also check
// live group membership on single-note reads and on every write, so readers
// only decides what list queries return. See docs/SECURITY.md.

export async function groupMembers(groupIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!groupIds.length) return out
  const snaps = await db.getAll(...groupIds.map((g) => db.doc(`groups/${g}`)))
  for (const s of snaps) out.set(s.id, s.exists ? ((s.data()!.memberUids as string[]) ?? []) : [])
  return out
}

export function computeReaders(ownerUid: string, sharedWith: string[], groupIds: string[], members: Map<string, string[]>): string[] {
  const set = new Set<string>([ownerUid, ...sharedWith])
  for (const g of groupIds) for (const u of members.get(g) ?? []) set.add(u)
  return [...set].sort()
}

/**
 * Recomputes one note's readers. Bumps serverUpdatedAt when they change, so
 * new readers' sync cursors pick the note up. People who lose access get their
 * aclVersion bumped, which drops any cached copies the API holds for them.
 */
export async function refreshReaders(noteId: string): Promise<void> {
  const ref = db.doc(`notes/${noteId}`)
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) return
    const n = snap.data()!
    const groupIds: string[] = (n.groupIds ?? []).filter((g: unknown) => typeof g === "string")
    const groupSnaps = groupIds.length ? await tx.getAll(...groupIds.map((g) => db.doc(`groups/${g}`))) : []
    const members = new Map(groupSnaps.map((s) => [s.id, s.exists ? ((s.data()!.memberUids as string[]) ?? []) : []]))
    // Groups that no longer exist fall off the note
    const liveGroups = groupIds.filter((g) => groupSnaps.find((s) => s.id === g)?.exists)
    const next = computeReaders(n.ownerUid, n.sharedWith ?? [], liveGroups, members)
    const prev: string[] = [...(n.readers ?? [])].sort()
    if (JSON.stringify(prev) === JSON.stringify(next) && liveGroups.length === groupIds.length) return
    // Dropping a deleted group is a content change devices must see, so it bumps rev
    const dropped = liveGroups.length !== groupIds.length
    tx.update(ref, { readers: next, groupIds: liveGroups, serverUpdatedAt: FieldValue.serverTimestamp(), ...(dropped ? { rev: FieldValue.increment(1) } : {}) })
    for (const u of prev.filter((x) => !next.includes(x))) {
      tx.set(db.doc(`users/${u}`), { aclVersion: FieldValue.increment(1) }, { merge: true })
    }
  })
}

/** Every note in a group, after its membership changed or it was deleted */
export async function refreshGroupNotes(groupId: string): Promise<number> {
  const snap = await db.collection("notes").where("groupIds", "array-contains", groupId).select().get()
  for (const d of snap.docs) await refreshReaders(d.id)
  return snap.size
}

/** Notes owned by people who left a group stay theirs, without the group */
export async function untagLeavers(groupId: string, leavers: string[]): Promise<void> {
  for (const uid of leavers) {
    const snap = await db.collection("notes").where("ownerUid", "==", uid).where("groupIds", "array-contains", groupId).select().get()
    for (const d of snap.docs) {
      await d.ref.update({ groupIds: FieldValue.arrayRemove(groupId), rev: FieldValue.increment(1), serverUpdatedAt: FieldValue.serverTimestamp() })
    }
  }
}

export const sameSet = (a: string[] = [], b: string[] = []) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
