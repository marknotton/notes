import { liveItems, type CardDetails, type ChecklistItem, type Cipher, type LinkPreview, type Note, type RichNode } from "./model"

// ── Note history ──────────────────────────────────────────────────────────────
// Every note keeps a trail of earlier versions in notes/{id}/history. A version
// is the note's content at the end of a burst of edits: edits by the same
// person (or the same agent) within ten minutes land in one entry, which is
// overwritten as they go, so typing doesn't write a document per keystroke.
// Colour, pinning, labels and sharing aren't versioned: only what's written.
//
// An encrypted note's version holds its cipher and nothing readable.
// Pure rules only; reading and writing live in src/lib/noteHistory.ts (apps)
// and functions/src/api/history.ts (API and MCP writes).

/** Edits closer together than this, by the same author, share one entry */
export const HISTORY_BURST_MS = 10 * 60_000
/** Entries expire this long after their last edit (turn on a Firestore TTL policy for `expireAt`) */
export const HISTORY_KEEP_DAYS = 180
/** A version bigger than this isn't kept, so it can never push a write over Firestore's document limit */
export const HISTORY_MAX_BYTES = 700_000
export const HISTORY_SHOWN = 100

export type HistoryVia = "app" | "mcp" | "api"
export type HistoryKind = "edit" | "created" | "restore-point"

/** The versioned part of a note */
export interface HistorySnapshot {
  type: Note["type"]
  title: string
  body: RichNode | null
  bodyText: string
  items: ChecklistItem[]
  links: LinkPreview[]
  card: CardDetails | null
  cipher: Cipher | null
}

export interface HistoryEntry {
  id: string
  /** When it was last written (ms) */
  at: number
  /** When this burst of edits began (ms) */
  startedAt: number
  by: string
  /** Who, as they were known at the time: a person's name or an agent's token name */
  name: string
  via: HistoryVia
  /** For agents: the app that connected (as it says itself) */
  client: string | null
  rev: number
  fields: string[]
  kind: HistoryKind
  sensitivity: Note["sensitivity"]
  snap: HistorySnapshot
}

const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null))

export function snapshotOf(n: Note): HistorySnapshot {
  const encrypted = n.sensitivity === "encrypted"
  return {
    type: n.type,
    title: encrypted ? "" : n.title,
    body: encrypted ? null : plain(n.body),
    bodyText: encrypted ? "" : n.bodyText,
    items: encrypted ? [] : plain(liveItems(n.items)),
    links: encrypted ? [] : plain(n.links),
    card: encrypted ? null : plain(n.card ?? null),
    cipher: plain(n.cipher)
  }
}

export const FIELD_LABELS: Record<string, string> = {
  title: "Title", body: "Text", items: "List", type: "Note type", links: "Links", card: "Card details", cipher: "Locked contents", created: "Created"
}

/** Which versioned fields differ. A new note (no `before`) is "created" */
export function changedHistoryFields(before: Note | null, after: Note): string[] {
  if (!before) return ["created"]
  const a = snapshotOf(before)
  const b = snapshotOf(after)
  const out: string[] = []
  for (const k of ["title", "body", "items", "type", "links", "card"] as const) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(k)
  if ((a.cipher?.ct ?? null) !== (b.cipher?.ct ?? null)) out.push("cipher")
  return out
}

export const describeFields = (fields: string[]) => fields.map((f) => FIELD_LABELS[f] ?? f).join(", ")

export const snapshotTooBig = (s: HistorySnapshot) => JSON.stringify(s).length > HISTORY_MAX_BYTES

const bucketOf = (at: number) => Math.floor(at / HISTORY_BURST_MS).toString(36).padStart(7, "0")

/**
 * The id of the entry an edit belongs to. `actor` is "app" for a person in the
 * apps (the only one the security rules let a client write) or an agent key.
 */
export const historyId = (at: number, actor: string, uid: string) => `${bucketOf(at)}-${actor}-${uid}`
/** A one-off entry (the note as it was just before a restore) that no later edit overwrites */
export const restorePointId = (at: number, uid: string) => `r${at.toString(36)}-app-${uid}`

/** Merges the fields of an edit into those already in its burst, keeping a stable order */
export const unionFields = (a: string[], b: string[]) => [...new Set([...a, ...b])]

/** True when a version can be put back on this note as it is now (an encrypted note only takes versions that are still encrypted) */
export function canRestore(current: Note, e: Pick<HistoryEntry, "sensitivity" | "snap">): boolean {
  const enc = (s: string) => s === "encrypted"
  if (enc(current.sensitivity) !== enc(e.sensitivity)) return false
  if (enc(current.sensitivity)) return !!e.snap.cipher && e.snap.cipher.keyId === current.cipher?.keyId
  return true
}

/**
 * The fields to put back. List items already on the note keep their ids; ones
 * that were since deleted come back with new ids (a deleted item's tombstone
 * wins when devices merge, so reusing its id could be undone), and items that
 * weren't in the version become tombstones.
 */
export function restorePatch(current: Note, snap: HistorySnapshot, newId: () => string): Partial<Note> {
  const live = new Map(current.items.filter((i) => !i.deleted).map((i) => [i.id, i]))
  const keep = new Set<string>()
  const restored = snap.items.map((i) => {
    const id = live.has(i.id) ? i.id : newId()
    keep.add(id)
    const { deleted: _d, ...rest } = i
    return { ...rest, id }
  })
  const gone = current.items.filter((i) => !i.deleted && !keep.has(i.id)).map((i) => ({ ...i, deleted: true }))
  const tombs = current.items.filter((i) => i.deleted)
  return {
    type: snap.type, title: snap.title, body: plain(snap.body), bodyText: snap.bodyText,
    items: [...restored, ...gone, ...tombs], links: plain(snap.links), card: plain(snap.card), cipher: plain(snap.cipher)
  }
}
