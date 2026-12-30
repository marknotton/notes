import { useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Extension } from "@tiptap/core"
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { TaskItem, TaskList } from "@tiptap/extension-list"
import { Placeholder } from "@tiptap/extensions"
import type { RichNode } from "../../shared/model"
import { looksLikeMarkdown, markdownToRich } from "../../shared/markdown"
import { richToMarkdown } from "../../shared/text"
import { dashesToRules, isDashLine } from "../../shared/structure"
import { IconBold, IconBox, IconBullets, IconCheckbox, IconCode, IconDivider, IconH1, IconH2, IconH3, IconImage, IconInclude, IconVariable, IconItalic, IconLink, IconNumbers, IconQuote, IconStrike, IconUnderline, IconRedo, IconUndo } from "../icons"
import { openExternal } from "../lib/platform"
import { safeHref } from "../../shared/links"
import { BareLinks } from "./bareLinks"
import { extraExtensions } from "./editorExtensions"
import { NoteImage } from "./NoteImage"
import { NoteEmbed } from "./NoteEmbed"
import { Variable, VariableDialog, VariableHost, useVariableUpkeep, type VariableHostInfo } from "./Variable"
import { forgetNote } from "../lib/variables/engine"
import { Box } from "./Box"
import { embedNode } from "../../shared/embeds"
import { TEXT_SIZES, TextSize } from "./TextSize"
import { Tooltip } from "../components/Tooltip"
import { Popover, usePopover } from "../components/Popover"

// ── Rich text editor ──────────────────────────────────────────────────────────
// Tiptap (ProseMirror) for editing, with our own toolbar. The same editor runs
// on desktop, Android and the web. Content is stored as Tiptap JSON.

interface Props {
  /** Where to draw the toolbar, outside the scrolling text (it stays inline when absent) */
  toolbarHost?: HTMLElement | null
  value: RichNode | null
  onChange: (doc: RichNode) => void
  placeholder?: string
  autoFocus?: boolean
  /** Asks for a URL (window.prompt doesn't work in Tauri) */
  promptForLink: (current: string) => Promise<string | null>
  editorRef?: (e: Editor | null) => void
  /** A short description box: no toolbar, no Markdown view */
  compact?: boolean
  /** Saves pictures with the note and returns their attachments, so they can be placed in the text. Without it, pictures can't be added here */
  onImages?: (files: File[]) => Promise<{ id: string, name: string }[]>
  /** Asks which notes to include. Without it, notes can't be included from here */
  onIncludeNotes?: () => Promise<{ id: string, title: string }[]>
  /** The note's id, so variables can be added and kept fresh. Without it, variables show but can't be made here */
  variables?: VariableHostInfo
  /** No checklists inside this text (a list item's description can't hold another list) */
  noTasks?: boolean
  /** Keep the toolbar away, e.g. for a description that isn't the one being edited */
  hideToolbar?: boolean
  /** Called when the text gains focus */
  onFocus?: () => void
}

/** Enter on a line that is only dashes turns it into a divider */
const DashLine = Extension.create({
  name: "dashLine",
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection
        if (!empty || $from.parent.type.name !== "paragraph" || !isDashLine($from.parent.toJSON() as RichNode)) return false
        const from = $from.before(), to = $from.after()
        return editor.chain().insertContentAt({ from, to }, [{ type: "horizontalRule" }, { type: "paragraph" }]).focus().run()
      }
    }
  }
})

