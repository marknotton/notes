# Notes REST API

Read and write your notes from Home Assistant, scripts and other tools. For ready-made Home Assistant examples, see [home-assistant.md](home-assistant.md).

**Base URL**

```
https://europe-west2-notes-16f97.cloudfunctions.net/api/v1
```

The examples below use `$NOTES` for the base URL and `$TOKEN` for your token:

```bash
export NOTES=https://europe-west2-notes-16f97.cloudfunctions.net/api/v1
export TOKEN=nts_…
```

## Tokens

Create a token in **Settings → API → New token**. Give it a name (where it's used) and only the permissions it needs. The full token is shown **once**. Notes only keeps a hash of it, so it can't show it again. Revoke a token there and it stops working on the very next request.

Send it on every request:

```
Authorization: Bearer nts_…
```

| Scope | Allows |
|---|---|
| `notes:read` | Listing, searching and reading notes, labels and `/context` |
| `notes:write` | Creating and changing notes and checklist items |
| `groups:read` | Listing your groups and their members' names |

A token acts as you: it can see exactly the notes you can see in the app (yours, ones shared with you, and ones in your groups), and nothing else.

AI agents don't use this API. They connect to the MCP server with a token made for it: see [MCP.md](MCP.md).

## Requests and responses

- Bodies are JSON, up to 256 KB.
- A single item comes back as `{ "data": { … } }`, a list as `{ "data": [ … ], "total": 12, "nextCursor": "…" }`.
- Errors look like this, with a matching HTTP status:

  ```json
  { "error": { "code": "invalid", "message": "Some of the request isn't valid", "details": [{ "path": "title", "message": "Expected string" }] } }
  ```

| Status | Code | Meaning |
|---|---|---|
| 400 | `bad_json` | The body isn't valid JSON |
| 401 | `unauthorised` | Missing, wrong or revoked token |
| 403 | `forbidden` | The token lacks a scope, or you can't do that (e.g. change groups on someone else's note) |
| 404 | `not_found` | No such note, item or group, or you can't see it |
| 409 | `conflict` | Not possible for this note (encrypted, or the wrong type) |
| 413 | `too_large` | Body over 256 KB |
| 422 | `invalid` | A parameter or field isn't valid; see `details` |
| 429 | `rate_limited` | Too many requests; wait for the `Retry-After` seconds |

### Rate limits

60 requests a minute per token, with short bursts allowed. Over that you get `429` and a `Retry-After` header. The limit is kept in each server instance's memory (up to 3 instances), so it's **best effort**: it stops runaway automations, but it isn't an exact guarantee. Repeated bad tokens from one address are slowed down too.

### Pagination

Lists return up to `limit` items (default 25, at most 100) and a `nextCursor`. Pass it back as `cursor` for the next page; it's `null` on the last page. Cursors are positions in the sorted results, so if notes change between pages an item can shift by one. Fine for automations; for an exact snapshot, use a bigger `limit`.

### Retrying safely

Add an `Idempotency-Key` header (any string up to 200 characters, such as a UUID or `bins-2026-12-05`) to `POST`, `PATCH` and `DELETE` requests. Retrying with the same key applies the change only once, and a retried create returns the note made the first time (`200` instead of `201`). The key is remembered for a note's last 20 changes.

### How fresh is it?

Changes made in the apps are visible through the API straight away. Each server instance keeps your notes in memory and only fetches what changed since the last request, so polling is cheap. Your token is checked on every request, and anything that removes your access (leaving a group, a note being unshared) throws that cache away. Reading a single note and every write also check your group membership live.

## Notes

### The note object

