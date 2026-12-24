import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { contentDiffers, mergeNotes, same } from "../../shared/merge"
import { joinPresence, presenceAvailable, typingLabel } from "../lib/presence"
import { BLANK_CARD, featuredPictures, liveItems, type ChecklistItem, type LinkPreview, type Note, type RichNode } from "../../shared/model"
import { repairRawMarkdown } from "../../shared/markdown"
import { noteToClipboard, noteToMarkdown, richToText, textToRich, tidyCopy } from "../../shared/text"
import { IconArchive, IconCard, IconBell, IconEyeOff, IconLabel, IconList, IconPalette, IconPin, IconSave, IconText, IconUnarchive, IconUsers, IconX, IconAlert, IconShield, IconLink, IconGear, IconImage, IconPencil, IconTrash, IconLock, IconCamera, IconInclude, IconShare, IconCopy, IconHistory } from "../icons"
import { backgroundCss, colourStyle } from "../lib/backgrounds"
import { useCommands } from "../lib/commands"
import { useMediaQuery } from "../hooks/useMediaQuery"
import { copyText, errorMessage, isTouchDevice, saveFile, sharePicture } from "../lib/platform"
import { imageName, renderCard, type CardImage } from "../lib/cardImage"
import { CardShot } from "./CardShot"
import type { NoteStore } from "../lib/store/noteStore"
import { uuid } from "../lib/store/noteStore"
import { Popover, usePopover } from "../components/Popover"
import { dismiss, toast } from "../components/Toasts"
import type { useDialogs } from "../components/Dialogs"
import { Checklist } from "./Checklist"
import { ColourPicker, LabelPicker, ReminderDialog } from "./pickers"
import { RichEditor } from "./RichEditor"
import { editedTitle, formatWhen } from "./format"
import { HistoryDialog } from "./HistoryDialog"
import { isEmptyNote } from "./view"
import { LinkPreviewCard } from "./LinkPreviewCard"
import { MAX_LINKS, fetchPreview, isUrl } from "../lib/unfurl"
import { AttachmentStrip, type Framing } from "./AttachmentStrip"
import { FrameEditor } from "./FrameEditor"
import { usePictureSource } from "./PictureSource"
import { editorHooks } from "./editorHooks"
import { addImages } from "../lib/attachments"
import { InlinePictures } from "./NoteImage"
import { CardPanel } from "./CardPanel"
import { NoteSettings } from "./NoteSettings"
import { noteLink, noteLinkPath, noteReference } from "../lib/noteLink"
import { Tooltip } from "../components/Tooltip"
import { Outline } from "./Outline"
import { footerStoreFor } from "../lib/footerStore"
import { EmbedOpen, EmbedTrail, NotePicker } from "./NoteEmbed"
import { embedNode, expandNote, includedIds, outlineOn } from "../../shared/embeds"

// ── The note editor ───────────────────────────────────────────────────────────
// Edits a draft copy. Save (⌘S) writes it to this device straight away; sync
// then sends it on. With autosave on, Save happens a moment after you stop
// typing. If the note changes elsewhere while it's open, a clean editor just
// refreshes; a dirty one merges on save (see NoteStore.saveEdit).

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error"

interface Props {
  store: NoteStore
  note: Note
  isNew: boolean
  autosave: boolean
  labels: string[]
  dialogs: ReturnType<typeof useDialogs>
  syncLabel: (pending: boolean) => string
  onClose: () => void
  onDirty: (dirty: boolean) => void
  /** Group, sharing and security panels, supplied once those features exist */
  extraTools?: (draft: Note, set: (p: Partial<Note>) => void) => ReactNode
  onShare?: (n: Note) => void
  /** The picture options, so a picture can be framed for its card */
  /** Lets pictures be framed (shown only where the picture options are available) */
  framing?: boolean
  onSensitivity?: (n: Note, set: (p: Partial<Note>) => void) => void
  reveal?: (n: Note) => Note | null
  openVersion?: (n: Note) => Promise<Note>
  saveNote?: (original: Note | null, draft: Note) => Promise<{ note: Note, conflictCopy: Note | null }>
  onLock?: (fn: () => Promise<void> | void) => () => void
  /** Locks the vault again (saving and closing this note first). Only given where there is a vault */
  onRelock?: () => void
  groupNames: (ids: string[]) => string[]
  /** Opens another note (an included note's "Open note" link). The editor saves and closes this one first */
  onOpenNote?: (id: string) => void
}

/** Set while we step back ourselves, so that popstate isn't read as the user pressing Back */
let skipPop = false

