import { useEffect, useState } from "react"
import type { Attachment, Note, PictureFrame } from "../../shared/model"
import { IconChevronRight, IconImage, IconX } from "../icons"
import { useAttachmentUrl } from "../lib/attachments"
import { FrameEditor } from "./FrameEditor"
import { pictureView, shapeRatio, usePictureDefaults } from "./pictureOptions"

/** The CSS variables a framed picture reads. Undefined when the picture hasn't been framed */
export const frameStyle = (f?: PictureFrame): React.CSSProperties | undefined =>
  f ? ({ "--fx": f.x, "--fy": f.y, "--fz": f.zoom, "--fr": `${f.rotate}deg` } as React.CSSProperties) : undefined

/** Lets the viewer frame a picture and set this card's picture shape and fit */
export interface Framing {
  onFrame: (id: string, frames: { frame?: PictureFrame, frameOpen?: PictureFrame }) => void
  onView: (p: Pick<Note, "pictureShape" | "pictureFit" | "pictureShapeOpen" | "pictureFitOpen">) => void
  /** Swaps a picture for another file, keeping its place in the note */
  onReplace: (id: string, file: File) => Promise<void>
}

// ── Pictures on a note ────────────────────────────────────────────────────────
// Cards show up to four at the top, edge to edge. The editor shows them all
// with a remove button; clicking one opens it full size.

function Picture({ att, view, shape, maxHeight, alone, onClick, children }: { att: Attachment, view: "card" | "open", shape: string, maxHeight: number, alone: boolean, onClick?: () => void, children?: React.ReactNode }) {
  const { url, failed } = useAttachmentUrl(att)
  const match = shape === "match"
  const ratio = shapeRatio(shape as never, att)
  const frame = view === "open" ? att.frameOpen ?? att.frame : att.frame
  // Open, a single picture keeps its shape but is never taller than 45% of the screen, so it stays the same shape as on the card
  const width = view === "open" && alone ? `min(100%, ${(ratio * 45).toFixed(2)}vh)` : undefined
  return (
    <figure className={`pic${frame ? " pic--framed" : ""}`} style={{ aspectRatio: String(ratio), maxHeight: match && view === "card" ? maxHeight : undefined, width, ...frameStyle(frame) }} onClick={onClick}>
      {url
        ? <img src={url} alt={att.name} loading="lazy" draggable={false} />
        : <span className="pic__placeholder" title={failed ? "Couldn't load this picture" : att.path ? "Loading…" : "Waiting to upload from another device"}><IconImage /></span>}
      {children}
    </figure>
  )
}

export function AttachmentStrip({ note, compact, onRemove, framing }: { note: Note, compact?: boolean, onRemove?: (id: string) => void, framing?: Framing }) {
  const [open, setOpen] = useState<number | null>(null)
  const defaults = usePictureDefaults()
  const view = compact ? "card" : "open"
  const card = pictureView(note, defaults)
  // Open, a note follows its card unless it has been given a shape or fit of its own
  const { shape, fit } = view === "open" ? { shape: note.pictureShapeOpen ?? card.shape, fit: note.pictureFitOpen ?? card.fit } : card
  const pics = note.attachments
  if (!pics.length) return null
  const shown = compact ? pics.slice(0, 4) : pics
  const extra = pics.length - shown.length
  return (
    <>
      <div className={`pics pics--${Math.min(shown.length, 4)}${compact ? " pics--card" : ""}`} data-fit={fit}>
        {shown.map((a, i) => (
          <Picture key={a.id} att={a} view={view} shape={shape} maxHeight={defaults.maxHeight} alone={shown.length === 1} onClick={compact ? undefined : () => setOpen(i)}>
            {onRemove && <button className="btn btn--icon btn--sm pic__remove" aria-label={`Remove ${a.name}`} title="Remove picture" onClick={(e) => { e.stopPropagation(); onRemove(a.id) }}><IconX /></button>}
            {compact && extra > 0 && i === shown.length - 1 && <span className="pic__more">+{extra}</span>}
          </Picture>
        ))}
      </div>
      {open !== null && <Lightbox pics={pics} start={open} onClose={() => setOpen(null)} framing={framing} note={note} />}
    </>
  )
}

/** Full-size viewer: arrow keys to move, Escape to close */
export function Lightbox({ pics, start, onClose, framing, note }: { pics: Attachment[], start: number, onClose: () => void, framing?: Framing, note?: Note }) {
  const [i, setI] = useState(start)
  const [framingNow, setFramingNow] = useState(false)
  const go = (d: number) => setI((x) => (x + d + pics.length) % pics.length)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (framingNow) return
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose() }
      if (e.key === "ArrowRight") go(1)
      if (e.key === "ArrowLeft") go(-1)
    }
    window.addEventListener("keydown", key, true)
    return () => window.removeEventListener("keydown", key, true)
  })
  if (framingNow && framing && note) {
    return (
      <div className="lightbox modal-backdrop">
        <FrameEditor key={pics[i].id} att={pics[i]} note={note} onView={framing.onView}
          onCancel={() => setFramingNow(false)} onReplace={framing.onReplace}
          onDone={(frames, v) => { framing.onView(v); framing.onFrame(pics[i].id, frames); setFramingNow(false) }} />
      </div>
    )
  }
  return (
    <div className="lightbox modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <LightboxImage key={pics[i].id} att={pics[i]} />
      <button className="btn btn--icon lightbox__close" aria-label="Close" onClick={onClose}><IconX /></button>
      {framing && <button className="btn btn--secondary lightbox__frame" onClick={() => setFramingNow(true)}>Style picture</button>}
      {pics.length > 1 && <>
        <button className="btn btn--icon lightbox__nav lightbox__nav--prev" aria-label="Previous picture" onClick={() => go(-1)}><IconChevronRight /></button>
        <button className="btn btn--icon lightbox__nav lightbox__nav--next" aria-label="Next picture" onClick={() => go(1)}><IconChevronRight /></button>
        <span className="lightbox__count">{i + 1} of {pics.length}</span>
      </>}
    </div>
  )
}

function LightboxImage({ att }: { att: Attachment }) {
  const { url } = useAttachmentUrl(att)
  return url ? <img className="lightbox__img" src={url} alt={att.name} /> : <span className="spinner" />
}
