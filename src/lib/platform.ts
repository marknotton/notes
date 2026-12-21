import * as native from "./tauri"
import { safeHref } from "../../shared/links"

// ── Platform: the one place that knows desktop/Android from the browser ───────
// Everything that differs between the Tauri shell and the PWA goes through
// here, so the rest of the app never checks `window.__TAURI_INTERNALS__`.

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
export const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)
/** The desktop app (macOS/Windows), not the Android one */
export const isDesktop = isTauri && !isAndroid
/** Tauri on Android */
export const isAndroidApp = isTauri && isAndroid
export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent)

export const REPO_URL = "https://github.com/marknotton/notes"
export const DOWNLOAD_URL = `${REPO_URL}/releases/latest`
export const WEB_URL = "https://notes.marknotton.uk"

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e))

// ── Events from the shell ─────────────────────────────────────────────────────

/**
 * Listens for a Tauri event. A no-op in the browser. Safe if the component
 * unmounts before `listen()` has resolved.
 */
export function listenFor<T>(event: string, fn: (payload: T) => void): () => void {
  if (!isTauri) return () => {}
  let off: (() => void) | null = null
  let dead = false
  void import("@tauri-apps/api/event").then(({ listen }) =>
    listen<T>(event, (e) => fn(e.payload)).then((un) => {
      if (dead) un()
      else off = un
    })
  )
  return () => { dead = true; off?.() }
}

export async function startWindowDrag() {
  if (!isDesktop) return
  const { getCurrentWindow } = await import("@tauri-apps/api/window")
  await getCurrentWindow().startDragging()
}

// ── Unsaved changes guard ─────────────────────────────────────────────────────

let beforeUnload: ((e: BeforeUnloadEvent) => void) | null = null

/** Tells the shell (or the browser) whether closing now would lose edits */
export function setUnsavedGuard(unsaved: boolean) {
  if (isTauri) {
    void native.setUnsaved(unsaved).catch(() => {})
    return
  }
  if (unsaved && !beforeUnload) {
    beforeUnload = (e) => { e.preventDefault(); e.returnValue = "" }
    window.addEventListener("beforeunload", beforeUnload)
  } else if (!unsaved && beforeUnload) {
    window.removeEventListener("beforeunload", beforeUnload)
    beforeUnload = null
  }
}

export const listenForQuit = (fn: () => void) => listenFor<void>("app:quit-requested", fn)
export const quitApp = () => (isTauri ? native.quitApp() : Promise.resolve())

// ── Settings ──────────────────────────────────────────────────────────────────
// Desktop/Android: settings.json in the app config folder (atomic writes in Rust).
// Browser: localStorage. Settings are device preferences, not account data.

const SETTINGS_KEY = "notes:settings"

export async function loadSettings(): Promise<string | null> {
  if (isTauri) return native.loadSettings()
  try { return localStorage.getItem(SETTINGS_KEY) } catch { return null }
}

export async function saveSettings(json: string): Promise<void> {
  if (isTauri) return native.saveSettings(json)
  try { localStorage.setItem(SETTINGS_KEY, json) } catch { /* private mode */ }
}

// ── Links ─────────────────────────────────────────────────────────────────────

/** Opens a URL in the system browser (desktop/Android) or a new tab */
export async function openExternal(url: string) {
  const href = safeHref(url)
  if (!href) return
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener")
    await openUrl(href)
  } else if (/^(mailto|tel):/i.test(href)) {
    window.location.href = href
  } else {
    window.open(href, "_blank", "noopener,noreferrer")
  }
}

export async function copyText(text: string) {
  await navigator.clipboard.writeText(text)
}

/** A phone or tablet, where the share sheet is the natural way to send a picture on */
export const isTouchDevice = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches

/** Opens the share sheet with a picture. "blocked" means the browser wants a fresh tap first (Safari, after a slow render) */
export async function sharePicture(blob: Blob, filename: string, mime: string): Promise<"shared" | "cancelled" | "blocked" | "unsupported"> {
  const file = new File([blob], filename, { type: mime })
  if (typeof navigator.canShare !== "function" || !navigator.canShare({ files: [file] })) return "unsupported"
  try { await navigator.share({ files: [file], title: filename.replace(/\.[^.]+$/, "") }); return "shared" } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return "cancelled"
    return e instanceof DOMException && e.name === "NotAllowedError" ? "blocked" : "unsupported"
  }
}

