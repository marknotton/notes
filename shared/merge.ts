import type { ChecklistItem, Note } from "./model"

// ── Three-way merge ───────────────────────────────────────────────────────────
// base:   the last copy both sides agreed on (the server version we last saw)
// local:  this side's edits on top of base (the write being applied now)
// remote: the server's current copy, possibly changed by someone else
//
// Ordering never uses device clocks. When both sides changed the same simple
// field, the write being applied now wins, because it is the later one in the
// server's own commit order ("last write to reach the server wins"). Clients
// apply their writes one at a time inside a transaction, so that order is real.
//
// Rich text bodies can't be merged safely field by field: if both sides edited
// the body differently, remote keeps the body and the caller saves local's
// body as a separate "conflict copy" note, so nothing is lost silently.
//
// Checklist items merge one by one by id. Deletions are tombstones
// (deleted: true) and a tombstone always wins, so an item deleted on one
// device can't be resurrected by another device's older copy.

const SCALARS = [
  "type", "title", "colour", "background", "pictureShape", "pictureFit", "pictureShapeOpen", "pictureFitOpen", "pictureShapeInjected", "pictureFitInjected", "pictureHiddenInjected", "pinned", "archived", "trashedAt",
  "deletedAt", "sensitivity", "reminderAt", "conflictOf", "card", "isCard", "outline", "outlineTitle", "outlineNested", "pinnedWidth", "labelOnly"
] as const

const SETS = ["labels", "groupIds", "sharedWith"] as const

export interface MergeResult {
  merged: Note
  /** Both sides changed the body differently: local's body didn't make it */
  bodyConflict: boolean
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function mergeScalar<T>(base: T, local: T, remote: T): T {
  const lc = !same(base, local)
  const rc = !same(base, remote)
  if (lc) return local
  if (rc) return remote
  return base
}

/** Set merge: keeps additions from both sides and honours removals from both */
export function mergeSet(base: string[], local: string[], remote: string[]): string[] {
  const b = new Set(base)
  const out = new Set<string>()
  const removedLocal = new Set(base.filter((x) => !local.includes(x)))
  const removedRemote = new Set(base.filter((x) => !remote.includes(x)))
  for (const x of [...remote, ...local]) {
    if (b.has(x) && (removedLocal.has(x) || removedRemote.has(x))) continue
    out.add(x)
  }
  return [...out]
}

const ITEM_FIELDS = ["text", "done", "indent", "pos", "remindAt", "heading", "description"] as const

export function mergeItems(base: ChecklistItem[], local: ChecklistItem[], remote: ChecklistItem[]): ChecklistItem[] {
  const bm = new Map(base.map((i) => [i.id, i]))
  const lm = new Map(local.map((i) => [i.id, i]))
  const rm = new Map(remote.map((i) => [i.id, i]))
  const ids = new Set([...rm.keys(), ...lm.keys()])
  const out: ChecklistItem[] = []
  for (const id of ids) {
    const b = bm.get(id), l = lm.get(id), r = rm.get(id)
    // A tombstone anywhere wins
    if (l?.deleted || r?.deleted) {
      out.push(tombstone((l?.deleted ? l : r)!))
      continue
    }
    if (!l) {
      // Missing locally: if local's base had it, local dropped it without a
      // tombstone (old client). Treat as deleted only if remote didn't change it
      if (b && r && same(b, r)) { out.push(tombstone(r)); continue }
      out.push(r!)
      continue
    }
    if (!r) {
      if (b && same(b, l)) { out.push(tombstone(l)); continue }
      out.push(l)
      continue
    }
    if (!b) {
      // Both added the same id (only happens on retries): local wins
      out.push(l)
      continue
    }
    const item = { ...r } as ChecklistItem
    for (const f of ITEM_FIELDS) (item as unknown as Record<string, unknown>)[f] = mergeScalar(b[f], l[f], r[f])
    out.push(item)
  }
  return out.sort((a, b) => a.pos - b.pos)
}

const tombstone = (i: ChecklistItem): ChecklistItem => ({ id: i.id, text: "", done: false, indent: 0, pos: i.pos, remindAt: null, deleted: true })

/** Attachments merge by id, with removals from either side honoured */
function mergeById<T extends { id: string }>(base: T[], local: T[], remote: T[]): T[] {
  const ids = mergeSet(base.map((x) => x.id), local.map((x) => x.id), remote.map((x) => x.id))
  const pick = (id: string) => local.find((x) => x.id === id) ?? remote.find((x) => x.id === id)!
  return ids.map(pick)
}

export function mergeNotes(base: Note, local: Note, remote: Note): MergeResult {
  const merged: Note = { ...remote }
  const m = merged as unknown as Record<string, unknown>
  for (const f of SCALARS) m[f] = mergeScalar(base[f], local[f], remote[f])
  for (const f of SETS) m[f] = mergeSet(base[f], local[f], remote[f])
  merged.items = mergeItems(base.items, local.items, remote.items)
  // An attachment's path is set once its upload finishes, on whichever side did it: keep it
  merged.attachments = mergeById(base.attachments, local.attachments, remote.attachments).map((a) =>
    a.path ? a : { ...a, path: remote.attachments.find((r) => r.id === a.id)?.path ?? local.attachments.find((l) => l.id === a.id)?.path ?? null })
  merged.links = mergeById(
    base.links.map((x) => ({ ...x, id: x.url })),
    local.links.map((x) => ({ ...x, id: x.url })),
    remote.links.map((x) => ({ ...x, id: x.url }))
  ).map(({ id: _id, ...x }) => x)

  // Encrypted content is one opaque blob: treat it like the body
  const lBody = !same(base.body, local.body) || !same(base.cipher, local.cipher)
  const rBody = !same(base.body, remote.body) || !same(base.cipher, remote.cipher)
  let bodyConflict = false
  if (lBody && rBody && !(same(local.body, remote.body) && same(local.cipher, remote.cipher))) {
    bodyConflict = true
  } else if (lBody) {
    merged.body = local.body
    merged.bodyText = local.bodyText
    merged.cipher = local.cipher
  }
  // Never let a deleted note come back to life through a merge
  if (remote.deletedAt || local.deletedAt) merged.deletedAt = remote.deletedAt ?? local.deletedAt
  return { merged, bodyConflict }
}

/** Whether two notes differ in anything a user could have edited */
export function contentDiffers(a: Note, b: Note): boolean {
  for (const f of [...SCALARS, ...SETS, "body", "bodyText", "items", "attachments", "links", "cipher"] as const) {
    if (!same(a[f], b[f])) return true
  }
  return false
}
