import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

// The index of who includes whom, and the webhooks it drives, against the Firestore emulator: yarn test:api
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run through the Firestore emulator: yarn test:api")
process.env.GCLOUD_PROJECT = "demo-notes"
const { db } = await import("./admin")
const { mastersOf, rebuildIncludeIndex, syncIncludeIndex } = await import("./includes")
const { dispatchIncludedChange } = await import("./webhooks")

const embed = (id: string) => ({ type: "noteEmbed", attrs: { noteId: id, title: "" } })
const body = (...ids: string[]) => ({ type: "doc", content: ids.map(embed) })
const note = (id: string, p: Record<string, unknown> = {}) => db.doc(`notes/${id}`).set({ ownerUid: "mark", readers: ["mark"], title: id, body: null, sensitivity: "none", items: [], attachments: [], rev: 1, ...p })

const sent: { url: string, payload: Record<string, unknown> }[] = []
vi.stubGlobal("fetch", async (url: string, init: { body: string }) => { sent.push({ url, payload: JSON.parse(init.body) }); return { status: 200 } })

beforeEach(async () => {
  sent.length = 0
  for (const c of ["notes", "includedBy", "users"]) await db.recursiveDelete(db.collection(c))
})
afterAll(async () => { await db.terminate() })

describe("include index", () => {
  it("follows what notes include as they change, and finds masters through levels", async () => {
    await syncIncludeIndex("m", null, { body: body("a") })
    await syncIncludeIndex("a", null, { body: body("b") })
    expect((await mastersOf("b")).map((h) => [h.noteId, h.path])).toEqual([["a", ["b", "a"]], ["m", ["b", "a", "m"]]])
    await syncIncludeIndex("m", { body: body("a") }, { body: body("x") })
    expect((await mastersOf("b")).map((h) => h.noteId)).toEqual(["a"])
    await syncIncludeIndex("a", { body: body("b") }, { body: body("b"), deletedAt: 5 })
    expect(await mastersOf("b")).toEqual([])
  })

  it("rebuilds the index from the notes, and drops stale entries", async () => {
    await note("m", { body: body("a") })
    await note("gone", { body: body("a"), deletedAt: 1 })
    await db.doc("includedBy/stale").set({ masters: ["m"] })
    expect(await rebuildIncludeIndex()).toEqual({ notes: 2, targets: 1 })
    expect((await db.doc("includedBy/a").get()).get("masters")).toEqual(["m"])
    expect((await db.doc("includedBy/stale").get()).exists).toBe(false)
  })
})

describe("webhooks for notes that include a changed note", () => {
  const hook = (uid: string) => db.doc(`users/${uid}/webhooks/h`).set({ url: `https://hooks.example.com/${uid}`, secret: "s".repeat(24), active: true, events: [] })

  it("tells the readers of every master, directly and through other notes, but only those who can read the changed note", async () => {
    await note("src", { readers: ["mark", "lizzie"], title: "Boiler" })
    await note("mid", { body: body("src"), readers: ["mark", "lizzie"] })
    await note("top", { body: body("mid"), readers: ["mark", "lizzie", "sam"] })
    await note("bin", { body: body("src"), trashedAt: 5 })
    await db.doc("includedBy/src").set({ masters: ["mid", "bin"] })
    await db.doc("includedBy/mid").set({ masters: ["top"] })
    await Promise.all(["mark", "lizzie", "sam"].map(hook))
    const before = { title: "Boiler", body: null, sensitivity: "none", items: [], attachments: [], rev: 1 }
    await dispatchIncludedChange("src", before, { ...before, title: "Boiler (new)", rev: 2, readers: ["mark", "lizzie"] })
    const got = sent.map((s) => `${s.url.split("/").pop()}:${(s.payload.note as { id: string }).id}`).sort()
    expect(got).toEqual(["lizzie:mid", "lizzie:top", "mark:mid", "mark:top"])
    expect(sent[0].payload).toMatchObject({ event: "note.updated", reason: "included_note_changed", changedNoteId: "src" })
  })

  it("ignores edits that don't show elsewhere, and notes that can't be included", async () => {
    await note("src")
    await note("m", { body: body("src") })
    await db.doc("includedBy/src").set({ masters: ["m"] })
    await hook("mark")
    const before = { title: "src", body: null, sensitivity: "none", items: [], attachments: [], rev: 1 }
    await dispatchIncludedChange("src", before, { ...before, rev: 2, pinned: true, readers: ["mark"] })
    await dispatchIncludedChange("src", { ...before, sensitivity: "encrypted" }, { ...before, sensitivity: "encrypted", title: "x", rev: 3, readers: ["mark"] })
    expect(sent).toEqual([])
  })
})
