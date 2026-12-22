import { useMemo, type ReactNode } from "react"
import type { Attachment, RichNode } from "../../shared/model"
import { InlinePicture } from "./NoteImage"
import { dashesToRules } from "../../shared/structure"
import { embedRef } from "../../shared/embeds"
import { safeHref, splitLinks } from "../../shared/links"
import { openExternal } from "../lib/platform"
import { EmbedTrail, IncludedNote } from "./NoteEmbed"
import { VarScope, VarText } from "./Variable"
import { collectDefs, evaluateAll } from "../../shared/variables"
import { liveFor, useLiveVersion } from "../lib/variables/engine"

// ── Read-only rich text for cards ─────────────────────────────────────────────
// Turns Tiptap JSON into plain React elements (text is escaped by React).
// Stops after `maxBlocks` top-level blocks to keep cards light.

export function RichPreview({ doc: raw, maxBlocks = 12, pictures = [], hostId, exact, varsOf }: { doc: RichNode | null, maxBlocks?: number, pictures?: Attachment[], hostId?: string, exact?: boolean, varsOf?: string }) {
  const doc = dashesToRules(raw) ?? null
  // Variables read their live answer from this device, else the value saved with the note
  const noteId = hostId ?? varsOf ?? ""
  const lv = useLiveVersion()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scope = useMemo(() => evaluateAll(collectDefs(doc), liveFor(noteId)), [doc, noteId, lv])
  if (!doc?.content?.length) return null
  const view = <VarScope.Provider value={scope}><div className="rich rich--preview">{doc.content.slice(0, maxBlocks).map((n, i) => block(n, i, pictures, exact))}</div></VarScope.Provider>
  // The note this text belongs to, so a note that includes itself is stopped
  return hostId ? <EmbedTrail.Provider value={[hostId]}>{view}</EmbedTrail.Provider> : view
}

function block(n: RichNode, key: number | string, pictures: Attachment[], exact?: boolean): ReactNode {
  const kids = () => n.content?.map((c, i) => block(c, i, pictures, exact))
  switch (n.type) {
    // An empty paragraph is a blank line. Cards let it collapse; an included note keeps it, as the note itself does
    case "paragraph": return <p key={key}>{n.content?.length || !exact ? inline(n.content) : <br />}</p>
    case "heading": { const H = (`h${Math.min(3, Number(n.attrs?.level ?? 1))}`) as "h1"; return <H key={key}>{inline(n.content)}</H> }
    case "bulletList": return <ul key={key}>{kids()}</ul>
    case "orderedList": return <ol key={key} start={Number(n.attrs?.start ?? 1)}>{kids()}</ol>
    case "listItem": return <li key={key}>{kids()}</li>
    case "taskList": return <ul key={key} className="rich__tasks">{kids()}</ul>
    case "taskItem": return <li key={key} className={n.attrs?.checked ? "is-done" : ""}><span className="rich__tick" aria-hidden>{n.attrs?.checked ? "☑" : "☐"}</span><div>{kids()}</div></li>
    case "box": return <div key={key} className="rich-box">{kids()}</div>
    case "blockquote": return <blockquote key={key}>{kids()}</blockquote>
    case "codeBlock": return <pre key={key}><code>{inline(n.content)}</code></pre>
    case "horizontalRule": return <hr key={key} />
    case "noteImage": return <div key={key} className={`noteimg-wrap noteimg-wrap--preview noteimg-wrap--${String(n.attrs?.align ?? "center")}`}><InlinePicture att={pictures.find((a) => a.id === n.attrs?.attachmentId)} width={Number(n.attrs?.width ?? 100)} align={String(n.attrs?.align ?? "center")} alt={String(n.attrs?.alt ?? "")} /></div>
    case "noteEmbed": { const r = embedRef(n); return <IncludedNote key={key} noteId={r.noteId} snapshot={r.title} showTitle={r.showTitle} /> }
    case "linkCard": { const href = safeHref(n.attrs?.url); const label = String(n.attrs?.title || n.attrs?.url || ""); return <p key={key} className="rich__linkline">🔗 {href ? <Anchor href={href}>{label}</Anchor> : label}</p> }
    default: return n.content ? <div key={key}>{kids()}</div> : null
  }
}

/** A link in read-only text: opens outside the app and never also opens the card it sits in */
function Anchor({ href, children }: { href: string, children: ReactNode }) {
  return (
    <a className="rich__link" href={href} target="_blank" rel="noopener noreferrer nofollow" title={href}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); void openExternal(href) }}
      onKeyDown={(e) => { if (e.key === "Enter") e.stopPropagation() }}>{children}</a>
  )
}

/** Plain text (checklist items, say) with its web addresses and emails made clickable */
export function Linkified({ text }: { text: string }) {
  return <>{splitLinks(text).map((r, i) => r.href ? <Anchor key={i} href={r.href}>{r.text}</Anchor> : r.text)}</>
}

function inline(nodes: RichNode[] | undefined): ReactNode {
  return (nodes ?? []).map((n, i) => {
    if (n.type === "hardBreak") return <br key={i} />
    if (n.type === "variable") return <VarText key={i} node={n} />
    if (n.type !== "text") return null
    const marks = n.marks ?? []
    const linkMark = marks.find((m) => m.type === "link")
    const plainCode = marks.some((m) => m.type === "code")
    // Marked links use their address; bare addresses in ordinary text are found here
    const runs: { text: string, href?: string }[] = linkMark
      ? [{ text: n.text ?? "", href: safeHref(linkMark.attrs?.href) ?? undefined }]
      : plainCode ? [{ text: n.text ?? "" }] : splitLinks(n.text ?? "")
    return runs.map((run, j) => {
      let el: ReactNode = run.text
      for (const m of marks) {
        if (m.type === "bold") el = <strong>{el}</strong>
        else if (m.type === "italic") el = <em>{el}</em>
        else if (m.type === "underline") el = <u>{el}</u>
        else if (m.type === "strike") el = <s>{el}</s>
        else if (m.type === "code") el = <code>{el}</code>
        else if (m.type === "textSize") el = <span className={`ts ts--${String(m.attrs?.size ?? "large")}`}>{el}</span>
      }
      if (run.href) el = <Anchor href={run.href}>{el}</Anchor>
      else if (linkMark) el = <span className="rich__link">{el}</span>
      return <span key={`${i}-${j}`}>{el}</span>
    })
  })
}
