import { EMBED_NODE, embedRef, whyNotIncludable } from "./embeds"
import type { Note, RichNode } from "./model"

// ── Reading the shape of a note's text ────────────────────────────────────────

const textOf = (n: RichNode): string => (n.type === "text" ? n.text ?? "" : (n.content ?? []).map(textOf).join(""))

/** A paragraph that's only a run of dashes (or underscores or asterisks): a divider line typed or pasted as text */
export const isDashLine = (n: RichNode) => n.type === "paragraph" && /^\s*([-_*])\1{2,}\s*$/.test(textOf(n))

/** Turns lines of dashes into real dividers. Returns the same object if there's nothing to change */
export function dashesToRules(doc: RichNode | null | undefined): RichNode | null | undefined {
  if (!doc?.content?.some(isDashLine)) return doc
  return { ...doc, content: doc.content.map((n) => (isDashLine(n) ? ({ type: "horizontalRule" } as RichNode) : n)) }
}

export interface Heading {
  /** 3 is a subheading of an included note, listed under that note when the master asks for it */
  level: 1 | 2 | 3
  text: string
  /** The id of the note this entry stands for, when it's an included note rather than a heading */
  noteId?: string
}

/** What an included note is called in the outline: its own "sidebar heading" if it has one, then its title, then the title it had when it was included */
export function outlineName(n: Note | undefined, snapshot = ""): string {
  return n?.outlineTitle?.trim() || n?.title.trim() || snapshot.trim() || "Untitled note"
}

/**
 * The top-level and second-level headings, in order, for the outline. With a
 * way to look notes up, each note included at the top level gets an entry too,
 * in its place among the headings, at the same level as a subheading (unreadable ones are left out).
 */
export function headingsOf(doc: RichNode | null | undefined, get?: (id: string) => Note | undefined, hostId?: string, nested = false): Heading[] {
  const out: Heading[] = []
  for (const n of doc?.content ?? []) {
    if (n.type === EMBED_NODE) {
      if (!get) continue
      const ref = embedRef(n), src = get(ref.noteId)
      if (ref.noteId === hostId || whyNotIncludable(src)) continue
      out.push({ level: 2, text: outlineName(src, ref.title), noteId: ref.noteId })
      if (nested) for (const c of src!.body?.content ?? []) {
        const text = c.type === "heading" && Number(c.attrs?.level ?? 1) === 2 ? textOf(c).trim() : ""
        if (text) out.push({ level: 3, text, noteId: ref.noteId })
      }
      continue
    }
    if (n.type !== "heading") continue
    const level = Number(n.attrs?.level ?? 1)
    const text = textOf(n).trim()
    if (level <= 2 && text) out.push({ level: level === 1 ? 1 : 2, text })
  }
  return out
}
