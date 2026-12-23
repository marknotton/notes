import { createHash, timingSafeEqual } from "node:crypto"

// ── Small checks with no database in them ─────────────────────────────────────

/** RFC 7636 S256: base64url(sha256(verifier)) must equal the challenge */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false
  const a = Buffer.from(createHash("sha256").update(verifier).digest("base64url"))
  const b = Buffer.from(challenge)
  return a.length === b.length && timingSafeEqual(a, b)
}

export const validChallenge = (c: unknown): c is string => typeof c === "string" && /^[A-Za-z0-9_-]{43}$/.test(c)

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

/** Redirect addresses a client may register: https, or plain http only to this computer. No fragments, no embedded passwords */
export function validRedirectUri(u: unknown): u is string {
  if (typeof u !== "string" || u.length > 500) return false
  let url: URL
  try { url = new URL(u) } catch { return false }
  if (url.hash || url.username || url.password) return false
  if (url.protocol === "https:") return true
  return url.protocol === "http:" && LOOPBACK.has(url.hostname)
}

/** A loopback client may use any port, so compare those ignoring the port (RFC 8252) */
export function redirectMatches(registered: string[], given: string): boolean {
  if (registered.includes(given)) return true
  let g: URL
  try { g = new URL(given) } catch { return false }
  if (g.protocol !== "http:" || !LOOPBACK.has(g.hostname)) return false
  return registered.some((r) => {
    try { const u = new URL(r); return u.protocol === "http:" && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search } catch { return false }
  })
}

/** What we show for a client name: it's whatever the client claimed, so trim it hard */
export const cleanName = (v: unknown): string => {
  // eslint-disable-next-line no-control-regex
  const s = typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) : ""
  return s || "An app"
}

export function withParams(base: string, params: Record<string, string | undefined>): string {
  const u = new URL(base)
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v)
  return u.toString()
}

/** ntr_<grantId>_<secret>. The id is letters and digits only, so a `_` or `-` inside the secret can't shift the split */
export function parseRefresh(raw: unknown): { grantId: string, secret: string } | null {
  const m = /^ntr_(g_[A-Za-z0-9]{16})_([A-Za-z0-9_-]{43})$/.exec(typeof raw === "string" ? raw : "")
  return m ? { grantId: m[1], secret: m[2] } : null
}
