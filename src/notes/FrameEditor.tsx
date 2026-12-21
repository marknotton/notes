import { useRef, useState } from "react"
import type { Attachment, Note, PictureFit, PictureFrame, PictureShape } from "../../shared/model"
import { useAttachmentUrl } from "../lib/attachments"
import { SHAPES, ShapeGlyph, pictureVars, pictureView, shapeRatio, usePictureDefaults } from "./pictureOptions"

// ── Frame a picture for its card ──────────────────────────────────────────────
// Left: the card's picture window. The bright part is what the card shows and
// the dim picture around it is what's cropped away. Drag to move, scroll to zoom.
// Right: this card's shape and fit, and the position controls.

const NONE: PictureFrame = { x: 0, y: 0, zoom: 1, rotate: 0 }
const same = (a: PictureFrame, b: PictureFrame) => a.x === b.x && a.y === b.y && a.zoom === b.zoom && a.rotate === b.rotate

export interface ViewChoice {
  pictureShape: PictureShape | null, pictureFit: PictureFit | null
  pictureShapeOpen: PictureShape | null, pictureFitOpen: PictureFit | null
  pictureShapeInjected: PictureShape | null, pictureFitInjected: PictureFit | null
  pictureHiddenInjected: boolean | null
}
export interface Frames { frame?: PictureFrame, frameOpen?: PictureFrame, frameInjected?: PictureFrame }

type Tab = "card" | "open" | "injected"
const TABS: { id: Tab, label: string, shown: string }[] = [
  { id: "card", label: "List", shown: "picture on the card" },
  { id: "open", label: "Full", shown: "picture when the note is open" },
  { id: "injected", label: "Injected", shown: "picture when the note is included in another note" }
]

/**
 * One view's styling. "own" is the tick box turned off: the view has its own shape, fit and position.
 * Otherwise it follows the main styling: the List view follows your defaults in Settings, and the
 * Full and Injected views follow the List view. A null shape or fit means "the default".
 */
interface Side { own: boolean, shape: PictureShape | null, fit: PictureFit | null, frame: PictureFrame }

interface Props {
  att: Attachment
  note: Note
  onDone: (frames: Frames, view: ViewChoice) => void
  onView: (v: ViewChoice) => void
  onReplace: (id: string, file: File) => Promise<void>
  onCancel: () => void
}

/** How wide a picture is when the note is open (or included), for the window's shape */
const OPEN_WIDTH = 640

