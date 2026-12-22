import { cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactElement } from "react"
import { createPortal } from "react-dom"

// ── Tooltip ───────────────────────────────────────────────────────────────────
// Instant, styled hint for icon buttons. Rendered in a portal on <body> with
// fixed positioning so a card's overflow can't clip it, and flipped/shifted to
// stay inside the viewport. Mouse hover and keyboard focus only (touch has no
// hover, and long-press already belongs to the OS). Hides on click, scroll,
// resize and Escape. The child keeps its own aria-label.

interface Props {
  label: string
  children: ReactElement<Record<string, unknown>>
  /** Preferred side; flips to the other if there isn't room. */
  side?: "top" | "bottom"
}

const GAP = 8
const EDGE = 8

export function Tooltip({ label, children, side = "top" }: Props) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const id = useId()

  const hide = useCallback(() => setAnchor(null), [])

  const props = children.props as Record<string, unknown>
  const call = (name: string, e: unknown) => { const f = props[name]; if (typeof f === "function") f(e) }

  const child = cloneElement(children, {
    "aria-describedby": anchor ? id : props["aria-describedby"],
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      call("onPointerEnter", e)
      if (e.pointerType === "touch") return
      setAnchor(e.currentTarget)
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => { call("onPointerLeave", e); hide() },
    onPointerDown: (e: PointerEvent<HTMLElement>) => { call("onPointerDown", e); hide() },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      call("onFocus", e)
      // Keyboard focus only, so a mouse click doesn't leave one stuck on.
      if (e.currentTarget.matches(":focus-visible")) setAnchor(e.currentTarget)
    },
    onBlur: (e: FocusEvent<HTMLElement>) => { call("onBlur", e); hide() },
  })

  return (
    <>
      {child}
      {anchor && <Bubble id={id} anchor={anchor} label={label} side={side} onHide={hide} />}
    </>
  )
}

function Bubble({ id, anchor, label, side, onHide }: { id: string, anchor: HTMLElement, label: string, side: "top" | "bottom", onHide: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number, left: number, below: boolean } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const a = anchor.getBoundingClientRect()
    const m = el.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight
    let below = side === "bottom"
    if (!below && a.top - m.height - GAP < EDGE) below = true
    else if (below && a.bottom + m.height + GAP > vh - EDGE) below = false
    const top = below ? a.bottom + GAP : a.top - m.height - GAP
    const left = Math.max(EDGE, Math.min(a.left + a.width / 2 - m.width / 2, vw - m.width - EDGE))
    setPos({ top, left, below })
  }, [anchor, label, side])

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onHide() }
    window.addEventListener("scroll", onHide, true)
    window.addEventListener("resize", onHide)
    window.addEventListener("keydown", key)
    // The anchor can vanish without a leave event (archived, re-rendered away).
    const watch = window.setInterval(() => { if (!anchor.isConnected) onHide() }, 250)
    return () => {
      window.removeEventListener("scroll", onHide, true)
      window.removeEventListener("resize", onHide)
      window.removeEventListener("keydown", key)
      window.clearInterval(watch)
    }
  }, [anchor, onHide])

  return createPortal(
    <div ref={ref} id={id} role="tooltip" className={`tooltip${pos?.below ? " is-below" : ""}`} style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }}>
      {label}
    </div>,
    document.body,
  )
}
