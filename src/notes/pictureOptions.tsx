import { createContext, useContext } from "react"
import type { CSSProperties } from "react"
import type { Attachment, Note, PictureFit, PictureFrame, PictureShape } from "../../shared/model"

// ── How pictures sit on a card ────────────────────────────────────────────────
// Each card crops its pictures to a shape (16:9 unless told otherwise) and either
// fills that shape or shows the whole picture inside it. "Match" skips the crop:
// the picture is as wide as the card and as tall as it needs to be.

export const SHAPES: { id: PictureShape, label: string, ratio: number | null }[] = [
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "1:1", label: "Square", ratio: 1 },
  { id: "21:9", label: "21:9", ratio: 21 / 9 },
  { id: "match", label: "Match picture", ratio: null }
]

export interface PictureDefaults { shape: PictureShape, fit: PictureFit, maxHeight: number, cardWidth: number }
export const PictureDefaultsContext = createContext<PictureDefaults>({ shape: "16:9", fit: "cover", maxHeight: 420, cardWidth: 260 })
export const usePictureDefaults = () => useContext(PictureDefaultsContext)

/** What a note's pictures use: its own choice, else the default */
export function pictureView(n: Pick<Note, "pictureShape" | "pictureFit">, d: PictureDefaults): { shape: PictureShape, fit: PictureFit } {
  return { shape: n.pictureShape ?? d.shape, fit: n.pictureFit ?? d.fit }
}

/** Where a picture is shown: on a card, in the open note, or inside another note that includes it */
export type PictureView = "card" | "open" | "injected"

/** The shape and fit for one view. The open and included views follow the card unless given their own */
export function viewStyle(n: Pick<Note, "pictureShape" | "pictureFit" | "pictureShapeOpen" | "pictureFitOpen" | "pictureShapeInjected" | "pictureFitInjected">, view: PictureView, d: PictureDefaults): { shape: PictureShape, fit: PictureFit } {
  const card = pictureView(n, d)
  if (view === "open") return { shape: n.pictureShapeOpen ?? card.shape, fit: n.pictureFitOpen ?? card.fit }
  if (view === "injected") return { shape: n.pictureShapeInjected ?? card.shape, fit: n.pictureFitInjected ?? card.fit }
  return card
}

/** The position for one view; the open and included views follow the card's unless given their own */
export function viewFrame(att: Pick<Attachment, "frame" | "frameOpen" | "frameInjected">, view: PictureView): PictureFrame | undefined {
  if (view === "open") return att.frameOpen ?? att.frame
  if (view === "injected") return att.frameInjected ?? att.frame
  return att.frame
}

/** width ÷ height for a shape, using the picture's own size for "match" */
export function shapeRatio(shape: PictureShape, own: { width?: number, height?: number }): number {
  return SHAPES.find((s) => s.id === shape)?.ratio ?? (own.width && own.height ? own.width / own.height : 16 / 9)
}

/** A small outline of a shape, for the buttons that pick one */
export function ShapeGlyph({ shape }: { shape: PictureShape }) {
  const r = SHAPES.find((s) => s.id === shape)?.ratio
  const w = r ? Math.min(22, 14 * r) : 22, h = r ? w / r : 14
  return <svg width="26" height="18" viewBox="0 0 26 18" aria-hidden><rect x={(26 - w) / 2} y={(18 - h) / 2} width={w} height={h} rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={r ? undefined : "3 2"} /></svg>
}

/**
 * The CSS variables that place a picture inside its window. The picture is sized
 * from its own shape and the window's (as a percentage of the window), so it
 * looks identical on a card, in an open note and in the styling window; moving,
 * zooming and turning are then applied on top. Without known dimensions it
 * falls back to the browser's own cover/contain.
 */
export function pictureVars(att: Pick<Attachment, "width" | "height">, frame: PictureFrame | undefined, windowRatio: number, fit: PictureFit, match: boolean): CSSProperties {
  let iw = 100, ih = 100
  if (att.width && att.height && !match) {
    const k = att.width / att.height / windowRatio
    if (fit === "cover") { iw = Math.max(100, 100 * k); ih = Math.max(100, 100 / k) } else { iw = Math.min(100, 100 * k); ih = Math.min(100, 100 / k) }
  }
  return { "--iw": iw, "--ih": ih, "--fx": frame?.x ?? 0, "--fy": frame?.y ?? 0, "--fz": frame?.zoom ?? 1, "--fr": `${frame?.rotate ?? 0}deg` } as CSSProperties
}
