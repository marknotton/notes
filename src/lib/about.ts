// ── About: version history and credits ──────────────────────────────────────
// The release workflow prepends an entry here when it bumps the version, from
// the notes typed into the workflow form. Hand edits are fine too.

export const APP_VERSION = __APP_VERSION__

export interface Release {
  version: string
  date: string
  notes: string[]
}

export const HISTORY: Release[] = [
  {
    version: "0.1.0",
    date: "4 December 2026",
    notes: [
      "First version: notes and checklists that live on your device and sync when you're online"
    ]
  }
]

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
