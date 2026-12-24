import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import type { Note } from "../../shared/model"
import { IconArchive, IconCheckbox, IconPencil, IconFilter, IconMenu, IconPalette, IconPin, IconPlus, IconRestore, IconSearch, IconText, IconTrash, IconUnarchive, IconUsers, IconX } from "../icons"
import { NOTE_COLOURS, colourLabel, colourVar } from "../lib/backgrounds"
import { useCommands } from "../lib/commands"
import type { AppSettings } from "../lib/settings"
import { LabelStyleStore } from "../lib/labelStyleStore"
import { LabelIcon } from "../lib/labelIcons"
import { effectiveSettings, isStyled } from "../lib/labelStyles"
import { LabelStyleDialog, useLabelImage } from "./LabelStyleDialog"
import { labelBackdropStyle, labelBoardStyle } from "./labelView"
import { LabelBackdrop } from "./LabelBackdrop"
import { themed } from "../lib/themeTransition"
import { setThemeOverride } from "../lib/theme"
import type { NoteStore } from "../lib/store/noteStore"
import { scheduleReminders } from "../lib/reminders"
import { Popover, usePopover } from "../components/Popover"
import { toast } from "../components/Toasts"
import type { useDialogs } from "../components/Dialogs"
import { ColourPicker } from "./pickers"
import { PictureDefaultsContext, type PictureDefaults } from "./pictureOptions"
import { PictureMenu } from "./PictureMenu"
import { NoteCard, type CardActions } from "./NoteCard"
import { NoteEditor } from "./NoteEditor"
import { NoteGrid } from "./NoteGrid"
import { Sidebar, type GroupNav } from "./Sidebar"
import { AttachmentStore } from "../lib/attachments"
import { LabelsDialog, renameLabel } from "./LabelsDialog"
import { EMPTY_LIST, NO_FILTERS, allLabels, filterNotes, sections, type Filters, type View } from "./view"
import { MAX_GROUPS_PER_NOTE, newNote } from "../../shared/model"
import { uuid } from "../lib/store/noteStore"
import { copyText, errorMessage } from "../lib/platform"
import { clearNoteIdFromUrl, noteIdFromUrl } from "../lib/noteLink"
import { noteToClipboard } from "../../shared/text"
import { expandNote } from "../../shared/embeds"
import { EmbedOpen } from "./NoteEmbed"

// ── The board: sidebar, search, cards and the editor ─────────────────────────

export interface BoardHooks {
  /** Rendered at the right of the top bar: sync status, account */
  topRight: ReactNode
  brand: ReactNode
  sidebarFooter?: ReactNode
  groups: GroupNav[]
  onManageGroups?: () => void
  onShare?: (n: Note) => void
  onSensitivity?: (n: Note, set: (p: Partial<Note>) => void) => void
  /** Whether a sensitive note is currently unlocked on this device */
  isUnlocked: (n: Note) => boolean
  /** Asks to unlock before opening a sensitive note. Resolves true when unlocked */
  unlock: (n: Note) => Promise<boolean>
  /** The note as it should be shown (decrypted), or null while it can't be */
  reveal?: (n: Note) => Note | null
  /** Decrypts an earlier version of an encrypted note (for its history) */
  openVersion?: (n: Note) => Promise<Note>
  /** The note ready for the editor (decrypted). Throws if it can't be opened */
  prepare?: (n: Note) => Promise<Note>
  /** Saves an editor draft. Defaults to the store's merge-and-save */
  save?: (original: Note | null, draft: Note) => Promise<{ note: Note, conflictCopy: Note | null }>
  /** Called before everything locks, so an open sensitive note can be saved and closed */
  onLock?: (fn: () => Promise<void> | void) => () => void
  /** Locks everything again (the open note saves and closes first) */
  relock?: () => void
  syncLabel: (pending: boolean) => string
  banner?: ReactNode
}

interface Props {
  store: NoteStore
  settings: AppSettings
  update: (p: Partial<AppSettings>) => void
  dialogs: ReturnType<typeof useDialogs>
  onDirty: (d: boolean) => void
  hooks: BoardHooks
  /** Opens a note created elsewhere (shared content, deep link) */
  openRequest: { note: Note, isNew: boolean } | null
  clearOpenRequest: () => void
}

