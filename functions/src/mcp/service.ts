import type { Firestore } from "firebase-admin/firestore"
import { EMBED_NODE, effectiveStamp, includedIds, listIncludes, reverseIndex } from "../../../shared/embeds"
import { liveItems, type Note, type RichNode } from "../../../shared/model"
import { richToMarkdown, richToText } from "../../../shared/text"
import { VARIABLE_NODE, variableText } from "../../../shared/variables"
import { addItemsChange, notePatchChange, patchItemChange, removeItemChange, toItems, type ItemInput } from "../api/changes"
import { NotesCache } from "../api/cache"
import { ApiError } from "../api/errors"
import type { IncludeContext } from "../api/present"
import { decodeCursor, encodeCursor, findNotes } from "../api/search"
import { changeNote, createNote, readNote, type Change } from "../api/writes"
import { auditHooks, auditIdFor, logDenied, type AuditCtx } from "./audit"
import { McpError, hidden } from "./errors"
import { safeMarkdown } from "./safeMarkdown"
import type { AgentScope } from "./scope"

// ── What the tools do ─────────────────────────────────────────────────────────
// Everything goes through the AgentScope, so there's one place that decides
// what a token can see and change.

const WEB_URL = "https://notes.marknotton.uk"
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null)
const MAX_TEXT = 100_000

/** Variable chips as their last value, so agents never see definitions */
function withoutVariables(n: RichNode): RichNode {
  if (n.type === VARIABLE_NODE) return { type: "text", text: variableText(n.attrs) }
  return n.content ? { ...n, content: n.content.map(withoutVariables) } : n
}

/** Include blocks keep a snapshot of the other note's title. For a note this token can't see, that title mustn't leak */
function withoutHiddenTitles(n: RichNode, get: (id: string) => Note | undefined): RichNode {
  if (n.type === EMBED_NODE) return get(String(n.attrs?.noteId ?? "")) ? n : { ...n, attrs: { ...n.attrs, title: "" } }
  return n.content ? { ...n, content: n.content.map((c) => withoutHiddenTitles(c, get)) } : n
}

/** A note as the agent should see it: no hidden include titles, in the text, the snippet or the search index */
function tidy(n: Note, get: (id: string) => Note | undefined): Note {
  if (!n.body || !includedIds(n.body).length) return n
  const body = withoutHiddenTitles(n.body, get)
  return { ...n, body, bodyText: richToText(body) }
}

export interface WriteArgs { expectedRev: number, clientRequestId?: string }

export class AgentService {
  constructor(private db: Firestore, private cache: NotesCache, private scope: AgentScope, private audit: Omit<AuditCtx, "tool">) {}

  private get uid() { return this.scope.uid }

  /** The notes this token can see, and a lookup that only finds those */
  private async view(): Promise<{ all: Note[], ctx: IncludeContext }> {
    const seen = (await this.cache.notesFor(this.uid)).filter((n) => this.scope.canSee(n))
    const byId = new Map(seen.map((n) => [n.id, n]))
    const all = seen.map((n) => tidy(n, (id) => byId.get(id)))
    return { all, ctx: { get: (id) => byId.get(id), reverse: reverseIndex(seen), expand: false } }
  }

