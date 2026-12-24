// ── The note model ────────────────────────────────────────────────────────────
// Shared by the app (src/) and Cloud Functions (functions/), so the API and
// the sync engine agree on shapes and merge rules. Keep this file free of
// browser and Node APIs.

export type NoteType = "text" | "checklist"
/** none: normal. locked: hidden behind a PIN in the app only (NOT encrypted). encrypted: AES-GCM on device */
export type Sensitivity = "none" | "locked" | "encrypted"

/** A Tiptap/ProseMirror JSON node. Kept loose here on purpose */
export interface RichNode {
  type: string
  attrs?: Record<string, unknown>
  content?: RichNode[]
  marks?: { type: string, attrs?: Record<string, unknown> }[]
  text?: string
}

export interface ChecklistItem {
  id: string
  text: string
  done: boolean
  /** 0 (top level) to 2 */
  indent: number
  /** Sort key: items sort by pos ascending. Reordering picks a value between neighbours */
  pos: number
  remindAt: number | null
  /** A section heading: no tick box, never done, always top level */
  heading?: boolean
  /**
   * A rich-text description inset in the list (pictures, chips, formatting; never a checklist).
   * `text` mirrors its plain text so search, cards and agents still read something sensible
   */
  description?: RichNode | null
  /**
   * Tombstone. Deleted items stay in the array (marked, no text) so a
   * three-way merge can't bring them back from another device's copy.
   */
  deleted?: boolean
}

export interface Attachment {
  id: string
  name: string
  mime: string
  size: number
  /** Firebase Storage path, once uploaded */
  path: string | null
  /** Image dimensions, when known */
  width?: number
  height?: number
  /** How the picture sits in its frame on a card, set by dragging in the viewer */
  frame?: PictureFrame
  /** The same, for when the note is open. Missing means the same as on the card */
  frameOpen?: PictureFrame
  /** The same, for when the note is included in another note. Missing means the same as on the card */
  frameInjected?: PictureFrame
  /** A picture placed inside the text, not the card's featured picture */
  inline?: boolean
}

/** The pictures a card and the top of an open note show (not those placed inside the text) */
export const featuredPictures = (n: { attachments: Attachment[] }) => n.attachments.filter((a) => !a.inline)

/** Pan as a percentage of the picture's own size, zoom as a multiple (1 = filling the frame), rotation in degrees */
/** The shape a card crops its pictures to ("match" follows each picture's own shape) */
export type PictureShape = "16:9" | "4:3" | "3:2" | "1:1" | "21:9" | "match"
export type PictureFit = "cover" | "contain"

export interface PictureFrame { x: number, y: number, zoom: number, rotate: number }

export interface LinkPreview {
  url: string
  title?: string
  description?: string
  image?: string
  siteName?: string
}

/** Display details for someone a note or group is shared with */
export interface Person { name: string, email: string, photoURL: string | null }

export type CardNetwork = "visa" | "mastercard" | "amex" | "maestro" | "other"

/** A bank card kept on a note. Only ever stored inside an encrypted note */
export interface CardDetails {
  /** The name on the card */
  holder: string
  /** What you call this card ("Shopping"), shown on it */
  nickname: string
  /** The bank, shown big on the card ("monzo"). Optional */
  issuer: string
  number: string
  /** MM/YY */
  expiry: string
  cvv: string
  network: CardNetwork
  /** One character or emoji in the top left */
  icon: string
  /** One of the themes in src/notes/cardThemes.ts */
  theme: string
  virtual: boolean
}

export const BLANK_CARD: CardDetails = { holder: "", nickname: "", issuer: "", number: "", expiry: "", cvv: "", network: "mastercard", icon: "", theme: "sunset", virtual: false }

export type PinnedWidth = "normal" | "wide" | "full"

/** How many columns a note takes on the board, given how many fit. Only pinned notes can be wider than one */
/** True when a note should stay off the main Notes board: it asked to be label-only and it still has a label */
export const isLabelOnly = (n: Pick<Note, "labelOnly" | "labels">): boolean => !!n.labelOnly && n.labels.length > 0

export function columnSpan(n: Pick<Note, "pinned" | "pinnedWidth">, columns: number): number {
  if (!n.pinned || columns < 2) return 1
  return n.pinnedWidth === "full" ? columns : n.pinnedWidth === "wide" ? Math.min(2, columns) : 1
}

export interface Cipher { v: 1, iv: string, ct: string, keyId: string }

