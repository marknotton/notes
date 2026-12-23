// ── OAuth settings ────────────────────────────────────────────────────────────
// Notes is its own OAuth server, so agents like Claude can be connected by
// signing in, instead of pasting a token. See docs/MCP.md.

const REGION = "europe-west2"
const project = () => process.env.GCLOUD_PROJECT || "notes-16f97"
const fnBase = (name: string) => `https://${REGION}-${project()}.cloudfunctions.net/${name}`

export const MCP_URL = () => fnBase("mcp")
export const OAUTH_ISSUER = () => fnBase("oauth")
/** Where the person signs in and approves. The app picks up /?connect=<id> */
export const WEB_URL = "https://notes.marknotton.uk"

export const ACCESS_TTL_MS = 60 * 60_000
export const CODE_TTL_MS = 5 * 60_000
export const REQUEST_TTL_MS = 10 * 60_000
/** A connected app that hasn't refreshed for this long is signed out */
export const REFRESH_IDLE_MS = 90 * 86_400_000
export const MAX_CLIENTS = 500
export const MAX_GRANTS_PER_USER = 20

export const OAUTH_SCOPES = ["notes:read", "notes:write"] as const
export type OAuthScope = typeof OAUTH_SCOPES[number]
