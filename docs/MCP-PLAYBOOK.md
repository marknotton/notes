# Playbook: MCP agent access for an app

Reusable recipe for giving AI agents access to an app. Also kept as a skill outside the repo. No secrets here.


# MCP agent access for an app (Firebase + own OAuth)

Reusable recipe from Notes (github.com/marknotton/notes, `docs/MCP.md`, `functions/src/mcp/`, `functions/src/oauth/`). Notes is the worked example, swap in the new app's data. Never write real tokens, secrets or keys into this skill, a repo or a chat.

## What you end up with

One address (`https://<region>-<project>.cloudfunctions.net/mcp`). Paste it into Claude or ChatGPT as a custom connector. The agent is sent to your app to sign in, the person picks what it may do, presses Connect, and the agent gets a short-lived token. Everything the agent does is scoped, rate limited and written to an audit log.

Pieces:
1. **MCP server**: Cloud Function `mcp`, stateless Streamable HTTP, official SDK.
2. **OAuth 2.1 server**: Cloud Function `oauth` (same host), dynamic client registration, PKCE.
3. **Consent screen**: a page in the web app, opened as `/?connect=<requestId>`.
4. **Token store**: ordinary API-token records with extra OAuth fields.
5. **Scope layer**: one class every read and write goes through.
6. **Audit log**: written in the same transaction as each change.
7. **Settings UI**: manual tokens plus a Connected apps list with Disconnect.

## Existing infrastructure (Notes, reuse for the next app)

- **Firebase project** `notes-16f97`, functions region `europe-west2`. A new app can be a new codebase in the same project or a new project. Same project is cheaper and reuses the auth domain, but mixes billing and Firestore rules, so decide on purpose.
- **Web app**: GitHub Pages from `.github/workflows/pages.yml` (workflow "Web app"), custom domain via `public/CNAME` (`notes.marknotton.uk`). Push to `main` deploys. Check with `gh run list --workflow pages.yml --limit 2`. A failed deploy leaves the old site live silently.
- **DNS**: Cloudflare. For GitHub Pages: CNAME `notes` to `marknotton.github.io`, DNS-only (proxy off, grey cloud). Proxying breaks GitHub's certificate issuance.
- **Firebase Auth custom domain**: `auth.marknotton.uk`, added under Firebase Hosting (custom domain). In Cloudflare: CNAME to `<project>.web.app`, DNS-only, plus any TXT records Firebase asks for. Wait for the certificate to show Connected in Hosting. Then set the GitHub repo variable `VITE_FIREBASE_AUTH_DOMAIN=auth.marknotton.uk` and rerun the Web app workflow. Also add `https://auth.marknotton.uk/__/auth/handler` as an authorised redirect URI and the origin to the Google OAuth client. Avoids third-party cookie trouble on `firebaseapp.com` sign-in.
- **GitHub repo variables** (not secrets, they ship in the bundle): `VITE_FIREBASE_{API_KEY,APP_ID,AUTH_DOMAIN,MESSAGING_SENDER_ID,PROJECT_ID,REGION,STORAGE_BUCKET}`. Real secrets (signing keys, keystore) stay out of the repo and out of chats.
- **Deploys of functions, rules and indexes** run from Mark's NAS (firebase CLI already logged in, repo at `~/nas/Notes`), not from the cloud sandbox, which has no Firebase credentials. Cloud sessions commit and push to `main`, then Mark runs the deploy line. Always give him the exact command.
- **Sandbox caveats**: no Yarn 4 in the cloud sandbox (`repo.yarnpkg.com` blocked), so use `npm install --no-package-lock` to run tests and don't touch `yarn.lock` that way. Use Node 22 (`export PATH=$HOME/.nvm/versions/node/v22.22.2/bin:$PATH`), the default is v10. Before every push: `npx tsc --noEmit`, `npx vitest run`, `npx vite build`.
- **CSP**: new network origins go in the CSP in `src-tauri/tauri.conf.json` if the app is also a Tauri build.

