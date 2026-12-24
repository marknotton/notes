import type { ReactNode } from "react"
import type { Note } from "../../shared/model"
import { featuredPictures } from "../../shared/model"
import { Modal } from "../components/Dialogs"
import { Toggle } from "../components/SettingsDialog"
import { outlineOn } from "../../shared/embeds"
import { headingsOf } from "../../shared/structure"
import { isTouchDevice } from "../lib/platform"

// ── Settings for one note ─────────────────────────────────────────────────────
// A dialog on top of the open note. Every row says what it does. The buttons in
// the note's footer are shortcuts to some of these.

export interface NoteSettingsActions {
  setReminder: () => void
  openColour: (anchor: HTMLElement) => void
  openLabels: (anchor: HTMLElement) => void
  share?: () => void
  sensitivity?: () => void
  addLink?: () => void
  /** Absent for checklists, which have no text to put notes in */
  includeNotes?: () => void
  pictureAdd: () => void
  pictureRemove: () => void
  toggleCard: (on: boolean) => void
  toggleChecklist: (on: boolean) => void
  copyText: () => void
  copyMarkdown: () => void
  /** Opens the version history. Absent where there's no account to keep it in */
  history?: () => void
  copyId: () => void
  copyLink: () => void
  copyReference: () => void
  saveImage: () => void
  /** Absent where the browser can't put a picture on the clipboard */
  copyImage?: () => void
  duplicate: () => void
  trash: () => void
}

interface Props { note: Note, set: (p: Partial<Note>) => void, actions: NoteSettingsActions, onClose: () => void, reminderText: string }

function Section({ title, children }: { title: string, children: ReactNode }) {
  return <section className="nset__section"><h3>{title}</h3>{children}</section>
}

function Line({ label, hint, children }: { label: string, hint: string, children: ReactNode }) {
  return (
    <div className="nset__row">
      <div><strong>{label}</strong><span className="text-3">{hint}</span></div>
      <div className="nset__control">{children}</div>
    </div>
  )
}

