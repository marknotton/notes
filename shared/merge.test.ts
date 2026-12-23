import { describe, expect, it } from "vitest"
import { mergeNotes, mergeItems, mergeSet } from "./merge"
import { CONTENT_FIELDS, columnSpan, isLabelOnly, newNote, type ChecklistItem, type Note } from "./model"
import { embedNode } from "./embeds"
import { noteToMarkdown, richToText, searchScore, searchTerms, textToRich } from "./text"

const base = (p: Partial<Note> = {}) => newNote("n1", { rev: 3, ...p }, 0)
const item = (id: string, p: Partial<ChecklistItem> = {}): ChecklistItem => ({ id, text: id, done: false, indent: 0, pos: 0, remindAt: null, ...p })

describe("mergeNotes", () => {
  it("takes each side's independent changes", () => {
    const b = base({ title: "Shopping", colour: "default", pinned: false })
    const l = { ...b, title: "Weekly shop" }
    const r = { ...b, colour: "mint", pinned: true }
    const { merged, bodyConflict } = mergeNotes(b, l, r)
    expect(merged.title).toBe("Weekly shop")
    expect(merged.colour).toBe("mint")
    expect(merged.pinned).toBe(true)
    expect(bodyConflict).toBe(false)
  })

  it("merges the sidebar heading like any other field", () => {
    const b = base({ title: "Engine" })
    const { merged } = mergeNotes(b, { ...b, outlineTitle: "Under the bonnet" }, { ...b, title: "Engine bay" })
    expect(merged.outlineTitle).toBe("Under the bonnet")
    expect(merged.title).toBe("Engine bay")
  })

  it("merges the nested outline switch like any other field", () => {
    const b = base()
    expect(mergeNotes(b, { ...b, outlineNested: true }, { ...b, title: "x" }).merged.outlineNested).toBe(true)
  })

  it("lets the write being applied win when both change the same field", () => {
    const b = base({ title: "A" })
    const { merged } = mergeNotes(b, { ...b, title: "Local" }, { ...b, title: "Remote" })
    expect(merged.title).toBe("Local")
  })

  it("flags a body conflict and keeps the remote body", () => {
    const b = base({ body: textToRich("one"), bodyText: "one" })
    const l = { ...b, body: textToRich("local"), bodyText: "local" }
    const r = { ...b, body: textToRich("remote"), bodyText: "remote" }
    const { merged, bodyConflict } = mergeNotes(b, l, r)
    expect(bodyConflict).toBe(true)
    expect(merged.bodyText).toBe("remote")
  })

  it("treats an included note as part of the body: one side adding it merges, both editing the body conflicts", () => {
    const b = base({ body: textToRich("Car"), bodyText: "Car" })
    const withEmbed = { type: "doc", content: [...(b.body!.content ?? []), embedNode("engine", "Engine")] }
    const added = { ...b, body: withEmbed, bodyText: richToText(withEmbed) }
    const onlyLocal = mergeNotes(b, added, { ...b, title: "Car notes" })
    expect(onlyLocal.bodyConflict).toBe(false)
    expect(onlyLocal.merged.body).toEqual(withEmbed)
    expect(onlyLocal.merged.title).toBe("Car notes")
    const both = mergeNotes(b, added, { ...b, body: textToRich("Car, edited elsewhere"), bodyText: "Car, edited elsewhere" })
    expect(both.bodyConflict).toBe(true)
    expect(both.merged.body).toEqual(textToRich("Car, edited elsewhere"))
  })

  it("isn't a conflict when both made the same body edit", () => {
    const b = base({ body: textToRich("one") })
    const same = textToRich("two")
    expect(mergeNotes(b, { ...b, body: same }, { ...b, body: same }).bodyConflict).toBe(false)
  })

  it("takes a one-sided body edit", () => {
    const b = base({ body: textToRich("one"), bodyText: "one" })
    const { merged } = mergeNotes(b, { ...b, body: textToRich("two"), bodyText: "two" }, { ...b, title: "x" })
    expect(merged.bodyText).toBe("two")
    expect(merged.title).toBe("x")
  })

  it("never resurrects a deleted note", () => {
    const b = base()
    const { merged } = mergeNotes(b, { ...b, title: "edited" }, { ...b, deletedAt: 5 })
    expect(merged.deletedAt).toBe(5)
  })
})

