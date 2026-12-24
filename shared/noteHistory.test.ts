import { describe, expect, it } from "vitest"
import { newNote } from "./model"
import { canRestore, changedHistoryFields, historyId, restorePatch, restorePointId, snapshotOf, snapshotTooBig, HISTORY_BURST_MS } from "./noteHistory"
import { textToRich } from "./text"

const item = (id: string, text: string, extra = {}) => ({ id, text, done: false, indent: 0, pos: 0, remindAt: null, ...extra })

describe("which edits make a version", () => {
  const a = newNote("n", { title: "Shopping", body: textToRich("milk"), bodyText: "milk" })
  it("a new note is 'created'", () => expect(changedHistoryFields(null, a)).toEqual(["created"]))
  it("names the fields that changed", () => {
    expect(changedHistoryFields(a, { ...a, title: "Groceries" })).toEqual(["title"])
    expect(changedHistoryFields(a, { ...a, body: textToRich("milk and eggs") })).toEqual(["body"])
  })
  it("ignores colour, pinning, labels and sharing", () => {
    expect(changedHistoryFields(a, { ...a, colour: "red", pinned: true, labels: ["x"], archived: true, sharedWith: ["u"] })).toEqual([])
  })
  it("sees list changes, not item tombstones", () => {
    const l = { ...a, type: "checklist" as const, items: [item("1", "eggs")] }
    expect(changedHistoryFields(l, { ...l, items: [item("1", "eggs"), item("2", "gone", { deleted: true })] })).toEqual([])
    expect(changedHistoryFields(l, { ...l, items: [item("1", "eggs", { done: true })] })).toEqual(["items"])
  })
})

describe("encrypted notes", () => {
  const enc = newNote("e", { sensitivity: "encrypted", title: "leak", bodyText: "leak", cipher: { v: 1, iv: "i", ct: "one", keyId: "k" } })
  it("a version holds the cipher and nothing readable", () => {
    const s = snapshotOf(enc)
    expect(JSON.stringify(s)).not.toContain("leak")
    expect(s.cipher?.ct).toBe("one")
  })
  it("a change shows as the locked contents changing", () => {
    expect(changedHistoryFields(enc, { ...enc, cipher: { ...enc.cipher!, ct: "two" } })).toEqual(["cipher"])
  })
  it("only goes back to a version that is still encrypted with the same key", () => {
    const e = { sensitivity: "encrypted" as const, snap: snapshotOf(enc) }
    expect(canRestore(enc, e)).toBe(true)
    expect(canRestore({ ...enc, cipher: { ...enc.cipher!, keyId: "other" } }, e)).toBe(false)
    expect(canRestore(newNote("p"), e)).toBe(false)
    expect(canRestore(enc, { sensitivity: "none", snap: snapshotOf(newNote("p")) })).toBe(false)
    expect(canRestore(newNote("p"), { sensitivity: "none", snap: snapshotOf(newNote("p")) })).toBe(true)
  })
})

describe("entries", () => {
  it("edits in the same ten minutes by the same author share an id", () => {
    const t = 1_700_000_000_000
    const start = Math.floor(t / HISTORY_BURST_MS) * HISTORY_BURST_MS
    expect(historyId(start + 1000, "app", "u")).toBe(historyId(start + HISTORY_BURST_MS - 1, "app", "u"))
    expect(historyId(start, "app", "u")).not.toBe(historyId(start + HISTORY_BURST_MS, "app", "u"))
    expect(historyId(start, "app", "u")).not.toBe(historyId(start, "mcpabc123", "u"))
    expect(historyId(start, "app", "u")).not.toBe(historyId(start, "app", "v"))
  })
  it("ids fit the pattern the security rules allow", () => {
    expect(historyId(1_700_000_000_000, "app", "abc123")).toMatch(/^[0-9a-z]+-app-abc123$/)
    expect(restorePointId(1_700_000_000_000, "abc123")).toMatch(/^[0-9a-z]+-app-abc123$/)
  })
  it("a huge version isn't kept", () => {
    expect(snapshotTooBig({ ...snapshotOf(newNote("b")), bodyText: "x".repeat(800_000) })).toBe(true)
  })
})

describe("restoring", () => {
  let n = 0
  const id = () => `new${++n}`
  const now = newNote("n", { type: "checklist", items: [item("a", "kept now"), item("b", "added later", { pos: 1 }), item("c", "deleted since", { deleted: true })] })
  const old = { ...snapshotOf(now), title: "Old", items: [item("a", "kept then"), item("c", "was here", { pos: 1 }), item("z", "also", { pos: 2 })] }
  const p = restorePatch(now, old, id)
  it("puts the old content back", () => expect(p.title).toBe("Old"))
  it("keeps ids of items still on the note and gives deleted ones new ids", () => {
    const live = p.items!.filter((i) => !i.deleted)
    expect(live.map((i) => i.text)).toEqual(["kept then", "was here", "also"])
    expect(live[0].id).toBe("a")
    expect(live[1].id).toMatch(/^new/)
    expect(live[2].id).toMatch(/^new/)
  })
  it("tombstones items the old version didn't have, and keeps old tombstones", () => {
    expect(p.items!.find((i) => i.id === "b")?.deleted).toBe(true)
    expect(p.items!.find((i) => i.id === "c")?.deleted).toBe(true)
  })
})
