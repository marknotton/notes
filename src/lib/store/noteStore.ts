import { mergeNotes, same } from "../../../shared/merge"
import { newNote, normaliseNote, type Note } from "../../../shared/model"
import { richToText } from "../../../shared/text"
import { openNotesDb, type NotesDb, type OutboxOp } from "./db"

// ── Note store ────────────────────────────────────────────────────────────────
// An in-memory mirror of the IndexedDB notes store with change notifications.
// Every save is written to IndexedDB (notes + outbox in one transaction)
// before anything else happens, so an edit is never lost to a crash or a
// closed tab. Other tabs hear about changes over a BroadcastChannel.

export const uuid = () => crypto.randomUUID()

type Listener = () => void

export class NoteStore {
  readonly scope: string
  /** Account scopes queue changes for sync; the signed-out scope doesn't */
  readonly syncs: boolean
  db!: NotesDb
  private notes = new Map<string, Note>()
  private pending = new Set<string>()
  private listeners = new Set<Listener>()
  private snapshot: Note[] = []
  private channel: BroadcastChannel | null = null
  /** Called after each local save that queued a change, so sync can start */
  onQueued: (() => void) | null = null
  uid: string | null

  constructor(scope: string, uid: string | null) {
    this.scope = scope
    this.uid = uid
    this.syncs = uid !== null
  }

  static async open(scope: string, uid: string | null) {
    const s = new NoteStore(scope, uid)
    s.db = await openNotesDb(scope)
    await s.reloadAll()
    if (typeof BroadcastChannel !== "undefined") {
      s.channel = new BroadcastChannel(`notes-${scope}`)
      s.channel.onmessage = (e) => { void s.reload(e.data?.ids ?? null) }
    }
    return s
  }

  close() {
    this.channel?.close()
    this.db.close()
    this.listeners.clear()
  }

  // ── Reading ──

  subscribe = (fn: Listener) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getSnapshot = () => this.snapshot
  get(id: string) { return this.notes.get(id) }
  isPending(id: string) { return this.pending.has(id) }
  pendingCount() { return this.pending.size }

  private emit() {
    this.snapshot = [...this.notes.values()].filter((n) => !n.deletedAt)
    this.listeners.forEach((f) => f())
  }

  async reloadAll() {
    const [notes, ops] = await Promise.all([this.db.getAll("notes"), this.db.getAllKeys("outbox")])
    this.notes = new Map(notes.map((n) => [n.id, normaliseNote(n)]))
    this.pending = new Set(ops)
    this.emit()
  }

  /** Re-reads some notes (or all) after another tab or the sync worker changed them */
  async reload(ids: string[] | null) {
    if (!ids) return this.reloadAll()
    const tx = this.db.transaction(["notes", "outbox"])
    for (const id of ids) {
      const n = await tx.objectStore("notes").get(id)
      if (n) this.notes.set(id, normaliseNote(n))
      else this.notes.delete(id)
      if (await tx.objectStore("outbox").getKey(id)) this.pending.add(id)
      else this.pending.delete(id)
    }
    await tx.done
    this.emit()
  }

  /** Tells this tab's listeners and other tabs that some notes changed */
  announce(ids: string[]) {
    void this.reload(ids)
    this.channel?.postMessage({ ids })
  }

  // ── Writing ──

  /**
   * Saves a whole note locally and queues it for sync. `keepTimes` leaves the
   * note's updatedAt as it is (restoring a backup keeps when a note was really edited)
   */
  async put(note: Note, opts: { keepTimes?: boolean } = {}) {
    // Safety net: an encrypted note's content must never be written as plain text
    if (note.sensitivity === "encrypted" && (note.title || note.body || note.items.length || note.links.length || note.card)) {
      throw new Error("An encrypted note must be encrypted before it's saved")
    }
    const n: Note = { ...note, updatedAt: opts.keepTimes ? note.updatedAt : Date.now(), updatedBy: this.uid, updatedVia: null, ownerUid: note.ownerUid ?? this.uid }
    if (n.body !== undefined) n.bodyText = n.sensitivity === "encrypted" ? "" : richToText(n.body)
    const tx = this.db.transaction(["notes", "outbox"], "readwrite")
    await tx.objectStore("notes").put(n)
    if (this.syncs) {
      const prev = await tx.objectStore("outbox").get(n.id)
      const op: OutboxOp = prev
        ? { ...prev, lv: prev.lv + 1, nextAttemptAt: Math.min(prev.nextAttemptAt, Date.now()) }
        : { noteId: n.id, opId: uuid(), lv: 1, queuedAt: Date.now(), attempts: 0, nextAttemptAt: Date.now(), lastError: null }
      await tx.objectStore("outbox").put(op)
    }
    await tx.done
    this.notes.set(n.id, n)
    if (this.syncs) this.pending.add(n.id)
    this.emit()
    this.channel?.postMessage({ ids: [n.id] })
    if (this.syncs) this.onQueued?.()
    return n
  }

