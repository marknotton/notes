import { memo, type MouseEvent } from "react"
import { liveItems, type Note } from "../../shared/model"
import { IconArchive, IconBell, IconCheckbox, IconLock, IconPalette, IconPin, IconRestore, IconShield, IconTrash, IconUnarchive, IconUsers, IconPaperclip, IconCheck } from "../icons"
import { backgroundCss, colourVar } from "../lib/backgrounds"
import { RichPreview } from "./RichPreview"
import { formatWhen, formatEdited } from "./format"
import { nextReminder } from "./view"
import { LinkPreviewCard } from "./LinkPreviewCard"
import { AttachmentStrip } from "./AttachmentStrip"

// ── A note on the board ───────────────────────────────────────────────────────

export interface CardActions {
  open: (n: Note) => void
  pin: (n: Note) => void
  archive: (n: Note) => void
  trash: (n: Note) => void
  restore: (n: Note) => void
  purge: (n: Note) => void
  colour: (n: Note, anchor: HTMLElement) => void
  toggleItem: (n: Note, itemId: string) => void
  select: (n: Note, additive: boolean) => void
}

interface Props {
  note: Note
  actions: CardActions
  selected: boolean
  selecting: boolean
  pending: boolean
  unlocked: boolean
  showMeta: boolean
  groupNames: (ids: string[]) => string[]
}

export const NoteCard = memo(function NoteCard({ note: n, actions, selected, selecting, pending, unlocked, showMeta, groupNames }: Props) {
  const hidden = n.sensitivity !== "none" && !unlocked
  const items = liveItems(n.items).filter((i) => i.text.trim())
  const open = items.filter((i) => !i.done)
  const ticked = items.length - open.length
  const reminder = nextReminder(n)
  const bg = backgroundCss(n.background)
  const inBin = !!n.trashedAt

  const click = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest("button, a, input")) return
    if (selecting || e.metaKey || e.ctrlKey || e.shiftKey) actions.select(n, true)
    else actions.open(n)
  }
  const stop = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn() }

  return (
    <article
      className={`card${n.colour !== "default" ? " card--coloured" : ""}${selected ? " is-selected" : ""}${n.background ? " card--bg" : ""}`}
      style={{ background: colourVar(n.colour), backgroundImage: bg.backgroundImage, backgroundSize: bg.backgroundSize }}
      onClick={click}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) actions.open(n) }}
      tabIndex={0}
      aria-label={n.title || (hidden ? "Locked note" : "Untitled note")}
    >
      <button className="card__select" aria-label={selected ? "Deselect" : "Select"} aria-pressed={selected} onClick={stop(() => actions.select(n, true))}><IconCheck /></button>
      {!inBin && (
        <button className={`btn btn--icon btn--sm card__pin${n.pinned ? " is-on" : ""}`} aria-label={n.pinned ? "Unpin" : "Pin"} title={n.pinned ? "Unpin" : "Pin"} onClick={stop(() => actions.pin(n))}>
          <IconPin filled={n.pinned} />
        </button>
      )}

      {!hidden && n.attachments.length > 0 && <AttachmentStrip note={n} compact />}

      {n.title && !hidden && <h3 className="card__title">{n.title}</h3>}

      {hidden ? (
        <div className="card__locked">
          {n.sensitivity === "encrypted" ? <IconShield /> : <IconLock />}
          <span>{n.sensitivity === "encrypted" ? "Encrypted note" : "Locked note"}</span>
        </div>
      ) : n.type === "checklist" ? (
        <ul className="card__checks">
          {open.slice(0, 8).map((i) => (
            <li key={i.id} style={{ "--indent": i.indent } as React.CSSProperties}>
              <button className="card__check" role="checkbox" aria-checked={false} aria-label={`Tick ${i.text}`} onClick={stop(() => actions.toggleItem(n, i.id))}><IconCheckbox /></button>
              <span>{i.text || " "}</span>
            </li>
          ))}
          {open.length > 8 && <li className="text-3">+ {open.length - 8} more</li>}
          {ticked > 0 && <li className="text-3 card__ticked">+ {ticked} ticked</li>}
        </ul>
      ) : (
        <RichPreview doc={n.body} />
      )}

      {!hidden && n.links.slice(0, 1).map((l) => <LinkPreviewCard key={l.url} link={l} compact />)}

      {showMeta && (
        <div className="card__meta">
          {Number.isFinite(reminder) && <span className={`pill${reminder < Date.now() ? " pill--overdue" : ""}`}><IconBell width={11} height={11} /> {formatWhen(reminder)}</span>}
          {groupNames(n.groupIds).map((g) => <span key={g} className="pill pill--accent"><IconUsers width={11} height={11} /> {g}</span>)}
          {n.sharedWith.length > 0 && <span className="pill" title="Shared with people"><IconUsers width={11} height={11} /> {n.sharedWith.length}</span>}
          {n.labels.map((l) => <span key={l} className="pill">{l}</span>)}
          {n.attachments.length > 0 && hidden && <span className="pill"><IconPaperclip width={11} height={11} /> {n.attachments.length}</span>}
          {n.conflictOf && <span className="pill pill--warning">Conflict copy</span>}
        </div>
      )}

      <footer className="card__foot">
        <span className="card__edited text-3" title={new Date(n.updatedAt).toLocaleString("en-GB")}>
          {pending && <span className="card__pending" title="Saved on this device, waiting to sync" />}
          {formatEdited(n.updatedAt)}
        </span>
        <div className="card__actions">
          {inBin ? (
            <>
              <button className="btn btn--icon btn--sm" aria-label="Restore" title="Restore" onClick={stop(() => actions.restore(n))}><IconRestore /></button>
              <button className="btn btn--icon btn--sm" aria-label="Delete for good" title="Delete for good" onClick={stop(() => actions.purge(n))}><IconTrash /></button>
            </>
          ) : (
            <>
              <button className="btn btn--icon btn--sm" aria-label="Colour" title="Colour and background" onClick={(e) => { e.stopPropagation(); actions.colour(n, e.currentTarget) }}><IconPalette /></button>
              <button className="btn btn--icon btn--sm" aria-label={n.archived ? "Restore from archive" : "Archive"} title={n.archived ? "Restore from archive" : "Archive"} onClick={stop(() => actions.archive(n))}>{n.archived ? <IconUnarchive /> : <IconArchive />}</button>
              <button className="btn btn--icon btn--sm" aria-label="Move to bin" title="Move to bin" onClick={stop(() => actions.trash(n))}><IconTrash /></button>
            </>
          )}
        </div>
      </footer>
    </article>
  )
})