  private project(n: Note, ctx: IncludeContext, full: boolean) {
    const items = liveItems(n.items)
    const meta = {
      id: n.id, type: n.type, title: n.title, labels: n.labels, colour: n.colour, pinned: n.pinned, archived: n.archived,
      trashed: !!n.trashedAt, locked: n.sensitivity === "locked", shared: this.scope.isShared(n),
      reminderAt: iso(n.reminderAt), createdAt: iso(n.createdAt), updatedAt: iso(n.updatedAt), rev: n.rev,
      url: `${WEB_URL}/?note=${encodeURIComponent(n.id)}`
    }
    if (!full) {
      const snippet = n.type === "checklist" ? items.slice(0, 5).map((i) => `${i.done ? "☑" : "☐"} ${i.text}`).join("\n") : n.bodyText.slice(0, 200)
      return { ...meta, snippet, itemsDone: items.filter((i) => i.done).length, itemsTotal: items.length }
    }
    const stamp = effectiveStamp(n, ctx.get)
    // An included note this token can't see says nothing about itself, not even the title kept in the block
    const includes = listIncludes(n, ctx.get).map((i) => (i.status === "ok" ? i : { ...i, title: null }))
    const includedBy = (ctx.reverse.get(n.id) ?? []).map((id) => ctx.get(id)).filter((m): m is Note => !!m && !m.trashedAt).map((m) => ({ noteId: m.id, title: m.title || null }))
    return {
      ...meta,
      effectiveUpdatedAt: iso(stamp.effectiveUpdatedAt), etag: stamp.etag, includes, includedBy,
      content: n.type === "text" ? richToMarkdown(n.body ? withoutVariables(n.body) : null) : "",
      items: items.map((i) => ({ id: i.id, text: i.text, done: i.done, indent: i.indent, ...(i.heading ? { heading: true } : {}), ...(i.description ? { description: true } : {}), remindAt: iso(i.remindAt) }))
    }
  }

  private async show(n: Note) {
    this.cache.put(this.uid, n)
    const { ctx } = await this.view()
    return this.project(tidy(n, ctx.get), ctx, true)
  }

  // ── Reading ──

  async search(a: { query?: string, label?: string, type?: "text" | "checklist", includeArchived?: boolean, includeTrashed?: boolean, updatedSince?: string, limit: number, cursor?: string }) {
    const { all, ctx } = await this.view()
    const found = findNotes(all, ctx, {
      q: a.query, label: a.label, type: a.type, updatedSince: a.updatedSince,
      archived: a.includeArchived ? "any" : "false", trashed: a.includeTrashed ? "any" : "false"
    })
    const start = decodeCursor(a.cursor)
    const page = found.slice(start, start + a.limit)
    return { notes: page.map((n) => this.project(n, ctx, false)), total: found.length, nextCursor: start + a.limit < found.length ? encodeCursor(start + a.limit) : null }
  }

  async get(id: string) {
    let n: Note
    try { n = await readNote(this.db, this.uid, id) } catch (e) { throw e instanceof ApiError ? hidden() : e }
    if (!this.scope.canSee(n)) throw hidden()
    const { ctx } = await this.view()
    return this.project(tidy(n, ctx.get), ctx, true)
  }

  async labels() {
    const counts = new Map<string, number>()
    for (const n of (await this.view()).all) if (!n.trashedAt) for (const l of n.labels) counts.set(l, (counts.get(l) ?? 0) + 1)
    return { labels: [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([name, notes]) => ({ name, notes })), restrictedTo: this.scope.allowedLabels }
  }

  // ── Writing ──

  private keyFor(clientRequestId: string | undefined) { return clientRequestId ? `mcp:${this.audit.tokenId}:${clientRequestId}` : undefined }

  /** Runs a refusal through the log before the agent sees it */
  private async refuse<T>(tool: string, noteId: string | null, run: () => Promise<T>): Promise<T> {
    try { return await run() } catch (e) {
      const err = e instanceof ApiError ? (e.status === 404 ? (/item/.test(e.message) ? new McpError("not_found", "That item doesn't exist on this note") : hidden()) : new McpError(e.status === 403 ? "forbidden" : e.status === 409 || e.status === 422 ? "invalid" : "server_error", e.message)) : e
      if (err instanceof McpError && err.code !== "server_error") await logDenied(this.db, this.uid, { ...this.audit, tool }, err.code, noteId)
      throw err
    }
  }

