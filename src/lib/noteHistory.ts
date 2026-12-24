import { Timestamp, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, writeBatch, type DocumentData, type Firestore } from "firebase/firestore"
import type { Note } from "../../shared/model"
import {
  HISTORY_KEEP_DAYS, HISTORY_SHOWN, changedHistoryFields, historyId, restorePointId, snapshotOf, snapshotTooBig, unionFields,
  type HistoryEntry, type HistoryKind, type HistoryVia
} from "../../shared/noteHistory"

// ── Note history, in the apps ─────────────────────────────────────────────────
// After a note is sent to the server, its version is saved in
// notes/{id}/history (see shared/noteHistory.ts for what an entry is). That's
// a separate, best-effort write on purpose: if it ever fails (offline a moment
// after the send, rules not deployed yet) the note itself has still synced.

const col = (db: Firestore, noteId: string) => collection(db, "notes", noteId, "history")
const expiry = (now: number) => Timestamp.fromMillis(now + HISTORY_KEEP_DAYS * 86_400_000)

/** Records an edit that was just sent: joins the current burst or starts one. Never throws */
export async function recordEdit(db: Firestore, uid: string, name: string, before: Note | null, after: Note): Promise<void> {
  try {
    if (after.deletedAt) return
    const fields = changedHistoryFields(before, after)
    if (!fields.length) return
    const snap = snapshotOf(after)
    if (snapshotTooBig(snap)) return
    const now = Date.now()
    const ref = doc(db, "notes", after.id, "history", historyId(now, "app", uid))
    const existing = before ? await getDoc(ref).catch(() => null) : null
    const have = existing?.exists() ? existing.data() : null
    await setDoc(ref, entryData({
      startedAt: typeof have?.startedAt === "number" ? have.startedAt : now, uid, name, via: "app", client: null, rev: after.rev,
      fields: unionFields(Array.isArray(have?.fields) ? have.fields : [], fields), kind: before ? "edit" : "created", note: after, now
    }))
  } catch (e) {
    console.warn("History entry not saved", e)
  }
}

/** Keeps the note as it is now, before a restore changes it, so a restore can itself be undone */
export async function saveRestorePoint(db: Firestore, uid: string, name: string, note: Note): Promise<void> {
  const snap = snapshotOf(note)
  if (snapshotTooBig(snap)) return
  const now = Date.now()
  await setDoc(doc(db, "notes", note.id, "history", restorePointId(now, uid)), entryData({
    startedAt: now, uid, name, via: "app", client: null, rev: note.rev, fields: ["restore-point"], kind: "restore-point", note, now
  }))
}

function entryData(e: { startedAt: number, uid: string, name: string, via: HistoryVia, client: string | null, rev: number, fields: string[], kind: HistoryKind, note: Note, now: number }): DocumentData {
  return {
    at: serverTimestamp(), startedAt: e.startedAt, by: e.uid, name: e.name.trim().slice(0, 80) || "Someone", via: e.via, client: e.client,
    rev: e.rev, fields: e.fields, kind: e.kind, sensitivity: e.note.sensitivity, snap: JSON.parse(JSON.stringify(snapshotOf(e.note))),
    expireAt: expiry(e.now)
  }
}

export function entryFromDoc(id: string, d: DocumentData): HistoryEntry {
  const at = d.at instanceof Timestamp ? d.at.toMillis() : typeof d.startedAt === "number" ? d.startedAt : Date.now()
  return {
    id, at, startedAt: typeof d.startedAt === "number" ? d.startedAt : at, by: String(d.by ?? ""), name: String(d.name ?? "Someone"),
    via: d.via === "mcp" || d.via === "api" ? d.via : "app", client: typeof d.client === "string" ? d.client : null, rev: Number(d.rev ?? 0),
    fields: Array.isArray(d.fields) ? d.fields.map(String) : [], kind: d.kind === "created" || d.kind === "restore-point" ? d.kind : "edit",
    sensitivity: d.sensitivity ?? "none",
    snap: { type: "text", title: "", body: null, bodyText: "", items: [], links: [], card: null, cipher: null, ...(d.snap ?? {}) }
  }
}

/** The newest versions, newest first */
export async function loadHistory(db: Firestore, noteId: string): Promise<HistoryEntry[]> {
  const snap = await getDocs(query(col(db, noteId), orderBy("at", "desc"), limit(HISTORY_SHOWN)))
  return snap.docs.map((d) => entryFromDoc(d.id, d.data()))
}

/** Deletes versions that hold readable text, once a note becomes encrypted. Best effort */
export async function scrubPlainHistory(db: Firestore, noteId: string): Promise<void> {
  try {
    const snap = await getDocs(col(db, noteId))
    const plain = snap.docs.filter((d) => d.data().sensitivity !== "encrypted")
    for (let i = 0; i < plain.length; i += 400) {
      const batch = writeBatch(db)
      for (const d of plain.slice(i, i + 400)) batch.delete(d.ref)
      await batch.commit()
    }
  } catch (e) {
    console.warn("Readable history not cleared", e)
  }
}

/** Deletes every version of a note (owner only) */
export async function clearHistory(db: Firestore, noteId: string): Promise<void> {
  const snap = await getDocs(col(db, noteId))
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = writeBatch(db)
    for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref)
    await batch.commit()
  }
}

export const deleteVersion = (db: Firestore, noteId: string, id: string) => deleteDoc(doc(db, "notes", noteId, "history", id))
