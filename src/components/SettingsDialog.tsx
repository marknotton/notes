import { APP_VERSION } from "../lib/about"
import { useEffect, useState, type ReactNode } from "react"
import { IconGrid, IconMasonry, IconMoon, IconRows, IconSun, IconX, IconDevice } from "../icons"
import { GRADIENTS, PATTERNS, backgroundCss } from "../lib/backgrounds"
import { DEFAULT_SETTINGS, type AppSettings, type ThemePreset } from "../lib/settings"
import { SHAPES, ShapeGlyph } from "../notes/pictureOptions"
import { Modal } from "./Dialogs"
import { HexColour } from "./HexColour"

// ── Settings ──────────────────────────────────────────────────────────────────
// Appearance and behaviour are device settings. Account, security and API
// tabs are passed in by the app once those features are available.

export interface SettingsTab { id: string, label: string, render: () => ReactNode }

interface Props {
  settings: AppSettings
  update: (patch: Partial<AppSettings>) => void
  onClose: () => void
  extraTabs?: SettingsTab[]
  initialTab?: string
  onAbout?: () => void
}

const PRESETS: { id: ThemePreset, label: string, swatch: string }[] = [
  { id: "studio", label: "Studio", swatch: "linear-gradient(135deg,#7b6cf6,#4a36c9)" },
  { id: "paper", label: "Paper", swatch: "linear-gradient(135deg,#f3e3c9,#b4552d)" },
  { id: "forest", label: "Forest", swatch: "linear-gradient(135deg,#bfe3c9,#2f8a5b)" },
  { id: "sunset", label: "Sunset", swatch: "linear-gradient(135deg,#ffc29f,#e0573a)" },
  { id: "midnight", label: "Midnight", swatch: "linear-gradient(135deg,#1a2550,#5ac8fa)" }
]

const ACCENTS = ["#5b4bdb", "#2f6fea", "#0f9d9a", "#2f8a5b", "#d48a0b", "#e0573a", "#d6336c", "#8e44ad"]

