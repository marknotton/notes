import express, { type NextFunction, type Request, type Response } from "express"
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore"
import { z } from "zod"
import type { ChecklistItem, Note, RichNode } from "../../../shared/model"
import { richToText, noteToMarkdown } from "../../../shared/text"
import { NotesCache } from "./cache"
import { ApiError, forbidden, notFound } from "./errors"
import { expandNote, includeProblems, reverseIndex, textToRichWithIncludes } from "../../../shared/embeds"
import { decodeCursor, encodeCursor, findNotes } from "./search"
import { addItemsChange, notePatchChange, patchItemChange, removeItemChange, toItems } from "./changes"
import { present, type Fields, type Format, type IncludeContext } from "./present"
import { RateLimiter } from "./ratelimit"
import { bearer, parseToken, secretMatches, type Scope, type TokenDoc } from "./tokens"
import type { WriteHooks } from "./writes"
import { changeNote, checkGroups, createNote, readNote, type Change } from "./writes"

// ── Notes REST API (v1) ───────────────────────────────────────────────────────
// Every request: the token is looked up and checked (revoked tokens stop at
// once), then rate limited per token. See docs/API.md.

interface Auth { uid: string, tokenId: string, scopes: Scope[], name: string }
type AuthedRequest = Request & { auth: Auth }

/** Tells the note's history which token made the change */
const actorHooks = (req: AuthedRequest): WriteHooks => ({ actor: { via: "api", name: req.auth.name || "API" } })

