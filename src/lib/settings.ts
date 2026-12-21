import type { PictureShape } from "../../shared/model"
// ── Device settings ───────────────────────────────────────────────────────────
// Appearance and behaviour for this device. Not synced: a phone and a desktop
// often want different densities. Anything account-wide lives in Firestore.

export type ThemeMode = "system" | "light" | "dark"
export type ThemePreset = "studio" | "paper" | "midnight" | "forest" | "sunset"
export type Density = "compact" | "comfortable" | "spacious"
export type Layout = "masonry" | "grid" | "list"
export type GroupBy = "none" | "label" | "colour" | "date" | "group"

export interface AppSettings {
  version: number
  theme: ThemeMode
  preset: ThemePreset
  /** Custom accent, overrides the preset's when set (#rrggbb) */
  accent: string | null
  density: Density
  layout: Layout
  /** Target card width in px for masonry/grid */
  cardWidth: number
  /** Card corner radius in px */
  radius: number
  /** Text size multiplier */
  fontScale: number
  showCardMeta: boolean
  /** Fade between looks when you move between labels and pages. Off switches instantly */
  pageTransitions: boolean
  /** Pictures fill their space (cover, cropped) or show whole (contain) */
  pictureFit: "cover" | "contain"
  /** What cards crop pictures to. "match" follows each picture's own shape, so the width is the card's and the height is automatic */
  pictureShape: PictureShape
  /** Pixels: the tallest a picture can be when matching its own shape */
  pictureMaxHeight: number
  /** App background: none, a pattern id or a data/https URL */
  wallpaper: string | null
  groupBy: GroupBy
  sidebarOpen: boolean
  /** Save edits automatically a moment after typing stops */
  autosave: boolean
  /** Minutes of inactivity before sensitive notes lock again */
  autoLockMinutes: number
}

export const DEFAULT_SETTINGS: AppSettings = {
  version: 2,
  theme: "system",
  preset: "studio",
  accent: null,
  density: "comfortable",
  layout: "masonry",
  cardWidth: 260,
  radius: 14,
  fontScale: 1,
  showCardMeta: true,
  pageTransitions: true,
  pictureFit: "cover",
  pictureShape: "4:3",
  pictureMaxHeight: 420,
  wallpaper: null,
  groupBy: "none",
  sidebarOpen: true,
  autosave: true,
  autoLockMinutes: 5
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
const PICTURE_SHAPES = ["16:9", "4:3", "3:2", "1:1", "21:9", "match"] as const
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback)

/** Accepts anything (old files, hand edits) and returns valid settings */
export function sanitiseSettings(raw: unknown): AppSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  return {
    version: 2,
    theme: pick(r.theme, ["system", "light", "dark"] as const, d.theme),
    preset: pick(r.preset, ["studio", "paper", "midnight", "forest", "sunset"] as const, d.preset),
    accent: typeof r.accent === "string" && /^#[0-9a-f]{6}$/i.test(r.accent) ? r.accent : null,
    density: pick(r.density, ["compact", "comfortable", "spacious"] as const, d.density),
    layout: pick(r.layout, ["masonry", "grid", "list"] as const, d.layout),
    cardWidth: num(r.cardWidth, 180, 420, d.cardWidth),
    radius: num(r.radius, 0, 28, d.radius),
    fontScale: num(r.fontScale, 0.85, 1.3, d.fontScale),
    showCardMeta: bool(r.showCardMeta, d.showCardMeta),
    pageTransitions: bool(r.pageTransitions, d.pageTransitions),
    pictureFit: pick(r.pictureFit, ["cover", "contain"] as const, d.pictureFit),
    // Older settings had "natural" height, which is what "match" is now
    // Files from before version 2 saved the old 16:9 default as if it were a choice, so it isn't kept
    pictureShape: pick(r.version === 2 || r.pictureShape !== "16:9" ? r.pictureShape ?? (r.pictureHeight === "natural" ? "match" : undefined) : undefined, PICTURE_SHAPES, d.pictureShape),
    // 220 was the old fixed height, saved as a default by earlier versions, so it isn't a real choice
    pictureMaxHeight: typeof r.pictureMaxHeight === "number" && Number.isFinite(r.pictureMaxHeight) && !(r.pictureMaxHeight === 220 && r.pictureShape === undefined) ? Math.round(Math.min(600, Math.max(60, r.pictureMaxHeight))) : d.pictureMaxHeight,
    wallpaper: typeof r.wallpaper === "string" && r.wallpaper.length < 1_500_000 ? r.wallpaper : null,
    groupBy: pick(r.groupBy, ["none", "label", "colour", "date", "group"] as const, d.groupBy),
    sidebarOpen: bool(r.sidebarOpen, d.sidebarOpen),
    autosave: bool(r.autosave, d.autosave),
    autoLockMinutes: num(r.autoLockMinutes, 1, 120, d.autoLockMinutes)
  }
}
