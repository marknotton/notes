import { doc, getDoc, runTransaction, setDoc } from "firebase/firestore"
import { contentDiffers, mergeNotes } from "../../../shared/merge"
import type { Note } from "../../../shared/model"
import { firebase } from "../firebase"
import type { NoteStore } from "../store/noteStore"
import {
  changePassphrase, checkPin, createKeys, hashPin, newRecoveryKey, openNote, sealNote, unlockWithPassphrase, unlockWithRecovery,
  type KeyFile, type PinFile
} from "./crypto"
import { DeviceResetError, deviceHoldsKey, forgetDevice, registerDevice, unlockWithDevice, type DeviceFile } from "./device"

// ── The vault: what's unlocked right now ──────────────────────────────────────
// Encrypted notes: the data key lives in memory only while unlocked, and is
// wiped when you lock, after the auto-lock time, or when the app is in the
// background. Notes are stored encrypted everywhere (this device included);
// the vault decrypts them for display and encrypts them again on save.
//
// Locked notes: a PIN (or this device's fingerprint) shows them. That's
// hiding, not encryption: anyone with the data could read them.

type Plain = Pick<Note, "title" | "body" | "bodyText" | "items" | "links" | "card">

export class Vault {
  private raw: Uint8Array | null = null
  private file: KeyFile | null = null
  private pin: PinFile | null = null
  private device: DeviceFile | null = null
  private lockedOpen = false
  private cache = new Map<string, { ct: string, plain: Plain }>()
  private pending = new Set<string>()
  private listeners = new Set<() => void>()
  private beforeLock = new Set<() => Promise<void> | void>()
  private version = 0
  private lastActive = Date.now()
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null
  private idleTimer: ReturnType<typeof setInterval> | null = null
  ready: Promise<void>

  constructor(private store: NoteStore, private uid: string | null, private autoLockMinutes: () => number) {
    this.ready = this.load()
  }

  private async load() {
    this.pin = (await this.store.getMeta<PinFile>("pin")) ?? null
    this.device = (await this.store.getMeta<DeviceFile>("device")) ?? null
    this.file = (await this.store.getMeta<KeyFile>("keys")) ?? null
    this.emit()
  }

  /** Call once signed in: fetches the synced key file. Never needed to open notes that are already on this device */
  syncKeys() { if (this.uid) void this.fetchKeys().catch(() => {}) }

  /** The synced key file (users/{uid}/private/keys), kept on this device too for offline unlocking */
  private async fetchKeys(): Promise<KeyFile | null> {
    if (!this.uid) return this.file
    const snap = await getDoc(doc(firebase().db, "users", this.uid, "private", "keys"))
    const f = snap.exists() ? (snap.data() as KeyFile) : null
    if (f && JSON.stringify(f) !== JSON.stringify(this.file)) {
      this.file = f
      await this.store.setMeta("keys", f)
      this.emit()
    }
    return f
  }

  // ── State ──

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getVersion = () => this.version
  private emit() { this.version++; this.listeners.forEach((f) => f()) }

  get canEncrypt() { return !!this.uid }
  get hasKeys() { return !!this.file }
  get hasPin() { return !!this.pin }
  get encryptedOpen() { return !!this.raw }
  get lockedNotesOpen() { return this.lockedOpen || !!this.raw }
  get deviceFile() { return this.device }
  get keyId() { return this.file?.keyId ?? null }
  isOpen(n: Note) { return n.sensitivity === "none" || (n.sensitivity === "locked" ? this.lockedNotesOpen : this.encryptedOpen) }

  // ── Encrypted notes: setting up and unlocking ──

  /** First time: makes the key, stores the wrapped copies, returns the recovery key to show once */
  async setUp(passphrase: string): Promise<string> {
    if (!this.uid) throw new Error("Sign in to use encrypted notes")
    const existing = await this.fetchKeys()
    if (existing) throw new Error("Encrypted notes are already set up for your account. Unlock with your passphrase")
    const { file, raw, recoveryCode } = await createKeys(passphrase)
    const ref = doc(firebase().db, "users", this.uid, "private", "keys")
    // Never overwrite a key another device made a moment ago
    await runTransaction(firebase().db, async (tx) => {
      if ((await tx.get(ref)).exists()) throw new Error("Encrypted notes were just set up on another device. Unlock with that passphrase")
      tx.set(ref, file)
    })
    this.file = file
    await this.store.setMeta("keys", file)
    this.open(raw)
    return recoveryCode
  }

