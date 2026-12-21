import { Node } from "@tiptap/core"

// ── A box around some content ─────────────────────────────────────────────────
// A rounded box with a see-through white background, so it picks up the note's
// colour a little. It holds any blocks (text, lists, headings, pictures). Just
// another way to set content apart. Written in Markdown as ":::box" … ":::".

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
    return { toggleBox: () => ({ commands }) => commands.toggleWrap(this.name) }
  }
})
