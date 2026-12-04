import { beforeEach, describe, expect, it } from "vitest"
import { textToRich } from "../../../shared/text"
import { NoteStore } from "./noteStore"

let n = 0
const fresh = async (uid: string | null = "u1") => NoteStore.open(`test-${++n}`, uid)

describe("NoteStore", () => {
  let store: NoteStore
  beforeEach(async () => { store = await fresh() })

  it("saves notes and queues one coalesced outbox op per note", async () => {
    const a = await store.create({ title: "One" })
    await store.update(a.id, { title: "Two" })
    await store.update(a.id, { title: "Three" })
    const ops = await store.db.getAll("outbox")
    expect(ops).toHaveLength(1)
    expect(ops[0].lv).toBe(3)
    expect(store.isPending(a.id)).toBe(true)
    expect((await store.db.get("notes", a.id))!.title).toBe("Three")
  })

  it("survives a restart: notes and pending ops come back from IndexedDB", async () => {
    const a = await store.create({ title: "Persist me" })
    const again = await NoteStore.open(store.scope, "u1")
    expect(again.get(a.id)!.title).toBe("Persist me")
    expect(again.isPending(a.id)).toBe(true)
  })

  it("doesn't queue sync work for signed-out notes", async () => {
    const local = await fresh(null)
    await local.create({ title: "Local only" })
    expect(await local.db.count("outbox")).toBe(0)
  })

  it("keeps accounts apart", async () => {
    const a = await NoteStore.open("acct-a", "a")
    const b = await NoteStore.open("acct-b", "b")
    await a.create({ title: "A's note" })
    expect(b.getSnapshot()).toHaveLength(0)
  })

  it("purges never-synced notes outright", async () => {
    const a = await store.create({ title: "x" })
    await store.purge(a.id)
    expect(store.get(a.id)).toBeUndefined()
    expect(await store.db.count("outbox")).toBe(0)
  })

  it("turns synced notes into tombstones when purged", async () => {
    const a = await store.create({ title: "x" })
    await store.db.put("notes", { ...store.get(a.id)!, rev: 4 })
    await store.reloadAll()
    await store.purge(a.id)
    expect(store.get(a.id)!.deletedAt).toBeTruthy()
    expect(store.get(a.id)!.title).toBe("")
    expect(store.getSnapshot().find((x) => x.id === a.id)).toBeUndefined()
  })

  it("merges an editor draft onto changes that arrived meanwhile", async () => {
    const a = await store.create({ title: "Plan", body: textToRich("one") })
    const original = store.get(a.id)!
    // Sync brings in a colour change while the editor is open
    await store.update(a.id, { colour: "mint" })
    const { note, conflictCopy } = await store.saveEdit(original, { ...original, title: "Better plan" })
    expect(note.title).toBe("Better plan")
    expect(note.colour).toBe("mint")
    expect(conflictCopy).toBeNull()
  })

  it("keeps a clashing body edit as a conflict copy", async () => {
    const a = await store.create({ title: "Plan", body: textToRich("one") })
    const original = store.get(a.id)!
    await store.update(a.id, { body: textToRich("theirs") })
    const { note, conflictCopy } = await store.saveEdit(original, { ...original, body: textToRich("mine") })
    expect(note.bodyText).toBe("theirs")
    expect(conflictCopy?.bodyText).toBe("mine")
    expect(conflictCopy?.conflictOf).toBe(a.id)
  })
})