export function RichEditor({ value, onChange, placeholder = "Write something…", autoFocus, promptForLink, editorRef, compact, onImages, onIncludeNotes, toolbarHost, variables, noTasks, hideToolbar, onFocus }: Props) {
  const imagesRef = useRef(onImages); imagesRef.current = onImages
  const onFocusRef = useRef(onFocus); onFocusRef.current = onFocus
  const changing = useRef(false)
  const instance = useRef<Editor | null>(null)
  const [markdown, setMarkdown] = useState(false)
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, linkOnPaste: true, protocols: ["mailto", "tel"], HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" } }
      }),
      ...(noTasks ? [] : [TaskList]),
      NoteImage,
      NoteEmbed,
      Variable,
      Box,
      TextSize,
      BareLinks,
      DashLine,
      ...(noTasks ? [] : [TaskItem.configure({ nested: true })]),
      Placeholder.configure({ placeholder }),
      ...extraExtensions()
    ],
    content: (dashesToRules(value) as object | null) ?? "",
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: { class: "rich", spellcheck: "true" },
      handleClick: (_view, _pos, event) => {
        // ⌘/Ctrl-click opens links in the system browser. A plain click just places the cursor, so link text stays editable
        const a = (event.target as HTMLElement).closest("a")
        const href = a && safeHref(a.getAttribute("href"))
        if (href && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void openExternal(href); return true }
        return false
      },
      // Pasted Markdown becomes formatted text. Ordinary text and rich pastes are left alone
      handlePaste: (view, event) => {
        const pics = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"))
        if (pics.length && imagesRef.current) { event.preventDefault(); void place(pics); return true }
        const data = event.clipboardData
        const plain = data?.getData("text/plain") ?? ""
        if (!plain || !looksLikeMarkdown(plain) || view.state.selection.$from.parent.type.name === "codeBlock") return false
        if (/<(h[1-6]|ul|ol|li|strong|b|em|i|table|a|blockquote)[\s>]/i.test(data?.getData("text/html") ?? "")) return false
        instance.current?.chain().focus().insertContent(markdownToRich(plain).content ?? []).run()
        return true
      },
      handleDrop: (_view, event) => {
        const pics = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"))
        if (!pics.length || !imagesRef.current) return false
        event.preventDefault(); void place(pics); return true
      }
    },
    onFocus: () => onFocusRef.current?.(),
    onUpdate: ({ editor }) => {
      changing.current = true
      onChange(editor.getJSON() as RichNode)
      changing.current = false
    }
  })

  useEffect(() => { instance.current = editor; editorRef?.(editor) }, [editor, editorRef])

  // Web and script variables refresh while the note is open. An encrypted note's answers stay out of this device's storage
  useVariableUpkeep(editor, variables)
  useEffect(() => { if (variables && !variables.persist) forgetNote(variables.noteId) }, [variables])
  const [addingVariable, setAddingVariable] = useState(false)

  /** Saves the pictures with the note, then puts them in the text where the caret is */
  const place = async (files: File[]) => {
    const added = await imagesRef.current?.(files)
    if (!added?.length) return
    instance.current?.chain().focus().insertContent(added.map((a) => ({ type: "noteImage", attrs: { attachmentId: a.id, alt: a.name, width: 100, align: "center" } }))).run()
  }

  /** Puts the chosen notes in the text where the caret is */
  const include = async () => {
    const picked = await onIncludeNotes?.()
    if (!picked?.length) return
    instance.current?.chain().focus().insertContent(picked.map((p) => embedNode(p.id, p.title))).run()
  }

  // Outside changes (a sync arriving while the note is open, not dirty)
  useEffect(() => {
    if (!editor || changing.current) return
    const cur = JSON.stringify(editor.getJSON())
    if (cur !== JSON.stringify(dashesToRules(value) ?? { type: "doc", content: [{ type: "paragraph" }] })) {
      editor.commands.setContent((dashesToRules(value) as object | null) ?? "", { emitUpdate: false })
    }
  }, [editor, value])

  /** With a toolbar host the toolbar is drawn there, outside the scrolling text, so it always spans the full width */
  const inBar = (node: ReactNode) => (toolbarHost ? createPortal(node, toolbarHost) : node)

  if (!editor) return null
  if (markdown && !compact) {
    return (
      <div className="rich-editor">
        <MarkdownBox value={value} onChange={onChange} />
        {inBar(
          <div className="rich-toolbar" role="toolbar" aria-label="Markdown view">
            <span className="text-3">Editing as Markdown</span>
            <span className="spacer" />
            <button type="button" className="btn btn--sm btn--secondary" onClick={() => setMarkdown(false)}>Back to formatted text</button>
          </div>
        )}
      </div>
    )
  }
  return (
    <VariableHost.Provider value={variables ?? null}>
    <div className={`rich-editor${compact ? " rich-editor--compact" : ""}`}>
      <EditorContent editor={editor} />
      {addingVariable && variables && (
        <VariableDialog editor={editor} host={variables} onClose={() => { setAddingVariable(false); setTimeout(() => editor.commands.focus(), 0) }}
          onInsert={(v) => { editor.chain().focus().insertContent([{ type: "variable", attrs: { ...v } }, { type: "text", text: " " }]).run() }} />
      )}
      {!compact && !hideToolbar && inBar(<Toolbar noTasks={noTasks} editor={editor} onVariable={variables ? () => setAddingVariable(true) : undefined} promptForLink={promptForLink} onMarkdown={() => setMarkdown(true)} onPicture={onImages ? (files) => void place(files) : undefined} onInclude={onIncludeNotes ? () => void include() : undefined} />)}
    </div>
    </VariableHost.Provider>
  )
}

