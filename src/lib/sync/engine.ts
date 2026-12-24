import {
  collection, doc, getDoc, onSnapshot, orderBy, query, runTransaction, Timestamp, where,
  type DocumentData, type Firestore, type Unsubscribe
} from "firebase/firestore"
import { contentDiffers, mergeNotes } from "../../../shared/merge"
import { RECENT_OPS, type Note } from "../../../shared/model"
import type { OutboxOp } from "../store/db"
import { uuid, type NoteStore } from "../store/noteStore"
import { call, firebase } from "../firebase"
import { recordEdit, scrubPlainHistory } from "../noteHistory"
import { cursorAfter, fromCursor, fromServer, serverTime, toCursor, toServer, type Cursor } from "./serialise"

// ── Sync engine ───────────────────────────────────────────────────────────────
//
// Local first: every edit is already safe in IndexedDB (notes + outbox) before
// the engine sees it. The engine only moves changes between IndexedDB and
// Firestore. See docs/SYNC.md for the full model.
//
// Sending: one outbox entry per note (edits coalesce). Each send is a
// Firestore transaction that reads the server copy and then:
//   • the entry's opId is already in the note's recentOps → it was applied
//     before (a crash or lost reply), so nothing is written again
//   • server rev == our base rev → write our copy as rev + 1
//   • otherwise → three-way merge (base, ours, theirs) and write that
// Transactions need the network, which is fine: they only run when online,
// and the outbox holds everything until then.
//
// Receiving: one live query for notes whose `readers` include us and whose
// server commit time is at or after our cursor. Each change is merged into
// the local copy (so open notes show others' edits) and becomes the new base.
//
// Only one tab or window per account runs the engine (Web Locks), the rest
// follow along through IndexedDB and a BroadcastChannel.

export type SyncPhase = "idle" | "offline" | "syncing" | "synced" | "error" | "follower"

export interface SyncStatus {
  phase: SyncPhase
  pending: number
  lastError: string | null
  lastSyncedAt: number | null
}

type Events = { conflict: (n: Note) => void, lostAccess: (n: Note) => void }

const MANIFEST_EVERY = 24 * 3_600_000
const MAX_BACKOFF = 5 * 60_000

export class SyncEngine {
  private stopped = false
  private unsub: Unsubscribe | null = null
  private running: Promise<void> | null = null
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private releaseLock: (() => void) | null = null
  private channel: BroadcastChannel | null = null
  private listeners = new Set<() => void>()
  status: SyncStatus = { phase: "idle", pending: 0, lastError: null, lastSyncedAt: null }
  on: Partial<Events> = {}

  constructor(private store: NoteStore, private db: Firestore, private uid: string) {}

  // ── Lifecycle ──

