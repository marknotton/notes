import { createContext, useContext, useMemo, useState, useSyncExternalStore } from "react"
import { Node } from "@tiptap/core"
import { NodeSelection } from "@tiptap/pm/state"
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react"
import { PLACEHOLDER, embedNode, embedRef, includedIds, reaches, resolveEmbed, whyNotIncludable } from "../../shared/embeds"
import { featuredPictures, liveItems, type Note } from "../../shared/model"
import { searchScore, searchTerms } from "../../shared/text"
import { IconAlert, IconArrowDown, IconArrowUp, IconExternal, IconGrip, IconInclude, IconTrash } from "../icons"
import { AttachmentStore } from "../lib/attachments"
import { Modal } from "../components/Dialogs"
import type { NoteStore } from "../lib/store/noteStore"
import { Picture } from "./AttachmentStrip"
import { usePictureDefaults, viewStyle } from "./pictureOptions"
import { Linkified, RichPreview } from "./RichPreview"

// ── Notes inside notes ────────────────────────────────────────────────────────
// A block in the text that shows another note, live. Only the note's id is kept
// here, so editing the source changes every note that includes it. It reads like
// part of the same page: the included text and pictures flow in with its title
// above, and a quiet link jumps to the source to edit it.

/** The notes open above this one, outermost first. Used to stop a note that includes itself */
export const EmbedTrail = createContext<string[]>([])
/** Opens a note by id (the editor saves and closes the current note first) */
export const EmbedOpen = createContext<((id: string) => void) | null>(null)

/** Reads the store behind the pictures, so an included note updates as its source changes */
function useStoreNotes() {
  const store = useContext(AttachmentStore)
  useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getSnapshot ?? noSnapshot)
  return store
}
const noSubscribe = () => () => {}
const empty: Note[] = []
const noSnapshot = () => empty

export function IncludedNote({ noteId, snapshot, showTitle, editing, onShowTitle, onSelect }: { noteId: string, snapshot?: string, showTitle: boolean, editing?: boolean, onShowTitle?: () => void, onSelect?: () => void }) {
  const store = useStoreNotes()
  const trail = useContext(EmbedTrail)
  const open = useContext(EmbedOpen)
  const defaults = usePictureDefaults()
  const r = resolveEmbed(noteId, trail, (id) => store?.get(id))

  if (r.kind !== "ok") {
    return (
      <div className="embed embed--missing" role="note">
        <IconAlert /> <span>{PLACEHOLDER[r.kind]}</span>
        {editing && snapshot && <span className="text-3"> ({snapshot})</span>}
      </div>
    )
  }
  const n = r.note
  const items = liveItems(n.items).filter((i) => i.text.trim() || i.description)
  const pics = featuredPictures(n)
  const style = viewStyle(n, "injected", defaults)
  // Its title, or failing that the name it goes by in the outline, so a note with a sidebar heading but no title still has one
  const title = n.title.trim() || n.outlineTitle?.trim() || ""
  const hasBody = !!n.body?.content?.some((c) => c.type !== "paragraph" || c.content?.length)
  return (
    <section className="embed" aria-label={n.title || "Included note"} onMouseDown={onSelect ? (e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).closest(".pics")) onSelect() } : undefined}
      // Double-clicking a word selects it. Double-clicking the title, a picture or empty space opens the note
      onDoubleClick={open ? (e) => { const t = e.target as HTMLElement; if (t === e.currentTarget || t.closest(".embed__title, .pics, .embed__empty")) { e.stopPropagation(); open(n.id) } } : undefined}>
      {onSelect && <button type="button" className="embed__grip" contentEditable={false} aria-label="Select this note to move or remove it" title="Select to move or remove" onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); onSelect() }}><IconGrip /></button>}
      {open && <button type="button" className="embed__open" contentEditable={false} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); open(n.id) }} title="Open this note to edit it"><IconExternal width={12} height={12} /> <span>Open note</span></button>}
      <EmbedTrail.Provider value={[...trail, n.id]}>
        {pics.length > 0 && !n.pictureHiddenInjected && (
          <div className="pics pics--1 pics--embed" data-fit={style.fit}>
            {pics.map((a) => <Picture key={a.id} att={a} view="injected" shape={style.shape} fit={style.fit} maxHeight={defaults.maxHeight} />)}
          </div>
        )}
        {showTitle && title && <div className="embed__title" role="heading" aria-level={1}>{title}</div>}
        {!showTitle && title && onShowTitle && <p className="embed__titlehint text-3" contentEditable={false}>Title hidden. <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onShowTitle}>Show “{title}”</button></p>}
        {hasBody && <RichPreview doc={n.body} maxBlocks={Infinity} pictures={n.attachments} varsOf={n.id} exact />}
        {items.length > 0 && (
          <div className="rich rich--preview">
            <ul className="rich__tasks">
              {items.map((i) => i.heading ? <li key={i.id} className="rich__heading">{i.text}</li> : i.description ? <li key={i.id} className="rich__desc" style={{ marginLeft: `${i.indent * 1.25}em` }}><RichPreview doc={i.description} maxBlocks={Infinity} pictures={n.attachments} varsOf={n.id} exact /></li> : <li key={i.id} className={i.done ? "is-done" : ""} style={{ marginLeft: `${i.indent * 1.25}em` }}><span className="rich__tick" aria-hidden>{i.done ? "☑" : "☐"}</span><div><Linkified text={i.text} /></div></li>)}
            </ul>
          </div>
        )}
        {!hasBody && !items.length && (!pics.length || !!n.pictureHiddenInjected) && <p className="embed__empty text-3">This note is empty.</p>}
      </EmbedTrail.Provider>
    </section>
  )
}