/** The note's text as Markdown. Typing updates the note straight away; the box keeps its own text so the caret never jumps */
function MarkdownBox({ value, onChange }: { value: RichNode | null, onChange: (doc: RichNode) => void }) {
  const [text, setText] = useState(() => richToMarkdown(value))
  return (
    <textarea className="rich-editor__md" value={text} spellCheck={false} autoFocus placeholder="Write Markdown…" aria-label="Markdown"
      onChange={(e) => { setText(e.target.value); onChange(markdownToRich(e.target.value)) }} />
  )
}

function Toolbar({ editor, promptForLink, onMarkdown, onPicture, onInclude, onVariable, noTasks }: { noTasks?: boolean, onVariable?: () => void, editor: Editor, promptForLink: Props["promptForLink"], onMarkdown: () => void, onPicture?: (files: File[]) => void, onInclude?: () => void }) {
  const pick = useRef<HTMLInputElement>(null)
  const sizePop = usePopover()
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"), italic: e.isActive("italic"), underline: e.isActive("underline"), strike: e.isActive("strike"),
      h1: e.isActive("heading", { level: 1 }), h2: e.isActive("heading", { level: 2 }), h3: e.isActive("heading", { level: 3 }),
      bullet: e.isActive("bulletList"), ordered: e.isActive("orderedList"), task: e.isActive("taskList"), quote: e.isActive("blockquote"), box: e.isActive("box"), code: e.isActive("codeBlock"),
      link: e.isActive("link"), size: (e.getAttributes("textSize").size as string | undefined) ?? "normal", canUndo: e.can().undo(), canRedo: e.can().redo()
    })
  })
  const chain = () => editor.chain().focus()
  const link = async () => {
    const current = (editor.getAttributes("link").href as string | undefined) ?? ""
    const url = await promptForLink(current)
    if (url === null) return
    if (!url) { chain().extendMarkRange("link").unsetLink().run(); return }
    const href = /^[a-z]+:/i.test(url) ? url : `https://${url}`
    if (editor.state.selection.empty && !current) chain().insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href } }] }).run()
    else chain().extendMarkRange("link").setLink({ href }).run()
  }
  return (
    <div className="rich-toolbar" role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
      <T on={s.h1} label="Heading" onClick={() => chain().toggleHeading({ level: 1 }).run()}><IconH1 /></T>
      <T on={s.h2} label="Subheading" onClick={() => chain().toggleHeading({ level: 2 }).run()}><IconH2 /></T>
      <T on={s.h3} label="Small heading" onClick={() => chain().toggleHeading({ level: 3 }).run()}><IconH3 /></T>
      <span className="rich-toolbar__sep" />
      <Tooltip label="Text size"><button type="button" className={`btn btn--icon btn--sm${s.size !== "normal" ? " is-active" : ""}`} aria-label="Text size" onClick={(e) => sizePop.open(e.currentTarget)}><span className="rich-toolbar__aa">Aa</span></button></Tooltip>
      {sizePop.anchor && (
        <Popover anchor={sizePop.anchor} onClose={sizePop.close}>
          {TEXT_SIZES.map((t) => (
            <button key={t.id} type="button" className={`menu__item ts-menu ts-menu--${t.id}${s.size === t.id ? " is-active" : ""}`} onMouseDown={(e) => e.preventDefault()}
              onClick={() => { sizePop.close(); if (t.id === "normal") chain().unsetMark("textSize").run(); else chain().setMark("textSize", { size: t.id }).run() }}>{t.label}</button>
          ))}
        </Popover>
      )}
      <T on={s.bold} label="Bold (⌘B)" onClick={() => chain().toggleBold().run()}><IconBold /></T>
      <T on={s.italic} label="Italic (⌘I)" onClick={() => chain().toggleItalic().run()}><IconItalic /></T>
      <T on={s.underline} label="Underline (⌘U)" onClick={() => chain().toggleUnderline().run()}><IconUnderline /></T>
      <T on={s.strike} label="Strikethrough" onClick={() => chain().toggleStrike().run()}><IconStrike /></T>
      <T on={s.link} label="Link (⌘K)" onClick={() => void link()}><IconLink /></T>
      <span className="rich-toolbar__sep" />
      <T on={s.bullet} label="Bulleted list" onClick={() => chain().toggleBulletList().run()}><IconBullets /></T>
      <T on={s.ordered} label="Numbered list" onClick={() => chain().toggleOrderedList().run()}><IconNumbers /></T>
      {!noTasks && <T on={s.task} label="Checklist" onClick={() => chain().toggleTaskList().run()}><IconCheckbox /></T>}
      <T on={s.quote} label="Quote" onClick={() => chain().toggleBlockquote().run()}><IconQuote /></T>
      <T on={s.box} label="Card (a rounded box for the text)" onClick={() => chain().toggleBox().run()}><IconBox /></T>
      <T on={s.code} label="Code" onClick={() => chain().toggleCodeBlock().run()}><IconCode /></T>
      <T label="Divider" onClick={() => chain().setHorizontalRule().run()}><IconDivider /></T>
      {onPicture && <T label="Picture in the text" onClick={() => pick.current?.click()}><IconImage /></T>}
      {onInclude && <T label="Include another note" onClick={onInclude}><IconInclude /></T>}
      {onVariable && <T label="Variable" onClick={onVariable}><IconVariable /></T>}
      <input ref={pick} type="file" accept="image/*" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) onPicture?.(f) }} />
      <span className="spacer" />
      <Tooltip label="Edit as Markdown"><button type="button" className="btn btn--sm btn--ghost rich-toolbar__md" aria-label="Edit as Markdown" onClick={onMarkdown}>Markdown</button></Tooltip>
      <T label="Undo" disabled={!s.canUndo} onClick={() => chain().undo().run()}><IconUndo /></T>
      <T label="Redo" disabled={!s.canRedo} onClick={() => chain().redo().run()}><IconRedo /></T>
    </div>
  )
}

function T({ on, label, onClick, disabled, children }: { on?: boolean, label: string, onClick: () => void, disabled?: boolean, children: ReactNode }) {
  return <Tooltip label={label}><button type="button" className={`btn btn--icon btn--sm${on ? " is-active" : ""}`} aria-pressed={on} aria-label={label} disabled={disabled} onClick={onClick}>{children}</button></Tooltip>
}
