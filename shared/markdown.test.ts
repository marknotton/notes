import { describe, expect, it } from "vitest"
import { looksLikeMarkdown, markdownToRich, repairRawMarkdown } from "./markdown"
import { richToMarkdown, richToText, tidyCopy } from "./text"

const roundTrip = (md: string) => richToMarkdown(markdownToRich(md))

describe("markdown to rich text", () => {
  it("reads headings, paragraphs and inline marks", () => {
    const doc = markdownToRich("# Title\n\nSome **bold**, *italic*, ~~gone~~ and `code` with a [link](https://example.com).")
    expect(doc.content![0]).toMatchObject({ type: "heading", attrs: { level: 1 } })
    const para = doc.content![1].content!
    expect(para.find((n) => n.text === "bold")?.marks).toEqual([{ type: "bold" }])
    expect(para.find((n) => n.text === "italic")?.marks).toEqual([{ type: "italic" }])
    expect(para.find((n) => n.text === "gone")?.marks).toEqual([{ type: "strike" }])
    expect(para.find((n) => n.text === "code")?.marks).toEqual([{ type: "code" }])
    expect(para.find((n) => n.text === "link")?.marks).toEqual([{ type: "link", attrs: { href: "https://example.com" } }])
  })

  it("nests marks and keeps escaped characters", () => {
    const para = markdownToRich("**bold and *both* here**, 2 \\* 3").content![0].content!
    expect(para.find((n) => n.text === "both")?.marks?.map((m) => m.type).sort()).toEqual(["bold", "italic"])
    expect(richToText(markdownToRich("2 \\* 3"))).toBe("2 * 3")
  })

  it("reads bulleted, numbered and task lists, nested", () => {
    const doc = markdownToRich("- one\n  - nested\n- two\n\n1. first\n2. second\n\n- [ ] todo\n- [x] done")
    const [bullets, numbers, tasks] = doc.content!
    expect(bullets.type).toBe("bulletList")
    expect(bullets.content![0].content![1].type).toBe("bulletList")
    expect(numbers).toMatchObject({ type: "orderedList", attrs: { start: 1 } })
    expect(tasks.type).toBe("taskList")
    expect(tasks.content!.map((i) => i.attrs?.checked)).toEqual([false, true])
  })

  it("reads quotes, code blocks and dividers", () => {
    const doc = markdownToRich("> quoted\n\n```js\nconst a = 1\n```\n\n---\n\nafter")
    expect(doc.content!.map((n) => n.type)).toEqual(["blockquote", "codeBlock", "horizontalRule", "paragraph"])
    expect(doc.content![1].content![0].text).toBe("const a = 1")
  })

  it("turns bare web addresses into links and keeps soft line breaks", () => {
    const doc = markdownToRich("see https://example.com/page.\nnext line")
    const kids = doc.content![0].content!
    expect(kids.find((n) => n.marks?.[0]?.type === "link")?.text).toBe("https://example.com/page")
    expect(kids.some((n) => n.type === "hardBreak")).toBe(true)
  })

  it("always gives a document, even for nothing", () => {
    expect(markdownToRich("").content).toEqual([{ type: "paragraph" }])
  })
})

describe("round trips through Markdown", () => {
  it.each([
    "# Heading\n\nA paragraph with **bold** and *italic*.",
    "- one\n  - nested\n- two",
    "1. first\n2. second",
    "- [ ] todo\n- [x] done\n  - [ ] nested",
    "> a quote",
    "```\ncode\n```",
    "[a link](https://example.com)"
  ])("%s", (md) => expect(roundTrip(md)).toBe(md))
})

describe("spotting Markdown", () => {
  it("says yes to lists, headings, code and links", () => {
    for (const t of ["# Hi", "- a\n- b", "1. a\n2. b", "- [ ] a", "```\nx\n```", "> q", "line one\n[a](https://x.com)", "**a** and **b**"]) expect(looksLikeMarkdown(t), t).toBe(true)
  })
  it("says no to ordinary text", () => {
    for (const t of ["Just a sentence.", "Pick up milk, bread and eggs", "A single *star", "price is 5 - 3 = 2", "https://example.com/a_b_c"]) expect(looksLikeMarkdown(t), t).toBe(false)
  })
})

describe("tidyCopy", () => {
  it("trims the ends and trailing spaces but keeps indents", () => {
    expect(tidyCopy("\n\n  Title  \n  \n   - item   \t\n\n")).toBe("Title\n\n   - item")
  })
})

describe("pictures in the text", () => {
  it("round-trips a picture with its width and alignment", async () => {
    const { richToMarkdown } = await import("./text")
    const doc = { type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "Before" }] },
      { type: "noteImage", attrs: { attachmentId: "abc-1", alt: "Car", width: 50, align: "right" } }
    ] }
    const md = richToMarkdown(doc as never)
    expect(md).toContain('![Car](attachment:abc-1 "w=50 a=right")')
    const back = markdownToRich(md)
    expect(back.content?.[1]).toEqual(doc.content[1])
  })
})

