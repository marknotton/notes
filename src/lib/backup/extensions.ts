import type { NoteStore } from "../store/noteStore"

// ── Extra things a backup carries ─────────────────────────────────────────────
// Parts of the app that keep their own data (label themes and icons, say) can
// register here, and their data travels in the backup's `extensions` under their
// key. Nothing registers yet: labels are just text on notes today, which the
// notes already carry.

export interface BackupExtension {
  key: string
  /** What to write into the backup (never secrets), and anything that couldn't be read, to show the person */
  collect: (store: NoteStore) => Promise<{ data: unknown, problems?: string[] }> | { data: unknown, problems?: string[] }
  /** Takes it back. `data` is whatever `collect` wrote, possibly from an older version */
  restore: (store: NoteStore, data: unknown) => Promise<void> | void
}

const registry = new Map<string, BackupExtension>()
export const registerBackupExtension = (e: BackupExtension) => { registry.set(e.key, e) }
export const backupExtensions = () => [...registry.values()]
