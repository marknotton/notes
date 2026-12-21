import { useState } from "react"
import { IconCheck, IconPencil, IconTrash, IconX } from "../icons"
import { Modal } from "../components/Dialogs"
import type { LabelStyleStore } from "../lib/labelStyleStore"
import type { NoteStore } from "../lib/store/noteStore"

/** Renames a label on every note that has it, and moves its style along with it */
export async function renameLabel(store: NoteStore, ss: LabelStyleStore, from: string, to: string) {
  const ids = store.getSnapshot().filter((n) => n.labels.includes(from)).map((n) => n.id)
  await store.updateMany(ids, (n) => ({ labels: [...new Set(n.labels.map((x) => (x === from ? to : x)))] }))
  ss.rename(from, to)
}

// ── Rename or delete labels across every note ────────────────────────────────

export function LabelsDialog({ store, ss, labels, onClose }: { store: NoteStore, ss: LabelStyleStore, labels: string[], onClose: () => void }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)

  const notesWith = (l: string) => store.getSnapshot().filter((n) => n.labels.includes(l)).map((n) => n.id)

  const rename = async (from: string, to: string) => {
    to = to.trim()
    if (!to || to === from) { setEditing(null); return }
    setBusy(true)
    await renameLabel(store, ss, from, to)
    setBusy(false)
    setEditing(null)
  }
  const remove = async (l: string) => {
    setBusy(true)
    await store.updateMany(notesWith(l), (n) => ({ labels: n.labels.filter((x) => x !== l) }))
    setBusy(false)
  }

  return (
    <Modal onCancel={onClose}>
      <h2 className="modal__title">Labels</h2>
      <p className="modal__body">Add labels from any note. Renaming or deleting here changes every note that uses it.</p>
      <div className="stack">
        {!labels.length && <p className="text-3">No labels yet.</p>}
        {labels.map((l) => (
          <div key={l} className="row">
            {editing === l ? (
              <form className="row" style={{ flex: 1 }} onSubmit={(e) => { e.preventDefault(); void rename(l, value) }}>
                <input className="input" autoFocus value={value} maxLength={40} onChange={(e) => setValue(e.target.value)} />
                <button className="btn btn--icon" aria-label="Save" disabled={busy}><IconCheck /></button>
                <button type="button" className="btn btn--icon" aria-label="Cancel" onClick={() => setEditing(null)}><IconX /></button>
              </form>
            ) : (
              <>
                <span style={{ flex: 1 }}>{l} <span className="text-3">· {notesWith(l).length}</span></span>
                <button className="btn btn--icon btn--sm" aria-label={`Rename ${l}`} onClick={() => { setEditing(l); setValue(l) }}><IconPencil /></button>
                <button className="btn btn--icon btn--sm" aria-label={`Delete ${l}`} disabled={busy} onClick={() => void remove(l)}><IconTrash /></button>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="modal__actions"><button className="btn btn--primary" onClick={onClose}>Done</button></div>
    </Modal>
  )
}
