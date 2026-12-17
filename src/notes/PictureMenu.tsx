import type { Note, PictureFit, PictureShape } from "../../shared/model"
import { SHAPES, ShapeGlyph, pictureView, type PictureDefaults } from "./pictureOptions"

/** The menu on a card's picture: this card's shape and fit, with a way back to the defaults */
export function PictureMenu({ note, defaults, onChange }: { note: Note, defaults: PictureDefaults, onChange: (p: { pictureShape?: PictureShape | null, pictureFit?: PictureFit | null }) => void }) {
  const { shape, fit } = pictureView(note, defaults)
  const custom = note.pictureShape != null || note.pictureFit != null
  return (
    <div className="picmenu">
      <div className="menu__label">This card's pictures</div>
      <div className="shapepick shapepick--menu">
        {SHAPES.map((s) => (
          <button key={s.id} aria-pressed={shape === s.id} onClick={() => onChange({ pictureShape: s.id === defaults.shape && note.pictureFit == null ? null : s.id })}><ShapeGlyph shape={s.id} /><span>{s.label}</span></button>
        ))}
      </div>
      <div className="segmented picmenu__fit">
        <button aria-pressed={fit === "cover"} onClick={() => onChange({ pictureFit: "cover" === defaults.fit ? null : "cover" })}>Fill</button>
        <button aria-pressed={fit === "contain"} onClick={() => onChange({ pictureFit: "contain" === defaults.fit ? null : "contain" })}>Whole picture</button>
      </div>
      {custom && <button className="menu__item" onClick={() => onChange({ pictureShape: null, pictureFit: null })}>Use my defaults</button>}
      <p className="menu__hint text-3">Open a picture and choose Frame for card to move, zoom or rotate it. Defaults for every card are in Settings.</p>
    </div>
  )
}
