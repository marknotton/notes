import type { Cipher, Note } from "../../../shared/model"
import { richToText } from "../../../shared/text"

// ── Encryption for sensitive notes ────────────────────────────────────────────
// One random 256-bit data key per account encrypts notes (AES-256-GCM, a fresh
// 96-bit IV every time, the note id bound in as additional data so a cipher
// can't be moved to another note). The data key is never stored as-is:
//   - wrapped by a key derived from your passphrase (PBKDF2-SHA256, 600,000
//     rounds, random 16-byte salt), and
//   - wrapped by your recovery key (128 random bits, shown once, via HKDF).
// The wrapped copies sync to users/{uid}/private/keys. Lose both the
// passphrase and the recovery key and the notes can't be decrypted by anyone.

export const PBKDF2_ROUNDS = 600_000
const enc = new TextEncoder()
const dec = new TextDecoder()
const subtle = () => globalThis.crypto.subtle

export const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n))
export const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>

export interface Wrapped { iv: string, ct: string }
export interface KeyFile {
  v: 1
  keyId: string
  passphrase: Wrapped & { salt: string, rounds: number }
  recovery: Wrapped & { salt: string }
  createdAt: number
  updatedAt: number
}

// ── Recovery keys: 26 Crockford base32 characters in groups of four ──

const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

export function encodeRecovery(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = ""
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out.match(/.{1,4}/g)!.join("-")
}

export function decodeRecovery(code: string): Uint8Array | null {
  const clean = code.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1")
  if (clean.length !== 26 || [...clean].some((c) => !B32.includes(c))) return null
  let bits = 0, value = 0
  const out: number[] = []
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c); bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return new Uint8Array(out.slice(0, 16))
}

// ── Keys ──

async function passphraseKey(passphrase: string, salt: Uint8Array, rounds: number) {
  const base = await subtle().importKey("raw", enc.encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"])
  return subtle().deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
}

/** Derives an AES key from high-entropy input (a recovery key or a device's WebAuthn PRF output) */
export async function hkdfKey(secret: Uint8Array, salt: Uint8Array, info: string) {
  const base = await subtle().importKey("raw", buf(secret), "HKDF", false, ["deriveKey"])
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: buf(salt), info: enc.encode(info) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
}

export async function wrap(raw: Uint8Array, key: CryptoKey, aad: string): Promise<Wrapped> {
  const iv = random(12)
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: enc.encode(aad) }, key, buf(raw)))
  return { iv: toB64(iv), ct: toB64(ct) }
}

export async function unwrap(w: Wrapped, key: CryptoKey, aad: string): Promise<Uint8Array> {
  return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: buf(fromB64(w.iv)), additionalData: enc.encode(aad) }, key, buf(fromB64(w.ct))))
}

/** A brand new data key, wrapped by the passphrase and a new recovery key */
export async function createKeys(passphrase: string, rounds = PBKDF2_ROUNDS): Promise<{ file: KeyFile, raw: Uint8Array, recoveryCode: string }> {
  const raw = random(32)
  const keyId = hex(random(8))
  const recoveryBytes = random(16)
  const pSalt = random(16), rSalt = random(16)
  const file: KeyFile = {
    v: 1, keyId,
    passphrase: { ...(await wrap(raw, await passphraseKey(passphrase, pSalt, rounds), `passphrase:${keyId}`)), salt: toB64(pSalt), rounds },
    recovery: { ...(await wrap(raw, await hkdfKey(recoveryBytes, rSalt, "notes-recovery"), `recovery:${keyId}`)), salt: toB64(rSalt) },
    createdAt: Date.now(), updatedAt: Date.now()
  }
  return { file, raw, recoveryCode: encodeRecovery(recoveryBytes) }
}

/** The data key from the passphrase. Throws if it's wrong */
export async function unlockWithPassphrase(file: KeyFile, passphrase: string): Promise<Uint8Array> {
  const k = await passphraseKey(passphrase, fromB64(file.passphrase.salt), file.passphrase.rounds)
  try { return await unwrap(file.passphrase, k, `passphrase:${file.keyId}`) } catch { throw new WrongSecret("That passphrase isn't right") }
}

