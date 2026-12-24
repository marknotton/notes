import { useEffect, useMemo, useState } from "react"
import { Modal, type useDialogs } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconAlert, IconBack, IconRestore, IconX } from "../icons"
import { firebase } from "../lib/firebase"
import { clearHistory, loadHistory, saveRestorePoint } from "../lib/noteHistory"
import { errorMessage } from "../lib/platform"
import { uuid, type NoteStore } from "../lib/store/noteStore"
import type { Note } from "../../shared/model"
import { canRestore, describeFields, restorePatch, snapshotOf, type HistoryEntry, type HistorySnapshot } from "../../shared/noteHistory"
import { formatWhen } from "./format"
import { RichPreview } from "./RichPreview"

// ── Version history ───────────────────────────────────────────────────────────
// Earlier versions of one note: who changed it and when (people, and AI agents
// by their token's name), a preview of each, and a way back. Restoring puts the
// old content into the open note as an ordinary edit (so it syncs and shows up
// in history itself) after keeping the note as it is now as a restore point.
// Encrypted notes show and restore only after unlocking, since a version is
// just as encrypted as the note.

interface Props {
  store: NoteStore
  /** The note as it is in the editor now */
  note: Note
  dialogs: ReturnType<typeof useDialogs>
  /** Opens an encrypted version (needs the vault unlocked) */
  openVersion?: (n: Note) => Promise<Note>
  /** Puts the chosen version's content into the editor */
  onRestore: (patch: Partial<Note>) => void
  onClose: () => void
}

const whoLabel = (e: HistoryEntry) => e.name
const viaLabel = (e: HistoryEntry) => (e.via === "mcp" ? `AI agent${e.client ? ` (${e.client})` : ""}` : e.via === "api" ? "API" : null)

