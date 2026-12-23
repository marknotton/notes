import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { liveItems, type ChecklistItem } from "../../shared/model"
import { IconBell, IconCheckbox, IconChevronDown, IconChevronRight, IconDrag, IconHeading, IconPlus, IconX } from "../icons"
import { uuid } from "../lib/store/noteStore"
import { formatWhen } from "./format"
import { useCommands } from "../lib/commands"

// ── Checklist ─────────────────────────────────────────────────────────────────
// Items keep a numeric `pos`; dragging sets a pos between the new neighbours,
// so only the moved item changes (merges cleanly with other devices' edits).
// Deleting marks an item as a tombstone rather than removing it.

interface Props {
  items: ChecklistItem[]
  onChange: (items: ChecklistItem[]) => void
  onPickReminder: (current: number | null) => Promise<number | null | undefined>
}

export function Checklist({ items, onChange: emit, onPickReminder }: Props) {
  // Undo for list changes (deleting, adding, moving, ticking). Typing inside a row keeps the
  // browser's own undo; ⌘Z goes to the list only when nothing has been typed since the last change
  const history = useRef<{ past: ChecklistItem[][], future: ChecklistItem[][], typed: boolean }>({ past: [], future: [], typed: false })
  const latest = useRef(items); latest.current = items
  const onChange = (next: ChecklistItem[], typing = false) => {
    const h = history.current
    if (typing) h.typed = true
    else { h.past = [...h.past.slice(-49), latest.current]; h.future = []; h.typed = false }
    latest.current = next
    emit(next)
  }
  const step = (dir: "undo" | "redo") => {
    const h = history.current
    const from = dir === "undo" ? h.past : h.future
    const to = from.pop()
    if (!to) return false
    ;(dir === "undo" ? h.future : h.past).push(latest.current)
    h.typed = false
    latest.current = to
    emit(to)
    return true
  }
  useCommands((cmd) => {
    if (cmd !== "undo" && cmd !== "redo") return false
    if (!containerRef.current?.contains(document.activeElement) && document.activeElement !== document.body) return false
    if (history.current.typed) return false
    return step(cmd)
  })
  const containerRef = useRef<HTMLDivElement>(null)
  const live = liveItems(items)
  const open = live.filter((i) => !i.done)
  const done = live.filter((i) => i.done)
  const [showDone, setShowDone] = useState(true)
  const refs = useRef(new Map<string, HTMLInputElement>())
  // Focus moves right after React renders the new row, before the next key press
  const wantFocus = useRef<{ id: string, caret: "start" | "end" } | null>(null)
  const focus = (id: string, caret: "start" | "end" = "end") => { wantFocus.current = { id, caret } }
  useLayoutEffect(() => {
    const want = wantFocus.current
    if (!want) return
    const el = refs.current.get(want.id)
    if (!el) return
    wantFocus.current = null
    el.focus()
    const at = want.caret === "start" ? 0 : el.value.length
    el.setSelectionRange(at, at)
  })

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const patch = (id: string, p: Partial<ChecklistItem>, typing = false) => onChange(items.map((i) => (i.id === id ? { ...i, ...p } : i)), typing)

  const toggle = (item: ChecklistItem) => {
    // Ticking a parent ticks the indented items under it too
    const order = open.includes(item) ? open : done
    const idx = order.indexOf(item)
    const kids: string[] = []
    for (let j = idx + 1; j < order.length && order[j].indent > item.indent; j++) kids.push(order[j].id)
    const ids = new Set([item.id, ...kids])
    onChange(items.map((i) => (ids.has(i.id) ? { ...i, done: !item.done } : i)))
  }

  const insertAfter = (after: ChecklistItem | null, text = "", heading = false) => {
    const item = makeAfter(after, text)
    if (heading) { item.heading = true; item.indent = 0 }
    onChange([...items, item])
  }

  const makeAfter = (after: ChecklistItem | null, text: string): ChecklistItem => {
    const list = open
    const idx = after ? list.indexOf(after) : list.length - 1
    const prev = idx >= 0 ? list[idx] : null
    const next = list[idx + 1] ?? null
    const pos = prev && next ? (prev.pos + next.pos) / 2 : prev ? prev.pos + 1 : next ? next.pos - 1 : 0
    const item: ChecklistItem = { id: uuid(), text, done: false, indent: after?.indent ?? 0, pos, remindAt: null }
    focus(item.id, "start")
    return item
  }

  const remove = (item: ChecklistItem, focusPrev = false) => {
    const list = item.done ? done : open
    const prev = list[list.indexOf(item) - 1]
    onChange(items.map((i) => (i.id === item.id ? { id: i.id, text: "", done: false, indent: 0, pos: i.pos, remindAt: null, deleted: true } : i)))
    if (focusPrev && prev) focus(prev.id)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>, item: ChecklistItem) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault()
      const el = e.currentTarget
      const at = el.selectionStart ?? item.text.length
      // Split the line at the caret, like a text editor
      const rest = item.text.slice(at)
      const added = makeAfter(item, rest)
      onChange([...items.map((i) => (i.id === item.id && rest ? { ...i, text: item.text.slice(0, at) } : i)), added])
    } else if (e.key === "Backspace" && !item.text && e.currentTarget.selectionStart === 0) {
      e.preventDefault()
      remove(item, true)
    } else if (e.key === "Tab") {
      e.preventDefault()
      if (item.heading) return
      patch(item.id, { indent: Math.max(0, Math.min(2, item.indent + (e.shiftKey ? -1 : 1))) })
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const list = item.done ? done : open
      const other = list[list.indexOf(item) + (e.key === "ArrowUp" ? -1 : 1)]
      if (other) { e.preventDefault(); focus(other.id) }
    }
  }

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = open.findIndex((i) => i.id === active.id)
    const to = open.findIndex((i) => i.id === over.id)
    if (from < 0 || to < 0) return
    const without = open.filter((i) => i.id !== active.id)
    const before = to > from ? without[to - 1] : without[to - 1] ?? null
    const after = to > from ? without[to] ?? null : without[to]
    const pos = before && after ? (before.pos + after.pos) / 2 : before ? before.pos + 1 : after ? after.pos - 1 : 0
    patch(String(active.id), { pos })
  }

  const row = (item: ChecklistItem) => (
    <Row key={item.id} item={item} inputRef={(el) => { if (el) refs.current.set(item.id, el); else refs.current.delete(item.id) }}
      onToggle={() => toggle(item)} onText={(text) => patch(item.id, { text }, true)} onKey={(e) => onKey(e, item)}
      onRemove={() => remove(item)}
      onHeading={() => patch(item.id, item.heading ? { heading: false } : { heading: true, indent: 0, done: false, remindAt: null })}
      onReminder={async () => { const t = await onPickReminder(item.remindAt); if (t !== undefined) patch(item.id, { remindAt: t }) }} />
  )

  return (
    <div className="checklist" ref={containerRef}>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={open.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          {open.map(row)}
        </SortableContext>
      </DndContext>
      <button type="button" className="checklist__add" onClick={() => insertAfter(open[open.length - 1] ?? null)}>
        <IconPlus /> List item
      </button>
      <button type="button" className="checklist__add checklist__add--heading" onClick={() => insertAfter(open[open.length - 1] ?? null, "", true)}>
        <IconHeading /> Heading
      </button>
      {done.length > 0 && (
        <div className="checklist__done">
          <button type="button" className="checklist__done-toggle" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
            {showDone ? <IconChevronDown /> : <IconChevronRight />} {done.length} ticked {done.length === 1 ? "item" : "items"}
          </button>
          {showDone && done.map(row)}
          {showDone && <button type="button" className="btn btn--ghost btn--sm" onClick={() => done.forEach((d) => remove(d))}>Delete ticked items</button>}
        </div>
      )}
    </div>
  )
}