export async function unlockWithRecovery(file: KeyFile, code: string): Promise<Uint8Array> {
  const bytes = decodeRecovery(code)
  if (!bytes) throw new WrongSecret("That doesn't look like a recovery key. It's 26 letters and numbers")
  const k = await hkdfKey(bytes, fromB64(file.recovery.salt), "notes-recovery")
  try { return await unwrap(file.recovery, k, `recovery:${file.keyId}`) } catch { throw new WrongSecret("That recovery key isn't right") }
}

/** Re-wraps the same data key with a new passphrase (notes don't need re-encrypting) */
export async function changePassphrase(file: KeyFile, raw: Uint8Array, passphrase: string, rounds = PBKDF2_ROUNDS): Promise<KeyFile> {
  const salt = random(16)
  return { ...file, passphrase: { ...(await wrap(raw, await passphraseKey(passphrase, salt, rounds), `passphrase:${file.keyId}`)), salt: toB64(salt), rounds }, updatedAt: Date.now() }
}

/** A new recovery key for the same data key */
export async function newRecoveryKey(file: KeyFile, raw: Uint8Array): Promise<{ file: KeyFile, recoveryCode: string }> {
  const bytes = random(16), salt = random(16)
  return {
    file: { ...file, recovery: { ...(await wrap(raw, await hkdfKey(bytes, salt, "notes-recovery"), `recovery:${file.keyId}`)), salt: toB64(salt) }, updatedAt: Date.now() },
    recoveryCode: encodeRecovery(bytes)
  }
}

export class WrongSecret extends Error {}

// ── Notes ──

/** What gets encrypted. Everything else (colour, labels, pinned…) stays readable for sorting and sync */
export const SECRET_FIELDS = ["title", "body", "items", "links", "card"] as const
type Secret = Pick<Note, typeof SECRET_FIELDS[number]>

const noteKey = (raw: Uint8Array) => subtle().importKey("raw", buf(raw), "AES-GCM", false, ["encrypt", "decrypt"])
const noteAad = (id: string) => `note:${id}:v1`

/** Encrypts a note's content. The result has no readable title, text or items */
export async function sealNote(n: Note, raw: Uint8Array, keyId: string): Promise<Note> {
  const secret: Secret = { title: n.title, body: n.body, items: n.items, links: n.links, card: n.card ?? null }
  const iv = random(12)
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: enc.encode(noteAad(n.id)) }, await noteKey(raw), enc.encode(JSON.stringify(secret))))
  const cipher: Cipher = { v: 1, iv: toB64(iv), ct: toB64(ct), keyId }
  return { ...n, sensitivity: "encrypted", cipher, title: "", body: null, bodyText: "", items: [], links: [], card: null }
}

/** Decrypts a sealed note. Throws if the key is wrong or the cipher was tampered with */
export async function openNote(n: Note, raw: Uint8Array): Promise<Note> {
  if (!n.cipher) return n
  let plain: string
  try {
    plain = dec.decode(await subtle().decrypt({ name: "AES-GCM", iv: buf(fromB64(n.cipher.iv)), additionalData: enc.encode(noteAad(n.id)) }, await noteKey(raw), buf(fromB64(n.cipher.ct))))
  } catch {
    throw new WrongSecret("This note couldn't be decrypted. It may have been encrypted with a different key, or damaged")
  }
  const s = JSON.parse(plain) as Secret
  return { ...n, title: s.title ?? "", body: s.body ?? null, bodyText: richToText(s.body ?? null), items: s.items ?? [], links: s.links ?? [], card: s.card ?? null }
}

// ── PINs for locked notes (hiding only, on this device) ──

export interface PinFile { salt: string, hash: string, rounds: number }

export async function hashPin(pin: string, rounds = 210_000, salt = random(16)): Promise<PinFile> {
  const base = await subtle().importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"])
  const bits = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations: rounds }, base, 256))
  return { salt: toB64(salt), hash: toB64(bits), rounds }
}

export async function checkPin(pin: string, file: PinFile): Promise<boolean> {
  const again = await hashPin(pin, file.rounds, fromB64(file.salt))
  return again.hash === file.hash
}
