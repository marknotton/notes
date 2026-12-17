import { useRef, useState } from "react"
import type { Attachment, Note, PictureFit, PictureFrame, PictureShape } from "../../shared/model"
import { useAttachmentUrl } from "../lib/attachments"
import { frameStyle } from "./AttachmentStrip"
import { SHAPES, ShapeGlyph, pictureView, shapeRatio, usePictureDefaults } from "./pictureOptions"

// ── Frame a picture for its card ──────────────────────────────────────────────
// Left: the card's picture window. The bright part is what the card shows and
// the dim picture around it is what's cropped away. Drag to move, scroll to zoom.
// Right: this card's shape and fit, and the position controls.

const NONE: PictureFrame = { x: 0, y: 0, zoom: 1, rotate: 0 }
const same = (a: PictureFrame, b: PictureFrame) => a.x === b.x && a.y === b.y && a.zoom === b.zoom && a.rotate === b.rotate

export interface ViewChoice { pictureShape: PictureShape | null, pictureFit: PictureFit | null, pictureShapeOpen: PictureShape | null, pictureFitOpen: PictureFit | null }
export interface Frames { frame?: PictureFrame, frameOpen?: PictureFrame }

/** One view's choices: null shape or fit means "use the default" */
interface Side { shape: PictureShape | null, fit: PictureFit | null, frame: PictureFrame }

interface Props {
  att: Attachment
  note: Note
  onDone: (frames: Frames, view: ViewChoice) => void
  onView: (v: ViewChoice) => void
  onReplace: (id: string, file: File) => Promise<void>
  onCancel: () => void
}

/** How wide a picture is when the note is open, for the window's shape */
const OPEN_WIDTH = 640

