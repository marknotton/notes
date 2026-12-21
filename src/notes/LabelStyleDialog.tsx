import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { IconSearch, IconX } from "../icons"
import { Modal } from "../components/Dialogs"
import { Cards, Row } from "../components/SettingsDialog"
import { HexColour } from "../components/HexColour"
import { toast } from "../components/Toasts"
import { GRADIENTS, NOTE_COLOURS, PATTERNS, backgroundCss, colourLabel, colourVar, isHex } from "../lib/backgrounds"
import { LabelIcon, iconTitle, loadIconTags, useIcons } from "../lib/labelIcons"
import type { LabelStyleStore } from "../lib/labelStyleStore"
import { effectiveSettings, hasAppearance, hasLayout, inkOf, isStyled, layoutPatch, type LabelSection } from "../lib/labelStyles"
import { errorMessage } from "../lib/platform"
import type { AppSettings } from "../lib/settings"

// ── Edit one label's look ─────────────────────────────────────────────────────
// Appearance (colour, icon, background), Layout (the same cards and pictures
// options as Settings) and Reset. Changes apply as you make them, like Settings.

type Tab = "appearance" | "layout" | "reset"

/** A starter set shown before you search, so the picker isn't a wall of icons */
const SUGGESTED = ["tag", "star", "heart", "briefcase", "home", "book-open", "graduation-cap", "shopping-cart", "plane", "utensils", "coffee", "music", "camera", "film", "gamepad-2", "dumbbell", "bike", "car", "wallet", "piggy-bank", "lightbulb", "rocket", "flag", "bookmark", "calendar", "clock", "bell", "gift", "palette", "code", "laptop", "smartphone", "wrench", "hammer", "leaf", "flower-2", "sun", "moon", "cloud", "flame", "zap", "paw-print", "baby", "stethoscope", "pill", "map-pin", "globe", "mail", "phone", "lock"]
const PAGE = 96

export function useLabelImage(ss: LabelStyleStore | null, id: string | undefined) {
  const [url, setUrl] = useState<string | null>(() => ss?.peekImage(id) ?? null)
  useEffect(() => {
    let live = true
    setUrl(ss?.peekImage(id) ?? null)
    if (ss && id) void ss.getImage(id).then((u) => { if (live) setUrl(u) })
    return () => { live = false }
  }, [ss, id])
  return url
}

interface Props { label: string, ss: LabelStyleStore, settings: AppSettings, onClose: () => void }

