import { describe, expect, it } from "vitest"
import { newNote } from "../../shared/model"
import { NO_FILTERS, dateBucket, filterNotes, sections } from "./view"

const n = (id: string, p = {}) => newNote(id, p, 1000)

describe("filterNotes", () => {
  const notes = [
    n("a", { title: "Shopping", labels: ["home"], updatedAt: 3 }),
    n("b", { title: "Work plan", archived: true, updatedAt: 2 }),
    n("c", { title: "Old", trashedAt: 5, updatedAt: 1 }),
    n("d", { title: "Secret shopping", sensitivity: "locked", bodyText: "gift ideas" })
  ]
  it("hides archived and binned notes from the main view", () => {
    expect(filterNotes(notes, { kind: "notes" }, "", NO_FILTERS, null).map((x) => x.id)).toEqual(["d", "a"])
  })
  it("shows the bin and archive", () => {
    expect(filterNotes(notes, { kind: "trash" }, "", NO_FILTERS, null).map((x) => x.id)).toEqual(["c"])
    expect(filterNotes(notes, { kind: "archive" }, "", NO_FILTERS, null).map((x) => x.id)).toEqual(["b"])
  })
  it("searches archived notes too, but never a locked note's contents", () => {
    expect(filterNotes(notes, { kind: "notes" }, "plan", NO_FILTERS, null).map((x) => x.id)).toEqual(["b"])
    expect(filterNotes(notes, { kind: "notes" }, "gift", NO_FILTERS, null)).toHaveLength(0)
    expect(filterNotes(notes, { kind: "notes" }, "secret", NO_FILTERS, null).map((x) => x.id)).toEqual(["d"])
  })
  it("filters by label", () => {
    expect(filterNotes(notes, { kind: "label", label: "home" }, "", NO_FILTERS, null).map((x) => x.id)).toEqual(["a"])
  })
})

describe("sections", () => {
  it("puts pinned notes first", () => {
    const s = sections([n("a", { pinned: true }), n("b")], { kind: "notes" }, "none", () => "")
    expect(s.map((x) => x.title)).toEqual(["Pinned", "Others"])
  })
  it("buckets dates", () => {
    const now = new Date(2026, 5, 15, 12).getTime()
    expect(dateBucket(now - 1000, now)).toBe("Today")
    expect(dateBucket(now - 86_400_000, now)).toBe("Yesterday")
  })
})
