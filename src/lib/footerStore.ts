import { doc, onSnapshot, runTransaction } from "firebase/firestore"
import { firebase, firebaseConfigured } from "./firebase"
import { arrangeFooter, defaultFooter, mergeFooter, resetFooter, sanitiseFooter, type FooterLayout } from "./footer"
import type { NoteStore } from "./store/noteStore"

// ── Your footer layout, on this device and in your account ───────────────────
// Local first, like label styles: kept in the device's meta store (works offline
// and signed out). Signed in, it also syncs through one private document,
// users/{uid}/private/footer ({ json }), covered by the existing private-folder
// rule. The newest arrangement wins. Never shared with groups.

const META = "footerLayout"
const stores = new WeakMap<NoteStore, FooterStore>()

/** One footer store per device database, shared by the editor and the settings page */
export function footerStoreFor(store: NoteStore): FooterStore {
  let s = stores.get(store)
  if (!s) { s = new FooterStore(store); stores.set(store, s) }
  return s
}

export class FooterStore {
  private layout: FooterLayout = defaultFooter()
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private dirty = false
  readonly ready: Promise<void>

  constructor(private store: NoteStore) {
    this.ready = this.load()
    if (typeof window !== "undefined") window.addEventListener("online", this.retry)
  }

  private get remote() {
    return !!this.store.uid && firebaseConfigured ? doc(firebase().db, "users", this.store.uid!, "private", "footer") : null
  }

  private async load() {
    this.layout = sanitiseFooter(await this.store.getMeta(META))
    this.dirty = !!(await this.store.getMeta<boolean>(`${META}:dirty`))
    this.emit()
    const ref = this.remote
    if (!ref) return
    onSnapshot(ref, (snap) => {
      const theirs = snap.exists() ? parse(snap.data().json) : defaultFooter()
      const merged = mergeFooter(this.layout, theirs)
      if (merged !== this.layout) { this.layout = merged; void this.persist(); this.emit() }
      if (merged.at > theirs.at) this.schedulePush()
    }, () => {})
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getSnapshot = () => this.layout
  private emit() { this.listeners.forEach((f) => f()) }

  /** Saves a new arrangement: the two rows as the person left them */
  arrange(shown: string[], hidden: string[]) { this.commit(arrangeFooter(shown, hidden)) }
  reset() { this.commit(resetFooter()) }

  /** Takes in a layout from a backup (the newer one wins) */
  async restore(theirs: FooterLayout) {
    await this.ready
    const merged = mergeFooter(this.layout, theirs)
    if (merged !== this.layout) this.commit(merged)
  }

  private commit(next: FooterLayout) {
    this.layout = next
    this.dirty = true
    void this.persist()
    this.emit()
    this.schedulePush()
  }

  private async persist() {
    await this.store.setMeta(META, this.layout)
    await this.store.setMeta(`${META}:dirty`, this.dirty)
  }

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
      await runTransaction(firebase().db, async (tx) => {
        const snap = await tx.get(ref)
        const merged = mergeFooter(this.layout, snap.exists() ? parse(snap.data().json) : defaultFooter())
        tx.set(ref, { json: JSON.stringify(merged), updatedAt: Date.now() })
      })
      this.dirty = false
      await this.store.setMeta(`${META}:dirty`, false)
    } catch { /* offline or signed out: stays marked, and goes again when we're back online */ }
  }
}

function parse(json: unknown): FooterLayout {
  try { return sanitiseFooter(typeof json === "string" ? JSON.parse(json) : null) } catch { return defaultFooter() }
}
