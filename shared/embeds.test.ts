import { describe, expect, it } from "vitest"
import { MAX_EMBED_DEPTH, outlineOn, embedNode, embedRef, expandEmbeds, includedIds, reaches, resolveEmbed, whyNotIncludable, listIncludes, reverseIndex, effectiveStamp, walkMasters, textToRichWithIncludes, includeProblems } from "./embeds"
import { newNote, type Note, type RichNode } from "./model"
import { noteToMarkdown, richToMarkdown, richToText, textToRich } from "./text"
import { markdownToRich } from "./markdown"

const doc = (...content: RichNode[]): RichNode => ({ type: "doc", content })
const para = (t: string): RichNode => ({ type: "paragraph", content: [{ type: "text", text: t }] })
const note = (id: string, p: Partial<Note> = {}) => newNote(id, { title: id, ...p }, 0)
const lookup = (...notes: Note[]) => { const m = new Map(notes.map((n) => [n.id, n])); return (id: string) => m.get(id) }

describe("includedIds", () => {
  it("lists each included note once, in order, including nested ones", () => {
    const body = doc(embedNode("b"), { type: "blockquote", content: [embedNode("c")] }, embedNode("b"))
    expect(includedIds(body)).toEqual(["b", "c"])
    expect(includedIds(null)).toEqual([])
  })
})

describe("what can be included", () => {
  it("allows plain notes and refuses missing, binned, locked, encrypted and bank card notes", () => {
    expect(whyNotIncludable(note("a"))).toBeNull()
    expect(whyNotIncludable(undefined)).toBe("missing")
    expect(whyNotIncludable(note("a", { deletedAt: 1 }))).toBe("missing")
    expect(whyNotIncludable(note("a", { trashedAt: 1 }))).toBe("bin")
    expect(whyNotIncludable(note("a", { sensitivity: "locked" }))).toBe("private")
    expect(whyNotIncludable(note("a", { sensitivity: "encrypted" }))).toBe("private")
    expect(whyNotIncludable(note("a", { isCard: true, sensitivity: "encrypted" }))).toBe("card")
  })
})

describe("cycles and depth", () => {
  it("finds a loop through other notes", () => {
    const a = note("a", { body: doc(embedNode("b")) }), b = note("b", { body: doc(embedNode("c")) }), c = note("c", { body: doc(embedNode("a")) })
    const get = lookup(a, b, c)
    expect(reaches("b", "a", get)).toBe(true)
    expect(reaches("a", "a", get)).toBe(true)
    expect(reaches("b", "z", get)).toBe(false)
  })

  it("stops an include that is already open above it", () => {
    const get = lookup(note("a"), note("b"))
    expect(resolveEmbed("a", ["a"], get)).toEqual({ kind: "cycle" })
    expect(resolveEmbed("b", ["a"], get).kind).toBe("ok")
  })

  it("stops past the depth limit", () => {
    const get = lookup(note("x"))
    const trail = Array.from({ length: MAX_EMBED_DEPTH + 1 }, (_, i) => `t${i}`)
    expect(resolveEmbed("x", trail.slice(0, MAX_EMBED_DEPTH), get).kind).toBe("ok")
    expect(resolveEmbed("x", trail, get)).toEqual({ kind: "deep" })
  })

  it("never reads a note it was told is private", () => {
    const get = lookup(note("s", { sensitivity: "locked", bodyText: "secret", body: textToRich("secret") }))
    expect(resolveEmbed("s", ["m"], get)).toEqual({ kind: "private" })
  })
})