export function Board({ store, settings, update, dialogs, onDirty, hooks, openRequest, clearOpenRequest }: Props) {
  const notes = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [view, setView] = useState<View>({ kind: "notes" })
  const [query, setQuery] = useState("")
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<{ note: Note, isNew: boolean } | null>(null)
  const [mobileNav, setMobileNav] = useState(false)
  const [showLabels, setShowLabels] = useState(false)
  const ss = useMemo(() => new LabelStyleStore(store), [store])
  useEffect(() => () => ss.destroy(), [ss])
  const styles = useSyncExternalStore(ss.subscribe, ss.getSnapshot)
  const [styleFor, setStyleFor] = useState<string | null>(null)
  const [labelMenu, setLabelMenu] = useState<{ label: string, anchor: HTMLElement } | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const colourPop = usePopover()
  const picPop = usePopover()
  const [picFor, setPicFor] = useState<Note | null>(null)
  const [colourFor, setColourFor] = useState<Note[] | null>(null)
  const filterPop = usePopover()
  const groupPop = usePopover()

  const groupName = useCallback((id: string) => hooks.groups.find((g) => g.id === id)?.name ?? "Group", [hooks.groups])
  const groupNames = useCallback((ids: string[]) => ids.map(groupName), [groupName])
  const labels = useMemo(() => allLabels(notes), [notes])
  const shown = useMemo(() => filterNotes(notes, view, query, filters, store.uid), [notes, view, query, filters, store.uid])
  const secs = useMemo(() => sections(shown, view, settings.groupBy, groupName), [shown, view, settings.groupBy, groupName])
  const counts = useMemo(() => ({
    notes: notes.filter((n) => !n.trashedAt && !n.archived).length,
    cards: notes.filter((n) => n.isCard && !n.trashedAt && !n.archived).length,
    reminders: notes.filter((n) => !n.trashedAt && (n.reminderAt ?? 0) > Date.now()).length,
    archive: notes.filter((n) => n.archived && !n.trashedAt).length,
    trash: notes.filter((n) => n.trashedAt).length
  }), [notes])

  useEffect(() => { scheduleReminders(notes) }, [notes])
  useEffect(() => { void store.purgeTrash(30 * 86_400_000) }, [store])
  useEffect(() => { if (openRequest) { setEditing(openRequest); clearOpenRequest() } }, [openRequest, clearOpenRequest])
  useEffect(() => { if (view.kind === "label" && !labels.includes(view.label)) setView({ kind: "notes" }) }, [labels, view])

  const openNote = useCallback(async (n: Note) => {
    if (n.sensitivity !== "none" && !hooks.isUnlocked(n) && !await hooks.unlock(n)) return
    const cur = store.get(n.id) ?? n
    try {
      setEditing({ note: hooks.prepare ? await hooks.prepare(cur) : cur, isNew: false })
    } catch (e) { toast(errorMessage(e), { kind: "error" }) }
  }, [hooks, store])

  // A link to one note (/?note=…): open it once it's there, or say it can't be found
  const [linked, setLinked] = useState<string | null>(() => noteIdFromUrl())
  useEffect(() => { if (linked) clearNoteIdFromUrl() }, [linked])
  useEffect(() => {
    if (!linked) return
    const n = store.get(linked)
    if (n && !n.deletedAt) { setLinked(null); void openNote(n); return }
    const t = setTimeout(() => { setLinked(null); toast("Couldn't find that note. It may have been deleted, or it belongs to an account you're not signed in to. Links only work for people who can see the note", { kind: "error" }) }, 6000)
    return () => clearTimeout(t)
  }, [linked, notes, store, openNote])
  /** Opens a note an included note points at (from a card, or from the open note once that has closed) */
  const openById = useCallback((id: string) => {
    const n = store.get(id)
    if (n && !n.deletedAt) void openNote(n)
    else toast("That note isn't available any more", { kind: "error" })
  }, [store, openNote])
  /** Runs once the open note's history entry has gone (it takes it off with history.back()), so the next note can add its own */
  const afterEditorCloses = useCallback((fn: () => void) => {
    let done = false
    const go = () => { if (!done) { done = true; fn() } }
    window.addEventListener("popstate", () => setTimeout(go), { once: true })
    setTimeout(go, 350)
  }, [])
  // Notes opened from a note that includes them, so closing one returns to that note and its edits show at once
  const editingRef = useRef(editing); editingRef.current = editing
  const returnTo = useRef<string[]>([])
  const openFromEditor = useCallback((id: string) => {
    const from = editingRef.current?.note.id
    if (from && from !== id) returnTo.current.push(from)
    setEditing(null)
    afterEditorCloses(() => openById(id))
  }, [openById, afterEditorCloses])
  const closeEditor = useCallback(() => {
    setEditing(null)
    const back = returnTo.current.pop()
    if (back) afterEditorCloses(() => openById(back))
  }, [afterEditorCloses, openById])

  const startNew = useCallback((type: Note["type"]) => {
    const base: Partial<Note> = { type, ownerUid: store.uid }
    if (view.kind === "label") base.labels = [view.label]
    if (view.kind === "group") base.groupIds = [view.groupId]
    if (type === "checklist") { base.type = "text"; base.body = EMPTY_LIST }
    setEditing({ note: newNote(uuid(), base), isNew: true })
  }, [store.uid, view])

  /** Switching views fades between looks when the label's style differs from where you are now */
  const changeView = useCallback((v: View) => {
    const look = (x: View) => (x.kind === "label" ? JSON.stringify({ ...styles[x.label], at: 0 }) : "")
    const change = () => { setView(v); setSelected(new Set()) }
    if (look(v) !== look(view)) themed(change, settings.pageTransitions)
    else change()
  }, [styles, view, settings.pageTransitions])

  const withUndo = (text: string, undo: () => void) => toast(text, { action: { label: "Undo", run: undo } })

  const actions: CardActions = useMemo(() => ({
    open: (n) => void openNote(n),
    pin: (n) => void store.update(n.id, { pinned: !n.pinned }),
    archive: (n) => {
      void store.update(n.id, { archived: !n.archived, pinned: false })
      withUndo(n.archived ? "Restored from archive" : "Archived", () => void store.update(n.id, { archived: n.archived, pinned: n.pinned }))
    },
    trash: (n) => { void store.trash(n.id); withUndo("Moved to bin", () => void store.restore(n.id)) },
    restore: (n) => { void store.restore(n.id); toast("Restored") },
    purge: async (n) => {
      if (await dialogs.confirm({ title: "Delete this note for good?", body: "It will be removed from all your devices. This can't be undone.", confirmLabel: "Delete", danger: true })) void store.purge(n.id)
    },
    colour: (n, anchor) => { setColourFor([n]); colourPop.open(anchor) },
    pictures: (n, anchor) => { setPicFor(n); picPop.open(anchor) },
    copy: (n) => void copyText(noteToClipboard(expandNote(n, store.get.bind(store)))).then(() => toast("Copied"), () => toast("Couldn't copy. Try again", { kind: "error" })),
    toggleItem: (n, itemId) => n.sensitivity === "encrypted" ? void openNote(n) : void store.update(n.id, (cur) => ({ items: cur.items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)) })),
    select: (n) => setSelected((s) => { const x = new Set(s); if (x.has(n.id)) x.delete(n.id); else x.add(n.id); return x })
  }), [openNote, store, dialogs]) // eslint-disable-line react-hooks/exhaustive-deps

  const sel = [...selected].map((id) => store.get(id)).filter((n): n is Note => !!n)
  const bulk = async (patch: Partial<Note> | ((n: Note) => Partial<Note>), msg: string) => {
    await store.updateMany(sel.map((n) => n.id), patch)
    toast(msg)
    setSelected(new Set())
  }

  /** Adds the selected notes to a group, or takes them out if they're all in it already. Only your own, unencrypted notes can be shared */
  const toggleGroup = async (groupId: string) => {
    const mine = sel.filter((n) => (!n.ownerUid || n.ownerUid === store.uid) && n.sensitivity !== "encrypted")
    if (!mine.length) return toast("Only your own, unencrypted notes can go in a group", { kind: "error" })
    const remove = mine.every((n) => n.groupIds.includes(groupId))
    const ok = mine.filter((n) => remove || n.groupIds.includes(groupId) || n.groupIds.length < MAX_GROUPS_PER_NOTE)
    await store.updateMany(ok.map((n) => n.id), (n) => ({ groupIds: remove ? n.groupIds.filter((g) => g !== groupId) : n.groupIds.includes(groupId) ? n.groupIds : [...n.groupIds, groupId] }))
    const skipped = sel.length - ok.length
    toast(`${remove ? "Taken out of" : "Added to"} ${groupName(groupId)}${skipped ? `. Skipped ${skipped} (not yours, encrypted, or already in ${MAX_GROUPS_PER_NOTE} groups)` : ""}`)
    groupPop.close()
    setSelected(new Set())
  }

  useCommands((cmd) => {
    if (editing) return false
    if (cmd === "newNote") { startNew("text"); return true }
    if (cmd === "newList") { startNew("checklist"); return true }
    if (cmd === "search") { searchRef.current?.focus(); return true }
    if (cmd === "toggleSidebar") { update({ sidebarOpen: !settings.sidebarOpen }); return true }
    if (cmd === "cycleLayout") { update({ layout: settings.layout === "masonry" ? "grid" : settings.layout === "grid" ? "list" : "masonry" }); return true }
    if (cmd === "toggleTheme") { update({ theme: document.documentElement.matches("[data-theme=dark]") || (settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches) ? "light" : "dark" }); return true }
    if (cmd === "selectAll" && !document.activeElement?.matches("input, textarea, [contenteditable]")) { setSelected(new Set(shown.map((n) => n.id))); return true }
    return false
  })

  // Escape clears the selection; "/" focuses search (when not typing)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (editing || (e.target as HTMLElement).matches("input, textarea, [contenteditable], [contenteditable] *")) return
      if (e.key === "Escape" && selected.size) setSelected(new Set())
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus() }
      if (e.key === "c" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); startNew("text") }
      if (e.key === "l" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); startNew("checklist") }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [editing, selected, startNew])

  const viewTitle = view.kind === "notes" ? null : view.kind === "label" ? view.label : view.kind === "group" ? groupName(view.groupId) : { reminders: "Reminders", cards: "Cards", archive: "Archive", trash: "Bin", shared: "Shared with others" }[view.kind]
  // While you're looking at a label, its own cards and pictures choices lay over the settings
  const labelStyle = view.kind === "label" ? styles[view.label] : undefined
  const eff = useMemo(() => effectiveSettings(settings, labelStyle), [settings, labelStyle])
  const labelImage = useLabelImage(ss, labelStyle?.image)
  const boardStyle = useMemo(() => labelBoardStyle(labelStyle, eff), [labelStyle, eff])
  const backdrop = useMemo(() => labelBackdropStyle(labelStyle, labelImage), [labelStyle, labelImage])
  // A label can be light or dark whatever the app is set to (a layout effect, so it lands in the same frame as the view change)
  const labelMode = labelStyle?.mode ?? null
  useLayoutEffect(() => { setThemeOverride(labelMode) }, [labelMode])
  useEffect(() => () => setThemeOverride(null), [])
  const pictureDefaults: PictureDefaults = useMemo(() => ({ shape: eff.pictureShape, fit: eff.pictureFit, maxHeight: eff.pictureMaxHeight, cardWidth: eff.cardWidth }),
    [eff.pictureShape, eff.pictureFit, eff.pictureMaxHeight, eff.cardWidth])
  const filtering = filters.colour || filters.type || filters.hasAttachments || filters.hasLinks

  return (
    <AttachmentStore.Provider value={store}>
    <EmbedOpen.Provider value={openById}>
    <PictureDefaultsContext.Provider value={pictureDefaults}>
      <LabelBackdrop look={backdrop} />
      <header className="topbar">
        <div className="topbar__left">
          <button className="btn btn--icon" aria-label="Menu" title="Show or hide the sidebar" onClick={() => (matchMedia("(max-width: 760px)").matches ? setMobileNav(true) : update({ sidebarOpen: !settings.sidebarOpen }))}><IconMenu /></button>
          {hooks.brand}
        </div>
        <div className="search">
          <IconSearch className="search__icon" />
          <input ref={searchRef} className="search__input" type="search" placeholder="Search notes" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search notes"
            onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur() } }} />
          {query && <button className="btn btn--icon btn--sm search__clear" aria-label="Clear search" onClick={() => setQuery("")}><IconX /></button>}
        </div>
        <div className="topbar__actions">
          {view.kind !== "trash" && view.kind !== "archive" && (
            <>
              <button className="btn btn--primary btn--sm hide-mobile hide-compact" title="New note (C)" onClick={() => startNew("text")}><IconPlus /> <span className="topbar__label">New note</span></button>
              <span className="topbar__sep hide-mobile hide-compact" aria-hidden />
            </>
          )}
          <button className={`btn btn--icon hide-mobile${filtering ? " is-active" : ""}`} aria-label="Filter" title="Filter" onClick={(e) => filterPop.open(e.currentTarget)}><IconFilter /></button>
          {hooks.topRight}
        </div>
      </header>

      <div className="app__body">
        <Sidebar view={view} setView={changeView} labels={labels} styles={styles} onEditLabel={(l) => { setStyleFor(l); setMobileNav(false) }} onLabelMenu={(label, anchor) => setLabelMenu({ label, anchor })} groups={hooks.groups} counts={counts}
          collapsed={!settings.sidebarOpen} mobileOpen={mobileNav} onCloseMobile={() => setMobileNav(false)}
          onEditLabels={() => setShowLabels(true)} onManageGroups={hooks.onManageGroups} footer={hooks.sidebarFooter} />

        <main className="app__main" style={boardStyle}>
          {hooks.banner}
          {selected.size > 0 && (
            <div className="selection">
              <button className="btn btn--icon" aria-label="Clear selection" onClick={() => setSelected(new Set())}><IconX /></button>
              <strong>{selected.size} selected</strong>
              <span className="spacer" />
              {view.kind === "trash" ? (
                <>
                  <button className="btn btn--ghost" onClick={() => void bulk({ trashedAt: null }, "Restored")}><IconRestore /> Restore</button>
                  <button className="btn btn--ghost" onClick={async () => {
                    if (await dialogs.confirm({ title: `Delete ${sel.length} notes for good?`, body: "This can't be undone.", danger: true, confirmLabel: "Delete" })) { for (const n of sel) await store.purge(n.id); setSelected(new Set()) }
                  }}><IconTrash /> Delete for good</button>
                </>
              ) : (
                <>
                  <button className="btn btn--icon" title="Pin" aria-label="Pin" onClick={() => void bulk({ pinned: !sel.every((n) => n.pinned) }, "Updated")}><IconPin /></button>
                  {hooks.groups.length > 0 && <button className="btn btn--icon" title="Add to a group" aria-label="Add to a group" onClick={(e) => groupPop.open(e.currentTarget)}><IconUsers /></button>}
                  <button className="btn btn--icon" title="Colour" aria-label="Colour" onClick={(e) => { setColourFor(sel); colourPop.open(e.currentTarget) }}><IconPalette /></button>
                  <button className="btn btn--icon" title={view.kind === "archive" ? "Restore" : "Archive"} aria-label="Archive" onClick={() => void bulk({ archived: view.kind !== "archive", pinned: false }, view.kind === "archive" ? "Restored" : "Archived")}>{view.kind === "archive" ? <IconUnarchive /> : <IconArchive />}</button>
                  <button className="btn btn--icon" title="Move to bin" aria-label="Move to bin" onClick={() => void bulk({ trashedAt: Date.now(), pinned: false }, "Moved to bin")}><IconTrash /></button>
                </>
              )}
            </div>
          )}

          {view.kind === "label" ? (
            <h1 className="view-title view-title--label">
              <span className="view-title__icon"><LabelIcon name={labelStyle?.icon} size={22} /></span>
              <span>{viewTitle}</span>
              <button className="btn btn--icon btn--sm" aria-label={`Edit ${view.label}`} title="Edit this label's look" onClick={() => setStyleFor(view.label)}><IconPencil /></button>
            </h1>
          ) : view.kind === "group" ? (
            <div className="group-head">
              <h1 className="view-title">{viewTitle}</h1>
              {(() => { const g = hooks.groups.find((x) => x.id === view.groupId); return g ? <span className="text-3">{g.members ?? 1} {g.members === 1 ? "person" : "people"}</span> : null })()}
              {hooks.onManageGroups && <button className="btn btn--sm btn--secondary" onClick={hooks.onManageGroups}><IconUsers /> People</button>}
            </div>
          ) : viewTitle && <h1 className="view-title">{viewTitle}</h1>}
          {view.kind === "trash" && counts.trash > 0 && (
            <div className="banner"><span>Notes in the bin are deleted after 30 days.</span><span className="spacer" />
              <button className="btn btn--sm btn--secondary" onClick={async () => { if (await dialogs.confirm({ title: "Empty the bin?", body: "Every note in the bin will be deleted for good.", danger: true, confirmLabel: "Empty bin" })) void store.purgeTrash() }}>Empty bin</button>
            </div>
          )}

          {secs.map((s) => (
            <section key={s.key} className="board-section">
              {s.title && <h2 className="board-section__title">{s.title}</h2>}
              <NoteGrid notes={s.notes} layout={eff.layout} cardWidth={eff.cardWidth}
                render={(n) => {
                  const shown = n.sensitivity === "encrypted" && hooks.reveal ? hooks.reveal(n) : n
                  return <NoteCard note={shown ?? n} actions={actions} selected={selected.has(n.id)} selecting={selected.size > 0}
                    pending={store.isPending(n.id)} unlocked={!!shown && hooks.isUnlocked(n)} showMeta={eff.showCardMeta} groupNames={groupNames} me={store.uid} />
                }} />
            </section>
          ))}

          {!shown.length && <Empty view={view} query={query} onNew={() => startNew("text")} />}
        </main>
      </div>

      <button className="fab" aria-label="New note" onClick={() => startNew("text")}><IconPlus /></button>

      {editing && (
        <NoteEditor key={editing.note.id} store={store} note={editing.note} isNew={editing.isNew} autosave={settings.autosave} labels={labels}
          dialogs={dialogs} syncLabel={hooks.syncLabel} onClose={closeEditor} onDirty={onDirty} groupNames={groupNames}
          onShare={hooks.onShare} onOpenNote={openFromEditor} framing onSensitivity={hooks.onSensitivity} reveal={hooks.reveal} openVersion={hooks.openVersion} saveNote={hooks.save} onLock={hooks.onLock} onRelock={hooks.relock} />
      )}

      {picPop.anchor && picFor && (
        <Popover anchor={picPop.anchor} onClose={() => { picPop.close(); setPicFor(null) }}>
          <PictureMenu note={store.get(picFor.id) ?? picFor} defaults={pictureDefaults} onChange={(p) => void store.update(picFor.id, p)} />
        </Popover>
      )}
      {groupPop.anchor && (
        <Popover anchor={groupPop.anchor} onClose={groupPop.close}>
          <div className="menu__label">Add to a group</div>
          {hooks.groups.map((g) => {
            const mine = sel.filter((n) => n.groupIds.includes(g.id)).length
            return (
              <button key={g.id} className="menu__item" aria-pressed={mine === sel.length} onClick={() => void toggleGroup(g.id)}>
                <IconUsers /> <span className="nav__label">{g.name}</span>
                <span className="text-3">{mine === sel.length ? "All in" : mine ? `${mine} in` : `${g.members ?? 1} ${g.members === 1 ? "person" : "people"}`}</span>
              </button>
            )
          })}
          <div className="menu__sep" />
          <p className="text-3" style={{ padding: "4px 12px 8px", maxWidth: 240 }}>Everyone in the group can read and edit these notes. Tap a group again to take them out.</p>
        </Popover>
      )}
      {colourPop.anchor && colourFor && (
        <Popover anchor={colourPop.anchor} onClose={() => { colourPop.close(); setColourFor(null) }}>
          <ColourPicker colour={colourFor.length === 1 ? store.get(colourFor[0].id)?.colour ?? "default" : "default"} background={colourFor.length === 1 ? store.get(colourFor[0].id)?.background ?? null : null}
            onColour={(colour) => void store.updateMany(colourFor.map((n) => n.id), { colour })}
            onBackground={(background) => void store.updateMany(colourFor.map((n) => n.id), { background })} />
        </Popover>
      )}

      {filterPop.anchor && (
        <Popover anchor={filterPop.anchor} onClose={filterPop.close} align="end">
          <div className="menu__label">Type</div>
          <div className="segmented" style={{ margin: "0 6px 6px" }}>
            <button aria-pressed={!filters.type} onClick={() => setFilters({ ...filters, type: null })}>All</button>
            <button aria-pressed={filters.type === "text"} onClick={() => setFilters({ ...filters, type: "text" })}><IconText /> Notes</button>
            <button aria-pressed={filters.type === "checklist"} onClick={() => setFilters({ ...filters, type: "checklist" })}><IconCheckbox /> Lists</button>
          </div>
          <div className="menu__label">Colour</div>
          <div className="swatches" style={{ padding: "0 8px 6px", maxWidth: 260 }}>
            {NOTE_COLOURS.map((c) => <button key={c} className="swatch" title={colourLabel(c)} aria-label={colourLabel(c)} aria-pressed={filters.colour === c} style={{ "--sw": colourVar(c) } as React.CSSProperties} onClick={() => setFilters({ ...filters, colour: filters.colour === c ? null : c })} />)}
          </div>
          <label className="menu__item"><input type="checkbox" className="checkbox" checked={filters.hasAttachments} onChange={(e) => setFilters({ ...filters, hasAttachments: e.target.checked })} /> Has attachments</label>
          <label className="menu__item"><input type="checkbox" className="checkbox" checked={filters.hasLinks} onChange={(e) => setFilters({ ...filters, hasLinks: e.target.checked })} /> Has links</label>
          <div className="menu__sep" />
          <div className="menu__label">Group by</div>
          <div className="segmented" style={{ margin: "0 6px 6px", flexWrap: "wrap" }}>
            {(["none", "label", "colour", "date", ...(hooks.groups.length ? ["group"] as const : [])] as const).map((g) => (
              <button key={g} aria-pressed={settings.groupBy === g} onClick={() => update({ groupBy: g })}>{g === "none" ? "Nothing" : g[0].toUpperCase() + g.slice(1)}</button>
            ))}
          </div>
          {filtering && <button className="menu__item" onClick={() => setFilters(NO_FILTERS)}><IconX /> Clear filters</button>}
        </Popover>
      )}

      {showLabels && <LabelsDialog store={store} ss={ss} labels={labels} onClose={() => setShowLabels(false)} />}
      {styleFor && <LabelStyleDialog label={styleFor} ss={ss} settings={settings} onClose={() => setStyleFor(null)} />}
      {labelMenu && (
        <Popover anchor={labelMenu.anchor} onClose={() => setLabelMenu(null)}>
          <div className="menu__label">{labelMenu.label}</div>
          <button className="menu__item" onClick={() => { setStyleFor(labelMenu.label); setLabelMenu(null) }}><IconPalette /> Edit look…</button>
          <button className="menu__item" onClick={async () => {
            const from = labelMenu.label
            setLabelMenu(null)
            const to = await dialogs.prompt({ title: "Rename label", initial: from, confirmLabel: "Rename" })
            if (to && to !== from) { await renameLabel(store, ss, from, to.trim()); if (view.kind === "label" && view.label === from) setView({ kind: "label", label: to.trim() }) }
          }}><IconPencil /> Rename…</button>
          {isStyled(styles[labelMenu.label]) && (
            <button className="menu__item" onClick={() => {
              const label = labelMenu.label
              setLabelMenu(null)
              const before = ss.reset(label, "all")
              toast("Label put back to the default look", { action: { label: "Undo", run: () => ss.restore(label, before) } })
            }}><IconRestore /> Reset to default</button>
          )}
        </Popover>
      )}
    </PictureDefaultsContext.Provider>
    </EmbedOpen.Provider>
    </AttachmentStore.Provider>
  )
}

