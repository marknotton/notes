import { createHash } from "node:crypto"
import { FieldValue, Timestamp, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore"
import { HISTORY_KEEP_DAYS, changedHistoryFields, historyId, snapshotOf, snapshotTooBig, unionFields } from "../../../shared/noteHistory"
import type { Note } from "../../../shared/model"

// ── History entries for API and MCP writes ────────────────────────────────────
// Written in the same transaction as the change, so a change can't happen
// without its entry. The apps write their own (src/lib/noteHistory.ts). See
// shared/noteHistory.ts for what an entry is.

/** Who is making the change, when it isn't a person in the app */
export interface Actor {
  via: "mcp" | "api"
  /** The token's name: the identity */
  name: string
  /** What the connecting client says it is (a label only) */
  client?: string | null
}

export const API_ACTOR: Actor = { via: "api", name: "API" }

const cut = (s: string | null | undefined, max: number) => (s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max)
const actorKey = (a: Actor) => `${a.via}${createHash("sha1").update(a.name).digest("hex").slice(0, 6)}`

export interface Burst { ref: DocumentReference, startedAt: number | null, fields: string[], now: number }

/** For a note that doesn't exist yet: nothing to join */
export const newBurst = (db: Firestore, noteId: string, uid: string, actor: Actor): Burst => {
  const now = Date.now()
  return { ref: db.doc(`notes/${noteId}/history/${historyId(now, actorKey(actor), uid)}`), startedAt: null, fields: [], now }
}

/** The entry this edit would join. Must run before the transaction's first write */
export async function readBurst(tx: Transaction, db: Firestore, noteId: string, uid: string, actor: Actor): Promise<Burst> {
  const now = Date.now()
  const ref = db.doc(`notes/${noteId}/history/${historyId(now, actorKey(actor), uid)}`)
  const snap = await tx.get(ref)
  return { ref, startedAt: snap.exists ? (snap.get("startedAt") as number) ?? null : null, fields: snap.exists ? (snap.get("fields") as string[]) ?? [] : [], now }
}

/** Saves the entry for a change, if it changed anything that's versioned */
export function writeBurst(tx: Transaction, burst: Burst, uid: string, actor: Actor, before: Note | null, after: Note) {
  if (after.deletedAt) return
  const fields = changedHistoryFields(before, after)
  if (!fields.length) return
  const snap = snapshotOf(after)
  if (snapshotTooBig(snap)) return
  tx.set(burst.ref, {
    at: FieldValue.serverTimestamp(),
    startedAt: burst.startedAt ?? burst.now,
    by: uid,
    name: cut(actor.name, 80) || "AI agent",
    via: actor.via,
    client: cut(actor.client, 60) || null,
    rev: after.rev,
    fields: unionFields(burst.fields, fields),
    kind: before ? "edit" : "created",
    sensitivity: after.sensitivity,
    snap: JSON.parse(JSON.stringify(snap)),
    expireAt: Timestamp.fromMillis(burst.now + HISTORY_KEEP_DAYS * 86_400_000)
  })
}
