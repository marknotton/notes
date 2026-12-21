# Groups

Groups are for sharing. Labels are for organising. They sit side by side and a note can use both.

## What a group is

A group is a named set of people (`groups/{id}`: `ownerUid`, `memberUids`, `members`). Anyone signed in can make one and becomes its owner. The owner invites people by email (an invitation lasts two weeks and is accepted through `respondInvite`, which checks the invitee's verified email), removes people, renames, hands over ownership, or deletes the group. Anyone else can leave. An owner with other members must hand over before leaving.

## How notes get into a group

A note carries `groupIds` (up to `MAX_GROUPS_PER_NOTE`, which is 5). Everyone in any of those groups can read and edit the note. Only the note's owner changes `groupIds`, and only to groups they belong to (enforced in `firestore.rules`). Cloud Functions then keep the note's `readers` list in step (`onGroupWritten`, `readers.ts`), so access is added and removed on the server, not just hidden in the app.

Where to do it in the app:

- Note settings > **Groups and sharing** > Add to a group (opens the share dialog, tick as many groups as you like).
- The people icon in the editor footer opens the same dialog.
- Select several notes on the board, then the people icon in the selection bar. Tap a group to add them all, tap it again to take them out. Notes that aren't yours, are encrypted or are already in five groups are skipped, and the toast says so.
- Write a new note while looking at a group's page and it starts in that group.

## Questions

**Can a note be in more than one group?** Yes, up to five. A note can also have any number of labels.

**Can a note be in a group and have labels?** Yes. Labels are personal (their looks are per account) and are never shared with a group. Someone else who sees the note in a group does not see your labels.

**What happens when someone leaves or is removed?** They lose access straight away. Notes they own stay theirs and lose that group tag (`untagLeavers`). Deleting a group does the same for everyone and removes pending invitations.

**Encrypted notes** can't be shared.

**Does a solo user need groups?** No. With one person, a group is just a label with extra steps. Use labels. Groups only become useful when someone else joins, either as a group member or by being invited to a single note from its share dialog.

## In the app

- The sidebar has a **Groups** section (signed in only). Each group shows its member count and opens that group's notes (`view.kind === "group"`). The pencil beside the heading opens the Groups dialog. "All shared" shows every note shared with or by you.
- A group's page shows how many people are in it and a People button for managing them.
- The Groups dialog starts with a plain explanation and, when there are none, an empty state that says labels are enough if you're on your own.

Not verified against real Firestore from the cloud sandbox: sharing needs sign-in.