describe("expanding includes for copying", () => {
  it("puts the included text under its title, in order, and survives loops", () => {
    const a = note("a", { title: "Master", body: doc(para("Intro"), embedNode("b", "Engine"), embedNode("gone", "Old note")) })
    const b = note("b", { title: "Engine", body: doc(para("Oil: 5W-30"), embedNode("a", "Master")) })
    const out = expandEmbeds(a.body, "a", lookup(a, b))!
    const md = richToMarkdown(out)
    expect(md).toContain("Intro")
    expect(md).toMatch(/## Engine\n\nOil: 5W-30/)
    expect(md).toContain("(Master: This note includes itself")
    expect(md).toContain("(Old note: This note isn't available")
  })

  it("includes a checklist's items", () => {
    const list = note("l", { title: "To do", type: "checklist", items: [{ id: "1", text: "Tyres", done: true, indent: 0, pos: 0, remindAt: null }] })
    const md = richToMarkdown(expandEmbeds(doc(embedNode("l")), "m", lookup(list)))
    expect(md).toContain("## To do")
    expect(md).toContain("- [x] Tyres")
  })

  it("leaves a locked note's text out", () => {
    const s = note("s", { sensitivity: "locked", body: doc(para("PIN 1234")) })
    expect(richToMarkdown(expandEmbeds(doc(embedNode("s", "Secrets")), "m", lookup(s)))).not.toContain("1234")
  })
})

describe("outline sidebar default", () => {
  it("is on when a note includes others, unless the note says otherwise", () => {
    const withInclude = doc(para("x"), embedNode("b"))
    expect(outlineOn({ body: withInclude })).toBe(true)
    expect(outlineOn({ body: withInclude, outline: false })).toBe(false)
    expect(outlineOn({ body: doc(para("x")) })).toBe(false)
    expect(outlineOn({ body: doc(para("x")), outline: true })).toBe(true)
    expect(outlineOn({ body: null })).toBe(false)
  })
})

describe("an include's title", () => {
  it("shows by default, and only hides when told to", () => {
    expect(embedRef(embedNode("a", "Engine")).showTitle).toBe(true)
    expect(embedRef({ type: "noteEmbed", attrs: { noteId: "a" } }).showTitle).toBe(true)
    expect(embedRef(embedNode("a", "Engine", false)).showTitle).toBe(false)
  })

  it("shows for blocks saved with the old showTitle flag, whatever it said", () => {
    expect(embedRef({ type: "noteEmbed", attrs: { noteId: "a", showTitle: false } }).showTitle).toBe(true)
    expect(embedRef({ type: "noteEmbed", attrs: { noteId: "a", showTitle: true } }).showTitle).toBe(true)
  })
})

describe("text and Markdown", () => {
  it("counts an include as a line of text (its title only), so a note that only includes others isn't empty", () => {
    expect(richToText(doc(embedNode("b", "Engine")))).toBe("Engine")
    expect(richToText(doc(embedNode("b")))).toBe("Included note")
  })

  it("round-trips through Markdown, keeping the id and the hidden-title flag", () => {
    const body = doc(para("Hello"), embedNode("abc-123", "Engine [v8]"), embedNode("def", "", false))
    const md = richToMarkdown(body)
    expect(md).toContain("![Engine v8](note:abc-123)")
    expect(md).toContain('![](note:def "title=0")')
    const back = markdownToRich(md)
    expect(back.content![1]).toMatchObject({ type: "noteEmbed", attrs: { noteId: "abc-123", hideTitle: false } })
    expect(back.content![2]).toMatchObject({ type: "noteEmbed", attrs: { noteId: "def", hideTitle: true } })
  })

  it("exports a note with includes as references, not copies", () => {
    expect(noteToMarkdown(note("a", { title: "Car", body: doc(embedNode("b", "Engine")) }))).toBe("# Car\n\n![Engine](note:b)")
  })
})

describe("includes for the API", () => {
  const master = (id: string, ...ids: string[]) => note(id, { body: doc(...ids.map((i) => embedNode(i, `snap ${i}`))), updatedAt: 10, rev: 1 })

  it("lists includes in order with their current title and why one can't be read", () => {
    const m = master("m", "a", "locked", "gone")
    const get = lookup(m, note("a", { title: "Boiler" }), note("locked", { sensitivity: "locked", title: "Secret" }))
    expect(listIncludes(m, get)).toEqual([
      { noteId: "a", title: "Boiler", showTitle: true, status: "ok" },
      { noteId: "locked", title: "snap locked", showTitle: true, status: "private" },
      { noteId: "gone", title: "snap gone", showTitle: true, status: "missing" }
    ])
  })

  it("finds the notes that include a note, skipping deleted ones", () => {
    const idx = reverseIndex([master("m1", "a"), master("m2", "a", "b"), { ...master("m3", "a"), deletedAt: 5 }])
    expect(idx.get("a")).toEqual(["m1", "m2"])
    expect(idx.get("b")).toEqual(["m2"])
  })

  it("moves the effective time and etag when an included note changes, and when it stops being readable", () => {
    const m = master("m", "a")
    const a = (p: Partial<Note>) => note("a", { updatedAt: 5, rev: 1, ...p })
    const before = effectiveStamp(m, lookup(m, a({})))
    expect(before.effectiveUpdatedAt).toBe(10)
    const edited = effectiveStamp(m, lookup(m, a({ updatedAt: 99, rev: 2 })))
    expect(edited.effectiveUpdatedAt).toBe(99)
    expect(edited.etag).not.toBe(before.etag)
    const hidden = effectiveStamp(m, lookup(m, a({ sensitivity: "locked" })))
    expect(hidden.etag).not.toBe(before.etag)
    expect(effectiveStamp(m, lookup(m, a({}))).etag).toBe(before.etag)
  })

  it("counts changes in included notes of included notes, but stops at loops", () => {
    const m = master("m", "a"), a = master("a", "b"), b = note("b", { updatedAt: 70, rev: 4, body: doc(embedNode("m")) })
    expect(effectiveStamp(m, lookup(m, a, b)).effectiveUpdatedAt).toBe(70)
  })

  it("finds masters through several levels, once each, to the depth the app draws", async () => {
    const parents: Record<string, string[]> = { d: ["c"], c: ["b", "x"], b: ["a"], a: ["z"], x: ["a"] }
    const hits = await walkMasters("d", (id) => parents[id] ?? [])
    expect(hits.map((h) => h.noteId)).toEqual(["c", "b", "x", "a"])
    expect(hits.find((h) => h.noteId === "a")!.path).toEqual(["d", "c", "b", "a"])
    expect(hits.map((h) => h.noteId)).not.toContain("z")
    // A loop doesn't repeat
    expect((await walkMasters("p", (id) => (id === "p" ? ["q"] : ["p"]))).map((h) => h.noteId)).toEqual(["q"])
  })

  it("turns include lines in text into include blocks", () => {
    const d = textToRichWithIncludes('Intro\n![Boiler](note:abc-1)\n![Hidden](note:xyz "title=0")')
    expect(includedIds(d)).toEqual(["abc-1", "xyz"])
    expect(embedRef(d.content![1])).toEqual({ noteId: "abc-1", title: "Boiler", showTitle: true })
    expect(embedRef(d.content![2]).showTitle).toBe(false)
    expect(richToMarkdown(d)).toContain("![Boiler](note:abc-1)")
  })

  it("refuses includes of unreadable notes, itself and loops", () => {
    const a = note("a", { body: doc(embedNode("host")) })
    const get = lookup(a, note("host"), note("secret", { sensitivity: "encrypted" }))
    const body = doc(embedNode("host"), embedNode("secret"), embedNode("nope"), embedNode("a"))
    const problems = includeProblems(body, "host", get)
    expect(problems).toHaveLength(4)
    expect(includeProblems(doc(embedNode("a")), null, get)).toEqual([])
  })
})
