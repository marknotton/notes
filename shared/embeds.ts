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
      const items = liveItems(inner.items).filter((i) => i.text.trim() || i.description)
      // Headings split the list: a task list can only hold task items
      let run: RichNode[] = []
      const flush = () => { if (run.length) out.push({ type: "taskList", content: run }); run = [] }
      for (const i of items) {
        if (i.heading) { flush(); out.push({ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: i.text }] }) }
        else if (i.description) { flush(); out.push(...(i.description.content ?? [])) }
        else run.push({ type: "taskItem", attrs: { checked: i.done }, content: [{ type: "paragraph", content: [{ type: "text", text: i.text }] }] })
      }
      flush()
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

// ── Reading includes from outside the app (API and webhooks) ──────────────────

export type IncludeStatus = "ok" | Exclude<Resolved["kind"], "ok">

export interface IncludeInfo {
  noteId: string
  /** The included note's current title, or the snapshot kept in the block when it can't be read */
  title: string | null
  /** False when the include was set to hide the included note's title */
  showTitle: boolean
  status: IncludeStatus
}

/** Every include in a document, in order, each note once (the first block wins) */
export function includeRefs(doc: RichNode | null | undefined): EmbedRef[] {
  const out: EmbedRef[] = []
  const walk = (n: RichNode) => {
    if (n.type === EMBED_NODE) { const r = embedRef(n); if (r.noteId && !out.some((o) => o.noteId === r.noteId)) out.push(r); return }
    n.content?.forEach(walk)
  }
  if (doc) walk(doc)
  return out
}

/** What a note includes, as the reader of it may see it. Notes `get` can't find (or that can't be included) say why and show no live title */
export function listIncludes(n: Note, get: Lookup): IncludeInfo[] {
  return includeRefs(n.body).map((ref) => {
    const r = resolveEmbed(ref.noteId, [n.id], get)
    const title = r.kind === "ok" ? (r.note.title.trim() || r.note.outlineTitle?.trim() || ref.title || null) : ref.title || null
    return { noteId: ref.noteId, title, showTitle: ref.showTitle, status: r.kind === "ok" ? "ok" : r.kind }
  })
}

/** For each note id, the ids of the notes that include it directly (deleted notes are skipped) */
export function reverseIndex(notes: Iterable<Note>): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const n of notes) {
    if (n.deletedAt) continue
    for (const id of includedIds(n.body)) out.set(id, [...(out.get(id) ?? []), n.id])
  }
  return out
}

/** A short, stable fingerprint of a string (not secret: used for change detection only) */
export function fingerprint(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0")
}

const STAMP_VISIT_CAP = 200

/**
 * How recently a note has effectively changed, counting everything it shows by
 * including other notes (as far as the reader may see them, to the same depth
 * the app draws). `etag` changes whenever the note or anything it shows
 * changes, or an included note stops being readable.
 */
export function effectiveStamp(n: Note, get: Lookup): { effectiveUpdatedAt: number, etag: string } {
  let latest = n.updatedAt
  const parts = [`${n.id}:${n.rev}`]
  let visits = 0
  const walk = (doc: RichNode | null, trail: string[]) => {
    for (const id of includedIds(doc)) {
      if (visits++ > STAMP_VISIT_CAP) return
      const r = resolveEmbed(id, trail, get)
      if (r.kind !== "ok") { parts.push(`${id}:${r.kind}`); continue }
      latest = Math.max(latest, r.note.updatedAt)
      parts.push(`${id}:${r.note.rev}`)
      walk(r.note.body, [...trail, id])
    }
  }
  walk(n.body, [n.id])
  return { effectiveUpdatedAt: latest, etag: fingerprint(parts.join("|")) }
}

export interface MasterHit { noteId: string, /** Notes from the changed one up to this master */ path: string[] }

/**
 * Every note that includes `start`, directly or through other notes, up to
 * `maxDepth` levels (the same depth the app draws). `parentsOf` lists the notes
 * that directly include an id. Each master is reported once, by its shortest path.
 */
export async function walkMasters(start: string, parentsOf: (id: string) => string[] | Promise<string[]>, maxDepth = MAX_EMBED_DEPTH, cap = 50): Promise<MasterHit[]> {
  const seen = new Set<string>([start])
  const out: MasterHit[] = []
  let frontier: MasterHit[] = [{ noteId: start, path: [start] }]
  for (let depth = 0; depth < maxDepth && frontier.length && out.length < cap; depth++) {
    const next: MasterHit[] = []
    for (const hit of frontier) {
      for (const p of await parentsOf(hit.noteId)) {
        if (seen.has(p) || out.length >= cap) continue
        seen.add(p)
        const h = { noteId: p, path: [...hit.path, p] }
        out.push(h); next.push(h)
      }
    }
    frontier = next
  }
  return out
}

/** `![Title](note:ID)` on a line of its own, optionally with "title=0" to hide the included note's title */
const INCLUDE_LINE = /^\s*!\[([^\]]*)\]\(note:([\w-]+)(?:\s+"([^"]*)")?\)\s*$/

/** Plain text (Markdown-ish, one paragraph per line) to a document, turning include lines into include blocks */
export function textToRichWithIncludes(text: string): RichNode {
  const content: RichNode[] = text.replace(/\r\n/g, "\n").split(/\n/).map((line) => {
    const m = INCLUDE_LINE.exec(line)
    if (m) return embedNode(m[2], m[1], !/\btitle=0\b/.test(m[3] ?? ""))
    return line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" }
  })
  return { type: "doc", content }
}

/** Why a new body may not include what it does (empty when fine). `hostId` is the note being written, if it exists yet */
export function includeProblems(body: RichNode | null, hostId: string | null, get: Lookup): string[] {
  const out: string[] = []
  for (const id of includedIds(body)) {
    if (hostId && id === hostId) { out.push(`${id}: a note can't include itself`); continue }
    const why = whyNotIncludable(get(id))
    if (why) { out.push(`${id}: ${PLACEHOLDER[why]}`); continue }
    if (hostId && reaches(id, hostId, get)) out.push(`${id}: it already includes this note, so including it would loop`)
  }
  return out
}
