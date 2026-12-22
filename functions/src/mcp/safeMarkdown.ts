import type { RichNode } from "../../../shared/model"
import { markdownToRich } from "../../../shared/markdown"
import { McpError } from "./errors"

// ── Markdown an agent may write ───────────────────────────────────────────────
// Agents send Markdown. It's parsed with the app's own parser and the result is
// checked against an allowlist, so an agent can't smuggle in variable chips,
// includes of other notes, pictures or anything else the app treats specially.
// Item text is stored as plain text and doesn't go through here.

export const MAX_MARKDOWN = 20_000

const NODES = new Set([
  "doc", "paragraph", "heading", "bulletList", "orderedList", "listItem", "taskList", "taskItem",
  "blockquote", "codeBlock", "horizontalRule", "hardBreak", "text", "box"
])
const MARKS = new Set(["bold", "italic", "strike", "underline", "code", "link", "textSize"])

export function safeMarkdown(md: string): RichNode {
  if (md.length > MAX_MARKDOWN) throw new McpError("invalid", `Keep it under ${MAX_MARKDOWN.toLocaleString("en-GB")} characters`)
  // Variable chips are written as <var data="…">: never from an agent, even if the parser would skip it
  if (/<var[\s>]/i.test(md)) throw new McpError("invalid", "Variable chips can't be written by agents")
  const doc = markdownToRich(md)
  const walk = (n: RichNode) => {
    if (!NODES.has(n.type)) throw new McpError("invalid", `That Markdown uses something agents can't write (${n.type === "noteEmbed" ? "an included note" : n.type === "noteImage" ? "a picture" : n.type === "variable" ? "a variable" : n.type}). Plain Markdown only`)
    for (const m of n.marks ?? []) if (!MARKS.has(m.type)) throw new McpError("invalid", `That Markdown uses formatting agents can't write (${m.type})`)
    n.content?.forEach(walk)
  }
  walk(doc)
  return doc
}
