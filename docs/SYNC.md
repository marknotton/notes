# How sync works

Notes is local first. Every edit is saved to IndexedDB on your device before anything else happens, so the app works the same online or off, and a crash or closed tab never loses an edit. Sync moves changes between that local database and Firestore in the background.

## On the device

Each account has its own IndexedDB database, `notes-<uid>`. When you're signed out, notes live in `notes-local` and never sync. Nothing is shared between them.

| Store | What it holds |
|---|---|
| `notes` | What you see: the current local copy of every note |
| `base` | The last copy the server confirmed, used as the common ancestor when merging |
| `outbox` | One pending change per note, with an `opId` and a local version counter `lv` |
| `meta` | The sync cursor and when the last catch-up check ran |
| `blobs` | Attachments waiting to upload |

Saving a note writes `notes` and `outbox` in one IndexedDB transaction. Later edits to the same note update its outbox entry rather than adding another, so ten edits while offline become one write.

Firestore's own offline cache is off (`memoryLocalCache`). IndexedDB is the only queue, so there are never two queues fighting.

## Sending

Only one tab or window per account sends and receives, chosen with the Web Locks API. The others follow along through IndexedDB and a BroadcastChannel.

Each pending change is sent in a Firestore transaction that reads the server's copy first:

1. **The server already has this `opId`** in `recentOps` (its last 20 writes): the change landed before, but the reply was lost. Nothing is written again.
2. **The server's `rev` equals our `base.rev`**: nobody else changed it. Our copy is written with `rev + 1`.
3. **Otherwise**: a three-way merge of base, ours and the server's (below), written with `rev + 1`.

If more edits arrive while a send is in flight, they're rebased onto the result and sent next. Failed sends retry with exponential backoff and jitter, up to five minutes apart.

The note's order of events comes from the server's `rev` and its commit time (`serverUpdatedAt`). **Device clocks are never used to decide which edit wins.** `updatedAt` is for display only.

## Merging

| What | Rule |
|---|---|
| Title, colour, pinned, archived and other single values | If only one side changed it, that change wins. If both did, the write being applied now wins. |
| Labels, groups, people | Additions and removals from both sides are combined. |
| Checklist items | Merged item by item, by id. Changes to different items both survive. A deleted item stays deleted: deletions are tombstones (`deleted: true`), so an older copy can't bring an item back. |
| Body text | If both sides changed it, the server's version stays and ours is saved as a separate **conflict copy** note, linked by `conflictOf`. Nothing is lost silently. |
| Deleted notes | A deleted note (`deletedAt`) is never brought back by an older edit. Tombstones are purged from the server after 30 days. |

## Receiving

One live query listens for notes where `readers` contains you and `serverUpdatedAt` is at or after the saved cursor. The cursor is the server's own commit time, so receiving doesn't depend on your clock either. A note with unsent local changes is merged rather than overwritten.

## Typing in shared notes

While a shared note is open and you're typing, the app writes `notes/{id}/presence/{uid}` (your first name and a server time, at most every 3 seconds; never note text) and deletes it on close. Others with the note open see "Sam is typing…" in the editor's status line for a few seconds after a fresh stamp arrives (`src/lib/presence.ts`; clocks aren't compared). If someone else's save arrives while you have unsaved edits, it's merged into your open note straight away, unless you both changed the text (then the old "Changed on another device" flow applies). Needs the Firestore rules deployed.

## Losing access

- **Removed from a group or share**: the note leaves your live query, and the device checks whether it can still read it. If not, it's removed locally.
- **Unsent edits to a note you can no longer see**: they're kept as a private copy so your work isn't lost, and the shared note is removed.
- **Catch-up check**: once a day, on manual Refresh, and whenever your account's `aclVersion` changes (it's bumped whenever you lose access to something), the `syncManifest` function returns every note you can read. Anything else is removed from the device.

## Signing out and switching accounts

Signing out deletes that account's database from the device and reloads the app, so no copy survives in memory. If changes haven't synced, you're warned first. If a different account signs in (or the session ends some other way), the previous account's database is deleted the next time the app starts.

Notes made while signed out can be added to an account the first time you sign in on that device.

## Status

| Shown | Meaning |
|---|---|
| Saved on this device | Saved locally, waiting to send |
| Syncing… (n) | Sending changes |
| All changes synced | Everything is on the server |
| Offline | No connection. Edits are kept and sent later |
| Sync error (retrying) | A send failed and will be tried again. Hover for the reason |

Click the status to sync now. Cards with unsent changes show a small dot.

## Tests

- `src/lib/sync/engine.test.ts`: sending, coalescing, retried writes after a lost reply, merging across two devices, conflict copies, checklist tombstones, deleted notes and lost access, against a fake Firestore.
- `shared/merge.test.ts`: the merge rules.
- `tests/rules/firestore.test.ts`: the security rules, against the Firestore emulator (`yarn test:rules`).

## Pictures

Pictures are shrunk on the device (longest side 2048px, WebP) and saved to the `blobs` store straight away, so they show at once and work offline. The note records each picture with `path: null`. Once the note has reached the server, the uploader sends the file to Storage at `notes/{noteId}/{pictureId}` and fills in the path; merges always keep a path that either side has set. Other devices download pictures with `getBlob`, which goes through the Storage security rules (so access ends when sharing does), then keep a local copy. Removing a picture from a note deletes its file on the server once the change is saved. Pictures made while signed out move into your account with your notes.