  /**
   * Saves an editor's draft. If the note changed underneath the editor (sync
   * brought in someone else's edits), the draft is merged onto it rather than
   * overwriting it. A clashing body edit is kept as a conflict copy.
   */
  async saveEdit(original: Note, draft: Note): Promise<{ note: Note, conflictCopy: Note | null }> {
    const cur = this.notes.get(draft.id)
    if (!cur || same(cur, original)) return { note: await this.put(draft), conflictCopy: null }
    const { merged, bodyConflict } = mergeNotes(original, draft, cur)
    const note = await this.put(merged)
    const conflictCopy = bodyConflict ? await this.createConflictCopy(draft) : null
    return { note, conflictCopy }
  }

  /** A separate note holding a version whose body couldn't be merged */
  async createConflictCopy(from: Note) {
    return this.create({
      type: from.type, title: from.title ? `${from.title} (conflict copy)` : "Conflict copy",
      body: from.body, items: from.items.filter((i) => !i.deleted), colour: from.colour, background: from.background,
      labels: from.labels, cipher: from.cipher, sensitivity: from.sensitivity, conflictOf: from.id
    })
  }

  async create(partial: Partial<Note> = {}) {
    return this.put(newNote(uuid(), { ownerUid: this.uid, ...partial }))
  }

  async update(id: string, patch: Partial<Note> | ((n: Note) => Partial<Note>)) {
    const cur = this.notes.get(id)
    if (!cur) return null
    const p = typeof patch === "function" ? patch(cur) : patch
    return this.put({ ...cur, ...p })
  }

  async updateMany(ids: string[], patch: Partial<Note> | ((n: Note) => Partial<Note>)) {
    for (const id of ids) await this.update(id, patch)
  }

  /** Moves to the bin (restorable for 30 days) */
  trash(id: string) { return this.update(id, { trashedAt: Date.now(), pinned: false }) }
  restore(id: string) { return this.update(id, { trashedAt: null }) }

  /**
   * Deletes for good. Synced notes become tombstones so other devices remove
   * them too; local-only notes are simply removed.
   */
  async purge(id: string) {
    const cur = this.notes.get(id)
    if (!cur) return
    // Never reached the server: nothing to tell other devices
    if (!this.syncs || cur.rev === 0) {
      const tx = this.db.transaction(["notes", "outbox"], "readwrite")
      await tx.objectStore("notes").delete(id)
      await tx.objectStore("outbox").delete(id)
      await tx.done
      await this.dropBlobs(id)
      this.notes.delete(id)
      this.pending.delete(id)
      this.emit()
      this.channel?.postMessage({ ids: [id] })
      return
    }
    await this.put({ ...cur, deletedAt: Date.now(), title: "", body: null, bodyText: "", items: [], attachments: [], links: [], cipher: null })
    await this.dropBlobs(id)
  }

  /** Deletes a note's attachment files from this device */
  async dropBlobs(noteId: string) {
    const keys = await this.db.getAllKeysFromIndex("blobs", "byNote", noteId)
    if (!keys.length) return
    const tx = this.db.transaction("blobs", "readwrite")
    await Promise.all([...keys.map((k) => tx.store.delete(k)), tx.done])
  }

  /** Empties the bin, and removes notes binned more than 30 days ago */
  async purgeTrash(olderThanMs = 0) {
    const cutoff = Date.now() - olderThanMs
    for (const n of [...this.notes.values()]) if (n.trashedAt && n.trashedAt <= cutoff && !n.deletedAt) await this.purge(n.id)
  }

  // ── Small values ──

  async getMeta<T>(key: string): Promise<T | undefined> { return (await this.db.get("meta", key)) as T | undefined }
  async setMeta(key: string, value: unknown) { await this.db.put("meta", value, key) }
}
