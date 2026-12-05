import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import request from "supertest"
import { initializeApp, getApps } from "firebase-admin/app"
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore"
import { createApp } from "./app"
import { hashSecret, newToken } from "./tokens"

// End to end against the Firestore emulator: yarn test:api (from the repo root)

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run through the Firestore emulator: yarn test:api")
if (!getApps().length) initializeApp({ projectId: "demo-notes" })
const db = getFirestore()

const MARK = "mark", LIZZIE = "lizzie"
let tokens: Record<string, string> = {}

async function makeToken(uid: string, scopes: string[], name = "test") {
  const t = newToken()
  await db.doc(`apiTokens/${t.id}`).set({ uid, name, scopes, hash: hashSecret(t.secret), prefix: t.token.slice(0, 12), createdAt: Timestamp.now(), lastUsedAt: null, revokedAt: null })
  return t
}

async function seedNote(id: string, data: Record<string, unknown>) {
  await db.doc(`notes/${id}`).set({
    ownerUid: MARK, readers: [MARK], sharedWith: [], groupIds: [], people: {}, type: "text", title: id, body: null, bodyText: "", items: [],
    labels: [], colour: "default", pinned: false, archived: false, trashedAt: null, deletedAt: null, sensitivity: "none", cipher: null,
    reminderAt: null, attachments: [], links: [], rev: 1, recentOps: [], createdAt: 1, updatedAt: 1, updatedBy: MARK, conflictOf: null,
    serverUpdatedAt: FieldValue.serverTimestamp(), ...data
  })
}

