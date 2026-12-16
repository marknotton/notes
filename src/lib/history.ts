// ── Version history ───────────────────────────────────────────────────────────
// HISTORY.md is the one place release notes live. The release workflow writes
// it, the About dialog reads it, so the two can never drift apart.

export interface Release { version: string, date: string, notes: string[] }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** 2026-12-09 → 9 December 2026 */
export function britishDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso
}

/** Reads HISTORY.md: "## v0.2.3 (2026-12-09)" headings, each followed by "- note" lines */
export function parseHistory(md: string): Release[] {
  const out: Release[] = []
  for (const block of md.split(/^## /m).slice(1)) {
    const [head, ...rest] = block.split("\n")
    const m = /^v?(\d+\.\d+\.\d+)\s*\(([^)]*)\)/.exec(head.trim())
    if (!m) continue
    const notes = rest.map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean)
    out.push({ version: m[1], date: britishDate(m[2]), notes })
  }
  return out
}
