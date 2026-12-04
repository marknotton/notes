import { useSyncExternalStore } from "react"
import type { User } from "firebase/auth"
import { Modal, type useDialogs } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconCheck, IconUsers, IconX } from "../icons"
import { MAX_GROUPS_PER_NOTE } from "../../shared/model"
import type { NoteStore } from "../lib/store/noteStore"
import { revokeInvite, type Group, type Invite } from "./data"
import { InviteBox } from "./InviteBox"

// ── Share one note ────────────────────────────────────────────────────────────
// With groups (everyone in the group) and with individual people (by
// invitation). Only the note's owner changes who it's shared with.

interface Props {
  user: User
  store: NoteStore
  noteId: string
  groups: Group[]
  outgoing: Invite[]
  dialogs: ReturnType<typeof useDialogs>
  onClose: () => void
  onManageGroups: () => void
}

export function ShareDialog({ user, store, noteId, groups, outgoing, dialogs, onClose, onManageGroups }: Props) {
  useSyncExternalStore(store.subscribe, store.getSnapshot)
  const note = store.get(noteId)
  if (!note) return null
  const owner = !note.ownerUid || note.ownerUid === user.uid
  const pendingHere = outgoing.filter((i) => i.type === "note" && i.targetId === note.id)

  const toggleGroup = (id: string) => {
    const on = note.groupIds.includes(id)
    if (!on && note.groupIds.length >= MAX_GROUPS_PER_NOTE) return toast(`A note can be in up to ${MAX_GROUPS_PER_NOTE} groups`, { kind: "error" })
    void store.update(note.id, { groupIds: on ? note.groupIds.filter((g) => g !== id) : [...note.groupIds, id] })
  }
  const removePerson = async (uid: string) => {
    const who = note.people[uid]?.name ?? "this person"
    const ok = await dialogs.confirm({ title: `Stop sharing with ${who}?`, body: "They'll lose access the next time their device syncs.", confirmLabel: "Stop sharing", danger: true })
    if (ok) void store.update(note.id, { sharedWith: note.sharedWith.filter((u) => u !== uid) })
  }

  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? "A group you're not in"
  const visibleGroups = owner ? groups : groups.filter((g) => note.groupIds.includes(g.id))

  return (
    <Modal onCancel={onClose}>
      <div className="stack share">
        <div className="row">
          <h2 className="modal__title">Share “{note.title || "Untitled note"}”</h2>
          <span className="spacer" />
          <button className="btn btn--icon" aria-label="Close" onClick={onClose}><IconX /></button>
        </div>
        {!owner && <p className="text-3">Only the person who made this note can change who it's shared with.</p>}

        <div className="panel__label">Groups</div>
        {visibleGroups.length === 0 && !owner && note.groupIds.map((id) => <div key={id} className="text-2">{groupName(id)}</div>)}
        <div className="picker__list">
          {visibleGroups.map((g) => {
            const on = note.groupIds.includes(g.id)
            return (
              <button key={g.id} className="menu__item" disabled={!owner} aria-pressed={on} onClick={() => toggleGroup(g.id)}>
                <IconUsers /> <span className="nav__label">{g.name}</span> <span className="text-3">{g.memberUids.length} {g.memberUids.length === 1 ? "person" : "people"}</span>
                {on && <IconCheck />}
              </button>
            )
          })}
        </div>
        {owner && <button className="btn btn--ghost btn--sm share__manage" onClick={onManageGroups}>{groups.length ? "Manage groups" : "Create a group"}</button>}

        <div className="panel__label">People</div>
        <ul className="people">
          {note.sharedWith.map((uid) => (
            <li key={uid} className="people__row">
              <span className="avatar avatar--sm">{(note.people[uid]?.name ?? "?").slice(0, 1).toUpperCase()}</span>
              <span className="people__name">{note.people[uid]?.name ?? "Someone"}<span className="text-3">{note.people[uid]?.email}</span></span>
              {owner && <button className="btn btn--icon btn--sm" aria-label="Stop sharing" title="Stop sharing" onClick={() => void removePerson(uid)}><IconX /></button>}
            </li>
          ))}
          {pendingHere.map((i) => (
            <li key={i.id} className="people__row people__row--pending">
              <span className="avatar avatar--sm">?</span>
              <span className="people__name">{i.emailLower}<span className="text-3">Invited, waiting for them to accept</span></span>
              <button className="btn btn--ghost btn--sm" onClick={() => void revokeInvite(i.id)}>Withdraw</button>
            </li>
          ))}
          {!note.sharedWith.length && !pendingHere.length && <li className="text-3">Not shared with anyone individually.</li>}
        </ul>
        {owner && <InviteBox user={user} type="note" targetId={note.id} what={`a note${note.title ? ` (“${note.title}”)` : ""}`}
          disabledReason={note.rev === 0 ? "This note hasn't synced yet. Once it has, you can invite people to it." : undefined} />}
      </div>
    </Modal>
  )
}
