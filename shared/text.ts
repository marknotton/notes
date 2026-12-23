import type { Note, RichNode } from "./model"
import { liveItems } from "./model"
import { VARIABLE_NODE, variableText, variableToMarkdown } from "./variables"

// ── Rich text → plain text / Markdown ─────────────────────────────────────────
// Used for search, card previews and the API's text/markdown formats.

export function richToText(node: RichNode | null | undefined): string {
  if (!node) return ""
  const out: string[] = []
  const walk = (n: RichNode) => {
    if (n.type === "text") { out.push(n.text ?? ""); return }
    if (n.type === "hardBreak") { out.push("\n"); return }
    // A variable chip reads as the value it last showed
    if (n.type === VARIABLE_NODE) { out.push(variableText(n.attrs)); return }
    if (n.type === "taskItem") out.push(n.attrs?.checked ? "☑ " : "☐ ")
    n.content?.forEach(walk)
    if (["paragraph", "heading", "listItem", "taskItem", "blockquote", "codeBlock", "linkCard", "horizontalRule", "noteImage", "noteEmbed"].includes(n.type)) {
      if (n.type === "linkCard") out.push(String(n.attrs?.title ?? n.attrs?.url ?? ""))
      // An included note counts as a line (its title as last seen). Its own text isn't copied in: search finds it on the note itself
      if (n.type === "noteEmbed") out.push(String(n.attrs?.title || "Included note"))
      out.push("\n")
    }
  }
  walk(node)
  return out.join("").replace(/\n{3,}/g, "\n\n").trim()
}

function inline(nodes: RichNode[] | undefined): string {
  return (nodes ?? []).map((n) => {
    if (n.type === "hardBreak") return "  \n"
    if (n.type === VARIABLE_NODE) return variableToMarkdown(n.attrs)
    if (n.type !== "text") return inline(n.content)
    let t = n.text ?? ""
    for (const m of n.marks ?? []) {
      if (m.type === "bold") t = `**${t}**`
      else if (m.type === "italic") t = `*${t}*`
      else if (m.type === "strike") t = `~~${t}~~`
      else if (m.type === "underline") t = `<u>${t}</u>`
      else if (m.type === "textSize" && m.attrs?.size && m.attrs.size !== "normal") t = `<span data-size="${String(m.attrs.size)}">${t}</span>`
      else if (m.type === "code") t = `\`${t}\``
      else if (m.type === "link") t = `[${t}](${String(m.attrs?.href ?? "")})`
    }
    return t
  }).join("")
}

export function richToMarkdown(node: RichNode | null | undefined): string {
  if (!node) return ""
  const lines: string[] = []
  const block = (n: RichNode, prefix = "", ordered?: { i: number }) => {
    switch (n.type) {
      case "doc": n.content?.forEach((c, i, all) => {
        // A blank line between blocks, but not between neighbouring lines of the same kind of list
        if (i && !(c.type === all[i - 1].type && ["bulletList", "orderedList", "taskList"].includes(c.type))) lines.push("")
        block(c)
      }); break
      case "paragraph": lines.push(prefix + inline(n.content)); break
      case "heading": lines.push(`${"#".repeat(Number(n.attrs?.level ?? 1))} ${inline(n.content)}`); break
      case "box": {
        lines.push(`${prefix}:::box`)
        n.content?.forEach((c, i) => { if (i) lines.push(prefix.trimEnd()); block(c, prefix) })
        lines.push(`${prefix}:::`)
        break
      }
      case "blockquote": n.content?.forEach((c) => block(c, prefix + "> ")); break
      case "codeBlock": lines.push("```", inline(n.content), "```"); break
      case "horizontalRule": lines.push("---"); break
      case "bulletList": n.content?.forEach((li) => listItem(li, prefix, "- ")); break
      case "taskList": n.content?.forEach((li) => listItem(li, prefix, `- [${li.attrs?.checked ? "x" : " "}] `)); break
      case "orderedList": { const c = { i: Number(n.attrs?.start ?? 1) }; n.content?.forEach((li) => listItem(li, prefix, `${c.i++}. `)); break }
      case "linkCard": lines.push(`${prefix}[${String(n.attrs?.title ?? n.attrs?.url ?? "")}](${String(n.attrs?.url ?? "")})`); break
      case "noteImage": lines.push(`${prefix}![${String(n.attrs?.alt ?? "")}](attachment:${String(n.attrs?.attachmentId ?? "")} "w=${Number(n.attrs?.width ?? 100)} a=${String(n.attrs?.align ?? "center")}")`); break
      case "noteEmbed": lines.push(`${prefix}![${String(n.attrs?.title ?? "").replace(/[[\]]/g, "")}](note:${String(n.attrs?.noteId ?? "")}${n.attrs?.hideTitle === true ? ' "title=0"' : ""})`); break
      case "image": lines.push(`![${String(n.attrs?.alt ?? "")}](${String(n.attrs?.src ?? "")})`); break
      default: if (n.content) n.content.forEach((c) => block(c, prefix, ordered))
    }
  }
  const listItem = (li: RichNode, prefix: string, marker: string) => {
    const [first, ...rest] = li.content ?? []
    lines.push(prefix + marker + (first ? inline(first.content) : ""))
    rest.forEach((c) => block(c, prefix + "  "))
  }
  block(node)
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()
}

