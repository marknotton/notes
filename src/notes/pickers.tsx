import { useState } from "react"
import { IconCheck, IconPlus, IconX } from "../icons"
import { GRADIENTS, NOTE_COLOURS, PATTERNS, backgroundCss, colourLabel, colourVar, isHex } from "../lib/backgrounds"
import { HexColour } from "../components/HexColour"
import { Modal } from "../components/Dialogs"
import { toLocalInput } from "./format"

// ── Colour and background ─────────────────────────────────────────────────────

export function ColourPicker({ colour, background, onColour, onBackground, onImage }: {
  colour: string, background: string | null
  onColour: (c: string) => void, onBackground: (b: string | null) => void
  onImage?: () => void
}) {
  return (
    <div className="picker">
      <div className="menu__label">Colour</div>
      <div className="swatches picker__grid">
        {NOTE_COLOURS.map((c) => (
          <button key={c} className={`swatch${c === "default" ? " swatch--none" : ""}`} aria-pressed={colour === c} title={colourLabel(c)} aria-label={colourLabel(c)}
            style={{ "--sw": colourVar(c) } as React.CSSProperties} onClick={() => onColour(c)}>
            {colour === c && <IconCheck className="swatch__tick" />}
          </button>
        ))}
      </div>
      <div className="menu__label">Your own colour</div>
      <HexColour label="Note colour" value={isHex(colour) ? colour : null} fallback="#ffd166" onChange={onColour} />
      <div className="menu__label">Background</div>
      <div className="swatches picker__grid">
        <button className="swatch swatch--none" aria-pressed={!background} title="None" aria-label="No background" onClick={() => onBackground(null)}>{!background && <IconCheck className="swatch__tick" />}</button>
        {[...GRADIENTS, ...PATTERNS].map((b) => (
          <button key={b.id} className="swatch swatch--square" aria-pressed={background === b.id} title={b.label} aria-label={b.label}
            style={{ backgroundColor: colourVar(colour), ...backgroundCss(b.id) }} onClick={() => onBackground(b.id)}>
            {background === b.id && <IconCheck className="swatch__tick" />}
          </button>
        ))}
        {onImage && <button className="swatch swatch--square swatch--add" title="Your own image" aria-label="Use your own image" onClick={onImage}><IconPlus /></button>}
      </div>
    </div>
  )
}

// ── Labels ────────────────────────────────────────────────────────────────────

export function LabelPicker({ all, selected, onChange }: { all: string[], selected: string[], onChange: (labels: string[]) => void }) {
  const [q, setQ] = useState("")
  const query = q.trim()
  const shown = all.filter((l) => l.toLowerCase().includes(query.toLowerCase()))
  const exists = all.some((l) => l.toLowerCase() === query.toLowerCase())
  const toggle = (l: string) => onChange(selected.includes(l) ? selected.filter((x) => x !== l) : [...selected, l])
  return (
    <div className="picker picker--labels">
      <div className="menu__label">Labels</div>
      <input className="input" autoFocus placeholder="Find or create a label" value={q} maxLength={40} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && query) { e.preventDefault(); if (!exists) onChange([...selected, query]); else toggle(all.find((l) => l.toLowerCase() === query.toLowerCase())!); setQ("") } }} />
      <div className="picker__list">
        {shown.map((l) => (
          <label key={l} className="menu__item">
            <input type="checkbox" className="checkbox" checked={selected.includes(l)} onChange={() => toggle(l)} /> {l}
          </label>
        ))}
        {query && !exists && <button className="menu__item" onClick={() => { onChange([...selected, query]); setQ("") }}><IconPlus /> Create “{query}”</button>}
        {!shown.length && !query && <p className="text-3" style={{ padding: "6px 10px" }}>No labels yet. Type to create one.</p>}
      </div>
    </div>
  )
}

// ── Reminder ──────────────────────────────────────────────────────────────────

/** Resolves to a time, null to clear, or undefined if cancelled */
export function ReminderDialog({ current, onDone }: { current: number | null, onDone: (v: number | null | undefined) => void }) {
  const tomorrow9 = (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime() })()
  const later = (() => { const d = new Date(); d.setHours(d.getHours() < 18 ? 18 : d.getHours() + 3, 0, 0, 0); return d.getTime() })()
  const nextWeek = (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d.getTime() })()
  const [value, setValue] = useState(toLocalInput(current ?? tomorrow9))
  return (
    <Modal onCancel={() => onDone(undefined)}>
      <h2 className="modal__title">Remind me</h2>
      <div className="stack">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button className="btn btn--secondary btn--sm" onClick={() => onDone(later)}>Later today</button>
          <button className="btn btn--secondary btn--sm" onClick={() => onDone(tomorrow9)}>Tomorrow, 09:00</button>
          <button className="btn btn--secondary btn--sm" onClick={() => onDone(nextWeek)}>Next Monday, 09:00</button>
        </div>
        <label className="field">
          <span className="field__label">Pick a date and time</span>
          <input className="input" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <p className="text-3">Reminders show as notifications while Notes is open or running in the background.</p>
      </div>
      <div className="modal__actions">
        {current && <button className="btn btn--ghost modal__aside" onClick={() => onDone(null)}><IconX /> Remove</button>}
        <button className="btn btn--secondary" onClick={() => onDone(undefined)}>Cancel</button>
        <button className="btn btn--primary" disabled={!value} onClick={() => onDone(new Date(value).getTime())}>Save</button>
      </div>
    </Modal>
  )
}
