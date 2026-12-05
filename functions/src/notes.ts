import { onDocumentWritten } from "firebase-functions/v2/firestore"
import { refreshReaders, sameSet } from "./readers"
import { dispatchWebhooks } from "./webhooks"
import { bucket } from "./admin"

/** Storage paths of pictures that were on the note before and aren't now */
export function removedFiles(before: FirebaseFirestore.DocumentData | undefined, after: FirebaseFirestore.DocumentData | undefined): string[] {
  const paths = (d?: FirebaseFirestore.DocumentData) => new Set<string>(((d?.attachments ?? []) as { path?: string | null }[]).map((a) => a.path ?? "").filter(Boolean))
  const now = paths(after)
  return [...paths(before)].filter((p) => !now.has(p))
}

// ── A note was written ────────────────────────────────────────────────────────
// Keeps readers current when sharing changes, and tells webhooks about edits.

export const onNoteWritten = onDocumentWritten({ document: "notes/{noteId}", maxInstances: 3 }, async (event) => {
  const before = event.data?.before.data()
  const after = event.data?.after.data()
  if (!after) return
  // Pictures taken off the note: delete their files (saved edits only, so nothing still needs them)
  for (const p of removedFiles(before, after)) {
    if (p.startsWith(`notes/${event.params.noteId}/`)) await bucket().file(p).delete({ ignoreNotFound: true }).catch(() => {})
  }
  const sharingChanged = !before || before.ownerUid !== after.ownerUid || !sameSet(before.groupIds, after.groupIds) || !sameSet(before.sharedWith, after.sharedWith)
  if (sharingChanged) await refreshReaders(event.params.noteId)
  // Readers-only updates (ours) aren't edits
  if (before && before.rev === after.rev) return
  await dispatchWebhooks(event.params.noteId, before ?? null, after)
})
