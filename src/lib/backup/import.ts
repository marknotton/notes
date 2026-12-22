import {
  BackupFormatError, applyContent, deriveId, noteChecksum, parseBackup, planImport, remapIds, restoreAttachments, sha256Bytes, summarise,
  type BackupFile, type ImportMode, type PlanItem, type PlanSummary
} from "../../../shared/backup"
import type { Note } from "../../../shared/model"
import type { Vault } from "../crypto/vault"
import { errorMessage } from "../platform"
import { sanitiseSettings, type AppSettings } from "../settings"
import type { NoteStore } from "../store/noteStore"
import { isProtected, unprotect } from "./container"
import { backupExtensions } from "./extensions"
import { bytesOf, readZip, ZipError, type ZipEntry } from "./zip"

// ── Reading a backup back in ──────────────────────────────────────────────────
// Two steps. openBackup reads and checks the file and changes nothing.
// previewImport says what would happen to each note. applyImport then does it,
// one note at a time, so an interruption leaves a partly restored library,
// never a broken one, and running it again finishes the job.

export class NeedsPassword extends Error {
  constructor() { super("This backup is protected by a password") }
}

export interface OpenedBackup {
  file: BackupFile
  entries: Map<string, ZipEntry>
  /** Notes whose checksum doesn't match */
  damaged: Set<string>
  /** Pictures the backup lists but doesn't hold */
  missingPictures: Set<string>
  size: number
}

export async function openBackup(source: Blob, password?: string, onProgress?: (done: number, total: number) => void): Promise<OpenedBackup> {
  let zip = source
  if (await isProtected(source)) {
    if (!password) throw new NeedsPassword()
    zip = await unprotect(source, password, { onProgress })
  }
  let entries = new Map<string, ZipEntry>()
  let text: string
  const head = await bytesOf(zip.slice(0, 2))
  if (head[0] === 0x50 && head[1] === 0x4b) {
    // A zip: backup.json and a blobs/ folder
    try { entries = await readZip(zip) } catch (e) {
      if (e instanceof ZipError) throw new BackupFormatError("This isn't a Notes backup, or the file is damaged")
      throw e
    }
    const main = entries.get("backup.json")
    if (!main) throw new BackupFormatError("This isn't a Notes backup: there's no backup.json inside")
    try { text = new TextDecoder().decode(await main.read()) } catch (e) { throw new BackupFormatError(`backup.json is damaged (${errorMessage(e)})`) }
  } else {
    // A single JSON file, with pictures inside it as base64
    text = await zip.text()
  }
  const file = parseBackup(text)
  const inline = (file as unknown as { blobData?: Record<string, unknown> }).blobData
  if (inline && typeof inline === "object") {
    for (const [id, b64] of Object.entries(inline)) {
      if (typeof b64 !== "string") continue
      const decode = async () => { try { return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) } catch { throw new Error("the picture data is damaged") } }
      entries.set(`blobs/${id}`, { name: `blobs/${id}`, size: Math.floor(b64.length * 0.75), read: decode })
    }
    delete (file as unknown as { blobData?: unknown }).blobData
  }
  const damaged = new Set<string>()
  for (const r of file.notes) if (r.id !== r.note.id || await noteChecksum(r.note) !== r.sha256) damaged.add(r.id)
  const missingPictures = new Set(file.blobs.filter((b) => !entries.has(`blobs/${b.id}`)).map((b) => b.id))
  return { file, entries, damaged, missingPictures, size: source.size }
}

export interface Preview {
  plan: PlanItem[]
  summary: PlanSummary
  /** Sealed notes whose key isn't this account's (they come in but can't be opened without the old passphrase) */
  otherKey: number
  sealed: number
  readable: number
  pictures: number
  picturesMissing: number
  hasSettings: boolean
  /** Labels that have their own look (colour, icon, background) in the file */
  labelLooks: number
  footerLayout: boolean
}

export interface ImportContext {
  store: NoteStore
  vault: Vault | null
}

const seedOf = (f: BackupFile) => `${f.exportedAt}`

/** What importing would do. Changes nothing */
export async function previewImport(o: OpenedBackup, mode: ImportMode, ctx: ImportContext): Promise<Preview> {
  const local = await ctx.store.db.getAll("notes")
  const seed = seedOf(o.file)
  const ids = new Map(await Promise.all(o.file.notes.map(async (r) => [r.id, await deriveId(seed, r.id)] as const)))
  const plan = planImport(o.file, { mode, local, damaged: o.damaged, canEverSeal: !!ctx.vault?.hasKeys && !!ctx.store.uid, copyId: (id) => ids.get(id) ?? id })
  const keyId = ctx.vault?.keyId ?? null
  const sealedRecs = o.file.notes.filter((r) => r.note.sensitivity === "encrypted" && !r.exportedDecrypted)
  return {
    plan, summary: summarise(plan),
    otherKey: keyId ? sealedRecs.filter((r) => r.note.cipher && r.note.cipher.keyId !== keyId).length : 0,
    sealed: sealedRecs.length,
    readable: o.file.notes.filter((r) => r.exportedDecrypted).length,
    pictures: o.file.blobs.length, picturesMissing: o.missingPictures.size,
    hasSettings: !!o.file.settings && typeof o.file.settings === "object",
    labelLooks: Object.keys(((o.file.extensions.labelStyles as { styles?: object } | undefined)?.styles) ?? {}).length,
    footerLayout: !!o.file.extensions.footer
  }
}

export interface ImportOptions extends ImportContext {
  opened: OpenedBackup
  mode: ImportMode
  includeSettings: boolean
  applySettings?: (s: AppSettings) => void
  onProgress?: (done: number, total: number) => void
}