import { dashesToRules, headingsOf } from "./structure"
describe("structure", () => {
  it("turns a line of dashes into a divider but leaves text alone", () => {
    const doc = markdownToRich("Hello\n\n------------------------------\n\nA - B")
    // the markdown parser already treats the line as a rule; build the typed-as-text case by hand
    const typed = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "-----------" }] }, { type: "paragraph", content: [{ type: "text", text: "a - b" }] }] }
    const out = dashesToRules(typed as never)!
    expect(out.content?.map((n) => n.type)).toEqual(["horizontalRule", "paragraph"])
    expect(doc.content?.some((n) => n.type === "horizontalRule")).toBe(true)
  })
  it("lists only H1 and H2 headings", () => {
    const h = headingsOf(markdownToRich("# One\n\ntext\n\n## Two\n\n### Three"))
    expect(h).toEqual([{ level: 1, text: "One" }, { level: 2, text: "Two" }])
  })
})

describe("text sizes and underline", () => {
  it("survive a trip through Markdown", () => {
    const doc = { type: "doc", content: [
      { type: "paragraph", content: [
        { type: "text", text: "big", marks: [{ type: "textSize", attrs: { size: "huge" } }] },
        { type: "text", text: " and " },
        { type: "text", text: "under", marks: [{ type: "underline" }] },
        { type: "text", text: "both", marks: [{ type: "bold" }, { type: "textSize", attrs: { size: "small" } }] }
      ] }
    ] }
    const md = richToMarkdown(doc as never)
    expect(md).toContain('<span data-size="huge">big</span>')
    const kids = markdownToRich(md).content![0].content!
    expect(kids.find((n) => n.text === "big")?.marks).toEqual([{ type: "textSize", attrs: { size: "huge" } }])
    expect(kids.find((n) => n.text === "under")?.marks).toEqual([{ type: "underline" }])
    expect(kids.find((n) => n.text === "both")?.marks?.map((m) => m.type).sort()).toEqual(["bold", "textSize"])
  })
})

describe("whole notes through Markdown", () => {
  it("keeps pictures, dividers, checklists and headings in order", () => {
    const md = "# Title\n\n![Car](attachment:abc-1 \"w=50 a=left\")\n\n---\n\n- [x] done\n- [ ] todo\n\nEnd"
    const doc = markdownToRich(md)
    expect(doc.content!.map((n) => n.type)).toEqual(["heading", "noteImage", "horizontalRule", "taskList", "paragraph"])
    expect(richToMarkdown(doc)).toBe(md)
  })
})

describe("repairing Markdown saved as plain text", () => {
  const raw = (lines: string[]) => ({ type: "doc", content: lines.map((l) => (l ? { type: "paragraph", content: [{ type: "text", text: l }] } : { type: "paragraph" })) }) as never
  it("formats paragraphs that are really Markdown", () => {
    const fixed = repairRawMarkdown(raw(["# Heading", "", "Some **bold** text", "- one", "- two", "---", "end"]))!
    expect(fixed.content!.map((n) => n.type)).toEqual(["heading", "paragraph", "bulletList", "horizontalRule", "paragraph"])
  })
  it("leaves ordinary text, formatted notes and empty notes alone", () => {
    expect(repairRawMarkdown(raw(["Pick up milk", "and bread"]))).toBeNull()
    expect(repairRawMarkdown(markdownToRich("# Real heading\n\n- real list"))).toBeNull()
    expect(repairRawMarkdown(null)).toBeNull()
  })
  it("leaves a note with any formatting alone", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "# not a heading", marks: [{ type: "bold" }] }] }] } as never
    expect(repairRawMarkdown(doc)).toBeNull()
  })
})

describe("small headings", () => {
  it("reads ### as a level 3 heading and writes it back", () => {
    const doc = markdownToRich("# One\n\n## Two\n\n### Three\n\n#### Four")
    expect(doc.content!.map((n) => n.attrs?.level)).toEqual([1, 2, 3, 3])
    expect(richToMarkdown({ type: "doc", content: doc.content!.slice(0, 3) })).toBe("# One\n\n## Two\n\n### Three")
  })
})

describe("boxes", () => {
  const md = ":::box\n## Inside\n\nSome text\n\n- one\n- two\n:::\n\nAfter"

  it("reads a :::box block with other blocks inside, and text after it", () => {
    const doc = markdownToRich(md)
    expect(doc.content!.map((n) => n.type)).toEqual(["box", "paragraph"])
    expect(doc.content![0].content!.map((n) => n.type)).toEqual(["heading", "paragraph", "bulletList"])
  })

  it("round-trips through Markdown", () => {
    expect(roundTrip(md)).toBe(md)
  })

  it("nests boxes and keeps an empty box usable", () => {
    const doc = markdownToRich(":::box\nouter\n\n:::box\ninner\n:::\n:::")
    expect(doc.content).toHaveLength(1)
    expect(doc.content![0].content!.map((n) => n.type)).toEqual(["paragraph", "box"])
    expect(markdownToRich(":::box\n:::").content![0].content).toEqual([{ type: "paragraph" }])
  })

  it("reads as text with the box's words, and counts as Markdown when pasted", () => {
    expect(richToText(markdownToRich(md))).toContain("Some text")
    expect(looksLikeMarkdown(":::box\nhello\n:::")).toBe(true)
  })
})
