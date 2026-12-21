import { NOTE_COLOURS, colourVar, isHex } from "./backgrounds"
import { type AppSettings, type Density, type Layout } from "./settings"
import type { PictureFit, PictureShape } from "../../shared/model"

// ── Label styles ──────────────────────────────────────────────────────────────
// Each label can have its own look: a colour, an icon, a background (built in
// or your own picture) and its own cards and pictures settings. Anything left
// out follows the app's settings. Styles belong to you, so they follow you to
// your other devices (users/{uid}/private/labelStyles) but are never shared.

export interface LabelStyle {
  /** An icon name from the label icon set */
  icon?: string
  /** A note colour name or #rrggbb */
  colour?: string
  /** A pattern or gradient id from backgrounds.ts */
  background?: string
  /** The id of an uploaded picture used as the background */
  image?: string
  /** Light or dark while you view this label, whatever the app is set to */
  mode?: "light" | "dark"
  layout?: Layout
  cardWidth?: number
  density?: Density
  radius?: number
  fontScale?: number
  showCardMeta?: boolean
  pictureShape?: PictureShape
  pictureFit?: PictureFit
  pictureMaxHeight?: number
  /** When this style was last changed (ms). The newest edit wins when devices disagree */
  at: number
}

export type LabelStyles = Record<string, LabelStyle>

export const APPEARANCE_KEYS = ["icon", "colour", "background", "image", "mode"] as const
export const LAYOUT_KEYS = ["layout", "cardWidth", "density", "radius", "fontScale", "showCardMeta", "pictureShape", "pictureFit", "pictureMaxHeight"] as const
export type LabelSection = "appearance" | "layout" | "all"

const SHAPES = ["16:9", "4:3", "3:2", "1:1", "21:9", "match"]
const num = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined)
const pick = <T extends string>(v: unknown, allowed: readonly string[]): T | undefined => (typeof v === "string" && allowed.includes(v) ? (v as T) : undefined)
const id = (v: unknown) => (typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : undefined)

/** Accepts anything (an old copy, a hand edit) and returns a valid style, or null when it's unusable */
export function sanitiseStyle(raw: unknown): LabelStyle | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const s: LabelStyle = { at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0 }
  const set = <K extends keyof LabelStyle>(k: K, v: LabelStyle[K] | undefined) => { if (v !== undefined) s[k] = v }
  set("icon", id(r.icon))
  set("colour", typeof r.colour === "string" && (isHex(r.colour) || (NOTE_COLOURS as readonly string[]).includes(r.colour)) && r.colour !== "default" ? r.colour : undefined)
  set("background", id(r.background))
  set("image", id(r.image))
  set("mode", pick<"light" | "dark">(r.mode, ["light", "dark"]))
  set("layout", pick<Layout>(r.layout, ["masonry", "grid", "list"]))
  set("cardWidth", num(r.cardWidth, 180, 420))
  set("density", pick<Density>(r.density, ["compact", "comfortable", "spacious"]))
  set("radius", num(r.radius, 0, 28))
  set("fontScale", num(r.fontScale, 0.85, 1.3))
  set("showCardMeta", typeof r.showCardMeta === "boolean" ? r.showCardMeta : undefined)
  set("pictureShape", pick<PictureShape>(r.pictureShape, SHAPES))
  set("pictureFit", pick<PictureFit>(r.pictureFit, ["cover", "contain"]))
  set("pictureMaxHeight", num(r.pictureMaxHeight, 60, 600))
  return s
}

export function sanitiseStyles(raw: unknown): LabelStyles {
  const out: LabelStyles = {}
  if (!raw || typeof raw !== "object") return out
  for (const [label, v] of Object.entries(raw as Record<string, unknown>)) {
    const s = sanitiseStyle(v)
    if (s && label.trim()) out[label] = s
  }
  return out
}

const has = (s: LabelStyle | undefined, keys: readonly (keyof LabelStyle)[]) => !!s && keys.some((k) => s[k] !== undefined)
export const hasAppearance = (s?: LabelStyle) => has(s, APPEARANCE_KEYS)
export const hasLayout = (s?: LabelStyle) => has(s, LAYOUT_KEYS)
export const isStyled = (s?: LabelStyle) => hasAppearance(s) || hasLayout(s)

/** A style with the chosen section put back to the default (the stamp is kept, so the reset syncs) */
export function resetStyle(s: LabelStyle | undefined, section: LabelSection, at = Date.now()): LabelStyle {
  const next: LabelStyle = { ...(s ?? { at }), at }
  const drop = section === "appearance" ? APPEARANCE_KEYS : section === "layout" ? LAYOUT_KEYS : [...APPEARANCE_KEYS, ...LAYOUT_KEYS]
  for (const k of drop) delete next[k]
  return next
}

/**
 * Merges two copies of everyone's styles, label by label, the newest edit winning. A reset keeps its
 * (now empty) style so another device learns about it; those are tidied away once they're old.
 */
export function mergeStyles(a: LabelStyles, b: LabelStyles, now = Date.now(), keepEmptyFor = 30 * 86_400_000): LabelStyles {
  const out: LabelStyles = {}
  for (const label of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[label], y = b[label]
    const win = !x ? y : !y ? x : y.at > x.at ? y : x
    if (isStyled(win) || now - win.at < keepEmptyFor) out[label] = win
  }
  return out
}

/** Moves a label's style to its new name (a rename), leaving a stamped empty one behind so other devices follow */
export function renameStyle(styles: LabelStyles, from: string, to: string, at = Date.now()): LabelStyles {
  const s = styles[from]
  if (!s || from === to) return styles
  const next = { ...styles, [from]: resetStyle(s, "all", at) }
  if (!isStyled(styles[to]) && isStyled(s)) next[to] = { ...s, at }
  return next
}

/** The app's settings with this label's own choices laid over them */
export function effectiveSettings(settings: AppSettings, s: LabelStyle | undefined): AppSettings {
  if (!s || !hasLayout(s)) return settings
  const out: AppSettings = { ...settings }
  for (const k of LAYOUT_KEYS) if (s[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = s[k]
  return out
}

/** Which of the layout settings differ from the app's, so the dialog can say "Changed" */
export const layoutPatch = (patch: Partial<AppSettings>): Partial<LabelStyle> => {
  const out: Record<string, unknown> = {}
  for (const k of LAYOUT_KEYS) if (k in patch) out[k] = (patch as Record<string, unknown>)[k]
  return out as Partial<LabelStyle>
}

/** A label's colour as ink that reads on the page: pastel note colours are mixed towards the text colour */
export const inkOf = (c: string) => (isHex(c) ? c : `color-mix(in srgb, ${colourVar(c)} 60%, var(--text))`)
