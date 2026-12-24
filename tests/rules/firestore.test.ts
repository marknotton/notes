import { readFileSync } from "node:fs"
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest"
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing"
import { doc, getDoc, getDocs, collection, query, where, setDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp } from "firebase/firestore"

// Runs against the Firestore emulator: yarn test:rules

let env: RulesTestEnvironment
const MARK = "mark", LIZZIE = "lizzie", SAM = "sam"

const note = (id: string, extra: Record<string, unknown> = {}) => ({
  ownerUid: MARK, readers: [MARK], sharedWith: [], groupIds: [], rev: 1, title: id, createdAt: 1,
  serverUpdatedAt: Timestamp.now(), ...extra
})

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-notes-rules",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 }
  })
})
afterAll(async () => { await env.cleanup() })

beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, "groups/family"), { name: "Family", ownerUid: MARK, memberUids: [MARK, LIZZIE], members: {} })
    await setDoc(doc(db, "groups/work"), { name: "Work", ownerUid: MARK, memberUids: [MARK], members: {} })
    await setDoc(doc(db, "notes/shopping"), note("shopping", { groupIds: ["family"], readers: [LIZZIE, MARK] }))
    await setDoc(doc(db, "notes/roadmap"), note("roadmap", { groupIds: ["work"] }))
    await setDoc(doc(db, "notes/private"), note("private"))
  })
})

const as = (uid: string, token: Record<string, unknown> = {}) => env.authenticatedContext(uid, token).firestore()

describe("notes", () => {
  it("Lizzie sees Family notes but not Work or private ones", async () => {
    const db = as(LIZZIE)
    await assertSucceeds(getDoc(doc(db, "notes/shopping")))
    await assertFails(getDoc(doc(db, "notes/roadmap")))
    await assertFails(getDoc(doc(db, "notes/private")))
    await assertSucceeds(getDocs(query(collection(db, "notes"), where("readers", "array-contains", LIZZIE))))
    await assertFails(getDocs(collection(db, "notes")))
  })

  it("strangers see nothing, signed out sees nothing", async () => {
    await assertFails(getDoc(doc(as(SAM), "notes/shopping")))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "notes/shopping")))
  })

  it("access ends the moment someone leaves the group, even before readers catch up", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), "groups/family"), { memberUids: [MARK] })
    })
    const db = as(LIZZIE)
    await assertFails(getDoc(doc(db, "notes/shopping")))
    await assertFails(updateDoc(doc(db, "notes/shopping"), { title: "x", rev: 2, serverUpdatedAt: serverTimestamp() }))
  })

  it("group members can edit content with the next rev and server time", async () => {
    const db = as(LIZZIE)
    await assertSucceeds(updateDoc(doc(db, "notes/shopping"), { title: "Milk", rev: 2, serverUpdatedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, "notes/shopping"), { title: "Eggs", rev: 5, serverUpdatedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, "notes/shopping"), { title: "Eggs", rev: 2, serverUpdatedAt: Timestamp.fromMillis(1) }))
  })

  it("nobody but functions can change readers, owner or createdAt", async () => {
    const db = as(MARK)
    for (const change of [{ readers: [MARK, SAM] }, { ownerUid: SAM }, { createdAt: 5 }, { people: { [SAM]: { name: "Sam" } } }]) {
      await assertFails(updateDoc(doc(db, "notes/private"), { ...change, rev: 2, serverUpdatedAt: serverTimestamp() }))
    }
  })

  it("only the owner changes sharing, and only to groups they're in", async () => {
    await assertFails(updateDoc(doc(as(LIZZIE), "notes/shopping"), { groupIds: [], rev: 2, serverUpdatedAt: serverTimestamp() }))
    await assertSucceeds(updateDoc(doc(as(MARK), "notes/private"), { groupIds: ["family"], rev: 2, serverUpdatedAt: serverTimestamp() }))
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "groups/sams"), { name: "Sam's", ownerUid: SAM, memberUids: [SAM], members: {} })
    })
    await assertFails(updateDoc(doc(as(MARK), "notes/roadmap"), { groupIds: ["work", "sams"], rev: 2, serverUpdatedAt: serverTimestamp() }))
  })

  it("owners can remove people but not add them directly", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), "notes/private"), { sharedWith: [LIZZIE], readers: [LIZZIE, MARK] })
    })
    const db = as(MARK)
    await assertFails(updateDoc(doc(db, "notes/private"), { sharedWith: [LIZZIE, SAM], rev: 2, serverUpdatedAt: serverTimestamp() }))
    await assertSucceeds(updateDoc(doc(db, "notes/private"), { sharedWith: [], rev: 2, serverUpdatedAt: serverTimestamp() }))
  })

  it("creating: owned by you, readable only by you, rev 1, groups you're in", async () => {
    const db = as(LIZZIE)
    const fresh = { ownerUid: LIZZIE, readers: [LIZZIE], sharedWith: [], groupIds: [], rev: 1, createdAt: 1, serverUpdatedAt: serverTimestamp() }
    await assertSucceeds(setDoc(doc(db, "notes/a"), fresh))
    await assertSucceeds(setDoc(doc(db, "notes/b"), { ...fresh, groupIds: ["family"] }))
    await assertFails(setDoc(doc(db, "notes/c"), { ...fresh, groupIds: ["work"] }))
    await assertFails(setDoc(doc(db, "notes/d"), { ...fresh, readers: [LIZZIE, SAM] }))
    await assertFails(setDoc(doc(db, "notes/e"), { ...fresh, ownerUid: MARK }))
    await assertFails(setDoc(doc(db, "notes/f"), { ...fresh, groupIds: ["family", "family", "family", "family", "family", "family"] }))
  })

  it("a missing note reads as missing, and nothing is hard-deleted", async () => {
    await assertSucceeds(getDoc(doc(as(SAM), "notes/nope")))
    await assertFails(deleteDoc(doc(as(MARK), "notes/private")))
  })
})

