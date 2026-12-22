import { liveItems, type ChecklistItem, type Note, type RichNode } from "../../../shared/model"
import { textToRichWithIncludes } from "../../../shared/embeds"
import { richToText } from "../../../shared/text"
import { ApiError, forbidden, notFound } from "./errors"
import type { Change } from "./writes"

// ── How a note changes ────────────────────────────────────────────────────────
// The change builders the REST API and the MCP server share. Each returns a
// Change for changeNote (writes.ts), which runs it inside a transaction on the
// note as it is right now. No Express and no request objects in here.

export interface ItemInput { text: string, done?: boolean, indent?: number }

export interface NotePatchInput {
  title?: string
  content?: string
  labels?: string[]
  addLabels?: string[]
  removeLabels?: string[]
  colour?: string
  pinned?: boolean
  archived?: boolean
  reminderAt?: string | null
  groupIds?: string[]
}

export const toItems = (items: ItemInput[], start = 0): ChecklistItem[] =>
  items.map((i, k) => ({ id: crypto.randomUUID(), text: i.text, done: !!i.done, indent: i.indent ?? 0, pos: start + k, remindAt: null }))

/** PATCH /notes/:id. `checkBody` throws if a new body includes notes it shouldn't */
export function notePatchChange(b: NotePatchInput, o: { uid: string, checkBody: (body: RichNode, hostId: string) => void }): Change {
  return (cur: Note) => {
    const p: Partial<Note> = {}
    if (b.title !== undefined) p.title = b.title
    if (b.content !== undefined) {
      if (cur.type !== "text") throw new ApiError(409, "conflict", "This is a checklist: change its items instead")
      p.body = textToRichWithIncludes(b.content); p.bodyText = richToText(p.body)
      o.checkBody(p.body, cur.id)
    }
    let labels = b.labels ?? cur.labels
    if (b.addLabels) labels = [...new Set([...labels, ...b.addLabels])]
    if (b.removeLabels) labels = labels.filter((l) => !b.removeLabels!.some((r) => r.toLowerCase() === l.toLowerCase()))
    if (b.labels || b.addLabels || b.removeLabels) p.labels = labels
    if (b.colour !== undefined) p.colour = b.colour
    if (b.pinned !== undefined) p.pinned = b.pinned
    if (b.archived !== undefined) p.archived = b.archived
    if (b.reminderAt !== undefined) p.reminderAt = b.reminderAt ? Date.parse(b.reminderAt) : null
    if (b.groupIds !== undefined) {
      if (cur.ownerUid !== o.uid) throw forbidden("Only the note's owner can change its groups")
      p.groupIds = b.groupIds
    }
    return p
  }
}

/** POST /notes/:id/items. `onAdded` receives the new items (the change can run again on a retry) */
export function addItemsChange(add: ItemInput[], onAdded?: (items: ChecklistItem[]) => void): Change {
  return (cur) => {
    if (cur.type !== "checklist") {
      if (cur.bodyText.trim()) throw new ApiError(409, "conflict", "This note is text, not a checklist")
    }
    const live = liveItems(cur.items)
    const start = live.length ? Math.max(...live.map((i) => i.pos)) + 1 : 0
    const added = toItems(add, start)
    onAdded?.(added)
    return { type: "checklist", items: [...cur.items, ...added] }
  }
}

const findItem = (cur: Note, itemId: string) => {
  const it = cur.items.find((i) => i.id === itemId && !i.deleted)
  if (!it) throw notFound("item")
  return it
}

/** PATCH /notes/:id/items/:itemId */
export function patchItemChange(itemId: string, b: Partial<ItemInput>): Change {
  return (cur) => {
    findItem(cur, itemId)
    return { items: cur.items.map((i) => (i.id === itemId ? { ...i, ...b, indent: b.indent ?? i.indent } : i)) }
  }
}

/** DELETE /notes/:id/items/:itemId. Leaves a tombstone, so other devices can't bring it back */
export function removeItemChange(itemId: string): Change {
  return (cur) => {
    if (!cur.items.some((i) => i.id === itemId)) throw notFound("item")
    return { items: cur.items.map((i) => (i.id === itemId ? { id: i.id, text: "", done: false, indent: 0, pos: i.pos, remindAt: null, deleted: true } : i)) }
  }
}
