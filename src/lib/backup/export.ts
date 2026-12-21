import { toBackupNote, BACKUP_FORMAT, BACKUP_VERSION, noteChecksum, sha256Bytes, type BackupBlob, type BackupFile, type BackupNote, type BackupProblem } from "../../../shared/backup"
import type { Note } from "../../../shared/model"
import { APP_VERSION } from "../about"
import type { Vault } from "../crypto/vault"
import { errorMessage, isAndroidApp, isDesktop } from "../platform"
import type { AppSettings } from "../settings"
import type { NoteStore } from "../store/noteStore"
import { protect } from "./container"
import { backupExtensions } from "./extensions"
import { bytesOf, writeZip, type ZipInput } from "./zip"

/** Base64 of bytes, in slices so a big picture doesn't overflow the call stack */
export function bytesToB64(b: Uint8Array): string {
  let out = ""
  for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[])
  return btoa(out)
}

// ── Making a backup ───────────────────────────────────────────────────────────
// Reads everything from this device's database (the source of truth): every
// note, including the bin and the archive, with its pictures. Pictures that
// aren't on this device are fetched from Storage. Whatever can't be read is
// listed in the file and shown to the person; nothing is dropped quietly.

export interface ExportOptions {
  store: NoteStore
  vault: Vault | null
  groups: { id: string, name: string }[]
  settings: AppSettings | null
  /** Write encrypted notes as readable text instead of keeping them sealed. Needs the vault unlocked */
  readable: boolean
  /** One .json with pictures inside it (default for people), or a zip with pictures as separate files */
  format?: "json" | "zip"
  /** Wrap the whole file in a password */
  password?: string
  /** Gets a picture that isn't on this device from the server */
  fetchRemote?: (path: string) => Promise<Blob>
  onProgress?: (phase: string, done: number, total: number) => void
  /** For tests */
  rounds?: number
}

export interface ExportResult {
  blob: Blob
  filename: string
  mime: string
  file: BackupFile
  protectedWithPassword: boolean
}

const pad = (n: number) => String(n).padStart(2, "0")
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`

const README = `This is a backup made by Notes.

backup.json   Your notes, labels and settings, as plain JSON you can read.
blobs/        Your pictures, one file per picture, named by id. backup.json says which note each belongs to.

