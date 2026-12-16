// ── Comparing versions ─────────────────────────────────────────────────────────

/** True if version a is newer than b (1.10.0 > 1.9.3) */
export function isNewer(a: string, b: string): boolean {
  const x = a.replace(/^v/, "").split(".").map(Number), y = b.replace(/^v/, "").split(".").map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}