export function NoteSettings({ note, set, actions, onClose, reminderText }: Props) {
  const pics = featuredPictures(note).length
  const headings = headingsOf(note.body).length
  const encrypted = note.sensitivity === "encrypted"
  return (
    <Modal onCancel={onClose} wide className="nset">
      <h2 className="modal__title">Note settings</h2>
      <div className="modal__body nset__body">
        <Section title="Reading">
          <Line label="Outline sidebar" hint={headings ? `Shows links to this note's headings (H1 and H2), and to any notes included in it, beside the text so you can jump straight to a section. It's on by default for a note that includes other notes. ${headings} headings found now.` : "Shows links to this note's headings (H1 and H2) beside the text, like a docs site. Add a heading and it appears."}>
            <Toggle label="Outline sidebar" checked={outlineOn(note)} onChange={(outline) => set({ outline })} />
          </Line>
          <Line label="Subheadings of included notes" hint="For a note that includes others: lists the H2 headings of each included note under its name in the outline sidebar, so you can jump to a section inside it. Needs the outline sidebar on.">
            <Toggle label="Subheadings of included notes" checked={!!note.outlineNested} onChange={(outlineNested) => set({ outlineNested })} />
          </Line>
          <Line label="Sidebar heading" hint="What this note is called in the outline sidebar of a note that includes it. Leave it empty to use the note's title.">
            <input className="input nset__input" value={note.outlineTitle ?? ""} maxLength={80} placeholder={note.title || "Untitled note"} aria-label="Sidebar heading" onChange={(e) => set({ outlineTitle: e.target.value })} />
          </Line>
          {actions.includeNotes && (
            <Line label="Include other notes" hint="Shows other notes inside this one, live, as if they were part of it. Edit an included note and this one updates. Any note that includes others works as a master note, so split a big note into smaller ones and include them here.">
              <button className="btn btn--sm btn--secondary" onClick={actions.includeNotes}>Include notes…</button>
            </Line>
          )}
          <Line label="Checklist" hint="Turns the note into a list of items you can tick off. Any text you've written stays on top as a description. Switch it off to go back to plain text.">
            <Toggle label="Checklist" checked={note.type === "checklist"} onChange={actions.toggleChecklist} />
          </Line>
        </Section>

        <Section title="Picture and look">
          <Line label="Card picture" hint="One picture shown at the top of the card and the open note. Pictures inside the text are added with the picture button in the text toolbar.">
            <button className="btn btn--sm btn--secondary" onClick={actions.pictureAdd}>{pics ? "Change picture" : "Add a picture"}</button>
            {pics > 0 && <button className="btn btn--sm btn--ghost" onClick={actions.pictureRemove}>Remove</button>}
          </Line>
          <Line label="Colour and background" hint="The note's colour on the board, or a pattern or picture behind it.">
            <button className="btn btn--sm btn--secondary" onClick={(e) => actions.openColour(e.currentTarget)}>Change</button>
          </Line>
        </Section>

        <Section title="Organise">
          <Line label="Pinned" hint="Keeps the note at the top of the board.">
            <Toggle label="Pinned" checked={note.pinned} onChange={(pinned) => set({ pinned })} />
          </Line>
          <Line label="Pinned card width" hint={note.pinned ? "How wide this card is on the board: one column, two columns, or the whole row. Handy for a master or dashboard note. On a narrow screen it just fills the width." : "Pin the note first. A pinned card can be made wider than the others on the board."}>
            <div className="segmented" role="group" aria-label="Pinned card width">
              {([["normal", "Normal"], ["wide", "Wide"], ["full", "Full width"]] as const).map(([v, t]) => (
                <button key={v} type="button" disabled={!note.pinned} aria-pressed={(note.pinnedWidth ?? "normal") === v} onClick={() => set({ pinnedWidth: v === "normal" ? null : v })}>{t}</button>
              ))}
            </div>
          </Line>
          <Line label="Archived" hint="Tucks the note away without deleting it. Find it again under Archive.">
            <Toggle label="Archived" checked={note.archived} onChange={(archived) => set({ archived })} />
          </Line>
          <Line label="Labels" hint="Group notes by topic. Labels appear in the sidebar.">
            <button className="btn btn--sm btn--secondary" onClick={(e) => actions.openLabels(e.currentTarget)}>{note.labels.length ? `${note.labels.length} set` : "Add labels"}</button>
          </Line>
          <Line label="Only show in its labels" hint={note.labels.length ? "Keeps this note off the main Notes board. It still shows under its labels, in search, and when it's included in another note. Handy for notes that feed a pinned master note." : "Add a label first. A note with a label can be kept off the main Notes board so it only shows under that label."}>
            <Toggle label="Only show in its labels" checked={!!note.labelOnly && note.labels.length > 0} disabled={!note.labels.length} onChange={(labelOnly) => set({ labelOnly })} />
          </Line>
          <Line label="Reminder" hint="Get a nudge at a time you choose.">
            <button className="btn btn--sm btn--secondary" onClick={actions.setReminder}>{reminderText}</button>
          </Line>
          {actions.share && (
            <Line label="Groups and sharing" hint="Put this note in up to five groups, or share it with one person. Everyone it's shared with can read and edit it. Not available for encrypted notes.">
              <button className="btn btn--sm btn--secondary" onClick={actions.share}>{note.groupIds.length ? `In ${note.groupIds.length} ${note.groupIds.length === 1 ? "group" : "groups"}` : "Add to a group…"}</button>
            </Line>
          )}
          {actions.addLink && (
            <Line label="Link preview" hint="Adds a card with a title and picture for a web address.">
              <button className="btn btn--sm btn--secondary" onClick={actions.addLink}>Add a link</button>
            </Line>
          )}
        </Section>

        <Section title="Privacy and cards">
          <Line label="Privacy" hint={encrypted ? "Encrypted: the text is scrambled on your devices, so only your passphrase opens it. It can't be searched or read by the API." : note.sensitivity === "locked" ? "Locked: hidden behind your PIN on this device. It isn't encrypted." : "Not private. Lock it behind a PIN, or encrypt it so only you can read it."}>
            {actions.sensitivity && <button className="btn btn--sm btn--secondary" onClick={actions.sensitivity}>{encrypted ? "Manage" : "Lock or encrypt…"}</button>}
          </Line>
          <Line label="Bank card" hint={note.card ? "This note shows a card, with its number, expiry and CVV ready to click and copy. Switching it off removes the card details." : encrypted ? "Adds a card laid out like a wallet card, with its number, expiry and CVV ready to click and copy." : "Adds a card laid out like a wallet card. Card details are only kept in encrypted notes, so this asks you to encrypt the note first."}>
            <Toggle label="Bank card" checked={!!note.card} onChange={actions.toggleCard} />
          </Line>
        </Section>

        <Section title="Copy and keep">
          {actions.history && <Line label="Version history" hint="See earlier versions of this note, who made each change (people and AI agents), and go back to one."><button className="btn btn--sm btn--secondary" onClick={actions.history}>Open</button></Line>}
          <Line label="Copy text" hint="Copies the note as plain text, with spaces at the ends trimmed."><button className="btn btn--sm btn--secondary" onClick={actions.copyText}>Copy</button></Line>
          <Line label="Copy as Markdown" hint="Copies the note with its headings, lists and links as Markdown."><button className="btn btn--sm btn--secondary" onClick={actions.copyMarkdown}>Copy</button></Line>
          <Line label="Copy note ID" hint="The note's unique ID, to refer to it from an AI agent, a script or the API."><button className="btn btn--sm btn--secondary" onClick={actions.copyId}>Copy</button></Line>
          <Line label="Copy link" hint="A link that opens this note. It only works for people who can already see the note, such as you or anyone it's shared with."><button className="btn btn--sm btn--secondary" onClick={actions.copyLink}>Copy</button></Line>
          <Line label="Copy details for an agent" hint="The ID, title, type and link together. Never the text or any card details, and no title for encrypted notes."><button className="btn btn--sm btn--secondary" onClick={actions.copyReference}>Copy</button></Line>
          <Line label="Save as image" hint={`Makes one picture of the whole note, however long, with its colour, background and pictures but none of the buttons. ${isTouchDevice() ? "Opens your share sheet, so you can send it or save it to Photos." : "Saves it as a file."} Bank card details are never included.${encrypted || note.sensitivity === "locked" ? " It shows the note's text, so it isn't protected once it's shared." : ""}`}><button className="btn btn--sm btn--secondary" onClick={actions.saveImage}>{isTouchDevice() ? "Share" : "Save"}</button></Line>
          {actions.copyImage && <Line label="Copy as image" hint="Puts the same picture on the clipboard, ready to paste into a message or a document."><button className="btn btn--sm btn--secondary" onClick={actions.copyImage}>Copy</button></Line>}
          <Line label="Make a copy" hint="Duplicates the note. The copy isn't pinned or shared."><button className="btn btn--sm btn--secondary" onClick={actions.duplicate}>Duplicate</button></Line>
          <Line label="Move to bin" hint="Removes the note. It stays in the bin for 30 days first."><button className="btn btn--sm btn--danger" onClick={actions.trash}>Move to bin</button></Line>
        </Section>
      </div>
      <div className="modal__actions"><button className="btn btn--primary" onClick={onClose}>Done</button></div>
    </Modal>
  )
}
