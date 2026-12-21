import { useEffect, useState } from "react"
import type { RichNode } from "../../shared/model"
import { headingsOf } from "../../shared/structure"

// ── Links to a note's headings, beside the text ───────────────────────────────
// Like the sidebar on a docs site. Clicking a link scrolls to that heading; the
// one you're reading is highlighted.

export function Outline({ body }: { body: RichNode | null }) {
  const headings = headingsOf(body)
  const [active, setActive] = useState(0)

  const targets = () => [...document.querySelectorAll<HTMLElement>(".editor__body .ProseMirror h1, .editor__body .ProseMirror h2")]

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

  const go = (i: number) => { targets()[i]?.scrollIntoView({ behavior: "smooth", block: "start" }); setActive(i) }

  return (
    <nav className="outline" aria-label="Headings in this note">
      <span className="outline__title">On this page</span>
      {headings.length === 0
        ? <span className="outline__empty text-3">Add a heading (H1 or H2) and it shows up here.</span>
        : headings.map((h, i) => (
          <button key={i} type="button" className={`outline__link outline__link--h${h.level}${i === active ? " is-active" : ""}`} onClick={() => go(i)}>{h.text}</button>
        ))}
    </nav>
  )
}