// ── Saving files ──────────────────────────────────────────────────────────────

/**
 * Hands the person a file to keep. Browsers use the save dialog where there is
 * one (Chrome, Edge) and a normal download elsewhere. The Android app offers the
 * share sheet (so it can go to Drive or be saved to Files), and falls back to a
 * download. Returns how it went, or "cancelled" if the person closed the dialog.
 */
export async function saveFile(blob: Blob, filename: string, mime: string, opts: { description?: string, share?: boolean } = {}): Promise<"saved" | "shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], filename, { type: mime })
  if ((opts.share ?? isAndroid) && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return "shared" } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled"
    }
  }
  type Picker = (o: unknown) => Promise<{ createWritable: () => Promise<{ write: (b: Blob) => Promise<void>, close: () => Promise<void> }> }>
  const picker = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker
  if (picker && !isTauri) {
    try {
      const h = await picker({ suggestedName: filename, types: [{ description: opts.description ?? "Notes backup", accept: { [mime]: [/\.[^.]+$/.exec(filename)?.[0] ?? ".zip"] } }] })
      const w = await h.createWritable()
      await w.write(blob)
      await w.close()
      return "saved"
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled"
      // Anything else (a blocked picker, say): fall through to a plain download
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return "downloaded"
}

// ── Biometrics (Android app) ──────────────────────────────────────────────────
// The Android Keystore holds a key that only a fingerprint or face scan can
// use (see BiometricVaultPlugin.kt). Elsewhere the page uses WebAuthn instead
// (src/lib/crypto/device.ts).

export class BiometricError extends Error {
  constructor(public code: string, message: string) { super(message) }
}

export async function nativeBiometricsAvailable(): Promise<boolean> {
  if (!isAndroidApp) return false
  try { return (await native.biometricStatus()).available } catch { return false }
}

/** Encrypts `secret` under the Keystore key, after one scan. Returns what to store */
export async function nativeBiometricEnroll(secret: string, aad: string): Promise<{ iv: string, ct: string }> {
  const r = await native.biometricEnroll({ secret, aad, title: "Turn on fingerprint unlock", subtitle: "Confirm it's you" })
  if (!r.ok) throw new BiometricError(r.code, r.message)
  return { iv: r.iv, ct: r.ct }
}

/** Decrypts what enrol stored, after a scan. The phone's secure hardware refuses without one */
export async function nativeBiometricUnlock(w: { iv: string, ct: string }, aad: string): Promise<string> {
  const r = await native.biometricUnlock({ ...w, aad, title: "Unlock Notes", subtitle: "Use your fingerprint or face" })
  if (!r.ok) throw new BiometricError(r.code, r.message)
  return r.secret
}

export const nativeBiometricForget = () => (isAndroidApp ? native.biometricForget().then(() => {}, () => {}) : Promise.resolve())

// ── Shared content (Android share sheet, PWA share target) ───────────────────

const MIME_BY_EXT: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif", avif: "image/avif" }

/** Pictures shared from another app (Android), read once from the app's cache */
export async function sharedFiles(p: SharePayload): Promise<File[]> {
  if (!isTauri || !p.files.length) return []
  const out: File[] = []
  for (const name of p.files) {
    try {
      const bytes = await native.readSharedFile(name)
      const ext = name.split(".").pop()?.toLowerCase() ?? ""
      out.push(new File([bytes], `shared.${ext}`, { type: MIME_BY_EXT[ext] ?? p.mime ?? "image/*" }))
    } catch { /* gone or unreadable */ }
  }
  return out
}

export interface SharePayload { text?: string | null, subject?: string | null, files: string[], mime?: string | null }

/** Calls `fn` for content shared before start-up and for anything shared later */
export function listenForShare(fn: (p: SharePayload) => void): () => void {
  if (isTauri) {
    void native.takePendingShare().then((list) => list.forEach(fn)).catch(() => {})
    return listenFor<SharePayload>("share:received", fn)
  }
  // PWA share_target: GET /?share=1&title=…&text=…&url=…
  const params = new URLSearchParams(location.search)
  if (params.has("share")) {
    const text = [params.get("text"), params.get("url")].filter(Boolean).join("\n")
    fn({ text, subject: params.get("title"), files: [] })
    history.replaceState(null, "", location.pathname)
  }
  return () => {}
}
