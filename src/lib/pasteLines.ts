// Pasted text that should become one checklist item per line

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", pound: "£", euro: "€" }

/** Turns HTML entities that came along with copied text (`&#39;`, `&amp;`) back into characters */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole
    }
    return NAMED[code.toLowerCase()] ?? whole
  })
}

/** The non-empty, trimmed lines of a paste, or null when it's a single line and should paste as usual */
export function pastedLines(text: string): string[] | null {
  const lines = text.split(/\r\n|\r|\n/).map((l) => decodeEntities(l).trim()).filter(Boolean)
  return lines.length > 1 ? lines : null
}
