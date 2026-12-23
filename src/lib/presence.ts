import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore"
import { firebase, firebaseConfigured } from "./firebase"

// ── Who's typing in a shared note ─────────────────────────────────────────────
// Each person with the note open writes `notes/{id}/presence/{uid}` while they
// type (at most every few seconds). Readers don't compare clocks: a person
// counts as typing for a few seconds after we *received* a fresh stamp from them.
// Nothing here ever holds note text.

export const TYPING_MS = 6000
export const PING_EVERY_MS = 3000

export interface Seen { uid: string, name: string, stamp: number | null, seenAt: number }

/** Names of the people (other than us) who were seen typing within the last few seconds */
export function activeTypers(seen: Iterable<Seen>, now: number, selfUid: string): string[] {
  const out: string[] = []
  for (const s of seen) if (s.uid !== selfUid && s.seenAt > 0 && now - s.seenAt < TYPING_MS) out.push(s.name || "Someone")
  return out
}

/** "Sam is typing…", "Sam and Lizzie are typing…", "3 people are typing…" */
export function typingLabel(names: string[]): string {
  if (names.length === 0) return ""
  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  return `${names.length} people are typing…`
}

export const presenceAvailable = () => firebaseConfigured

/** Starts listening and returns a pinger and a stop function. `onChange` gets the current typers */
export function joinPresence(noteId: string, onChange: (names: string[]) => void): { ping: () => void, leave: () => void } {
  const { auth, db } = firebase()
  const me = auth.currentUser
  if (!me) return { ping: () => {}, leave: () => {} }
  const mine = doc(db, "notes", noteId, "presence", me.uid)
  const name = (me.displayName ?? "").split(" ")[0] || "Someone"
  const seen = new Map<string, Seen>()
  let lastPing = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const emit = () => {
    const now = Date.now()
    const names = activeTypers(seen.values(), now, me.uid)
    onChange(names)
    if (timer) clearTimeout(timer)
    const soonest = [...seen.values()].filter((s) => s.uid !== me.uid && s.seenAt > 0 && now - s.seenAt < TYPING_MS).map((s) => s.seenAt + TYPING_MS - now)
    timer = soonest.length ? setTimeout(emit, Math.min(...soonest) + 50) : null
  }
  const off = onSnapshot(collection(db, "notes", noteId, "presence"), (snap) => {
    for (const c of snap.docChanges()) {
      if (c.type === "removed") { seen.delete(c.doc.id); continue }
      const d = c.doc.data({ serverTimestamps: "estimate" })
      const stamp = typeof d.typingAt?.toMillis === "function" ? (d.typingAt.toMillis() as number) : null
      const prev = seen.get(c.doc.id)
      // The first snapshot is history, not typing: only a stamp that changes while we watch counts
      const fresh = !!prev && prev.stamp !== stamp
      seen.set(c.doc.id, { uid: c.doc.id, name: String(d.name ?? ""), stamp, seenAt: fresh ? Date.now() : (prev?.seenAt ?? 0) })
    }
    emit()
  }, () => { /* presence is a nicety: a denied or failed listener just shows nothing */ })
  return {
    ping: () => {
      const now = Date.now()
      if (now - lastPing < PING_EVERY_MS) return
      lastPing = now
      void setDoc(mine, { uid: me.uid, name, typingAt: serverTimestamp() }).catch(() => {})
    },
    leave: () => { off(); if (timer) clearTimeout(timer); void deleteDoc(mine).catch(() => {}) }
  }
}
