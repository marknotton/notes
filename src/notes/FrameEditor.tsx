import { useRef, useState } from "react"
import type { Attachment, PictureFrame } from "../../shared/model"
import { PixelField } from "../components/SettingsDialog"
import { useAttachmentUrl } from "../lib/attachments"
import type { AppSettings } from "../lib/settings"
import { frameStyle } from "./AttachmentStrip"

// ── Frame a picture for its card ──────────────────────────────────────────────
// The bright window is what the card shows; the dim picture around it is what
// gets cropped away. Drag to move, scroll or use the slider to zoom, and turn it
// to straighten. The window has the card's shape, so what you see is what you get.

const NONE: PictureFrame = { x: 0, y: 0, zoom: 1, rotate: 0 }
const same = (a: PictureFrame, b: PictureFrame) => a.x === b.x && a.y === b.y && a.zoom === b.zoom && a.rotate === b.rotate

interface Props {
  att: Attachment
  settings: AppSettings
  update: (p: Partial<AppSettings>) => void
  onDone: (frame: PictureFrame | undefined) => void
  onCancel: () => void
}

export function FrameEditor({ att, settings: s, update, onDone, onCancel }: Props) {
  const { url } = useAttachmentUrl(att)
  const [f, setF] = useState<PictureFrame>(att.frame ?? NONE)
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number, y: number, fx: number, fy: number } | null>(null)

  // The window is as wide as a card and as tall as the picture height. With natural
  // height it follows the picture's own shape, up to that same height
  const cardW = s.cardWidth
  const natural = att.width && att.height ? att.width / att.height : cardW / s.pictureMaxHeight
  const h = s.pictureHeight === "fixed" ? s.pictureMaxHeight : Math.min(s.pictureMaxHeight, cardW / natural)
  const fit = Math.min(1, 640 / cardW, (window.innerHeight * 0.5) / h)
  const boxW = Math.round(cardW * fit), boxH = Math.round(h * fit)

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

  return (
    <div className="framer" role="dialog" aria-label="Frame this picture">
      <div className="framer__stage" style={{ width: boxW, height: boxH }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
        {layer("framer__ghost")}
        {layer("framer__lit", img)}
        <div className="framer__edge" aria-hidden>
          <i /><i /><i /><i />
          <b className="framer__cross" />
        </div>
      </div>
      <p className="framer__hint">The bright window is what your card shows. Drag to move, scroll to zoom.</p>

      <div className="framer__controls">
        <label>Zoom
          <input className="range" type="range" min={0.3} max={4} step={0.01} value={f.zoom} onChange={(e) => set({ zoom: Number(e.target.value) })} />
          <span className="text-3">{Math.round(f.zoom * 100)}%</span>
        </label>
        <label>Rotate
          <input className="range" type="range" min={-45} max={45} step={0.5} value={f.rotate} onChange={(e) => set({ rotate: Number(e.target.value) })} />
          <span className="text-3">{f.rotate}°</span>
        </label>
        <div className="framer__crop">
          <span>Shape</span>
          <div className="segmented">
            <button aria-pressed={s.pictureFit === "cover"} onClick={() => update({ pictureFit: "cover" })}>Fill</button>
            <button aria-pressed={s.pictureFit === "contain"} onClick={() => update({ pictureFit: "contain" })}>Whole picture</button>
          </div>
          <span>Height</span>
          <div className="segmented">
            <button aria-pressed={s.pictureHeight === "fixed"} onClick={() => update({ pictureHeight: "fixed" })}>Fixed</button>
            <button aria-pressed={s.pictureHeight === "natural"} onClick={() => update({ pictureHeight: "natural" })}>Natural</button>
          </div>
          <PixelField value={s.pictureMaxHeight} onCommit={(n) => update({ pictureMaxHeight: n })} />
        </div>
        <p className="text-3 framer__note">Shape and height apply to every card. The position is just for this picture.</p>
      </div>

      <div className="framer__acts">
        <button className="btn btn--ghost" disabled={same(f, NONE)} onClick={() => setF(NONE)}>Reset</button>
        <span className="spacer" />
        <button className="btn btn--secondary" onClick={onCancel}>Cancel</button>
        <button className="btn btn--primary" onClick={() => onDone(same(f, NONE) ? undefined : f)}>Use this</button>
      </div>
    </div>
  )
}
