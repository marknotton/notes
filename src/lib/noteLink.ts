import { WEB_URL, isTauri } from "./platform"

// ── Links to a single note ────────────────────────────────────────────────────
// /?note=<id>. A query string, because GitHub Pages has no SPA rewrites.
// The id is the note's id and is the same one the REST API uses. Links only
// open for people who can already see the note (the owner, or someone it's
// shared with); for anyone else the app says it couldn't find it.

const PARAM = "note"

/** The path (with query) shown while a note is open */
export const noteLinkPath = (id: string) => `${location.pathname}?${PARAM}=${encodeURIComponent(id)}`

/** A full link. The desktop and Android apps have no web address of their own, so they link to the web app */
export const noteLink = (id: string) => `${isTauri ? WEB_URL : location.origin}/?${PARAM}=${encodeURIComponent(id)}`

/** The note id in the address, if any. Doesn't change the address */
export function noteIdFromUrl(search = location.search): string | null {
  const id = new URLSearchParams(search).get(PARAM)?.trim()
  return id || null
}

/** Takes the note id off the address (the editor puts it back once the note is open) */
export function clearNoteIdFromUrl() {
  const p = new URLSearchParams(location.search)
  if (!p.has(PARAM)) return
  p.delete(PARAM)
  const q = p.toString()
  history.replaceState(history.state, "", location.pathname + (q ? `?${q}` : ""))
}

/**
 * What to hand to an AI agent or a colleague. Only the id, the title (when it
 * isn't encrypted), the kind and the link. Never the body or any card details.
 */
export function noteReference(n: { id: string, title: string, type: string, sensitivity: string }): string {
  const lines = [`Note ID: ${n.id}`]
  if (n.sensitivity !== "encrypted" && n.title.trim()) lines.push(`Title: ${n.title.trim()}`)
  lines.push(`Type: ${n.type === "checklist" ? "checklist" : "note"}`, `Link: ${noteLink(n.id)}`, "API: GET /notes/" + n.id)
  return lines.join("\n")
}
