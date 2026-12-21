import type { SharePayload } from "./platform"

// ── Typed wrappers for the Rust commands in src-tauri/src/lib.rs ─────────────
// Only imported through platform.ts, which checks we're in Tauri first.

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core")
  return core.invoke<T>(cmd, args)
}

export const loadSettings = () => invoke<string | null>("load_settings")
export const saveSettings = (json: string) => invoke<void>("save_settings", { json })
export const setUnsaved = (unsaved: boolean) => invoke<void>("set_unsaved", { unsaved })
export const quitApp = () => invoke<void>("quit_app")
export const takePendingShare = () => invoke<SharePayload[]>("take_pending_share")
export const readSharedFile = (name: string) => invoke<ArrayBuffer>("read_shared_file", { name })

// Fingerprint/face key release (Android only; the Rust side answers "unavailable" elsewhere)
export type BiometricStatus = { available: boolean, reason?: string, message?: string }
export type BiometricResult<T> = ({ ok: true } & T) | { ok: false, code: string, message: string }
export const biometricStatus = () => invoke<BiometricStatus>("biometric_status")
export const biometricEnroll = (args: { secret: string, aad: string, title: string, subtitle?: string }) =>
  invoke<BiometricResult<{ iv: string, ct: string }>>("biometric_enroll", { args })
export const biometricUnlock = (args: { iv: string, ct: string, aad: string, title: string, subtitle?: string }) =>
  invoke<BiometricResult<{ secret: string }>>("biometric_unlock", { args })
export const biometricForget = () => invoke<{ ok: boolean }>("biometric_forget")
