// ── About: version history and credits ──────────────────────────────────────
// The version history comes from HISTORY.md, which the release workflow writes.

import historyMd from "../../HISTORY.md?raw"
import { parseHistory, type Release } from "./history"

export const APP_VERSION = __APP_VERSION__

export type { Release } from "./history"

export const HISTORY: Release[] = parseHistory(historyMd)

export interface Credit { name: string, url: string, licence: string, what: string }

export const CREDITS: Credit[] = [
  { name: "Tauri", url: "https://tauri.app", licence: "MIT / Apache-2.0", what: "The desktop and Android shell" },
  { name: "React", url: "https://react.dev", licence: "MIT", what: "The interface" },
  { name: "Tiptap", url: "https://tiptap.dev", licence: "MIT", what: "Rich text editing, built on ProseMirror" },
  { name: "ProseMirror", url: "https://prosemirror.net", licence: "MIT", what: "The editing engine underneath Tiptap" },
  { name: "Firebase", url: "https://firebase.google.com", licence: "Apache-2.0", what: "Accounts, sync, file storage and the API" },
  { name: "dnd kit", url: "https://dndkit.com", licence: "MIT", what: "Drag and drop for cards and checklists" },
  { name: "idb", url: "https://github.com/jakearchibald/idb", licence: "ISC", what: "A friendly wrapper around IndexedDB" },
  { name: "Zod", url: "https://zod.dev", licence: "MIT", what: "Checking data at the edges" },
  { name: "Vite", url: "https://vite.dev", licence: "MIT", what: "Builds and dev server" }
]
