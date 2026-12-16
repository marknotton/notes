import { useEffect, useState } from "react"
import type { Attachment, Note, PictureFrame } from "../../shared/model"
import { IconChevronRight, IconImage, IconX } from "../icons"
import { useAttachmentUrl } from "../lib/attachments"
import type { AppSettings } from "../lib/settings"
import { FrameEditor } from "./FrameEditor"

/** The CSS variables a framed picture reads. Undefined when the picture hasn't been framed */
export const frameStyle = (f?: PictureFrame): React.CSSProperties | undefined =>
  f ? ({ "--fx": f.x, "--fy": f.y, "--fz": f.zoom, "--fr": `${f.rotate}deg` } as React.CSSProperties) : undefined

/** Lets the viewer frame a picture: the picture options and where to save a frame */
export interface Framing { settings: AppSettings, update: (p: Partial<AppSettings>) => void, onFrame: (id: string, frame: PictureFrame | undefined) => void }

// ── Pictures on a note ────────────────────────────────────────────────────────
// Cards show up to four at the top, edge to edge. The editor shows them all
// with a remove button; clicking one opens it full size.

function Picture({ att, onClick, children }: { att: Attachment, onClick?: () => void, children?: React.ReactNode }) {
  const { url, failed } = useAttachmentUrl(att)
  const ratio = att.width && att.height ? `${att.width} / ${att.height}` : undefined
  return (
    <figure className={`pic${att.frame ? " pic--framed" : ""}`} style={{ aspectRatio: ratio, ...frameStyle(att.frame) }} onClick={onClick}>
      {url
        ? <img src={url} alt={att.name} loading="lazy" draggable={false} />
        : <span className="pic__placeholder" title={failed ? "Couldn't load this picture" : att.path ? "Loading…" : "Waiting to upload from another device"}><IconImage /></span>}
      {children}
    </figure>
  )
}

export function AttachmentStrip({ note, compact, onRemove, framing }: { note: Note, compact?: boolean, onRemove?: (id: string) => void, framing?: Framing }) {
  const [open, setOpen] = useState<number | null>(null)
  const pics = note.attachments
  if (!pics.length) return null
  const shown = compact ? pics.slice(0, 4) : pics
  const extra = pics.length - shown.length
  return (
    <>
      <div className={`pics pics--${Math.min(shown.length, 4)}${compact ? " pics--card" : ""}`}>
        {shown.map((a, i) => (
          <Picture key={a.id} att={a} onClick={compact ? undefined : () => setOpen(i)}>
            {onRemove && <button className="btn btn--icon btn--sm pic__remove" aria-label={`Remove ${a.name}`} title="Remove picture" onClick={(e) => { e.stopPropagation(); onRemove(a.id) }}><IconX /></button>}
            {compact && extra > 0 && i === shown.length - 1 && <span className="pic__more">+{extra}</span>}
          </Picture>
        ))}
      </div>
      {open !== null && <Lightbox pics={pics} start={open} onClose={() => setOpen(null)} framing={framing} />}
    </>
  )
}

/** Full-size viewer: arrow keys to move, Escape to close */
export function Lightbox({ pics, start, onClose, framing }: { pics: Attachment[], start: number, onClose: () => void, framing?: Framing }) {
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
  if (framingNow && framing) {
    return (
      <div className="lightbox modal-backdrop">
        <FrameEditor key={pics[i].id} att={pics[i]} settings={framing.settings} update={framing.update}
          onCancel={() => setFramingNow(false)} onDone={(f) => { framing.onFrame(pics[i].id, f); setFramingNow(false) }} />
      </div>
    )
  }
  return (
    <div className="lightbox modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <LightboxImage key={pics[i].id} att={pics[i]} />
      <button className="btn btn--icon lightbox__close" aria-label="Close" onClick={onClose}><IconX /></button>
      {framing && <button className="btn btn--secondary lightbox__frame" onClick={() => setFramingNow(true)}>Frame for card</button>}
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