describe("groups", () => {
  it("members read, outsiders don't", async () => {
    await assertSucceeds(getDoc(doc(as(LIZZIE), "groups/family")))
    await assertFails(getDoc(doc(as(LIZZIE), "groups/work")))
  })

  it("only the owner removes members; nobody adds themselves", async () => {
    await assertFails(updateDoc(doc(as(SAM), "groups/family"), { memberUids: [MARK, LIZZIE, SAM] }))
    await assertFails(updateDoc(doc(as(MARK), "groups/family"), { memberUids: [MARK, LIZZIE, SAM] }))
    await assertSucceeds(updateDoc(doc(as(MARK), "groups/family"), { memberUids: [MARK] }))
  })

  it("members can leave, owners must hand over first", async () => {
    await assertSucceeds(updateDoc(doc(as(LIZZIE), "groups/family"), { memberUids: [MARK] }))
    await assertFails(updateDoc(doc(as(MARK), "groups/work"), { memberUids: [] }))
  })

  it("owners hand over to members only, and delete", async () => {
    await assertFails(updateDoc(doc(as(MARK), "groups/family"), { ownerUid: SAM }))
    await assertSucceeds(updateDoc(doc(as(MARK), "groups/family"), { ownerUid: LIZZIE }))
    await assertFails(deleteDoc(doc(as(MARK), "groups/family")))
    await assertSucceeds(deleteDoc(doc(as(LIZZIE), "groups/family")))
  })

  it("creating starts with just you", async () => {
    await assertSucceeds(setDoc(doc(as(SAM), "groups/new"), { name: "Book club", ownerUid: SAM, memberUids: [SAM], members: { [SAM]: { name: "Sam" } } }))
    await assertFails(setDoc(doc(as(SAM), "groups/new2"), { name: "Sneaky", ownerUid: SAM, memberUids: [SAM, LIZZIE], members: {} }))
  })
})

