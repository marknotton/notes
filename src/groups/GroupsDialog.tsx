import { useState } from "react"
import type { User } from "firebase/auth"
import { Modal, type useDialogs } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconPlus, IconTrash, IconUsers, IconX } from "../icons"
import { createGroup, deleteGroup, handOver, removeMember, renameGroup, revokeInvite, type Group, type Invite } from "./data"
import { InviteBox } from "./InviteBox"

// ── Manage groups ─────────────────────────────────────────────────────────────
// A group is a set of people. Tag a note with a group and everyone in it can
// see and edit it. Only the owner adds or removes people.

interface Props { user: User, groups: Group[], outgoing: Invite[], dialogs: ReturnType<typeof useDialogs>, onClose: () => void }

export function GroupsDialog({ user, groups, outgoing, dialogs, onClose }: Props) {
  const [selected, setSelected] = useState<string | null>(groups[0]?.id ?? null)
  const group = groups.find((g) => g.id === selected) ?? null
  const fail = (e: unknown) => toast(e instanceof Error && /permission/i.test(e.message) ? "You're not allowed to do that" : "Something went wrong. Are you online?", { kind: "error" })

  const add = async () => {
    const name = await dialogs.prompt({ title: "New group", hint: "For example Family or Book club.", confirmLabel: "Create group" })
    if (name) createGroup(user, name).then(setSelected, fail)
  }

  return (
    <Modal onCancel={onClose} wide>
      <div className="settings">
        <div className="settings__head">
          <h2 className="modal__title">Groups</h2>
          <button className="btn btn--icon" aria-label="Close" onClick={onClose}><IconX /></button>
        </div>
        <p className="text-2 groups__intro">
          A group is a set of people you share notes with. Put a note in a group and everyone in it can read and edit that note. Notes can be in up to five groups, and you can still use labels on them as usual. Groups are for sharing: if it's only for you, use a label instead.
        </p>
        <div className="groups">
          <nav className="groups__list">
            {groups.map((g) => (
              <button key={g.id} className={`nav${g.id === selected ? " is-active" : ""}`} onClick={() => setSelected(g.id)}>
                <IconUsers /><span className="nav__label">{g.name}</span><span className="nav__count">{g.memberUids.length}</span>
              </button>
            ))}
            <button className="btn btn--ghost btn--sm" onClick={() => void add()}><IconPlus /> New group</button>
          </nav>
          <section className="groups__detail">
            {!group ? (
              <div className="empty">
                <div className="empty__art"><IconUsers /></div>
                <h2>No groups yet</h2>
                <p>Make a group for people you share notes with often, such as family or a book club. Invite them by email, then add notes from a note's settings, or select several notes on the board and use the group button.</p>
                <p className="text-3">On your own? You don't need groups. Labels do the organising.</p>
                <button className="btn btn--primary" onClick={() => void add()}><IconPlus /> Create a group</button>
              </div>
            ) : (
              <GroupDetail key={group.id} user={user} group={group} outgoing={outgoing.filter((i) => i.type === "group" && i.targetId === group.id)} dialogs={dialogs} fail={fail}
                onGone={() => setSelected(null)} />
            )}
          </section>
        </div>
      </div>
    </Modal>
  )
}

function GroupDetail({ user, group: g, outgoing, dialogs, fail, onGone }: { user: User, group: Group, outgoing: Invite[], dialogs: ReturnType<typeof useDialogs>, fail: (e: unknown) => void, onGone: () => void }) {
  const owner = g.ownerUid === user.uid
  const name = (uid: string) => g.members[uid]?.name || g.members[uid]?.email || "Someone"

  const rename = async () => {
    const next = await dialogs.prompt({ title: "Rename group", initial: g.name })
    if (next) renameGroup(g.id, next).catch(fail)
  }
  const remove = async (uid: string) => {
    const ok = await dialogs.confirm({ title: `Remove ${name(uid)}?`, body: `They'll lose access to notes in ${g.name} straight away. Notes they own stay theirs.`, confirmLabel: "Remove", danger: true })
    if (ok) removeMember(g.id, uid).catch(fail)
  }
  const leave = async () => {
    const ok = await dialogs.confirm({ title: `Leave ${g.name}?`, body: "You'll lose access to other people's notes in this group. Your own notes stay yours, without the group.", confirmLabel: "Leave group", danger: true })
    if (ok) removeMember(g.id, user.uid).then(onGone, fail)
  }
  const destroy = async () => {
    const ok = await dialogs.confirm({ title: `Delete ${g.name}?`, body: "Notes in this group stay with the people who own them, but nobody else can see them through this group any more.", confirmLabel: "Delete group", danger: true })
    if (ok) deleteGroup(g.id).then(onGone, fail)
  }
  const transfer = async (uid: string) => {
    const ok = await dialogs.confirm({ title: `Make ${name(uid)} the owner?`, body: "They'll be able to add and remove people, and you won't.", confirmLabel: "Hand over" })
    if (ok) handOver(g.id, uid).catch(fail)
  }

  return (
    <div className="stack">
      <div className="row">
        <h3 className="groups__name">{g.name}</h3>
        <span className="spacer" />
        {owner && <button className="btn btn--sm btn--secondary" onClick={() => void rename()}>Rename</button>}
      </div>

      <div className="panel__label">People</div>
      <ul className="people">
        {g.memberUids.map((uid) => (
          <li key={uid} className="people__row">
            <span className="avatar avatar--sm">{g.members[uid]?.photoURL ? <img src={g.members[uid].photoURL!} alt="" referrerPolicy="no-referrer" /> : name(uid).slice(0, 1).toUpperCase()}</span>
            <span className="people__name">{name(uid)}{uid === user.uid && " (you)"}<span className="text-3">{g.members[uid]?.email}</span></span>
            {uid === g.ownerUid && <span className="pill">Owner</span>}
            {owner && uid !== user.uid && <>
              <button className="btn btn--ghost btn--sm" onClick={() => void transfer(uid)}>Make owner</button>
              <button className="btn btn--icon btn--sm" aria-label={`Remove ${name(uid)}`} title="Remove" onClick={() => void remove(uid)}><IconX /></button>
            </>}
          </li>
        ))}
        {outgoing.map((i) => (
          <li key={i.id} className="people__row people__row--pending">
            <span className="avatar avatar--sm">?</span>
            <span className="people__name">{i.emailLower}<span className="text-3">Invited, waiting for them to accept</span></span>
            <button className="btn btn--ghost btn--sm" onClick={() => revokeInvite(i.id).catch(fail)}>Withdraw</button>
          </li>
        ))}
      </ul>

      {owner && <><div className="panel__label">Invite someone</div><InviteBox user={user} type="group" targetId={g.id} what={`the ${g.name} group`} /></>}

      <div className="row groups__actions">
        {owner
          ? <button className="btn btn--danger btn--sm" onClick={() => void destroy()}><IconTrash /> Delete group</button>
          : <button className="btn btn--secondary btn--sm" onClick={() => void leave()}>Leave group</button>}
        {owner && g.memberUids.length > 1 && <span className="text-3">To leave, make someone else the owner first.</span>}
      </div>
    </div>
  )
}
