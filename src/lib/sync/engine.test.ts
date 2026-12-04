import "fake-indexeddb/auto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { textToRich } from "../../../shared/text"
import { NoteStore } from "../store/noteStore"

// ── Sync engine against a fake Firestore ──────────────────────────────────────
// The fake keeps documents in a Map and runs transactions one at a time, which
// is enough to exercise sending, merging, de-duplication and lost access.

const server = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  denied: new Set<string>(),
  clock: 1,
  /** Throws after the next commit, like a crash before the reply arrives */
  dropReply: false
}))

vi.mock("firebase/firestore", () => {
  class Timestamp {
    constructor(public seconds: number, public nanoseconds: number) {}
    static fromMillis(ms: number) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6) }
  }
  const SERVER_TIME = { __serverTime: true }
  const clone = <T,>(v: T): T => structuredClone(v)
  const deny = () => Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" })
  const snap = (id: string) => {
    if (server.denied.has(id)) throw deny()
    const d = server.docs.get(id)
    return { id, exists: () => !!d, data: () => (d ? clone(d) : undefined) }
  }
  const write = (id: string, data: Record<string, unknown>) => {
    if (server.denied.has(id)) throw deny()
    const out = { ...clone({ ...data, serverUpdatedAt: null }), serverUpdatedAt: data.serverUpdatedAt === SERVER_TIME ? new Timestamp(server.clock++, 0) : data.serverUpdatedAt }
    server.docs.set(id, out)
  }
  return {
    Timestamp,
    serverTimestamp: () => SERVER_TIME,
    doc: (_db: unknown, _col: string, id: string) => ({ id }),
    collection: () => ({}), query: () => ({}), where: () => ({}), orderBy: () => ({}),
    onSnapshot: () => () => {},
    getDoc: async (ref: { id: string }) => snap(ref.id),
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      const writes: [string, Record<string, unknown>][] = []
      const result = await fn({ get: async (ref: { id: string }) => snap(ref.id), set: (ref: { id: string }, data: Record<string, unknown>) => { writes.push([ref.id, data]) } })
      for (const [id, data] of writes) write(id, data)
      if (server.dropReply) { server.dropReply = false; throw Object.assign(new Error("Lost connection"), { code: "unavailable" }) }
      return result
    }
  }
})

vi.mock("../firebase", () => ({
  call: async () => ({ notes: [...server.docs.entries()].filter(([id]) => !server.denied.has(id)).map(([id, d]) => ({ id, rev: d.rev as number })) })
}))

const { SyncEngine } = await import("./engine")

let n = 0
async function device(uid = "mark") {
  const store = await NoteStore.open(`sync-${++n}`, uid)
  const engine = new SyncEngine(store, {} as never, uid)
  const conflicts: string[] = []
  const lost: string[] = []
  engine.on.conflict = (c) => conflicts.push(c.id)
  engine.on.lostAccess = (c) => lost.push(c.id)
  /** Just the send loop, without the catch-up check */
  const send = () => (engine as unknown as { flush: (force: boolean) => Promise<void> }).flush(true)
  return { store, engine, conflicts, lost, send, sync: () => engine.refresh() }
}
const serverNote = (id: string) => server.docs.get(id) as Record<string, any>

beforeEach(() => { server.docs.clear(); server.denied.clear(); server.dropReply = false })

