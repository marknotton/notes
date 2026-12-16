// ── Device settings ───────────────────────────────────────────────────────────
// Appearance and behaviour for this device. Not synced: a phone and a desktop
// often want different densities. Anything account-wide lives in Firestore.

export type ThemeMode = "system" | "light" | "dark"
export type ThemePreset = "studio" | "paper" | "midnight" | "forest" | "sunset"
export type Density = "compact" | "comfortable" | "spacious"
export type Layout = "masonry" | "grid" | "list"
export type GroupBy = "none" | "label" | "colour" | "date" | "group"

export interface AppSettings {
  version: 1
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
  /** Pictures fill their space (cover, cropped) or show whole (contain) */
  pictureFit: "cover" | "contain"
  /** Fixed gives every picture the same height; natural follows each picture's shape */
  pictureHeight: "fixed" | "natural"
  /** Pixels: the height of a card's picture when fixed, or the most it can grow to when natural */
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
  version: 1,
  theme: "system",
  preset: "studio",
  accent: null,
  density: "comfortable",
  layout: "masonry",
  cardWidth: 260,
  radius: 14,
  fontScale: 1,
  showCardMeta: true,
  pictureFit: "cover",
  pictureHeight: "fixed",
  pictureMaxHeight: 220,
  wallpaper: null,
  groupBy: "none",
  sidebarOpen: true,
  autosave: true,
  autoLockMinutes: 5
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback)

/** Accepts anything (old files, hand edits) and returns valid settings */
export function sanitiseSettings(raw: unknown): AppSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  return {
    version: 1,
    theme: pick(r.theme, ["system", "light", "dark"] as const, d.theme),
    preset: pick(r.preset, ["studio", "paper", "midnight", "forest", "sunset"] as const, d.preset),
    accent: typeof r.accent === "string" && /^#[0-9a-f]{6}$/i.test(r.accent) ? r.accent : null,
    density: pick(r.density, ["compact", "comfortable", "spacious"] as const, d.density),
    layout: pick(r.layout, ["masonry", "grid", "list"] as const, d.layout),
    cardWidth: num(r.cardWidth, 180, 420, d.cardWidth),
    radius: num(r.radius, 0, 28, d.radius),
    fontScale: num(r.fontScale, 0.85, 1.3, d.fontScale),
    showCardMeta: bool(r.showCardMeta, d.showCardMeta),
    pictureFit: pick(r.pictureFit, ["cover", "contain"] as const, d.pictureFit),
    pictureHeight: pick(r.pictureHeight, ["fixed", "natural"] as const, d.pictureHeight),
    pictureMaxHeight: typeof r.pictureMaxHeight === "number" && Number.isFinite(r.pictureMaxHeight) ? Math.round(Math.min(600, Math.max(60, r.pictureMaxHeight))) : d.pictureMaxHeight,
    wallpaper: typeof r.wallpaper === "string" && r.wallpaper.length < 1_500_000 ? r.wallpaper : null,
    groupBy: pick(r.groupBy, ["none", "label", "colour", "date", "group"] as const, d.groupBy),
    sidebarOpen: bool(r.sidebarOpen, d.sidebarOpen),
    autosave: bool(r.autosave, d.autosave),
    autoLockMinutes: num(r.autoLockMinutes, 1, 120, d.autoLockMinutes)
  }
}
