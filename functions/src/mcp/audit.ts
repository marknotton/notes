import { createHash, randomUUID } from "node:crypto"
import { Timestamp, type Firestore } from "firebase-admin/firestore"
import type { Note } from "../../../shared/model"
import type { WriteHooks } from "../api/writes"

// ── The agent log ─────────────────────────────────────────────────────────────
// Every change an agent makes writes an entry to users/{uid}/agentLog/{id} in
// the same transaction as the change, so a change can't happen without its
// entry. Entries hold names and numbers only: never note content, titles,
// tokens or secrets. Nothing in the app can read or write this folder yet
// (no security rule matches it), so only the functions touch it.

const DAYS = 30

/** Who is calling. The token name is authoritative; the client details are what the client says about itself */
export interface AuditCtx {
  tokenId: string
  tokenName: string
  client: { name: string | null, version: string | null, protocolVersion: string | null } | null
  userAgent: string | null
  tool: string
}

/** Cleans a string the client sent us, because anyone can claim to be anything */
export const clean = (v: unknown, max = 80): string | null => {
  if (typeof v !== "string") return null
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max)
  return s || null
}

/** The same id for the same client request id, so a retry finds the original entry */
export const auditIdFor = (key: string | undefined) => (key ? `a${createHash("sha256").update(`audit:${key}`).digest("hex").slice(0, 31)}` : randomUUID())

const WATCHED: (keyof Note)[] = ["title", "body", "items", "labels", "colour", "pinned", "archived", "trashedAt", "reminderAt", "type"]

/** Names of the fields that differ (never their values) */
export function changedFields(before: Note | null, after: Note): string[] {
  if (!before) return WATCHED.filter((k) => JSON.stringify(after[k]) !== JSON.stringify(emptyFor(k)))
  return WATCHED.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
}
const emptyFor = (k: keyof Note) => (k === "labels" || k === "items" ? [] : k === "colour" ? "default" : k === "type" ? "text" : k === "pinned" || k === "archived" ? false : k === "title" ? "" : null)

const base = (c: AuditCtx) => ({
  at: Timestamp.now(),
  expireAt: Timestamp.fromMillis(Date.now() + DAYS * 86_400_000),
  tokenId: c.tokenId,
  tokenName: clean(c.tokenName, 60),
  client: c.client ? { name: clean(c.client.name), version: clean(c.client.version, 40), protocolVersion: clean(c.client.protocolVersion, 20) } : null,
  userAgent: clean(c.userAgent, 120),
  tool: c.tool
})

/** Hooks for changeNote/createNote that write the entry inside the transaction */
export function auditHooks(db: Firestore, uid: string, auditId: string, c: AuditCtx): WriteHooks {
  return {
    actor: { via: "mcp", name: clean(c.tokenName, 60) ?? "AI agent", client: c.client?.name ?? null },
    beforeWrite: (tx, before, after) => {
      tx.set(db.doc(`users/${uid}/agentLog/${auditId}`), {
        ...base(c), noteId: after.id, op: c.tool, fields: changedFields(before, after),
        revBefore: before ? before.rev : null, revAfter: after.rev, outcome: "ok"
      })
    }
  }
}

/** Notes a refused attempt. Best effort: a failure here must never hide the refusal */
export async function logDenied(db: Firestore, uid: string, c: AuditCtx, code: string, noteId: string | null) {
  try {
    await db.doc(`users/${uid}/agentLog/${randomUUID()}`).set({
      ...base(c), noteId: clean(noteId, 64), op: c.tool, fields: [], revBefore: null, revAfter: null, outcome: `denied:${code}`
    })
  } catch (e) { console.error("agentLog denial not saved", (e as Error).message) }
}
