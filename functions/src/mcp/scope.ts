import type { Note } from "../../../shared/model"
import { McpError } from "./errors"

// ── What an agent token may see and change ────────────────────────────────────
// One rule decides visibility, and every read and write goes through it.
//   - Encrypted notes and cards are never visible (they behave as not found).
//   - Locked notes only if the token allows them.
//   - Shared notes (someone else's, or shared with people or groups) only if allowed.
//   - With a label restriction, the note must carry at least one allowed label.
// Writes are checked against the note before AND after the change.

/** What a token's `mcp` field holds (set when the token is created, never changed) */
export interface McpGrant {
  enabled: true
  /** Only notes with at least one of these labels. null means no label restriction */
  labels: string[] | null
  allowLocked: boolean
  allowShared: boolean
}

const lower = (s: string) => s.toLowerCase()

export class AgentScope {
  private allowed: Set<string> | null
  constructor(readonly uid: string, readonly grant: McpGrant) {
    this.allowed = grant.labels ? new Set(grant.labels.map(lower)) : null
  }

  get restricted() { return this.allowed !== null }

  /** The labels this token is limited to, as set on the token (null when unrestricted) */
  get allowedLabels() { return this.grant.labels }

  isShared(n: Note) {
    return n.ownerUid !== this.uid || n.groupIds.length > 0 || n.sharedWith.length > 0
  }

  hasAllowedLabel(n: Note) {
    return !this.allowed || n.labels.some((l) => this.allowed!.has(lower(l)))
  }

  canSee(n: Note): boolean {
    if (n.deletedAt) return false
    if (n.sensitivity === "encrypted" || n.isCard || n.card) return false
    if (n.sensitivity === "locked" && !this.grant.allowLocked) return false
    if (this.isShared(n) && !this.grant.allowShared) return false
    return this.hasAllowedLabel(n)
  }

  /** Throws unless the change from `before` to `after` stays inside the token's reach */
  assertWritable(before: Note, after: Note) {
    if (!this.canSee(before)) throw new McpError("not_found", "That note doesn't exist, or this token can't see it")
    if (!this.canSee(after)) throw new McpError("label_scope", "That change would take the note out of the labels this token may use. Keep at least one allowed label on it")
    if (this.allowed) {
      const had = new Set(before.labels.map(lower))
      const bad = after.labels.filter((l) => !had.has(lower(l)) && !this.allowed!.has(lower(l)))
      if (bad.length) throw new McpError("label_scope", `This token can only add these labels: ${this.grant.labels!.join(", ")}`)
    }
  }

  /** The labels a new note gets. A restricted token always ends up with an allowed label */
  labelsForCreate(requested?: string[]): string[] {
    const want = [...new Set((requested ?? []).map((l) => l.trim()).filter(Boolean))]
    if (!this.allowed) return want
    const allowed = this.grant.labels!
    if (!want.length) {
      if (allowed.length === 1) return [allowed[0]]
      throw new McpError("label_required", `Give the new note one of these labels: ${allowed.join(", ")}`)
    }
    if (want.some((l) => !this.allowed!.has(lower(l)))) throw new McpError("label_scope", `This token can only use these labels: ${allowed.join(", ")}`)
    return want
  }
}

/** Reads and checks the `mcp` field of a token document. null when MCP isn't enabled for it */
export function grantFrom(raw: unknown): McpGrant | null {
  const m = raw as Partial<McpGrant> | null | undefined
  if (!m || m.enabled !== true) return null
  const labels = Array.isArray(m.labels) ? m.labels.filter((l): l is string => typeof l === "string" && !!l.trim()) : null
  return { enabled: true, labels: labels && labels.length ? labels : null, allowLocked: m.allowLocked === true, allowShared: m.allowShared === true }
}
