import { useEffect, useRef, useState, type CSSProperties } from "react"

// ── The page behind everything, in the current label's look ──────────────────
// A fixed layer under the whole app. When the look changes the new one is added
// on top and fades in (the fallback for browsers without view transitions, see
// themeTransition.ts), then the old one is dropped. The first one never animates.

interface Layer { id: number, style: CSSProperties }

export function LabelBackdrop({ look }: { look: CSSProperties | null }) {
  const n = useRef(0)
  const [layers, setLayers] = useState<Layer[]>(() => (look ? [{ id: n.current++, style: look }] : []))
  const last = useRef(look)

  useEffect(() => {
    if (last.current === look) return
    last.current = look
    setLayers((cur) => (look ? [...cur, { id: n.current++, style: look }] : cur))
    // Fading to "no look": the old layers fade out, then go
    const t = setTimeout(() => setLayers((cur) => (look ? cur.slice(-1) : [])), 600)
    return () => clearTimeout(t)
  }, [look])

  return (
    <div className={`label-backdrop${look ? " is-on" : ""}`} aria-hidden="true">
      {layers.map((l, i) => <div key={l.id} className={`label-backdrop__layer${i === layers.length - 1 && look ? " is-current" : ""}`} style={l.style} />)}
    </div>
  )
}
