import { effectiveStamp } from "../../../shared/embeds"
import type { Note } from "../../../shared/model"
import { searchScore, searchTerms } from "../../../shared/text"
import { ApiError } from "./errors"
import type { IncludeContext } from "./present"

// ── Finding notes ─────────────────────────────────────────────────────────────
// The filter, search and sort the REST API and the MCP server share.

export interface FindQuery {
  q?: string
  group?: string
  label?: string
  colour?: string
  type?: "text" | "checklist"
  pinned?: "true" | "false"
  archived: "true" | "false" | "any"
  /** "any" includes notes in the bin as well */
  trashed: "true" | "false" | "any"
  updatedSince?: string
  sort?: "updated" | "created" | "title" | "relevance"
}

/** Filters and sorts notes (from the cache, or only the ones an agent may see) */
export function findNotes(all: Note[], ctx: IncludeContext, q: FindQuery): Note[] {
  let notes = all
  const terms = searchTerms(q.q ?? "")
  const since = q.updatedSince ? Date.parse(q.updatedSince) : 0
  notes = notes.filter((n) =>
    (q.trashed === "any" || (q.trashed === "true" ? !!n.trashedAt : !n.trashedAt))
    && (q.archived === "any" || n.archived === (q.archived === "true"))
    && (!q.group || n.groupIds.includes(q.group))
    && (!q.label || n.labels.some((l) => l.toLowerCase() === q.label!.toLowerCase()))
    && (!q.colour || n.colour === q.colour)
    && (!q.type || n.type === q.type)
    && (!q.pinned || n.pinned === (q.pinned === "true"))
    // A note also counts as updated when a note it includes was
    && (!since || n.updatedAt > since || effectiveStamp(n, ctx.get).effectiveUpdatedAt > since))
  const scored = notes.map((n) => ({ n, s: searchScore(n, terms) })).filter((x) => x.s > 0)
  const sort = q.sort ?? (terms.length ? "relevance" : "updated")
  scored.sort((a, b) =>
    sort === "relevance" ? b.s - a.s || b.n.updatedAt - a.n.updatedAt
      : sort === "created" ? b.n.createdAt - a.n.createdAt
        : sort === "title" ? a.n.title.localeCompare(b.n.title)
          : Number(b.n.pinned) - Number(a.n.pinned) || b.n.updatedAt - a.n.updatedAt)
  return scored.map((x) => x.n)
}

export const decodeCursor = (c?: string) => {
  if (!c) return 0
  try { const o = JSON.parse(Buffer.from(c, "base64url").toString()).o; if (Number.isInteger(o) && o >= 0) return o } catch { /* invalid */ }
  throw new ApiError(422, "invalid", "That cursor isn't valid. Use nextCursor from the previous page")
}
export const encodeCursor = (o: number) => Buffer.from(JSON.stringify({ o })).toString("base64url")
