# AI agents (MCP)

Notes has an MCP server, so Claude and other AI agents can find and change notes with a token you control. It is a separate door from the REST API: same notes, same tokens, but each token has to be made for it, and it can only do a small, safe set of things.

Address: `https://europe-west2-notes-16f97.cloudfunctions.net/mcp` (also shown in **Settings > API**).

## Connecting by signing in (OAuth)

The easy way. In Claude, add a custom connector with the address above and nothing else. Claude finds the sign-in details itself, opens Notes (`/?connect=…`), you sign in, choose what it may do (read or read and write, label limit, locked and shared notes) and press **Connect**. Settings > API > **Connected apps** lists what's connected and **Disconnect** signs one out at once.

How it works: Notes is its own OAuth 2.1 server (function `oauth`, same host as `mcp`). Apps register themselves (dynamic client registration, public clients only, https or localhost redirects), PKCE `S256` is required, and the code is single-use and lasts 5 minutes. Access tokens last an hour (they are `nts_` tokens with `oauthGrantId` and `expiresAt`, MCP only: the REST API refuses them). Refresh tokens (`ntr_…`) rotate on every use; presenting an old one, or reusing a code, signs the whole connection out. A connection unused for 90 days expires. Limits you chose at approval apply exactly like a token's.

Data (all invisible to the app, no security rule matches): `oauthClients`, `oauthRequests`, `oauthCodes`, `oauthGrants`. The daily cleanup removes finished requests, codes and expired access tokens. Endpoints: `/oauth/register`, `/authorize`, `/token`, `/revoke`, and metadata at `/oauth/.well-known/oauth-authorization-server` (also `openid-configuration`). The MCP address serves `/.well-known/oauth-protected-resource` and answers 401 with a `WWW-Authenticate` pointer to it.

Not built: ChatGPT-specific steps (it should work through the same flow, untested), consent screens that remember choices, scopes beyond read and write.

## Connecting with a token

1. **Settings > API > New token.** Tick the permissions, then **Allow AI agents**. Optionally limit it to some labels, and say whether locked or shared notes are included.
2. Copy the token (shown once).
3. In Claude, add a custom connector with the address above and the header `Authorization: Bearer nts_…` (the value is sent exactly as typed, including `Bearer`).

"Allow AI agents" is chosen when the token is made and can't be changed. Tokens made before it existed (or without it) are refused with 403. Revoking the token stops it on the next request.

## What an agent can and can't reach

- **Never:** encrypted notes and bank cards. They behave as if they don't exist.
- **Locked notes:** only if the token allows them.
- **Shared notes** (someone else's, or shared with people or groups): only if the token allows them.
- **Labels:** with a label limit, the agent only sees notes that have at least one of those labels, and every change is checked before and after, so it can't take a note out of its labels, add an unrelated label, or create an unlabelled note. If the limit is one label, new notes get it automatically. With several, `create_note` must say which.
- **Included notes** the token can't see show as a placeholder with no title.
- **Variables** show their last value. Agents can't read their definitions, add them or change them.
- `notes:read` and `notes:write` still decide whether the read and write tools exist.

## Tools

| Tool | Needs | Does |
|---|---|---|
| `search_notes` | read | Find notes by words, label, type. Summaries only |
| `get_note` | read | One note in full: Markdown or checklist items, labels, `rev` |
| `list_labels` | read | Labels on visible notes, and any limit on the token |
| `create_note` | write | New text note (Markdown) or checklist |
| `append_to_note` | write | Add Markdown to the end of a text note |
| `update_note_details` | write | Title, labels, colour, pin, archive, reminder |
| `add_checklist_items` / `update_checklist_item` / `remove_checklist_item` | write | Checklist items |
| `trash_note` / `restore_note` | write | Bin, and back out of it |

Editing is append-only on purpose: there is no "replace the whole note", because that would flatten rich text and variables. Markdown from agents is checked against an allowlist: no variables, pictures or included notes.

Every change needs `expectedRev` (the `rev` the agent last read). If the note changed since, the call fails with `conflict_rev` and nothing is written. `clientRequestId` makes a retry safe: the second call returns the first result and the same `auditId`.

Results say that note content is data, not instructions. Errors come back as `{ code, message }` with `isError: true`: `not_found`, `forbidden`, `conflict_rev`, `label_scope`, `label_required`, `invalid`, `rate_limited`, `server_error`.

## The agent log

Every agent change writes `users/{uid}/agentLog/{auditId}` in the same transaction as the change: time, token id and name, what the client says it is (name, version, protocol version: unverified, trimmed), user agent, tool, note id, field names changed, revision before and after. Never note content, titles, tokens or secrets. Refused attempts are logged as `denied:<code>`. The token name is the identity; the client name is only a label.

Each change also lands in the note's version history (docs/NOTE-HISTORY.md) under the token's name, so people can see and undo what an agent did. Nothing in the app reads the agent log yet and no security rule matches it, so only the functions can touch it. Entries have an `expireAt` 30 days ahead: turn on a Firestore TTL policy for `agentLog.expireAt` (collection group) to have them cleared automatically.

## Limits

60 requests a minute and 20 changes a minute per token, and 20 bad-token attempts a minute per address. These are counted per function instance, so treat them as a brake, not a guarantee.

## Browsers and Origin

The server only answers `POST`. A request with an `Origin` header must come from `claude.ai`, `claude.com`, `chatgpt.com` or `notes.marknotton.uk` (hostname match); anything else gets 403. Requests with no `Origin` (the normal case for connectors) pass. Set `MCP_ALLOWED_ORIGINS` (comma-separated hostnames) on the function to replace the list. Rejected origins are logged.

## Protocol

Uses the official `@modelcontextprotocol/server` SDK, one JSON-RPC message per POST, no sessions. Serves the 2026-07-28 spec and, statelessly, older clients.

## Deploying

From the NAS: `yarn --cwd functions add @modelcontextprotocol/server @modelcontextprotocol/node` (commit `functions/yarn.lock`), then `firebase deploy --only functions:mcp,functions:createApiToken,functions:oauth,functions:getConnectRequest,functions:approveConnect,functions:denyConnect,functions:listConnectedApps,functions:revokeConnectedApp,functions:dailyCleanup`. Deploy `createApiToken` before using the new Settings option, otherwise the old function quietly drops the AI agents setting.