export function SettingsDialog({ settings: s, update, onClose, extraTabs = [], initialTab, onAbout }: Props) {
  const tabs: SettingsTab[] = [
    { id: "appearance", label: "Appearance", render: () => <Look s={s} update={update} /> },
    { id: "cards", label: "Cards and pictures", render: () => <Cards s={s} update={update} /> },
    { id: "behaviour", label: "Behaviour", render: () => <Behaviour s={s} update={update} /> },
    ...extraTabs
  ]
  const [tab, setTab] = useState(initialTab && tabs.some((t) => t.id === initialTab) ? initialTab : "appearance")
  const current = tabs.find((t) => t.id === tab) ?? tabs[0]

  const versionLine = <>Version {APP_VERSION}{onAbout && <> · <button className="linkbtn" onClick={onAbout}>About and updates</button></>}</>

  // One fixed-size window with the pages down the left, so nothing jumps about between them
  return (
    <Modal onCancel={onClose} wide className="modal--prefs">
      <div className="prefs">
        <nav className="prefs__nav" aria-label="Settings pages">
          <h2 className="prefs__title">Settings</h2>
          {tabs.map((t) => (
            <button key={t.id} className="prefs__link" aria-current={t.id === current.id ? "page" : undefined} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
          <span className="prefs__version prefs__version--nav">{versionLine}</span>
        </nav>
        <div className="prefs__page">
          <div className="prefs__head">
            <h3 className="prefs__heading">{current.label}</h3>
            <button className="btn btn--icon" aria-label="Close settings" onClick={onClose}><IconX /></button>
          </div>
          <div className="prefs__body" key={current.id}>{current.render()}</div>
          <div className="prefs__version prefs__version--foot">{versionLine}</div>
        </div>
      </div>
    </Modal>
  )
}

export function Row({ label, hint, children }: { label: string, hint?: string, children: ReactNode }) {
  return (
    <div className="settings__row">
      <div><span>{label}</span>{hint && <span className="text-3">{hint}</span>}</div>
      {children}
    </div>
  )
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean, onChange: (v: boolean) => void, label: string, disabled?: boolean }) {
  return (
    <label className="toggle" aria-label={label}>
      <input type="checkbox" className="toggle__input" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle__track" aria-hidden="true"><span className="toggle__thumb" /></span>
    </label>
  )
}

function Look({ s, update }: { s: AppSettings, update: Props["update"] }) {
  return (
    <>
      <section className="settings__section">
        <span className="panel__label">Theme</span>
        <Row label="Light or dark">
          <div className="segmented">
            <button aria-pressed={s.theme === "system"} onClick={() => update({ theme: "system" })}><IconDevice /> System</button>
            <button aria-pressed={s.theme === "light"} onClick={() => update({ theme: "light" })}><IconSun /> Light</button>
            <button aria-pressed={s.theme === "dark"} onClick={() => update({ theme: "dark" })}><IconMoon /> Dark</button>
          </div>
        </Row>
        <div className="swatches">
          {PRESETS.map((p) => (
            <button key={p.id} className="swatch swatch--preset" aria-pressed={s.preset === p.id} style={{ "--sw": p.swatch } as React.CSSProperties} onClick={() => update({ preset: p.id })}>
              <i /> {p.label}
            </button>
          ))}
        </div>
        <Row label="Accent colour" hint="Overrides the theme's accent">
          <div className="swatches">
            <button className="swatch" aria-pressed={!s.accent} aria-label="Theme accent" title="Theme accent" style={{ "--sw": "conic-gradient(#5b4bdb,#e0573a,#2f8a5b,#5b4bdb)" } as React.CSSProperties} onClick={() => update({ accent: null })} />
            {ACCENTS.map((a) => (
              <button key={a} className="swatch" aria-pressed={s.accent === a} aria-label={`Accent ${a}`} style={{ "--sw": a } as React.CSSProperties} onClick={() => update({ accent: a })} />
            ))}
          </div>
        </Row>
        <Row label="Your own accent" hint="Pick a colour or type a hex code">
          <HexColour label="Accent" value={s.accent} fallback="#5b4bdb" onChange={(accent) => update({ accent })} />
        </Row>
      </section>

      <section className="settings__section">
        <span className="panel__label">Motion</span>
        <Row label="Fade between pages" hint="When you move between labels, the look fades from one to the next. Off switches instantly. Your device's reduced motion setting is always respected">
          <Toggle label="Fade between pages" checked={s.pageTransitions} onChange={(v) => update({ pageTransitions: v })} />
        </Row>
      </section>

      <section className="settings__section">
        <span className="panel__label">Background</span>
        <div className="swatches">
          <button className="swatch swatch--preset" aria-pressed={!s.wallpaper} onClick={() => update({ wallpaper: null })}><i style={{ background: "var(--bg)" }} /> None</button>
          {[...GRADIENTS, ...PATTERNS].map((b) => (
            <button key={b.id} className="swatch swatch--preset" aria-pressed={s.wallpaper === b.id} onClick={() => update({ wallpaper: b.id })}>
              <i style={{ background: "var(--surface)", ...backgroundCss(b.id) }} /> {b.label}
            </button>
          ))}
          <label className="btn btn--secondary btn--sm">
            Your own image…
            <input type="file" accept="image/*" hidden onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void shrinkToDataUrl(f, 1600).then((url) => update({ wallpaper: url }))
            }} />
          </label>
        </div>
      </section>

      <div className="modal__actions">
        <button className="btn btn--ghost modal__aside" onClick={() => update({ ...pickAppearance(DEFAULT_SETTINGS) })}>Reset appearance</button>
      </div>
    </>
  )
}

