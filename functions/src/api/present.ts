import { effectiveStamp, expandNote, listIncludes } from "../../../shared/embeds"
import { liveItems, type Note } from "../../../shared/model"
import { noteToMarkdown, noteToText, richToMarkdown, richToText } from "../../../shared/text"

// ── How notes look in API responses ───────────────────────────────────────────

export type Format = "markdown" | "text" | "tiptap"
export type Fields = "summary" | "full"

export const WEB_URL = "https://notes.marknotton.uk"
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null)

/** What the reader may see of other notes: for includes, and for who includes this one */
export interface IncludeContext {
  get: (id: string) => Note | undefined
  /** Note id to the ids of the notes that directly include it */
  reverse: Map<string, string[]>
  /** Return the text of included notes inside the body */
  expand: boolean
}

const NO_CONTEXT: IncludeContext = { get: () => undefined, reverse: new Map(), expand: false }

export function present(n: Note, uid: string, fields: Fields = "full", format: Format = "markdown", ctx: IncludeContext = NO_CONTEXT) {
  const encrypted = n.sensitivity === "encrypted"
  const meta = {
    id: n.id,
    type: n.type,
    title: encrypted ? null : n.title,
    labels: n.labels,
    colour: n.colour,
    pinned: n.pinned,
    archived: n.archived,
    trashed: !!n.trashedAt,
    sensitivity: n.sensitivity,
    encrypted,
    reminderAt: iso(n.reminderAt),
    groupIds: n.groupIds,
    mine: n.ownerUid === uid,
    pictures: n.attachments.length,
    createdAt: iso(n.createdAt),
    updatedAt: iso(n.updatedAt),
    rev: n.rev,
    url: `${WEB_URL}/?note=${encodeURIComponent(n.id)}`
  }
  if (encrypted) return { ...meta, snippet: null }
  const stamp = effectiveStamp(n, ctx.get)
  const includedBy = (ctx.reverse.get(n.id) ?? []).map((id) => ctx.get(id)).filter((m): m is Note => !!m && !m.deletedAt && !m.trashedAt && m.sensitivity !== "encrypted")
    .map((m) => ({ noteId: m.id, title: m.title || null }))
  const relations = {
    effectiveUpdatedAt: iso(stamp.effectiveUpdatedAt),
    etag: stamp.etag,
    includes: listIncludes(n, ctx.get),
    includedBy
  }
  const items = liveItems(n.items)
  if (fields === "summary") {
    const snippet = n.type === "checklist"
      ? items.slice(0, 5).map((i) => `${i.done ? "☑" : "☐"} ${i.text}`).join("\n")
      : n.bodyText.slice(0, 200)
    return { ...meta, ...relations, snippet, itemsDone: items.filter((i) => i.done).length, itemsTotal: items.length }
  }
  const shown = ctx.expand ? expandNote(n, ctx.get) : n
  return {
    ...meta,
    ...relations,
    expanded: ctx.expand,
    content: format === "tiptap" ? shown.body : format === "text" ? richToText(shown.body) : richToMarkdown(shown.body),
    items: items.map((i) => ({ id: i.id, text: i.text, done: i.done, indent: i.indent, ...(i.heading ? { heading: true } : {}), ...(i.description ? { description: true } : {}), remindAt: iso(i.remindAt) })),
    links: n.links.map((l) => ({ url: l.url, title: l.title ?? null })),
    asMarkdown: noteToMarkdown(shown),
    asText: noteToText(shown)
  }
}