describe("invites for a note", () => {
  it("only the note's owner can invite people to it", async () => {
    const inv = { emailLower: "sam@example.com", type: "note", targetId: "shopping", status: "pending", createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 86_400_000) }
    await assertSucceeds(setDoc(doc(as(MARK), "invites/n1"), { ...inv, inviterUid: MARK }))
    await assertFails(setDoc(doc(as(LIZZIE), "invites/n2"), { ...inv, inviterUid: LIZZIE }))
  })
})

describe("invites", () => {
  const invite = (extra: Record<string, unknown> = {}) => ({
    emailLower: "lizzie@example.com", type: "group", targetId: "work", inviterUid: MARK, status: "pending",
    createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 7 * 86_400_000), ...extra
  })

  it("only the owner of the target can invite, for up to 14 days", async () => {
    await assertSucceeds(setDoc(doc(as(MARK), "invites/i1"), invite()))
    await assertFails(setDoc(doc(as(LIZZIE), "invites/i2"), invite({ inviterUid: LIZZIE, targetId: "family" })))
    await assertFails(setDoc(doc(as(MARK), "invites/i3"), invite({ expiresAt: Timestamp.fromMillis(Date.now() + 30 * 86_400_000) })))
    await assertFails(setDoc(doc(as(MARK), "invites/i4"), invite({ status: "accepted" })))
  })

  it("the invitee reads it only with a verified matching email", async () => {
    await setDoc(doc(as(MARK), "invites/i1"), invite())
    await assertSucceeds(getDoc(doc(as(LIZZIE, { email: "Lizzie@example.com", email_verified: true }), "invites/i1")))
    await assertFails(getDoc(doc(as(LIZZIE, { email: "lizzie@example.com", email_verified: false }), "invites/i1")))
    await assertFails(getDoc(doc(as(SAM, { email: "sam@example.com", email_verified: true }), "invites/i1")))
  })

  it("the invitee can't accept it directly", async () => {
    await setDoc(doc(as(MARK), "invites/i1"), invite())
    await assertFails(updateDoc(doc(as(LIZZIE, { email: "lizzie@example.com", email_verified: true }), "invites/i1"), { status: "accepted" }))
    await assertSucceeds(updateDoc(doc(as(MARK), "invites/i1"), { status: "revoked" }))
  })
})

describe("users and tokens", () => {
  it("you read your own profile and keys, nobody else's", async () => {
    await assertSucceeds(setDoc(doc(as(MARK), "users/mark/private/keys"), { v: 1, keyId: "k1" }))
    await assertFails(getDoc(doc(as(LIZZIE), "users/mark/private/keys")))
    await assertFails(setDoc(doc(as(MARK), "users/mark"), { aclVersion: 0 }))
  })

  it("the key file can be rewrapped but not swapped or deleted", async () => {
    const ref = doc(as(MARK), "users/mark/private/keys")
    await assertSucceeds(setDoc(ref, { v: 1, keyId: "k1", passphrase: "a" }))
    await assertSucceeds(setDoc(ref, { v: 1, keyId: "k1", passphrase: "b" }))
    await assertFails(setDoc(ref, { v: 1, keyId: "k2", passphrase: "c" }))
    await assertFails(deleteDoc(ref))
  })

  it("label styles and their background pictures are yours alone, and can be changed and removed", async () => {
    await assertSucceeds(setDoc(doc(as(MARK), "users/mark/private/labelStyles"), { json: "{}", updatedAt: 1 }))
    await assertSucceeds(setDoc(doc(as(MARK), "users/mark/private/labelStyles"), { json: "{\"Work\":{\"at\":2}}", updatedAt: 2 }))
    await assertSucceeds(setDoc(doc(as(MARK), "users/mark/private/labelimg-abc"), { data: "data:image/webp;base64,AAAA" }))
    await assertSucceeds(deleteDoc(doc(as(MARK), "users/mark/private/labelimg-abc")))
    await assertFails(getDoc(doc(as(LIZZIE), "users/mark/private/labelStyles")))
    await assertFails(setDoc(doc(as(LIZZIE), "users/mark/private/labelStyles"), { json: "{}" }))
  })

  it("API tokens can't be written by clients", async () => {
    await assertFails(setDoc(doc(as(MARK), "apiTokens/t1"), { uid: MARK }))
  })

  it("the index of who includes a note is for Cloud Functions only", async () => {
    await assertFails(setDoc(doc(as(MARK), "includedBy/n1"), { masters: ["n2"] }))
    await assertFails(getDoc(doc(as(MARK), "includedBy/n1")))
  })
})