// ── The editor block ──

export const NoteEmbed = Node.create({
  name: "noteEmbed",
  group: "block",
  atom: true,
  // Not draggable: dragging would take over text selection. Use the move buttons instead
  draggable: false,
  selectable: true,
  addAttributes() {
    return { noteId: { default: "" }, title: { default: "" }, hideTitle: { default: false } }
  },
  parseHTML() {
    return [{ tag: "div[data-note-embed]", getAttrs: (el) => ({ noteId: (el as HTMLElement).dataset.noteEmbed, title: (el as HTMLElement).dataset.title ?? "", hideTitle: (el as HTMLElement).dataset.hideTitle === "true" }) }]
  },
  renderHTML({ node }) {
    return ["div", { "data-note-embed": node.attrs.noteId, "data-title": node.attrs.title, "data-hide-title": String(node.attrs.hideTitle) }]
  },
  addNodeView() {
    const make = ReactNodeViewRenderer(NoteEmbedView, {
      // The block looks after its own clicks, so text inside can be selected, copied and clicked like any other text
      stopEvent: () => true
    })
    return (props) => {
      const view = make(props)
      // Selecting text inside the block mustn't make the editor re-read (and lose) the selection
      const ignore = view.ignoreMutation?.bind(view)
      view.ignoreMutation = (m) => (m.type === "selection" ? true : ignore ? ignore(m) : true)
      return view
    }
  }
})

function NoteEmbedView({ node, selected, updateAttributes, deleteNode, editor, getPos }: NodeViewProps) {
  const open = useContext(EmbedOpen)
  const ref = embedRef({ type: "noteEmbed", attrs: node.attrs })

  const move = (dir: -1 | 1) => {
    const pos = getPos()
    if (typeof pos !== "number") return
    editor.chain().focus().command(({ tr, state, dispatch }) => {
      const size = node.nodeSize
      const near = dir === -1 ? state.doc.resolve(pos).nodeBefore : state.doc.resolve(pos + size).nodeAfter
      if (!near) return false
      if (dispatch) {
        const at = dir === -1 ? pos - near.nodeSize : pos + near.nodeSize
        tr.delete(pos, pos + size).insert(at, node).setSelection(NodeSelection.create(tr.doc, at))
      }
      return true
    }).run()
  }

  return (
    <NodeViewWrapper className={`embed-wrap${selected ? " is-selected" : ""}`}>
      <IncludedNote noteId={ref.noteId} snapshot={ref.title} showTitle={ref.showTitle} editing onShowTitle={() => updateAttributes({ hideTitle: false })} onSelect={() => { const pos = getPos(); if (typeof pos === "number") editor.chain().focus().setNodeSelection(pos).run() }} />
      {selected && (
        <div className="embed-bar" contentEditable={false} onMouseDown={(e) => e.preventDefault()}>
          <button type="button" aria-label="Move up" title="Move up" onClick={() => move(-1)}><IconArrowUp /></button>
          <button type="button" aria-label="Move down" title="Move down" onClick={() => move(1)}><IconArrowDown /></button>
          <span className="embed-bar__sep" />
          <button type="button" className={ref.showTitle ? "is-on" : ""} aria-pressed={ref.showTitle} onClick={() => updateAttributes({ hideTitle: ref.showTitle })}>Title</button>
          {open && <button type="button" onClick={() => open(ref.noteId)}>Open note</button>}
          <span className="embed-bar__sep" />
          <button type="button" aria-label="Remove from this note" title="Remove from this note (the note itself stays)" onClick={() => deleteNode()}><IconTrash /></button>
        </div>
      )}
    </NodeViewWrapper>
  )
}

