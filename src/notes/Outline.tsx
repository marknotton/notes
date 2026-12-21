import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { RichNode } from "../../shared/model"
import { headingsOf } from "../../shared/structure"
import type { NoteStore } from "../lib/store/noteStore"

// ── Links to a note's headings, beside the text ───────────────────────────────
// Like the sidebar on a docs site. Clicking a link scrolls to that heading; the
// one you're reading is highlighted.

export function Outline({ body, store, hostId }: { body: RichNode | null, store: NoteStore, hostId: string }) {
  // Re-reads when an included note is renamed
  useSyncExternalStore(store.subscribe, store.getSnapshot)
  const headings = headingsOf(body, store.get.bind(store), hostId)
  const [active, setActive] = useState(0)
  const nav = useRef<HTMLElement>(null)

  // The top-level blocks the list has an entry for, in document order: headings with words in them, and includes that can be shown.
  // (An include's block sits inside a wrapper the editor adds, so it's found by what's in it, not by being a direct child.)
  const targets = () => [...(document.querySelector(".editor__body .ProseMirror")?.children ?? [])].filter((el): el is HTMLElement => {
    if (el.matches("h1, h2")) return !!el.textContent?.trim()
    const box = el.matches(".embed-wrap") ? el : el.querySelector(".embed-wrap")
    return !!box && !box.querySelector(".embed--missing") && !box.matches(".embed--missing")
  })

  useEffect(() => {
    const scroller = document.querySelector<HTMLElement>(".editor__body")
    if (!scroller) return
    const onScroll = () => {
      const top = scroller.getBoundingClientRect().top + 24
      let current = 0
      targets().forEach((el, i) => { if (el.getBoundingClientRect().top <= top) current = i })
      setActive(current)
    }
    onScroll()
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [headings.length])

  // Keep the highlighted link in view as the text scrolls: along the row of chips on a phone, down the list on a wide screen.
  // Only the strip itself moves, never the page around it.
  useEffect(() => {
    const strip = nav.current
    const link = strip?.querySelector<HTMLElement>(".outline__link.is-active")
    if (!strip || !link) return
    const s = strip.getBoundingClientRect(), l = link.getBoundingClientRect()
    const left = l.left - s.left - (strip.clientWidth - l.width) / 2
    const top = l.top - s.top - (strip.clientHeight - l.height) / 2
    const row = strip.scrollWidth > strip.clientWidth
    const column = strip.scrollHeight > strip.clientHeight
    if (row) strip.scrollBy({ left, behavior: "smooth" })
    else if (column) strip.scrollBy({ top, behavior: "smooth" })
  }, [active])

  const go = (i: number) => { targets()[i]?.scrollIntoView({ behavior: "smooth", block: "start" }); setActive(i) }

  return (
    <nav ref={nav} className="outline" aria-label="Headings in this note">
      <span className="outline__title">On this page</span>
      {headings.length === 0
        ? <span className="outline__empty text-3">Add a heading (H1 or H2), or include a note, and it shows up here.</span>
        : headings.map((h, i) => (
          <button key={i} type="button" className={`outline__link outline__link--h${h.level}${h.noteId ? " outline__link--note" : ""}${i === active ? " is-active" : ""}`} onClick={() => go(i)}>{h.text}</button>
        ))}
    </nav>
  )
}
