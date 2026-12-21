import { describe, expect, it } from "vitest"
import { embedNode } from "./embeds"
import { newNote, type Note, type RichNode } from "./model"
import { headingsOf, outlineName } from "./structure"

const heading = (t: string, level = 1): RichNode => ({ type: "heading", attrs: { level }, content: [{ type: "text", text: t }] })
const note = (id: string, p: Partial<Note> = {}) => newNote(id, p, 0)
const lookup = (...notes: Note[]) => (id: string) => notes.find((n) => n.id === id)

describe("outline entries", () => {
  const body: RichNode = { type: "doc", content: [heading("Intro"), embedNode("a", "Old title"), heading("Sub", 2), embedNode("b"), embedNode("gone"), embedNode("s")] }
  const get = lookup(note("a", { title: "Engine", outlineTitle: "  Under the bonnet " }), note("b", { title: "Tyres" }), note("s", { title: "Secret", sensitivity: "locked" }))

  it("puts included notes among the headings, using the sidebar heading first, then the title", () => {
    expect(headingsOf(body, get).map((h) => [h.text, h.noteId])).toEqual([["Intro", undefined], ["Under the bonnet", "a"], ["Sub", undefined], ["Tyres", "b"]])
  })

  it("gives included notes the same level as a subheading, so they line up in the sidebar", () => {
    expect(headingsOf(body, get).map((h) => h.level)).toEqual([1, 2, 2, 2])
  })

  it("leaves included notes out when there's no way to look them up, and skips ones that can't be shown", () => {
    expect(headingsOf(body).map((h) => h.text)).toEqual(["Intro", "Sub"])
    expect(headingsOf(body, get).some((h) => h.noteId === "s" || h.noteId === "gone")).toBe(false)
  })

  it("lists an included note's subheadings under it when asked, and never the host's own level 3", () => {
    const a = note("a", { title: "Engine", body: { type: "doc", content: [heading("Big", 1), heading("Oil", 2), heading("Fine print", 3), heading("Plugs", 2)] } })
    const host: RichNode = { type: "doc", content: [heading("Intro"), embedNode("a"), heading("Own small", 3)] }
    const rows = headingsOf(host, lookup(a), "h", true).map((h) => [h.level, h.text])
    expect(rows).toEqual([[1, "Intro"], [2, "Engine"], [3, "Oil"], [3, "Plugs"]])
    expect(headingsOf(host, lookup(a), "h").map((h) => h.text)).toEqual(["Intro", "Engine"])
  })

  it("falls back to the title it had when included, then to a plain name", () => {
    expect(outlineName(note("x", { title: "" }), "Was this")).toBe("Was this")
    expect(outlineName(note("x", { title: "" }))).toBe("Untitled note")
  })
})