export function LabelStyleDialog({ label, ss, settings, onClose }: Props) {
  const styles = useSyncExternalStore(ss.subscribe, ss.getSnapshot)
  const style = styles[label]
  const [tab, setTab] = useState<Tab>("appearance")
  const eff = effectiveSettings(settings, style)
  const image = useLabelImage(ss, style?.image)

  const reset = (section: LabelSection, what: string) => {
    const before = ss.reset(label, section)
    toast(`${what} put back to the default`, { action: { label: "Undo", run: () => ss.restore(label, before) } })
  }

  const tabs: { id: Tab, label: string }[] = [{ id: "appearance", label: "Appearance" }, { id: "layout", label: "Cards and pictures" }, { id: "reset", label: "Reset" }]

  return (
    <Modal onCancel={onClose} wide className="modal--prefs">
      <div className="prefs">
        <nav className="prefs__nav" aria-label="Label style pages">
          <h2 className="prefs__title labelhead">
            <span className="labelhead__icon" style={{ color: style?.colour ? inkOf(style.colour) : undefined }}><LabelIcon name={style?.icon} size={18} /></span>
            <span className="labelhead__name">{label}</span>
          </h2>
          {tabs.map((t) => (
            <button key={t.id} className="prefs__link" aria-current={t.id === tab ? "page" : undefined} onClick={() => setTab(t.id)}>
              {t.label}{((t.id === "appearance" && hasAppearance(style)) || (t.id === "layout" && hasLayout(style))) && <span className="prefs__dot" title="Changed from the default" />}
            </button>
          ))}
        </nav>
        <div className="prefs__page">
          <div className="prefs__head">
            <h3 className="prefs__heading">{tabs.find((t) => t.id === tab)!.label}<span className="prefs__sub"> · {label}</span></h3>
            <button className="btn btn--ghost btn--sm" disabled={!isStyled(style)} onClick={() => reset("all", "Everything")}>Reset to default</button>
            <button className="btn btn--icon" aria-label="Close" onClick={onClose}><IconX /></button>
          </div>
          <div className="prefs__body" key={tab}>
            {tab === "appearance" && <Appearance label={label} ss={ss} style={style} image={image} onReset={() => reset("appearance", "Appearance")} />}
            {tab === "layout" && (
              <>
                <p className="text-3" style={{ margin: "8px 0 0" }}>These apply while you're looking at this label. Anything you don't change follows Settings › Cards and pictures.</p>
                <Cards s={eff} update={(p) => ss.set(label, layoutPatch(p))} />
                <div className="modal__actions"><button className="btn btn--ghost modal__aside" disabled={!hasLayout(style)} onClick={() => reset("layout", "Cards and pictures")}>Reset cards and pictures</button></div>
              </>
            )}
            {tab === "reset" && (
              <section className="settings__section">
                <Row label="Appearance" hint="Colour, icon and background, including your own picture"><button className="btn btn--secondary btn--sm" disabled={!hasAppearance(style)} onClick={() => reset("appearance", "Appearance")}>Reset appearance</button></Row>
                <Row label="Cards and pictures" hint="Layout, card width, density, corners, text size and picture options"><button className="btn btn--secondary btn--sm" disabled={!hasLayout(style)} onClick={() => reset("layout", "Cards and pictures")}>Reset layout</button></Row>
                <Row label="Everything" hint="Back to how every other label looks"><button className="btn btn--primary btn--sm" disabled={!isStyled(style)} onClick={() => reset("all", "Everything")}>Reset to default</button></Row>
                <p className="text-3">Your label styles are kept on your account, so they follow you to your other devices. They are never shared with groups or other people.</p>
              </section>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}

function Appearance({ label, ss, style, image, onReset }: { label: string, ss: LabelStyleStore, style: ReturnType<LabelStyleStore["getSnapshot"]>[string] | undefined, image: string | null, onReset: () => void }) {
  const [busy, setBusy] = useState(false)
  const pick = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try {
      const id = await ss.addImage(f)
      ss.set(label, { image: id, background: undefined })
    } catch (e) { toast(errorMessage(e), { kind: "error" }) } finally { setBusy(false) }
  }
  const colours = NOTE_COLOURS.filter((c) => c !== "default")
  return (
    <>
      <section className="settings__section">
        <span className="panel__label">Colour</span>
        <div className="swatches">
          <button className="swatch swatch--none" aria-pressed={!style?.colour} aria-label="No colour" title="No colour" onClick={() => ss.set(label, { colour: undefined })} />
          {colours.map((c) => (
            <button key={c} className="swatch" aria-pressed={style?.colour === c} aria-label={colourLabel(c)} title={colourLabel(c)} style={{ "--sw": colourVar(c) } as React.CSSProperties} onClick={() => ss.set(label, { colour: c })} />
          ))}
        </div>
        <Row label="Your own colour" hint="Pick one or type a hex code">
          <HexColour label="Label colour" value={style?.colour && isHex(style.colour) ? style.colour : null} fallback="#5b4bdb" onChange={(colour) => ss.set(label, { colour })} />
        </Row>
      </section>

      <section className="settings__section">
        <span className="panel__label">Light or dark</span>
        <Row label="While viewing this label" hint="Overrides the app's light or dark setting">
          <div className="segmented">
            <button aria-pressed={!style?.mode} onClick={() => ss.set(label, { mode: undefined })}>Follow app</button>
            <button aria-pressed={style?.mode === "light"} onClick={() => ss.set(label, { mode: "light" })}>Light</button>
            <button aria-pressed={style?.mode === "dark"} onClick={() => ss.set(label, { mode: "dark" })}>Dark</button>
          </div>
        </Row>
      </section>

      <section className="settings__section">
        <span className="panel__label">Icon</span>
        <IconPicker value={style?.icon} colour={style?.colour} onPick={(icon) => ss.set(label, { icon })} />
      </section>

      <section className="settings__section">
        <span className="panel__label">Background</span>
        <div className="swatches">
          <button className="swatch swatch--preset" aria-pressed={!style?.background && !style?.image} onClick={() => ss.set(label, { background: undefined, image: undefined })}><i style={{ background: "var(--bg)" }} /> None</button>
          {[...GRADIENTS, ...PATTERNS].map((b) => (
            <button key={b.id} className="swatch swatch--preset" aria-pressed={style?.background === b.id} onClick={() => ss.set(label, { background: b.id, image: undefined })}>
              <i style={{ background: "var(--surface)", ...backgroundCss(b.id) }} /> {b.label}
            </button>
          ))}
          <label className={`btn btn--secondary btn--sm${busy ? " is-busy" : ""}`}>
            {busy ? "Adding…" : style?.image ? "Change picture…" : "Your own picture…"}
            <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = "" }} />
          </label>
        </div>
        {style?.image && (
          <div className="labelbg">
            <div className="labelbg__thumb" style={image ? { backgroundImage: `url("${image}")` } : undefined} />
            <span className="text-3">Your picture is shrunk on this device and kept on your account, so it follows you to your other devices.</span>
            <button className="btn btn--ghost btn--sm" onClick={() => ss.set(label, { image: undefined })}>Remove</button>
          </div>
        )}
      </section>

      <div className="modal__actions"><button className="btn btn--ghost modal__aside" disabled={!hasAppearance(style)} onClick={onReset}>Reset appearance</button></div>
    </>
  )
}