export function FrameEditor({ att, note, onDone, onView, onReplace, onCancel }: Props) {
  const defaults = usePictureDefaults()
  const { url } = useAttachmentUrl(att)
  const [tab, setTab] = useState<Tab>("card")
  const [card, setCard] = useState<Side>({ own: note.pictureShape != null || note.pictureFit != null || !!att.frame, shape: note.pictureShape ?? null, fit: note.pictureFit ?? null, frame: att.frame ?? NONE })
  const [open, setOpen] = useState<Side>({ own: note.pictureShapeOpen != null || note.pictureFitOpen != null || !!att.frameOpen, shape: note.pictureShapeOpen ?? null, fit: note.pictureFitOpen ?? null, frame: att.frameOpen ?? att.frame ?? NONE })
  const [inj, setInj] = useState<Side>({ own: note.pictureShapeInjected != null || note.pictureFitInjected != null || !!att.frameInjected, shape: note.pictureShapeInjected ?? null, fit: note.pictureFitInjected ?? null, frame: att.frameInjected ?? att.frame ?? NONE })
  const [hidden, setHidden] = useState(!!note.pictureHiddenInjected)
  const [busy, setBusy] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number, y: number, fx: number, fy: number } | null>(null)

  // What each view shows, following the main styling where it isn't its own
  const cardView = card.own ? pictureView({ pictureShape: card.shape, pictureFit: card.fit }, defaults) : { shape: defaults.shape, fit: defaults.fit }
  const cardFrame = card.own ? card.frame : NONE
  const resolve = (t: Tab): { shape: PictureShape, fit: PictureFit, frame: PictureFrame } => {
    if (t === "card") return { ...cardView, frame: cardFrame }
    const s = t === "open" ? open : inj
    return s.own ? { shape: s.shape ?? cardView.shape, fit: s.fit ?? cardView.fit, frame: s.frame } : { ...cardView, frame: cardFrame }
  }
  const side = tab === "card" ? card : tab === "open" ? open : inj
  const setSide = tab === "card" ? setCard : tab === "open" ? setOpen : setInj
  const { shape, fit, frame: f } = resolve(tab)
  const editable = side.own && !(tab === "injected" && hidden)
  const match = shape === "match"
  // The window is as wide as the picture will be (a card's width, or the open note's) and as tall as its shape says
  const ratio = shapeRatio(shape, att)
  const winW = tab === "card" ? defaults.cardWidth : OPEN_WIDTH
  const winH = match ? Math.min(defaults.maxHeight, winW / ratio) : winW / ratio
  // Never wider than the screen, and on a phone no taller than about 40% of it so the controls stay in reach
  const scale = Math.min(Math.min(520, window.innerWidth - 32) / winW, (window.innerHeight * (window.innerWidth <= 760 ? 0.4 : 0.5)) / winH)
  const boxW = Math.round(winW * scale), boxH = Math.round(winH * scale)

  const set = (p: Partial<PictureFrame>) => setSide((cur) => ({ ...cur, frame: { ...cur.frame, ...p } }))
  const choose = (p: Partial<Pick<Side, "shape" | "fit">>) => setSide((cur) => ({ ...cur, ...p }))
  // Turning the tick off starts the view's own styling from what it shows now
  const toggleMain = (useMain: boolean) => setSide((cur) => (useMain ? { ...cur, own: false } : { own: true, shape: tab === "card" ? cur.shape : shape, fit: tab === "card" ? cur.fit : fit, frame: f }))
  const down = (e: React.PointerEvent) => { if (!editable) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, fx: f.x, fy: f.y } }
  const move = (e: React.PointerEvent) => {
    const d = drag.current, el = img.current
    if (!d || !el) return
    // The pan is a percentage of the picture's own size
    set({ x: d.fx + ((e.clientX - d.x) / el.offsetWidth) * 100, y: d.fy + ((e.clientY - d.y) / el.offsetHeight) * 100 })
  }
  const up = () => { drag.current = null }
  const wheel = (e: React.WheelEvent) => { if (editable) set({ zoom: Math.min(5, Math.max(0.3, f.zoom * Math.exp(-e.deltaY * 0.002))) }) }

  const choices = (): ViewChoice => ({
    pictureShape: card.own ? card.shape : null, pictureFit: card.own ? card.fit : null,
    pictureShapeOpen: open.own ? open.shape : null, pictureFitOpen: open.own ? open.fit : null,
    pictureShapeInjected: inj.own ? inj.shape : null, pictureFitInjected: inj.own ? inj.fit : null,
    pictureHiddenInjected: hidden || null
  })
  const frames = (): Frames => {
    const out: Frames = {}
    if (card.own && !same(card.frame, NONE)) out.frame = card.frame
    if (open.own && !same(open.frame, cardFrame)) out.frameOpen = open.frame
    if (inj.own && !same(inj.frame, cardFrame)) out.frameInjected = inj.frame
    return out
  }
  const replace = async (file: File) => {
    setBusy(true)
    // Keep the shape and fit chosen so far; the new picture starts unframed
    onView(choices())
    try { await onReplace(att.id, file) } finally { setBusy(false) }
  }

  const layer = (cls: string, ref?: React.Ref<HTMLImageElement>) => (
    <div className={`framer__layer ${cls}`} style={pictureVars(att, f, boxW / boxH, fit, match)}>
      {url && <img ref={ref} src={url} alt="" draggable={false} />}
    </div>
  )
  const tabInfo = TABS.find((t) => t.id === tab)!

  return (
    <div className="framer" data-fit={fit} role="dialog" aria-label="Style this picture">
      <div className="framer__main">
        <div className="framer__canvas">
          <div className={`framer__stage${tab === "injected" && hidden ? " is-off" : ""}`} style={{ width: boxW, height: boxH }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
            {layer("framer__ghost")}
            {layer("framer__lit", img)}
            <div className="framer__edge" aria-hidden><i /><i /><i /><i /><b className="framer__cross" /></div>
          </div>
          <p className="framer__hint">{tab === "injected" && hidden ? "The picture isn't shown when this note is included in another note." : `The bright window is the ${tabInfo.shown}.${editable ? " Drag to move, scroll to zoom." : ""}`}</p>
        </div>

        <aside className="framer__panel">
          <h3>Style this picture</h3>
          <div className="folder" role="tablist">
            {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </div>

          <div className="folder__sheet">
          {tab === "injected" && (
            <label className="framer__check">
              <input type="checkbox" className="checkbox" checked={!hidden} onChange={(e) => setHidden(!e.target.checked)} />
              Show the picture when this note is included
            </label>
          )}

          <label className="framer__check">
            <input type="checkbox" className="checkbox" checked={!side.own} disabled={tab === "injected" && hidden} onChange={(e) => toggleMain(e.target.checked)} />
            Use main image styling
          </label>
          <p className="text-3 framer__help">{tab === "card" ? "Follows your defaults in Settings › Cards and pictures. Untick to style this view on its own." : "Follows the List view. Untick to style this view on its own."}</p>

          <fieldset className="framer__fields" disabled={!editable}>
            <section>
              <h4>Shape</h4>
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
              <div className="segmented framer__tabs">
                <button aria-pressed={fit === "cover"} onClick={() => choose({ fit: "cover" })} title="Covers the window; the edges are cropped">Fill</button>
                <button aria-pressed={fit === "contain"} onClick={() => choose({ fit: "contain" })} title="Shows all of the picture, with space around it">Whole picture</button>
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
          </fieldset>
          </div>

          <p className="text-3 framer__help">Saved on this note. The position is for this picture; shape and fit are for every picture on the note.</p>
        </aside>
      </div>

      <div className="framer__acts">
        <button className="btn btn--secondary" disabled={busy} onClick={() => pick.current?.click()}>{busy ? "Replacing…" : "Replace picture"}</button>
        <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void replace(file) }} />
        <span className="spacer" />
        <button className="btn btn--secondary" onClick={onCancel}>Cancel</button>
        <button className="btn btn--primary" disabled={busy} onClick={() => onDone(frames(), choices())}>Use this</button>
      </div>
    </div>
  )
}
