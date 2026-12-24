// ── The note footer, per person ───────────────────────────────────────────────
// The row of buttons under a note. Every button is an entry in FOOTER_ITEMS
// (pure data, so it's easy to test); icons and what each one does live with the
// editor in src/notes/footerItems.tsx. To add a button later: add an entry here,
// then its icon and action there. People who have already arranged their footer
// get the new button in their "Not in the footer" row, or in the footer if it
// isn't `hidden` by default.

export interface FooterItemInfo {
  id: string
  label: string
  /** One line for the settings page */
  hint: string
  /** Can't be removed from the footer (it can still be moved) */
  required?: boolean
  /** Starts in the "Not in the footer" row */
  hidden?: boolean
}

export const FOOTER_ITEMS: readonly FooterItemInfo[] = [
  { id: "reminder", label: "Reminder", hint: "Set a time to be reminded" },
  { id: "colour", label: "Colour", hint: "Colour and background" },
  { id: "labels", label: "Labels", hint: "Add or remove labels" },
  { id: "labelOnly", label: "Hide from main board", hint: "Only show the note under its labels. Appears once a note has a label" },
  { id: "picture", label: "Card picture", hint: "Add, style or change the picture on the card" },
  { id: "share", label: "Share", hint: "Share with people and groups" },
  { id: "card", label: "Bank card", hint: "Add bank card details" },
  { id: "link", label: "Link preview", hint: "Add a link with a preview" },
  { id: "type", label: "Text or checklist", hint: "Switch the note between text and a checklist" },
  { id: "archive", label: "Archive", hint: "Archive or restore the note" },
  { id: "image", label: "Save as image", hint: "Save or send the note as one picture" },
  { id: "history", label: "Version history", hint: "See who changed the note and when, and go back to an earlier version" },
  { id: "settings", label: "Note settings", hint: "Everything else about the note", required: true },
  { id: "pin", label: "Pin", hint: "Pin the note to the top of the board", hidden: true },
  { id: "include", label: "Include notes", hint: "Put other notes inside this one", hidden: true },
  { id: "copyLink", label: "Copy link", hint: "Copy a link that opens this note", hidden: true },
  { id: "copyText", label: "Copy text", hint: "Copy the note as plain text", hidden: true }
]

export const FOOTER_IDS: readonly string[] = FOOTER_ITEMS.map((i) => i.id)
export const footerItem = (id: string) => FOOTER_ITEMS.find((i) => i.id === id)

export interface FooterLayout {
  /** What's in the footer, in order */
  shown: string[]
  /** What was taken out, in order. Anything in neither list is new since the layout was saved */
  hidden: string[]
  /** When it was last changed (ms). The newest copy wins when devices or backups disagree. 0 = never customised */
  at: number
}

export function defaultFooter(): FooterLayout {
  return {
    shown: FOOTER_ITEMS.filter((i) => !i.hidden).map((i) => i.id),
    hidden: FOOTER_ITEMS.filter((i) => i.hidden).map((i) => i.id),
    at: 0
  }
}

/** Accepts anything (old data, hand edits) and returns a layout that is always valid: every button in exactly one row, and the required ones in the footer */
export function sanitiseFooter(raw: unknown): FooterLayout {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const known = new Set(FOOTER_IDS)
  const seen = new Set<string>()
  const list = (v: unknown) => (Array.isArray(v) ? v : []).filter((id): id is string => typeof id === "string" && known.has(id) && !seen.has(id) && !!seen.add(id))
  const shown = list(r.shown)
  const hidden = list(r.hidden).filter((id) => !footerItem(id)?.required)
  for (const i of FOOTER_ITEMS) {
    if (shown.includes(i.id) || hidden.includes(i.id)) continue
    // Required, or new since this layout was saved
    if (i.hidden && !i.required) hidden.push(i.id)
    else shown.push(i.id)
  }
  const at = typeof r.at === "number" && Number.isFinite(r.at) && r.at > 0 ? r.at : 0
  return { shown, hidden, at }
}

/** The newer of two layouts wins, whole (a footer is one arrangement, not a set of independent choices) */
export function mergeFooter(a: FooterLayout, b: FooterLayout): FooterLayout {
  return b.at > a.at ? b : a
}

export const isDefaultFooter = (l: FooterLayout) => {
  const d = defaultFooter()
  return l.shown.join() === d.shown.join() && l.hidden.join() === d.hidden.join()
}

/** A layout from two rows (as arranged on the settings page) */
export const arrangeFooter = (shown: string[], hidden: string[], at = Date.now()): FooterLayout => ({ ...sanitiseFooter({ shown, hidden }), at })

/** Puts the default back. Stamped, so other devices follow the reset rather than keeping their old arrangement */
export const resetFooter = (at = Date.now()): FooterLayout => ({ ...defaultFooter(), at })
