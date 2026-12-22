# Security model

## Who can see a note

A note can be read and edited by its owner, people it's shared with directly, and members of its groups (up to 5 groups per note). Only the owner can change who it's shared with, and can only add groups they're a member of. People are added to a group or note only by accepting an invitation sent to their verified email address.

Firestore security rules enforce this on the server:

- **Opening or changing a note** checks access live: the rules look up the note's groups at that moment. Someone removed from a group can't read or write its notes from the moment the change is saved.
- **Listing notes** (what sync uses) is limited by the note's `readers` field: the owner, direct shares and group members. Only Cloud Functions write it, and they recompute it whenever a note's sharing or a group's membership changes, normally within a second or two. During that short window, someone just removed could still receive an update to a note in a list query. They can't open or change it.
- Clients can never change `readers`, the owner or the creation time, must increase `rev` by exactly one, and must stamp the server's time. Notes are never hard-deleted by clients: deletion is a tombstone, purged by a function after 30 days.
- Invitations expire after 14 days, can only be created by the owner of the group or note, and can only be accepted through a Cloud Function that checks the invitee's verified email.

## What can't be taken back

**Data already on a device can't be revoked from it while that device is offline.** If you remove someone from a group, their app removes those notes the next time it connects (immediately, if it's online). Until then, whatever was already downloaded stays readable on their device. This is true of every offline-capable app. For anything you'd never want left on someone else's device, use an encrypted note, and don't share it.

## Your devices

- Each account's notes are stored in their own database on the device, separate from other accounts and from notes made while signed out.
- Signing out removes that account's notes, pending changes and sync state from the device. A device that's signed out some other way (password changed elsewhere, account disabled) removes them the next time the app opens.
- The desktop and Android apps sign in to Google through the system browser. The page at `/auth/native/` only ever sends the Google token back to `127.0.0.1` (desktop) or the app's own `studio.yello.notes://` link (Android), checks a random `state`, and signs the browser straight back out.

## Sensitive notes

There are two levels, and the app labels them plainly.

### Locked: hidden, not encrypted

A locked note's preview is hidden on cards, and opening it needs a PIN (or this device's fingerprint). That's all. The note syncs, is stored and can be read by the API (with `includeLocked`) exactly like a normal note. Use it to keep something out of sight of someone looking over your shoulder.

- The PIN is per device, stored as a salted PBKDF2-SHA256 hash (210,000 rounds).
- Forgot it? When signed in, sign out and back in: that clears the device, PIN included. When signed out, it can simply be reset, since the notes on the device aren't protected anyway.

### Encrypted: only you can read it

An encrypted note's title, text, checklist and links are encrypted on your device before they're saved, so this device's database, Firestore, the API and webhooks only ever see ciphertext. Nobody with access to the server can read them.

- **Keys.** Your account has one random 256-bit data key. It's stored in `users/{uid}/private/keys` only in wrapped (encrypted) form, twice: once with a key derived from your passphrase (PBKDF2-SHA256, 600,000 rounds, random salt), once with a key derived from your recovery key (128 random bits, HKDF). Both use AES-256-GCM. The security rules let you rewrap the key file (new passphrase, new recovery key) but never replace it with a different key or delete it, so a mistake on another device can't lock you out.
- **Notes.** AES-256-GCM with a fresh random 96-bit IV for every save. The note's ID and format version are bound in as additional data, so a ciphertext can't be moved to another note or altered without detection.
- **Unlocking.** The data key exists only in memory while unlocked, and is wiped when you lock, after the auto-lock time without activity (Settings → Security, 5 minutes by default) and when the app has been in the background for 30 seconds. Locking saves and closes an open sensitive note first.
- **Fingerprint unlock (optional).** A WebAuthn platform credential on this device. Where the browser supports the PRF extension, it wraps a device-only copy of the data key; elsewhere it only opens locked notes. It isn't offered in the desktop app's webview.
- **Fingerprint unlock in the Android app.** Native, not WebAuthn. `BiometricVaultPlugin.kt` makes an AES-256-GCM key in the Android Keystore (StrongBox where the phone has it) that needs a strong biometric scan for every use and is discarded if fingerprints or faces are added. The data key (or a random token when encrypted notes weren't unlocked at set-up, which then only opens locked notes) is encrypted with it and only that ciphertext is stored, so the scan is enforced by the secure hardware, not just by the page. Passphrase and recovery key always still work. A rooted or compromised phone is outside what this protects against.
- **Editing.** Changes made at the same time on two devices are merged on the decrypted text when you save. The server only sees the ciphertext, so if two devices save at exactly the same moment, the later save wins.
- **Limits.** Encrypted notes can't be searched, read or changed by the API, or opened by people you share with. Labels, colour, pin, dates and sharing stay readable, so the app can sort and sync them. Pictures aren't encrypted, so a note with pictures can't be encrypted.
- **If you lose both your passphrase and your recovery key, encrypted notes can't be recovered by anyone.**

## Link previews

Link previews are fetched by the `unfurl` Cloud Function, never by other people's devices, so the page sees Google's servers rather than you. It needs an account, is rate limited per person (best effort), and caches results for 7 days. To stop it being used to reach private networks, it only fetches `http`/`https` on standard ports, refuses links with credentials, resolves the host and refuses any private, loopback, link-local or reserved address, connects to the address it checked (so DNS can't change in between), re-checks every redirect (5 at most), and stops after 2 MB or 8 seconds. Encrypted notes never ask for previews, since that would send the link to the server.

## AI agents

Agents reach notes only through the MCP server (docs/MCP.md), with a token that was made with "Allow AI agents". Encrypted notes and cards are never reachable. Locked and shared notes need the token to allow them, a label limit is checked before and after every change, and every change is logged to `users/{uid}/agentLog`, which no client can read.

## Reporting a problem

Open a private security advisory on the GitHub repository.