function Empty({ view, query, onNew }: { view: View, query: string, onNew: () => void }) {
  if (view.kind === "group" && !query) return <div className="empty"><div className="empty__art"><IconUsers /></div><h2>No notes in this group yet</h2><p>Write a note here and it's shared with everyone in the group. For notes you already have, select them and use the group button, or open a note's settings.</p><button className="btn btn--primary" onClick={onNew}><IconPlus /> Write a note</button></div>
  if (query) return <div className="empty"><div className="empty__art"><IconSearch /></div><h2>Nothing matches “{query}”</h2><p>Try fewer words, or check the archive.</p></div>
  if (view.kind === "trash") return <div className="empty"><div className="empty__art"><IconTrash /></div><h2>The bin is empty</h2></div>
  if (view.kind === "archive") return <div className="empty"><div className="empty__art"><IconArchive /></div><h2>Nothing archived</h2><p>Archive notes to tuck them away without deleting them.</p></div>
  if (view.kind === "reminders") return <div className="empty"><div className="empty__art"><IconCheckbox /></div><h2>No reminders</h2><p>Add a reminder to any note or checklist item.</p></div>
  return (
    <div className="empty">
      <div className="empty__art"><IconText /></div>
      <h2>Your notes will appear here</h2>
      <p>Everything is saved on this device first, so it works offline.</p>
      <button className="btn btn--primary" onClick={onNew}><IconPlus /> Write a note</button>
    </div>
  )
}
