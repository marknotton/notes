import { PBKDF2_ROUNDS, fromB64, random, toB64 } from "../crypto/crypto"
import { bytesOf } from "./zip"

// ── Password-protected backups ────────────────────────────────────────────────
// A backup can be wrapped in a password: the whole zip is encrypted with
// AES-256-GCM, with a key made from the password by PBKDF2 (600,000 rounds of
// SHA-256, as for encrypted notes). WebCrypto has no Argon2, so PBKDF2 it is.
//
// Layout:  "NOTESBK1" | header length (4 bytes) | header JSON | chunks
// A chunk:  ciphertext length (4 bytes) | iv (12 bytes) | ciphertext + tag
// Chunks are 4 MB so a big library doesn't need one giant buffer. Each chunk is
// bound to its position and to whether it is the last one, so reordering or
// cutting a file short is noticed, not just a changed byte.

const MAGIC = new TextEncoder().encode("NOTESBK1")
const CHUNK = 4 * 1024 * 1024
const TAG = 16

export class WrongPassword extends Error {
  constructor() { super("That password doesn't open this backup, or the file is damaged") }
}

const subtle = () => globalThis.crypto.subtle
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>

export async function isProtected(file: Blob): Promise<boolean> {
  const head = await bytesOf(file.slice(0, MAGIC.length))
  return head.length === MAGIC.length && MAGIC.every((b, i) => head[i] === b)
}

async function deriveKey(password: string, salt: Uint8Array, rounds: number) {
  const base = await subtle().importKey("raw", new TextEncoder().encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"])
  return subtle().deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
}

const aad = (header: Uint8Array, index: number, last: boolean) => {
  const out = new Uint8Array(header.length + 5)
  out.set(header)
  new DataView(out.buffer).setUint32(header.length, index, false)
  out[header.length + 4] = last ? 1 : 0
  return out
}

export async function protect(zip: Blob, password: string, opts: { rounds?: number, chunk?: number, onProgress?: (done: number, total: number) => void } = {}): Promise<Blob> {
  if (!password) throw new Error("Choose a password first")
  const rounds = opts.rounds ?? PBKDF2_ROUNDS
  const chunk = opts.chunk ?? CHUNK
  const salt = random(16)
  const header = new TextEncoder().encode(JSON.stringify({ v: 1, cipher: "AES-256-GCM", kdf: "PBKDF2-SHA256", rounds, salt: toB64(salt), chunk }))
  const key = await deriveKey(password, salt, rounds)
  const hl = new DataView(new ArrayBuffer(4)); hl.setUint32(0, header.length, false)
  const parts: BlobPart[] = [MAGIC, hl.buffer, header]
  const total = Math.max(1, Math.ceil(zip.size / chunk))
  for (let i = 0; i < total; i++) {
    const plain = await bytesOf(zip.slice(i * chunk, (i + 1) * chunk))
    const iv = random(12)
    const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: buf(aad(header, i, i === total - 1)) }, key, plain))
    const len = new DataView(new ArrayBuffer(4)); len.setUint32(0, ct.length, false)
    parts.push(len.buffer, iv, ct)
    opts.onProgress?.(i + 1, total)
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  return new Blob(parts, { type: "application/octet-stream" })
}

export async function unprotect(file: Blob, password: string, opts: { onProgress?: (done: number, total: number) => void } = {}): Promise<Blob> {
  const fixed = await bytesOf(file.slice(0, MAGIC.length + 4))
  if (fixed.length < MAGIC.length + 4 || !MAGIC.every((b, i) => fixed[i] === b)) throw new Error("This isn't a password-protected Notes backup")
  const hlen = new DataView(fixed.buffer).getUint32(MAGIC.length, false)
  if (hlen > 4096) throw new Error("This backup file is damaged")
  const header = await bytesOf(file.slice(MAGIC.length + 4, MAGIC.length + 4 + hlen))
  let h: { v: number, rounds: number, salt: string, chunk: number }
  try { h = JSON.parse(new TextDecoder().decode(header)) } catch { throw new Error("This backup file is damaged") }
  if (h.v !== 1) throw new Error("This backup was protected by a newer version of Notes. Update the app, then try again")
  if (!Number.isInteger(h.rounds) || h.rounds < 1 || h.rounds > 10_000_000 || !Number.isInteger(h.chunk) || h.chunk < 1) throw new Error("This backup file is damaged")
  const key = await deriveKey(password, fromB64(h.salt), h.rounds)
  const out: BlobPart[] = []
  let pos = MAGIC.length + 4 + hlen
  let i = 0
  const total = Math.max(1, Math.ceil((file.size - pos) / (h.chunk + TAG + 16)))
  while (pos < file.size) {
    const meta = await bytesOf(file.slice(pos, pos + 16))
    if (meta.length < 16) throw new Error("This backup file is cut short")
    const len = new DataView(meta.buffer).getUint32(0, false)
    if (len < TAG || len > h.chunk + TAG) throw new Error("This backup file is damaged")
    const iv = meta.subarray(4, 16)
    const end = pos + 16 + len
    if (end > file.size) throw new Error("This backup file is cut short")
    const ct = await bytesOf(file.slice(pos + 16, end))
    try {
      out.push(await subtle().decrypt({ name: "AES-GCM", iv: buf(iv), additionalData: buf(aad(header, i, end === file.size)) }, key, ct))
    } catch { throw new WrongPassword() }
    pos = end
    i++
    opts.onProgress?.(i, Math.max(total, i))
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  if (!out.length) throw new Error("This backup file is empty")
  return new Blob(out, { type: "application/zip" })
}
