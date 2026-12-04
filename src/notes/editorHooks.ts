import type { Editor } from "@tiptap/react"
import type { Note } from "../../shared/model"
import type { useDialogs } from "../components/Dialogs"

// ── Optional editor features ──────────────────────────────────────────────────
// Attachments, link previews and image backgrounds need Firebase; they plug in
// here when available, so the editor works the same with or without them.

type Set = (p: Partial<Note>) => void

export const editorHooks: {
  editor: Editor | null
  setEditor: (e: Editor | null) => void
  attach?: (draft: Note, set: Set) => void
  addLink?: (draft: Note, set: Set, dialogs: ReturnType<typeof useDialogs>) => void
  pickBackground?: (draft: Note, set: Set) => void
} = {
  editor: null,
  setEditor: (e) => { editorHooks.editor = e }
}
