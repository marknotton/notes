// ── Note colours, patterns and gradients ──────────────────────────────────────
// Colours map to CSS variables (light/dark aware). Patterns are tiny inline
// SVGs drawn in currentColor-ish translucent ink so they suit any colour.

export const NOTE_COLOURS = [
  "default", "coral", "peach", "sand", "lemon", "lime", "mint", "sage",
  "teal", "sky", "ocean", "lavender", "grape", "blush", "clay", "slate"
] as const
export type NoteColour = (typeof NOTE_COLOURS)[number]

/** Notes can also have any colour of your own, stored as #rrggbb */
export const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c)

/** Accepts "#abc", "abc", "#aabbcc" or "AABBCC" and returns "#aabbcc", or null */
export function parseHex(raw: string): string | null {
  const t = raw.trim().replace(/^#/, "")
  if (/^[0-9a-f]{3}$/i.test(t)) return `#${t.split("").map((x) => x + x).join("")}`.toLowerCase()
  return /^[0-9a-f]{6}$/i.test(t) ? `#${t}`.toLowerCase() : null
}

export const colourLabel = (c: string) => (c === "default" ? "No colour" : isHex(c) ? c.toUpperCase() : c[0].toUpperCase() + c.slice(1))
export const colourVar = (c: string) => (isHex(c) ? c : `var(--note-${(NOTE_COLOURS as readonly string[]).includes(c) ? c : "default"})`)

/** Black or white text, whichever reads better on this colour (WCAG relative luminance) */
export function inkFor(hex: string): "#1b1a24" | "#f6f5fb" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#1b1a24" : "#f6f5fb"
}

/** Inline style for a note's colour: the background, and readable text when it's a custom colour */
export function colourStyle(c: string): Record<string, string> {
  if (!isHex(c)) return { background: colourVar(c) }
  const ink = inkFor(c)
  const mix = (pct: number) => `color-mix(in srgb, ${ink} ${pct}%, transparent)`
  return { background: c, "--text": ink, "--text-2": mix(78), "--text-3": mix(58), "--border": mix(16), "--surface": `color-mix(in srgb, ${ink} 9%, ${c})` }
}

const svg = (body: string, size = 24) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}' viewBox='0 0 ${size} ${size}'>${body}</svg>`)}")`

const ink = "rgba(120,110,160,0.16)"

export interface Pattern { id: string, label: string, css: string, size?: string }

export const PATTERNS: Pattern[] = [
  { id: "dots", label: "Dots", css: svg(`<circle cx='3' cy='3' r='1.4' fill='${ink}'/>`, 16), size: "16px 16px" },
  { id: "grid", label: "Grid", css: svg(`<path d='M24 0H0V24' fill='none' stroke='${ink}'/>`), size: "24px 24px" },
  { id: "lines", label: "Ruled", css: svg(`<path d='M0 23.5H28' stroke='${ink}'/>`, 28), size: "28px 28px" },
  { id: "diagonal", label: "Stripes", css: svg(`<path d='M-4 4l8-8M0 16L16 0M12 20l8-8' stroke='${ink}' stroke-width='2'/>`, 16), size: "16px 16px" },
  { id: "waves", label: "Waves", css: svg(`<path d='M0 12c6 0 6-6 12-6s6 6 12 6 6-6 12-6' fill='none' stroke='${ink}' stroke-width='1.5'/>`, 24), size: "24px 18px" },
  { id: "cross", label: "Crosses", css: svg(`<path d='M10 6v8M6 10h8' stroke='${ink}' stroke-width='1.5' stroke-linecap='round'/>`, 20), size: "20px 20px" },
  { id: "hex", label: "Honeycomb", css: svg(`<path d='M14 1l12 7v14l-12 7L2 22V8z' fill='none' stroke='${ink}'/>`, 28), size: "28px 30px" },
  { id: "confetti", label: "Confetti", css: svg(`<circle cx='6' cy='8' r='1.6' fill='rgba(255,120,120,.35)'/><rect x='22' y='4' width='5' height='2' rx='1' fill='rgba(100,140,255,.35)' transform='rotate(30 24 5)'/><circle cx='30' cy='26' r='1.6' fill='rgba(255,190,60,.4)'/><rect x='10' y='28' width='5' height='2' rx='1' fill='rgba(80,200,140,.4)' transform='rotate(-25 12 29)'/>`, 36), size: "36px 36px" },
  { id: "topo", label: "Contours", css: svg(`<path d='M0 20c10-8 20 8 40 0M0 32c12-6 24 6 40 0M0 8c14-6 22 6 40 0' fill='none' stroke='${ink}'/>`, 40), size: "40px 40px" },
  { id: "stars", label: "Stars", css: svg(`<path d='M10 4l1.5 3.5L15 8l-2.7 2.3.8 3.7L10 12.2 6.9 14l.8-3.7L5 8l3.5-.5z' fill='${ink}'/>`, 30), size: "30px 30px" }
]

export interface Gradient { id: string, label: string, css: string }

export const GRADIENTS: Gradient[] = [
  { id: "g-aurora", label: "Aurora", css: "linear-gradient(135deg, rgba(120,110,255,.28), rgba(80,220,200,.22))" },
  { id: "g-sunrise", label: "Sunrise", css: "linear-gradient(160deg, rgba(255,170,120,.35), rgba(255,110,170,.22))" },
  { id: "g-meadow", label: "Meadow", css: "linear-gradient(160deg, rgba(160,220,120,.32), rgba(60,180,160,.2))" },
  { id: "g-dusk", label: "Dusk", css: "linear-gradient(160deg, rgba(90,110,220,.3), rgba(190,90,200,.26))" },
  { id: "g-citrus", label: "Citrus", css: "linear-gradient(160deg, rgba(255,220,90,.38), rgba(255,150,60,.22))" },
  { id: "g-mist", label: "Mist", css: "linear-gradient(180deg, rgba(160,170,200,.25), rgba(255,255,255,0))" }
]

/** CSS `background` for a note or wallpaper value: pattern id, gradient id or image URL */
export function backgroundCss(value: string | null | undefined): { backgroundImage?: string, backgroundSize?: string } {
  if (!value) return {}
  const p = PATTERNS.find((x) => x.id === value)
  if (p) return { backgroundImage: p.css, backgroundSize: p.size }
  const g = GRADIENTS.find((x) => x.id === value)
  if (g) return { backgroundImage: g.css }
  if (/^(https:|data:image\/|blob:)/.test(value)) return { backgroundImage: `url("${value.replace(/"/g, "%22")}")`, backgroundSize: "cover" }
  return {}
}
