import type { Note } from "../../shared/model"
// ── Friendly dates ────────────────────────────────────────────────────────────

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" })
const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" })
const full = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" })

/** "Today, 09:00", "Tomorrow, 18:30", "Fri, 12:00", "3 Jan, 10:00" */
export function formatWhen(ms: number, now = Date.now()): string {
  const d = new Date(ms)
  const start = new Date(now); start.setHours(0, 0, 0, 0)
  const diffDays = Math.floor((ms - start.getTime()) / 86_400_000)
  const t = time.format(d)
  if (diffDays === 0) return `Today, ${t}`
  if (diffDays === 1) return `Tomorrow, ${t}`
  if (diffDays === -1) return `Yesterday, ${t}`
  if (diffDays > 1 && diffDays < 7) return `${weekday.format(d)}, ${t}`
  if (d.getFullYear() === new Date(now).getFullYear()) return `${dayMonth.format(d)}, ${t}`
  return `${full.format(d)}, ${t}`
}

/** "Edited 5 minutes ago", "Edited 3 Jan" */
export function formatEdited(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000)
  if (s < 45) return "Edited just now"
  if (s < 3600) return `Edited ${Math.round(s / 60)} min ago`
  if (s < 86_400) return `Edited ${Math.round(s / 3600)} h ago`
  const d = new Date(ms)
  return `Edited ${d.getFullYear() === new Date(now).getFullYear() ? dayMonth.format(d) : full.format(d)}`
}

/** Value for <input type="datetime-local"> */
export function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

const timeOnly = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" })

/**
 * Who made a note's last change, for its footer: null when it was you on a note that isn't shared
 * (no point saying so), otherwise a name. AI agents show under their token's name.
 */
export function lastEditor(n: Pick<Note, "updatedBy" | "updatedVia" | "people" | "sharedWith" | "groupIds">, me: string | null): string | null {
  if (n.updatedVia) return n.updatedVia
  if (!n.updatedBy || n.updatedBy === me) return n.sharedWith.length || n.groupIds.length ? "you" : null
  return n.people?.[n.updatedBy]?.name || "someone else"
}

/** "Edited 5 min ago by Sam", and from a day on "Edited 3 Jan, 14:20 by Sam" */
export function formatEditedBy(n: Pick<Note, "updatedAt" | "updatedBy" | "updatedVia" | "people" | "sharedWith" | "groupIds">, me: string | null, now = Date.now()): string {
  const when = now - n.updatedAt < 86_400_000 ? formatEdited(n.updatedAt, now) : `${formatEdited(n.updatedAt, now)}, ${timeOnly.format(n.updatedAt)}`
  const who = lastEditor(n, me)
  return who ? `${when} by ${who}` : when
}

/** The full date and time, and who, for a tooltip */
export function editedTitle(n: Pick<Note, "updatedAt" | "updatedBy" | "updatedVia" | "people" | "sharedWith" | "groupIds">, me: string | null): string {
  const who = n.updatedVia ? `${n.updatedVia} (AI agent or API)` : (!n.updatedBy || n.updatedBy === me ? "you" : lastEditor(n, me))
  return `Last edited ${new Date(n.updatedAt).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" })} by ${who}`
}
