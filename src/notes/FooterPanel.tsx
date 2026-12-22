import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useDroppable, useSensor, useSensors, type DragEndEvent, type DragOverEvent, type DragStartEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { IconBack, IconChevronRight, IconLock, IconPlus, IconRestore, IconX } from "../icons"
import { footerItem, isDefaultFooter } from "../lib/footer"
import { footerStoreFor } from "../lib/footerStore"
import type { NoteStore } from "../lib/store/noteStore"
import { toast } from "../components/Toasts"
import { FOOTER_ICONS } from "./footerIcons"

// ── Settings › Note footer ────────────────────────────────────────────────────
// Two rows: what's in the footer, and what isn't. Drag a button (mouse, or press
// and hold on a touch screen) to reorder it or to move it between the rows. The
// small buttons under each one do the same without dragging, and work with the
// keyboard (Tab to a button, Space or Enter), so nothing depends on dragging.

type Row = "shown" | "hidden"
type Rows = Record<Row, string[]>

const isRow = (id: unknown): id is Row => id === "shown" || id === "hidden"
const rowOf = (rows: Rows, id: string): Row | null => (rows.shown.includes(id) ? "shown" : rows.hidden.includes(id) ? "hidden" : null)

export function FooterPanel({ store }: { store: NoteStore }) {
  const fs = footerStoreFor(store)
  const layout = useSyncExternalStore(fs.subscribe, fs.getSnapshot)
  const [rows, setRows] = useState<Rows>({ shown: layout.shown, hidden: layout.hidden })
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const [dragging, setDragging] = useState<string | null>(null)
  const [said, setSaid] = useState("")

  // Follow changes from elsewhere (another device, a restored backup), but never mid-drag
  useEffect(() => { if (!dragging) setRows({ shown: layout.shown, hidden: layout.hidden }) }, [layout, dragging])

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Press and hold, so scrolling the page with a finger still works
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const save = (next: Rows) => { setRows(next); fs.arrange(next.shown, next.hidden) }
  const label = (id: string) => footerItem(id)?.label ?? id

  // Buttons: the same moves as dragging
  const nudge = (id: string, by: -1 | 1) => {
    const r = rowOf(rows, id)
    if (!r) return
    const list = rows[r]
    const at = list.indexOf(id)
    const to = at + by
    if (to < 0 || to >= list.length) return
    save({ ...rows, [r]: arrayMove(list, at, to) })
    setSaid(`${label(id)} moved ${by < 0 ? "earlier" : "later"}, ${to + 1} of ${list.length}`)
  }
  const take = (id: string) => { save({ shown: rows.shown.filter((x) => x !== id), hidden: [...rows.hidden, id] }); setSaid(`${label(id)} removed from the footer`) }
  const put = (id: string) => { save({ shown: [...rows.shown, id], hidden: rows.hidden.filter((x) => x !== id) }); setSaid(`${label(id)} added to the footer`) }

  // Dragging: moving over the other row takes the button across straight away, so the gap opens where it will land
  const over = ({ active, over: o }: DragOverEvent) => {
    if (!o) return
    const id = String(active.id)
    const cur = rowsRef.current
    const from = rowOf(cur, id)
    const to = isRow(o.id) ? o.id : rowOf(cur, String(o.id))
    if (!from || !to || from === to) return
    if (to === "hidden" && footerItem(id)?.required) return
    const target = cur[to]
    const at = target.indexOf(String(o.id))
    const next: Rows = { ...cur, [from]: cur[from].filter((x) => x !== id), [to]: [...target.slice(0, at < 0 ? target.length : at), id, ...target.slice(at < 0 ? target.length : at)] }
    rowsRef.current = next
    setRows(next)
  }
  const end = ({ active, over: o }: DragEndEvent) => {
    setDragging(null)
    let cur = rowsRef.current
    const id = String(active.id)
    const r = rowOf(cur, id)
    if (o && r && !isRow(o.id) && rowOf(cur, String(o.id)) === r) {
      const from = cur[r].indexOf(id), to = cur[r].indexOf(String(o.id))
      if (from !== to) cur = { ...cur, [r]: arrayMove(cur[r], from, to) }
    }
    save(cur)
  }
  const start = ({ active }: DragStartEvent) => setDragging(String(active.id))
  const cancel = () => { setDragging(null); setRows({ shown: layout.shown, hidden: layout.hidden }) }

  const reset = () => {
    const before = { shown: layout.shown, hidden: layout.hidden }
    fs.reset()
    toast("Footer put back to the default", { action: { label: "Undo", run: () => fs.arrange(before.shown, before.hidden) } })
  }

  return (
    <>
      <section className="settings__section">
        <p className="text-3 footer-help">These are the buttons along the bottom of a note. Drag them to reorder, or drag one to the other row to take it out or put it back. On a touch screen, press and hold first. You can also use the small buttons under each one. The choice is yours alone and follows you to every device you sign in on.</p>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={start} onDragOver={over} onDragEnd={end} onDragCancel={cancel}>
          <Lane row="shown" title="In the footer" empty="Nothing here. Drag buttons in from below" ids={rows.shown} nudge={nudge} act={take} dragging={dragging} />
          <Lane row="hidden" title="Not in the footer" empty="Everything is in the footer" ids={rows.hidden} nudge={nudge} act={put} dragging={dragging} />
          <DragOverlay dropAnimation={null}>{dragging ? <Tile id={dragging} lifted /> : null}</DragOverlay>
        </DndContext>
        <p className="sr-only" role="status" aria-live="polite">{said}</p>
        <div className="footer-actions">
          <button className="btn btn--secondary btn--sm" onClick={reset} disabled={isDefaultFooter(layout)}><IconRestore /> Reset to default</button>
          <span className="text-3">Note settings is always in the footer. The Lock button on an unlocked private note stays too, so you can always lock it again.</span>
        </div>
      </section>
    </>
  )
}

