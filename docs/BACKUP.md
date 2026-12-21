# Backup and restore

Settings › Backup and restore makes one file with everything and puts it back. It works signed out, offline and on a phone. It exists so testing can't cost you real notes: back up before you try something risky.

## What's in a backup

By default one JSON file (`notes-backup-2026-12-21-1400.json`): the `backup.json` content below, plus a `blobData` object with every picture as base64 text. That makes pictures about a third bigger. The other choice, "Pictures as separate files", is a zip (`….zip`) holding:

- `backup.json`: every note on this device, including the bin and the archive, with every field (text, checklist items with reminders, colours, backgrounds, pinned width, label-only, outline settings, picture shape and fit settings, picture framing, included notes by id, bank card details, links, labels). Also the label list, each label's look (icon, colour, background including your own picture, and its cards and pictures settings, under `extensions.labelStyles`), the settings from this device, the names of groups, and a report of anything that couldn't be included.
- `blobs/<id>`: the picture files, one per picture. Pictures that aren't on this device are downloaded from Storage while backing up.
- `README.txt`

You can open the zip with any unzip tool and read the JSON, so your notes aren't locked into this app.

Each note carries a SHA-256 checksum, and each picture too. Import checks them and refuses a note that doesn't match instead of importing damage.

**Not in a backup:** API tokens and webhooks, PINs, passphrases, recovery keys, sign-in details, the sync queue, and your email or account id. Sharing (who a note is shared with, and groups) is recorded but can't be restored; see below. Notes you deleted for good are skipped (they carry no content).

If something can't be read (a picture that isn't on the device and can't be downloaded, an encrypted note that couldn't be opened for a readable export), it is listed on screen after the backup and inside `backup.json` under `problems`. Nothing is dropped quietly.

## Why pictures travel too (the "blobs")

A note's text and settings are one thing; the picture files it shows are stored separately, as files in this device's database (and in cloud storage when signed in). The note only points at them. A backup of just the text would restore notes with empty picture frames, so the files go in too: inside the JSON as base64, or as `blobs/<id>` files in the zip. Import accepts either format, and a password-protected file can wrap either.

## Restoring

Choose the file. Notes reads and checks it, then shows what would happen before changing anything.

| Mode | What it does |
| --- | --- |
| **Merge** (default) | Matches notes by id. Adds what's missing. If a note is on both, the newer one (by `updatedAt`) wins: a newer backup version replaces this device's, a newer local version is kept. Importing the same file twice changes nothing. |
| **Restore as copies** | Adds every note under a new id and leaves everything else alone. The new ids come from the backup's date and the old id, so a repeat doesn't duplicate. Included notes and inline pictures are pointed at the copies. |
| **Replace all** | Makes this device match the backup. Notes that aren't in it are deleted for good (other devices follow). Asks twice, makes you type REPLACE, and by default saves a backup of this device first. |

A note you purged after the backup was made comes back as a copy (the purge is a marker that other devices must obey, so the original id can't be reused).

Notes keep their original edit dates. They become yours: the owner is the account you're importing into, and sharing and groups are cleared. Pictures are saved on the device and uploaded again by the normal uploader once the note has synced. Settings are restored if you leave "Restore settings too" on.

## Encrypted notes

- **Default: sealed.** Encrypted notes (and bank cards, which are encrypted notes) go into the file as ciphertext, exactly as stored. Nothing readable is written. Restoring them needs no unlock. Reading them afterwards needs the passphrase or recovery key from the account that encrypted them. If you import into an account with a different key, Notes warns you first.
- **Optional: readable.** "Write encrypted notes as readable text" needs encrypted notes unlocked, and shows a danger warning. Those notes are written as plain text with `"exportedDecrypted": true` (their `sensitivity` stays `"encrypted"`). On import they're encrypted again with the current account's key, which means encrypted notes must be set up and unlocked. If they aren't, those notes are **not** imported (never saved as readable) and are listed. Turning this on switches the password option on, because a password is the safer way.
- **Locked (PIN) notes** are only hidden, not encrypted, so they're exported like any other note and flagged in the counts.
- If a note can't be opened for a readable export, it's kept sealed and reported.
- A sealed note is bound to its id. Restoring one as a copy therefore needs the vault unlocked, so it can be opened and sealed again under the new id.

## Password-protected files

Turn on "Protect the file with a password" and the whole zip is wrapped as `notes-backup-….notesbackup`: AES-256-GCM in 4 MB chunks, key from your password with PBKDF2-SHA256 (600,000 rounds). WebCrypto has no Argon2. Each chunk is tied to its position and to being last, so edits, reordering and truncation are all caught. Forget the password and the file can't be opened, by anyone. It is not your account password and isn't stored anywhere.

## Format

`backup.json` (the JSON file is the same object plus `blobData`) is described by `shared/backup.ts` (types, the zod schema, checksums and the import planner, all pure and tested in `shared/backup.test.ts`). `formatVersion` is 1. Readers ignore fields they don't know, so new optional fields don't break old apps; raise the version only for a change old readers can't cope with. Features that keep their own data (label themes and icons, say) register with `registerBackupExtension` in `src/lib/backup/extensions.ts` and their data travels in `extensions` under their key. Label looks register this way (`src/lib/backup/labelStyles.ts`). They merge back label by label, newest edit winning, and a missing background picture is reported. Label names themselves are plain text on notes, which the notes already carry.

Code: `src/lib/backup/` (`zip.ts`, `container.ts`, `export.ts`, `import.ts`), UI in `src/backup/BackupPanel.tsx`, saving a file in `saveFile` in `src/lib/platform.ts`.

Limits: up to 4 GB and about 65,000 files per backup (no zip64). Big libraries are read, checked and written one note or picture at a time, yielding to the page between them, but a very large backup still takes a while and uses memory for the picture being handled.

## What can still be lost

- Pictures that were never uploaded and are no longer on any device, or that can't be downloaded while backing up. They're listed in the report.
- Sharing: who a note was shared with and group membership. Re-share after restoring.
- Anything made after the backup. Back up often; Settings shows when you last did.
- A backup you lose, or a password-protected one whose password you forget.
- Desktop and Android apps: saving and picking the file hasn't been tried on a real device yet. The web app is the verified path.