export function createApp(db: Firestore, opts: { perMinute?: number, lookupUser?: (uid: string) => Promise<{ name: string | null, email: string | null }> } = {}) {
  const app = express()
  const cache = new NotesCache(db)
  const limiter = new RateLimiter(opts.perMinute ?? 60)
  const badTokens = new RateLimiter(20)
  app.disable("x-powered-by")
  app.set("trust proxy", true)
  app.use(express.json({ limit: "256kb" }))

  const v1 = express.Router()
  app.use("/v1", v1)
  app.use("/api/v1", v1) // when called through a rewrite that keeps the prefix

  // ── Authentication ──
  v1.use(async (req: Request, res: Response, next: NextFunction) => {
    try {
      const raw = bearer(req.header("authorization"))
      const parsed = parseToken(raw)
      const ip = req.ip ?? "unknown"
      if (!parsed) {
        const wait = badTokens.take(ip)
        if (wait) { res.setHeader("Retry-After", String(wait)); throw new ApiError(429, "rate_limited", "Too many requests with a missing or invalid token") }
        throw new ApiError(401, "unauthorised", "Send your API token as: Authorization: Bearer nts_…")
      }
      const snap = await db.doc(`apiTokens/${parsed.id}`).get()
      const t = snap.data() as TokenDoc | undefined
      // Tokens made by connecting an app (OAuth) are for the MCP server only
      if (!t || t.revokedAt || t.oauthGrantId || !secretMatches(parsed.secret, t.hash)) {
        const wait = badTokens.take(ip)
        if (wait) res.setHeader("Retry-After", String(wait))
        throw new ApiError(401, "unauthorised", "That token isn't valid, or it was revoked")
      }
      const wait = limiter.take(parsed.id)
      if (wait) { res.setHeader("Retry-After", String(wait)); throw new ApiError(429, "rate_limited", `Slow down: up to ${opts.perMinute ?? 60} requests a minute. Try again in ${wait}s`) }
      ;(req as AuthedRequest).auth = { uid: t.uid, tokenId: parsed.id, scopes: t.scopes, name: t.name }
      // Remember roughly when it was last used (at most once an hour, to save writes)
      if (!t.lastUsedAt || Date.now() - t.lastUsedAt.toMillis() > 3_600_000) void snap.ref.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => {})
      next()
    } catch (e) { next(e) }
  })

  const need = (scope: Scope) => (req: Request, _res: Response, next: NextFunction) => {
    if (!(req as AuthedRequest).auth.scopes.includes(scope)) return next(forbidden(`This token needs the ${scope} scope`))
    next()
  }
  const h = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
    fn(req as AuthedRequest, res).catch(next)
  }
  const key = (req: Request) => {
    const k = req.header("idempotency-key")
    if (k && k.length > 200) throw new ApiError(422, "invalid", "Idempotency-Key is too long (200 characters at most)")
    return k || undefined
  }

  // ── Reading ──

  v1.get("/me", h(async (req, res) => {
    const who = await opts.lookupUser?.(req.auth.uid).catch(() => null)
    res.json({ uid: req.auth.uid, name: who?.name ?? null, email: who?.email ?? null, token: { id: req.auth.tokenId, name: req.auth.name, scopes: req.auth.scopes } })
  }))

  const ListQuery = z.object({
    q: z.string().max(200).optional(),
    group: z.string().max(128).optional(),
    label: z.string().max(100).optional(),
    colour: z.string().max(30).optional(),
    type: z.enum(["text", "checklist"]).optional(),
    pinned: z.enum(["true", "false"]).optional(),
    archived: z.enum(["true", "false", "any"]).default("false"),
    trashed: z.enum(["true", "false"]).default("false"),
    updatedSince: z.iso.datetime({ offset: true }).optional(),
    sort: z.enum(["updated", "created", "title", "relevance"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
    fields: z.enum(["summary", "full"]).default("summary"),
    expand: z.enum(["includes"]).optional(),
    format: z.enum(["markdown", "text", "tiptap"]).default("markdown")
  })

  /** The notes this person can read, and how to look up the other notes one of them includes */
  async function includeView(uid: string, expand = false) {
    const all = await cache.notesFor(uid)
    const byId = new Map(all.map((n) => [n.id, n]))
    const ctx: IncludeContext = { get: (id) => byId.get(id), reverse: reverseIndex(all), expand }
    return { all, ctx }
  }

  /** A note as a response shows it, after a write */
  async function show(uid: string, n: Note, fields: Fields = "full") {
    return present(n, uid, fields, "markdown", (await includeView(uid)).ctx)
  }

  v1.get("/notes", need("notes:read"), h(async (req, res) => {
    const q = parse(ListQuery, req.query)
    const view = await includeView(req.auth.uid, q.expand === "includes")
    const all = findNotes(view.all, view.ctx, q)
    const start = decodeCursor(q.cursor)
    const page = all.slice(start, start + q.limit)
    res.json({
      data: page.map((n) => present(n, req.auth.uid, q.fields as Fields, q.format as Format, view.ctx)),
      total: all.length,
      nextCursor: start + q.limit < all.length ? encodeCursor(start + q.limit) : null
    })
  }))

  v1.get("/notes/:id", need("notes:read"), h(async (req, res) => {
    const format = parse(z.enum(["markdown", "text", "tiptap"]).default("markdown"), req.query.format)
    const expand = parse(z.enum(["includes"]).optional(), req.query.expand) === "includes"
    const n = await readNote(db, req.auth.uid, String(req.params.id))
    const { ctx } = await includeView(req.auth.uid, expand)
    res.json({ data: present(n, req.auth.uid, "full", format, ctx) })
  }))

  v1.get("/labels", need("notes:read"), h(async (req, res) => {
    const counts = new Map<string, number>()
    for (const n of await cache.notesFor(req.auth.uid)) if (!n.trashedAt) for (const l of n.labels) counts.set(l, (counts.get(l) ?? 0) + 1)
    res.json({ data: [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([name, notes]) => ({ name, notes })) })
  }))

  const presentGroup = (id: string, g: FirebaseFirestore.DocumentData, uid: string) => ({
    id, name: g.name, mine: g.ownerUid === uid,
    members: (g.memberUids as string[]).map((m) => ({ uid: m, name: g.members?.[m]?.name ?? null, owner: m === g.ownerUid }))
  })

  v1.get("/groups", need("groups:read"), h(async (req, res) => {
    const snap = await db.collection("groups").where("memberUids", "array-contains", req.auth.uid).get()
    res.json({ data: snap.docs.map((d) => presentGroup(d.id, d.data(), req.auth.uid)).sort((a, b) => a.name.localeCompare(b.name)) })
  }))

  v1.get("/groups/:id", need("groups:read"), h(async (req, res) => {
    const snap = await db.doc(`groups/${String(req.params.id)}`).get()
    if (!snap.exists || !(snap.get("memberUids") as string[]).includes(req.auth.uid)) throw notFound("group")
    res.json({ data: presentGroup(snap.id, snap.data()!, req.auth.uid) })
  }))

  // Matching notes as one block of Markdown, sized for an AI assistant's prompt
  const ContextQuery = ListQuery.extend({
    maxChars: z.coerce.number().int().min(500).max(32_000).default(8000),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    includeLocked: z.enum(["true", "false"]).default("false")
  })
  v1.get("/context", need("notes:read"), h(async (req, res) => {
    const q = parse(ContextQuery, req.query)
    const view = await includeView(req.auth.uid, q.expand === "includes")
    const notes = findNotes(view.all, view.ctx, q).filter((n) => n.sensitivity === "none" || (n.sensitivity === "locked" && q.includeLocked === "true")).slice(0, q.limit)
    const blocks: string[] = []
    const used: string[] = []
    let size = 0
    let truncated = false
    for (const n of notes) {
      const tags = [n.pinned && "pinned", ...n.labels.map((l) => `#${l}`), `updated ${new Date(n.updatedAt).toISOString().slice(0, 10)}`].filter(Boolean).join(", ")
      const block = `${noteToMarkdown(view.ctx.expand ? expandNote(n, view.ctx.get) : n).trim() || "_(empty note)_"}\n_(${tags})_`
      if (size + block.length + 2 > q.maxChars) { truncated = true; break }
      blocks.push(block); used.push(n.id); size += block.length + 2
    }
    const context = blocks.length ? blocks.join("\n\n---\n\n") : "No matching notes."
    if (req.query.raw === "true") { res.type("text/markdown").send(context); return }
    res.json({ context, notes: used, truncated, chars: context.length })
  }))

  // ── Writing ──

  /** Includes must point at notes this person can read, and must not loop */
  function checkIncludes(body: RichNode, hostId: string | null, ctx: IncludeContext) {
    const problems = includeProblems(body, hostId, ctx.get)
    if (problems.length) throw new ApiError(422, "invalid", "A note can only include other notes you can read, and not in a loop", problems.map((m) => ({ path: "content", message: m })))
  }

  const ItemIn = z.object({ text: z.string().max(2000), done: z.boolean().optional(), indent: z.number().int().min(0).max(2).optional() })
  const NoteIn = z.object({
    title: z.string().max(300).optional(),
    content: z.string().max(100_000).optional(),
    type: z.enum(["text", "checklist"]).optional(),
    items: z.array(ItemIn).max(500).optional(),
    labels: z.array(z.string().min(1).max(100)).max(50).optional(),
    colour: z.string().max(30).optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    reminderAt: z.iso.datetime({ offset: true }).nullable().optional(),
    groupIds: z.array(z.string().max(128)).max(5).optional()
  }).strict()

  v1.post("/notes", need("notes:write"), h(async (req, res) => {
    const b = parse(NoteIn, req.body ?? {})
    if (b.groupIds) await checkGroups(db, req.auth.uid, b.groupIds)
    const type = b.type ?? (b.items ? "checklist" : "text")
    const body = b.content ? textToRichWithIncludes(b.content) : null
    if (body) checkIncludes(body, null, (await includeView(req.auth.uid)).ctx)
    const { note, created } = await createNote(db, req.auth.uid, {
      type, title: b.title ?? "", body, bodyText: body ? richToText(body) : "", items: toItems(b.items ?? []),
      labels: b.labels ?? [], colour: b.colour ?? "default", pinned: !!b.pinned, archived: !!b.archived,
      reminderAt: b.reminderAt ? Date.parse(b.reminderAt) : null, groupIds: b.groupIds ?? []
    }, key(req), actorHooks(req))
    cache.put(req.auth.uid, note)
    res.status(created ? 201 : 200).json({ data: await show(req.auth.uid, note) })
  }))

  const NotePatch = NoteIn.omit({ items: true, type: true }).extend({
    addLabels: z.array(z.string().min(1).max(100)).max(50).optional(),
    removeLabels: z.array(z.string().max(100)).max(50).optional()
  }).strict()

  v1.patch("/notes/:id", need("notes:write"), h(async (req, res) => {
    const b = parse(NotePatch, req.body ?? {})
    if (b.groupIds) await checkGroups(db, req.auth.uid, b.groupIds)
    const contentChange = b.title !== undefined || b.content !== undefined
    const view = await includeView(req.auth.uid)
    const n = await changeNote(db, req.auth.uid, String(req.params.id),
      notePatchChange(b, { uid: req.auth.uid, checkBody: (body, hostId) => checkIncludes(body, hostId, view.ctx) }), key(req), { content: contentChange }, actorHooks(req))
    cache.put(req.auth.uid, n)
    res.json({ data: await show(req.auth.uid, n) })
  }))

  const simple = (path: string, change: Change) => v1.post(`/notes/:id/${path}`, need("notes:write"), h(async (req, res) => {
    const n = await changeNote(db, req.auth.uid, String(req.params.id), change, key(req), { content: false }, actorHooks(req))
    cache.put(req.auth.uid, n)
    res.json({ data: await show(req.auth.uid, n) })
  }))
  simple("pin", () => ({ pinned: true }))
  simple("unpin", () => ({ pinned: false }))
  simple("archive", () => ({ archived: true, pinned: false }))
  simple("unarchive", () => ({ archived: false }))
  simple("restore", () => ({ trashedAt: null }))

  // Moves a note to the bin (deleted for good after 30 days, like in the app)
  v1.delete("/notes/:id", need("notes:write"), h(async (req, res) => {
    const n = await changeNote(db, req.auth.uid, String(req.params.id), (cur) => (cur.trashedAt ? {} : { trashedAt: Date.now(), pinned: false }), key(req), { content: false }, actorHooks(req))
    cache.put(req.auth.uid, n)
    res.json({ data: await show(req.auth.uid, n, "summary") })
  }))

  // ── Checklist items ──

  v1.post("/notes/:id/items", need("notes:write"), h(async (req, res) => {
    const b = parse(z.union([ItemIn.strict(), z.object({ items: z.array(ItemIn).min(1).max(100) }).strict()]), req.body ?? {})
    const add = "items" in b ? b.items : [b]
    let added: ChecklistItem[] = []
    const n = await changeNote(db, req.auth.uid, String(req.params.id), addItemsChange(add, (items) => { added = items }), key(req), { content: true }, actorHooks(req))
    cache.put(req.auth.uid, n)
    // On a retried request nothing new was added: return what's there
    res.status(201).json({ data: await show(req.auth.uid, n), added: added.map((i) => i.id) })
  }))

  v1.patch("/notes/:id/items/:itemId", need("notes:write"), h(async (req, res) => {
    const b = parse(ItemIn.partial().strict(), req.body ?? {})
    const itemId = String(req.params.itemId)
    const n = await changeNote(db, req.auth.uid, String(req.params.id), patchItemChange(itemId, b), key(req), { content: true }, actorHooks(req))
    cache.put(req.auth.uid, n)
    res.json({ data: await show(req.auth.uid, n) })
  }))

  v1.delete("/notes/:id/items/:itemId", need("notes:write"), h(async (req, res) => {
    const itemId = String(req.params.itemId)
    const n = await changeNote(db, req.auth.uid, String(req.params.id), removeItemChange(itemId), key(req), { content: true }, actorHooks(req))
    cache.put(req.auth.uid, n)
    res.json({ data: await show(req.auth.uid, n) })
  }))

  // ── Errors ──
  v1.use((_req: Request, _res: Response, next: NextFunction) => next(new ApiError(404, "not_found", "No such endpoint. See docs/API.md")))
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiError) { res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }); return }
    const e = err as { type?: string, status?: number }
    if (e?.type === "entity.too.large") { res.status(413).json({ error: { code: "too_large", message: "Request bodies can be up to 256 KB" } }); return }
    if (e?.type === "entity.parse.failed") { res.status(400).json({ error: { code: "bad_json", message: "The request body isn't valid JSON" } }); return }
    console.error(err)
    res.status(500).json({ error: { code: "server_error", message: "Something went wrong on our side" } })
  })

  return { app, cache }
}

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data)
  if (!r.success) throw new ApiError(422, "invalid", "Some of the request isn't valid", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })))
  return r.data
}

export { Timestamp }
