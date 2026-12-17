import { createContext, useContext, useRef } from "react"
import { Node, mergeAttributes } from "@tiptap/core"
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react"
import type { Attachment } from "../../shared/model"
import { IconImage, IconTrash } from "../icons"
import { useAttachmentUrl } from "../lib/attachments"

// ── Pictures inside a note's text ─────────────────────────────────────────────
// A block in the document that points at a picture saved with the note (the same
// storage as the card's picture). It has a width, as a percentage of the text,
// and an alignment. Drag it to move it; drag its right edge or use the buttons
// to resize. Narrow screens always show it full width.

export type ImageAlign = "left" | "center" | "right"
export const WIDTHS = [25, 50, 75, 100] as const

/** Where the editor and the card previews find the pictures a note holds */
export const InlinePictures = createContext<Attachment[]>([])

export const NoteImage = Node.create({
  name: "noteImage",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      attachmentId: { default: "" },
      alt: { default: "" },
      width: { default: 100 },
      align: { default: "center" }
    }
  },
  parseHTML() { return [{ tag: "figure[data-note-image]", getAttrs: (el) => ({ attachmentId: (el as HTMLElement).dataset.noteImage, alt: (el as HTMLElement).dataset.alt ?? "", width: Number((el as HTMLElement).dataset.width) || 100, align: (el as HTMLElement).dataset.align || "center" }) }] },
  renderHTML({ node, HTMLAttributes }) {
    return ["figure", mergeAttributes(HTMLAttributes, { "data-note-image": node.attrs.attachmentId, "data-alt": node.attrs.alt, "data-width": node.attrs.width, "data-align": node.attrs.align })]
  },
  addNodeView() { return ReactNodeViewRenderer(NoteImageView) }
})

/** The picture itself, shared by the editor and the card previews */
export function InlinePicture({ att, width, align, alt }: { att: Attachment | undefined, width: number, align: string, alt?: string }) {
  const { url, failed } = useAttachmentUrl(att ?? { id: "", name: "", mime: "", size: 0, path: null })
  return (
    <figure className={`noteimg noteimg--${align}`} style={{ "--w": `${width}%` } as React.CSSProperties}>
      {url
        ? <img src={url} alt={alt || att?.name || ""} loading="lazy" draggable={false} />
        : <span className="noteimg__missing" title={!att ? "This picture is no longer on the note" : failed ? "Couldn't load this picture" : "Loading…"}><IconImage /></span>}
    </figure>
  )
}

function NoteImageView({ node, selected, updateAttributes, deleteNode, editor }: NodeViewProps) {
  const pictures = useContext(InlinePictures)
  const att = pictures.find((a) => a.id === node.attrs.attachmentId)
  const width = Number(node.attrs.width) || 100
  const align = String(node.attrs.align || "center")
  const box = useRef<HTMLDivElement>(null)
  const editable = editor.isEditable

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation()
    const parent = box.current?.parentElement
    if (!parent) return
    const left = box.current!.getBoundingClientRect().left, full = parent.getBoundingClientRect().width
    const move = (ev: PointerEvent) => updateAttributes({ width: Math.round(Math.min(100, Math.max(10, ((ev.clientX - left) / full) * 100))) })
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up) }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  return (
    <NodeViewWrapper className={`noteimg-wrap noteimg-wrap--${align}${selected ? " is-selected" : ""}`} data-drag-handle>
      <div ref={box} className="noteimg-box" style={{ width: `${width}%` }}>
        <InlinePicture att={att} width={100} align="center" alt={String(node.attrs.alt)} />
        {editable && selected && (
          <>
            <div className="noteimg-bar" contentEditable={false} onMouseDown={(e) => e.preventDefault()}>
              {WIDTHS.map((w) => <button key={w} type="button" className={width === w ? "is-on" : ""} onClick={() => updateAttributes({ width: w })}>{w}%</button>)}
              <span className="noteimg-bar__sep" />
              {(["left", "center", "right"] as const).map((a) => <button key={a} type="button" className={align === a ? "is-on" : ""} onClick={() => updateAttributes({ align: a })}>{a[0].toUpperCase() + a.slice(1)}</button>)}
              <span className="noteimg-bar__sep" />
              <button type="button" aria-label="Remove picture" title="Remove picture (⌘Z brings it back)" onClick={() => deleteNode()}><IconTrash /></button>
            </div>
            <span className="noteimg-grip" role="separator" aria-label="Drag to resize" onPointerDown={startResize} />
          </>
        )}
      </div>
    </NodeViewWrapper>
  )
}