  start() {
    this.channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`notes-sync-${this.uid}`) : null
    if (this.channel) this.channel.onmessage = (e) => { if (e.data?.status && this.status.phase === "follower") this.setStatus({ ...e.data.status, phase: "follower" }) }
    const lead = () => {
      if (this.stopped) return
      this.store.onQueued = () => this.kick(1200)
      window.addEventListener("online", this.onOnline)
      window.addEventListener("offline", this.onOffline)
      document.addEventListener("visibilitychange", this.onVisible)
      this.listen()
      this.kick(0)
      void this.maybeManifest()
    }
    if ("locks" in navigator) {
      this.setStatus({ phase: "follower" })
      void navigator.locks.request(`notes-sync-${this.uid}`, () => new Promise<void>((release) => {
        this.releaseLock = release
        if (this.stopped) { release(); return }
        this.setStatus({ phase: navigator.onLine ? "idle" : "offline" })
        lead()
      }))
    } else {
      lead()
    }
  }

  stop() {
    this.stopped = true
    this.unsub?.()
    if (this.timer) clearTimeout(this.timer)
    window.removeEventListener("online", this.onOnline)
    window.removeEventListener("offline", this.onOffline)
    document.removeEventListener("visibilitychange", this.onVisible)
    this.store.onQueued = null
    this.releaseLock?.()
    this.channel?.close()
    this.listeners.clear()
  }

  private onOnline = () => { this.setStatus({ phase: "idle" }); this.listen(); this.kick(0) }
  private onOffline = () => this.setStatus({ phase: "offline" })
  private onVisible = () => { if (document.visibilityState === "visible") this.kick(0) }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getStatus = () => this.status

  private setStatus(p: Partial<SyncStatus>) {
    this.status = { ...this.status, pending: this.store.pendingCount(), ...p }
    this.listeners.forEach((f) => f())
    if (this.status.phase !== "follower") this.channel?.postMessage({ status: this.status })
  }

  /** Manual refresh: re-listen, send everything now and check for anything missed */
  async refresh() {
    this.listen()
    await this.flush(true)
    await this.manifest()
  }

  // ── Sending ──

  /** Runs the send loop soon (debounced) */
  kick(delay = 0) {
    if (this.stopped || this.status.phase === "follower") return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.flush(false) }, delay)
  }

  private async flush(force: boolean) {
    if (this.running) { this.again = true; return this.running }
    this.running = (async () => {
      do {
        this.again = false
        await this.sendDue(force)
      } while (this.again && !this.stopped)
    })()
    try { await this.running } finally { this.running = null }
  }

  private async sendDue(force: boolean) {
    if (!navigator.onLine) { this.setStatus({ phase: "offline" }); return }
    const ops = await this.store.db.getAll("outbox")
    const now = Date.now()
    const due = ops.filter((o) => force || o.nextAttemptAt <= now).sort((a, b) => a.queuedAt - b.queuedAt)
    if (!due.length) {
      this.setStatus(ops.length ? {} : { phase: "synced", lastError: null, lastSyncedAt: Date.now() })
      this.scheduleRetry(ops)
      return
    }
    this.setStatus({ phase: "syncing" })
    let failed: string | null = null
    for (const op of due) {
      if (this.stopped) return
      try {
        await this.sendOne(op)
      } catch (e) {
        failed = errorText(e)
        await this.backoff(op, e)
      }
    }
    const left = await this.store.db.getAll("outbox")
    if (failed) this.setStatus({ phase: navigator.onLine ? "error" : "offline", lastError: failed })
    else if (!left.length) this.setStatus({ phase: "synced", lastError: null, lastSyncedAt: Date.now() })
    else this.again = left.some((o) => o.nextAttemptAt <= Date.now())
    this.scheduleRetry(left)
  }

  private scheduleRetry(ops: OutboxOp[]) {
    if (!ops.length) return
    const next = Math.min(...ops.map((o) => o.nextAttemptAt))
    this.kick(Math.max(1000, next - Date.now()))
  }

  private async sendOne(op: OutboxOp) {
    const local = await this.store.db.get("notes", op.noteId)
    const base = await this.store.db.get("base", op.noteId)
    if (!local) { await this.store.db.delete("outbox", op.noteId); return }
    const ref = doc(this.db, "notes", op.noteId)
    let bodyConflict = false
    // What this send changed, for the note's history (set only when it wrote)
    let wrote = null as { before: Note | null, after: Note } | null

    const result = await runTransaction(this.db, async (tx) => {
      wrote = null
      const snap = await tx.get(ref)
      if (!snap.exists()) {
        // Gone from the server (purged after its 30-day tombstone): nothing to send
        if (local.rev > 0) return null
        const created: Note = { ...local, ownerUid: this.uid, readers: [this.uid], sharedWith: [], people: {}, rev: 1, recentOps: [op.opId], updatedBy: this.uid, updatedVia: null }
        tx.set(ref, toServer(created))
        wrote = { before: null, after: created }
        return created
      }
      const server = fromServer(snap.id, snap.data())
      if (server.recentOps.includes(op.opId)) return server
      let next: Note
      if (base && server.rev === base.rev) next = { ...local }
      else {
        const m = mergeNotes(base ?? server, local, server)
        next = m.merged
        bodyConflict = m.bodyConflict
      }
      const isOwner = server.ownerUid === this.uid
      next = {
        ...next,
        id: server.id,
        ownerUid: server.ownerUid,
        readers: server.readers,
        people: server.people,
        createdAt: server.createdAt,
        // Only the owner can change who a note is shared with
        groupIds: isOwner ? next.groupIds : server.groupIds,
        sharedWith: isOwner ? next.sharedWith.filter((u) => server.sharedWith.includes(u)) : server.sharedWith,
        rev: server.rev + 1,
        recentOps: [...server.recentOps, op.opId].slice(-RECENT_OPS),
        updatedBy: this.uid,
        updatedVia: null
      }
      tx.set(ref, toServer(next))
      wrote = { before: server, after: next }
      return next
    })

    await this.afterSend(op, local, result)
    if (wrote) await this.recordHistory(wrote)
    if (bodyConflict) {
      const copy = await this.store.createConflictCopy(local)
      this.on.conflict?.(copy)
    }
  }

  /** Saves the version just sent to the note's history. Best effort: the note has already synced */
  private async recordHistory({ before, after }: { before: Note | null, after: Note }) {
    try {
      const user = firebase().auth.currentUser
      const name = user?.displayName || user?.email?.split("@")[0] || "Someone"
      await recordEdit(this.db, this.uid, name, before, after)
      // A note that has just been encrypted mustn't leave readable versions behind
      if (before && after.sensitivity === "encrypted" && before.sensitivity !== "encrypted") await scrubPlainHistory(this.db, after.id)
    } catch (e) {
      console.warn("History not saved", e)
    }
  }

  /** Records a successful send; keeps any edits made while it was in flight */
  private async afterSend(op: OutboxOp, sent: Note, result: Note | null) {
    const id = op.noteId
    let conflictFrom: Note | null = null
    const tx = this.store.db.transaction(["notes", "base", "outbox"], "readwrite")
    const nowLocal = await tx.objectStore("notes").get(id)
    const nowOp = await tx.objectStore("outbox").get(id)
    if (!result) {
      await tx.objectStore("notes").delete(id)
      await tx.objectStore("base").delete(id)
      await tx.objectStore("outbox").delete(id)
    } else {
      await tx.objectStore("base").put(result)
      if (!nowLocal) {
        // Deleted here while the first send was in flight: tell the server too
        await tx.objectStore("notes").put(tombstone(result))
        await tx.objectStore("outbox").put(newOp(id))
      } else if (!nowOp || nowOp.lv === op.lv) {
        await tx.objectStore("notes").put(result)
        await tx.objectStore("outbox").delete(id)
      } else {
        // More edits arrived mid-send: rebase them onto what the server has now
        const m = mergeNotes(sent, nowLocal, result)
        await tx.objectStore("notes").put({ ...m.merged, rev: result.rev, recentOps: result.recentOps, readers: result.readers })
        await tx.objectStore("outbox").put({ ...nowOp, opId: uuid(), attempts: 0, nextAttemptAt: Date.now(), lastError: null })
        if (m.bodyConflict) conflictFrom = nowLocal
      }
    }
    await tx.done
    this.store.announce([id])
    if (conflictFrom) this.on.conflict?.(await this.store.createConflictCopy(conflictFrom))
  }

  private async backoff(op: OutboxOp, e: unknown) {
    const code = (e as { code?: string })?.code
    if (code === "permission-denied") {
      // Lost access (removed from a group or share) or the note is no longer ours to edit.
      // Keep the unsent edits as a private copy, then drop the shared one.
      const ref = doc(this.db, "notes", op.noteId)
      const readable = await getDoc(ref).then(() => true, () => false)
      if (!readable) {
        const local = await this.store.db.get("notes", op.noteId)
        await this.dropLocal(op.noteId)
        if (local && !local.deletedAt) {
          const copy = await this.store.createConflictCopy({ ...local, title: local.title || "Recovered note" })
          this.on.lostAccess?.(copy)
        }
        return
      }
    }
    const attempts = op.attempts + 1
    const delay = Math.min(MAX_BACKOFF, 1000 * 2 ** Math.min(attempts, 9)) * (0.75 + Math.random() * 0.5)
    const cur = await this.store.db.get("outbox", op.noteId)
    if (cur) await this.store.db.put("outbox", { ...cur, attempts, nextAttemptAt: Date.now() + delay, lastError: errorText(e) })
  }

  // ── Receiving ──

  private listen() {
    if (this.stopped || this.status.phase === "follower") return
    this.unsub?.()
    void this.store.getMeta<Cursor>("cursor").then((cursor) => {
      if (this.stopped) return
      const q = query(
        collection(this.db, "notes"),
        where("readers", "array-contains", this.uid),
        where("serverUpdatedAt", ">=", cursor ? fromCursor(cursor) : new Timestamp(0, 0)),
        orderBy("serverUpdatedAt")
      )
      this.unsub = onSnapshot(q, (snap) => { void this.receive(snap.docChanges().map((c) => ({ type: c.type, id: c.doc.id, data: c.doc.data() }))) },
        (e) => this.setStatus({ phase: navigator.onLine ? "error" : "offline", lastError: errorText(e) }))
    })
  }

  private async receive(changes: { type: "added" | "modified" | "removed", id: string, data: DocumentData }[]) {
    let cursor = (await this.store.getMeta<Cursor>("cursor")) ?? null
    const touched: string[] = []
    const conflicts: Note[] = []
    for (const c of changes) {
      if (c.type === "removed") {
        // Left our query: either our access went, or it moved past the cursor window
        const still = await getDoc(doc(this.db, "notes", c.id)).then((s) => s.exists(), () => false)
        if (!still) { await this.dropLocal(c.id); touched.push(c.id) }
        continue
      }
      const remote = fromServer(c.id, c.data)
      const t = serverTime(c.data)
      if (t && cursorAfter(cursor, toCursor(t))) cursor = toCursor(t)
      const conflict = await this.applyRemote(remote)
      if (conflict) conflicts.push(conflict)
      touched.push(c.id)
    }
    if (cursor) await this.store.setMeta("cursor", cursor)
    if (touched.length) this.store.announce(touched)
    for (const n of conflicts) this.on.conflict?.(await this.store.createConflictCopy(n))
    if (this.status.phase !== "syncing" && !this.store.pendingCount()) this.setStatus({ phase: "synced", lastSyncedAt: Date.now() })
  }

  /** Brings one server copy in. Returns our local version if its body clashed */
  async applyRemote(remote: Note): Promise<Note | null> {
    const tx = this.store.db.transaction(["notes", "base", "outbox"], "readwrite")
    const base = await tx.objectStore("base").get(remote.id)
    const local = await tx.objectStore("notes").get(remote.id)
    const op = await tx.objectStore("outbox").get(remote.id)
    let clash: Note | null = null
    if (base && base.rev >= remote.rev) { await tx.done; return null }
    await tx.objectStore("base").put(remote)
    if (!op || !local) {
      await tx.objectStore("notes").put(remote)
    } else {
      // We have unsent edits: show the merge now, send it next
      const m = mergeNotes(base ?? remote, local, remote)
      await tx.objectStore("notes").put({ ...m.merged, rev: remote.rev, recentOps: remote.recentOps, readers: remote.readers })
      if (m.bodyConflict) clash = local
      if (!contentDiffers(m.merged, remote)) await tx.objectStore("outbox").delete(remote.id)
    }
    await tx.done
    return clash
  }

  private async dropLocal(id: string) {
    const tx = this.store.db.transaction(["notes", "base", "outbox"], "readwrite")
    await Promise.all([tx.objectStore("notes").delete(id), tx.objectStore("base").delete(id), tx.objectStore("outbox").delete(id), tx.done])
    this.store.announce([id])
  }

  // ── Catch-up check ──
  // A live query can't tell us about notes we lost access to without them
  // changing. Once a day (and on manual refresh) we ask the server which
  // notes we can read, drop the rest and fetch any we've fallen behind on.

  private async maybeManifest() {
    const last = (await this.store.getMeta<number>("manifestAt")) ?? 0
    if (Date.now() - last > MANIFEST_EVERY) await this.manifest()
  }

  async manifest() {
    if (!navigator.onLine || this.status.phase === "follower") return
    try {
      const { notes } = await call<Record<string, never>, { notes: { id: string, rev: number }[] }>("syncManifest", {})
      const server = new Map(notes.map((n) => [n.id, n.rev]))
      const local = await this.store.db.getAll("base")
      const pending = new Set(await this.store.db.getAllKeys("outbox"))
      const gone = local.filter((n) => !server.has(n.id) && !pending.has(n.id))
      for (const n of gone) await this.dropLocal(n.id)
      const behind = notes.filter((n) => (local.find((l) => l.id === n.id)?.rev ?? 0) < n.rev)
      for (const n of behind.slice(0, 200)) {
        const snap = await getDoc(doc(this.db, "notes", n.id))
        if (snap.exists()) await this.applyRemote(fromServer(snap.id, snap.data()))
      }
      if (behind.length) this.store.announce(behind.map((n) => n.id))
      await this.store.setMeta("manifestAt", Date.now())
    } catch (e) {
      console.warn("Manifest check failed", e)
    }
  }
}

const newOp = (noteId: string): OutboxOp => ({ noteId, opId: uuid(), lv: 1, queuedAt: Date.now(), attempts: 0, nextAttemptAt: Date.now(), lastError: null })
const tombstone = (n: Note): Note => ({ ...n, deletedAt: Date.now(), title: "", body: null, bodyText: "", items: [], attachments: [], links: [], cipher: null })

export function errorText(e: unknown): string {
  const code = (e as { code?: string })?.code
  if (code === "unavailable") return "Can't reach the server"
  if (code === "permission-denied") return "Not allowed"
  if (code === "unauthenticated") return "Signed out"
  return e instanceof Error ? e.message.replace(/^Firebase: /, "") : String(e)
}
