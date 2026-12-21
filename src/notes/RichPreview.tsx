import type { ReactNode } from "react"
import type { Attachment, RichNode } from "../../shared/model"
import { InlinePicture } from "./NoteImage"
import { dashesToRules } from "../../shared/structure"
import { embedRef } from "../../shared/embeds"
import { EmbedTrail, IncludedNote } from "./NoteEmbed"

// ── Read-only rich text for cards ─────────────────────────────────────────────
// Turns Tiptap JSON into plain React elements (text is escaped by React).
// Stops after `maxBlocks` top-level blocks to keep cards light.

export function RichPreview({ doc: raw, maxBlocks = 12, pictures = [], hostId }: { doc: RichNode | null, maxBlocks?: number, pictures?: Attachment[], hostId?: string }) {
  const doc = dashesToRules(raw) ?? null
  if (!doc?.content?.length) return null
  const view = <div className="rich rich--preview">{doc.content.slice(0, maxBlocks).map((n, i) => block(n, i, pictures))}</div>
  // The note this text belongs to, so a note that includes itself is stopped
  return hostId ? <EmbedTrail.Provider value={[hostId]}>{view}</EmbedTrail.Provider> : view
}

function block(n: RichNode, key: number | string, pictures: Attachment[]): ReactNode {
  const kids = () => n.content?.map((c, i) => block(c, i, pictures))
  switch (n.type) {
    case "paragraph": return <p key={key}>{inline(n.content)}</p>
    case "heading": { const H = (`h${Math.min(3, Number(n.attrs?.level ?? 1))}`) as "h1"; return <H key={key}>{inline(n.content)}</H> }
    case "bulletList": return <ul key={key}>{kids()}</ul>
    case "orderedList": return <ol key={key} start={Number(n.attrs?.start ?? 1)}>{kids()}</ol>
    case "listItem": return <li key={key}>{kids()}</li>
    case "taskList": return <ul key={key} className="rich__tasks">{kids()}</ul>
    case "taskItem": return <li key={key} className={n.attrs?.checked ? "is-done" : ""}><span className="rich__tick" aria-hidden>{n.attrs?.checked ? "☑" : "☐"}</span><div>{kids()}</div></li>
    case "blockquote": return <blockquote key={key}>{kids()}</blockquote>
    case "codeBlock": return <pre key={key}><code>{inline(n.content)}</code></pre>
    case "horizontalRule": return <hr key={key} />
    case "noteImage": return <div key={key} className={`noteimg-wrap noteimg-wrap--preview noteimg-wrap--${String(n.attrs?.align ?? "center")}`}><InlinePicture att={pictures.find((a) => a.id === n.attrs?.attachmentId)} width={Number(n.attrs?.width ?? 100)} align={String(n.attrs?.align ?? "center")} alt={String(n.attrs?.alt ?? "")} /></div>
    case "noteEmbed": { const r = embedRef(n); return <IncludedNote key={key} noteId={r.noteId} snapshot={r.title} showTitle={r.showTitle} /> }
    case "linkCard": return <p key={key} className="rich__linkline">🔗 {String(n.attrs?.title || n.attrs?.url || "")}</p>
    default: return n.content ? <div key={key}>{kids()}</div> : null
  }
}

function inline(nodes: RichNode[] | undefined): ReactNode {
  return (nodes ?? []).map((n, i) => {
    if (n.type === "hardBreak") return <br key={i} />
    if (n.type !== "text") return null
    let el: ReactNode = n.text
    for (const m of n.marks ?? []) {
      if (m.type === "bold") el = <strong>{el}</strong>
      else if (m.type === "italic") el = <em>{el}</em>
      else if (m.type === "underline") el = <u>{el}</u>
      else if (m.type === "strike") el = <s>{el}</s>
      else if (m.type === "code") el = <code>{el}</code>
      else if (m.type === "textSize") el = <span className={`ts ts--${String(m.attrs?.size ?? "large")}`}>{el}</span>
      else if (m.type === "link") el = <span className="rich__link">{el}</span>
    }
    return <span key={i}>{el}</span>
  })
}
