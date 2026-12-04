import { useEffect, useState } from "react"
import type { User } from "firebase/auth"
import {
  addDoc, collection, deleteDoc, deleteField, doc, onSnapshot, query, serverTimestamp, setDoc, Timestamp, updateDoc, where, arrayRemove
} from "firebase/firestore"
import type { Person } from "../../shared/model"
import { call, firebase } from "../lib/firebase"
import { WEB_URL } from "../lib/platform"

// ── Groups and invitations (client side) ──────────────────────────────────────
// Groups are read live from Firestore (they're small). Security rules decide
// what each person can do; Cloud Functions keep notes' readers in step.

export interface Group {
  id: string
  name: string
  ownerUid: string
  memberUids: string[]
  members: Record<string, Person>
}

export interface Invite {
  id: string
  emailLower: string
  type: "group" | "note"
  targetId: string
  inviterUid: string
  status: "pending" | "accepted" | "declined" | "revoked"
  expiresAt: Timestamp
  inviterName?: string
  targetName?: string
}

/** Invitations last two weeks. 13 days on the client, so a fast device clock can't break the 14-day rule */
const INVITE_DAYS = 13

export const me = (u: User): Person => ({ name: u.displayName || (u.email ?? "").split("@")[0], email: u.email ?? "", photoURL: u.photoURL })

export function useGroups(user: User | null) {
  const [groups, setGroups] = useState<Group[]>([])
  const [incoming, setIncoming] = useState<Invite[]>([])
  const [outgoing, setOutgoing] = useState<Invite[]>([])
  const uid = user?.uid
  const email = user?.emailVerified ? user.email?.toLowerCase() : undefined

  useEffect(() => {
    setGroups([]); setOutgoing([])
    if (!uid) return
    const { db } = firebase()
    const offs = [
      onSnapshot(query(collection(db, "groups"), where("memberUids", "array-contains", uid)),
        (s) => setGroups(s.docs.map((d) => ({ id: d.id, members: {}, ...d.data() }) as Group).sort((a, b) => a.name.localeCompare(b.name))), () => {}),
      onSnapshot(query(collection(db, "invites"), where("inviterUid", "==", uid), where("status", "==", "pending")),
        (s) => setOutgoing(s.docs.map((d) => ({ id: d.id, ...d.data() }) as Invite)), () => {})
    ]
    return () => offs.forEach((f) => f())
  }, [uid])

  useEffect(() => {
    setIncoming([])
    if (!email) return
    return onSnapshot(query(collection(firebase().db, "invites"), where("emailLower", "==", email), where("status", "==", "pending")),
      (s) => setIncoming(s.docs.map((d) => ({ id: d.id, ...d.data() }) as Invite).filter((i) => i.expiresAt.toMillis() > Date.now())), () => {})
  }, [email])

  return { groups, incoming, outgoing }
}

// ── Actions ──

export async function createGroup(user: User, name: string) {
  const ref = doc(collection(firebase().db, "groups"))
  await setDoc(ref, { name: name.trim().slice(0, 60), ownerUid: user.uid, memberUids: [user.uid], members: { [user.uid]: me(user) }, createdAt: serverTimestamp() })
  return ref.id
}

export const renameGroup = (id: string, name: string) => updateDoc(doc(firebase().db, "groups", id), { name: name.trim().slice(0, 60) })
export const deleteGroup = (id: string) => deleteDoc(doc(firebase().db, "groups", id))
export const handOver = (id: string, uid: string) => updateDoc(doc(firebase().db, "groups", id), { ownerUid: uid })

/** Removes someone (the owner), or yourself (leaving) */
export const removeMember = (id: string, uid: string) =>
  updateDoc(doc(firebase().db, "groups", id), { memberUids: arrayRemove(uid), [`members.${uid}`]: deleteField() })

export const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.trim())

export async function sendInvite(user: User, type: Invite["type"], targetId: string, email: string) {
  const ref = await addDoc(collection(firebase().db, "invites"), {
    emailLower: email.trim().toLowerCase(), type, targetId, inviterUid: user.uid, status: "pending",
    createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + INVITE_DAYS * 86_400_000)
  })
  return ref.id
}

export const revokeInvite = (id: string) => updateDoc(doc(firebase().db, "invites", id), { status: "revoked" })

export const respondInvite = (inviteId: string, accept: boolean) =>
  call<{ inviteId: string, accept: boolean }, { ok: true, type: string, targetId: string }>("respondInvite", { inviteId, accept })

export const inviteLink = (id: string) => `${WEB_URL}/invite/?id=${encodeURIComponent(id)}`

export function inviteMailto(email: string, id: string, what: string, from: string) {
  const subject = `${from} invited you to ${what} on Notes`
  const body = `Hi,\n\n${from} has invited you to ${what} on Notes.\n\nOpen this link and sign in with this email address (${email}) to accept:\n${inviteLink(id)}\n\nThe invitation expires in two weeks.`
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
