import { Timestamp, serverTimestamp, type DocumentData, type FieldValue } from "firebase/firestore"
import { normaliseNote, type Note } from "../../../shared/model"

// ── Note ⇄ Firestore document ─────────────────────────────────────────────────
// `serverUpdatedAt` is the server's own commit time. Receiving uses it as the
// cursor, so sync never depends on a device's clock being right.

export function fromServer(id: string, data: DocumentData): Note {
  const { serverUpdatedAt: _s, ...rest } = data
  return normaliseNote({ ...(rest as Partial<Note>), id })
}

export const serverTime = (data: DocumentData): Timestamp | null => (data.serverUpdatedAt instanceof Timestamp ? data.serverUpdatedAt : null)

/** A plain, Firestore-safe copy (no undefined, no class instances) */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v))

export function toServer(n: Note): DocumentData & { serverUpdatedAt: FieldValue } {
  const { id: _id, ...rest } = plain(n)
  return { ...rest, serverUpdatedAt: serverTimestamp() }
}

/** Cursor stored in IndexedDB meta as plain numbers */
export interface Cursor { seconds: number, nanoseconds: number }
export const toCursor = (t: Timestamp): Cursor => ({ seconds: t.seconds, nanoseconds: t.nanoseconds })
export const fromCursor = (c: Cursor) => new Timestamp(c.seconds, c.nanoseconds)
export const cursorAfter = (a: Cursor | null, b: Cursor) => !a || b.seconds > a.seconds || (b.seconds === a.seconds && b.nanoseconds > a.nanoseconds)