let app: ReturnType<typeof createApp>["app"]
let cache: ReturnType<typeof createApp>["cache"]
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` })

beforeAll(() => { ({ app, cache } = createApp(db, { perMinute: 1000 })) })
afterAll(async () => { await db.terminate() })

beforeEach(async () => {
  await db.recursiveDelete(db.collection("notes"))
  await db.recursiveDelete(db.collection("groups"))
  await db.recursiveDelete(db.collection("apiTokens"))
  await db.recursiveDelete(db.collection("users"))
  cache.clear()
  tokens = {
    mark: (await makeToken(MARK, ["notes:read", "notes:write", "groups:read"])).token,
    lizzie: (await makeToken(LIZZIE, ["notes:read", "notes:write"])).token,
    readonly: (await makeToken(MARK, ["notes:read"])).token
  }
  await db.doc("groups/family").set({ name: "Family", ownerUid: MARK, memberUids: [MARK, LIZZIE], members: { [MARK]: { name: "Mark" }, [LIZZIE]: { name: "Lizzie" } } })
  await seedNote("shopping", { title: "Shopping", type: "checklist", groupIds: ["family"], readers: [LIZZIE, MARK], labels: ["home"], items: [{ id: "i1", text: "Milk", done: false, indent: 0, pos: 0, remindAt: null }] })
  await seedNote("work", { title: "Work plans", body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Quarterly roadmap" }] }] }, bodyText: "Quarterly roadmap", pinned: true })
  await seedNote("secret", { title: "", sensitivity: "encrypted", cipher: { v: 1, iv: "x", ct: "y", keyId: "k" } })
})

describe("authentication", () => {
  it("refuses missing, malformed, wrong and revoked tokens", async () => {
    await request(app).get("/v1/notes").expect(401)
    await request(app).get("/v1/notes").set({ Authorization: "Bearer nope" }).expect(401)
    const t = await makeToken(MARK, ["notes:read"])
    await request(app).get("/v1/notes").set({ Authorization: `Bearer nts_${t.id}_${"A".repeat(43)}` }).expect(401)
    await request(app).get("/v1/notes").set({ Authorization: `Bearer ${t.token}` }).expect(200)
    await db.doc(`apiTokens/${t.id}`).update({ revokedAt: Timestamp.now() })
    await request(app).get("/v1/notes").set({ Authorization: `Bearer ${t.token}` }).expect(401)
  })

  it("checks scopes", async () => {
    await request(app).post("/v1/notes").set({ Authorization: `Bearer ${tokens.readonly}` }).send({ title: "x" }).expect(403)
    await request(app).get("/v1/groups").set(as("lizzie")).expect(403)
  })

  it("rate limits per token", async () => {
    const { app: tight } = createApp(db, { perMinute: 3 })
    for (let i = 0; i < 3; i++) await request(tight).get("/v1/me").set(as("mark")).expect(200)
    const r = await request(tight).get("/v1/me").set(as("mark")).expect(429)
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0)
  })
})

describe("reading", () => {
  it("lists only notes you can read, pinned first, encrypted ones without content", async () => {
    const r = await request(app).get("/v1/notes").set(as("mark")).expect(200)
    const ids = r.body.data.map((n: { id: string }) => n.id)
    expect(ids[0]).toBe("work") // pinned
    expect([...ids].sort()).toEqual(["secret", "shopping", "work"])
    const secret = r.body.data.find((n: { id: string }) => n.id === "secret")
    expect(secret).toMatchObject({ encrypted: true, title: null, snippet: null })
    const liz = await request(app).get("/v1/notes").set(as("lizzie")).expect(200)
    expect(liz.body.data.map((n: { id: string }) => n.id)).toEqual(["shopping"])
  })

  it("searches, filters and paginates", async () => {
    const q = await request(app).get("/v1/notes?q=roadmap").set(as("mark")).expect(200)
    expect(q.body.data.map((n: { id: string }) => n.id)).toEqual(["work"])
    const l = await request(app).get("/v1/notes?label=Home").set(as("mark")).expect(200)
    expect(l.body.data.map((n: { id: string }) => n.id)).toEqual(["shopping"])
    const p1 = await request(app).get("/v1/notes?limit=2").set(as("mark")).expect(200)
    expect(p1.body.data).toHaveLength(2)
    expect(p1.body.nextCursor).toBeTruthy()
    const p2 = await request(app).get(`/v1/notes?limit=2&cursor=${p1.body.nextCursor}`).set(as("mark")).expect(200)
    expect(p2.body.data).toHaveLength(1)
    expect(p2.body.nextCursor).toBeNull()
    await request(app).get("/v1/notes?limit=500").set(as("mark")).expect(422)
  })

  it("reads one note in full, in each format", async () => {
    const md = await request(app).get("/v1/notes/work").set(as("mark")).expect(200)
    expect(md.body.data.content).toBe("Quarterly roadmap")
    const tt = await request(app).get("/v1/notes/work?format=tiptap").set(as("mark")).expect(200)
    expect(tt.body.data.content.type).toBe("doc")
    await request(app).get("/v1/notes/work").set(as("lizzie")).expect(404)
  })

  it("loses access the moment someone leaves a group, cache or not", async () => {
    await request(app).get("/v1/notes").set(as("lizzie")).expect(200) // warm the cache
    await db.doc("groups/family").update({ memberUids: [MARK] })
    // Functions would bump aclVersion and fix readers; single reads check live anyway
    await request(app).get("/v1/notes/shopping").set(as("lizzie")).expect(404)
    await request(app).patch("/v1/notes/shopping").set(as("lizzie")).send({ title: "x" }).expect(404)
    await db.doc(`users/${LIZZIE}`).set({ aclVersion: 1 })
    await db.doc("notes/shopping").update({ readers: [MARK] })
    const r = await request(app).get("/v1/notes").set(as("lizzie")).expect(200)
    expect(r.body.data).toHaveLength(0)
  })

  it("builds AI context without sensitive notes, within the size limit", async () => {
    const r = await request(app).get("/v1/context?maxChars=2000").set(as("mark")).expect(200)
    expect(r.body.context).toContain("Quarterly roadmap")
    expect(r.body.context).toContain("Milk")
    expect(r.body.notes).not.toContain("secret")
    expect(r.body.chars).toBeLessThanOrEqual(2000)
    const raw = await request(app).get("/v1/context?q=milk&raw=true").set(as("mark")).expect(200)
    expect(raw.headers["content-type"]).toMatch(/markdown/)
  })

  it("lists labels and groups", async () => {
    const l = await request(app).get("/v1/labels").set(as("mark")).expect(200)
    expect(l.body.data).toEqual([{ name: "home", notes: 1 }])
    const g = await request(app).get("/v1/groups").set(as("mark")).expect(200)
    expect(g.body.data[0]).toMatchObject({ id: "family", name: "Family", mine: true })
  })
})

describe("writing", () => {
  it("creates a note once per Idempotency-Key", async () => {
    const body = { title: "From Home Assistant", content: "Bins go out tonight", labels: ["home"] }
    const a = await request(app).post("/v1/notes").set({ ...as("mark"), "Idempotency-Key": "bins-1" }).send(body).expect(201)
    const b = await request(app).post("/v1/notes").set({ ...as("mark"), "Idempotency-Key": "bins-1" }).send(body).expect(200)
    expect(b.body.data.id).toBe(a.body.data.id)
    const doc = (await db.doc(`notes/${a.body.data.id}`).get()).data()!
    expect(doc).toMatchObject({ ownerUid: MARK, readers: [MARK], rev: 1, bodyText: "Bins go out tonight" })
    expect(doc.serverUpdatedAt).toBeInstanceOf(Timestamp)
  })

  it("validates input", async () => {
    const r = await request(app).post("/v1/notes").set(as("mark")).send({ title: 5, surprise: true }).expect(422)
    expect(r.body.error.code).toBe("invalid")
    await request(app).post("/v1/notes").set(as("mark")).send({ title: "x", groupIds: ["nope"] }).expect(403)
  })

  it("updates with rev + 1 and applies a retried request once", async () => {
    const h = { ...as("mark"), "Idempotency-Key": "pin-1" }
    await request(app).patch("/v1/notes/work").set(h).send({ addLabels: ["q3"] }).expect(200)
    await request(app).patch("/v1/notes/work").set(h).send({ addLabels: ["q3"] }).expect(200)
    const doc = (await db.doc("notes/work").get()).data()!
    expect(doc.rev).toBe(2)
    expect(doc.labels).toEqual(["q3"])
    expect(doc.recentOps).toHaveLength(1)
  })

  it("adds, ticks and deletes checklist items (deletes are tombstones)", async () => {
    const add = await request(app).post("/v1/notes/shopping/items").set(as("lizzie")).send({ items: [{ text: "Bread" }, { text: "Eggs" }] }).expect(201)
    expect(add.body.added).toHaveLength(2)
    const bread = add.body.added[0]
    await request(app).patch(`/v1/notes/shopping/items/${bread}`).set(as("lizzie")).send({ done: true }).expect(200)
    const del = await request(app).delete("/v1/notes/shopping/items/i1").set(as("lizzie")).expect(200)
    expect(del.body.data.items.map((i: { text: string }) => i.text)).toEqual(["Bread", "Eggs"])
    const items = (await db.doc("notes/shopping").get()).get("items") as { id: string, deleted?: boolean, done: boolean }[]
    expect(items.find((i) => i.id === "i1")?.deleted).toBe(true)
    expect(items.find((i) => i.id === bread)?.done).toBe(true)
  })

  it("won't change encrypted content, and only owners change groups", async () => {
    await request(app).patch("/v1/notes/secret").set(as("mark")).send({ title: "x" }).expect(409)
    await request(app).post("/v1/notes/secret/pin").set(as("mark")).expect(200)
    await request(app).patch("/v1/notes/shopping").set(as("lizzie")).send({ groupIds: [] }).expect(403)
  })

  it("moves notes to the bin and back", async () => {
    await request(app).delete("/v1/notes/work").set(as("mark")).expect(200)
    const bin = await request(app).get("/v1/notes?trashed=true").set(as("mark")).expect(200)
    expect(bin.body.data.map((n: { id: string }) => n.id)).toEqual(["work"])
    await request(app).post("/v1/notes/work/restore").set(as("mark")).expect(200)
    expect((await db.doc("notes/work").get()).get("trashedAt")).toBeNull()
  })

  it("answers unknown endpoints and bad JSON clearly", async () => {
    await request(app).get("/v1/nothing").set(as("mark")).expect(404)
    const r = await request(app).post("/v1/notes").set({ ...as("mark"), "content-type": "application/json" }).send("{bad").expect(400)
    expect(r.body.error.code).toBe("bad_json")
  })
})