function IconPicker({ value, colour, onPick }: { value?: string, colour?: string, onPick: (name: string | undefined) => void }) {
  const icons = useIcons()
  const [q, setQ] = useState("")
  const [limit, setLimit] = useState(PAGE)
  const [tags, setTags] = useState<Record<string, string> | null>(null)
  const dq = useDeferredValue(q.trim().toLowerCase())
  useEffect(() => { void loadIconTags().then(setTags) }, [])
  useEffect(() => setLimit(PAGE), [dq])
  const all = useMemo(() => (icons ? Object.keys(icons) : []), [icons])

  const results = useMemo(() => {
    if (!icons) return []
    if (!dq) return SUGGESTED.filter((n) => icons[n])
    const words = dq.split(/\s+/)
    const scored: { n: string, s: number }[] = []
    for (const n of all) {
      const name = n.replace(/-/g, " ")
      const tg = tags?.[n] ?? ""
      let s = 0
      for (const w of words) {
        if (name === w) s += 10
        else if (name.startsWith(w)) s += 6
        else if (name.includes(w)) s += 4
        else if (tg.includes(w)) s += 1
        else { s = 0; break }
      }
      if (s) scored.push({ n, s })
    }
    return scored.sort((a, b) => b.s - a.s || a.n.localeCompare(b.n)).map((x) => x.n)
  }, [icons, all, tags, dq])

  const ref = useRef<HTMLInputElement>(null)
  const shown = dq ? results.slice(0, limit) : results
  return (
    <div className="iconpick">
      <div className="iconpick__bar">
        <div className="search iconpick__search">
          <IconSearch className="search__icon" />
          <input ref={ref} className="search__input" type="search" placeholder={icons ? `Search ${all.length.toLocaleString("en-GB")} icons` : "Loading icons…"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search icons" />
        </div>
        <button className="btn btn--secondary btn--sm" disabled={!value} onClick={() => onPick(undefined)}>No icon</button>
      </div>
      {!dq && <span className="text-3">Suggestions. Search for anything else, like “food”, “travel” or “money”.</span>}
      <div className="iconpick__grid" role="listbox" aria-label="Icons">
        {shown.map((n) => (
          <button key={n} role="option" aria-selected={value === n} className="iconpick__item" title={iconTitle(n)} aria-label={iconTitle(n)}
            style={value === n && colour ? { color: inkOf(colour) } : undefined} onClick={() => onPick(n)}>
            <LabelIcon name={n} size={20} />
          </button>
        ))}
        {icons && !results.length && <p className="text-3 iconpick__none">No icons match “{q}”.</p>}
      </div>
      {dq && results.length > limit && <button className="btn btn--ghost btn--sm" onClick={() => setLimit(limit + PAGE)}>Show more ({results.length - limit} left)</button>}
    </div>
  )
}
