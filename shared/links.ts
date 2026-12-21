// ── Links in text ─────────────────────────────────────────────────────────────
// One place that decides what counts as a link: which protocols are safe to
// open, and where bare web addresses, www. addresses and emails sit in text.

export const SAFE_PROTOCOLS = ["http:", "https:", "mailto:", "tel:"]

/** The address to open, or null when it isn't safe (javascript:, data:, relative paths…). A bare www. address gets https:// */
export function safeHref(href: unknown): string | null {
  if (typeof href !== "string") return null
  const h = href.trim()
  if (!h) return null
  if (/^www\.[^\s]+$/i.test(h)) return `https://${h}`
  // Saved without a scheme (example.co.uk/page, or me@example.com)
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/?#]\S*)?$/i.test(h) && !/\s/.test(h)) return `https://${h}`
  if (/^[^\s@/:]+@[^\s@/:]+\.[a-z]{2,}$/i.test(h)) return `mailto:${h}`
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(h)
  if (!scheme) return null
  // eslint-disable-next-line no-control-regex
  if (!SAFE_PROTOCOLS.includes(`${scheme[1].toLowerCase()}:`) || /[\u0000-\u0020]/.test(h)) return null
  return h
}

const LINKISH = new RegExp([
  String.raw`(?<![A-Za-z0-9@./-])(?:https?:\/\/|www\.)[^\s<>\]]*[^\s<>.,;:!?)"'\]]`,
  String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`
].join("|"), "gi")

export interface FoundLink { start: number, end: number, href: string }

/** Web addresses and email addresses written out in plain text */
export function findLinks(text: string): FoundLink[] {
  const out: FoundLink[] = []
  for (const m of text.matchAll(LINKISH)) {
    const raw = m[0]
    const href = raw.includes("@") && !/^(https?:\/\/|www\.)/i.test(raw) ? `mailto:${raw}` : safeHref(raw)
    if (href) out.push({ start: m.index, end: m.index + raw.length, href })
  }
  return out
}

/** Text cut into runs, each either plain or a link */
export function splitLinks(text: string): { text: string, href?: string }[] {
  const parts: { text: string, href?: string }[] = []
  let at = 0
  for (const l of findLinks(text)) {
    if (l.start > at) parts.push({ text: text.slice(at, l.start) })
    parts.push({ text: text.slice(l.start, l.end), href: l.href })
    at = l.end
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}
