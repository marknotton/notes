# Note history

Every note keeps earlier versions in `notes/{id}/history/{entryId}`. People can browse them (footer button **Version history**, or Note settings), see who made each change, and put one back. Pure rules are in `shared/noteHistory.ts`.

## What a version is

The note's **content** at the end of a burst of edits: type, title, text, list, links, card details (or the cipher, for an encrypted note). Colour, pins, labels, archive, reminders and sharing are not versioned.

- **Bursts.** Edits by the same author (a person in the apps, or one agent token) inside the same 10-minute window write the **same** entry, overwriting it as they go. The id is `<bucket>-<actor>-<uid>`, so no read-before-write is needed to find it. A new author or a new window starts a new entry. Cost is about one extra small write per sync, not one per keystroke.
- **Fields.** `fields` lists what changed in the burst (`title`, `body`, `items`, ...). `kind` is `edit`, `created` or `restore-point`.
- **Who.** `by` is the account, `name` is the person's name or the agent's **token name** (the identity), `via` is `app`, `mcp` or `api`, `client` is what an MCP client calls itself (a label only). The note also gets `updatedVia` (the agent's name, cleared by any edit in the apps), which is what the card footer reads.
- **Retention.** Entries carry `expireAt` (180 days after the last edit). **Turn on a Firestore TTL policy for `history.expireAt` (collection group)** or they are kept for ever. Deleting a note for good (tombstone or purge) deletes its history in `onNoteWritten`. The owner can also clear history in the dialog.
- **Size.** A version over 700 KB is skipped, so history can never push a note over Firestore's limit. The dialog shows the newest 100.

## Who writes

- **Apps:** `SyncEngine` saves the entry *after* a successful send (`recordEdit` in `src/lib/noteHistory.ts`). It is a separate best-effort write on purpose: if the rules aren't deployed yet, or the connection drops, the note has still synced and only the entry is lost.
- **API and MCP:** `changeNote`/`createNote` (`functions/src/api/writes.ts`) write the entry in the **same transaction** as the change, via `functions/src/api/history.ts`. MCP passes the token name and client name through `WriteHooks.actor`; the plain REST API uses the token name.
- **Security rules:** anyone who can open the note reads its history. A client may only write `<bucket>-app-<its own uid>` with `via: "app"` and `by` its own uid, so nobody can edit another person's entry or pose as an agent. Only the note's owner can delete.

## Encrypted notes

A version of an encrypted note holds only the cipher (the plain fields are blank), so history stays encrypted. Reading or restoring one needs the vault unlocked and the same key. When a note is encrypted, readable versions from before are deleted (best effort, owner only) and the dialog never lists them for an encrypted note. Restoring an encrypted version goes through the normal editor save, so it is re-sealed by `Vault.save`.

## Restoring

`restorePatch` puts the old content into the open note's draft, so it is an ordinary edit (syncs, merges, and appears in history). Before that, `saveRestorePoint` keeps the note as it is now under its own id, so a restore can be undone. List items still on the note keep their ids, deleted ones return with new ids (a tombstone wins when devices merge), items the version didn't have become tombstones. A plain version can't be put on a note that has since been encrypted, or the reverse.

## Gaps

- Notes that existed before this shipped have no earlier versions: history begins at their next edit.
- Agents can't read history yet (no MCP tool). Backups don't include it.
- Someone added to a shared note can see versions from before they joined.
- Edits made offline are recorded when they sync, under the time of that send.
