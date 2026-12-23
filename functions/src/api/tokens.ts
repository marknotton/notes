import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

// ── API tokens ────────────────────────────────────────────────────────────────
// Format: nts_<tokenId>_<secret>. The id finds apiTokens/{id}; only a
// SHA-256 hash of the secret is stored (the secret is 32 random bytes, so a
// fast hash is enough). The full token is shown once, when it's created.

export const SCOPES = ["notes:read", "notes:write", "groups:read"] as const
export type Scope = typeof SCOPES[number]

export interface TokenDoc {
  uid: string
  name: string
  scopes: Scope[]
  hash: string
  prefix: string
  createdAt: FirebaseFirestore.Timestamp
  lastUsedAt: FirebaseFirestore.Timestamp | null
  revokedAt: FirebaseFirestore.Timestamp | null
  /** Set only when the token was made with "Allow AI agents". Without it the token never works with the MCP server */
  /** Set on the short-lived access tokens made when an app is connected with OAuth. They only work with the MCP server */
  oauthGrantId?: string
  expiresAt?: FirebaseFirestore.Timestamp
  mcp?: { enabled: true, labels: string[] | null, allowLocked: boolean, allowShared: boolean }
}

const b64url = (b: Buffer) => b.toString("base64url")
export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex")

export function newToken(): { id: string, secret: string, token: string } {
  const id = b64url(randomBytes(9)).replace(/[-_]/g, "x")
  const secret = b64url(randomBytes(32))
  return { id, secret, token: `nts_${id}_${secret}` }
}

export function parseToken(raw: string | undefined): { id: string, secret: string } | null {
  const m = /^nts_([A-Za-z0-9]{8,32})_([A-Za-z0-9_-]{40,60})$/.exec(raw?.trim() ?? "")
  return m ? { id: m[1], secret: m[2] } : null
}

export function secretMatches(secret: string, hash: string): boolean {
  const a = Buffer.from(hashSecret(secret), "hex")
  const b = Buffer.from(hash, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}

/** The Bearer token from an Authorization header */
export function bearer(header: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "")
  return m?.[1]
}
