import { Node } from "@tiptap/core"
import { TextSelection } from "@tiptap/pm/state"

// ── A box around some content ─────────────────────────────────────────────────
// A rounded box with a see-through white background, so it picks up the note's
// colour a little. It holds any blocks (text, lists, headings, pictures). Just
// another way to set content apart. Shown to people as a "card". Written in Markdown as ":::box" … ":::".

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    box: { toggleBox: () => ReturnType }
  }
}

export const Box = Node.create({
  name: "box",
  group: "block",
  content: "block+",
  defining: true,
  parseHTML() { return [{ tag: "div[data-box]" }] },
  renderHTML() { return ["div", { "data-box": "", class: "rich-box" }, 0] },
  addCommands() {
    return {
      toggleBox: () => ({ commands, state, dispatch }) => {
        const { selection } = state
        const { $from } = selection
        // Nothing selected, on a line with text and not in a card: add a fresh empty card below instead of boxing the whole line
        if (selection.empty && $from.parent.isTextblock && $from.parent.content.size > 0 && !$from.parent.type.spec.code) {
          let inBox = false
          for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === this.name) inBox = true
          if (!inBox) {
            const at = $from.after(1)
            if (dispatch) {
              const node = this.type.create(null, state.schema.nodes.paragraph.create())
              const tr = state.tr.insert(at, node)
              tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2)))
              dispatch(tr.scrollIntoView())
            }
            return true
          }
        }
        return commands.toggleWrap(this.name)
      }
    }
  }
})
