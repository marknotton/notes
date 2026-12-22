// ── Secrets for variables ────────────────────────────────────────────────────
// Tokens and keys that web variables send, like a Home Assistant token. They are
// kept on this device only: never in a note, a backup, an export or sync. A
// variable names one as {secret.ha_token}; the value is filled in as the request
// is sent. Add them in Settings → Variables. Other devices need them added once.

const KEY = "notes.variableSecrets"
const listeners = new Set<() => void>()
let version = 0

const read = (): Record<string, string> => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown
    return raw && typeof raw === "object" ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string")) as Record<string, string> : {}
  } catch { return {} }
}
const write = (s: Record<string, string>) => {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* unavailable */ }
  version++
  listeners.forEach((l) => l())
}

export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/

/** Names only. The values stay out of the screen */
export const secretNames = (): string[] => Object.keys(read()).sort((a, b) => a.localeCompare(b))
export function setSecret(name: string, value: string) { write({ ...read(), [name]: value }) }
export function deleteSecret(name: string) { const s = read(); delete s[name]; write(s) }
export const subscribeSecrets = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const secretsVersion = () => version

/** Fills in {secret.name} for sending. Throws (without any secret in the message) if one isn't set here */
export function fillSecrets(text: string): string {
  const all = read()
  return text.replace(/\{secret\.([A-Za-z_][A-Za-z0-9_]*)\}/gi, (_w, n: string) => {
    const hit = Object.keys(all).find((k) => k.toLowerCase() === n.toLowerCase())
    if (hit === undefined) throw new Error(`The secret “${n}” isn't set on this device. Add it in Settings → Variables`)
    return all[hit]
  })
}
