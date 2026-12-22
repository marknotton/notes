import { GoogleAuthProvider, reauthenticateWithPopup, type User } from "firebase/auth"
import { isTauri } from "./platform"
import { hasGoogle } from "./auth"

// ── Google Photos picker ──────────────────────────────────────────────────────
// Uses Google's Photos Picker API: Google shows its own picker, the person
// chooses a picture, and we download just that one. Nothing else in their
// library is visible to us. The access token lives in memory only (never
// stored or synced) and is asked for again when it runs out.
//
// Web only for now: the desktop and Android apps sign in through the system
// browser (see auth.ts) and don't get an access token back.

const SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly"
const API = "https://photospicker.googleapis.com/v1"

export const googlePhotosAvailable = (u: User | null | undefined): u is User => !!u && !isTauri && hasGoogle(u)

export class PhotosCancelled extends Error {
  constructor(message = "Cancelled") { super(message); this.name = "PhotosCancelled" }
}

let cached: { token: string, expires: number, uid: string } | null = null

/** Asks Google (a small popup, first time only) for permission to open the picker */
export async function photosToken(u: User): Promise<string> {
  if (cached && cached.uid === u.uid && cached.expires > Date.now()) return cached.token
  const provider = new GoogleAuthProvider()
  provider.addScope(SCOPE)
  if (u.email) provider.setCustomParameters({ login_hint: u.email })
  let result
  try { result = await reauthenticateWithPopup(u, provider) } catch (e) {
    const code = (e as { code?: string }).code
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") throw new PhotosCancelled()
    throw e
  }
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken
  if (!token) throw new Error("Google didn't give Notes access to your photos")
  cached = { token, uid: u.uid, expires: Date.now() + 50 * 60_000 }
  return token
}

export const forgetPhotosToken = () => { cached = null }

export interface PickerSession { id: string, pickerUri: string, pollMs: number, timeoutMs: number }

const seconds = (v: unknown, fallback: number) => {
  const n = parseFloat(String(v ?? ""))
  return Number.isFinite(n) && n > 0 ? n * 1000 : fallback
}

async function api<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init?.headers } })
  if (res.status === 401 || res.status === 403) {
    forgetPhotosToken()
    throw new Error(res.status === 403 ? "Google Photos isn't switched on for Notes yet" : "Google Photos needs you to sign in again")
  }
  if (!res.ok) throw new Error(`Google Photos said no (${res.status})`)
  return (res.status === 204 ? {} : await res.json()) as T
}

export async function createSession(token: string): Promise<PickerSession> {
  const s = await api<{ id: string, pickerUri: string, pollingConfig?: { pollInterval?: string, timeoutIn?: string } }>(token, "/sessions", {
    method: "POST", body: JSON.stringify({ pickingConfig: { maxItemCount: "1" } })
  })
  return { id: s.id, pickerUri: s.pickerUri.replace(/\/autoclose$/, "") + "/autoclose", pollMs: Math.max(2000, seconds(s.pollingConfig?.pollInterval, 3000)), timeoutMs: seconds(s.pollingConfig?.timeoutIn, 5 * 60_000) }
}

/** Waits until the person has chosen (or `signal` aborts / Google's timeout passes) */
export async function waitForPick(token: string, s: PickerSession, signal: AbortSignal): Promise<boolean> {
  const end = Date.now() + s.timeoutMs
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, s.pollMs))
    if (signal.aborted) throw new PhotosCancelled()
    const cur = await api<{ mediaItemsSet?: boolean }>(token, `/sessions/${encodeURIComponent(s.id)}`)
    if (cur.mediaItemsSet) return true
  }
  return false
}

/** Downloads the chosen picture (shrunk to 2048px, like any other) as a File */
export async function downloadPick(token: string, s: PickerSession): Promise<File> {
  const list = await api<{ mediaItems?: { type?: string, mediaFile: { baseUrl: string, mimeType?: string, filename?: string } }[] }>(token, `/mediaItems?sessionId=${encodeURIComponent(s.id)}&pageSize=1`)
  const item = list.mediaItems?.[0]
  if (!item) throw new Error("Nothing was chosen")
  if (item.type === "VIDEO") throw new Error("That's a video. Choose a picture")
  const res = await fetch(`${item.mediaFile.baseUrl}=w2048-h2048`, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error(`Couldn't download that picture (${res.status})`)
  const blob = await res.blob()
  const mime = blob.type || item.mediaFile.mimeType || "image/jpeg"
  return new File([blob], item.mediaFile.filename || "photo.jpg", { type: mime })
}

/** Tidies up on Google's side; failures don't matter */
export const endSession = (token: string, s: PickerSession) => { void api(token, `/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" }).catch(() => {}) }
