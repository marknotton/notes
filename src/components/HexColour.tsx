import { useEffect, useState } from "react"
import { parseHex } from "../lib/backgrounds"

/**
 * A colour picker plus a box to type or paste a hex code (#5b4bdb, 5b4bdb or
 * #5bd). The text only applies once it's a valid colour.
 */
export function HexColour({ value, fallback, onChange, label }: { value: string | null, fallback: string, onChange: (hex: string) => void, label: string }) {
  const shown = value ?? fallback
  const [text, setText] = useState(shown)
  useEffect(() => setText(value ?? fallback), [value, fallback])
  const bad = text.trim() !== "" && !parseHex(text)
  return (
    <span className="hexfield">
      <input type="color" className="hexfield__picker" aria-label={`${label}: pick a colour`} value={shown} onChange={(e) => onChange(e.target.value.toLowerCase())} />
      <input
        className={`input hexfield__text${bad ? " is-invalid" : ""}`} aria-label={`${label}: hex code`} aria-invalid={bad} spellCheck={false} maxLength={9}
        value={text} placeholder="#5b4bdb"
        onChange={(e) => { setText(e.target.value); const h = parseHex(e.target.value); if (h) onChange(h) }}
        onBlur={() => setText(parseHex(text) ?? shown)}
      />
    </span>
  )
}
