import { z } from "zod"
import { CONTENT_FIELDS, normaliseNote, type Attachment, type Note, type RichNode } from "./model"
import { contentDiffers } from "./merge"

// ── Backup file format ────────────────────────────────────────────────────────
// Pure logic for the full backup: the shape of the file, checking it, and
// deciding what an import does. No browser or storage code lives here, so it
// can be tested on its own. See docs/BACKUP.md for the human version.
//
// A backup is a zip holding `backup.json` and a `blobs/` folder of picture
// files. backup.json is what this file describes. It can be wrapped in a
// password-protected container (src/lib/backup/container.ts), which is not
// part of the format itself.
//
// Rules that keep it safe to extend:
//  - Readers ignore fields they don't know (older apps open newer files).
//  - Anything new goes in `extensions` under its own key, or as a new
//    optional field. Raise BACKUP_VERSION only for a change old readers can't cope with.

export const BACKUP_FORMAT = "notes-backup"
export const BACKUP_VERSION = 1

/** What each note record looks like in the file */
export interface BackupNote {
  id: string
  /** SHA-256 (hex) of the canonical JSON of `note`, to catch damage and edits */
  sha256: string
  /**
   * True when this was an encrypted note that was written out as readable text
   * (title, body, items, card) on purpose. On import it is encrypted again
   * with the account's current key. Its `sensitivity` is still "encrypted".
   */
  exportedDecrypted?: boolean
  note: Note
}

export interface BackupBlob { id: string, noteId: string, name: string, mime: string, size: number, sha256: string }

export interface BackupProblem {
  kind: "picture-missing" | "picture-unreadable" | "decrypt-failed" | "extension-failed"
  noteId: string
  attachmentId?: string
  message: string
}

export interface BackupCounts {
  notes: number, trashed: number, archived: number, labels: number, pictures: number, picturesBytes: number
  encrypted: number, locked: number, shared: number, skippedDeletedMarkers: number
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT
  formatVersion: number
  appVersion: string
  exportedAt: number
  /** Where it was made: "web", "desktop", "android". Never an account id or email */
  source: string
  /** How encrypted notes were written */
  encryptedNotes: "sealed" | "readable" | "mixed" | "none"
  counts: BackupCounts
  notes: BackupNote[]
  blobs: BackupBlob[]
  labels: string[]
  /** Names of the groups notes were shared with. Shares themselves can't be restored */
  groups: { id: string, name: string }[]
  /** Device settings (see src/lib/settings.ts), or null if left out */
  settings: unknown
  /** Anything else a part of the app wants kept (label themes, say). Unknown keys are carried and ignored */
  extensions: Record<string, unknown>
  /** What went wrong while exporting. Empty means everything made it in */
  problems: BackupProblem[]
}

// ── Checking a file ──

const noteShape = z.looseObject({
  id: z.string().min(1).max(200),
  type: z.enum(["text", "checklist"]),
  title: z.string(),
  labels: z.array(z.string()),
  attachments: z.array(z.looseObject({ id: z.string().min(1), name: z.string(), mime: z.string(), size: z.number() })),
  sensitivity: z.enum(["none", "locked", "encrypted"]),
  updatedAt: z.number(),
  createdAt: z.number()
})

export const backupSchema = z.looseObject({
  format: z.literal(BACKUP_FORMAT),
  formatVersion: z.number().int().min(1),
  appVersion: z.string(),
  exportedAt: z.number(),
  source: z.string().default("web"),
  encryptedNotes: z.enum(["sealed", "readable", "mixed", "none"]).default("none"),
  counts: z.looseObject({}).default({}),
  notes: z.array(z.object({
    id: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    exportedDecrypted: z.boolean().optional(),
    note: noteShape
  })),
  blobs: z.array(z.object({ id: z.string().min(1), noteId: z.string(), name: z.string(), mime: z.string(), size: z.number(), sha256: z.string() })).default([]),
  labels: z.array(z.string()).default([]),
  groups: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  settings: z.unknown().default(null),
  extensions: z.record(z.string(), z.unknown()).default({}),
  problems: z.array(z.object({ kind: z.string(), noteId: z.string(), attachmentId: z.string().optional(), message: z.string() })).default([])
})

