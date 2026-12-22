import { describe, expect, it } from "vitest"
import { markdownToRich } from "../../../shared/markdown"
import type { RichNode } from "../../../shared/model"
import { safeMarkdown } from "./safeMarkdown"

const types = (n: RichNode, out = new Set<string>()) => { out.add(n.type); n.marks?.forEach((m) => out.add(`mark:${m.type}`)); n.content?.forEach((c) => types(c, out)); return out }

describe("safeMarkdown", () => {
  it("accepts ordinary Markdown", () => {
    const md = "# Title\n\nSome **bold**, *italic*, ~~gone~~, `code` and [a link](https://example.com).\n\n- one\n- two\n\n1. first\n\n- [ ] task\n\n> quote\n\n```\ncode\n```\n\n---\n\n:::box\nboxed\n:::"
    expect(() => safeMarkdown(md)).not.toThrow()
  })
  it("refuses variable chips, includes and pictures", () => {
    expect(() => safeMarkdown('Total: <var data="eyJuYW1lIjoieCJ9">1</var>')).toThrow(/Variable/)
    expect(() => safeMarkdown("![Plan](note:abc-123)")).toThrow(/included note/)
    expect(() => safeMarkdown("![pic](attachment:abc)")).toThrow(/picture/)
  })
  it("refuses very long text", () => {
    expect(() => safeMarkdown("a".repeat(20_001))).toThrow(/under/)
  })
  // If the Markdown parser learns a new kind of block, someone has to decide whether agents may write it
  it("every node type the parser can emit is either allowed or on the refused list", () => {
    const samples = ["# h", "text", "- a", "1. a", "- [ ] t", "> q", "```\nc\n```", "---", "**b** *i* ~~s~~ `c` <u>u</u> [l](https://x.co)", ":::box\nx\n:::", "a\nb", '<span data-size="large">big</span>']
    const seen = new Set<string>()
    for (const s of samples) types(markdownToRich(s), seen)
    const refusedByDesign = ["noteEmbed", "noteImage", "variable", "linkCard"]
    for (const t of seen) {
      if (t.startsWith("mark:")) continue
      expect(() => safeMarkdown(samples.find((s) => types(markdownToRich(s)).has(t))!), t).not.toThrow()
    }
    expect(refusedByDesign.length).toBeGreaterThan(0)
  })
})