export function FrameEditor({ att, note, onDone, onView, onReplace, onCancel }: Props) {
  const defaults = usePictureDefaults()
  const { url } = useAttachmentUrl(att)
  const hadOpen = note.pictureShapeOpen != null || note.pictureFitOpen != null || !!att.frameOpen
  const [split, setSplit] = useState(hadOpen)
  const [tab, setTab] = useState<"card" | "open">("card")
  const [card, setCard] = useState<Side>({ shape: note.pictureShape ?? null, fit: note.pictureFit ?? null, frame: att.frame ?? NONE })
  const [open, setOpen] = useState<Side>({ shape: note.pictureShapeOpen ?? null, fit: note.pictureFitOpen ?? null, frame: att.frameOpen ?? att.frame ?? NONE })
  const [busy, setBusy] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number, y: number, fx: number, fy: number } | null>(null)

  const editingOpen = split && tab === "open"
  const side = editingOpen ? open : card
  const setSide = editingOpen ? setOpen : setCard
  const f = side.frame

  // The card's own shape and fit; the open view follows them unless it was given its own
  const cardView = pictureView({ pictureShape: card.shape, pictureFit: card.fit }, defaults)
  const { shape, fit } = editingOpen ? { shape: open.shape ?? cardView.shape, fit: open.fit ?? cardView.fit } : cardView
  const match = shape === "match"
  // The window is as wide as the picture will be (a card's width, or the open note's) and as tall as its shape says
  const ratio = shapeRatio(shape, att)
  const winW = editingOpen ? OPEN_WIDTH : defaults.cardWidth
  const winH = match ? Math.min(defaults.maxHeight, winW / ratio) : winW / ratio
  const scale = Math.min(520 / winW, (window.innerHeight * 0.5) / winH)
  const boxW = Math.round(winW * scale), boxH = Math.round(winH * scale)

  const set = (p: Partial<PictureFrame>) => setSide((cur) => ({ ...cur, frame: { ...cur.frame, ...p } }))
  const choose = (p: Partial<Pick<Side, "shape" | "fit">>) => setSide((cur) => ({ ...cur, ...p }))
  const down = (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, fx: f.x, fy: f.y } }
  const move = (e: React.PointerEvent) => {
    const d = drag.current, el = img.current
    if (!d || !el) return
    // The pan is a percentage of the picture's own size
    set({ x: d.fx + ((e.clientX - d.x) / el.offsetWidth) * 100, y: d.fy + ((e.clientY - d.y) / el.offsetHeight) * 100 })
  }
  const up = () => { drag.current = null }
  const wheel = (e: React.WheelEvent) => set({ zoom: Math.min(5, Math.max(0.3, f.zoom * Math.exp(-e.deltaY * 0.002))) })

  const choices = (): ViewChoice => ({ pictureShape: card.shape, pictureFit: card.fit, pictureShapeOpen: split ? open.shape : null, pictureFitOpen: split ? open.fit : null })
  const frames = (): Frames => {
    const out: Frames = {}
    if (!same(card.frame, NONE)) out.frame = card.frame
    if (split && !same(open.frame, card.frame)) out.frameOpen = open.frame
    return out
  }
  const replace = async (file: File) => {
    setBusy(true)
    // Keep the shape and fit chosen so far; the new picture starts unframed
    onView(choices())
    try { await onReplace(att.id, file) } finally { setBusy(false) }
  }

  const layer = (cls: string, ref?: React.Ref<HTMLImageElement>) => (
    <div className={`framer__layer ${cls} pic--framed`} style={frameStyle(f)}>
      {url && <img ref={ref} src={url} alt="" draggable={false} />}
    </div>
  )
  const usingDefaults = card.shape === null && card.fit === null && !split

  return (
    <div className="framer" data-fit={fit} role="dialog" aria-label="Style this picture">
      <div className="framer__main">
        <div className="framer__canvas">
          <div className="framer__stage" style={{ width: boxW, height: boxH }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
            {layer("framer__ghost")}
            {layer("framer__lit", img)}
            <div className="framer__edge" aria-hidden><i /><i /><i /><i /><b className="framer__cross" /></div>
          </div>
          <p className="framer__hint">The bright window is the {editingOpen ? "picture when the note is open" : split ? "card's picture" : "picture on the card and when the note is open"}. Drag to move, scroll to zoom.</p>
        </div>

        <aside className="framer__panel">
          <div className="framer__title">
            <h3>Style this picture</h3>
            <button className="btn btn--sm btn--secondary" disabled={busy} onClick={() => pick.current?.click()}>{busy ? "Replacing…" : "Replace picture"}</button>
            <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void replace(file) }} />
          </div>

          <section>
            <h4>Where it applies</h4>
            <div className="framer__fits">
              <button aria-pressed={!split} onClick={() => { setSplit(false); setTab("card") }}><strong>Same everywhere</strong><span>One layout, on the card and when the note is open</span></button>
              <button aria-pressed={split} onClick={() => setSplit(true)}><strong>Different when open</strong><span>Style the card and the open note separately</span></button>
            </div>
            {split && (
              <div className="segmented framer__tabs" role="tablist">
                <button role="tab" aria-pressed={tab === "card"} onClick={() => setTab("card")}>Card</button>
                <button role="tab" aria-pressed={tab === "open"} onClick={() => setTab("open")}>Open note</button>
              </div>
            )}
          </section>

          <section>
            <h4>Shape {editingOpen && !open.shape && <span className="text-3">same as card</span>}</h4>
            <div className="framer__shapes">
              {SHAPES.map((x) => (
                <button key={x.id} className="framer__shape" aria-pressed={shape === x.id} onClick={() => choose({ shape: x.id })} title={x.id === "match" ? "As wide as it is shown, as tall as the picture needs. Nothing is cropped" : `Crop to ${x.label}`}>
                  <ShapeGlyph shape={x.id} />
                  <span>{x.label}{x.id === defaults.shape ? " ·" : ""}</span>
                </button>
              ))}
            </div>
            <p className="text-3 framer__help">{match ? "As wide as the picture is shown and as tall as it needs to be." : `Cropped to ${shape}. A · marks your default.`}</p>
          </section>

          <section>
            <h4>Fit</h4>
            <div className="framer__fits">
              <button aria-pressed={fit === "cover"} onClick={() => choose({ fit: "cover" })}><strong>Fill</strong><span>Covers the window; the edges are cropped</span></button>
              <button aria-pressed={fit === "contain"} onClick={() => choose({ fit: "contain" })}><strong>Whole picture</strong><span>Shows all of it, with space around</span></button>
            </div>
          </section>

          <section>
            <h4>Position</h4>
            <label className="framer__slider">Zoom
              <input className="range" type="range" min={0.3} max={4} step={0.01} value={f.zoom} onChange={(e) => set({ zoom: Number(e.target.value) })} />
              <span className="text-3">{Math.round(f.zoom * 100)}%</span>
            </label>
            <label className="framer__slider">Rotate
              <input className="range" type="range" min={-45} max={45} step={0.5} value={f.rotate} onChange={(e) => set({ rotate: Number(e.target.value) })} />
              <span className="text-3">{f.rotate}°</span>
            </label>
            <div className="framer__quick">
              <button className="btn btn--sm btn--secondary" onClick={() => set({ x: 0, y: 0 })}>Centre</button>
              <button className="btn btn--sm btn--secondary" onClick={() => set({ rotate: 0 })}>Straighten</button>
              <button className="btn btn--sm btn--ghost" disabled={same(f, NONE)} onClick={() => setSide((cur) => ({ ...cur, frame: NONE }))}>Reset</button>
            </div>
          </section>

          <p className="text-3 framer__help">Saved on this note. The position is for this picture; shape and fit are for every picture on the note. Your defaults are in Settings › Cards and pictures.</p>
        </aside>
      </div>

      <div className="framer__acts">
        <button className="btn btn--ghost" disabled={usingDefaults} onClick={() => { setCard({ shape: null, fit: null, frame: card.frame }); setOpen({ shape: null, fit: null, frame: card.frame }); setSplit(false); setTab("card") }}>Use my defaults</button>
        <span className="spacer" />
        <button className="btn btn--secondary" onClick={onCancel}>Cancel</button>
        <button className="btn btn--primary" disabled={busy} onClick={() => onDone(frames(), choices())}>Use this</button>
      </div>
    </div>
  )
}