export class BackupFormatError extends Error {}

/** Reads the JSON text of backup.json, with plain-English errors. Notes are filled in with defaults for fields older files lack */
export function parseBackup(text: string): BackupFile {
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new BackupFormatError("This isn't a Notes backup: the file inside can't be read") }
  if (!json || typeof json !== "object" || (json as { format?: unknown }).format !== BACKUP_FORMAT) throw new BackupFormatError("This isn't a Notes backup")
  const v = (json as { formatVersion?: unknown }).formatVersion
  if (typeof v === "number" && v > BACKUP_VERSION) throw new BackupFormatError("This backup was made by a newer version of Notes. Update the app, then try again")
  const r = backupSchema.safeParse(json)
  if (!r.success) {
    const first = r.error.issues[0]
    throw new BackupFormatError(`This backup is damaged or incomplete (${first.path.join(".") || "file"}: ${first.message})`)
  }
  return r.data as unknown as BackupFile
}

// ── Checksums ──

/** JSON with sorted keys, so the same note always gives the same text */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`
  }
  return JSON.stringify(v) ?? "null"
}

export const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("")
export const sha256Bytes = async (b: ArrayBuffer | Uint8Array<ArrayBuffer>) => hex(await globalThis.crypto.subtle.digest("SHA-256", b))
export const sha256Text = (s: string) => sha256Bytes(new TextEncoder().encode(s))
export const noteChecksum = (n: Note) => sha256Text(canonical(n))

// ── Preparing notes for the file ──

/** A note as it goes in the file: the same content, without anything tied to an account or to other people */
export function toBackupNote(n: Note): Note {
  return normaliseNote({ ...n, ownerUid: null, updatedBy: null, readers: [], people: {}, recentOps: [] })
}

// ── Deciding what an import does ──

export type ImportMode = "merge" | "copies" | "replace"

export type Verdict =
  /** Not on this device: added */
  | "add"
  /** On this device and the backup's copy is newer (or Replace all was chosen): this device's copy takes the backup's content */
  | "update"
  /** On this device with the same content */
  | "same"
  /** On this device and newer (or the same age but different): kept as it is */
  | "keep"
  /** Added under a new id, because a copy was asked for or the note was deleted for good here */
  | "copy"
  /** Failed its checksum: left out and reported */
  | "damaged"
  /** Can't be brought in (see `why`) */
  | "skip"

/** Whether two copies of a note differ in anything a person could have edited. Where a picture is stored doesn't count: it changes when pictures upload */
const differs = (a: Note, b: Note) => contentDiffers({ ...a, attachments: a.attachments.map((x) => ({ ...x, path: null })) }, { ...b, attachments: b.attachments.map((x) => ({ ...x, path: null })) })

export interface PlanItem {
  id: string
  title: string
  verdict: Verdict
  why?: string
  /** For "copy": the id it will have */
  newId?: string
  /** Needs the encryption key (to encrypt it again, or to move a sealed note to a new id) */
  needsUnlock?: boolean
}

export interface PlanOptions {
  mode: ImportMode
  /** Notes on this device, deleted-for-good markers included */
  local: Note[]
  /** Ids that failed their checksum */
  damaged: Set<string>
  /** Can this account have encrypted notes? (signed in, and set up) */
  canEverSeal: boolean
  /** Makes the id a copy of a note gets. Same input, same id, so a second import doesn't duplicate */
  copyId: (id: string) => string
}

/** Works out what happens to each note in the file. Pure: it changes nothing */
export function planImport(file: Pick<BackupFile, "notes">, o: PlanOptions): PlanItem[] {
  const local = new Map(o.local.map((n) => [n.id, n]))
  return file.notes.map((r): PlanItem => {
    const inc = r.note
    const sealed = inc.sensitivity === "encrypted" && !r.exportedDecrypted
    const base = { id: r.id, title: sealed ? "" : inc.title }
    if (o.damaged.has(r.id)) return { ...base, verdict: "damaged", why: "Its checksum doesn't match, so it was changed or damaged" }
    if (r.exportedDecrypted && !o.canEverSeal) return { ...base, verdict: "skip", why: "Encrypted notes aren't set up on this account, so it can't be encrypted again. Set them up, then import again" }
    const asCopy = (why: string): PlanItem => {
      const newId = o.copyId(r.id)
      const exists = local.get(newId)
      // A copy made by an earlier import follows the same rules as any other note
      if (exists && !exists.deletedAt) {
        return { ...base, newId, verdict: !differs(exists, inc) ? "same" : inc.updatedAt > exists.updatedAt ? "update" : "keep", why: "Already imported as a copy" }
      }
      // A sealed note is bound to its id, so moving it to a new one means opening it and sealing it again
      return { ...base, verdict: "copy", newId, why, needsUnlock: !!r.exportedDecrypted || sealed }
    }
    if (o.mode === "copies") return asCopy("Restored as a copy")
    const cur = local.get(r.id)
    if (!cur) return { ...base, verdict: "add", needsUnlock: !!r.exportedDecrypted }
    if (cur.deletedAt) return asCopy("You deleted it for good after this backup, so it comes back as a copy")
    if (o.mode === "replace") return { ...base, verdict: differs(cur, inc) ? "update" : "same", needsUnlock: !!r.exportedDecrypted }
    if (!differs(cur, inc)) return { ...base, verdict: "same" }
    if (inc.updatedAt > cur.updatedAt) return { ...base, verdict: "update", why: "The backup has a newer version", needsUnlock: !!r.exportedDecrypted }
    return { ...base, verdict: "keep", why: "This device has a newer version" }
  })
}

export interface PlanSummary { add: number, update: number, same: number, keep: number, copy: number, damaged: number, skip: number, needsUnlock: number }

export function summarise(plan: PlanItem[]): PlanSummary {
  const s: PlanSummary = { add: 0, update: 0, same: 0, keep: 0, copy: 0, damaged: 0, skip: 0, needsUnlock: 0 }
  for (const p of plan) {
    s[p.verdict]++
    if (p.needsUnlock && (p.verdict === "add" || p.verdict === "update" || p.verdict === "copy")) s.needsUnlock++
  }
  return s
}

/** The content a restored note takes from the file, over the device's own account fields */
export function applyContent(local: Note | undefined, inc: Note, uid: string | null, id = inc.id): Note {
  const content: Record<string, unknown> = {}
  for (const f of CONTENT_FIELDS) content[f] = (inc as unknown as Record<string, unknown>)[f]
  // Shares and groups can't be restored: the file only records them
  const base: Note = local ?? { ...inc, id, ownerUid: uid, rev: 0, recentOps: [], readers: [], sharedWith: [], groupIds: [], people: {}, updatedBy: null }
  return normaliseNote({ ...base, ...content, id, ownerUid: base.ownerUid ?? uid, deletedAt: null, conflictOf: (content.conflictOf as string | null) ?? null })
}

/** Gives restored pictures their upload state: ones with a file in the backup upload again, ones without keep the path they had */
export function restoreAttachments(atts: Attachment[], have: Set<string>, local: Attachment[] | undefined): Attachment[] {
  return atts.map((a) => {
    const mine = local?.find((x) => x.id === a.id)
    if (mine?.path) return { ...a, path: mine.path }
    return { ...a, path: have.has(a.id) ? null : a.path }
  })
}

/** Replaces ids inside note text (included notes, inline pictures) when a note and its pictures get new ids */
export function remapIds(body: RichNode | null, map: Map<string, string>): RichNode | null {
  if (!body || !map.size) return body
  const walk = (n: RichNode): RichNode => ({
    ...n,
    ...(n.attrs ? { attrs: Object.fromEntries(Object.entries(n.attrs).map(([k, v]) => [k, typeof v === "string" && map.has(v) ? map.get(v) : v])) } : {}),
    ...(n.content ? { content: n.content.map(walk) } : {})
  })
  return walk(body)
}

/** A stable id for a copy: the same note from the same backup always gets the same one, so a second import doesn't duplicate */
export async function deriveId(seed: string, id: string): Promise<string> {
  const h = await sha256Text(`copy:${seed}:${id}`)
  // Shaped like a v4 uuid, so everything that expects one is happy
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}
