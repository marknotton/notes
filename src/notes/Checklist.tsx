import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react"
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { liveItems, type ChecklistItem, type RichNode } from "../../shared/model"
import { richToText } from "../../shared/text"
import { IconBell, IconCheckbox, IconChevronDown, IconChevronRight, IconDrag, IconHeading, IconMore, IconPlus, IconText, IconList, IconX } from "../icons"
import { uuid } from "../lib/store/noteStore"
import { pastedLines } from "../lib/pasteLines"
import { formatWhen } from "./format"
import { useCommands } from "../lib/commands"
import { Popover, usePopover } from "../components/Popover"
import { RichEditor } from "./RichEditor"
import type { VariableHostInfo } from "./Variable"

// ── Checklist ─────────────────────────────────────────────────────────────────
// Items keep a numeric `pos`; dragging sets a pos between the new neighbours,
// so only the moved item changes (merges cleanly with other devices' edits).
// Deleting marks an item as a tombstone rather than removing it.

interface Props {
  items: ChecklistItem[]
  onChange: (items: ChecklistItem[]) => void
  onPickReminder: (current: number | null) => Promise<number | null | undefined>
  /** What a description needs to be a full rich-text editor (pictures, included notes, variable chips) */
  rich: {
    promptForLink: (current: string) => Promise<string | null>
    onImages?: (files: File[]) => Promise<{ id: string, name: string }[]>
    onIncludeNotes?: () => Promise<{ id: string, title: string }[]>
    variables?: VariableHostInfo
    toolbarHost?: HTMLElement | null
  }
}

const docOf = (text: string): RichNode => ({ type: "doc", content: [{ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }] })
type Kind = "item" | "heading" | "description"

export function Checklist({ items, onChange: emit, onPickReminder, rich }: Props) {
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
    // Inside a description the text editor keeps its own undo
    if ((document.activeElement as HTMLElement | null)?.closest(".rich")) return false
    return step(cmd)
  })
  const containerRef = useRef<HTMLDivElement>(null)
  const live = liveItems(items)
  const open = live.filter((i) => !i.done)
  const done = live.filter((i) => i.done)
  const [showDone, setShowDone] = useState(true)
  // The description being edited owns the formatting bar; a new one takes focus when made
  const [activeDesc, setActiveDesc] = useState<string | null>(null)
  const focusDesc = useRef<string | null>(null)
  // Items after a heading belong to its section
  const inSection = new Set<string>()
  { let inside = false; for (const i of open) { if (i.heading) inside = true; else if (inside) inSection.add(i.id) } }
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

  /** Pasting several lines: the first goes into this item at the caret, every other line becomes its own item below */
  const onPaste = (e: ClipboardEvent<HTMLInputElement>, item: ChecklistItem) => {
    const lines = pastedLines(e.clipboardData.getData("text/plain"))
    const idx = open.indexOf(item)
    if (!lines || idx < 0) return
    e.preventDefault()
    const el = e.currentTarget
    const from = el.selectionStart ?? item.text.length, to = el.selectionEnd ?? from
    const head = item.text.slice(0, from), tail = item.text.slice(to)
    const texts = [...lines]
    texts[0] = head + texts[0]
    texts[texts.length - 1] += tail
    const prev = open[idx], next = open[idx + 1] ?? null
    const n = texts.length - 1
    const made: ChecklistItem[] = texts.slice(1).map((text, k) => ({
      id: uuid(), text, done: false, indent: item.heading ? 0 : item.indent, remindAt: null,
      pos: next ? prev.pos + ((next.pos - prev.pos) / (n + 1)) * (k + 1) : prev.pos + k + 1
    }))
    focus(made[made.length - 1].id, "end")
    onChange([...items.map((i) => (i.id === item.id ? { ...i, text: texts[0] } : i)), ...made])
  }

  const remove = (item: ChecklistItem, focusPrev = false) => {
    const list = item.done ? done : open
    const prev = list.slice(0, list.indexOf(item)).reverse().find((i) => !i.description)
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
      const at = list.indexOf(item)
      const other = e.key === "ArrowUp" ? list.slice(0, at).reverse().find((i) => !i.description) : list.slice(at + 1).find((i) => !i.description)
      if (other) { e.preventDefault(); focus(other.id) }
    }
  }

  /** Headings can't nest, so turning an item into one just starts a new section there: everything under it follows */
  const convert = (item: ChecklistItem, to: Kind) => {
    const plain = item.description ? richToText(item.description).replace(/\s+/g, " ").trim() : item.text
    if (to === "heading") patch(item.id, { heading: true, description: null, text: plain, indent: 0, done: false, remindAt: null })
    else if (to === "item") patch(item.id, { heading: false, description: null, text: plain })
    else {
      // A description sits one step in from the task above it, so ticking that task tucks it away too
      const prev = open[open.indexOf(item) - 1]
      focusDesc.current = item.id
      setActiveDesc(item.id)
      patch(item.id, { heading: false, description: docOf(plain), indent: prev && !prev.heading ? Math.min(2, prev.indent + 1) : 0, remindAt: null })
    }
  }

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = open.findIndex((i) => i.id === active.id)
    const to = open.findIndex((i) => i.id === over.id)
    if (from < 0 || to < 0) return
    // A heading takes its whole section with it
    const group = [open[from]]
    if (open[from].heading) for (let j = from + 1; j < open.length && !open[j].heading; j++) group.push(open[j])
    const ids = new Set(group.map((g) => g.id))
    if (ids.has(String(over.id))) return
    const without = open.filter((i) => !ids.has(i.id))
    const at = without.findIndex((i) => i.id === over.id)
    const insert = to > from ? at + 1 : at
    const before = without[insert - 1] ?? null, after = without[insert] ?? null
    const n = group.length
    const posOf = (k: number) => before && after ? before.pos + ((after.pos - before.pos) / (n + 1)) * (k + 1) : before ? before.pos + k + 1 : after ? after.pos - (n - k) : k
    const next = new Map(group.map((g, k) => [g.id, posOf(k)]))
    onChange(items.map((i) => (next.has(i.id) ? { ...i, pos: next.get(i.id)! } : i)))
  }

  const row = (item: ChecklistItem) => (
    <Row key={item.id} item={item} inputRef={(el) => { if (el) refs.current.set(item.id, el); else refs.current.delete(item.id) }}
      onToggle={() => toggle(item)} onText={(text) => patch(item.id, { text }, true)} onKey={(e) => onKey(e, item)} onPaste={(e) => onPaste(e, item)}
      onRemove={() => remove(item)}
      inSection={inSection.has(item.id)}
      onConvert={(to) => convert(item, to)}
      editor={item.description ? (
        <RichEditor noTasks compact={false} value={item.description} placeholder="Description" autoFocus={focusDesc.current === item.id}
          onChange={(doc) => patch(item.id, { description: doc, text: richToText(doc) }, true)}
          promptForLink={rich.promptForLink} onImages={rich.onImages} onIncludeNotes={rich.onIncludeNotes} variables={rich.variables}
          toolbarHost={activeDesc === item.id ? rich.toolbarHost : undefined} hideToolbar={activeDesc !== item.id} onFocus={() => setActiveDesc(item.id)} />
      ) : null}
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
  onPaste: (e: ClipboardEvent<HTMLInputElement>) => void
  onRemove: () => void
  onConvert: (to: Kind) => void
  onReminder: () => void
  inSection: boolean
  /** The rich-text editor, for a description */
  editor: ReactNode
}