describe("checklist headings", () => {
  it("merges a heading toggle from one side", () => {
    const b = [item("a", { pos: 0 })]
    const out = mergeItems(b, [item("a", { pos: 0, heading: true })], b)
    expect(out[0].heading).toBe(true)
  })
  it("exports headings as Markdown headings", () => {
    const n = newNote("n", { type: "checklist", items: [item("h", { text: "Fruit", heading: true, pos: 0 }), item("a", { text: "Apples", pos: 1 })] }, 0)
    expect(noteToMarkdown(n)).toBe("### Fruit\n- [ ] Apples")
  })
})

describe("checklist descriptions", () => {
  const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] }
  it("merges a description edit from one side", () => {
    const b = [item("a", { pos: 0 })]
    const out = mergeItems(b, b, [item("a", { pos: 0, description: doc, text: "Hello" })])
    expect(out[0].description).toEqual(doc)
  })
  it("exports descriptions inline", () => {
    const n = newNote("n", { type: "checklist", items: [item("a", { text: "Apples", pos: 0 }), item("d", { text: "Hello", description: doc, indent: 1, pos: 1 })] }, 0)
    expect(noteToMarkdown(n)).toBe("- [ ] Apples\n  Hello")
  })
})

describe("mergeItems", () => {
  it("merges different items edited on each side", () => {
    const b = [item("a"), item("b", { pos: 1 })]
    const l = [item("a", { done: true }), item("b", { pos: 1 })]
    const r = [item("a"), item("b", { pos: 1, text: "bread" })]
    const out = mergeItems(b, l, r)
    expect(out.find((i) => i.id === "a")!.done).toBe(true)
    expect(out.find((i) => i.id === "b")!.text).toBe("bread")
  })

  it("keeps a tombstone even when the other side edited the item", () => {
    const b = [item("a")]
    const l = [{ ...item("a"), deleted: true, text: "" }]
    const r = [item("a", { text: "milk (2)" })]
    const out = mergeItems(b, l, r)
    expect(out).toHaveLength(1)
    expect(out[0].deleted).toBe(true)
  })

  it("doesn't resurrect from an older copy that still has the item", () => {
    const b = [item("a"), item("b")]
    const remote = [item("a"), { ...item("b"), deleted: true }]
    const local = [item("a", { done: true }), item("b")]
    const out = mergeItems(b, local, remote)
    expect(out.find((i) => i.id === "b")!.deleted).toBe(true)
  })

  it("keeps items added on both sides", () => {
    const out = mergeItems([], [item("x")], [item("y", { pos: 1 })])
    expect(out.map((i) => i.id).sort()).toEqual(["x", "y"])
  })
})

describe("mergeSet", () => {
  it("unions additions and honours removals", () => {
    expect(mergeSet(["a", "b"], ["a", "c"], ["a", "b", "d"]).sort()).toEqual(["a", "c", "d"])
  })
})

describe("text helpers", () => {
  it("turns rich text into plain text and markdown", () => {
    const doc = { type: "doc", content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Hello" }] },
      { type: "paragraph", content: [{ type: "text", text: "bold", marks: [{ type: "bold" }] }, { type: "text", text: " world" }] },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] }
    ] }
    expect(richToText(doc)).toBe("Hello\nbold world\none")
    const n = newNote("x", { title: "T", body: doc, items: [item("a", { text: "milk", done: true })] })
    expect(noteToMarkdown(n)).toBe("# T\n\n## Hello\n\n**bold** world\n\n- one\n\n- [x] milk")
  })

  it("searches every word, accent-insensitive, ranking title hits", () => {
    const n = newNote("x", { title: "Café plans", bodyText: "Book a table for Friday" })
    expect(searchScore(n, searchTerms("cafe friday"))).toBe(4)
    expect(searchScore(n, searchTerms("cafe sunday"))).toBe(0)
    expect(searchScore(n, searchTerms('"a table"'))).toBe(1)
    expect(searchScore({ ...n, sensitivity: "encrypted" }, searchTerms("cafe"))).toBe(0)
  })
})