export function Cards({ s, update }: { s: AppSettings, update: Props["update"] }) {
  return (
    <>
      <section className="settings__section">
        <span className="panel__label">Layout</span>
        <Row label="Card layout">
          <div className="segmented">
            <button aria-pressed={s.layout === "masonry"} onClick={() => update({ layout: "masonry" })}><IconMasonry /> Masonry</button>
            <button aria-pressed={s.layout === "grid"} onClick={() => update({ layout: "grid" })}><IconGrid /> Grid</button>
            <button aria-pressed={s.layout === "list"} onClick={() => update({ layout: "list" })}><IconRows /> List</button>
          </div>
        </Row>
        <Row label="Density">
          <div className="segmented">
            {(["compact", "comfortable", "spacious"] as const).map((d) => (
              <button key={d} aria-pressed={s.density === d} onClick={() => update({ density: d })}>{d[0].toUpperCase() + d.slice(1)}</button>
            ))}
          </div>
        </Row>
        <Row label="Card width" hint={`${s.cardWidth}px`}>
          <input className="range" style={{ maxWidth: 220 }} type="range" min={180} max={420} step={10} value={s.cardWidth} onChange={(e) => update({ cardWidth: Number(e.target.value) })} />
        </Row>
        <Row label="Corner roundness" hint={`${s.radius}px`}>
          <input className="range" style={{ maxWidth: 220 }} type="range" min={0} max={28} step={1} value={s.radius} onChange={(e) => update({ radius: Number(e.target.value) })} />
        </Row>
        <Row label="Text size" hint={`${Math.round(s.fontScale * 100)}%`}>
          <input className="range" style={{ maxWidth: 220 }} type="range" min={0.85} max={1.3} step={0.05} value={s.fontScale} onChange={(e) => update({ fontScale: Number(e.target.value) })} />
        </Row>
        <PictureRows s={s} update={update} />
        <Row label="Show labels and dates on cards">
          <Toggle label="Show card details" checked={s.showCardMeta} onChange={(v) => update({ showCardMeta: v })} />
        </Row>
      </section>

    </>
  )
}

/** A pixel size you can type: it's only applied (and kept within 60 to 600) when you leave the box or press Enter */
export function PixelField({ value, onCommit }: { value: number, onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = () => {
    const n = Math.round(Math.min(600, Math.max(60, Number(text))))
    if (Number.isFinite(n) && text.trim() !== "") onCommit(n)
    else setText(String(value))
  }
  return (
    <span className="pixelfield">
      <input className="input" type="number" inputMode="numeric" min={60} max={600} step={10} value={text} aria-label="Picture height in pixels"
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit() } }} />
      px
    </span>
  )
}

/** The default picture options. Each card can override them from its own picture menu or the framing window */
export function PictureRows({ s, update }: { s: AppSettings, update: (p: Partial<AppSettings>) => void }) {
  return (
    <>
      <Row label="Picture shape" hint="What cards crop pictures to. Match picture skips the crop: full width, height automatic">
        <div className="shapepick">
          {SHAPES.map((x) => (
            <button key={x.id} aria-pressed={s.pictureShape === x.id} onClick={() => update({ pictureShape: x.id })}><ShapeGlyph shape={x.id} /><span>{x.label}</span></button>
          ))}
        </div>
      </Row>
      <Row label="Picture fit" hint="Fill covers the shape and crops the edges; whole picture shows all of it">
        <div className="segmented">
          <button aria-pressed={s.pictureFit === "cover"} onClick={() => update({ pictureFit: "cover" })}>Fill</button>
          <button aria-pressed={s.pictureFit === "contain"} onClick={() => update({ pictureFit: "contain" })}>Whole picture</button>
        </div>
      </Row>
      <Row label="Tallest picture" hint="The most height a matched picture can take, in pixels (60 to 600)">
        <PixelField value={s.pictureMaxHeight} onCommit={(n) => update({ pictureMaxHeight: n })} />
      </Row>
    </>
  )
}

const pickAppearance = (d: AppSettings): Partial<AppSettings> => ({
  theme: d.theme, preset: d.preset, accent: d.accent, density: d.density, layout: d.layout,
  cardWidth: d.cardWidth, radius: d.radius, fontScale: d.fontScale, showCardMeta: d.showCardMeta, wallpaper: d.wallpaper
})

function Behaviour({ s, update }: { s: AppSettings, update: Props["update"] }) {
  return (
    <section className="settings__section">
      <Row label="Save automatically" hint="Off: use Save (⌘S). Edits are always kept on this device either way">
        <Toggle label="Save automatically" checked={s.autosave} onChange={(v) => update({ autosave: v })} />
      </Row>
    </section>
  )
}

/** Downscales an image file to a JPEG data URL, so wallpapers stay small */
export async function shrinkToDataUrl(file: File, max: number): Promise<string> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL("image/jpeg", 0.82)
}