function Row({ item, inputRef, onToggle, onText, onKey, onPaste, onRemove, onConvert, onReminder, inSection, editor }: RowProps) {
  const sortable = useSortable({ id: item.id, disabled: item.done })
  const menu = usePopover()
  const style = { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition, "--indent": item.indent } as React.CSSProperties
  const kind: Kind = item.heading ? "heading" : item.description ? "description" : "item"
  const pick = (fn: () => void) => () => { menu.close(); fn() }
  return (
    <div ref={sortable.setNodeRef} style={style} className={`check${item.done ? " is-done" : ""}${item.heading ? " is-heading" : ""}${item.description ? " is-description" : ""}${inSection ? " in-section" : ""}${sortable.isDragging ? " is-dragging" : ""}`}>
      {!item.done
        ? <span className="check__handle" {...sortable.attributes} {...sortable.listeners} aria-label="Drag to reorder"><IconDrag /></span>
        : <span className="check__handle" />}
      {kind === "item"
        ? <button type="button" className="check__box" role="checkbox" aria-checked={item.done} aria-label={item.done ? "Untick" : "Tick"} onClick={onToggle}>
            <IconCheckbox checked={item.done} />
          </button>
        : <span className="check__box check__box--none" aria-hidden />}
      {item.description
        ? <div className="check__desc">{editor}</div>
        : <input ref={inputRef} className="check__text" value={item.text} placeholder={item.heading ? "Heading" : "List item"} aria-label={item.heading ? "Heading" : undefined} onChange={(e) => onText(e.target.value)} onKeyDown={onKey} onPaste={onPaste} />}
      {kind === "item" && item.remindAt && <span className="pill check__when" title="Reminder"><IconBell width={11} height={11} /> {formatWhen(item.remindAt)}</span>}
      <button type="button" className="btn btn--icon btn--sm check__act" aria-label="More options" aria-haspopup="menu" aria-expanded={!!menu.anchor} title="More options" onClick={(e) => menu.open(e.currentTarget)}><IconMore /></button>
      {menu.anchor && (
        <Popover anchor={menu.anchor} onClose={menu.close} align="end">
          {kind === "item" && <button type="button" role="menuitem" className="menu__item" onClick={pick(onReminder)}><IconBell /> {item.remindAt ? `Reminder: ${formatWhen(item.remindAt)}` : "Set a reminder"}</button>}
          {kind !== "item" && <button type="button" role="menuitem" className="menu__item" onClick={pick(() => onConvert("item"))}><IconList /> Make list item</button>}
          {kind !== "heading" && !item.done && <button type="button" role="menuitem" className="menu__item" onClick={pick(() => onConvert("heading"))}><IconHeading /> Make heading</button>}
          {kind !== "description" && <button type="button" role="menuitem" className="menu__item" onClick={pick(() => onConvert("description"))}><IconText /> Make description</button>}
        </Popover>
      )}
      <button type="button" className="btn btn--icon btn--sm check__act" aria-label="Delete item" title="Delete item" onClick={onRemove}><IconX /></button>
    </div>
  )
}