describe("typing presence", () => {
  const stamp = (uid: string) => ({ uid, name: "Lizzie", typingAt: serverTimestamp() })
  it("people with access can write their own and read others'", async () => {
    await assertSucceeds(setDoc(doc(as(LIZZIE), "notes/shopping/presence/lizzie"), stamp(LIZZIE)))
    await assertSucceeds(getDocs(collection(as(MARK), "notes/shopping/presence")))
    await assertSucceeds(deleteDoc(doc(as(LIZZIE), "notes/shopping/presence/lizzie")))
  })
  it("nobody writes as someone else, adds text, or uses a note they can't open", async () => {
    await assertFails(setDoc(doc(as(LIZZIE), "notes/shopping/presence/mark"), stamp(MARK)))
    await assertFails(setDoc(doc(as(LIZZIE), "notes/shopping/presence/lizzie"), { ...stamp(LIZZIE), body: "hi" }))
    await assertFails(setDoc(doc(as(LIZZIE), "notes/roadmap/presence/lizzie"), stamp(LIZZIE)))
    await assertFails(getDocs(collection(as(SAM), "notes/shopping/presence")))
  })
})

describe("note history", () => {
  const entry = (uid: string, extra: Record<string, unknown> = {}) => ({
    at: serverTimestamp(), startedAt: 1, by: uid, name: "Someone", via: "app", client: null, rev: 2, fields: ["body"], kind: "edit",
    sensitivity: "none", snap: { title: "x" }, expireAt: Timestamp.fromMillis(Date.now() + 1e9), ...extra
  })
  it("people who can open a note read its history and write their own entries", async () => {
    await assertSucceeds(setDoc(doc(as(LIZZIE), `notes/shopping/history/0000abc-app-${LIZZIE}`), entry(LIZZIE)))
    await assertSucceeds(getDocs(collection(as(MARK), "notes/shopping/history")))
    await assertSucceeds(setDoc(doc(as(LIZZIE), `notes/shopping/history/0000abc-app-${LIZZIE}`), entry(LIZZIE, { fields: ["body", "title"] })))
  })
  it("nobody writes as someone else, as an agent, or on a note they can't open", async () => {
    await assertFails(setDoc(doc(as(LIZZIE), `notes/shopping/history/0000abc-app-${MARK}`), entry(MARK)))
    await assertFails(setDoc(doc(as(LIZZIE), `notes/shopping/history/0000abc-app-${LIZZIE}`), entry(LIZZIE, { via: "mcp" })))
    await assertFails(setDoc(doc(as(LIZZIE), `notes/shopping/history/0000abc-mcp1a2b3c-${LIZZIE}`), entry(LIZZIE)))
    await assertFails(setDoc(doc(as(LIZZIE), `notes/roadmap/history/0000abc-app-${LIZZIE}`), entry(LIZZIE)))
    await assertFails(getDocs(collection(as(SAM), "notes/shopping/history")))
  })
  it("only the owner deletes history", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), "notes/shopping/history/0000abc-app-lizzie"), entry(LIZZIE)) })
    await assertFails(deleteDoc(doc(as(LIZZIE), "notes/shopping/history/0000abc-app-lizzie")))
    await assertSucceeds(deleteDoc(doc(as(MARK), "notes/shopping/history/0000abc-app-lizzie")))
  })
})
