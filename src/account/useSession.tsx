import { useCallback, useEffect, useRef, useState } from "react"
import type { User } from "firebase/auth"
import { doc, onSnapshot } from "firebase/firestore"
import type { useDialogs } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { signOut } from "../lib/auth"
import { firebase } from "../lib/firebase"
import { deleteNotesDb } from "../lib/store/db"
import { NoteStore } from "../lib/store/noteStore"
import { SyncEngine } from "../lib/sync/engine"
import { copyBlobs, Uploader } from "../lib/attachments"

// ── One account at a time ─────────────────────────────────────────────────────
// Each account gets its own IndexedDB database (notes-<uid>): notes, the base
// copies used for merging, the outbox and sync cursor. Signed out, notes live
// in notes-local and never sync. Nothing is shared between scopes.
//
// Signing out (or being signed out, or a different account signing in)
// deletes the previous account's database from this device, then reloads so
// no in-memory copy survives either. Notes made while signed out can be moved
// into an account the first time it signs in on this device.

const LAST_UID = "notes:lastUid"
const readLastUid = () => { try { return localStorage.getItem(LAST_UID) } catch { return null } }
const writeLastUid = (uid: string | null) => { try { if (uid) localStorage.setItem(LAST_UID, uid); else localStorage.removeItem(LAST_UID) } catch { /* private mode */ } }

export interface Session {
  store: NoteStore | null
  engine: SyncEngine | null
  /** Signs out after checking for unsynced changes, and clears this device */
  signOutHere: () => Promise<void>
  /** Clears this device after the account was deleted */
  forget: () => Promise<void>
}

export function useSession(user: User | null, ready: boolean, dialogs: ReturnType<typeof useDialogs>): Session {
  const [store, setStore] = useState<NoteStore | null>(null)
  const [engine, setEngine] = useState<SyncEngine | null>(null)
  const dialogsRef = useRef(dialogs)
  dialogsRef.current = dialogs
  const uid = user?.uid ?? null

  useEffect(() => {
    if (!ready) return
    let live = true
    let s: NoteStore | null = null
    let e: SyncEngine | null = null
    let offAcl: (() => void) | null = null
    let up: Uploader | null = null

    void (async () => {
      // A different account (or none) than last time: the old one's data goes
      const last = readLastUid()
      if (last && last !== uid) await deleteNotesDb(last).catch(() => {})
      writeLastUid(uid)

      s = await NoteStore.open(uid ?? "local", uid)
      if (!live) { s.close(); return }
      if (uid) {
        e = new SyncEngine(s, firebase().db, uid)
        e.on.conflict = (n) => toast(`Two devices changed "${n.title || "a note"}" at once. Both versions are kept`)
        e.on.lostAccess = (n) => toast(`You no longer have access to a shared note. Your unsent changes were saved as "${n.title}"`)
        e.start()
        up = new Uploader(s)
        up.start()
        // Losing access anywhere bumps users/{uid}.aclVersion: check at once
        let first = true
        offAcl = onSnapshot(doc(firebase().db, "users", uid), () => { if (!first) void e?.manifest(); first = false }, () => {})
      }
      setStore(s)
      setEngine(e)
      if (uid) void offerMove(s, dialogsRef.current)
    })()

    return () => {
      live = false
      offAcl?.()
      up?.stop()
      e?.stop()
      s?.close()
      setStore(null)
      setEngine(null)
    }
  }, [ready, uid])

  const forget = useCallback(async () => {
    const id = uid
    engine?.stop()
    store?.close()
    await signOut().catch(() => {})
    if (id) await deleteNotesDb(id).catch(() => {})
    writeLastUid(null)
    location.reload()
  }, [uid, engine, store])

  const signOutHere = useCallback(async () => {
    const pending = store?.pendingCount() ?? 0
    const ok = await dialogsRef.current.confirm({
      title: "Sign out?",
      body: pending
        ? <><strong>{pending === 1 ? "1 note hasn't" : `${pending} notes haven't`} synced yet</strong> and will be lost if you sign out now. Go online and wait for "All changes synced" first to keep {pending === 1 ? "it" : "them"}.</>
        : "Your notes will be removed from this device. They stay safe in your account.",
      confirmLabel: pending ? "Sign out anyway" : "Sign out",
      danger: pending > 0
    })
    if (ok) await forget()
  }, [store, forget])

  return { store, engine, signOutHere, forget }
}

/** Offers to move notes made while signed out into the account */
async function offerMove(account: NoteStore, dialogs: ReturnType<typeof useDialogs>) {
  const local = await NoteStore.open("local", null)
  const notes = local.getSnapshot().filter((n) => !n.deletedAt)
  local.close()
  if (!notes.length) return
  const move = await dialogs.confirm({
    title: "Add your notes to this account?",
    body: `You have ${notes.length === 1 ? "1 note" : `${notes.length} notes`} on this device from before you signed in. Add ${notes.length === 1 ? "it" : "them"} to your account so ${notes.length === 1 ? "it syncs" : "they sync"}? If you don't, they stay here for when you're signed out.`,
    confirmLabel: "Add to my account"
  })
  if (!move) return
  await moveLocalNotes(account)
  toast(`Added ${notes.length === 1 ? "1 note" : `${notes.length} notes`} to your account`)
}

/** Copies every signed-out note into an account store, then empties notes-local */
export async function moveLocalNotes(account: NoteStore) {
  const local = await NoteStore.open("local", null)
  const notes = local.getSnapshot().filter((n) => !n.deletedAt)
  local.close()
  const from = await NoteStore.open("local", null)
  for (const n of notes) {
    await copyBlobs(from, account, n.id)
    await account.put({ ...n, ownerUid: account.uid, readers: [], sharedWith: [], groupIds: [], people: {}, rev: 0, recentOps: [], attachments: n.attachments.map((a) => ({ ...a, path: null })) })
  }
  from.close()
  await deleteNotesDb("local")
  return notes.length
}
