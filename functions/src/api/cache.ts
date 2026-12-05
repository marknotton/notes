import type { Firestore, Timestamp } from "firebase-admin/firestore"
import { normaliseNote, type Note } from "../../../shared/model"

// ── Per-instance cache of each user's readable notes ──────────────────────────
// Home Assistant polls often, so re-reading every note each time would cost
// reads. Each instance keeps a user's notes in memory and only fetches what
// changed since (serverUpdatedAt > the newest it has seen).
//
// Access always wins over caching: before every use the cache checks the
// user's aclVersion, which Cloud Functions bump whenever that user loses
// access to anything (removed from a group or share). A changed version
// throws the user's cache away. Single notes and every write are also checked
// live against current group membership (see access.ts).

interface Entry { acl: number, notes: Map<string, Note>, cursor: Timestamp | null, used: number }

const MAX_USERS = 50

export function fromDoc(id: string, data: FirebaseFirestore.DocumentData): Note {
  const { serverUpdatedAt: _s, ...rest } = data
  return normaliseNote({ ...(rest as Partial<Note>), id })
}

export class NotesCache {
  private entries = new Map<string, Entry>()
  constructor(private db: Firestore) {}

  async notesFor(uid: string): Promise<Note[]> {
    const acl = ((await this.db.doc(`users/${uid}`).get()).get("aclVersion") as number | undefined) ?? 0
    let e = this.entries.get(uid)
    if (!e || e.acl !== acl) {
      e = { acl, notes: new Map(), cursor: null, used: 0 }
      this.entries.set(uid, e)
      this.evict()
    }
    e.used = Date.now()
    let q = this.db.collection("notes").where("readers", "array-contains", uid).orderBy("serverUpdatedAt")
    if (e.cursor) q = q.where("serverUpdatedAt", ">", e.cursor)
    const snap = await q.get()
    for (const d of snap.docs) {
      const t = d.get("serverUpdatedAt") as Timestamp | undefined
      if (t && (!e.cursor || t.toMillis() > e.cursor.toMillis())) e.cursor = t
      const n = fromDoc(d.id, d.data())
      if (n.deletedAt) e.notes.delete(d.id)
      else e.notes.set(d.id, n)
    }
    return [...e.notes.values()].filter((n) => n.readers.includes(uid))
  }

  /** Keeps the cache in step with a write made through the API */
  put(uid: string, n: Note) {
    const e = this.entries.get(uid)
    if (!e) return
    if (n.deletedAt) e.notes.delete(n.id)
    else e.notes.set(n.id, n)
  }

  clear() { this.entries.clear() }

  private evict() {
    if (this.entries.size <= MAX_USERS) return
    const oldest = [...this.entries.entries()].sort((a, b) => a[1].used - b[1].used)[0]
    if (oldest) this.entries.delete(oldest[0])
  }
}
