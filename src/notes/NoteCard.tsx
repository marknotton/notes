import { WalletCard } from "./WalletCard"
import { memo, type MouseEvent } from "react"
import { featuredPictures, isLabelOnly, liveItems, type Note } from "../../shared/model"
import { IconArchive, IconBell, IconCheckbox, IconLock, IconPalette, IconPin, IconRestore, IconShield, IconTrash, IconUnarchive, IconUsers, IconPaperclip, IconCheck, IconCopy, IconEyeOff } from "../icons"
import { backgroundCss, colourStyle } from "../lib/backgrounds"
import { Linkified, RichPreview } from "./RichPreview"
import { formatWhen, formatEditedBy, editedTitle } from "./format"
import { nextReminder } from "./view"
import { LinkPreviewCard } from "./LinkPreviewCard"
import { AttachmentStrip } from "./AttachmentStrip"
import { Tooltip } from "../components/Tooltip"

// ── A note on the board ───────────────────────────────────────────────────────

export interface CardActions {
  open: (n: Note) => void
  pin: (n: Note) => void
  archive: (n: Note) => void
  trash: (n: Note) => void
  restore: (n: Note) => void
  purge: (n: Note) => void
  colour: (n: Note, anchor: HTMLElement) => void
  pictures: (n: Note, anchor: HTMLElement) => void
  copy: (n: Note) => void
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
  /** Who is looking, so "by you" can be told apart from someone else */
  me: string | null
}

export const NoteCard = memo(function NoteCard({ note: n, actions, selected, selecting, pending, unlocked, showMeta, groupNames, me }: Props) {
  const hidden = n.sensitivity !== "none" && !unlocked
  const items = liveItems(n.items).filter((i) => i.text.trim() || i.description)
  const open = items.filter((i) => !i.done)
  const ticked = items.filter((i) => i.done && !i.description).length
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
      style={{ ...colourStyle(n.colour), backgroundImage: bg.backgroundImage, backgroundSize: bg.backgroundSize }}
      onClick={click}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) actions.open(n) }}
      tabIndex={0}
      aria-label={n.title || (hidden ? "Locked note" : "Untitled note")}
    >
      <button className="card__select" aria-label={selected ? "Deselect" : "Select"} aria-pressed={selected} onClick={stop(() => actions.select(n, true))}><IconCheck /></button>
      {!inBin && (
        <Tooltip label={n.pinned ? "Unpin" : "Pin"}><button className={`btn btn--icon btn--sm card__pin${n.pinned ? " is-on" : ""}`} aria-label={n.pinned ? "Unpin" : "Pin"} onClick={stop(() => actions.pin(n))}>
          <IconPin filled={n.pinned} />
        </button></Tooltip>
      )}

      {!hidden && n.card && <WalletCard card={n.card} title={n.title} />}

      {!hidden && !n.card && featuredPictures(n).length > 0 && (
        <div style={{ display: "contents" }} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); actions.pictures(n, e.target instanceof HTMLElement ? (e.target.closest(".pic") as HTMLElement | null) ?? e.currentTarget : e.currentTarget) }}>
          <AttachmentStrip note={n} compact />
        </div>
      )}

      {n.title && !hidden && !n.card && <h3 className="card__title">{n.title}</h3>}

      {hidden ? <HiddenPreview n={n} /> : n.type === "checklist" ? (
        <>
        {n.bodyText && <RichPreview doc={n.body} maxBlocks={3} pictures={n.attachments} hostId={n.id} />}
        <ul className="card__checks">
          {open.slice(0, 8).map((i) => (
            i.heading ? <li key={i.id} className="card__heading">{i.text}</li> :
            i.description ? <li key={i.id} className="card__desc" style={{ "--indent": i.indent } as React.CSSProperties}><RichPreview doc={i.description} maxBlocks={2} pictures={n.attachments} hostId={n.id} /></li> :
            <li key={i.id} style={{ "--indent": i.indent } as React.CSSProperties}>
              <button className="card__check" role="checkbox" aria-checked={false} aria-label={`Tick ${i.text}`} onClick={stop(() => actions.toggleItem(n, i.id))}><IconCheckbox /></button>
              <span>{i.text ? <Linkified text={i.text} /> : " "}</span>
            </li>
          ))}
          {open.length > 8 && <li className="text-3">+ {open.length - 8} more</li>}
          {ticked > 0 && <li className="text-3 card__ticked">+ {ticked} ticked</li>}
        </ul>
        </>
      ) : (
        <RichPreview doc={n.body} pictures={n.attachments} hostId={n.id} />
      )}

      {!hidden && n.links.filter((l) => l.title || l.description || l.image).slice(0, 1).map((l) => <LinkPreviewCard key={l.url} link={l} compact />)}

      {showMeta && (
        <div className="card__meta">
          {Number.isFinite(reminder) && <span className={`pill${reminder < Date.now() ? " pill--overdue" : ""}`}><IconBell width={11} height={11} /> {formatWhen(reminder)}</span>}
          {groupNames(n.groupIds).map((g) => <span key={g} className="pill pill--accent"><IconUsers width={11} height={11} /> {g}</span>)}
          {n.sharedWith.length > 0 && <span className="pill" title="Shared with people"><IconUsers width={11} height={11} /> {n.sharedWith.length}</span>}
          {n.labels.map((l) => <span key={l} className="pill">{l}</span>)}
          {isLabelOnly(n) && <span className="pill" title="Kept off the main Notes board"><IconEyeOff width={11} height={11} /> Label only</span>}
          {n.attachments.length > 0 && hidden && <span className="pill"><IconPaperclip width={11} height={11} /> {n.attachments.length}</span>}
          {n.conflictOf && <span className="pill pill--warning">Conflict copy</span>}
        </div>
      )}

      <footer className="card__foot">
        <span className="card__edited text-3" title={editedTitle(n, me)}>
          {pending && <span className="card__pending" title="Saved on this device, waiting to sync" />}
          {formatEditedBy(n, me)}
        </span>
        <div className="card__actions">
          {inBin ? (
            <>
              <Tooltip label="Restore"><button className="btn btn--icon btn--sm" aria-label="Restore" onClick={stop(() => actions.restore(n))}><IconRestore /></button></Tooltip>
              <Tooltip label="Delete for good"><button className="btn btn--icon btn--sm" aria-label="Delete for good" onClick={stop(() => actions.purge(n))}><IconTrash /></button></Tooltip>
            </>
          ) : (
            <>
              {!hidden && <Tooltip label="Copy text"><button className="btn btn--icon btn--sm" aria-label="Copy text" onClick={stop(() => actions.copy(n))}><IconCopy /></button></Tooltip>}
              <Tooltip label="Colour and background"><button className="btn btn--icon btn--sm" aria-label="Colour" onClick={(e) => { e.stopPropagation(); actions.colour(n, e.currentTarget) }}><IconPalette /></button></Tooltip>
              <Tooltip label={n.archived ? "Restore from archive" : "Archive"}><button className="btn btn--icon btn--sm" aria-label={n.archived ? "Restore from archive" : "Archive"} onClick={stop(() => actions.archive(n))}>{n.archived ? <IconUnarchive /> : <IconArchive />}</button></Tooltip>
              <Tooltip label="Move to bin"><button className="btn btn--icon btn--sm" aria-label="Move to bin" onClick={stop(() => actions.trash(n))}><IconTrash /></button></Tooltip>
            </>
          )}
        </div>
      </footer>
    </article>
  )
})