```json
{
  "id": "3f0c…",
  "type": "checklist",
  "title": "Shopping",
  "labels": ["home"],
  "colour": "sage",
  "pinned": true,
  "archived": false,
  "trashed": false,
  "sensitivity": "none",
  "encrypted": false,
  "reminderAt": null,
  "groupIds": ["family"],
  "mine": true,
  "pictures": 0,
  "createdAt": "2026-12-01T09:12:00.000Z",
  "updatedAt": "2026-12-05T08:30:00.000Z",
  "rev": 14,
  "effectiveUpdatedAt": "2026-12-05T08:30:00.000Z",
  "etag": "01a4f2c9d3b7e0",
  "includes": [],
  "includedBy": [],
  "url": "https://notes.marknotton.uk/?note=3f0c…",
  "expanded": false,
  "content": "",
  "items": [{ "id": "a1", "text": "Milk", "done": false, "indent": 0, "remindAt": null }],
  "links": [],
  "asMarkdown": "# Shopping\n\n- [ ] Milk",
  "asText": "Shopping\n\n☐ Milk"
}
```

- `content` is the body of a text note, as Markdown (default), plain text (`format=text`) or the editor's JSON (`format=tiptap`). A note can include other notes: in JSON that is a `noteEmbed` block with the included note's `noteId`; in Markdown it is `![Title](note:NOTE_ID)` on its own line. By default `content` keeps these as references. Add `expand=includes` to get the included notes' text in place (see [Included notes](#included-notes)).
- In lists (`fields=summary`, the default) you get a `snippet`, `itemsDone` and `itemsTotal` instead of `content`, `items`, `links`, `asMarkdown` and `asText`.
- **Encrypted notes** are encrypted on your devices and the server can't read them: they come back with `encrypted: true`, `title: null` and no content, and their content can't be changed through the API.
- **Locked notes** (`sensitivity: "locked"`) are hidden in the app behind a PIN but aren't encrypted, so the API can read them. They're left out of `/context` unless you ask for them.

### List and search notes

```
GET /notes
```

| Parameter | Default | |
|---|---|---|
| `q` | | Words to find. Every word must appear in the title, text, checklist items or labels. Use quotes for a phrase: `q="bin day"` |
| `label` | | Only notes with this label (not case sensitive) |
| `group` | | Only notes in this group id |
| `type` | | `text` or `checklist` |
| `colour` | | A colour id, such as `sage` |
| `pinned` | | `true` or `false` |
| `archived` | `false` | `true`, `false` or `any` |
| `trashed` | `false` | `true` lists the bin instead |
| `updatedSince` | | ISO date-time: only notes changed after it, **or whose included notes changed after it** (see `effectiveUpdatedAt`) |
| `expand` | | `includes` puts included notes' text inside `content`, `asMarkdown` and `asText` (`fields=full`) |
| `sort` | `updated` | `updated` (pinned first, then newest), `created`, `title` or `relevance` (the default when `q` is set) |
| `limit` | `25` | 1 to 100 |
| `cursor` | | From the previous page's `nextCursor` |
| `fields` | `summary` | `summary` or `full` |
| `format` | `markdown` | For `fields=full`: `markdown`, `text` or `tiptap` |

```bash
curl -s "$NOTES/notes?q=milk&fields=full" -H "Authorization: Bearer $TOKEN"
```

**About search.** It's a straightforward match over your own notes, done in memory: accents and case are ignored, every word must be present, and title matches rank higher. It isn't a full-text search engine: there's no stemming ("run" won't find "running"), no fuzzy matching and no search inside pictures or encrypted notes. For the number of notes one family keeps, it's fast and exact.

### Note ids and links

`id` is the same id the app shows under **Note settings › Copy note ID** (or **Copy details for an agent**, which also gives the title, type and link). A note opens in the web app at `https://notes.marknotton.uk/?note={id}`. The link only works for people who can already see the note. The API never returns the text of an encrypted note, so neither does the copied reference.

### Read one note

```
GET /notes/{id}?format=markdown
```

### Create a note

```
POST /notes
```

| Field | |
|---|---|
| `title` | Up to 300 characters |
| `content` | Text for a text note. Line breaks become paragraphs |
| `items` | `[{ "text": "Milk", "done": false, "indent": 0 }]` makes a checklist |
| `type` | `text` or `checklist` (worked out from `items` if left out) |
| `labels` | List of label names |
| `colour`, `pinned`, `archived` | |
| `reminderAt` | ISO date-time, or `null` |
| `groupIds` | Up to 5 groups you're in, to share the note with them |

```bash
curl -s -X POST "$NOTES/notes" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"title":"Bin day","content":"Recycling goes out tonight","labels":["home"]}'
```

