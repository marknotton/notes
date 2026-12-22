import { mergeFooter, sanitiseFooter, type FooterLayout } from "../footer"
import { footerStoreFor } from "../footerStore"
import type { NoteStore } from "../store/noteStore"
import { registerBackupExtension } from "./extensions"

// ── Footer layout in a backup ─────────────────────────────────────────────────
// Which buttons are in the note footer and in what order. A restore keeps the
// newer arrangement (this device's or the backup's), like label looks.

const META = "footerLayout"

export interface FooterBackup { version: 1, layout: FooterLayout }

export async function collectFooter(store: NoteStore): Promise<{ data: FooterBackup }> {
  return { data: { version: 1, layout: sanitiseFooter(await store.getMeta(META)) } }
}

export async function restoreFooter(store: NoteStore, raw: unknown) {
  const theirs = sanitiseFooter((raw as Partial<FooterBackup> | null)?.layout)
  if (!theirs.at) return
  // Written straight to the device database too, so it also works when the board isn't open
  await store.setMeta(META, mergeFooter(sanitiseFooter(await store.getMeta(META)), theirs))
  await footerStoreFor(store).restore(theirs)
}

registerBackupExtension({ key: "footer", collect: collectFooter, restore: restoreFooter })
