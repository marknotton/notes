import { deleteDoc, doc, getDoc, onSnapshot, runTransaction, setDoc } from "firebase/firestore"
import { firebase, firebaseConfigured } from "./firebase"
import { mergeStyles, renameStyle, resetStyle, sanitiseStyles, type LabelSection, type LabelStyle, type LabelStyles } from "./labelStyles"
import type { NoteStore } from "./store/noteStore"
import { uuid } from "./store/noteStore"

// ── Label styles on this device, kept in step with your account ──────────────
// Local first, like notes: styles live in the device's own database (meta) and
// work offline and signed out. Signed in, they also sync through one private
// document, users/{uid}/private/labelStyles ({ json }), which only you can
// read or write (the existing rule for that folder). Pictures used as
// backgrounds are small WebP files, one document each: users/{uid}/private/labelimg-{id}.
// Nothing here is shared with groups or the people a note is shared with.

const META = "labelStyles"
const IMAGE_LIMIT = 700_000

const live = new Set<LabelStyleStore>()

export class LabelStyleStore {
  private styles: LabelStyles = {}
  private listeners = new Set<() => void>()
  private unsub: (() => void) | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private dirty = false
  private images = new Map<string, string>()
  private pending = new Map<string, Promise<string | null>>()
  readonly ready: Promise<void>

  constructor(private store: NoteStore) {
    live.add(this)
    this.ready = this.load()
    if (typeof window !== "undefined") window.addEventListener("online", this.retry)
  }

  private get remote() {
    return !!this.store.uid && firebaseConfigured ? doc(firebase().db, "users", this.store.uid!, "private", "labelStyles") : null
  }

  private async load() {
    this.styles = sanitiseStyles(await this.store.getMeta<LabelStyles>(META))
    this.dirty = !!(await this.store.getMeta<boolean>(`${META}:dirty`))
    this.emit()
    this.warmImages()
    const ref = this.remote
    if (!ref) return
    this.unsub = onSnapshot(ref, (snap) => {
      const theirs = snap.exists() ? parse(snap.data().json) : {}
      const merged = mergeStyles(this.styles, theirs)
      const changed = JSON.stringify(merged) !== JSON.stringify(this.styles)
      if (changed) { this.styles = merged; void this.persist(); this.emit(); this.warmImages() }
      // We know something they don't (an edit made offline): send it
      if (JSON.stringify(merged) !== JSON.stringify(theirs)) this.schedulePush()
    }, () => {})
  }

  /** The running store for a device database, if the board is open (backups use it to read and restore styles) */
  static forStore(store: NoteStore): LabelStyleStore | undefined { return [...live].find((s) => s.store === store) }

  /** Takes in styles that something else wrote to this device's database (restoring a backup), and sends them on */
  async reloadFromDevice() {
    await this.ready
    this.styles = mergeStyles(this.styles, sanitiseStyles(await this.store.getMeta<LabelStyles>(META)))
    this.dirty = true
    await this.persist()
    this.emit()
    this.schedulePush()
  }

  /** Keeps a background picture from a backup here and in your account, under its own id */
  async importImage(id: string, data: string) {
    this.images.set(id, data)
    await this.store.setMeta(`labelimg:${id}`, data)
    const ref = this.imageRef(id)
    if (ref) void setDoc(ref, { data }).catch(() => {})
  }

  /** Fetches every background picture up front, so switching labels never waits for one */
  private warmImages() { for (const st of Object.values(this.styles)) if (st.image) void this.getImage(st.image) }

  /** A background picture if it's already in memory */
  peekImage(id: string | undefined): string | null { return (id && this.images.get(id)) || null }

  destroy() {
    live.delete(this)
    this.unsub?.()
    if (this.timer) clearTimeout(this.timer)
    if (typeof window !== "undefined") window.removeEventListener("online", this.retry)
  }

  // ── Reading ──

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getSnapshot = () => this.styles
  private emit() { this.listeners.forEach((f) => f()) }

  // ── Changing ──