### Change a note

```
PATCH /notes/{id}
```

Send only what changes: `title`, `content` (text notes), `labels` (replaces them), `addLabels`, `removeLabels`, `colour`, `pinned`, `archived`, `reminderAt`, and `groupIds` (owner only).

```bash
curl -s -X PATCH "$NOTES/notes/$ID" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"addLabels":["urgent"]}'
```

### Shortcuts

```
POST /notes/{id}/pin       POST /notes/{id}/unpin
POST /notes/{id}/archive   POST /notes/{id}/unarchive
POST /notes/{id}/restore   (out of the bin)
DELETE /notes/{id}         (moves it to the bin; it's deleted for good after 30 days)
```

### Checklist items

```
POST   /notes/{id}/items            { "text": "Bread" }  or  { "items": [{ "text": "Bread" }, { "text": "Eggs", "indent": 1 }] }
PATCH  /notes/{id}/items/{itemId}   { "done": true }  (also "text", "indent")
DELETE /notes/{id}/items/{itemId}
```

Adding items to an empty text note turns it into a checklist. Adding returns the note and `added`: the new item ids.

```bash
curl -s -X POST "$NOTES/notes/$ID/items" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"text":"Oat milk"}'
```

## Included notes

A note can show another note inside it (an include block in the editor). Nothing is copied: the included note is looked up each time, so editing it changes every note that includes it. The API covers this four ways, on every note (lists and single reads).

| Field | What it is |
|---|---|
| `includes` | The notes this one includes, in order: `{ noteId, title, showTitle, status }`. `status` is `ok`, or why it can't be shown: `missing` (deleted, or not shared with you), `bin`, `private` (locked or encrypted), `card` (bank cards are never included), `cycle` or `deep` |
| `includedBy` | The notes you can read that include this one, `{ noteId, title }`. Use it to find the master of a note |
| `effectiveUpdatedAt` | The newest `updatedAt` of the note and everything it shows, through included notes of included notes (three levels, as the app draws). Equal to `updatedAt` when it includes nothing |
| `etag` | A short fingerprint that changes whenever the note, or anything it shows, changes (or an included note stops being readable). Compare it between polls |

`updatedAt` and `rev` are about the note's *own* text, so they don't move when an included note changes. Poll `effectiveUpdatedAt` or `etag` instead, or use `updatedSince`, which counts both.

**Resolving.** `expand=includes` (on `GET /notes`, `GET /notes/{id}` and `GET /context`) swaps each include for the included note's content, under its title as a heading (unless the include hides the title), as Markdown, text or editor JSON like the rest of the note. Only notes the token's user can read are used. Anything that can't be shown is replaced by a one-line placeholder, never its content: locked, encrypted and bank card notes, notes in the bin, notes you can't read, a note that includes itself, and anything past three levels deep. `expanded: true` says it was done.

```bash
# The note, with included notes written out
curl -s "$NOTES/notes/$ID?expand=includes&format=text" -H "Authorization: Bearer $TOKEN"

# Which notes include the boiler note?
curl -s "$NOTES/notes/$BOILER" -H "Authorization: Bearer $TOKEN" | jq '.data.includedBy'

# Everything that changed since 9am, including notes whose included notes changed
curl -s "$NOTES/notes?updatedSince=2026-12-21T09:00:00Z" -H "Authorization: Bearer $TOKEN"
```

**Writing includes.** In `content` (create or change), a line of its own such as `![Boiler](note:NOTE_ID)` becomes an include; add `"title=0"` after the id to hide the title: `![Boiler](note:NOTE_ID "title=0")`. The note must be one you can read and can be included (not locked, encrypted, a bank card or in the bin), and it can't be the note itself or one that already includes it (`422` with the reasons). Changing `content` replaces the whole text, so send the includes you want to keep: `asMarkdown`/`content` from a read already has them.

## Labels and groups

```
GET /labels        → [{ "name": "home", "notes": 4 }]
GET /groups        → [{ "id": "…", "name": "Family", "mine": true, "members": [{ "uid": "…", "name": "Lizzie", "owner": false }] }]   (groups:read)
GET /groups/{id}
GET /me            → your uid, name, email and this token's name and scopes
```