describe("attachments", () => {
  it("keeps an upload path set on either side", async () => {
    const { newNote } = await import("./model")
    const pic = { id: "p1", name: "a.webp", mime: "image/webp", size: 10, path: null }
    const base = newNote("n", { attachments: [pic] })
    const local = { ...base, title: "Edited" }
    const remote = { ...base, attachments: [{ ...pic, path: "notes/n/p1" }] }
    const { merged } = mergeNotes(base, local, remote)
    expect(merged.title).toBe("Edited")
    expect(merged.attachments[0].path).toBe("notes/n/p1")
  })
})

describe("labelOnly", () => {
  it("merges like any other setting and ignores a note with no labels", () => {
    const b = newNote("a", { labels: ["car"] }, 1000)
    expect(mergeNotes(b, { ...b, labelOnly: true }, { ...b, title: "Engine" }).merged.labelOnly).toBe(true)
    expect(isLabelOnly({ labelOnly: true, labels: [] })).toBe(false)
    expect(isLabelOnly({ labelOnly: true, labels: ["car"] })).toBe(true)
  })
})

describe("pinnedWidth", () => {
  it("merges independently of other changes, and a missing value equals null", () => {
    const b = base({ pinned: true })
    const { merged } = mergeNotes(b, { ...b, pinnedWidth: "wide" }, { ...b, title: "Dash" })
    expect(merged.pinnedWidth).toBe("wide")
    expect(merged.title).toBe("Dash")
    const same2 = mergeNotes(b, { ...b, pinnedWidth: null }, { ...b, pinnedWidth: "full" })
    expect(same2.merged.pinnedWidth).toBe("full")
  })
})

describe("injected picture styling", () => {
  it("merges the included-note picture choices like any other field", () => {
    const b = base()
    const { merged } = mergeNotes(b, { ...b, pictureShapeInjected: "1:1", pictureHiddenInjected: true }, { ...b, pictureFitInjected: "contain", title: "Dash" })
    expect(merged.pictureShapeInjected).toBe("1:1")
    expect(merged.pictureHiddenInjected).toBe(true)
    expect(merged.pictureFitInjected).toBe("contain")
    expect(merged.title).toBe("Dash")
  })
  it("treats a missing value as null, and lets the write being applied win", () => {
    const b = base({ pictureHiddenInjected: true })
    expect(mergeNotes(b, { ...b, pictureHiddenInjected: null }, b).merged.pictureHiddenInjected).toBeNull()
    expect(mergeNotes(b, { ...b, pictureShapeInjected: "3:2" }, { ...b, pictureShapeInjected: "4:3" }).merged.pictureShapeInjected).toBe("3:2")
  })
  it("may be written by anyone who can edit the content", () => {
    for (const f of ["pictureShapeInjected", "pictureFitInjected", "pictureHiddenInjected"]) expect(CONTENT_FIELDS).toContain(f)
  })
})

describe("columnSpan", () => {
  it("only widens pinned notes and never beyond the columns available", () => {
    expect(columnSpan({ pinned: true, pinnedWidth: "wide" }, 4)).toBe(2)
    expect(columnSpan({ pinned: true, pinnedWidth: "full" }, 4)).toBe(4)
    expect(columnSpan({ pinned: true, pinnedWidth: "wide" }, 1)).toBe(1)
    expect(columnSpan({ pinned: true, pinnedWidth: "full" }, 1)).toBe(1)
    expect(columnSpan({ pinned: false, pinnedWidth: "full" }, 4)).toBe(1)
    expect(columnSpan({ pinned: true }, 4)).toBe(1)
  })
})
