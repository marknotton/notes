import type { RichNode } from "./model"
import { richToMarkdown } from "./text"
import { findLinks, safeHref } from "./links"
import { VAR_TAG, variableFromMarkdown } from "./variables"

// ── Markdown → rich text ──────────────────────────────────────────────────────
// A small parser for the Markdown people actually paste into notes: headings,
// paragraphs, bold, italic, strikethrough, code, links, bulleted, numbered and
// task lists (nested), quotes, code blocks and dividers. It produces the same
// Tiptap JSON the editor stores, and pairs with richToMarkdown in text.ts.

type Mark = { type: string, attrs?: Record<string, unknown> }

// ── Inline ──

const INLINE: { re: RegExp, make: (m: RegExpExecArray, marks: Mark[]) => RichNode[] }[] = [
  { re: /\\([\\`*_{}[\]()#+\-.!~>|])/, make: (m, marks) => text(m[1], marks) },
  // A variable chip: <var data="…">value</var>
  { re: new RegExp(VAR_TAG.source), make: (m, marks) => { const v = variableFromMarkdown(m[1]); return v ? [v] : text(m[2], marks) } },
  { re: /`([^`]+)`/, make: (m, marks) => text(m[1], [...marks, { type: "code" }]) },
  { re: /\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/, make: (m, marks) => { const href = safeHref(m[2]); return inline(m[1], href ? [...marks, { type: "link", attrs: { href } }] : marks) } },
  { re: /\*\*(?=\S)(.+?)(?<=\S)\*\*|__(?=\S)(.+?)(?<=\S)__/, make: (m, marks) => inline(m[1] ?? m[2], [...marks, { type: "bold" }]) },
  { re: /<u>(.+?)<\/u>/, make: (m, marks) => inline(m[1], [...marks, { type: "underline" }]) },
  { re: /<span data-size="(small|large|huge)">(.+?)<\/span>/, make: (m, marks) => inline(m[2], [...marks, { type: "textSize", attrs: { size: m[1] } }]) },
  { re: /~~(?=\S)(.+?)(?<=\S)~~/, make: (m, marks) => inline(m[1], [...marks, { type: "strike" }]) },
  { re: /\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?!\*)|(?<![A-Za-z0-9_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![A-Za-z0-9_])/, make: (m, marks) => inline(m[1] ?? m[2], [...marks, { type: "italic" }]) },
  // Bare web addresses, www. addresses and emails
  { re: new RegExp(String.raw`(?<![A-Za-z0-9@./-])(?:https?:\/\/|www\.)[^\s<>\]]*[^\s<>.,;:!?)"'\]]|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`, "i"), make: (m, marks) => { const l = findLinks(m[0])[0]; return text(m[0], l ? [...marks, { type: "link", attrs: { href: l.href } }] : marks) } }
]

const text = (t: string, marks: Mark[]): RichNode[] =>
  t ? [{ type: "text", text: t, ...(marks.length ? { marks: dedupe(marks) } : {}) } as RichNode] : []

/** One of each mark type, the innermost winning (a link inside a link, say) */
function dedupe(marks: Mark[]): Mark[] {
  const seen = new Map<string, Mark>()
  for (const m of marks) seen.set(m.type, m)
  return [...seen.values()]
}

function inline(s: string, marks: Mark[] = []): RichNode[] {
  const out: RichNode[] = []
  let rest = s
  while (rest) {
    let best: { m: RegExpExecArray, i: number } | null = null
    for (let i = 0; i < INLINE.length; i++) {
      const m = INLINE[i].re.exec(rest)
      if (m && (!best || m.index < best.m.index)) best = { m, i }
    }
    if (!best) { out.push(...text(rest, marks)); break }
    out.push(...text(rest.slice(0, best.m.index), marks))
    out.push(...INLINE[best.i].make(best.m, marks))
    rest = rest.slice(best.m.index + best.m[0].length)
  }
  return out
}

// ── Blocks ──

const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const FENCE = /^\s*(```|~~~)/
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const QUOTE = /^\s{0,3}>\s?/
// A picture saved with the note: ![name](attachment:ID "w=50 a=center"), on a line of its own
const NOTE_IMAGE = /^\s*!\[([^\]]*)\]\(attachment:([\w-]+)(?:\s+"([^"]*)")?\)\s*$/

// A note included from another: ![Title](note:ID), on a line of its own. "title=0" hides the title
const NOTE_EMBED = /^\s*!\[([^\]]*)\]\(note:([\w-]+)(?:\s+"([^"]*)")?\)\s*$/

// A box around blocks: ":::box" on a line, the blocks, then ":::" on a line
const BOX_OPEN = /^\s*:::\s*box\s*$/
const BOX_CLOSE = /^\s*:::\s*$/

const width = (s: string) => s.replace(/\t/g, "  ").length
const para = (t: string): RichNode => ({ type: "paragraph", ...(t ? { content: inline(t) } : {}) } as RichNode)

interface Item { indent: number, kind: "bullet" | "ordered" | "task", checked: boolean, start: number, text: string }

function listItems(lines: string[]): Item[] {
  const items: Item[] = []
  for (const line of lines) {
    const m = LIST.exec(line)
    if (!m) { if (items.length) items[items.length - 1].text += `\n${line.trim()}`; continue }
    const task = /^\[([ xX])\]\s+(.*)$/.exec(m[3]) ?? (/^\[([ xX])\]$/.test(m[3]) ? [m[3], m[3][1], ""] : null)
    const ordered = /^\d/.test(m[2])
    items.push({
      indent: width(m[1]), kind: task ? "task" : ordered ? "ordered" : "bullet", checked: !!task && task[1].toLowerCase() === "x",
      start: ordered ? parseInt(m[2], 10) : 1, text: task ? task[2] : m[3]
    })
  }
  return items
}

function itemNode(it: Item): RichNode {
  const lines = it.text.split("\n")
  const content: RichNode[] = [para(lines[0])]
  // Extra lines of an item stay in the same paragraph, as soft line breaks
  if (lines.length > 1) content[0] = { type: "paragraph", content: lines.flatMap((l, i) => (i ? [{ type: "hardBreak" } as RichNode, ...inline(l)] : inline(l))) }
  return it.kind === "task" ? { type: "taskItem", attrs: { checked: it.checked }, content } : { type: "listItem", content }
}

function level(items: Item[], pos: { i: number }, base: number): RichNode[] {
  const lists: RichNode[] = []
  let cur: RichNode | null = null
  let kind: Item["kind"] | null = null
  let last: RichNode | null = null
  while (pos.i < items.length && items[pos.i].indent >= base) {
    const it = items[pos.i]
    if (it.indent > base && last) {
      // Deeper lines belong to the item above
      last.content!.push(...level(items, pos, it.indent))
      continue
    }
    if (it.kind !== kind || !cur) {
      kind = it.kind
      cur = it.kind === "task" ? { type: "taskList", content: [] }
        : it.kind === "ordered" ? { type: "orderedList", attrs: { start: it.start }, content: [] }
        : { type: "bulletList", content: [] }
      lists.push(cur)
    }
    last = itemNode(it)
    cur.content!.push(last)
    pos.i++
  }
  return lists
}

function blocks(lines: string[]): RichNode[] {
  const out: RichNode[] = []
  let i = 0
  const startsBlock = (l: string) => !l.trim() || NOTE_IMAGE.test(l) || NOTE_EMBED.test(l) || BOX_OPEN.test(l) || BOX_CLOSE.test(l) || FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || LIST.test(l)
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    if (BOX_OPEN.test(line)) {
      const inner: string[] = []
      let depth = 1
      i++
      while (i < lines.length) {
        if (BOX_OPEN.test(lines[i])) depth++
        else if (BOX_CLOSE.test(lines[i]) && --depth === 0) break
        inner.push(lines[i++])
      }
      i++
      const content = blocks(inner)
      out.push({ type: "box", content: content.length ? content : [{ type: "paragraph" }] })
      continue
    }

    if (FENCE.test(line)) {
      const fence = FENCE.exec(line)![1]
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence)) body.push(lines[i++])
      i++
      out.push({ type: "codeBlock", ...(body.length ? { content: [{ type: "text", text: body.join("\n") }] } : {}) } as RichNode)
      continue
    }
    const emb = NOTE_EMBED.exec(line)
    if (emb) { out.push({ type: "noteEmbed", attrs: { noteId: emb[2], title: emb[1], hideTitle: /\btitle=0\b/.test(emb[3] ?? "") } }); i++; continue }
    const img = NOTE_IMAGE.exec(line)
    if (img) {
      const w = /\bw=(\d+)/.exec(img[3] ?? ""), a = /\ba=(left|center|right)/.exec(img[3] ?? "")
      out.push({ type: "noteImage", attrs: { attachmentId: img[2], alt: img[1], width: w ? Math.min(100, Math.max(10, Number(w[1]))) : 100, align: a ? a[1] : "center" } })
      i++; continue
    }
    const h = HEADING.exec(line)
    if (h) { out.push({ type: "heading", attrs: { level: Math.min(3, h[1].length) }, content: inline(h[2]) }); i++; continue }
    if (RULE.test(line)) { out.push({ type: "horizontalRule" }); i++; continue }
    if (QUOTE.test(line)) {
      const inner: string[] = []
      while (i < lines.length && QUOTE.test(lines[i])) inner.push(lines[i++].replace(QUOTE, ""))
      out.push({ type: "blockquote", content: blocks(inner) })
      continue
    }
    if (LIST.test(line)) {
      const raw: string[] = []
      while (i < lines.length) {
        const l = lines[i]
        if (LIST.test(l) && !RULE.test(l)) raw.push(l)
        else if (l.trim() && /^\s{2,}/.test(l) && raw.length) raw.push(l)
        else if (!l.trim() && i + 1 < lines.length && LIST.test(lines[i + 1])) { i++; continue }
        else break
        i++
      }
      out.push(...level(listItems(raw), { i: 0 }, 0))
      continue
    }
    // Paragraph: following lines join it, as soft line breaks
    const para: string[] = [line.trim()]
    i++
    while (i < lines.length && !startsBlock(lines[i])) para.push(lines[i++].trim())
    out.push({ type: "paragraph", content: para.flatMap((l, k) => (k ? [{ type: "hardBreak" } as RichNode, ...inline(l)] : inline(l))) })
  }
  return out
}

export function markdownToRich(md: string): RichNode {
  const content = blocks(md.replace(/\r\n?/g, "\n").split("\n"))
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] }
}

/** Whether pasted text is probably Markdown rather than plain prose */
export function looksLikeMarkdown(t: string): boolean {
  const lines = t.replace(/\r\n?/g, "\n").split("\n")
  if (lines.some((l) => BOX_OPEN.test(l) || HEADING.test(l) || FENCE.test(l) || (LIST.test(l) && !RULE.test(l)) || QUOTE.test(l) || /^\s{0,3}(---+|\*\*\*+|___+)\s*$/.test(l))) return true
  const inlineHits = [/\*\*[^*\n]+\*\*/g, /(?<![A-Za-z0-9])__[^_\n]+__/g, /\[[^\]\n]+\]\(https?:[^)\s]+\)/g, /`[^`\n]+`/g, /~~[^~\n]+~~/g].reduce((n, re) => n + (t.match(re)?.length ?? 0), 0)
  return inlineHits >= 2 || (inlineHits >= 1 && t.trim().includes("\n"))
}

/** A note whose body is Markdown that never got converted: every block is a plain, unformatted paragraph, yet the lines use Markdown syntax.
 *  Typing the syntax in the editor makes real headings and lists, so this only happens when Markdown was saved as text. Returns the formatted body, or null */
export function repairRawMarkdown(body: RichNode | null | undefined): RichNode | null {
  if (!body?.content?.length) return null
  const plain = (n: RichNode): boolean => n.type === "paragraph" && (n.content ?? []).every((c) => c.type === "hardBreak" || (c.type === "text" && !c.marks?.length))
  if (!body.content.every(plain)) return null
  const md = richToMarkdown(body)
  if (!looksLikeMarkdown(md)) return null
  const fixed = markdownToRich(md)
  return fixed.content?.some((n) => n.type !== "paragraph") || JSON.stringify(fixed) !== JSON.stringify(body) ? fixed : null
}
