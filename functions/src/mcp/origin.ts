// ── Which websites may call the server from a browser ─────────────────────────
// The MCP spec says servers must validate the Origin header. Requests with no
// Origin (the usual case for server-to-server connectors) pass. Requests with
// an Origin that isn't listed get a 403. Matching is on the hostname only.

export const DEFAULT_ORIGIN_HOSTS = ["claude.ai", "claude.com", "chatgpt.com", "notes.marknotton.uk"]

/** MCP_ALLOWED_ORIGINS="a.com,b.com" replaces the defaults. Leave it unset to use them */
export function allowedOriginHosts(env: string | undefined = process.env.MCP_ALLOWED_ORIGINS): string[] {
  const list = (env ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
  return list.length ? list : DEFAULT_ORIGIN_HOSTS
}