## Context for AI assistants

```
GET /context?q=&label=&group=&maxChars=8000
```

Returns matching notes as one block of Markdown, sized to fit in an assistant's prompt:

```json
{ "context": "# Shopping\n\n- [ ] Milk\n_(pinned, #home, updated 2026-12-05)_\n\n---\n\n# …", "notes": ["3f0c…"], "truncated": false, "chars": 412 }
```

It takes the same filters as `GET /notes`, plus:

| Parameter | Default | |
|---|---|---|
| `maxChars` | `8000` | 500 to 32,000. Whole notes are added, pinned and most relevant first, until the next wouldn't fit (`truncated: true`) |
| `limit` | `50` | Most notes to include |
| `includeLocked` | `false` | Include locked notes. Encrypted notes are never included |
| `raw` | | `true` returns just the Markdown as `text/markdown` |

## Webhooks

Add a webhook in **Settings → API → Add webhook**. Whenever a note you can see is created, changed or deleted, Notes sends:

```http
POST https://your-url
Content-Type: application/json
X-Notes-Signature: sha256=3b1f…

{
  "event": "note.updated",
  "reason": "note_changed",
  "at": "2026-12-05T08:30:00.000Z",
  "note": { "id": "…", "type": "checklist", "title": "Shopping", "text": "", "items": [{ "id": "a1", "text": "Milk", "done": true }],
            "labels": ["home"], "groupIds": ["family"], "pinned": true, "archived": false, "trashed": false,
            "sensitive": false, "includes": [], "updatedBy": "uid…", "rev": 15 }
}
```

- Events: `note.created`, `note.updated`, `note.deleted`, and `test` from the Test button.
- `reason` says why it was sent: `note_changed` (the note itself was created, edited or deleted) or `included_note_changed` (see below).
- Locked and encrypted notes are sent with `sensitive: true` and no title, text, items or `includes`.
- `X-Notes-Signature` is an HMAC-SHA256 of the exact body, keyed with the webhook's secret (shown when you add it). To check it:

  ```js
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex")
  ```

- URLs must be public `https://` addresses. Each request times out after 8 seconds and isn't redirected. After 10 failures in a row the webhook is turned off; switch it back on in Settings.

### When an included note changes

If note B is included in note A (directly, or through other notes, up to three levels), editing B also sends a `note.updated` for **A**, since what A shows has changed. That's the master's own summary plus:

```json
{
  "event": "note.updated",
  "reason": "included_note_changed",
  "at": "2026-12-21T16:30:00.000Z",
  "changedNoteId": "b-id",
  "changedEvent": "note.updated",
  "path": ["b-id", "mid-id", "a-id"],
  "depth": 2,
  "note": { "id": "a-id", "title": "House jobs", "includes": ["mid-id"], "rev": 3, "…": "…" }
}
```

- `note.rev` and `updatedAt` are A's own, and haven't moved. To get what A shows now, call `GET /notes/a-id?expand=includes`.
- `path` runs from the changed note to the master; `depth` is how many includes apart they are. A master reached by several routes is sent once.
- It goes to people who can read **both** the master and the changed note, so nobody hears about edits to notes they can't see.
- Only edits that show inside other notes count (title, text, checklist items, pictures, the bin, or becoming locked or encrypted). Pinning, labelling or colouring doesn't. Notes that can never be shown inside another (locked, encrypted, bank cards) send nothing.
- Masters in the bin aren't sent. A webhook that only wants the note's own edits can ignore `reason: "included_note_changed"`.
- The included-by links are kept by Cloud Functions in `includedBy/{noteId}` and rebuilt every night, so a note that includes another is picked up from its next edit, or by the next nightly run.

## Security notes

- Tokens are 32 random bytes; only a SHA-256 hash is stored, compared in constant time.
- Every request checks the token (so revoking works immediately) before anything is read.
- The API runs as a capped Cloud Function (at most 3 instances), so a flood of requests can't run up a large bill.
- Keep tokens out of version control. In Home Assistant, put them in `secrets.yaml`.
