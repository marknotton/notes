import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

// ── Popover ───────────────────────────────────────────────────────────────────
// Anchored to a button, rendered in a portal so cards' overflow can't clip it.
// Closes on outside click and Escape.

interface Props {
  anchor: HTMLElement | null
  onClose: () => void
  children: ReactNode
  align?: "start" | "end"
  className?: string
}

export function Popover({ anchor, onClose, children, align = "start", className = "" }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number, left: number } | null>(null)

  useLayoutEffect(() => {
    if (!anchor || !ref.current) return
    const a = anchor.getBoundingClientRect()
    const m = ref.current.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight
    let left = align === "end" ? a.right - m.width : a.left
    left = Math.max(8, Math.min(left, vw - m.width - 8))
    let top = a.bottom + 6
    if (top + m.height > vh - 8) top = Math.max(8, a.top - m.height - 6)
    setPos({ top, left })
  }, [anchor, align])

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || anchor?.contains(t)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose() } }
    document.addEventListener("pointerdown", down, true)
    window.addEventListener("keydown", key, true)
    return () => { document.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key, true) }
  }, [anchor, onClose])

  return createPortal(
    <div ref={ref} className={`menu ${className}`} style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999 }} role="menu">
      {children}
    </div>,
    document.body
  )
}

/** A button that toggles a popover */
export function usePopover() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return {
    anchor,
    open: (el: HTMLElement) => setAnchor((cur) => (cur === el ? null : el)),
    close: () => setAnchor(null)
  }
}
