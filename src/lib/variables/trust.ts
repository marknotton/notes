import { networkFingerprint, type VariableDef } from "../../../shared/variables"

// ── Which notes may call out or run code ──────────────────────────────────────
// Web and script variables only run in a note this device has been told to trust,
// and only while their requests and code are exactly what was trusted. Someone
// else editing a shared note, an imported file or a restored backup changes the
// fingerprint, so nothing runs until the person has looked at it. Writing or
// editing a variable here trusts it (see Variable.tsx).

const KEY = "notes.variableTrust"
const read = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string> } catch { return {} } }

/** Notes with no web or script variables need no trust */
export function isTrusted(noteId: string, defs: Map<string, VariableDef>): boolean {
  const fp = networkFingerprint(defs)
  return fp === "" || read()[noteId] === fp
}

export function trust(noteId: string, defs: Map<string, VariableDef>) {
  const all = read()
  const fp = networkFingerprint(defs)
  if (fp) all[noteId] = fp
  else delete all[noteId]
  try { localStorage.setItem(KEY, JSON.stringify(all)) } catch { /* unavailable */ }
  bump()
}

const listeners = new Set<() => void>()
let version = 0
const bump = () => { version++; listeners.forEach((l) => l()) }
export const subscribeTrust = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const trustVersion = () => version
