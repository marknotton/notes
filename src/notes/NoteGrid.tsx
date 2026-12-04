import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import type { Note } from "../../shared/model"
import type { Layout } from "../lib/settings"

// ── Masonry, grid and list layouts ────────────────────────────────────────────
// Masonry places each card in the shortest column, in reading order, using
// measured heights (ResizeObserver), so it reads left to right like a page
// rather than top to bottom like CSS columns.

interface Props {
  notes: Note[]
  layout: Layout
  cardWidth: number
  render: (n: Note) => ReactNode
}

export function NoteGrid({ notes, layout, cardWidth, render }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const heights = useRef(new Map<string, number>())
  const [, bump] = useState(0)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Measure cards so columns stay balanced as content changes
  useLayoutEffect(() => {
    if (layout !== "masonry" || !ref.current) return
    const els = ref.current.querySelectorAll<HTMLElement>("[data-note]")
    let changed = false
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.note!
        const h = Math.round(e.contentRect.height)
        if (heights.current.get(id) !== h) { heights.current.set(id, h); changed = true }
      }
      if (changed) { changed = false; bump((x) => x + 1) }
    })
    els.forEach((el) => ro.observe(el))
    return () => ro.disconnect()
  })

  if (layout === "list") {
    return <div ref={ref} className="board board--list">{notes.map((n) => <div key={n.id} data-note={n.id}>{render(n)}</div>)}</div>
  }
  if (layout === "grid") {
    return <div ref={ref} className="board board--grid">{notes.map((n) => <div key={n.id} data-note={n.id} className="board__cell">{render(n)}</div>)}</div>
  }

  const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gap")) || 14
  const count = Math.max(1, Math.floor((width + gap) / (cardWidth + gap)))
  const cols: Note[][] = Array.from({ length: count }, () => [])
  const colH = new Array(count).fill(0)
  for (const n of notes) {
    let i = 0
    for (let c = 1; c < count; c++) if (colH[c] < colH[i] - 1) i = c
    cols[i].push(n)
    colH[i] += (heights.current.get(n.id) ?? estimate(n)) + gap
  }
  return (
    <div ref={ref} className="board board--masonry" style={{ "--cols": count } as React.CSSProperties}>
      {cols.map((col, i) => (
        <div key={i} className="board__col">
          {col.map((n) => <div key={n.id} data-note={n.id}>{render(n)}</div>)}
        </div>
      ))}
    </div>
  )
}

/** A first guess at a card's height before it has been measured */
function estimate(n: Note): number {
  const text = n.bodyText.length + n.items.length * 30
  return 90 + Math.min(320, text / 2) + (n.title ? 24 : 0) + (n.attachments.length ? 140 : 0)
}
