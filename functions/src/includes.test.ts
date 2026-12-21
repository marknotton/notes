import { describe, expect, it, vi } from "vitest"

vi.mock("./admin", () => ({ db: {}, FieldValue: {} }))
const { idsIncluded, shownContentChanged, includable } = await import("./includes")
const { includedChangePayload, includedAudience, summary } = await import("./webhooks")

const embed = (id: string) => ({ type: "noteEmbed", attrs: { noteId: id, title: "" } })
const body = (...ids: string[]) => ({ type: "doc", content: ids.map(embed) })

describe("include index", () => {
  it("reads the ids a note includes, and nothing for deleted notes", () => {
    expect(idsIncluded({ body: body("a", "b") })).toEqual(["a", "b"])
    expect(idsIncluded({ body: body("a"), deletedAt: 1 })).toEqual([])
    expect(idsIncluded({ body: null })).toEqual([])
    expect(idsIncluded(null)).toEqual([])
  })

  it("only counts edits that show inside other notes", () => {
    const base = { title: "T", body: body(), sensitivity: "none", items: [], attachments: [] }
    expect(shownContentChanged(base, { ...base })).toBe(false)
    expect(shownContentChanged(base, { ...base, pinned: true, labels: ["x"], rev: 2 })).toBe(false)
    expect(shownContentChanged(base, { ...base, title: "U" })).toBe(true)
    expect(shownContentChanged(base, { ...base, trashedAt: 5 })).toBe(true)
    expect(shownContentChanged(base, { ...base, sensitivity: "locked" })).toBe(true)
    expect(shownContentChanged(null, base)).toBe(true)
  })

  it("never passes on edits to notes that can't be included", () => {
    expect(includable({ sensitivity: "none" })).toBe(true)
    expect(includable({ sensitivity: "locked" })).toBe(false)
    expect(includable({ sensitivity: "none", isCard: true })).toBe(false)
    expect(includable(null)).toBe(false)
  })
})

describe("webhooks for notes that include a changed note", () => {
  it("says why, what changed and the route", () => {
    const p = includedChangePayload("src", "note.updated", ["src", "mid", "master"], { title: "Master", body: body("mid"), sensitivity: "none", rev: 3 }, "2026-01-01T00:00:00.000Z")
    expect(p).toMatchObject({ event: "note.updated", reason: "included_note_changed", changedNoteId: "src", changedEvent: "note.updated", path: ["src", "mid", "master"], depth: 2 })
    expect(p.note).toMatchObject({ id: "master", title: "Master", includes: ["mid"], rev: 3 })
  })

  it("lists includes in summaries, but not for locked notes", () => {
    expect(summary("m", { title: "M", body: body("a") }).includes).toEqual(["a"])
    expect(summary("m", { title: "M", body: body("a"), sensitivity: "locked" }).includes).toBeNull()
  })

  it("tells only people who can read both notes", () => {
    expect(includedAudience(["a", "b", "c"], ["b", "c", "d"])).toEqual(["b", "c"])
    expect(includedAudience(undefined, ["a"])).toEqual([])
  })
})
