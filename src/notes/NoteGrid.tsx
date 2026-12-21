import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { columnSpan, type Note } from "../../shared/model"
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

  const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gap")) || 14
  const count = Math.max(1, Math.floor((width + gap) / (cardWidth + gap)))
  const cell = (n: Note, style?: React.CSSProperties, cls?: string) => <div key={n.id} data-note={n.id} className={cls} style={style}>{render(n)}</div>

  if (layout === "list") {
    // Pinned notes can be wider than the 720px reading column. "wide" is 960px, "full" the whole board
    return (
      <div ref={ref} className="board board--list">
        {notes.map((n) => {
          const w = columnSpan(n, 2)
          return cell(n, undefined, w > 1 ? (n.pinnedWidth === "full" ? "board__cell--full" : "board__cell--wide") : undefined)
        })}
      </div>
    )
  }
  if (layout === "grid") {
    return (
      <div ref={ref} className="board board--grid">
        {notes.map((n) => {
          const span = columnSpan(n, count)
          return cell(n, span > 1 ? { gridColumn: span >= count ? "1 / -1" : `span ${span}` } : undefined, "board__cell")
        })}
      </div>
    )
  }

  // Masonry. A wider pinned note sits at the left of its own band, and the next cards
  // fill the columns beside it until they're about as tall as it is.
  const hOf = (n: Note) => (heights.current.get(n.id) ?? estimate(n)) + gap
  const bands: { lead: Note | null, span: number, cols: Note[][] }[] = []
  const fill = (cols: Note[][], colH: number[], n: Note) => {
    let i = 0
    for (let c = 1; c < cols.length; c++) if (colH[c] < colH[i] - 1) i = c
    cols[i].push(n)
    colH[i] += hOf(n)
  }
  for (let k = 0; k < notes.length;) {
    const n = notes[k]
    const span = columnSpan(n, count)
    if (span > 1) {
      const side = count - span
      const cols: Note[][] = Array.from({ length: side }, () => [])
      const colH = new Array(side).fill(0)
      k++
      while (side > 0 && k < notes.length && columnSpan(notes[k], count) === 1 && Math.min(...colH) < hOf(n)) fill(cols, colH, notes[k++])
      bands.push({ lead: n, span, cols })
    } else {
      const cols: Note[][] = Array.from({ length: count }, () => [])
      const colH = new Array(count).fill(0)
      while (k < notes.length && columnSpan(notes[k], count) === 1) fill(cols, colH, notes[k++])
      bands.push({ lead: null, span: 1, cols })
    }
  }
  return (
    <div ref={ref} className="board__bands">
      {bands.map((b, bi) => (
        <div key={bi} className="board board--masonry" style={{ "--cols": count } as React.CSSProperties}>
          {b.lead && <div className="board__col" style={{ gridColumn: `span ${b.span}` }}>{cell(b.lead)}</div>}
          {b.cols.map((col, i) => <div key={i} className="board__col">{col.map((n) => cell(n))}</div>)}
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