export function HistoryDialog({ store, note, dialogs, openVersion, onRestore, onClose }: Props) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [opened, setOpened] = useState<{ id: string, snap: HistorySnapshot } | { id: string, error: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const encrypted = note.sensitivity === "encrypted"
  const uid = store.uid
  const owner = !note.ownerUid || note.ownerUid === uid

  const load = () => {
    setError(null)
    setEntries(null)
    loadHistory(firebase().db, note.id).then(setEntries, (e) => setError(errorMessage(e)))
  }
  useEffect(load, [note.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // An encrypted note must never show readable versions (any left from before it was encrypted are being cleared)
  const shown = useMemo(() => (entries ?? []).filter((e) => !encrypted || e.sensitivity === "encrypted"), [entries, encrypted])
  const cur = useMemo(() => JSON.stringify(snapshotOf(note)), [note])
  const sel = shown.find((e) => e.id === picked) ?? null

  // Opens the selected version: plain ones are already readable, encrypted ones need the key
  useEffect(() => {
    setOpened(null)
    if (!sel || sel.sensitivity !== "encrypted") return
    if (!openVersion) { setOpened({ id: sel.id, error: "Unlock your private notes to read this version." }); return }
    let live = true
    openVersion({ ...note, cipher: sel.snap.cipher }).then(
      (n) => { if (live) setOpened({ id: sel.id, snap: { type: n.type, title: n.title, body: n.body, bodyText: n.bodyText, items: n.items, links: n.links, card: n.card ?? null, cipher: note.cipher } }) },
      (e) => { if (live) setOpened({ id: sel.id, error: errorMessage(e) }) }
    )
    return () => { live = false }
  }, [sel?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const snap: HistorySnapshot | null = !sel ? null : sel.sensitivity !== "encrypted" ? sel.snap : opened && opened.id === sel.id && "snap" in opened ? opened.snap : null
  const openError = sel && opened && opened.id === sel.id && "error" in opened ? opened.error : null
  const isCurrent = !!sel && sel.sensitivity !== "encrypted" && JSON.stringify(sel.snap) === cur

  const restore = async () => {
    if (!sel || !snap || !uid) return
    const ok = await dialogs.confirm({
      title: "Go back to this version?", confirmLabel: "Restore",
      body: `The note's text, title and list go back to how they were on ${formatWhen(sel.at)}. What it says now is kept in its history, so you can come back to it. Colour, labels and sharing aren't changed.`
    })
    if (!ok) return
    setBusy(true)
    try {
      const user = firebase().auth.currentUser
      // Keep what's here now (for an encrypted note, the saved copy, which is already encrypted)
      const now = encrypted ? store.get(note.id) ?? note : note
      await saveRestorePoint(firebase().db, uid, user?.displayName || user?.email?.split("@")[0] || "Someone", now)
      onRestore(restorePatch(note, snap, uuid))
      toast("Restored. The earlier version is still in the history")
      onClose()
    } catch (e) {
      toast(`Couldn't restore: ${errorMessage(e)}`, { kind: "error" })
    } finally { setBusy(false) }
  }

  const clear = async () => {
    const ok = await dialogs.confirm({ title: "Clear this note's history?", body: "Every earlier version is deleted for good. The note itself stays as it is.", confirmLabel: "Clear history", danger: true })
    if (!ok) return
    try { await clearHistory(firebase().db, note.id); toast("History cleared"); load() } catch (e) { toast(`Couldn't clear it: ${errorMessage(e)}`, { kind: "error" }) }
  }

  const can = !!sel && canRestore(note, sel) && !!snap && !isCurrent
  const why = !sel ? "" : isCurrent ? "This is how the note is now." : !canRestore(note, sel) ? (encrypted ? "This version was encrypted with a different key." : "This version was encrypted, and the note isn't any more, so it can't be put back.") : ""

  return (
    <Modal onCancel={onClose} wide className="hist-modal">
      <div className="row">
        <h2 className="modal__title">Version history</h2>
        <span className="spacer" />
        <button className="btn btn--icon" aria-label="Close" onClick={onClose}><IconX /></button>
      </div>
      {!store.syncs || note.rev === 0
        ? <p className="text-3">History starts once the note has synced. Sign in and give it a moment, and every change from then on is kept for 6 months.</p>
        : (
          <div className={`hist${sel ? " has-pick" : ""}`}>
            <div className="hist__list" role="list">
              {error && <p className="text-3"><IconAlert width={12} height={12} /> Couldn't load the history ({error}). It needs a connection.</p>}
              {!error && !entries && <p className="text-3">Loading…</p>}
              {entries && shown.length === 0 && <p className="text-3">Nothing here yet. Changes from now on will show up as they sync, and edits made close together by one person are kept as one version.</p>}
              {shown.map((e) => (
                <button key={e.id} role="listitem" className={`hist__item${e.id === sel?.id ? " is-on" : ""}`} onClick={() => setPicked(e.id)}>
                  <span className="hist__when">{formatWhen(e.at)}</span>
                  <span className="hist__who">
                    {whoLabel(e)}{viaLabel(e) && <span className="pill pill--accent">{viaLabel(e)}</span>}
                    {e.sensitivity !== "encrypted" && JSON.stringify(e.snap) === cur && <span className="pill">Now</span>}
                  </span>
                  <span className="text-3">{e.kind === "restore-point" ? "Kept before a restore" : e.kind === "created" ? "Created" : describeFields(e.fields)}</span>
                </button>
              ))}
              {owner && shown.length > 0 && <button className="btn btn--sm btn--ghost hist__clear" onClick={() => void clear()}>Clear history…</button>}
            </div>
            <div className="hist__view">
              {!sel && <p className="text-3 hist__hint">Pick a version to see what the note looked like then.</p>}
              {sel && (
                <>
                  <div className="row hist__bar">
                    <button className="btn btn--icon hist__back" aria-label="Back to the list" onClick={() => setPicked(null)}><IconBack /></button>
                    <div className="hist__meta text-3">{new Date(sel.at).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" })} · {whoLabel(sel)}{viaLabel(sel) ? `, ${viaLabel(sel)}` : ""}</div>
                    <span className="spacer" />
                    <button className="btn btn--sm btn--primary" disabled={!can || busy} onClick={() => void restore()} title={why || undefined}><IconRestore /> Restore</button>
                  </div>
                  {why && <p className="text-3">{why}</p>}
                  {openError && <p className="text-3"><IconAlert width={12} height={12} /> {openError}</p>}
                  {snap && <Preview snap={snap} />}
                </>
              )}
            </div>
          </div>
        )}
    </Modal>
  )
}

function Preview({ snap }: { snap: HistorySnapshot }) {
  return (
    <div className="hist__preview">
      <h3>{snap.title || <span className="text-3">No title</span>}</h3>
      {snap.body && <RichPreview doc={snap.body} maxBlocks={40} exact />}
      {snap.type === "checklist" && (
        <ul className="hist__items">
          {snap.items.filter((i) => !i.deleted).sort((a, b) => a.pos - b.pos).map((i) => (
            <li key={i.id} className={i.heading ? "is-heading" : i.done ? "is-done" : ""} style={{ marginLeft: i.indent * 16 }}>{i.heading ? i.text : `${i.done ? "☑" : "☐"} ${i.text}`}</li>
          ))}
          {!snap.items.length && <li className="text-3">Empty list</li>}
        </ul>
      )}
      {!snap.title && !snap.body && !snap.items.length && <p className="text-3">This version was empty.</p>}
    </div>
  )
}
