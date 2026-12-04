import { useEffect, useRef, type ReactNode } from "react"
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { Placeholder } from "@tiptap/extensions"
import type { RichNode } from "../../shared/model"
import { IconBold, IconBullets, IconCode, IconDivider, IconH1, IconH2, IconItalic, IconLink, IconNumbers, IconQuote, IconStrike, IconUnderline, IconRedo, IconUndo } from "../icons"
import { openExternal } from "../lib/platform"
import { extraExtensions } from "./editorExtensions"

// ── Rich text editor ──────────────────────────────────────────────────────────
// Tiptap (ProseMirror) for editing, with our own toolbar. The same editor runs
// on desktop, Android and the web. Content is stored as Tiptap JSON.

interface Props {
  value: RichNode | null
  onChange: (doc: RichNode) => void
  placeholder?: string
  autoFocus?: boolean
  /** Asks for a URL (window.prompt doesn't work in Tauri) */
  promptForLink: (current: string) => Promise<string | null>
  editorRef?: (e: Editor | null) => void
}

export function RichEditor({ value, onChange, placeholder = "Write something…", autoFocus, promptForLink, editorRef }: Props) {
  const changing = useRef(false)
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, linkOnPaste: true, HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" } }
      }),
      Placeholder.configure({ placeholder }),
      ...extraExtensions()
    ],
    content: (value as object | null) ?? "",
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: { class: "rich", spellcheck: "true" },
      handleClick: (_view, _pos, event) => {
        // ⌘/Ctrl-click opens links in the system browser
        const a = (event.target as HTMLElement).closest("a")
        if (a && (event.metaKey || event.ctrlKey)) { void openExternal(a.href); return true }
        return false
      }
    },
    onUpdate: ({ editor }) => {
      changing.current = true
      onChange(editor.getJSON() as RichNode)
      changing.current = false
    }
  })

  useEffect(() => { editorRef?.(editor) }, [editor, editorRef])

  // Outside changes (a sync arriving while the note is open, not dirty)
  useEffect(() => {
    if (!editor || changing.current) return
    const cur = JSON.stringify(editor.getJSON())
    if (cur !== JSON.stringify(value ?? { type: "doc", content: [{ type: "paragraph" }] })) {
      editor.commands.setContent((value as object | null) ?? "", { emitUpdate: false })
    }
  }, [editor, value])

  if (!editor) return null
  return (
    <div className="rich-editor">
      <EditorContent editor={editor} />
      <Toolbar editor={editor} promptForLink={promptForLink} />
    </div>
  )
}

function Toolbar({ editor, promptForLink }: { editor: Editor, promptForLink: Props["promptForLink"] }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"), italic: e.isActive("italic"), underline: e.isActive("underline"), strike: e.isActive("strike"),
      h1: e.isActive("heading", { level: 1 }), h2: e.isActive("heading", { level: 2 }),
      bullet: e.isActive("bulletList"), ordered: e.isActive("orderedList"), quote: e.isActive("blockquote"), code: e.isActive("codeBlock"),
      link: e.isActive("link"), canUndo: e.can().undo(), canRedo: e.can().redo()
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
      <span className="rich-toolbar__sep" />
      <T on={s.bold} label="Bold (⌘B)" onClick={() => chain().toggleBold().run()}><IconBold /></T>
      <T on={s.italic} label="Italic (⌘I)" onClick={() => chain().toggleItalic().run()}><IconItalic /></T>
      <T on={s.underline} label="Underline (⌘U)" onClick={() => chain().toggleUnderline().run()}><IconUnderline /></T>
      <T on={s.strike} label="Strikethrough" onClick={() => chain().toggleStrike().run()}><IconStrike /></T>
      <T on={s.link} label="Link (⌘K)" onClick={() => void link()}><IconLink /></T>
      <span className="rich-toolbar__sep" />
      <T on={s.bullet} label="Bulleted list" onClick={() => chain().toggleBulletList().run()}><IconBullets /></T>
      <T on={s.ordered} label="Numbered list" onClick={() => chain().toggleOrderedList().run()}><IconNumbers /></T>
      <T on={s.quote} label="Quote" onClick={() => chain().toggleBlockquote().run()}><IconQuote /></T>
      <T on={s.code} label="Code" onClick={() => chain().toggleCodeBlock().run()}><IconCode /></T>
      <T label="Divider" onClick={() => chain().setHorizontalRule().run()}><IconDivider /></T>
      <span className="spacer" />
      <T label="Undo" disabled={!s.canUndo} onClick={() => chain().undo().run()}><IconUndo /></T>
      <T label="Redo" disabled={!s.canRedo} onClick={() => chain().redo().run()}><IconRedo /></T>
    </div>
  )
}

function T({ on, label, onClick, disabled, children }: { on?: boolean, label: string, onClick: () => void, disabled?: boolean, children: ReactNode }) {
  return <button type="button" className={`btn btn--icon btn--sm${on ? " is-active" : ""}`} aria-pressed={on} aria-label={label} title={label} disabled={disabled} onClick={onClick}>{children}</button>
}
