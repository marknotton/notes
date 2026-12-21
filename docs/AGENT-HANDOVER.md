# Notes: handover for the Home Assistant agent

You are being given access to **Notes**, Mark's personal notes app (notes.marknotton.uk), so you can read and write his notes from Home Assistant (HA). This file is everything you need. Full reference: [API.md](API.md). Ready-made HA YAML: [home-assistant.md](home-assistant.md).

## What you get

- A REST API at `https://europe-west2-notes-16f97.cloudfunctions.net/api/v1`
- Authentication with a bearer token: `Authorization: Bearer nts_…`
- JSON in and out. No custom HA integration is needed: use HA's `rest` sensors, `rest_command`, scripts and webhooks.

## What you must ask Mark for

1. **An API token.** Mark makes it in Notes at **Settings → API → New token**. It is shown once. Suggest the name "Home Assistant" with the permissions:
   - **Read notes** (`notes:read`): always needed.
   - **Create and change notes** (`notes:write`): only if you will write.
   - **See your groups** (`groups:read`): only if you need group names or members.
2. *(Optional)* If you want HA to react when a note changes, a **public https URL** for an HA webhook. Mark adds it in **Settings → API → Add webhook** and gets a signing secret.

Store the token in HA's `secrets.yaml` only:

```yaml
notes_auth: "Bearer nts_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

Never put the token in a dashboard, a log, a commit, a notification or a chat message. If it leaks, Mark revokes it in the same settings page and it stops working on the next request.

## First check

```bash
curl -s https://europe-west2-notes-16f97.cloudfunctions.net/api/v1/me -H "Authorization: Bearer $TOKEN"
```

`200` with Mark's name and the token's scopes means it works. `401` means the token is wrong or revoked.

## The endpoints you will use most

| Want | Call |
|---|---|
| Search | `GET /notes?q=boiler&fields=full` |
| Pinned notes | `GET /notes?pinned=true` |
| A shopping list | `GET /notes?label=shopping&type=checklist&fields=full&limit=1` |
| One note | `GET /notes/{id}` |
| Note for an AI prompt | `GET /context?q=…&maxChars=6000` (Markdown, sized to fit) |
| New note | `POST /notes` `{"title","content","labels","items"}` |
| Add to a list | `POST /notes/{id}/items` `{"text":"Oat milk"}` |
| Tick an item | `PATCH /notes/{id}/items/{itemId}` `{"done":true}` |
| Edit a note | `PATCH /notes/{id}` (send only what changes) |
| Bin a note | `DELETE /notes/{id}` (recoverable for 30 days) |
| Note with included notes written out | `GET /notes/{id}?expand=includes` |
| Which notes include this one | `includedBy` on `GET /notes/{id}` |
| Did a note (or anything in it) change? | compare `etag` or `effectiveUpdatedAt` between polls; `updatedSince` counts both |
| Labels / groups / who am I | `GET /labels`, `GET /groups`, `GET /me` |

Lists return `{ "data": [...], "total": n, "nextCursor": … }`. Errors return `{ "error": { "code", "message" } }`.

## Notes that include other notes

Mark's notes can show other notes inside them. You don't see that unless you ask:

- `includes` lists what a note shows (`noteId`, `title`, `status`), in order. `includedBy` lists the notes that show it, so you can find the master of a note.
- `content` keeps `![Title](note:ID)` as a reference. Add **`expand=includes`** to `GET /notes/{id}`, `GET /notes` (with `fields=full`) or `GET /context` to get the included text written out. Anything unreadable (locked, encrypted, bank card, bin, not shared, loops, more than three levels deep) comes back as a placeholder line, never its content.
- A note's own `updatedAt` and `rev` **don't change when an included note is edited**. To notice a change, compare `etag` or `effectiveUpdatedAt` (they cover everything the note shows), or use `updatedSince`, which counts both.
- To add an include when writing, put `![Title](note:ID)` on a line of its own in `content`. Note: changing `content` replaces the whole text, so read the note first and send back the includes you want to keep. Never include a note unless Mark asked.
- Webhooks: editing an included note also sends `note.updated` for each note that includes it (up to three levels), with `reason: "included_note_changed"`, `changedNoteId` and `path`. The master's own `rev` hasn't moved, so refetch it with `expand=includes`. Edits to a note's own text arrive with `reason: "note_changed"`.

## Rules for using it well

- **Poll gently.** 60 requests a minute per token. A `scan_interval` of 300 seconds or more is plenty. On `429`, wait for `Retry-After`.
- **Add an `Idempotency-Key` header** (any unique string) to every `POST`, `PATCH` and `DELETE`, so a retry never creates a duplicate.
- **Prefer `/context` for answering questions** about notes: it returns exactly the matching notes as one Markdown block.
- **Write sparingly.** Mark's notes are personal. Create or change a note only when asked or when an automation he approved does it. Never delete or empty his notes unprompted. Say what you changed.
- Changes show up in his apps within moments, and his edits show up in the API straight away.

## What you cannot see (by design)

- **Encrypted notes are invisible to the API.** They come back with `encrypted: true`, `title: null` and no content, and cannot be changed. This includes **every bank card note**. The card number, expiry and CVV are encrypted on Mark's devices and the server never has them. **You cannot read or add card details, and you should not ask Mark to work around that** (for example by moving card numbers into a plain note). If a task needs a card detail, tell him to copy it from the Notes app: open the card and click the value.
- **Locked notes** (hidden behind a PIN in the app) are readable by the API but left out of `/context` unless you pass `includeLocked=true`. Only do that if Mark asked.
- **Pictures** aren't served by the API. A note shows a `pictures` count, and a picture placed inside the text appears in the Markdown as `![name](attachment:ID …)`, which isn't a URL you can open.
- Notes shared into Mark's groups are visible, since the token acts as Mark.

## Reacting to changes (optional)

With a webhook set up, Notes POSTs `note.created`, `note.updated` and `note.deleted` (with a `reason`, see above) with a summary of the note, signed in the `X-Notes-Signature` header (HMAC-SHA256 of the raw body, keyed with the webhook secret). Check the signature before acting. Sensitive notes arrive with `sensitive: true` and no content. See the "react when a note changes" section of [home-assistant.md](home-assistant.md).

## Suggested setup, in order

1. Get the token from Mark and put it in `secrets.yaml`.
2. Run the first check above.
3. Add the `rest` sensor for pinned notes and the `rest_command`s from [home-assistant.md](home-assistant.md) (create, add item, tick, search, context).
4. Expose the `search_my_notes` script to Assist so Mark can ask "what's left on the shopping list?".
5. Test one read and one write (a note titled "HA test", then bin it) and report back.

## If something fails

| Status | Meaning |
|---|---|
| 401 | Wrong or revoked token. Check `Bearer ` is in front of it |
| 403 | The token lacks a permission. Ask Mark for a new token with it ticked |
| 404 | No such note, or Mark can't see it |
| 409 | Not possible for that note (it's encrypted, or the wrong type) |
| 422 | A field isn't valid; read `error.details` |
| 429 | Slow down |

Ask Mark if the Notes app itself seems out of date or an endpoint is missing: the API source is in `functions/src/api` in github.com/marknotton/notes.
