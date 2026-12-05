import { liveItems, type Note } from "../../../shared/model"
import { noteToMarkdown, noteToText, richToMarkdown, richToText } from "../../../shared/text"

// ── How notes look in API responses ───────────────────────────────────────────

export type Format = "markdown" | "text" | "tiptap"
export type Fields = "summary" | "full"

export const WEB_URL = "https://notes.marknotton.uk"
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null)

export function present(n: Note, uid: string, fields: Fields = "full", format: Format = "markdown") {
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
  const items = liveItems(n.items)
  if (fields === "summary") {
    const snippet = n.type === "checklist"
      ? items.slice(0, 5).map((i) => `${i.done ? "☑" : "☐"} ${i.text}`).join("\n")
      : n.bodyText.slice(0, 200)
    return { ...meta, snippet, itemsDone: items.filter((i) => i.done).length, itemsTotal: items.length }
  }
  return {
    ...meta,
    content: format === "tiptap" ? n.body : format === "text" ? richToText(n.body) : richToMarkdown(n.body),
    items: items.map((i) => ({ id: i.id, text: i.text, done: i.done, indent: i.indent, remindAt: iso(i.remindAt) })),
    links: n.links.map((l) => ({ url: l.url, title: l.title ?? null })),
    asMarkdown: noteToMarkdown(n),
    asText: noteToText(n)
  }
}
