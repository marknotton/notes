import { isLabelOnly, liveItems, type Note } from "../../shared/model"
import { searchScore, searchTerms } from "../../shared/text"
import type { GroupBy } from "../lib/settings"
import { colourLabel } from "../lib/backgrounds"

// ── Which notes a view shows, and in what order ──────────────────────────────

const hasTasks = (n: { type?: string, content?: unknown[] } | null | undefined): boolean =>
  !!n && (n.type === "taskList" || (Array.isArray(n.content) && n.content.some((c) => hasTasks(c as { type?: string, content?: unknown[] }))))

/** A checklist note, or a text note that has a checklist block in it */
export const isList = (n: Note) => n.type === "checklist" || hasTasks(n.body as { type?: string, content?: unknown[] } | null)

/** A new note that starts with an empty checklist block */
export const EMPTY_LIST = { type: "doc", content: [{ type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] }] }] } as unknown as Note["body"]

export type View =
  | { kind: "notes" }
  | { kind: "reminders" }
  | { kind: "cards" }
  | { kind: "label", label: string }
  | { kind: "group", groupId: string }
  | { kind: "shared" }
  | { kind: "archive" }
  | { kind: "trash" }

export interface Filters {
  colour: string | null
  type: "text" | "checklist" | null
  hasAttachments: boolean
  hasLinks: boolean
}

export const NO_FILTERS: Filters = { colour: null, type: null, hasAttachments: false, hasLinks: false }

export function filterNotes(all: Note[], view: View, query: string, filters: Filters, uid: string | null): Note[] {
  const terms = searchTerms(query)
  const scored: { n: Note, score: number }[] = []
  for (const n of all) {
    if (n.deletedAt) continue
    if (view.kind === "trash") { if (!n.trashedAt) continue }
    else if (n.trashedAt) continue
    if (view.kind === "archive" && !n.archived) continue
    if ((view.kind === "notes" || view.kind === "cards" || view.kind === "label" || view.kind === "group" || view.kind === "shared") && n.archived && !terms.length) continue
    if (view.kind === "reminders" && !n.reminderAt && !liveItems(n.items).some((i) => i.remindAt)) continue
    // Label-only notes stay off the main board, but search still finds them
    if (view.kind === "notes" && !terms.length && isLabelOnly(n)) continue
    if (view.kind === "cards" && !n.isCard) continue
    if (view.kind === "label" && !n.labels.includes(view.label)) continue
    if (view.kind === "group" && !n.groupIds.includes(view.groupId)) continue
    if (view.kind === "shared" && !(n.groupIds.length || n.sharedWith.length || (uid && n.ownerUid && n.ownerUid !== uid))) continue
    if (filters.colour && n.colour !== filters.colour) continue
    if (filters.type && (filters.type === "checklist" ? !isList(n) : isList(n))) continue
    if (filters.hasAttachments && !n.attachments.length) continue
    if (filters.hasLinks && !n.links.length) continue
    // Locked notes stay findable by title only, so their contents don't leak through search
    const score = n.sensitivity === "locked" && terms.length
      ? searchScore({ ...n, bodyText: "", items: [], links: [] }, terms)
      : searchScore(n, terms)
    if (!score) continue
    scored.push({ n, score })
  }
  return scored
    .sort((a, b) => (terms.length ? b.score - a.score : 0)
      || (view.kind === "reminders" ? nextReminder(a.n) - nextReminder(b.n) : 0)
      || b.n.updatedAt - a.n.updatedAt)
    .map((x) => x.n)
}

export function nextReminder(n: Note): number {
  const times = [n.reminderAt, ...liveItems(n.items).map((i) => i.remindAt)].filter((t): t is number => typeof t === "number")
  return times.length ? Math.min(...times) : Infinity
}

export interface Section { key: string, title: string | null, notes: Note[] }

/** Pinned first, then everything else, optionally grouped */
export function sections(notes: Note[], view: View, groupBy: GroupBy, groupName: (id: string) => string): Section[] {
  const showPinned = view.kind !== "trash" && view.kind !== "archive"
  const pinned = showPinned ? notes.filter((n) => n.pinned) : []
  const rest = showPinned ? notes.filter((n) => !n.pinned) : notes
  const out: Section[] = []
  if (pinned.length) out.push({ key: "pinned", title: "Pinned", notes: pinned })
  if (groupBy === "none") {
    if (rest.length) out.push({ key: "others", title: pinned.length ? "Others" : null, notes: rest })
    return out
  }
  const buckets = new Map<string, Note[]>()
  const add = (k: string, n: Note) => { const b = buckets.get(k) ?? []; b.push(n); buckets.set(k, b) }
  for (const n of rest) {
    if (groupBy === "label") (n.labels.length ? n.labels : ["No label"]).forEach((l) => add(l, n))
    else if (groupBy === "colour") add(colourLabel(n.colour), n)
    else if (groupBy === "group") (n.groupIds.length ? n.groupIds.map(groupName) : ["Just me"]).forEach((g) => add(g, n))
    else add(dateBucket(n.updatedAt), n)
  }
  const order = groupBy === "date" ? DATE_BUCKETS : [...buckets.keys()].sort((a, b) => a.localeCompare(b))
  for (const k of order) if (buckets.has(k)) out.push({ key: `g:${k}`, title: k, notes: buckets.get(k)! })
  return out
}

const DATE_BUCKETS = ["Today", "Yesterday", "This week", "This month", "Earlier this year", "Older"]

export function dateBucket(ms: number, now = Date.now()): string {
  const d = new Date(now); d.setHours(0, 0, 0, 0)
  const today = d.getTime()
  const day = 86_400_000
  if (ms >= today) return "Today"
  if (ms >= today - day) return "Yesterday"
  if (ms >= today - 6 * day) return "This week"
  if (ms >= new Date(d.getFullYear(), d.getMonth(), 1).getTime()) return "This month"
  if (ms >= new Date(d.getFullYear(), 0, 1).getTime()) return "Earlier this year"
  return "Older"
}

export function allLabels(notes: Note[], extra: string[] = []): string[] {
  const set = new Set(extra)
  for (const n of notes) if (!n.deletedAt) n.labels.forEach((l) => set.add(l))
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
}

export const isEmptyNote = (n: Note) =>
  !n.title.trim() && !n.bodyText.trim() && !liveItems(n.items).some((i) => i.text.trim() || i.description) && !n.attachments.length && !n.links.length