function Lane({ row, title, empty, ids, nudge, act, dragging }: { row: Row, title: string, empty: string, ids: string[], nudge: (id: string, by: -1 | 1) => void, act: (id: string) => void, dragging: string | null }) {
  const { setNodeRef, isOver } = useDroppable({ id: row })
  return (
    <div className="footer-lane">
      <h4 className="footer-lane__title">{title} <span className="text-3">{ids.length}</span></h4>
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div ref={setNodeRef} className={`footer-lane__row${isOver ? " is-over" : ""}${row === "hidden" ? " is-spare" : ""}`} role="list" aria-label={title}>
          {ids.map((id, i) => <SortableTile key={id} id={id} first={i === 0} last={i === ids.length - 1} row={row} nudge={nudge} act={act} hiding={dragging === id} />)}
          {ids.length === 0 && <span className="footer-lane__empty text-3">{empty}</span>}
        </div>
      </SortableContext>
    </div>
  )
}

function SortableTile({ id, first, last, row, nudge, act, hiding }: { id: string, first: boolean, last: boolean, row: Row, nudge: (id: string, by: -1 | 1) => void, act: (id: string) => void, hiding: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id })
  const info = footerItem(id)!
  return (
    <div ref={setNodeRef} className={`footer-tile${hiding ? " is-gap" : ""}`} role="listitem" style={{ transform: CSS.Translate.toString(transform), transition }}>
      <div className="footer-tile__body" {...attributes} {...listeners} aria-label={`${info.label}. ${info.hint}. Press space to pick up, then use the arrow keys`} title={info.hint}>
        <Tile id={id} />
      </div>
      <div className="footer-tile__controls">
        <button className="btn btn--icon btn--sm" aria-label={`Move ${info.label} earlier`} title="Move earlier" disabled={first} onClick={() => nudge(id, -1)}><IconBack /></button>
        <button className="btn btn--icon btn--sm" aria-label={`Move ${info.label} later`} title="Move later" disabled={last} onClick={() => nudge(id, 1)}><IconChevronRight /></button>
        {row === "shown"
          ? (info.required
            ? <span className="footer-tile__lock" title="Always in the footer" aria-label={`${info.label} can't be removed`}><IconLock /></span>
            : <button className="btn btn--icon btn--sm" aria-label={`Remove ${info.label} from the footer`} title="Take out of the footer" onClick={() => act(id)}><IconX /></button>)
          : <button className="btn btn--icon btn--sm" aria-label={`Add ${info.label} to the footer`} title="Put in the footer" onClick={() => act(id)}><IconPlus /></button>}
      </div>
    </div>
  )
}

function Tile({ id, lifted }: { id: string, lifted?: boolean }) {
  const info = footerItem(id)
  return (
    <div className={`footer-chip${lifted ? " is-lifted" : ""}`}>
      <span className="footer-chip__icon">{FOOTER_ICONS[id]}</span>
      <span className="footer-chip__label">{info?.label ?? id}</span>
    </div>
  )
}