  async unlock(passphrase: string) {
    if (!this.file) await this.fetchKeys()
    if (!this.file) throw new Error("Encrypted notes aren't set up yet")
    this.open(await unlockWithPassphrase(this.file, passphrase))
  }

  async unlockWithRecovery(code: string) {
    if (!this.file) await this.fetchKeys()
    if (!this.file) throw new Error("Encrypted notes aren't set up yet")
    this.open(await unlockWithRecovery(this.file, code))
  }

  async changePassphrase(passphrase: string) {
    if (!this.raw || !this.file || !this.uid) throw new Error("Unlock first")
    await this.saveFile(await changePassphrase(this.file, this.raw, passphrase))
  }

  async newRecoveryKey(): Promise<string> {
    if (!this.raw || !this.file || !this.uid) throw new Error("Unlock first")
    const { file, recoveryCode } = await newRecoveryKey(this.file, this.raw)
    await this.saveFile(file)
    return recoveryCode
  }

  private async saveFile(file: KeyFile) {
    await setDoc(doc(firebase().db, "users", this.uid!, "private", "keys"), file)
    this.file = file
    await this.store.setMeta("keys", file)
    this.emit()
  }

  private open(raw: Uint8Array) {
    this.raw = raw
    this.lastActive = Date.now()
    this.emit()
    void this.warm(this.store.getSnapshot())
  }

  // ── Locked notes: PIN ──

  async setPin(pin: string) {
    this.pin = await hashPin(pin)
    await this.store.setMeta("pin", this.pin)
    this.lockedOpen = true
    this.emit()
  }

  async unlockPin(pin: string) {
    if (!this.pin || !await checkPin(pin, this.pin)) throw new Error("That PIN isn't right")
    this.lockedOpen = true
    this.lastActive = Date.now()
    this.emit()
  }

  async removePin() {
    this.pin = null
    await this.store.setMeta("pin", null)
    this.emit()
  }

  // ── This device's fingerprint ──

  async enableDevice(label: string) {
    const device = await registerDevice(label, this.raw, this.file?.keyId ?? null)
    this.device = device
    await this.store.setMeta("device", device)
    this.emit()
    return { encrypted: deviceHoldsKey(device) }
  }

  async disableDevice() {
    const old = this.device
    this.device = null
    void forgetDevice(old)
    await this.store.setMeta("device", null)
    this.emit()
  }

  /** Fingerprint unlock: opens locked notes, and encrypted ones if this device holds a key copy */
  async unlockDevice() {
    if (!this.device) throw new Error("This device isn't set up for fingerprint unlock")
    let raw: Uint8Array | null
    try { raw = await unlockWithDevice(this.device) } catch (e) {
      // Fingerprints changed (or the phone's key is gone): the saved unlock can never work again
      if (e instanceof DeviceResetError) await this.disableDevice()
      throw e
    }
    this.lockedOpen = true
    if (raw && this.file && this.device.keyId === this.file.keyId) this.open(raw)
    else { this.lastActive = Date.now(); this.emit() }
    return { encrypted: !!raw }
  }

  // ── Locking ──

  /** Runs before locking, so an open editor can save and close */
  onBeforeLock(fn: () => Promise<void> | void) { this.beforeLock.add(fn); return () => { this.beforeLock.delete(fn) } }

  async lock() {
    if (!this.raw && !this.lockedOpen) return
    for (const f of this.beforeLock) { try { await f() } catch { /* keep locking */ } }
    this.raw?.fill(0)
    this.raw = null
    this.lockedOpen = false
    this.cache.clear()
    this.emit()
  }

  /** Locks after the auto-lock time without activity, and when the app has been in the background for a moment */
  startAutoLock(backgroundGraceMs = 30_000) {
    const active = () => { this.lastActive = Date.now() }
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const
    events.forEach((e) => window.addEventListener(e, active, { passive: true }))
    const vis = () => {
      if (document.visibilityState === "hidden") this.hiddenTimer = setTimeout(() => void this.lock(), backgroundGraceMs)
      else if (this.hiddenTimer) { clearTimeout(this.hiddenTimer); this.hiddenTimer = null }
    }
    document.addEventListener("visibilitychange", vis)
    this.idleTimer = setInterval(() => {
      const mins = this.autoLockMinutes()
      if (mins > 0 && Date.now() - this.lastActive > mins * 60_000) void this.lock()
    }, 15_000)
    return () => {
      events.forEach((e) => window.removeEventListener(e, active))
      document.removeEventListener("visibilitychange", vis)
      if (this.idleTimer) clearInterval(this.idleTimer)
      if (this.hiddenTimer) clearTimeout(this.hiddenTimer)
    }
  }

