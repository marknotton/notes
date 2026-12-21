import type { Note, RichNode } from "./model"
import { liveItems } from "./model"
import { richToText } from "./text"

// ── Notes inside notes ────────────────────────────────────────────────────────
// A `noteEmbed` block in a note's text points at another note by id. Nothing of
// the other note is copied: the app looks it up each time it draws the block, so
// editing the source changes every note that includes it. These helpers decide
// what may be included, and how to read a chain of includes without looping.

/** How many notes deep an include may go (A includes B includes C includes D) */
export const MAX_EMBED_DEPTH = 3

/** The block's id is kept with a short snapshot of the title, only used when the source can't be read (and in exports) */
export const EMBED_NODE = "noteEmbed"

export interface EmbedRef { noteId: string, title: string, showTitle: boolean }

export function embedNode(noteId: string, title = "", showTitle = true): RichNode {
  return { type: EMBED_NODE, attrs: { noteId, title: title.slice(0, 200), hideTitle: !showTitle } }
}

/** The note a block points at, with its other settings read safely */
export function embedRef(n: RichNode): EmbedRef {
  return { noteId: String(n.attrs?.noteId ?? ""), title: String(n.attrs?.title ?? ""), // Shown unless the include was explicitly told to hide it. (Older blocks stored a "showTitle" flag instead; it is ignored, so they show)
    showTitle: n.attrs?.hideTitle !== true }
}

/** Ids of the notes a document includes, in order, each once */
export function includedIds(doc: RichNode | null | undefined): string[] {
  const out: string[] = []
  const walk = (n: RichNode) => {
    if (n.type === EMBED_NODE) { const id = embedRef(n).noteId; if (id && !out.includes(id)) out.push(id); return }
    n.content?.forEach(walk)
  }
  if (doc) walk(doc)
  return out
}

type Lookup = (id: string) => Note | undefined

/** Why a note can't be included, or null when it can. Bank cards, locked and encrypted notes never can: their text must stay behind their lock */
export function whyNotIncludable(n: Note | undefined): "missing" | "bin" | "private" | "card" | null {
  if (!n || n.deletedAt) return "missing"
  if (n.trashedAt) return "bin"
  if (n.isCard || n.card) return "card"
  if (n.sensitivity !== "none") return "private"
  return null
}

/** Whether following includes from `start` ever arrives at `target` (so including `start` in `target` would loop) */
export function reaches(start: string, target: string, get: Lookup): boolean {
  const seen = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const id = stack.pop()!
    if (id === target) return true
    if (seen.has(id)) continue
    seen.add(id)
    const n = get(id)
    if (n) stack.push(...includedIds(n.body))
  }
  return false
}

export type Resolved =
  | { kind: "ok", note: Note }
  | { kind: "missing" | "bin" | "private" | "card" | "cycle" | "deep" }

/**
 * What to show for an include. `trail` is the notes already open above it (the
 * note being read first), so a note that includes one of its own ancestors is
 * stopped rather than drawn forever.
 */
export function resolveEmbed(id: string, trail: string[], get: Lookup): Resolved {
  if (trail.includes(id)) return { kind: "cycle" }
  if (trail.length > MAX_EMBED_DEPTH) return { kind: "deep" }
  const n = get(id)
  const why = whyNotIncludable(n)
  return why ? { kind: why } : { kind: "ok", note: n! }
}

/** The words shown where an include can't be drawn */
export const PLACEHOLDER: Record<Exclude<Resolved["kind"], "ok">, string> = {
  missing: "This note isn't available. It may have been deleted, or it isn't shared with you.",
  bin: "This note is in the bin.",
  private: "This note is locked or encrypted, so it can't be shown inside another note.",
  card: "Bank cards can't be included in other notes.",
  cycle: "This note includes itself, so it isn't shown again here.",
  deep: "Notes are only shown this many levels deep. Open the note to read the rest."
}

/**
 * A copy of a document with every include swapped for the included note's own
 * content (under its title), for copying and exporting. Includes that can't be
 * read are replaced by a one-line note saying so.
 */
export function expandEmbeds(doc: RichNode | null | undefined, hostId: string, get: Lookup): RichNode | null {
  if (!doc) return null
  const expand = (nodes: RichNode[] | undefined, trail: string[]): RichNode[] | undefined => nodes?.flatMap((n): RichNode[] => {
    if (n.type !== EMBED_NODE) return [n.content ? { ...n, content: expand(n.content, trail) } : n]
    const ref = embedRef(n)
    const r = resolveEmbed(ref.noteId, trail, get)
    if (r.kind !== "ok") return [{ type: "paragraph", content: [{ type: "text", text: `(${ref.title || "Included note"}: ${PLACEHOLDER[r.kind]})` }] }]
    const inner = r.note
    const out: RichNode[] = []
    const title = inner.title.trim() || inner.outlineTitle?.trim() || ""
    if (ref.showTitle && title) out.push({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: title }] })
    if (inner.type === "checklist") {
      const items = liveItems(inner.items).filter((i) => i.text.trim())
      if (items.length) out.push({ type: "taskList", content: items.map((i) => ({ type: "taskItem", attrs: { checked: i.done }, content: [{ type: "paragraph", content: [{ type: "text", text: i.text }] }] })) })
    }
    out.push(...(expand(inner.body?.content, [...trail, inner.id]) ?? []))
    return out
  })
  return { ...doc, content: expand(doc.content, [hostId]) }
}

/** A note ready to copy or export: its includes replaced by the included text */
export function expandNote(n: Note, get: Lookup): Note {
  if (!includedIds(n.body).length) return n
  const body = expandEmbeds(n.body, n.id, get)
  return { ...n, body, bodyText: richToText(body) }
}

/** Whether the outline sidebar shows: as the note says, or by default when it includes other notes */
export const outlineOn = (n: { outline?: boolean, body: RichNode | null }) => n.outline ?? includedIds(n.body).length > 0
