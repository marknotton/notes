import type { AnyExtension } from "@tiptap/core"

// ── Extra editor nodes ────────────────────────────────────────────────────────
// Link cards and embeds plug in here (see LinkCard.tsx) so RichEditor stays
// small. Returns a fresh array each time an editor is created.

const registry: (() => AnyExtension)[] = []

export function registerExtension(make: () => AnyExtension) { registry.push(make) }

export const extraExtensions = () => registry.map((make) => make())
