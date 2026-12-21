import { createHmac } from "node:crypto"
import { includedIds } from "../../shared/embeds"
import type { RichNode } from "../../shared/model"
import { db, FieldValue } from "./admin"
import { includable, mastersOf, shownContentChanged } from "./includes"

// ── Outgoing webhooks ─────────────────────────────────────────────────────────
// users/{uid}/webhooks/{id}: { url, secret, events, active }. When a note
// changes, every reader with an active webhook gets a POST with a short
// summary (never the content of encrypted or locked notes). A note that includes
// another also gets an update when the included note changes (reason
// "included_note_changed"), so what is shown inside it is never stale. The body is
// signed: X-Notes-Signature: sha256=<hex HMAC of the raw body with the secret>.

export type WebhookEvent = "note.created" | "note.updated" | "note.deleted"

type Data = FirebaseFirestore.DocumentData

export function eventFor(before: Data | null, after: Data): WebhookEvent {
  if (!before || !before.rev) return "note.created"
  if (after.deletedAt && !before.deletedAt) return "note.deleted"
  return "note.updated"
}

export function summary(id: string, n: Data) {
  const hidden = n.sensitivity && n.sensitivity !== "none"
  return {
    id,
    type: n.type,
    title: hidden ? null : n.title ?? "",
    text: hidden ? null : String(n.bodyText ?? "").slice(0, 500),
    items: hidden ? null : ((n.items ?? []) as Data[]).filter((i) => !i.deleted).map((i) => ({ id: i.id, text: i.text, done: i.done })),
    includes: hidden ? null : includedIds((n.body ?? null) as RichNode | null),
    labels: n.labels ?? [],
    groupIds: n.groupIds ?? [],
    pinned: !!n.pinned,
    archived: !!n.archived,
    trashed: !!n.trashedAt,
    sensitive: !!hidden,
    updatedBy: n.updatedBy ?? null,
    rev: n.rev ?? 0
  }
}

export const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`

/** Only public https hosts: no IP literals or local names, so webhooks can't probe internal services */
export function safeWebhookUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    if (u.protocol !== "https:" || u.username || u.password) return false
    const host = u.hostname.toLowerCase()
    if (/^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost") || !host.includes(".")) return false
    return true
  } catch { return false }
}

export async function deliver(url: string, secret: string, payload: unknown): Promise<number> {
  if (!safeWebhookUrl(url)) throw new Error("Webhook URLs must be public https addresses")
  const body = JSON.stringify(payload)
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Notes-Webhooks/1", "x-notes-signature": sign(secret, body) },
    body,
    signal: AbortSignal.timeout(8000),
    redirect: "error"
  })
  return res.status
}

/** Sends a payload to every active webhook of these people that wants this event */
async function post(uids: string[], event: WebhookEvent, payload: unknown) {
  await Promise.all(uids.map(async (uid) => {
    const hooks = await db.collection(`users/${uid}/webhooks`).where("active", "==", true).get()
    await Promise.all(hooks.docs.map(async (h) => {
      const w = h.data()
      if (Array.isArray(w.events) && w.events.length && !w.events.includes(event)) return
      let status = 0
      try { status = await deliver(w.url, w.secret, payload) } catch { status = 0 }
      // Ten failures in a row turns a webhook off, so a dead URL doesn't cost forever
      const failed = status < 200 || status >= 300
      await h.ref.update({
        lastStatus: status, lastAt: FieldValue.serverTimestamp(),
        failures: failed ? FieldValue.increment(1) : 0,
        ...(failed && (w.failures ?? 0) >= 9 ? { active: false } : {})
      })
    }))
  }))
}

export type WebhookReason = "note_changed" | "included_note_changed"

export async function dispatchWebhooks(noteId: string, before: Data | null, after: Data) {
  const event = eventFor(before, after)
  const payload = { event, reason: "note_changed" satisfies WebhookReason, at: new Date().toISOString(), note: summary(noteId, after) }
  await post(after.readers ?? [], event, payload)
}

/** Notes that include a note that just changed are told, too: from their side, they changed */
export function includedChangePayload(changedId: string, changedEvent: WebhookEvent, path: string[], master: Data, at = new Date().toISOString()) {
  return { event: "note.updated" as const, reason: "included_note_changed" satisfies WebhookReason, at, changedNoteId: changedId, changedEvent, path, depth: path.length - 1, note: summary(path[path.length - 1], master) }
}

/** Who should hear about it: people who can read the master and the changed note */
export const includedAudience = (masterReaders: string[] = [], changedReaders: string[] = []) => masterReaders.filter((u) => changedReaders.includes(u))

export async function dispatchIncludedChange(noteId: string, before: Data | null, after: Data) {
  // Notes that can't be shown inside others (locked, encrypted, cards) matter only while they were, or just became, includable
  if (!includable(after) && !includable(before)) return
  if (!shownContentChanged(before, after)) return
  const hits = await mastersOf(noteId)
  if (!hits.length) return
  const snaps = await db.getAll(...hits.map((h) => db.doc(`notes/${h.noteId}`)))
  const event = eventFor(before, after)
  const changedReaders: string[] = after.readers ?? before?.readers ?? []
  const at = new Date().toISOString()
  await Promise.all(snaps.map(async (s, i) => {
    const m = s.data()
    if (!m || m.deletedAt || m.trashedAt) return
    const audience = includedAudience(m.readers, changedReaders)
    if (audience.length) await post(audience, "note.updated", includedChangePayload(noteId, event, hits[i].path, m, at))
  }))
}