describe("SyncEngine", () => {
  it("sends a new note: rev 1, owned and readable by us, outbox emptied", async () => {
    const a = await device()
    const note = await a.store.create({ title: "Shopping" })
    await a.sync()
    expect(serverNote(note.id)).toMatchObject({ title: "Shopping", rev: 1, ownerUid: "mark", readers: ["mark"] })
    expect(await a.store.db.count("outbox")).toBe(0)
    expect((await a.store.db.get("base", note.id))!.rev).toBe(1)
    expect(a.engine.status.phase).toBe("synced")
  })

  it("coalesces edits into one write", async () => {
    const a = await device()
    const note = await a.store.create({ title: "One" })
    await a.store.update(note.id, { title: "Two" })
    await a.store.update(note.id, { title: "Three" })
    await a.sync()
    expect(serverNote(note.id)).toMatchObject({ title: "Three", rev: 1 })
  })

  it("applies a retried write only once when the first reply was lost", async () => {
    const a = await device()
    const note = await a.store.create({ title: "Hello" })
    await a.sync()
    await a.store.update(note.id, { title: "Hello again" })
    server.dropReply = true
    await a.send() // committed, but the device thinks it failed
    expect(serverNote(note.id).rev).toBe(2)
    expect(await a.store.db.count("outbox")).toBe(1)
    await a.send() // retried with the same opId
    expect(serverNote(note.id).rev).toBe(2)
    expect(await a.store.db.count("outbox")).toBe(0)
  })

  it("merges edits to different fields from two devices", async () => {
    const a = await device(), b = await device()
    const note = await a.store.create({ title: "Trip" })
    await a.sync(); await b.sync()
    expect(b.store.get(note.id)?.title).toBe("Trip")

    await a.store.update(note.id, { title: "Trip to Cornwall" })
    await b.store.update(note.id, { colour: "sage", labels: ["holiday"] })
    await a.sync(); await b.sync(); await a.sync()

    expect(serverNote(note.id)).toMatchObject({ title: "Trip to Cornwall", colour: "sage", labels: ["holiday"], rev: 3 })
    expect(a.store.get(note.id)).toMatchObject({ title: "Trip to Cornwall", colour: "sage" })
    expect(b.conflicts).toHaveLength(0)
  })

  it("keeps both bodies when two devices rewrite the same note", async () => {
    const a = await device(), b = await device()
    const note = await a.store.create({ body: textToRich("Original") })
    await a.sync(); await b.sync()
    await a.store.update(note.id, { body: textToRich("From the laptop") })
    await b.store.update(note.id, { body: textToRich("From the phone") })
    await a.sync(); await b.sync()

    expect(serverNote(note.id).bodyText).toBe("From the laptop")
    expect(b.conflicts).toHaveLength(1)
    const copy = b.store.get(b.conflicts[0])!
    expect(copy.bodyText).toBe("From the phone")
    expect(copy.conflictOf).toBe(note.id)
  })

  it("never brings back a checklist item another device deleted", async () => {
    const a = await device(), b = await device()
    const note = await a.store.create({ type: "checklist", items: [
      { id: "i1", text: "Milk", done: false, indent: 0, pos: 0, remindAt: null },
      { id: "i2", text: "Eggs", done: false, indent: 0, pos: 1, remindAt: null }
    ] })
    await a.sync(); await b.sync()
    await a.store.update(note.id, (x) => ({ items: x.items.map((i) => (i.id === "i1" ? { ...i, text: "", deleted: true } : i)) }))
    await b.store.update(note.id, (x) => ({ items: x.items.map((i) => (i.id === "i1" ? { ...i, text: "Oat milk" } : { ...i, done: true })) }))
    await a.sync(); await b.sync()

    const items = serverNote(note.id).items as { id: string, deleted?: boolean, done: boolean }[]
    expect(items.find((i) => i.id === "i1")?.deleted).toBe(true)
    expect(items.find((i) => i.id === "i2")?.done).toBe(true)
  })

  it("never resurrects a note deleted on another device", async () => {
    const a = await device(), b = await device()
    const note = await a.store.create({ title: "Old" })
    await a.sync(); await b.sync()
    await a.store.purge(note.id)
    await b.store.update(note.id, { title: "Edited meanwhile" })
    await a.sync(); await b.sync()
    expect(serverNote(note.id).deletedAt).toBeTruthy()
  })

  it("drops a note we lost access to and keeps unsent edits as a private copy", async () => {
    const a = await device()
    const note = await a.store.create({ title: "Family list" })
    await a.sync()
    await a.store.update(note.id, { title: "Family list, edited" })
    server.denied.add(note.id)
    await a.sync()
    expect(a.store.get(note.id)).toBeUndefined()
    expect(a.lost).toHaveLength(1)
    expect(a.store.get(a.lost[0])?.title).toMatch(/^Family list, edited/)
  })

  it("the daily check removes notes that are no longer readable", async () => {
    const a = await device(), b = await device()
    const note = await a.store.create({ title: "Shared" })
    await a.sync(); await b.sync()
    expect(b.store.get(note.id)).toBeDefined()
    server.denied.add(note.id)
    await b.engine.manifest()
    expect(b.store.get(note.id)).toBeUndefined()
  })
})