export interface ImportResult {
  added: number, updated: number, copies: number, unchanged: number, kept: number, removed: number
  picturesRestored: number
  settingsRestored: boolean
  /** Notes and pictures that didn't make it, each with why. Empty means nothing was lost */
  problems: { id: string, title: string, message: string }[]
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

export async function applyImport(o: ImportOptions): Promise<ImportResult> {
  const { store, vault, opened, mode } = o
  const preview = await previewImport(opened, mode, o)
  const byId = new Map(opened.file.notes.map((r) => [r.id, r]))
  const seed = seedOf(opened.file)
  const res: ImportResult = { added: 0, updated: 0, copies: 0, unchanged: 0, kept: 0, removed: 0, picturesRestored: 0, settingsRestored: false, problems: [] }
  const problem = (id: string, title: string, message: string) => res.problems.push({ id, title, message })

  // Notes that move to a new id take their pictures and the notes that point at them along
  const idMap = new Map<string, string>()
  for (const p of preview.plan) if (p.newId) {
    idMap.set(p.id, p.newId)
    for (const a of byId.get(p.id)!.note.attachments) idMap.set(a.id, await deriveId(seed, a.id))
  }

  const work = preview.plan
  for (let i = 0; i < work.length; i++) {
    const p = work[i]
    o.onProgress?.(i, work.length)
    if (p.verdict === "same") { res.unchanged++; continue }
    if (p.verdict === "keep") { res.kept++; continue }
    if (p.verdict === "damaged" || p.verdict === "skip") { problem(p.id, p.title, p.why ?? "Not imported"); continue }
    const rec = byId.get(p.id)!
    const targetId = p.newId ?? p.id
    const moved = targetId !== p.id
    try {
      let inc: Note = rec.note
      // A sealed note is bound to its id, so it moves by being opened and sealed again
      if (inc.sensitivity === "encrypted" && !rec.exportedDecrypted && moved) {
        if (!vault?.encryptedOpen) throw new Error("Unlock encrypted notes first")
        inc = { ...(await vault.openForEditing(inc)), cipher: null }
      }
      const needsSeal = inc.sensitivity === "encrypted" && !inc.cipher
      if (needsSeal && !vault?.encryptedOpen) throw new Error("Unlock encrypted notes first")
      const local = moved ? undefined : store.get(targetId)
      if (moved) inc = { ...inc, id: targetId, attachments: inc.attachments.map((a) => ({ ...a, id: idMap.get(a.id) ?? a.id })), body: remapIds(inc.body, idMap), conflictOf: inc.conflictOf ? (idMap.get(inc.conflictOf) ?? inc.conflictOf) : null }
      else if (idMap.size) inc = { ...inc, body: remapIds(inc.body, idMap) }

      // Pictures first, so a note never points at a file that isn't there
      const have = new Set<string>()
      const origIds = rec.note.attachments.map((a) => a.id)
      const files: { id: string, bytes: Uint8Array<ArrayBuffer>, name: string, mime: string }[] = []
      for (let k = 0; k < inc.attachments.length; k++) {
        const a = inc.attachments[k]
        const meta = opened.file.blobs.find((b) => b.id === origIds[k])
        const entry = opened.entries.get(`blobs/${origIds[k]}`)
        if (!meta || !entry) { problem(p.id, inc.title, `${a.name}: this picture isn't in the backup`); continue }
        try {
          const bytes = await entry.read()
          if (await sha256Bytes(bytes) !== meta.sha256) throw new Error("its checksum doesn't match")
          files.push({ id: a.id, bytes, name: a.name, mime: a.mime })
          have.add(a.id)
        } catch (e) { problem(p.id, inc.title, `${a.name}: this picture is damaged in the backup (${errorMessage(e)})`) }
      }
      let next = applyContent(local, inc, store.uid, targetId)
      next = { ...next, attachments: restoreAttachments(next.attachments, have, local?.attachments) }
      for (const f of files) {
        const uploaded = !!next.attachments.find((a) => a.id === f.id)?.path
        const existing = await store.db.get("blobs", f.id)
        if (!existing) await store.db.put("blobs", { id: f.id, noteId: targetId, blob: new Blob([f.bytes], { type: f.mime }), name: f.name, mime: f.mime, queuedAt: Date.now(), uploaded })
        res.picturesRestored++
      }
      if (needsSeal) next = await vault!.seal(next)
      await store.put(next, { keepTimes: true })
      if (p.verdict === "add") res.added++
      else if (p.verdict === "update") res.updated++
      else res.copies++
    } catch (e) {
      problem(p.id, p.title, errorMessage(e))
    }
    if (i % 10 === 9) await tick()
  }

  // Replace all: whatever isn't in the backup goes (deleted for good, and other devices follow)
  if (mode === "replace") {
    const keep = new Set(opened.file.notes.map((r) => r.id))
    for (const id of preview.plan.map((x) => x.newId).filter(Boolean) as string[]) keep.add(id)
    for (const n of store.getSnapshot()) {
      if (keep.has(n.id)) continue
      await store.purge(n.id)
      res.removed++
    }
  }

  if (o.includeSettings && opened.file.settings && o.applySettings) {
    o.applySettings(sanitiseSettings(opened.file.settings))
    res.settingsRestored = true
  }
  for (const ext of backupExtensions()) {
    const data = opened.file.extensions[ext.key]
    if (data !== undefined) { try { await ext.restore(store, data) } catch (e) { problem("", ext.key, errorMessage(e)) } }
  }
  o.onProgress?.(work.length, work.length)
  await store.setMeta("lastImport", { at: Date.now(), added: res.added, updated: res.updated, copies: res.copies, problems: res.problems.length })
  return res
}