  // ── Reading and writing encrypted notes ──

  /**
   * The note as it should be shown: decrypted if it's encrypted and unlocked,
   * null if it's encrypted and not decrypted yet (decryption starts in the background).
   */
  reveal(n: Note): Note | null {
    if (n.sensitivity !== "encrypted" || !n.cipher) return n
    if (!this.raw) return null
    const c = this.cache.get(n.id)
    if (c && c.ct === n.cipher.ct) return { ...n, ...c.plain }
    void this.decrypt(n)
    return null
  }

  private async decrypt(n: Note) {
    if (!this.raw || !n.cipher || this.pending.has(n.id)) return
    this.pending.add(n.id)
    try {
      const open = await openNote(n, this.raw)
      this.cache.set(n.id, { ct: n.cipher.ct, plain: plainOf(open) })
      this.emit()
    } catch { /* wrong key or damaged: stays hidden */ } finally { this.pending.delete(n.id) }
  }

  /** Decrypts every encrypted note in the background, for previews */
  async warm(notes: Note[]) {
    for (const n of notes) if (n.sensitivity === "encrypted" && n.cipher && this.raw) this.reveal(n)
  }

  /** Decrypts one note now (to open it in the editor) */
  async openForEditing(n: Note): Promise<Note> {
    if (n.sensitivity !== "encrypted" || !n.cipher) return n
    if (!this.raw) throw new Error("Unlock first")
    if (this.file && n.cipher.keyId !== this.file.keyId) throw new Error("This note was encrypted with a different key, so it can't be opened")
    const open = await openNote(n, this.raw)
    this.cache.set(n.id, { ct: n.cipher.ct, plain: plainOf(open) })
    return open
  }

  /**
   * Saves an editor's draft of an encrypted note (or one being encrypted or
   * decrypted). Merges with any change that arrived meanwhile, on the
   * decrypted text, then encrypts again before anything is written.
   */
  async save(original: Note, draft: Note): Promise<{ note: Note, conflictCopy: Note | null }> {
    const cur = this.store.get(draft.id)
    let next = draft
    let conflictCopy: Note | null = null
    if (cur && (cur.rev !== original.rev || cur.updatedAt !== original.updatedAt)) {
      const curPlain = cur.sensitivity === "encrypted" && cur.cipher ? await this.openForEditing(cur) : cur
      if (contentDiffers(curPlain, original) || curPlain.sensitivity !== original.sensitivity) {
        const m = mergeNotes(original, draft, curPlain)
        next = m.merged
        if (m.bodyConflict) {
          const copy = { ...draft, id: crypto.randomUUID(), title: draft.title ? `${draft.title} (conflict copy)` : "Conflict copy", conflictOf: draft.id, rev: 0, recentOps: [], readers: [], sharedWith: [], groupIds: [], attachments: [] }
          conflictCopy = await this.store.put(next.sensitivity === "encrypted" ? await this.seal(copy) : copy)
        }
      }
    }
    if (next.sensitivity !== "encrypted") {
      if (next.card) throw new Error("Bank card details can only be kept in an encrypted note. Remove the card details first, or keep the note encrypted")
      const saved = await this.store.put({ ...next, cipher: null })
      return { note: saved, conflictCopy }
    }
    const sealed = await this.seal(next)
    const saved = await this.store.put(sealed)
    this.cache.set(saved.id, { ct: saved.cipher!.ct, plain: plainOf(next) })
    this.emit()
    return { note: { ...saved, ...plainOf(next) }, conflictCopy }
  }

  async seal(n: Note): Promise<Note> {
    if (!this.raw || !this.file) throw new Error("Unlock encrypted notes first")
    if (n.attachments.length) throw new Error("Pictures can't be encrypted. Remove them before encrypting this note")
    return sealNote(n, this.raw, this.file.keyId)
  }
}

const plainOf = (n: Note): Plain => ({ title: n.title, body: n.body, bodyText: n.bodyText, items: n.items, links: n.links, card: n.card ?? null })