  /** Changes some of a label's choices. A value of undefined puts that choice back to the default */
  set(label: string, patch: Partial<Omit<LabelStyle, "at">>) {
    const next: LabelStyle = { ...(this.styles[label] ?? { at: 0 }), at: Date.now() }
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete (next as unknown as Record<string, unknown>)[k]
      else (next as unknown as Record<string, unknown>)[k] = v
    }
    const old = this.styles[label]?.image
    this.commit({ ...this.styles, [label]: next })
    if (old && old !== next.image) void this.dropImage(old)
  }

  /** Puts a section (or everything) back to the default. Returns what it was, so it can be undone */
  reset(label: string, section: LabelSection): LabelStyle | undefined {
    const before = this.styles[label]
    this.commit({ ...this.styles, [label]: resetStyle(before, section) })
    if (before?.image && (section !== "layout") && !this.styles[label].image) void this.dropImage(before.image)
    return before
  }

  /** Puts back a style returned by reset() */
  restore(label: string, style: LabelStyle | undefined) {
    if (style) this.commit({ ...this.styles, [label]: { ...style, at: Date.now() } })
  }

  rename(from: string, to: string) {
    const next = renameStyle(this.styles, from, to)
    if (next !== this.styles) this.commit(next)
  }

  private commit(next: LabelStyles) {
    this.styles = next
    this.dirty = true
    void this.persist()
    this.emit()
    this.schedulePush()
  }

  private async persist() {
    await this.store.setMeta(META, this.styles)
    await this.store.setMeta(`${META}:dirty`, this.dirty)
  }

  // ── Syncing ──

  private schedulePush() {
    if (!this.remote) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.push(), 700)
  }
  private retry = () => { if (this.dirty) this.schedulePush() }

  private async push() {
    const ref = this.remote
    if (!ref) return
    try {
      // Read, merge and write in one go, so two devices saving together don't overwrite each other
      await runTransaction(firebase().db, async (tx) => {
        const snap = await tx.get(ref)
        const merged = mergeStyles(this.styles, snap.exists() ? parse(snap.data().json) : {})
        tx.set(ref, { json: JSON.stringify(merged), updatedAt: Date.now() })
      })
      this.dirty = false
      await this.store.setMeta(`${META}:dirty`, false)
    } catch { /* offline or signed out: stays marked, and goes again when we're back online or on the next change */ }
  }

  // ── Background pictures ──

  /** Shrinks a picture, keeps it here and sends it to your account. Returns its id */
  async addImage(file: File): Promise<string> {
    const data = await shrinkToData(file)
    const id = uuid().replace(/-/g, "").slice(0, 20)
    this.images.set(id, data)
    await this.store.setMeta(`labelimg:${id}`, data)
    const ref = this.imageRef(id)
    if (ref) void setDoc(ref, { data }).catch(() => {})
    return id
  }

  /** The picture as a data URL: from this device, else fetched from your account once */
  getImage(id: string): Promise<string | null> {
    const have = this.images.get(id)
    if (have) return Promise.resolve(have)
    const wait = this.pending.get(id)
    if (wait) return wait
    const p = (async () => {
      const local = await this.store.getMeta<string>(`labelimg:${id}`)
      if (typeof local === "string" && local) { this.images.set(id, local); return local }
      const ref = this.imageRef(id)
      if (!ref) return null
      try {
        const snap = await getDoc(ref)
        const data = snap.exists() && typeof snap.data().data === "string" ? (snap.data().data as string) : null
        if (data) { this.images.set(id, data); await this.store.setMeta(`labelimg:${id}`, data) }
        return data
      } catch { return null }
    })().finally(() => this.pending.delete(id))
    this.pending.set(id, p)
    return p
  }

  private imageRef(id: string) {
    return !!this.store.uid && firebaseConfigured ? doc(firebase().db, "users", this.store.uid!, "private", `labelimg-${id}`) : null
  }

  private async dropImage(id: string) {
    this.images.delete(id)
    await this.store.setMeta(`labelimg:${id}`, null)
    const ref = this.imageRef(id)
    if (ref) void deleteDoc(ref).catch(() => {})
  }
}

function parse(json: unknown): LabelStyles {
  try { return sanitiseStyles(typeof json === "string" ? JSON.parse(json) : null) } catch { return {} }
}

/** A background picture as a small data URL: WebP where the browser can make one, else JPEG, kept under about 700 KB */
export async function shrinkToData(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  let max = 1600, quality = 0.78
  for (let i = 0; i < 6; i++) {
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bmp.width * scale))
    canvas.height = Math.max(1, Math.round(bmp.height * scale))
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    let blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", quality))
    if (!blob || blob.type !== "image/webp") blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality))
    if (blob && blob.size <= IMAGE_LIMIT) return await new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result as string); f.onerror = () => rej(f.error); f.readAsDataURL(blob!) })
    max = Math.round(max * 0.8); quality = Math.max(0.5, quality - 0.06)
  }
  throw new Error("That picture is too big to use as a background. Try a smaller one")
}