export interface Note {
  id: string
  /** null while the note only exists on a signed-out device */
  ownerUid: string | null
  type: NoteType
  title: string
  body: RichNode | null
  /** Plain text of body, kept in step for search and previews */
  bodyText: string
  items: ChecklistItem[]
  colour: string
  /** Pattern id, gradient id or image URL */
  background: string | null
  /** This card's own picture shape and fit. Null (or missing, on older notes) means the default from Settings */
  pictureShape?: PictureShape | null
  pictureFit?: PictureFit | null
  /** The shape and fit when the note is open. Null means the same as on the card */
  pictureShapeOpen?: PictureShape | null
  pictureFitOpen?: PictureFit | null
  /** The shape and fit when the note is included in another note. Null means the same as on the card */
  pictureShapeInjected?: PictureShape | null
  pictureFitInjected?: PictureFit | null
  /** True: the picture isn't shown when the note is included in another note */
  pictureHiddenInjected?: boolean | null
  labels: string[]
  pinned: boolean
  archived: boolean
  /** In the bin since (ms). Purged after 30 days */
  trashedAt: number | null
  /** Deleted for good: a tombstone that tells other devices */
  deletedAt: number | null
  sensitivity: Sensitivity
  cipher: Cipher | null
  /** Bank card details. Present only on encrypted notes, where it is part of what is encrypted */
  card?: CardDetails | null
  /** Plain marker that this note is a bank card, so the Cards view can find encrypted ones. The details stay encrypted */
  isCard?: boolean
  /** Keep this note off the main Notes board: it only shows in its label views (and in search). Ignored while the note has no labels */
  labelOnly?: boolean
  /** Show a list of links to the headings (and included notes) beside the text when the note is open. Missing means automatic: on when the note includes other notes */
  outline?: boolean
  /** The title this note goes by in another note's outline sidebar when it's included there. Empty means its own title */
  outlineTitle?: string
  /** On a note that includes others: list the subheadings (H2) of included notes under each one in the outline sidebar */
  outlineNested?: boolean
  /**
   * How wide a pinned card is on the board: normal (one column), wide (two) or full (the whole row).
   * Only honoured while the note is pinned, but kept if it's unpinned, so pinning it again brings it back
   */
  pinnedWidth?: PinnedWidth | null
  reminderAt: number | null
  attachments: Attachment[]
  links: LinkPreview[]
  groupIds: string[]
  sharedWith: string[]
  /** Names of the people in sharedWith. Written by Cloud Functions */
  people: Record<string, Person>
  /** Set by Cloud Functions only: owner + sharedWith + group members */
  readers: string[]
  /** Server revision, +1 per accepted write. 0 = never synced */
  rev: number
  /** Opaque ids of recent writes, so a retried write is applied only once */
  recentOps: string[]
  /** For display only. Never used to order conflicting edits */
  createdAt: number
  updatedAt: number
  updatedBy: string | null
  /** Set when an AI agent or the API made the last change: its name (the person it acts for is still updatedBy). Cleared by any edit in the app */
  updatedVia?: string | null
  /** When this note is a conflict copy, the note it came from */
  conflictOf: string | null
}

export const MAX_GROUPS_PER_NOTE = 5
export const RECENT_OPS = 20

export function newNote(id: string, partial: Partial<Note> = {}, now = Date.now()): Note {
  return {
    id,
    ownerUid: null,
    type: "text",
    title: "",
    body: null,
    bodyText: "",
    items: [],
    colour: "default",
    background: null,
    labels: [],
    pinned: false,
    archived: false,
    trashedAt: null,
    deletedAt: null,
    sensitivity: "none",
    cipher: null,
    reminderAt: null,
    attachments: [],
    links: [],
    groupIds: [],
    sharedWith: [],
    people: {},
    readers: [],
    rev: 0,
    recentOps: [],
    createdAt: now,
    updatedAt: now,
    updatedBy: null,
    conflictOf: null,
    ...partial
  }
}

/** Fields a writer is allowed to change through content edits */
export const CONTENT_FIELDS = [
  "type", "title", "body", "bodyText", "items", "colour", "background", "pictureShape", "pictureFit", "pictureShapeOpen", "pictureFitOpen", "pictureShapeInjected", "pictureFitInjected", "pictureHiddenInjected", "labels",
  "pinned", "archived", "trashedAt", "deletedAt", "sensitivity", "cipher", "card", "isCard", "outline", "outlineTitle", "outlineNested", "pinnedWidth", "labelOnly",
  "reminderAt", "attachments", "links", "conflictOf"
] as const
/** Fields only the owner may change */
export const OWNER_FIELDS = ["groupIds", "sharedWith"] as const

/** Live checklist items in display order (tombstones dropped) */
export const liveItems = (items: ChecklistItem[]) =>
  items.filter((i) => !i.deleted).sort((a, b) => a.pos - b.pos)

/** Fills any missing fields (older documents, partial API payloads) */
export function normaliseNote(raw: Partial<Note> & { id: string }): Note {
  const n = newNote(raw.id, {}, raw.createdAt ?? 0)
  const out = { ...n, ...raw } as Note
  out.items = Array.isArray(out.items) ? out.items.map((i, idx) => ({ id: String(i.id), text: String(i.text ?? ""), done: !!i.done, indent: clampIndent(i.indent), pos: typeof i.pos === "number" ? i.pos : idx, remindAt: i.remindAt ?? null, ...(i.heading ? { heading: true } : {}), ...(i.description ? { description: i.description } : {}), ...(i.deleted ? { deleted: true } : {}) })) : []
  for (const k of ["labels", "groupIds", "sharedWith", "readers", "recentOps", "attachments", "links"] as const) {
    if (!Array.isArray(out[k])) (out as unknown as Record<string, unknown>)[k] = []
  }
  if (!out.people || typeof out.people !== "object") out.people = {}
  return out
}

export const clampIndent = (n: unknown) => Math.max(0, Math.min(2, typeof n === "number" ? Math.round(n) : 0))
