import { Mark, mergeAttributes } from "@tiptap/core"

// ── Text size ─────────────────────────────────────────────────────────────────
// A size for some words, without making them a heading (so they don't show up
// in the outline). Stored as a "textSize" mark on the text.

export const TEXT_SIZES = [
  { id: "small", label: "Small" },
  { id: "normal", label: "Normal" },
  { id: "large", label: "Large" },
  { id: "huge", label: "Huge" }
] as const

export const TextSize = Mark.create({
  name: "textSize",
  addAttributes() { return { size: { default: "large" } } },
  parseHTML() { return [{ tag: "span[data-size]", getAttrs: (el) => ({ size: (el as HTMLElement).dataset.size }) }] },
  renderHTML({ mark, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-size": mark.attrs.size, class: `ts ts--${mark.attrs.size}` }), 0]
  }
})
