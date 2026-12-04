import type { Note } from "../../shared/model"
import { IconPaperclip } from "../icons"

// ── Attachments on a note ─────────────────────────────────────────────────────
// Replaced with thumbnails and a lightbox once Storage is wired up.

export function AttachmentStrip({ note }: { note: Note, compact?: boolean, onRemove?: (id: string) => void }) {
  return (
    <div className="attachments">
      {note.attachments.map((a) => <span key={a.id} className="pill"><IconPaperclip width={11} height={11} /> {a.name}</span>)}
    </div>
  )
}