  private async write(tool: string, id: string, a: WriteArgs, change: Change) {
    return this.refuse(tool, id, async () => {
      const key = this.keyFor(a.clientRequestId)
      const auditId = auditIdFor(key)
      const n = await changeNote(this.db, this.uid, id, (cur) => {
        if (!this.scope.canSee(cur)) throw hidden()
        if (cur.rev !== a.expectedRev) throw new McpError("conflict_rev", `This note has changed (it's now at revision ${cur.rev}, you sent ${a.expectedRev}). Read it again and retry`)
        const patch = change(cur)
        this.scope.assertWritable(cur, { ...cur, ...patch })
        return patch
      }, key, { content: false }, auditHooks(this.db, this.uid, auditId, { ...this.audit, tool }))
      // A retry returns the note as it is now, so check it again
      if (!this.scope.canSee(n)) throw hidden()
      return { note: await this.show(n), auditId }
    })
  }

  async create(a: { title?: string, content?: string, items?: ItemInput[], labels?: string[], colour?: string, pinned?: boolean, clientRequestId?: string }) {
    return this.refuse("create_note", null, async () => {
      if (a.content && a.items?.length) throw new McpError("invalid", "Send either content (a text note) or items (a checklist), not both")
      const labels = this.scope.labelsForCreate(a.labels)
      const body = a.content ? safeMarkdown(a.content) : null
      const key = this.keyFor(a.clientRequestId)
      const auditId = auditIdFor(key)
      const { note } = await createNote(this.db, this.uid, {
        type: a.items?.length ? "checklist" : "text", title: a.title ?? "", body, bodyText: body ? richToText(body) : "",
        items: toItems(a.items ?? []), labels, colour: a.colour ?? "default", pinned: !!a.pinned
      }, key, auditHooks(this.db, this.uid, auditId, { ...this.audit, tool: "create_note" }))
      if (!this.scope.canSee(note)) throw hidden()
      return { note: await this.show(note), auditId }
    })
  }

  append(id: string, a: WriteArgs & { markdown: string }) {
    const nodes = safeMarkdown(a.markdown).content ?? []
    return this.write("append_to_note", id, a, (cur) => {
      if (cur.type !== "text") throw new McpError("invalid", "This is a checklist. Use add_checklist_items instead")
      const body: RichNode = { type: "doc", ...(cur.body ?? {}), content: [...(cur.body?.content ?? []), ...nodes] }
      const bodyText = richToText(body)
      if (bodyText.length > MAX_TEXT) throw new McpError("invalid", "That would make the note too long")
      return { body, bodyText }
    })
  }

  details(id: string, a: WriteArgs & { title?: string, addLabels?: string[], removeLabels?: string[], colour?: string, pinned?: boolean, archived?: boolean, reminderAt?: string | null }) {
    const { expectedRev: _r, clientRequestId: _c, ...patch } = a
    return this.write("update_note_details", id, a, notePatchChange(patch, { uid: this.uid, checkBody: () => {} }))
  }

  addItems(id: string, a: WriteArgs & { items: ItemInput[] }) {
    return this.write("add_checklist_items", id, a, addItemsChange(a.items))
  }

  updateItem(id: string, a: WriteArgs & { itemId: string, text?: string, done?: boolean, indent?: number }) {
    // Only what was sent, so a missing field doesn't blank the item
    const b: Partial<ItemInput> = {}
    if (a.text !== undefined) b.text = a.text
    if (a.done !== undefined) b.done = a.done
    if (a.indent !== undefined) b.indent = a.indent
    return this.write("update_checklist_item", id, a, patchItemChange(a.itemId, b))
  }

  removeItem(id: string, a: WriteArgs & { itemId: string }) {
    return this.write("remove_checklist_item", id, a, removeItemChange(a.itemId))
  }

  trash(id: string, a: WriteArgs) {
    return this.write("trash_note", id, a, (cur) => (cur.trashedAt ? {} : { trashedAt: Date.now(), pinned: false }))
  }

  restore(id: string, a: WriteArgs) {
    return this.write("restore_note", id, a, () => ({ trashedAt: null }))
  }
}

