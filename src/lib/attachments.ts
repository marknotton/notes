import { createContext, useContext, useEffect, useState } from "react"
import { getBlob, ref, uploadBytes } from "firebase/storage"
import type { Attachment } from "../../shared/model"
import { firebase } from "./firebase"
import type { PendingBlob } from "./store/db"
import { uuid, type NoteStore } from "./store/noteStore"

// ── Pictures on notes ─────────────────────────────────────────────────────────
// Adding a picture: it's shrunk on the device (2048px, WebP), saved to this
// device's database straight away (so it shows at once and works offline)
// and added to the note with path: null. Once the note has reached the
// server, the uploader sends the file to Storage at notes/{noteId}/{id} and
// fills in the path. Other devices download it with getBlob, which goes
// through the Storage security rules, then keep a local copy.
//
// Signed out, pictures stay on this device and move with the notes into an
// account on first sign-in.

export const MAX_SIDE = 2048
export const MAX_BYTES = 20 * 1024 * 1024
const RESIZABLE = /^image\/(jpeg|png|webp|heic|heif|bmp|avif)$/

export const isImage = (mime: string) => mime.startsWith("image/")

/** Shrinks big photos so they upload fast and cost little to store */
export async function prepareImage(file: Blob): Promise<{ blob: Blob, mime: string, width?: number, height?: number }> {
  if (!RESIZABLE.test(file.type) || typeof createImageBitmap === "undefined") return { blob: file, mime: file.type }
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    const width = Math.round(bmp.width * scale), height = Math.round(bmp.height * scale)
    const canvas = document.createElement("canvas")
    canvas.width = width; canvas.height = height
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, width, height)
    bmp.close()
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.85))
    // Keep the original if re-encoding made it bigger (already small PNGs, say)
    if (!blob || (blob.size >= file.size && scale === 1)) return { blob: file, mime: file.type, width, height }
    return { blob, mime: "image/webp", width, height }
  } catch {
    return { blob: file, mime: file.type }
  }
}

/** Saves pictures to this device and returns attachments to add to the note */
export async function addImages(store: NoteStore, noteId: string, files: File[]): Promise<{ added: Attachment[], skipped: string[] }> {
  const added: Attachment[] = []
  const skipped: string[] = []
  for (const file of files) {
    if (!isImage(file.type)) { skipped.push(`${file.name} isn't a picture`); continue }
    const { blob, mime, width, height } = await prepareImage(file)
    if (blob.size > MAX_BYTES) { skipped.push(`${file.name} is over 20 MB`); continue }
    const id = uuid()
    const name = mime === "image/webp" && !/\.webp$/i.test(file.name) ? file.name.replace(/\.[^.]+$/, "") + ".webp" : file.name || "picture"
    await store.db.put("blobs", { id, noteId, blob, name, mime, queuedAt: Date.now(), uploaded: false })
    added.push({ id, name, mime, size: blob.size, path: null, width, height })
  }
  if (added.length) uploaders.get(store)?.kick()
  return { added, skipped }
}

// ── Showing pictures ──

export const AttachmentStore = createContext<NoteStore | null>(null)
const urls = new Map<string, string>()

/** An object URL for an attachment: from this device, or downloaded once and kept */
export function useAttachmentUrl(att: Attachment): { url: string | null, failed: boolean } {
  const store = useContext(AttachmentStore)
  const [url, setUrl] = useState(() => urls.get(att.id) ?? null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (urls.has(att.id)) { setUrl(urls.get(att.id)!); return }
    if (!store) return
    let live = true
    void (async () => {
      let rec = await store.db.get("blobs", att.id)
      if (!rec && att.path && store.syncs) {
        try {
          const blob = await getBlob(ref(firebase().storage, att.path))
          rec = { id: att.id, noteId: att.path.split("/")[1], blob, name: att.name, mime: att.mime, queuedAt: Date.now(), uploaded: true }
          await store.db.put("blobs", rec)
        } catch { if (live) setFailed(true); return }
      }
      if (!rec) return
      const u = URL.createObjectURL(rec.blob)
      urls.set(att.id, u)
      if (live) setUrl(u)
    })()
    return () => { live = false }
  }, [att.id, att.path, store])
  return { url, failed }
}

/** Revokes cached object URLs (on sign-out the page reloads anyway) */
export function forgetAttachmentUrls() {
  urls.forEach((u) => URL.revokeObjectURL(u))
  urls.clear()
}

// ── Uploading ──

const uploaders = new WeakMap<NoteStore, Uploader>()

export class Uploader {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private stopped = false
  private off: (() => void) | null = null
  /** Upload failures in a row, for backoff */
  private failures = 0

  constructor(private store: NoteStore) {}

  start() {
    uploaders.set(this.store, this)
    window.addEventListener("online", this.onOnline)
    // A note reaching the server (rev 0 → 1) unblocks its pictures
    this.off = this.store.subscribe(() => this.kick(1500))
    this.kick(0)
  }

  stop() {
    this.stopped = true
    this.off?.()
    if (this.timer) clearTimeout(this.timer)
    window.removeEventListener("online", this.onOnline)
    uploaders.delete(this.store)
  }

  private onOnline = () => this.kick(0)

  kick(delay = 0) {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.run() }, delay)
  }

  /** Pictures still waiting to upload */
  async pendingCount() {
    return (await this.store.db.getAll("blobs")).filter((b) => !b.uploaded).length
  }

  private async run() {
    if (this.running || this.stopped || !navigator.onLine) return
    this.running = true
    let waiting = false
    try {
      const pending = (await this.store.db.getAll("blobs")).filter((b) => !b.uploaded)
      for (const b of pending) {
        if (this.stopped) return
        const note = this.store.get(b.noteId)
        const att = note?.attachments.find((a) => a.id === b.id)
        if (!note || note.deletedAt) { await this.store.db.delete("blobs", b.id); continue }
        if (!att) continue // removed in an unsaved draft, or not saved yet: leave it
        if (note.rev === 0) { waiting = true; continue } // the note itself hasn't synced yet
        await this.upload(b, note.id)
      }
      this.failures = 0
    } catch (e) {
      this.failures++
      console.warn("Picture upload failed", e)
      this.kick(Math.min(300_000, 2000 * 2 ** this.failures))
    } finally {
      this.running = false
    }
    if (waiting) this.kick(5000)
  }

  private async upload(b: PendingBlob, noteId: string) {
    const path = `notes/${noteId}/${b.id}`
    await uploadBytes(ref(firebase().storage, path), b.blob, { contentType: b.mime, customMetadata: { name: b.name } })
    await this.store.db.put("blobs", { ...b, uploaded: true })
    await this.store.update(noteId, (n) => ({ attachments: n.attachments.map((a) => (a.id === b.id ? { ...a, path } : a)) }))
  }
}

/** Copies a signed-out note's pictures into an account's database, to upload from there */
export async function copyBlobs(from: NoteStore, to: NoteStore, noteId: string) {
  const blobs = await from.db.getAllFromIndex("blobs", "byNote", noteId)
  for (const b of blobs) await to.db.put("blobs", { ...b, uploaded: false })
}
