import { onDocumentWritten } from "firebase-functions/v2/firestore"
import { refreshReaders, sameSet } from "./readers"
import { dispatchWebhooks } from "./webhooks"

// ── A note was written ────────────────────────────────────────────────────────
// Keeps readers current when sharing changes, and tells webhooks about edits.

export const onNoteWritten = onDocumentWritten({ document: "notes/{noteId}", maxInstances: 3 }, async (event) => {
  const before = event.data?.before.data()
  const after = event.data?.after.data()
  if (!after) return
  const sharingChanged = !before || before.ownerUid !== after.ownerUid || !sameSet(before.groupIds, after.groupIds) || !sameSet(before.sharedWith, after.sharedWith)
  if (sharingChanged) await refreshReaders(event.params.noteId)
  // Readers-only updates (ours) aren't edits
  if (before && before.rev === after.rev) return
  await dispatchWebhooks(event.params.noteId, before ?? null, after)
})