interface RowProps {
  item: ChecklistItem
  inputRef: (el: HTMLInputElement | null) => void
  onToggle: () => void
  onText: (t: string) => void
  onKey: (e: KeyboardEvent<HTMLInputElement>) => void
  onRemove: () => void
  onHeading: () => void
  onReminder: () => void
}

function Row({ item, inputRef, onToggle, onText, onKey, onRemove, onHeading, onReminder }: RowProps) {
  const sortable = useSortable({ id: item.id, disabled: item.done })
  const style = { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition, "--indent": item.indent } as React.CSSProperties
  return (
    <div ref={sortable.setNodeRef} style={style} className={`check${item.done ? " is-done" : ""}${item.heading ? " is-heading" : ""}${sortable.isDragging ? " is-dragging" : ""}`}>
      {!item.done
        ? <span className="check__handle" {...sortable.attributes} {...sortable.listeners} aria-label="Drag to reorder"><IconDrag /></span>
        : <span className="check__handle" />}
      {item.heading
        ? <span className="check__box check__box--none" aria-hidden />
        : <button type="button" className="check__box" role="checkbox" aria-checked={item.done} aria-label={item.done ? "Untick" : "Tick"} onClick={onToggle}>
            <IconCheckbox checked={item.done} />
          </button>}
      <input ref={inputRef} className="check__text" value={item.text} placeholder={item.heading ? "Heading" : "List item"} aria-label={item.heading ? "Heading" : undefined} onChange={(e) => onText(e.target.value)} onKeyDown={onKey} />
      {!item.heading && item.remindAt && <span className="pill check__when" title="Reminder"><IconBell width={11} height={11} /> {formatWhen(item.remindAt)}</span>}
      {!item.done && <button type="button" className="btn btn--icon btn--sm check__act" aria-label={item.heading ? "Make list item" : "Make heading"} title={item.heading ? "Make list item" : "Make heading"} onClick={onHeading}><IconHeading /></button>}
      {!item.heading && <button type="button" className="btn btn--icon btn--sm check__act" aria-label="Reminder" title="Reminder" onClick={onReminder}><IconBell /></button>}
      <button type="button" className="btn btn--icon btn--sm check__act" aria-label="Delete item" title="Delete item" onClick={onRemove}><IconX /></button>
    </div>
  )
}