/** A note as Markdown: title, body, then checklist items */
export function noteToMarkdown(n: Note): string {
  const parts: string[] = []
  if (n.title) parts.push(`# ${n.title}`)
  const body = richToMarkdown(n.body)
  if (body) parts.push(body)
  const items = liveItems(n.items)
  if (items.length) parts.push(items.map((i) => i.heading ? `### ${i.text}` : i.description ? richToMarkdown(i.description).split("\n").map((l) => `${"  ".repeat(i.indent)}${l}`).join("\n") : `${"  ".repeat(i.indent)}- [${i.done ? "x" : " "}] ${i.text}`).join("\n"))
  return parts.join("\n\n")
}

/** A note as plain text */
export function noteToText(n: Note): string {
  const parts: string[] = []
  if (n.title) parts.push(n.title)
  if (n.bodyText) parts.push(n.bodyText)
  const items = liveItems(n.items)
  if (items.length) parts.push(items.map((i) => i.heading ? i.text : i.description ? `${"  ".repeat(i.indent)}${i.text}` : `${"  ".repeat(i.indent)}${i.done ? "☑" : "☐"} ${i.text}`).join("\n"))
  return parts.join("\n\n")
}

/** Text ready to paste: no blank lines or spaces at the start or end, and none trailing on any line. Indents inside stay */
export function tidyCopy(text: string): string {
  return text.replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/[ \t\u00a0]+$/, "")).join("\n").replace(/^\s+|\s+$/g, "")
}

/** A note as plain text for the clipboard */
export const noteToClipboard = (n: Note) => tidyCopy(noteToText(n))

/** Plain text to a minimal Tiptap document (API writes, shared text) */
export function textToRich(text: string): RichNode {
  const paras = text.replace(/\r\n/g, "\n").split(/\n/)
  return {
    type: "doc",
    content: paras.map((p) => (p ? { type: "paragraph", content: [{ type: "text", text: p }] } : { type: "paragraph" }))
  }
}

// ── Search ────────────────────────────────────────────────────────────────────
// Case- and accent-insensitive. Every word must appear somewhere in the
// title, body, checklist or labels. Quoted phrases match as a whole.

export const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()

export function searchTerms(q: string): string[] {
  const terms: string[] = []
  const re = /"([^"]+)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(q))) terms.push(fold(m[1] ?? m[2]))
  return terms.filter(Boolean)
}

export function searchableText(n: Note): string {
  return fold([n.title, n.bodyText, liveItems(n.items).map((i) => i.text).join(" "), n.labels.join(" "), n.links.map((l) => `${l.title ?? ""} ${l.url}`).join(" ")].join("\n"))
}

/** 0 = no match. Higher scores rank first: title hits count most */
export function searchScore(n: Note, terms: string[]): number {
  if (!terms.length) return 1
  if (n.sensitivity === "encrypted") return 0
  const hay = searchableText(n)
  const title = fold(n.title)
  let score = 0
  for (const t of terms) {
    if (!hay.includes(t)) return 0
    score += title.includes(t) ? 3 : 1
  }
  return score
}
