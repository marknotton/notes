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

## Reporting a problem

Open a private security advisory on the GitHub repository.