export function NoteEditor({ framing, store, note, isNew, autosave, labels, dialogs, syncLabel, onClose, onDirty, onShare, onSensitivity, reveal, openVersion, saveNote, onLock, onRelock, groupNames, onOpenNote }: Props) {
  const footerStore = footerStoreFor(store)
  const [original, setOriginal] = useState(note)
  const [draft, setDraft] = useState(note)
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null)
  const [state, setState] = useState<SaveState>("idle")
  const [error, setError] = useState<string | null>(null)
  const [remoteChanged, setRemoteChanged] = useState(false)
  const [reminderFor, setReminderFor] = useState<null | { current: number | null, resolve: (v: number | null | undefined) => void }>(null)
  const colourPop = usePopover()
  const labelPop = usePopover()
  const [showSettings, setShowSettings] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const saving = useRef<Promise<void> | null>(null)
  const persisted = useRef(!isNew)
  // A body that is Markdown saved as plain text (from before Markdown edits were always converted): offer to format it
  const [rawFix, setRawFix] = useState<RichNode | null>(() => (note.type === "text" && note.sensitivity !== "encrypted" ? repairRawMarkdown(note.body) : null))

  const dirty = useMemo(() => contentDiffers(original, draft), [original, draft])
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  // Changes arriving from elsewhere (sync, another tab)
  const stored = store.get(note.id)
  // Encrypted notes are compared decrypted; until that's ready, changes are ignored
  const live = stored && reveal && stored.sensitivity === "encrypted" ? reveal(stored) ?? undefined : stored
  useEffect(() => {
    if (!live || same(live, original)) return
    if (onlyPathsChanged(original, live)) {
      // A picture finished uploading: take the paths without disturbing the draft
      const path = (id: string) => live.attachments.find((a) => a.id === id)?.path ?? null
      setOriginal(live)
      setDraft((d) => ({ ...d, rev: live.rev, recentOps: live.recentOps, attachments: d.attachments.map((a) => (a.path ? a : { ...a, path: path(a.id) })) }))
      return
    }
    if (!contentDiffers(original, live)) {
      // Only bookkeeping changed (our own save coming back from the server): carry on quietly
      setOriginal(live)
      setDraft((d) => ({ ...d, rev: live.rev, recentOps: live.recentOps }))
      return
    }
    if (!dirty) { setOriginal(live); setDraft(live); setRemoteChanged(false); return }
    // Our own edits are still unsaved: fold theirs in now, unless both of us changed the text
    // (that stays for the save to settle, as it always did)
    const m = mergeNotes(original, draftRef.current, live)
    if (m.bodyConflict) { setRemoteChanged(true); return }
    setOriginal(live)
    setDraft(m.merged)
    setRemoteChanged(false)
  }, [live]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = useCallback((p: Partial<Note>) => setDraft((d) => ({ ...d, ...p })), [])

  // Fill in previews for links that don't have one yet (not for encrypted notes: that would send the link to the server)
  const tried = useRef(new Set<string>())
  useEffect(() => {
    if (draft.sensitivity === "encrypted") return
    for (const l of draft.links) {
      if (l.title || tried.current.has(l.url)) continue
      tried.current.add(l.url)
      void fetchPreview(l.url).then((p) => {
        if (!p || (!p.title && !p.description && !p.image)) return
        const filled = Object.fromEntries(Object.entries({ ...p, url: l.url }).filter(([, v]) => v)) as unknown as LinkPreview
        setDraft((d) => ({ ...d, links: d.links.map((x) => (x.url === l.url && !x.title ? filled : x)) }))
      })
    }
  }, [draft.links, draft.sensitivity])

  const save = useCallback(async (): Promise<boolean> => {
    if (saving.current) await saving.current
    const d = draftRef.current
    const o = originalRef.current
    if (!contentDiffers(o, d) && persisted.current) return true
    if (!persisted.current && isEmptyNote(d)) return true
    setState("saving")
    let ok = true
    const run = (async () => {
      try {
        const { note: savedNote, conflictCopy } = saveNote
          ? await saveNote(persisted.current ? o : null, d)
          : persisted.current ? await store.saveEdit(o, d) : { note: await store.put(d), conflictCopy: null }
        persisted.current = true
        setOriginal(savedNote)
        setDraft((cur) => (same(cur, d) ? savedNote : cur))
        setRemoteChanged(false)
        setState("saved")
        setError(null)
        if (conflictCopy) toast("Someone else changed this note's text at the same time. Your version is saved as a conflict copy.", { ms: 8000 })
      } catch (e) {
        ok = false
        setError(errorMessage(e))
        setState("error")
      }
    })()
    saving.current = run
    await run
    saving.current = null
    return ok
  }, [store, saveNote])

  const draftRef = useRef(draft); draftRef.current = draft
  const originalRef = useRef(original); originalRef.current = original

  // Who else is typing (shared notes only)
  const shared = note.sharedWith.length > 0 || note.groupIds.length > 0
  const [typing, setTyping] = useState<string[]>([])
  const presence = useRef<ReturnType<typeof joinPresence> | null>(null)
  useEffect(() => {
    if (!shared || !persisted.current || !presenceAvailable() || note.sensitivity === "encrypted") return
    let p: ReturnType<typeof joinPresence> | null = null
    try { p = joinPresence(note.id, setTyping) } catch { return }
    presence.current = p
    return () => { presence.current = null; p?.leave(); setTyping([]) }
  }, [note.id, shared, original.rev > 0]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (dirty) presence.current?.ping() }, [draft, dirty])

  // Autosave a moment after typing stops
  useEffect(() => {
    if (!autosave || !dirty) return
    const t = setTimeout(() => { void save() }, 800)
    return () => clearTimeout(t)
  }, [autosave, dirty, draft, save])

  useEffect(() => { if (dirty && state !== "saving") setState("dirty") }, [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(async (then?: () => void) => {
    // Pictures taken out of the text are dropped from the note now, not while editing, so undo can bring them back
    const used = new Set<string>()
    const walk = (n: RichNode | null | undefined) => { if (!n) return; if (n.type === "noteImage") used.add(String(n.attrs?.attachmentId)); n.content?.forEach(walk) }
    walk(draftRef.current.body)
    const kept = draftRef.current.attachments.filter((a) => !a.inline || used.has(a.id))
    const pruned = kept.length !== draftRef.current.attachments.length
    if (pruned) { draftRef.current = { ...draftRef.current, attachments: kept }; setDraft(draftRef.current) }
    if (dirty || pruned) {
      if (autosave) { if (!await save()) return }
      else {
        const choice = await dialogs.unsaved({ title: "Save changes to this note?", body: "Your edits haven't been saved yet." })
        if (choice === null) return
        if (choice === "save" && !await save()) return
      }
    }
    // A jump to another note closes this one itself (the board decides what comes next)
    if (then) then()
    else onClose()
  }, [dirty, autosave, save, dialogs, onClose])

  // The browser's Back (or a swipe back on a phone) closes the note instead of leaving the app
  const jump = useCallback((id: string) => { if (onOpenNote) void close(() => onOpenNote(id)) }, [close, onOpenNote])
  const closeRef = useRef(close); closeRef.current = close
  useEffect(() => {
    let mounted = true
    const enter = () => history.pushState({ noteOpen: true }, "", isNew ? undefined : noteLinkPath(note.id))
    const first = setTimeout(enter) // after React's development double-mount has settled
    const onPop = () => {
      if (skipPop) { skipPop = false; return }
      void closeRef.current().then(() => { if (mounted) enter() }) // still open (the unsaved-changes prompt was cancelled)
    }
    window.addEventListener("popstate", onPop)
    return () => {
      mounted = false
      clearTimeout(first)
      window.removeEventListener("popstate", onPop)
      // Closed by a button: drop the entry we added (not when Back already did)
      if (history.state?.noteOpen) {
        skipPop = true
        window.addEventListener("popstate", () => setTimeout(() => { skipPop = false }), { once: true })
        history.back()
      }
    }
  }, [])

  // Choosing notes to include
  const [picker, setPicker] = useState<null | { resolve: (v: { id: string, title: string }[]) => void }>(null)
  const pickNotes = useCallback(() => new Promise<{ id: string, title: string }[]>((resolve) => setPicker({ resolve })), [])
  const includeAtEnd = useCallback(async () => {
    const picked = await pickNotes()
    if (!picked.length) return
    const body = draftRef.current.body ?? { type: "doc", content: [] }
    const content = (body.content ?? []).filter((n, _i, all) => !(all.length === 1 && n.type === "paragraph" && !n.content?.length))
    const next = { ...body, content: [...content, ...picked.map((p) => embedNode(p.id, p.title))] }
    set({ body: next, bodyText: richToText(next) })
  }, [pickNotes, set])

  // Locking (by hand, idle or in the background) saves an open sensitive note and closes it
  const sensitive = draft.sensitivity !== "none" || original.sensitivity !== "none"
  useEffect(() => {
    if (!sensitive || !onLock) return
    return onLock(async () => {
      if (contentDiffers(originalRef.current, draftRef.current)) await save()
      onClose()
    })
  }, [sensitive, onLock, save, onClose])

  // Escape closes, unless a dialog is open on top (popovers stop it themselves)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelectorAll(".modal-backdrop").length > 1) return
      e.preventDefault()
      void close()
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [close])

  useCommands((cmd) => {
    if (cmd === "save") { void save(); return true }
    if (cmd === "closeNote") { void close(); return true }
    if (cmd === "pin") { set({ pinned: !draftRef.current.pinned }); return true }
    if (cmd === "archive") { set({ archived: !draftRef.current.archived }); return true }
    if (cmd === "undo" && untouchedSinceSwitch()) { undoSwitch(); return true }
    return false
  })

  // Pictures: shrunk and saved on this device at once, uploaded once the note syncs
  const source = usePictureSource((f) => setFeatured(f))
  // A card has one featured picture; any others go inside the text
  const setFeatured = async (file: File) => {
    const { added, skipped } = await addImages(store, note.id, [file])
    if (added.length) setDraft((d) => ({ ...d, attachments: [...d.attachments.filter((a) => a.inline), added[0]] }))
    if (skipped.length) toast(skipped.join(". "), { kind: "error" })
  }
  const addInline = async (files: File[]) => {
    const { added, skipped } = await addImages(store, note.id, files)
    const marked = added.map((a) => ({ ...a, inline: true }))
    if (marked.length) setDraft((d) => ({ ...d, attachments: [...d.attachments, ...marked] }))
    if (skipped.length) toast(skipped.join(". "), { kind: "error" })
    return marked
  }

  // Bank card details live only in encrypted notes
  const addCard = () => {
    if (draftRef.current.sensitivity !== "encrypted") {
      toast("Bank card details are kept in encrypted notes. Choose Encrypted first, then add the card.", { ms: 7000 })
      onSensitivity?.(draftRef.current, set)
      return
    }
    set({ card: { ...BLANK_CARD }, isCard: true })
  }

  const pickReminder = (current: number | null) => new Promise<number | null | undefined>((resolve) => setReminderFor({ current, resolve }))

  // Switching between text and checklist. The note as it was before the switch
  // is kept, so switching straight back (or Undo / ⌘Z) restores it exactly
  // instead of rebuilding it from the converted lines.
  const switched = useRef<{ before: Note, after: Note } | null>(null)
  const applySwitch = (before: Note, after: Note) => {
    switched.current = { before, after }
    setDraft(after)
    toast(after.type === "checklist" ? "Switched to a checklist" : "Switched to text", { action: { label: "Undo", run: undoSwitch } })
  }
  const undoSwitch = () => {
    const s = switched.current
    if (!s) return false
    switched.current = null
    setDraft((d) => ({ ...s.before, title: d.title, colour: d.colour, background: d.background, labels: d.labels, pinned: d.pinned, archived: d.archived, reminderAt: d.reminderAt }))
    return true
  }
  /** Whether nothing has changed since the last switch, so it can be reversed cleanly */
  const untouchedSinceSwitch = () => !!switched.current && !contentDiffers(switched.current.after, draftRef.current)

  const toChecklist = () => {
    if (untouchedSinceSwitch() && switched.current!.before.type === "checklist") return void undoSwitch()
    // Checkboxes in the text become items (keeping ticked); every other line becomes an item too
    const found: { text: string, done: boolean }[] = []
    const walk = (n: RichNode) => {
      if (n.type === "taskItem") { found.push({ text: richToText({ type: "doc", content: n.content ?? [] }).replace(/\n+/g, " ").trim(), done: !!n.attrs?.checked }); return }
      if (n.type === "paragraph" || n.type === "heading") { const t = richToText({ type: "doc", content: [n] }).trim(); if (t) found.push({ text: t.replace(/^[-*•☐☑✓]\s*/, ""), done: false }); return }
      n.content?.forEach(walk)
    }
    draft.body?.content?.forEach(walk)
    const start = liveItems(draft.items).length
    const items: ChecklistItem[] = found.filter((f) => f.text).map((f, i) => ({ id: uuid(), text: f.text, done: f.done, indent: 0, pos: start + i, remindAt: null }))
    applySwitch(draft, { ...draft, type: "checklist", items: [...draft.items, ...items], body: null, bodyText: "" })
  }
  const toText = () => {
    if (untouchedSinceSwitch() && switched.current!.before.type === "text") return void undoSwitch()
    const items = liveItems(draft.items)
    // The description stays on top; the items become a real checklist underneath
    const tasks: RichNode[] = items.length ? [{ type: "taskList", content: items.map((i) => ({ type: "taskItem", attrs: { checked: i.done }, content: [{ type: "paragraph", ...(i.text ? { content: [{ type: "text", text: i.text }] } : {}) } as RichNode] })) }] : []
    const keep = draft.body?.content?.filter((n) => n.type !== "paragraph" || n.content?.length) ?? []
    const body: RichNode = { type: "doc", content: [...keep, ...tasks].length ? [...keep, ...tasks] : [{ type: "paragraph" }] }
    applySwitch(draft, { ...draft, type: "text", body, bodyText: richToText(body), items: draft.items.map((i) => ({ ...i, deleted: true, text: "" })) })
  }

  // ⌘Z / Ctrl+Z straight after a switch reverses it
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || e.shiftKey || !(e.metaKey || e.ctrlKey)) return
      if (!untouchedSinceSwitch()) return
      e.preventDefault()
      e.stopPropagation()
      undoSwitch()
    }
    window.addEventListener("keydown", key, true)
    return () => window.removeEventListener("keydown", key, true)
  })

  const promptForLink = (current: string) => dialogs.prompt({ title: current ? "Edit link" : "Add a link", initial: current, confirmLabel: "Save", hint: "Leave empty to remove the link" }).then((v) => (v === null ? null : v))

  const bg = backgroundCss(draft.background)
  const statusText = state === "error" ? "Couldn't save"
    : typing.length ? typingLabel(typing)
    : remoteChanged ? "Changed on another device. Merging when saved"
    : state === "saving" || (dirty && autosave) ? "Saving…"
    : dirty ? "Unsaved changes"
    : persisted.current ? syncLabel(store.isPending(note.id)) : "New note"

  const removePicture = async (id: string) => {
    if (!(await dialogs.confirm({ title: "Remove this picture?", body: "It will be taken off the note.", confirmLabel: "Remove", danger: true }))) return false
    set({ attachments: draftRef.current.attachments.filter((a) => a.id !== id) })
    return true
  }
  // Shared by the picture viewer and the footer picture shortcut
  const framingTools: Framing | undefined = framing ? { onView: (v) => set(v), onFrame: (id, frames) => set({ attachments: draft.attachments.map((a) => { if (a.id !== id) return a; const { frame: _a, frameOpen: _b, frameInjected: _c, ...rest } = a; return { ...rest, ...frames } }) }),
            onReplace: async (id, file) => {
              const { added, skipped } = await addImages(store, note.id, [file])
              if (!added.length) { toast(skipped[0] ?? "Couldn't use that picture", { kind: "error" }); return }
              set({ attachments: draft.attachments.map((a) => (a.id === id ? added[0] : a)) })
            } } : undefined
  // Saving the note as one picture: drawn off screen at full height, then saved or sent on
  const [shot, setShot] = useState<null | { note: Note, run: (el: HTMLElement) => void }>(null)
  const making = useRef(false)
  const makeImage = async (how: "send" | "copy") => {
    const n = draftRef.current
    if (making.current) return
    if (isEmptyNote(n)) { toast("Add something to the note first"); return }
    if (n.sensitivity !== "none" && !await dialogs.confirm({
      title: "Make a picture of this private note?",
      body: `This ${n.sensitivity === "encrypted" ? "encrypted" : "locked"} note is open now, so the picture shows its text. Once it's saved or sent it isn't protected any more.${n.card ? " Bank card details are never included." : ""}`,
      confirmLabel: "Make picture"
    })) return
    making.current = true
    const wait = toast("Making a picture…", { ms: 30_000 })
    try {
      const page = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#ffffff"
      const img = await new Promise<CardImage>((resolve, reject) => setShot({ note: n, run: (el) => { renderCard(el, { format: how === "copy" ? "png" : "auto", background: page }).then(resolve, reject) } }))
      const kb = img.blob.size < 1_000_000 ? `${Math.max(1, Math.round(img.blob.size / 1024))} KB` : `${(img.blob.size / 1_000_000).toFixed(1)} MB`
      if (how === "copy") {
        await navigator.clipboard.write([new ClipboardItem({ [img.mime]: img.blob })])
        toast(`Copied as an image (${kb})`)
        return
      }
      const name = imageName(n.title, img.ext)
      const send = async (): Promise<void> => {
        const r = isTouchDevice() ? await sharePicture(img.blob, name, img.mime) : "unsupported"
        if (r === "blocked") { toast(`Picture ready (${kb})`, { ms: 20_000, action: { label: "Share", run: () => void send() } }); return }
        if (r === "shared" || r === "cancelled") return
        const saved = await saveFile(img.blob, name, img.mime, { description: "Note picture", share: false })
        if (saved !== "cancelled") toast(`Saved as ${name} (${kb})`)
      }
      await send()
    } catch (e) {
      toast(`Couldn't make the picture. ${errorMessage(e)}`, { kind: "error", ms: 7000 })
    } finally {
      dismiss(wait)
      setShot(null)
      making.current = false
    }
  }
  const picturePop = usePopover()
  const [styling, setStyling] = useState(false)
  const featured = featuredPictures(draft)[0]
  // On a phone the pictures scroll with the text, so more of the note is visible; on a bigger screen they stay pinned above it
  const phone = useMediaQuery("(max-width: 760px)")
  const pictures = featuredPictures(draft).length > 0 ? (

      <div className="editor__pics">
        <AttachmentStrip note={draft} onClose={() => void close()} onRemove={removePicture} framing={framingTools} />
      </div>
  ) : null

  // Every footer button. Which ones show, and in what order, is the person's own choice (Settings › Note footer).
  // A button that doesn't apply to this note right now (no labels yet, an encrypted note's picture) is null
  const footer = useSyncExternalStore(footerStore.subscribe, footerStore.getSnapshot)
  const btn = (label: string, icon: ReactNode, onClick: (e: React.MouseEvent<HTMLButtonElement>) => void, extra: { title?: string, on?: boolean, popup?: boolean } = {}) => (
    <Tooltip label={extra.title ?? label}>
      <button className={`btn btn--icon${extra.on ? " is-on" : ""}`} aria-label={label} aria-pressed={extra.on === undefined ? undefined : extra.on} aria-haspopup={extra.popup ? "menu" : undefined} onClick={onClick}>{icon}</button>
    </Tooltip>
  )
  const tools: Record<string, ReactNode> = {
    reminder: btn("Reminder", <IconBell />, async () => { const t = await pickReminder(draft.reminderAt); if (t !== undefined) set({ reminderAt: t }) }),
    colour: btn("Colour and background", <IconPalette />, (e) => colourPop.open(e.currentTarget)),
    labels: btn("Labels", <IconLabel />, (e) => labelPop.open(e.currentTarget)),
    labelOnly: draft.labels.length > 0 ? btn("Only show in its labels", <IconEyeOff />, () => set({ labelOnly: !draft.labelOnly }), { on: !!draft.labelOnly, title: draft.labelOnly ? "Only shown under its labels. Click to show on the main board too" : "Hide from the main Notes board" }) : null,
    picture: draft.sensitivity !== "encrypted" ? btn(featured ? "Card picture" : "Add a card picture", <IconImage />, (e) => { if (featured) picturePop.open(e.currentTarget); else source.pick() }, { popup: !!featured }) : null,
    share: onShare ? btn("Share and groups", <IconUsers />, () => onShare(draft)) : null,
    card: draft.sensitivity !== "locked" && !draft.card ? btn("Add bank card details", <IconCard />, addCard) : null,
    link: editorHooks.addLink ? btn("Add a link preview", <IconLink />, () => editorHooks.addLink?.(draft, set, dialogs)) : null,
    type: btn(draft.type === "checklist" ? "Switch to text" : "Switch to checklist", draft.type === "checklist" ? <IconText /> : <IconList />, draft.type === "checklist" ? toText : toChecklist),
    archive: btn(draft.archived ? "Restore from archive" : "Archive", draft.archived ? <IconUnarchive /> : <IconArchive />, () => set({ archived: !draft.archived })),
    image: btn("Save as image", <IconCamera />, () => void makeImage("send")),
    history: store.syncs ? btn("Version history", <IconHistory />, () => setShowHistory(true)) : null,
    settings: btn("Note settings", <IconGear />, () => setShowSettings(true)),
    pin: btn(draft.pinned ? "Unpin" : "Pin", <IconPin filled={draft.pinned} />, () => set({ pinned: !draft.pinned }), { on: draft.pinned, title: draft.pinned ? "Unpin (⇧⌘P)" : "Pin (⇧⌘P)" }),
    include: draft.type === "text" ? btn("Include notes", <IconInclude />, () => void includeAtEnd()) : null,
    copyLink: btn("Copy link to this note", <IconShare />, () => void copyText(noteLink(draft.id)).then(() => toast("Link copied"))),
    copyText: btn("Copy text", <IconCopy />, () => void copyText(noteToClipboard(expandNote(draft, store.get.bind(store)))).then(() => toast("Copied")))
  }

  return (
    <InlinePictures.Provider value={draft.attachments}>
    <EmbedTrail.Provider value={[draft.id]}>
    <EmbedOpen.Provider value={onOpenNote ? jump : null}>
    <div className="modal-backdrop editor-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) void close() }}>
      <div className={`editor${draft.colour !== "default" ? " editor--coloured" : ""}`} role="dialog" aria-modal="true" aria-label="Edit note"
        style={{ ...colourStyle(draft.colour), backgroundImage: bg.backgroundImage, backgroundSize: bg.backgroundSize }}
        onPaste={(e) => {
          if ([...e.clipboardData.files].some((f) => f.type.startsWith("image/"))) return
          // Pastes inside other dialogs (variable settings, pickers) bubble up through React portals: they're not note text
          if ((e.target as HTMLElement).closest?.("[role=dialog]") !== e.currentTarget) return
          // A pasted link also gets a preview card (the text is pasted as usual)
          const text = e.clipboardData.getData("text/plain").trim()
          if (isUrl(text)) setDraft((d) => (d.links.some((l) => l.url === text) || d.links.length >= MAX_LINKS ? d : { ...d, links: [...d.links, { url: text }] }))
        }}
        >
        {source.node}

        {draft.conflictOf && (
          <div className="banner editor__banner"><IconAlert /> <span>This is a conflict copy: the text couldn't be merged automatically. Compare it with the original, keep what you need, then delete this copy.</span></div>
        )}
        {error && <div className="banner banner--error editor__banner"><IconAlert /> <span>Couldn't save on this device: {error}</span> <button className="btn btn--sm btn--secondary" onClick={() => void save()}>Try again</button></div>}

        {rawFix && (
          <div className="banner editor__banner"><IconAlert /> <span>This note looks like Markdown that was never formatted.</span>
            <button className="btn btn--sm btn--secondary" onClick={() => { set({ body: rawFix, bodyText: richToText(rawFix) }); setRawFix(null) }}>Format it</button>
            <button className="btn btn--sm btn--ghost" onClick={() => setRawFix(null)}>Leave as it is</button>
          </div>
        )}

        {!phone && pictures}

        <div className="editor__head">
          <input className="editor__title" placeholder="Title" value={draft.title} maxLength={300} onChange={(e) => set({ title: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return
              e.preventDefault()
              if (draft.type === "checklist") document.querySelector<HTMLElement>(".editor__body .ProseMirror, .editor__body input")?.focus()
              else editorHooks.editor?.commands.focus("start")
            }}
            autoFocus={isNew} />
          <button className={`btn btn--icon${draft.pinned ? " is-active" : ""}`} aria-label={draft.pinned ? "Unpin" : "Pin"} title={draft.pinned ? "Unpin (⇧⌘P)" : "Pin (⇧⌘P)"} onClick={() => set({ pinned: !draft.pinned })}><IconPin filled={draft.pinned} /></button>
        </div>

        {draft.card && (
          <CardPanel card={draft.card} title={draft.title} onChange={(card) => set({ card })}
            onRemove={async () => { if (await dialogs.confirm({ title: "Remove the card details?", body: "The card, its number and its code are removed from this note. The rest of the note stays.", confirmLabel: "Remove", danger: true })) set({ card: null, isCard: false }) }} />
        )}

        <div className="editor__meta">
          {draft.reminderAt && <button className="pill" onClick={async () => { const t = await pickReminder(draft.reminderAt); if (t !== undefined) set({ reminderAt: t }) }}><IconBell width={11} height={11} /> {formatWhen(draft.reminderAt)}</button>}
          {groupNames(draft.groupIds).map((g) => <span key={g} className="pill pill--accent"><IconUsers width={11} height={11} /> {g}</span>)}
          {draft.labels.map((l) => <button key={l} className="pill" onClick={() => set({ labels: draft.labels.filter((x) => x !== l) })} title="Remove label">{l} <IconX width={10} height={10} /></button>)}
          {draft.sensitivity !== "none" && <span className="pill pill--accent"><IconShield width={11} height={11} /> {draft.sensitivity === "encrypted" ? "Encrypted" : "Locked (not encrypted)"}</span>}
        </div>

        <div className={`editor__split${outlineOn(draft) ? " has-outline" : ""}`}>
        {outlineOn(draft) && <Outline body={draft.body} store={store} hostId={draft.id} nested={!!draft.outlineNested} />}
        <div className="editor__body">
          {phone && pictures}
          {draft.type === "checklist" && (
            <div className="editor__desc">
              <RichEditor compact value={draft.body} onChange={(body) => set({ body, bodyText: richToText(body) })} placeholder="Add a description…" promptForLink={promptForLink} />
            </div>
          )}
          {draft.type === "checklist"
            ? <Checklist items={draft.items} onChange={(items) => set({ items })} onPickReminder={pickReminder}
              rich={{ promptForLink, onImages: draft.sensitivity === "encrypted" ? undefined : addInline, onIncludeNotes: pickNotes, variables: { noteId: draft.id, persist: draft.sensitivity !== "encrypted" }, toolbarHost }} />
            : <RichEditor value={draft.body} onChange={(body) => set({ body, bodyText: richToText(body) })} autoFocus={false} promptForLink={promptForLink} onImages={draft.sensitivity === "encrypted" ? undefined : addInline} onIncludeNotes={pickNotes} variables={{ noteId: draft.id, persist: draft.sensitivity !== "encrypted" }} toolbarHost={toolbarHost}
                editorRef={editorHooks.setEditor} />}
          {draft.links.length > 0 && (
            <div className="editor__links">
              {draft.links.map((l) => <LinkPreviewCard key={l.url} link={l} onRemove={() => set({ links: draft.links.filter((x) => x.url !== l.url) })} />)}
            </div>
          )}
        </div>
        </div>


        <div className="editor__toolslot" ref={setToolbarHost} />

        <div className="editor__bar">
          <div className="editor__tools">
            {footer.shown.map((id) => <Fragment key={id}>{tools[id]}</Fragment>)}
          </div>
          <span className={`editor__status${state === "error" ? " is-error" : dirty ? " is-dirty" : ""}`} aria-live="polite" title={persisted.current ? editedTitle(draft, store.uid) : undefined}>
            {dirty && <span className="dot" />} {statusText}
          </span>
          {sensitive && onRelock && (
            <button className="btn btn--secondary editor__relock" onClick={onRelock} aria-label="Lock again" title={draft.sensitivity === "encrypted" ? "Lock again: saves, closes this note and locks your sensitive notes" : "Lock again: saves, closes this note and hides locked notes"}><IconLock /> <span>Lock</span></button>
          )}
          {(!autosave || state === "error") && <button className="btn btn--secondary" onClick={() => void save()} disabled={!dirty || state === "saving"} title="Save (⌘S)"><IconSave /> Save</button>}
          <button className="btn btn--primary" onClick={() => void close()}>Done</button>
        </div>
      </div>

      {picturePop.anchor && featured && (
        <Popover anchor={picturePop.anchor} onClose={picturePop.close}>
          <>
            {framingTools && <button className="menu__item" role="menuitem" onClick={() => { picturePop.close(); setStyling(true) }}><IconPencil /> Style picture</button>}
            <button className="menu__item" role="menuitem" onClick={() => { picturePop.close(); source.pick() }}><IconImage /> Change picture</button>
            <button className="menu__item menu__item--danger" role="menuitem" onClick={() => { picturePop.close(); void removePicture(featured.id) }}><IconTrash /> Delete picture</button>
          </>
        </Popover>
      )}
      {styling && featured && framingTools && (
        <div className="lightbox modal-backdrop">
          <FrameEditor key={featured.id} att={featured} note={draft} onView={framingTools.onView} onReplace={framingTools.onReplace}
            onCancel={() => setStyling(false)}
            onDone={(frames, v) => { framingTools.onView(v); framingTools.onFrame(featured.id, frames); setStyling(false) }} />
        </div>
      )}
      {colourPop.anchor && (
        <Popover anchor={colourPop.anchor} onClose={colourPop.close}>
          <ColourPicker colour={draft.colour} background={draft.background} onColour={(colour) => set({ colour })} onBackground={(background) => set({ background })}
            onImage={editorHooks.pickBackground ? () => editorHooks.pickBackground?.(draft, set) : undefined} />
        </Popover>
      )}
      {labelPop.anchor && (
        <Popover anchor={labelPop.anchor} onClose={labelPop.close}>
          <LabelPicker all={[...new Set([...labels, ...draft.labels])]} selected={draft.labels} onChange={(l) => set({ labels: l })} />
        </Popover>
      )}
      {showHistory && <HistoryDialog store={store} note={draft} dialogs={dialogs} openVersion={openVersion} onRestore={set} onClose={() => setShowHistory(false)} />}
      {showSettings && (
        <NoteSettings note={draft} set={set} onClose={() => setShowSettings(false)} reminderText={draft.reminderAt ? formatWhen(draft.reminderAt) : "Set a reminder"}
          actions={{
            setReminder: async () => { const t = await pickReminder(draftRef.current.reminderAt); if (t !== undefined) set({ reminderAt: t }) },
            openColour: (el) => colourPop.open(el),
            openLabels: (el) => labelPop.open(el),
            share: onShare && draft.sensitivity !== "encrypted" ? () => { setShowSettings(false); onShare(draftRef.current) } : undefined,
            sensitivity: onSensitivity ? () => { setShowSettings(false); onSensitivity(draftRef.current, set) } : undefined,
            addLink: editorHooks.addLink ? () => { setShowSettings(false); editorHooks.addLink?.(draftRef.current, set, dialogs) } : undefined,
            pictureAdd: () => source.pick(),
            pictureRemove: async () => { if (await dialogs.confirm({ title: "Remove the card picture?", body: "It will be taken off the note.", confirmLabel: "Remove", danger: true })) set({ attachments: draftRef.current.attachments.filter((a) => a.inline) }) },
            toggleCard: async (on) => {
              if (on) { addCard(); return }
              if (await dialogs.confirm({ title: "Remove the card details?", body: "The card, its number and its code are removed from this note. The rest of the note stays.", confirmLabel: "Remove", danger: true })) set({ card: null, isCard: false })
            },
            toggleChecklist: (on) => (on ? toChecklist() : toText()),
            includeNotes: draftRef.current.type === "text" ? () => { setShowSettings(false); void includeAtEnd() } : undefined,
            copyText: () => void copyText(noteToClipboard(expandNote(draftRef.current, store.get.bind(store)))).then(() => toast("Copied")),
            copyId: () => void copyText(draftRef.current.id).then(() => toast("Note ID copied")),
            copyLink: () => void copyText(noteLink(draftRef.current.id)).then(() => toast("Link copied")),
            saveImage: () => { setShowSettings(false); void makeImage("send") },
            copyImage: typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function" ? () => { setShowSettings(false); void makeImage("copy") } : undefined,
            history: store.syncs ? () => { setShowSettings(false); setShowHistory(true) } : undefined,
            copyReference: () => void copyText(noteReference(draftRef.current)).then(() => toast("Details copied")),
            copyMarkdown: () => void copyText(tidyCopy(noteToMarkdown(expandNote(draftRef.current, store.get.bind(store))))).then(() => toast("Copied as Markdown")),
            duplicate: async () => {
              const { id: _id, ...rest } = draftRef.current
              await store.create({ ...rest, title: rest.title ? `${rest.title} (copy)` : "", rev: 0, recentOps: [], readers: [], pinned: false, conflictOf: null, items: rest.items.filter((i) => !i.deleted).map((i) => ({ ...i, id: uuid() })) })
              toast("Note duplicated")
            },
            trash: async () => {
              setShowSettings(false)
              if (persisted.current) { await store.trash(note.id); toast("Moved to bin", { action: { label: "Undo", run: () => void store.restore(note.id) } }) }
              onDirty(false)
              onClose()
            }
          }} />
      )}
      {shot && <CardShot note={shot.note} onReady={shot.run} />}
      {picker && <NotePicker store={store} hostId={draft.id} already={includedIds(draft.body)} onDone={(v) => { picker.resolve(v); setPicker(null) }} />}
      {reminderFor && <ReminderDialog current={reminderFor.current} onDone={(v) => { reminderFor.resolve(v); setReminderFor(null) }} />}
    </div>
    </EmbedOpen.Provider>
    </EmbedTrail.Provider>
    </InlinePictures.Provider>
  )
}

/** Whether two versions differ only by attachments gaining their upload path */
function onlyPathsChanged(a: Note, b: Note) {
  const strip = (n: Note) => ({ ...n, attachments: n.attachments.map((x) => ({ ...x, path: null })), rev: 0, recentOps: [], updatedAt: 0, updatedBy: null })
  return !same(a.attachments, b.attachments) && same(strip(a), strip(b))
}

export { textToRich }
