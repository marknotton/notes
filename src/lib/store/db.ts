import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from "idb"
import type { Note } from "../../../shared/model"

// ── IndexedDB: the source of truth on each device ─────────────────────────────
// One database per account ("notes-<uid>") plus one for signed-out use
// ("notes-local"), so accounts never see each other's notes, pending changes
// or keys on a shared device.
//
// notes:  what the user sees, including edits not yet synced
// base:   the last server copy of each note, the common ancestor for merges
// outbox: at most one pending change per note (coalesced), see sync.ts
// meta:   sync cursor, labels and other small values
// blobs:  attachment files: waiting to upload, or a local copy once uploaded

export interface OutboxOp {
  noteId: string
  /** Sent with the write and remembered by the server, so a retry is applied once */
  opId: string
  /** Bumped on every local save, so the worker knows if more edits came in mid-send */
  lv: number
  queuedAt: number
  attempts: number
  nextAttemptAt: number
  lastError: string | null
}

/**
 * An attachment's file on this device. Waiting to upload while `uploaded` is
 * false; afterwards it stays as a local copy so pictures show offline.
 */
export interface PendingBlob { id: string, noteId: string, blob: Blob, name: string, mime: string, queuedAt: number, uploaded?: boolean }

interface NotesSchema extends DBSchema {
  notes: { key: string, value: Note }
  base: { key: string, value: Note }
  outbox: { key: string, value: OutboxOp, indexes: { byNext: number } }
  meta: { key: string, value: unknown }
  blobs: { key: string, value: PendingBlob, indexes: { byNote: string } }
}

export type NotesDb = IDBPDatabase<NotesSchema>

export const dbName = (scope: string) => `notes-${scope}`

export function openNotesDb(scope: string): Promise<NotesDb> {
  return openDB<NotesSchema>(dbName(scope), 1, {
    upgrade(db) {
      db.createObjectStore("notes", { keyPath: "id" })
      db.createObjectStore("base", { keyPath: "id" })
      db.createObjectStore("outbox", { keyPath: "noteId" }).createIndex("byNext", "nextAttemptAt")
      db.createObjectStore("meta")
      db.createObjectStore("blobs", { keyPath: "id" }).createIndex("byNote", "noteId")
    }
  })
}

/** Removes everything this device holds for an account (sign out → "remove from this device") */
export const deleteNotesDb = (scope: string) => deleteDB(dbName(scope))
