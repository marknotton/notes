import { includedIds, walkMasters, type MasterHit } from "../../shared/embeds"
import type { RichNode } from "../../shared/model"
import { db, FieldValue } from "./admin"

// ── Who includes a note ───────────────────────────────────────────────────────
// A note includes another by pointing at its id inside its text. So that an edit
// to the included note can be passed on to the notes that show it, the ids are
// kept in includedBy/{includedNoteId} = { masters: [noteId, …] }. Only Cloud
// Functions read and write it (the rules deny everything else), and onNoteWritten
// keeps it in step with each note's text. dailyCleanup repairs any drift.

type Data = FirebaseFirestore.DocumentData

/** Ids a note document includes. Deleted notes include nothing; encrypted notes keep their text in the cipher, so also nothing */
export const idsIncluded = (n: Data | null | undefined): string[] => (!n || n.deletedAt ? [] : includedIds((n.body ?? null) as RichNode | null))

/** Whether an edit changed anything a note that includes it would show */
export function shownContentChanged(before: Data | null, after: Data): boolean {
  if (!before) return true
  const pick = (n: Data) => JSON.stringify([n.title, n.body ?? null, n.type === "checklist" ? (n.items ?? []).filter((i: Data) => !i.deleted) : null, n.sensitivity, !!n.trashedAt, !!n.deletedAt, !!n.isCard, (n.attachments ?? []).map((a: Data) => [a.id, a.inline, a.frameInjected, a.path]), n.pictureHiddenInjected ?? null, n.pictureShapeInjected ?? null, n.pictureFitInjected ?? null, n.outlineTitle ?? null])
  return pick(before) !== pick(after)
}

/** Whether a note's text can ever appear inside another note (so only then do its edits matter to them) */
export const includable = (n: Data | null | undefined) => !!n && n.sensitivity === "none" && !n.isCard && !n.card

/** Brings the index in line with what a note includes now. Only the added and removed ids cost a write */
export async function syncIncludeIndex(masterId: string, before: Data | null | undefined, after: Data | null | undefined): Promise<void> {
  const was = idsIncluded(before)
  const now = idsIncluded(after)
  const batch = db.batch()
  let writes = 0
  for (const id of now.filter((x) => !was.includes(x))) { batch.set(db.doc(`includedBy/${id}`), { masters: FieldValue.arrayUnion(masterId) }, { merge: true }); writes++ }
  for (const id of was.filter((x) => !now.includes(x))) { batch.set(db.doc(`includedBy/${id}`), { masters: FieldValue.arrayRemove(masterId) }, { merge: true }); writes++ }
  if (writes) await batch.commit()
}

/** The notes that include `id`, directly or through other notes, with the route from `id` to each */
export async function mastersOf(id: string): Promise<MasterHit[]> {
  return walkMasters(id, async (x) => ((await db.doc(`includedBy/${x}`).get()).get("masters") as string[] | undefined) ?? [])
}

/** Rebuilds the whole index from the notes (used by the daily clean-up, and to fill it for notes written before it existed) */
export async function rebuildIncludeIndex(): Promise<{ notes: number, targets: number }> {
  const snap = await db.collection("notes").select("body", "deletedAt").get()
  const index = new Map<string, string[]>()
  for (const d of snap.docs) for (const id of idsIncluded(d.data())) index.set(id, [...(index.get(id) ?? []), d.id])
  const existing = await db.collection("includedBy").select().get()
  const writer = db.bulkWriter()
  for (const [id, masters] of index) void writer.set(db.doc(`includedBy/${id}`), { masters })
  for (const d of existing.docs) if (!index.has(d.id)) void writer.delete(d.ref)
  await writer.close()
  return { notes: snap.size, targets: index.size }
}
