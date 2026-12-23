import { useEffect, useRef } from "react"
import { createPortal } from "react-dom"
import { featuredPictures, liveItems, type Note } from "../../shared/model"
import { backgroundCss, colourStyle } from "../lib/backgrounds"
import { pictureReady } from "../lib/cardImage"
import { AttachmentStrip } from "./AttachmentStrip"
import { EmbedOpen, EmbedTrail } from "./NoteEmbed"
import { LinkPreviewCard } from "./LinkPreviewCard"
import { Linkified, RichPreview } from "./RichPreview"

// ── A note laid out to be photographed ────────────────────────────────────────
// The card as it looks on the board, but all of it: no height limit, no fade,
// no buttons, and nothing that only shows on hover. It is drawn off screen, then
// handed to renderCard (src/lib/cardImage.ts) to become a picture. Bank card
// details are never drawn, and it only ever shows what the open note shows.

/** Width of the picture in CSS pixels. Fixed, so a note comes out the same on a phone and on a desktop */
export const SHOT_WIDTH = 560

export function CardShot({ note: n, onReady }: { note: Note, onReady: (el: HTMLElement) => void }) {
  const root = useRef<HTMLDivElement>(null)
  const done = useRef(onReady); done.current = onReady
  useEffect(() => {
    const el = root.current
    if (!el) return
    let live = true
    // A beat for the pictures to be read from this device, then wait for them
    void new Promise((r) => setTimeout(r, 60)).then(() => pictureReady(el)).then(() => { if (live) done.current(el) })
    return () => { live = false }
  }, [])

  const items = liveItems(n.items).filter((i) => i.text.trim() || i.description)
  const bg = backgroundCss(n.background)
  const page = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#ffffff"
  const pictured = featuredPictures(n).length > 0
  const tasks = n.type === "checklist" && items.length > 0

  return createPortal(
    <div ref={root} className="shot" aria-hidden="true" style={{ width: SHOT_WIDTH, background: page }}>
      {/* An included note shows its text here, not a button to open it */}
      <EmbedOpen.Provider value={null}>
        <article className={`card shot__card${n.colour !== "default" ? " card--coloured" : ""}${n.background ? " card--bg" : ""}`}
          style={{ ...colourStyle(n.colour), backgroundImage: bg.backgroundImage, backgroundSize: bg.backgroundSize }}>
          {pictured && <AttachmentStrip note={n} compact />}
          {n.title && <h3 className="card__title">{n.title}</h3>}
          <RichPreview doc={n.body} maxBlocks={Infinity} pictures={n.attachments} hostId={n.id} exact />
          {tasks && (
            <EmbedTrail.Provider value={[n.id]}>
              <div className="rich rich--preview">
                <ul className="rich__tasks">
                  {items.map((i) => i.heading ? <li key={i.id} className="rich__heading">{i.text}</li> : i.description ? <li key={i.id} className="rich__desc" style={{ marginLeft: `${i.indent * 1.25}em` }}><RichPreview doc={i.description} maxBlocks={Infinity} pictures={n.attachments} hostId={n.id} exact /></li> : <li key={i.id} className={i.done ? "is-done" : ""} style={{ marginLeft: `${i.indent * 1.25}em` }}><span className="rich__tick" aria-hidden>{i.done ? "☑" : "☐"}</span><div><Linkified text={i.text} /></div></li>)}
                </ul>
              </div>
            </EmbedTrail.Provider>
          )}
          {n.links.filter((l) => l.title || l.description || l.image).map((l) => <LinkPreviewCard key={l.url} link={l} compact />)}
          {n.labels.length > 0 && <div className="card__meta">{n.labels.map((l) => <span key={l} className="pill">{l}</span>)}</div>}
        </article>
      </EmbedOpen.Provider>
    </div>,
    document.body
  )
}
