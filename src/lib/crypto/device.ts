import { fromB64, hkdfKey, random, toB64, unwrap, wrap, type Wrapped } from "./crypto"

// ── Unlock with this device (Touch ID, Windows Hello, fingerprint) ────────────
// Uses a WebAuthn platform credential. Where the browser supports the PRF
// extension, the credential yields a secret only this device's authenticator
// can produce, which wraps a device-only copy of the data key, so encrypted
// notes unlock with a fingerprint. Without PRF it can still unlock locked
// (hidden, not encrypted) notes, as a check that you're at the device.

export interface DeviceFile { credId: string, salt: string, wrapped: Wrapped | null, keyId: string | null }

export async function deviceUnlockAvailable(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== "undefined" && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch { return false }
}

const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>
type PrfResults = { prf?: { enabled?: boolean, results?: { first?: ArrayBuffer } } }

async function prfSecret(credId: Uint8Array, salt: Uint8Array): Promise<Uint8Array | null> {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: buf(random(32)),
      allowCredentials: [{ type: "public-key", id: buf(credId) }],
      userVerification: "required",
      timeout: 60_000,
      extensions: { prf: { eval: { first: buf(salt) } } } as AuthenticationExtensionsClientInputs
    }
  }) as PublicKeyCredential | null
  if (!cred) throw new Error("Cancelled")
  const out = (cred.getClientExtensionResults() as PrfResults).prf?.results?.first
  return out ? new Uint8Array(out) : null
}

/** Registers this device. With raw (the unlocked data key) it also wraps a copy for fingerprint unlock */
export async function registerDevice(label: string, raw: Uint8Array | null, keyId: string | null): Promise<DeviceFile> {
  const salt = random(32)
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: "Notes", id: location.hostname },
      user: { id: buf(random(16)), name: label || "Notes", displayName: label || "Notes" },
      challenge: buf(random(32)),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      timeout: 60_000,
      extensions: { prf: { eval: { first: buf(salt) } } } as AuthenticationExtensionsClientInputs
    }
  }) as PublicKeyCredential | null
  if (!cred) throw new Error("Cancelled")
  const credId = new Uint8Array(cred.rawId)
  const file: DeviceFile = { credId: toB64(credId), salt: toB64(salt), wrapped: null, keyId: null }
  if (raw && keyId) {
    // Some authenticators only give the PRF secret on a sign-in, not at creation
    let secret: Uint8Array | null = null
    const res = (cred.getClientExtensionResults() as PrfResults).prf
    if (res?.results?.first) secret = new Uint8Array(res.results.first)
    else if (res?.enabled !== false) secret = await prfSecret(credId, salt).catch(() => null)
    if (secret) {
      file.wrapped = await wrap(raw, await hkdfKey(secret, salt, "notes-device"), `device:${keyId}`)
      file.keyId = keyId
    }
  }
  return file
}

/** Asks for the fingerprint. Returns the data key if this device holds a copy, otherwise null */
export async function unlockWithDevice(file: DeviceFile): Promise<Uint8Array | null> {
  const salt = fromB64(file.salt)
  const secret = await prfSecret(fromB64(file.credId), salt)
  if (!file.wrapped || !file.keyId || !secret) return null
  return unwrap(file.wrapped, await hkdfKey(secret, salt, "notes-device"), `device:${file.keyId}`)
}