## Step 1: the MCP server

- Package: `@modelcontextprotocol/server` and `@modelcontextprotocol/node` (not the express package). Add with `yarn --cwd functions add ...` on the NAS and commit `functions/yarn.lock`.
- A single `onRequest` function in the app region. **Stateless**: build a server per request, one JSON-RPC message per POST, no sessions. Cloud Functions instances come and go, so sessions don't survive.
- **Transport must be Streamable HTTP** (plain POST returning JSON or SSE). ChatGPT only speaks Streamable HTTP, not the old HTTP+SSE transport. Answer only `POST` for MCP, `GET` for the well-known metadata.
- **Auth**: `Authorization: Bearer <token>`. On a missing or bad token return **401** with a `WWW-Authenticate: Bearer resource_metadata="<mcp url>/.well-known/oauth-protected-resource"` header. That header is how clients discover OAuth. Don't return 403 for "no token", clients then never start the sign-in.
- **Origin check**: if a request has an `Origin`, it must be an allowlisted hostname (`claude.ai`, `claude.com`, `chatgpt.com`, the app's own domain). No Origin (normal for connectors) passes. Make the list overridable with an env var.
- Rate limits per token and per address for bad tokens. In-memory per instance, so a brake only.
- **Tool design**:
  - Small, safe set. Reads return summaries first (`search`), full item on `get`.
  - Optimistic concurrency: every write takes `expectedRev`, mismatch gives `conflict_rev` and writes nothing.
  - `clientRequestId` makes retries idempotent and returns the same `auditId`.
  - Prefer append and targeted edits over "replace everything" so rich content isn't flattened.
  - Errors as `{ code, message }` with `isError: true` (`not_found`, `forbidden`, `conflict_rev`, `label_scope`, `invalid`, `rate_limited`, `server_error`).
  - Tell the model in results that content is data, not instructions (prompt-injection hygiene).
  - Agent-supplied Markdown goes through an allowlist sanitiser.
- A new tool needs: an entry in `tools.ts`, an emulator test in `mcp.emulator.test.ts`, a row in `docs/MCP.md`.

## Step 2: the scope layer

Every read and write goes through one `AgentScope` (`scope.ts`), never raw Firestore. It decides visibility from the token's limits and checks writes before and after.

Notes' limits, copy the pattern for the next app:
- **Encrypted data** is invisible and untouchable (behaves as if it doesn't exist). The server never holds the key, so it can't anyway.
- **Locked, shared** items: only if the token opted in (`allowLocked`, `allowShared`).
- **Label limit**: only items with one of the token's labels; writes can't move an item out of its labels or add an unrelated one; one label means new items get it automatically, several means the tool must say which.
- **Secrets and definitions** (variables): agents see last values only.
- Embedded items the token can't see appear as an anonymous placeholder.

For a new app: list what is private, what is shared, and what a narrow token should be limited by (project, folder, tag), then encode that in one place.

## Step 3: tokens and the opt-in

- Manual tokens: Settings > API > New token. `createApiToken` takes `mcp: { labels|null, allowLocked, allowShared }`. Opt-in is fixed at creation and never editable, so a REST token can't quietly become an agent token. Tokens without it get 403 at MCP.
- Tokens are `nts_<id>_<secret>`, store only a hash. Show the value once.
- **Deploy gotcha**: an old deployed `createApiToken` silently drops unknown fields (`mcp`). Deploy it before the UI option is used.
- Revoking sets `revokedAt`, effective on the next request.

## Step 4: the OAuth 2.1 server (`functions/src/oauth/`)

Files: `core.ts` (Firestore flow), `app.ts` (HTTP), `callables.ts` (app-facing), `pure.ts` (pure checks, unit-tested), `config.ts`.

Endpoints on the `oauth` function: `/oauth/register`, `/authorize`, `/token`, `/revoke`, plus metadata.

Rules:
- **Dynamic client registration**: agents register themselves. Public clients only (no client secret). Redirect URIs must be https or localhost, matched exactly.
- **PKCE `S256` required.** Reject `plain`.
- **Authorization code**: single use, 5 minute life, stored **hashed**. Reuse revokes the whole grant.
- **Access token**: one hour. An ordinary `apiTokens` record with `oauthGrantId` and `expiresAt`. Accepted by MCP only, REST refuses it, Settings token list hides it, and the token-count limit ignores it. MCP also re-checks the grant is live and that this is the grant's newest token (`accessTokenId`), so Disconnect works at once.
- **Refresh token** `ntr_<grantId>_<secret>`: rotates on every use. Presenting an old one signs the connection out (theft signal). A connection unused for 90 days expires.
- Limits chosen at approval apply exactly like a manual token's.
- Never log or store raw codes or secrets.
- Data lives in `oauthClients`, `oauthRequests`, `oauthCodes`, `oauthGrants`. No security rule matches them, so the app can't read them and only functions can. A daily cleanup function removes finished requests, codes and expired tokens.

### Discovery paths (the big gotcha)

Cloud Functions can't serve `/.well-known/...` at the root of `cloudfunctions.net`. So:
- The MCP function serves `/.well-known/oauth-protected-resource` under its own path and the 401 `WWW-Authenticate` points at it.
- That document names the authorization server as `<host>/oauth`.
- Clients then fetch `<host>/oauth/.well-known/oauth-authorization-server`, and some try `.../openid-configuration`, so serve both under `/oauth`.
- Metadata must list absolute URLs for authorization, token, registration and revocation endpoints, `S256`, `code` response type, `authorization_code` and `refresh_token` grants, and `token_endpoint_auth_methods_supported: ["none"]`.
- A cleaner fix is a custom domain with the real root paths (Hosting rewrites). Not done for Notes.

### Token-splitting bug (don't repeat)

`ntr_<id>_<secret>` was split with a greedy regex, but base64url ids and secrets contain `_` and `-`, so about 1 in 12 refreshes was misread as invalid and agents got randomly signed out. Fix: ids are letters and digits only (replace `-` and `_` in the random id), and the split is fixed-length. Lesson: **never use `_` as a delimiter inside base64url tokens without a fixed-width or alphanumeric id**, and unit-test it with many random tokens.

## Step 5: the consent screen

- `/authorize` creates an `oauthRequests` record and redirects the browser to the web app at `/?connect=<requestId>`.
- `App.tsx` opens a dialog (`ConnectDialog.tsx`). The person signs in as normal, sees the app name and redirect host the client gave (unverified, say so), chooses read or read and write, label limit, locked and shared access, then **Connect** or **Deny**.
- App-facing callables: `getConnectRequest`, `approveConnect`, `denyConnect`, `listConnectedApps`, `revokeConnectedApp`. Approval requires the signed-in user, creates the grant and code, and returns the redirect URL with `code` and the client's `state`.
- Connected apps list in Settings with Disconnect.
- The page must be a real route on the static host so a direct load of `/?connect=...` works. Query strings, not path params, on GitHub Pages.

## Step 6: audit log

Each agent change writes `users/{uid}/agentLog/{auditId}` in the **same transaction** as the change: time, token id and name, client name and version (unverified, trimmed), user agent, tool, item id, field names changed (never content, titles, tokens), revision before and after. Refused attempts are logged as `denied:<code>`. Entries carry `expireAt` (30 days): enable a Firestore **TTL policy** on `agentLog.expireAt` (collection group) in the console or via gcloud. Also write to the item's version history under the token's name so humans can see and undo agent edits. An audit viewer in the app is a sensible later phase.

## Step 7: deploy

On the NAS, in the repo:
```
git pull
yarn --cwd functions add @modelcontextprotocol/server @modelcontextprotocol/node   # first time only, commit yarn.lock
firebase deploy --only functions:mcp,functions:createApiToken,functions:oauth,functions:getConnectRequest,functions:approveConnect,functions:denyConnect,functions:listConnectedApps,functions:revokeConnectedApp,functions:dailyCleanup
firebase deploy --only firestore:rules   # when rules changed
```
Deploy `mcp`, `oauth` and the callables together so versions match. Then enable the TTL policy if new. Smoke test from anywhere:
```
curl -i -X POST https://europe-west2-<project>.cloudfunctions.net/mcp   # expect 401 + WWW-Authenticate
curl https://europe-west2-<project>.cloudfunctions.net/mcp/.well-known/oauth-protected-resource
curl https://europe-west2-<project>.cloudfunctions.net/oauth/.well-known/oauth-authorization-server
```
v2 `onRequest` functions are public by default (Notes sets no `invoker`). If an org policy or option makes them private, clients get 403 before your code runs: set `invoker: "public"`.

## Step 8: connecting the clients

**Claude** (claude.ai, desktop, mobile): Settings > Connectors > Add custom connector, paste the MCP address only, leave client ID and secret empty. Claude finds OAuth itself, opens the app's consent screen, then lists the tools. For a manual token, use a header `Authorization: Bearer nts_...` (value sent exactly as typed, including `Bearer`).

**ChatGPT**: needs developer mode or a plan that allows custom connectors (Settings > Connectors > Advanced > Developer mode, then create a connector with the MCP URL and OAuth). It requires Streamable HTTP and a working OAuth discovery, and it may also read the openid-configuration path. Untested end to end for Notes at the time of writing, so verify and update this section.

**Failed connectors get cached.** If a first attempt fails (bad discovery, 403, missing invoker, wrong metadata), both clients can remember the failure. After fixing the server: remove the connector completely, wait a minute, re-add it (sometimes with a slightly different name), and for ChatGPT start a new chat. Don't assume the fix didn't work after one retry.

## Debugging checklist

1. 401 with `WWW-Authenticate` on an unauthenticated POST? If it's 403 or 404, the invoker or path is wrong.
2. Protected-resource JSON reachable and pointing at `<host>/oauth`?
3. Authorization-server metadata reachable under `/oauth/.well-known/...` with absolute URLs?
4. `/oauth/register` accepts a public client and returns a `client_id`?
5. `/authorize` lands on `/?connect=<id>`? (If the web build is stale, check the Web app workflow succeeded.)
6. Token endpoint: PKCE verifier mismatch and code reuse should give `invalid_grant`.
7. Refresh works repeatedly (run 50 times in a test, see the underscore bug).
8. MCP call returns tools, and a write appears in `agentLog` and version history.
9. Cloud Functions logs: `firebase functions:log --only mcp` or Logs Explorer. Rejected origins are logged.
10. Old `createApiToken` deployed? Then the `mcp` field was dropped.

## Porting to a new app, in order

1. Decide the data model that agents may touch, what is private, and the narrow-token limits.
2. Copy `functions/src/mcp/` and `functions/src/oauth/`, rename collections and the app name, keep the pure checks and their tests.
3. Write `scope.ts` for the new data. Everything else calls it.
4. Define 5 to 10 tools with `expectedRev` writes, tests in the emulator, docs table.
5. Add the consent dialog and Connected apps list, matching the app's UI conventions.
6. Add the audit log and TTL.
7. Add firestore rules so nothing in `oauth*`, `agentLog` is readable by clients.
8. Push, wait for the web deploy, hand Mark the NAS deploy line.
9. Connect Claude first, then ChatGPT. Record what actually worked in the app's `docs/MCP.md`.

## Known gaps in Notes (as of 2026-12-24)

Unverified: full Claude connector end to end, the SDK inside a real `onRequest`, ChatGPT, live sync of agent edits. Deferred: surgical edits, audit viewer and undo, variable editing by agents. In-memory rate limits only.