// ── Hidden notes ──────────────────────────────────────────────────────────────
// A locked or encrypted card keeps roughly the size and shape of its content,
// drawn as grey bars like a page that's still loading, so the board doesn't
// collapse and you can tell notes apart. Locked notes use their real lengths;
// encrypted notes (whose text we can't read) use the size of the ciphertext.

/** A number from 0 to 1 that's always the same for the same text */
function seeded(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1000) / 1000 }
}

function HiddenPreview({ n }: { n: Note }) {
  const encrypted = n.sensitivity === "encrypted"
  const rand = seeded(n.id)
  // Approximate characters of content
  const chars = encrypted
    ? Math.max(0, Math.round(((n.cipher?.ct.length ?? 0) * 3) / 4) - 90)
    : n.bodyText.length + liveItems(n.items).reduce((t, i) => t + i.text.length, 0)
  const checklist = n.type === "checklist"
  const rows = Math.max(1, Math.min(checklist ? 8 : 9, Math.round(chars / (checklist ? 22 : 34))))
  const titleW = !encrypted && n.title ? Math.min(90, 25 + n.title.length * 3) : 45 + rand() * 30
  return (
    <div className="card__hidden" role="img" aria-label={encrypted ? "Encrypted note" : "Locked note"}>
      <div className="card__hiddenhead">{encrypted ? <IconShield /> : <IconLock />}<span className="skel skel--title" style={{ width: `${titleW}%` }} /></div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`card__hiddenrow${checklist ? " is-check" : ""}`}>
          {checklist && <span className="skel skel--box" />}
          <span className="skel" style={{ width: `${i === rows - 1 && !checklist ? 35 + rand() * 30 : 62 + rand() * 38}%` }} />
        </div>
      ))}
    </div>
  )
}
