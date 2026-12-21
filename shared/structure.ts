import type { RichNode } from "./model"

// ── Reading the shape of a note's text ────────────────────────────────────────

const textOf = (n: RichNode): string => (n.type === "text" ? n.text ?? "" : (n.content ?? []).map(textOf).join(""))

/** A paragraph that's only a run of dashes (or underscores or asterisks): a divider line typed or pasted as text */
export const isDashLine = (n: RichNode) => n.type === "paragraph" && /^\s*([-_*])\1{2,}\s*$/.test(textOf(n))

/** Turns lines of dashes into real dividers. Returns the same object if there's nothing to change */
export function dashesToRules(doc: RichNode | null | undefined): RichNode | null | undefined {
  if (!doc?.content?.some(isDashLine)) return doc
  return { ...doc, content: doc.content.map((n) => (isDashLine(n) ? ({ type: "horizontalRule" } as RichNode) : n)) }
}

export interface Heading { level: 1 | 2, text: string }

/** The top-level and second-level headings, in order, for the outline */
export function headingsOf(doc: RichNode | null | undefined): Heading[] {
  const out: Heading[] = []
  for (const n of doc?.content ?? []) {
    if (n.type !== "heading") continue
    const level = Number(n.attrs?.level ?? 1)
    const text = textOf(n).trim()
    if (level <= 2 && text) out.push({ level: level === 1 ? 1 : 2, text })
  }
  return out
}