To restore it, open Notes, go to Settings > Backup and restore, and choose this file.
Encrypted notes are either still encrypted in backup.json (they need your passphrase to read) or, if you chose to export them as readable, written as plain text. Look for "exportedDecrypted": true.
`

export async function createBackup(o: ExportOptions): Promise<ExportResult> {
  const { store, vault } = o
  const progress = o.onProgress ?? (() => {})
  const problems: BackupProblem[] = []
  const all = await store.db.getAll("notes")
  const live = all.filter((n) => !n.deletedAt).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))

  // Notes
  const records: BackupNote[] = []
  let readableCount = 0, sealedCount = 0
  for (let i = 0; i < live.length; i++) {
    const src = live[i]
    let note: Note = src
    let exportedDecrypted = false
    if (src.sensitivity === "encrypted") {
      if (o.readable && src.cipher) {
        try {
          if (!vault?.encryptedOpen) throw new Error("Encrypted notes are locked")
          note = { ...(await vault.openForEditing(src)), cipher: null }
          exportedDecrypted = true
        } catch (e) {
          // Never lose it because it couldn't be opened: keep it sealed, and say so
          problems.push({ kind: "decrypt-failed", noteId: src.id, message: `An encrypted note couldn't be read, so it was kept sealed (${errorMessage(e)})` })
        }
      }
      if (exportedDecrypted) readableCount++; else sealedCount++
    }
    const clean = toBackupNote(note)
    records.push({ id: clean.id, sha256: await noteChecksum(clean), ...(exportedDecrypted ? { exportedDecrypted: true } : {}), note: clean })
    if (i % 25 === 24) { progress("Notes", i + 1, live.length); await new Promise<void>((r) => setTimeout(r, 0)) }
  }
  progress("Notes", live.length, live.length)

  // Pictures
  const asJson = (o.format ?? "json") === "json"
  const jsonPictures: [string, string][] = []
  const entries: ZipInput[] = []
  const blobs: BackupBlob[] = []
  const seen = new Set<string>()
  const atts = records.flatMap((r) => r.note.attachments.map((a) => ({ noteId: r.id, a })))
  let bytesTotal = 0
  for (let i = 0; i < atts.length; i++) {
    const { noteId, a } = atts[i]
    progress("Pictures", i, atts.length)
    if (seen.has(a.id)) continue
    seen.add(a.id)
    let blob: Blob | undefined
    try { blob = (await store.db.get("blobs", a.id))?.blob } catch (e) {
      problems.push({ kind: "picture-unreadable", noteId, attachmentId: a.id, message: `${a.name}: couldn't be read from this device (${errorMessage(e)})` })
      continue
    }
    if (!blob && a.path && o.fetchRemote) {
      try { blob = await o.fetchRemote(a.path) } catch (e) {
        problems.push({ kind: "picture-missing", noteId, attachmentId: a.id, message: `${a.name}: not on this device and couldn't be downloaded (${errorMessage(e)})` })
        continue
      }
    }
    if (!blob) {
      problems.push({ kind: "picture-missing", noteId, attachmentId: a.id, message: `${a.name}: not on this device${a.path ? "" : " and never uploaded"}` })
      continue
    }
    const bytes = await bytesOf(blob)
    blobs.push({ id: a.id, noteId, name: a.name, mime: a.mime, size: bytes.length, sha256: await sha256Bytes(bytes) })
    if (asJson) jsonPictures.push([a.id, bytesToB64(bytes)])
    else entries.push({ name: `blobs/${a.id}`, data: new Blob([bytes], { type: a.mime }) })
    bytesTotal += bytes.length
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  progress("Pictures", atts.length, atts.length)

  // Anything else that registered itself
  const extensions: Record<string, unknown> = {}
  for (const ext of backupExtensions()) {
    try {
      const got = await ext.collect(store)
      extensions[ext.key] = got.data
      for (const m of got.problems ?? []) problems.push({ kind: "extension-failed", noteId: "", message: m })
    } catch (e) {
      problems.push({ kind: "extension-failed", noteId: "", message: `${ext.key} couldn't be saved (${errorMessage(e)})` })
    }
  }

  const labels = [...new Set(live.flatMap((n) => n.labels))].sort((a, b) => a.localeCompare(b))
  const now = new Date()
  const file: BackupFile = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_VERSION,
    appVersion: APP_VERSION,
    exportedAt: now.getTime(),
    source: isAndroidApp ? "android" : isDesktop ? "desktop" : "web",
    encryptedNotes: readableCount && sealedCount ? "mixed" : readableCount ? "readable" : sealedCount ? "sealed" : "none",
    counts: {
      notes: live.length,
      trashed: live.filter((n) => n.trashedAt).length,
      archived: live.filter((n) => n.archived).length,
      labels: labels.length,
      pictures: blobs.length,
      picturesBytes: bytesTotal,
      encrypted: live.filter((n) => n.sensitivity === "encrypted").length,
      locked: live.filter((n) => n.sensitivity === "locked").length,
      shared: live.filter((n) => n.sharedWith.length || n.groupIds.length).length,
      skippedDeletedMarkers: all.length - live.length
    },
    notes: records,
    blobs,
    labels,
    groups: o.groups.map((g) => ({ id: g.id, name: g.name })),
    settings: o.settings ?? null,
    extensions,
    problems
  }

  progress("Packing", 0, 1)
  let out: Blob
  if (asJson) {
    // One file: the notes, then every picture as base64 text under "blobData"
    const head = JSON.stringify(file, null, 1)
    const parts: BlobPart[] = [head.slice(0, head.lastIndexOf("}")).trimEnd(), ',\n "blobData": {']
    jsonPictures.forEach(([id, b64], i) => parts.push(`${i ? "," : ""}\n  ${JSON.stringify(id)}: "${b64}"`))
    parts.push("\n }\n}\n")
    out = new Blob(parts, { type: "application/json" })
  } else {
    const json = new TextEncoder().encode(JSON.stringify(file, null, 1))
    out = await writeZip([{ name: "README.txt", data: new TextEncoder().encode(README) }, { name: "backup.json", data: json }, ...entries], { now })
  }
  if (o.password) out = await protect(out, o.password, { rounds: o.rounds, onProgress: (d, t) => progress("Protecting", d, t) })
  progress("Packing", 1, 1)

  await store.setMeta("lastBackup", { at: file.exportedAt, notes: live.length, pictures: blobs.length, problems: problems.length })
  const protectedWithPassword = !!o.password
  return {
    blob: out,
    filename: `notes-backup-${stamp(now)}.${protectedWithPassword ? "notesbackup" : asJson ? "json" : "zip"}`,
    mime: protectedWithPassword ? "application/octet-stream" : asJson ? "application/json" : "application/zip",
    file, protectedWithPassword
  }
}
