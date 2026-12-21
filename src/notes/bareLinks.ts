import { Extension } from "@tiptap/core"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { findLinks } from "../../shared/links"

// Web addresses and emails that were typed or pasted as plain text (so carry no
// link mark) still look and act like links. This only decorates; the note's
// content is never changed.

export const BareLinks = Extension.create({
  name: "bareLinks",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey("bareLinks"),
      props: {
        decorations(state) {
          const decos: Decoration[] = []
          state.doc.descendants((node, pos, parent) => {
            if (!node.isText || !node.text || parent?.type.name === "codeBlock") return
            if (node.marks.some((m) => m.type.name === "link" || m.type.name === "code")) return
            for (const l of findLinks(node.text)) {
              decos.push(Decoration.inline(pos + l.start, pos + l.end, { nodeName: "a", href: l.href, class: "rich__bare", rel: "noopener noreferrer nofollow", target: "_blank" }))
            }
          })
          return DecorationSet.create(state.doc, decos)
        }
      }
    })]
  }
})
