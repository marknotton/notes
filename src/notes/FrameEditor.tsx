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

export interface ViewChoice { pictureShape: PictureShape | null, pictureFit: PictureFit | null }

interface Props {
  att: Attachment
  note: Note
  onDone: (frame: PictureFrame | undefined, view: ViewChoice) => void
  onView: (v: ViewChoice) => void
  onCancel: () => void
}

export function FrameEditor({ att, note, onDone, onCancel }: Props) {
  const defaults = usePictureDefaults()
  const { url } = useAttachmentUrl(att)
  const [f, setF] = useState<PictureFrame>(att.frame ?? NONE)
  const [shapeChoice, setShape] = useState<PictureShape | null>(note.pictureShape ?? null)
  const [fitChoice, setFit] = useState<PictureFit | null>(note.pictureFit ?? null)
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number, y: number, fx: number, fy: number } | null>(null)

  const { shape, fit } = pictureView({ pictureShape: shapeChoice, pictureFit: fitChoice }, defaults)
  const match = shape === "match"
  // The window is a card's width wide; its height follows the shape (capped when matching a tall picture)
  const ratio = shapeRatio(shape, att)
  const cardH = match ? Math.min(defaults.maxHeight, defaults.cardWidth / ratio) : defaults.cardWidth / ratio
  const scale = Math.min(520 / defaults.cardWidth, (window.innerHeight * 0.5) / cardH)
  const boxW = Math.round(defaults.cardWidth * scale), boxH = Math.round(cardH * scale)

  const set = (p: Partial<PictureFrame>) => setF((cur) => ({ ...cur, ...p }))
  const down = (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, fx: f.x, fy: f.y } }
  const move = (e: React.PointerEvent) => {
    const d = drag.current, el = img.current
    if (!d || !el) return
    // The pan is a percentage of the picture's own size
    set({ x: d.fx + ((e.clientX - d.x) / el.offsetWidth) * 100, y: d.fy + ((e.clientY - d.y) / el.offsetHeight) * 100 })
  }
  const up = () => { drag.current = null }
  const wheel = (e: React.WheelEvent) => set({ zoom: Math.min(5, Math.max(0.3, f.zoom * Math.exp(-e.deltaY * 0.002))) })

  const layer = (cls: string, ref?: React.Ref<HTMLImageElement>) => (
    <div className={`framer__layer ${cls} pic--framed`} style={frameStyle(f)}>
      {url && <img ref={ref} src={url} alt="" draggable={false} />}
    </div>
  )
  const usingDefaults = shapeChoice === null && fitChoice === null

  return (
    <div className="framer" data-fit={fit} role="dialog" aria-label="Frame this picture">
      <div className="framer__main">
        <div className="framer__canvas">
          <div className="framer__stage" style={{ width: boxW, height: boxH }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
            {layer("framer__ghost")}
            {layer("framer__lit", img)}
            <div className="framer__edge" aria-hidden><i /><i /><i /><i /><b className="framer__cross" /></div>
          </div>
          <p className="framer__hint">The bright window is your card's picture. Drag to move, scroll to zoom.</p>
        </div>

        <aside className="framer__panel">
          <h3>Frame this picture</h3>

          <section>
            <h4>Shape <span className="text-3">for this card</span></h4>
            <div className="framer__shapes">
              {SHAPES.map((s) => (
                <button key={s.id} className="framer__shape" aria-pressed={shape === s.id} onClick={() => setShape(s.id === defaults.shape && fitChoice === null ? null : s.id)} title={s.id === "match" ? "As wide as the card, as tall as the picture needs. Nothing is cropped" : `Crop to ${s.label}`}>
                  <ShapeGlyph shape={s.id} />
                  <span>{s.label}{s.id === defaults.shape ? " ·" : ""}</span>
                </button>
              ))}
            </div>
            <p className="text-3 framer__help">{match ? "The picture is as wide as the card and as tall as it needs to be." : `Cropped to ${shape}. A · marks your default.`}</p>
          </section>

          <section>
            <h4>Fit</h4>
            <div className="framer__fits">
              <button aria-pressed={fit === "cover"} onClick={() => setFit("cover")}><strong>Fill</strong><span>Covers the window; the edges are cropped</span></button>
              <button aria-pressed={fit === "contain"} onClick={() => setFit("contain")}><strong>Whole picture</strong><span>Shows all of it, with space around</span></button>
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
              <button className="btn btn--sm btn--ghost" disabled={same(f, NONE)} onClick={() => setF(NONE)}>Reset</button>
            </div>
          </section>

          <p className="text-3 framer__help">The shape and fit are saved on this card. Your defaults for every card are in Settings › Cards and pictures.</p>
        </aside>
      </div>

      <div className="framer__acts">
        <button className="btn btn--ghost" disabled={usingDefaults} onClick={() => { setShape(null); setFit(null) }}>Use my defaults</button>
        <span className="spacer" />
        <button className="btn btn--secondary" onClick={onCancel}>Cancel</button>
        <button className="btn btn--primary" onClick={() => onDone(same(f, NONE) ? undefined : f, { pictureShape: shapeChoice, pictureFit: fitChoice })}>Use this</button>
      </div>
    </div>
  )
}
