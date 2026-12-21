import type { CSSProperties } from "react"
import { backgroundCss, colourVar, isHex } from "../lib/backgrounds"
import { inkOf, type LabelStyle } from "../lib/labelStyles"
import type { AppSettings } from "../lib/settings"

// ── How the board looks while you're viewing a label ─────────────────────────

const SPACE = { compact: 0.7, comfortable: 1, spacious: 1.35 } as const

/**
 * Inline style for the board area: the label's colour as a soft wash, its background,
 * and its own card width, corners, text size and spacing (these are CSS variables, so
 * everything inside follows). Returns undefined for a label with no style.
 */
export function labelBoardStyle(style: LabelStyle | undefined, eff: AppSettings): CSSProperties | undefined {
  if (!style) return undefined
  const css: Record<string, string | number> = {}
  if (style.cardWidth !== undefined) css["--card-w"] = `${eff.cardWidth}px`
  if (style.radius !== undefined) css["--card-radius"] = `${eff.radius}px`
  if (style.fontScale !== undefined) {
    const f = eff.fontScale
    for (const [k, px] of Object.entries({ xs: 11, sm: 12.5, "": 14, md: 15.5, lg: 18, xl: 22 })) css[`--fs${k ? `-${k}` : ""}`] = `${px * f}px`
    css["--font-scale"] = f
  }
  if (style.density !== undefined) {
    const sp = SPACE[eff.density]
    css["--space"] = sp
    css["--gap"] = `${14 * sp}px`
    css["--pad"] = `${14 * sp}px`
  }
  if (style.colour) css["--label-ink"] = inkOf(style.colour)
  return Object.keys(css).length ? (css as CSSProperties) : undefined
}

/** The label's colour wash, background and picture as one stack of layers for the page behind everything, or null */
export function labelBackdropStyle(style: LabelStyle | undefined, image: string | null): CSSProperties | null {
  if (!style) return null
  const css: Record<string, string> = {}
  const layers: string[] = [], sizes: string[] = [], positions: string[] = [], attach: string[] = [], repeats: string[] = []
  const add = (img: string, size = "100% 100%", pos = "0 0", at = "scroll", repeat = "no-repeat") => { layers.push(img); sizes.push(size); positions.push(pos); attach.push(at); repeats.push(repeat) }
  if (style.colour) {
    const c = isHex(style.colour) ? style.colour : colourVar(style.colour)
    const wash = `color-mix(in srgb, ${c} ${isHex(style.colour) ? 14 : 38}%, transparent)`
    add(`linear-gradient(${wash}, ${wash})`)
  }
  if (image && style.image) {
    // A picture sits behind a veil so the notes stay easy to read on any picture
    add("linear-gradient(color-mix(in srgb, var(--bg) 58%, transparent), color-mix(in srgb, var(--bg) 58%, transparent))", "100% 100%", "0 0", "fixed")
    add(`url("${image.replace(/"/g, "%22")}")`, "cover", "center", "fixed")
  } else if (style.background) {
    const b = backgroundCss(style.background)
    if (b.backgroundImage) add(b.backgroundImage, b.backgroundSize ?? "100% 100%", "0 0", "scroll", b.backgroundSize ? "repeat" : "no-repeat")
  }
  if (layers.length) {
    css.backgroundImage = layers.join(", ")
    css.backgroundSize = sizes.join(", ")
    css.backgroundPosition = positions.join(", ")
    css.backgroundAttachment = attach.join(", ")
    css.backgroundRepeat = repeats.join(", ")
  }
  return layers.length ? (css as CSSProperties) : null
}
