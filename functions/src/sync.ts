import { HttpsError, onCall } from "firebase-functions/v2/https"
import { onSchedule } from "firebase-functions/v2/scheduler"
import { bucket, db, Timestamp } from "./admin"
import { rebuildIncludeIndex } from "./includes"

// ── Sync helpers ──────────────────────────────────────────────────────────────

/** Every note the caller can read, as id + rev, for the client's daily catch-up */
export const syncManifest = onCall({ memory: "256MiB" }, async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")
  const snap = await db.collection("notes").where("readers", "array-contains", uid).select("rev").get()
  return { notes: snap.docs.map((d) => ({ id: d.id, rev: (d.get("rev") as number) ?? 0 })) }
})

const DAY = 86_400_000

/**
 * Daily clean-up: deletes note tombstones older than 30 days (every device
 * has had a month to see them) with their files, and expired invitations.
 */
export const dailyCleanup = onSchedule({ schedule: "every day 03:15", timeZone: "Europe/London", maxInstances: 1 }, async () => {
  const cutoff = Date.now() - 30 * DAY
  const dead = await db.collection("notes").where("deletedAt", "<", cutoff).limit(500).get()
  for (const d of dead.docs) {
    await deleteNoteFiles(d.id)
    await d.ref.delete()
  }
  const expired = await db.collection("invites").where("expiresAt", "<", Timestamp.fromMillis(Date.now() - 7 * DAY)).limit(500).get()
  const batch = db.batch()
  expired.docs.forEach((d) => batch.delete(d.ref))
  await batch.commit()
  // Who includes whom: repairs the index, and fills it for notes written before it existed
  await rebuildIncludeIndex().catch((e) => console.error("include index", e))
  // Finished OAuth sign-ins, and the short-lived tokens connected apps made
  for (const col of ["oauthRequests", "oauthCodes"]) {
    const old = await db.collection(col).where("expireAt", "<", Timestamp.fromMillis(Date.now() - DAY)).limit(500).get()
    const b = db.batch()
    old.docs.forEach((d) => b.delete(d.ref))
    await b.commit()
  }
  const oldTokens = await db.collection("apiTokens").where("expiresAt", "<", Timestamp.fromMillis(Date.now() - DAY)).limit(500).get()
  const b3 = db.batch()
  oldTokens.docs.forEach((d) => b3.delete(d.ref))
  await b3.commit()
  // Old link previews
  const stale = await db.collection("unfurlCache").where("fetchedAt", "<", Date.now() - 7 * DAY).limit(500).get()
  const b2 = db.batch()
  stale.docs.forEach((d) => b2.delete(d.ref))
  await b2.commit()
})

export async function deleteNoteFiles(noteId: string) {
  try { await bucket().deleteFiles({ prefix: `notes/${noteId}/` }) } catch { /* no files */ }
}
