import { createHash, randomUUID } from "node:crypto"
import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore"
import { MAX_GROUPS_PER_NOTE, RECENT_OPS, newNote, type Note } from "../../../shared/model"
import { canAccess, myGroupIds } from "./access"
import { fromDoc } from "./cache"
import { ApiError, conflict, forbidden, notFound } from "./errors"
import { API_ACTOR, newBurst, readBurst, writeBurst, type Actor } from "./history"

// ── Writing notes ─────────────────────────────────────────────────────────────
// The same rules as the apps: each write is a transaction that bumps rev by
// one and records an operation id in recentOps, so a retried request (same
// Idempotency-Key) is applied only once. Devices then merge as usual.

export const opIdFrom = (key: string | undefined) => (key ? `api:${createHash("sha256").update(key).digest("hex").slice(0, 32)}` : `api:${randomUUID()}`)

const toDoc = (n: Note) => {
  const { id: _id, ...rest } = JSON.parse(JSON.stringify(n)) as Note
  return { ...rest, serverUpdatedAt: FieldValue.serverTimestamp() }
}

/** A note id derived from the idempotency key, so retrying a create finds the first one */
export const createIdFrom = (uid: string, key: string) => {
  const h = createHash("sha256").update(`${uid}:${key}`).digest("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export async function checkGroups(db: Firestore, uid: string, groupIds: string[]) {
  if (groupIds.length > MAX_GROUPS_PER_NOTE) throw new ApiError(422, "invalid", `A note can be in up to ${MAX_GROUPS_PER_NOTE} groups`)
  if (!groupIds.length) return
  const mine = await myGroupIds(db, uid)
  const bad = groupIds.filter((g) => !mine.has(g))
  if (bad.length) throw forbidden(`You're not in these groups: ${bad.join(", ")}`)
}

/** Extra steps for a write, run inside its transaction (the MCP server writes its audit entry here) */
export interface WriteHooks {
  /** After the new state is worked out and before it is saved. `before` is null for a new note. Throw to cancel the write */
  beforeWrite?: (tx: Transaction, before: Note | null, after: Note) => void
  /** Who is writing, for the note's history. Missing means the plain API */
  actor?: Actor
}

export async function createNote(db: Firestore, uid: string, partial: Partial<Note>, key: string | undefined, hooks?: WriteHooks): Promise<{ note: Note, created: boolean }> {
  const id = key ? createIdFrom(uid, key) : randomUUID()
  const opId = opIdFrom(key)
  const ref = db.doc(`notes/${id}`)
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (snap.exists) {
      const existing = fromDoc(id, snap.data()!)
      if (existing.ownerUid !== uid) throw conflict("That Idempotency-Key was already used")
      return { note: existing, created: false }
    }
    const now = Date.now()
    const actor = hooks?.actor ?? API_ACTOR
    const note = newNote(id, { ...partial, ownerUid: uid, readers: [uid], sharedWith: [], people: {}, rev: 1, recentOps: [opId], createdAt: now, updatedAt: now, updatedBy: uid, updatedVia: actor.name })
    hooks?.beforeWrite?.(tx, null, note)
    tx.set(ref, toDoc(note))
    writeBurst(tx, newBurst(db, id, uid, actor), uid, actor, null, note)
    return { note, created: true }
  })
}

export type Change = (n: Note) => Partial<Note>

/** Applies a change to a note you can access, in a transaction */
export async function changeNote(db: Firestore, uid: string, id: string, change: Change, key: string | undefined, opts: { content?: boolean } = { content: true }, hooks?: WriteHooks): Promise<Note> {
  const opId = opIdFrom(key)
  const ref = db.doc(`notes/${id}`)
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) throw notFound()
    const cur = fromDoc(id, snap.data()!)
    if (cur.deletedAt || !(await canAccess(db, cur, uid, tx))) throw notFound()
    if (cur.recentOps.includes(opId)) return cur
    if (opts.content !== false && cur.sensitivity === "encrypted") throw conflict("This note is encrypted, so it can only be changed in the app")
    const actor = hooks?.actor ?? API_ACTOR
    // Reads come before the first write
    const burst = await readBurst(tx, db, id, uid, actor)
    const patch = change(cur)
    const next: Note = {
      ...cur, ...patch,
      id, ownerUid: cur.ownerUid, readers: cur.readers, people: cur.people, createdAt: cur.createdAt,
      groupIds: cur.ownerUid === uid ? (patch.groupIds ?? cur.groupIds) : cur.groupIds,
      sharedWith: cur.sharedWith,
      rev: cur.rev + 1,
      recentOps: [...cur.recentOps, opId].slice(-RECENT_OPS),
      updatedAt: Date.now(),
      updatedBy: uid,
      updatedVia: actor.name
    }
    hooks?.beforeWrite?.(tx, cur, next)
    tx.set(ref, toDoc(next))
    writeBurst(tx, burst, uid, actor, cur, next)
    return next
  })
}

/** Reads one note, checking live access */
export async function readNote(db: Firestore, uid: string, id: string): Promise<Note> {
  const snap = await db.doc(`notes/${id}`).get()
  if (!snap.exists) throw notFound()
  const n = fromDoc(id, snap.data()!)
  if (n.deletedAt || !(await canAccess(db, n, uid))) throw notFound()
  return n
}