// ── Choosing notes ──

const snippet = (n: Note) => {
  const t = n.bodyText.trim() || liveItems(n.items).map((i) => i.text).join(", ")
  return t.replace(/\s+/g, " ").slice(0, 90)
}

/** Pick notes to include, in the order they're ticked. Locked, encrypted and bank card notes aren't listed */
export function NotePicker({ store, hostId, already, onDone }: { store: NoteStore, hostId: string, already: string[], onDone: (picked: { id: string, title: string }[]) => void }) {
  const all = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [q, setQ] = useState("")
  const [picked, setPicked] = useState<string[]>([])
  const rows = useMemo(() => {
    const get = (id: string) => store.get(id)
    const terms = searchTerms(q)
    return all
      .filter((n) => n.id !== hostId && !whyNotIncludable(n) && !reaches(n.id, hostId, get))
      .map((n) => ({ n, score: searchScore(n, terms) }))
      .filter((r) => r.score)
      .sort((a, b) => b.score - a.score || b.n.updatedAt - a.n.updatedAt)
      .slice(0, 100)
      .map((r) => r.n)
  }, [all, q, hostId, store])
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const finish = () => onDone(picked.map((id) => ({ id, title: store.get(id)?.title ?? "" })))

  return (
    <Modal onCancel={() => onDone([])} wide className="embedpick">
      <h2 className="modal__title">Include notes</h2>
      <p className="modal__body">Each note is shown inside this one and stays up to date when you edit it. Tick them in the order you want them.</p>
      <input className="input" type="search" autoFocus placeholder="Search your notes" aria-label="Search your notes" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="embedpick__list" role="listbox" aria-multiselectable="true">
        {rows.map((n) => {
          const here = already.includes(n.id), at = picked.indexOf(n.id)
          return (
            <label key={n.id} className={`embedpick__row${here ? " is-here" : ""}`}>
              <input type="checkbox" className="checkbox" disabled={here} checked={at >= 0} onChange={() => toggle(n.id)} />
              <span className="embedpick__text">
                <strong>{n.title || n.outlineTitle?.trim() || "Untitled note"}</strong>
                <span className="text-3">{snippet(n) || (featuredPictures(n).length ? "Picture" : "Empty")}</span>
              </span>
              {here ? <span className="pill">Already here</span> : at >= 0 && <span className="pill pill--accent">{at + 1}</span>}
            </label>
          )
        })}
        {!rows.length && <p className="text-3 embedpick__none">{q ? `No notes match “${q}”.` : "There are no other notes to include yet."}</p>}
      </div>
      <p className="text-3 embedpick__hint">Locked, encrypted and bank card notes can't be included, so their text never ends up in another note.</p>
      <div className="modal__actions">
        <button type="button" className="btn btn--secondary" onClick={() => onDone([])}>Cancel</button>
        <button type="button" className="btn btn--primary" disabled={!picked.length} onClick={finish}><IconInclude /> Include {picked.length ? `${picked.length} note${picked.length === 1 ? "" : "s"}` : ""}</button>
      </div>
    </Modal>
  )
}

export { embedNode, includedIds }
