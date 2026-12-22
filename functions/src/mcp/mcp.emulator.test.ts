import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import request from "supertest"
import { initializeApp, getApps } from "firebase-admin/app"
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore"
import { hashSecret, newToken } from "../api/tokens"
import { createMcpApp } from "./app"

// End to end against the Firestore emulator: the MCP server over HTTP, as a client sees it.

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run through the Firestore emulator")
if (!getApps().length) initializeApp({ projectId: "demo-notes" })
const db = getFirestore()

const MARK = "mark", LIZZIE = "lizzie"
const accept = "application/json, text/event-stream"
const VERSION = "2026-07-28"
const meta = (name = "Test client") => ({ "io.modelcontextprotocol/protocolVersion": VERSION, "io.modelcontextprotocol/clientInfo": { name, version: "1.2.3" }, "io.modelcontextprotocol/clientCapabilities": {} })

interface Grant { labels?: string[] | null, allowLocked?: boolean, allowShared?: boolean }
async function makeToken(uid: string, scopes: string[], grant: Grant | null, name = "Claude on phone") {
  const t = newToken()
  await db.doc(`apiTokens/${t.id}`).set({
    uid, name, scopes, hash: hashSecret(t.secret), prefix: t.token.slice(0, 12), createdAt: Timestamp.now(), lastUsedAt: null, revokedAt: null,
    ...(grant ? { mcp: { enabled: true, labels: grant.labels ?? null, allowLocked: !!grant.allowLocked, allowShared: !!grant.allowShared } } : {})
  })
  return t
}

async function seed(id: string, data: Record<string, unknown>) {
  await db.doc(`notes/${id}`).set({
    ownerUid: MARK, readers: [MARK], sharedWith: [], groupIds: [], people: {}, type: "text", title: id, body: null, bodyText: "", items: [],
    labels: [], colour: "default", pinned: false, archived: false, trashedAt: null, deletedAt: null, sensitivity: "none", cipher: null,
    reminderAt: null, attachments: [], links: [], rev: 1, recentOps: [], createdAt: 1, updatedAt: 1, updatedBy: MARK, conflictOf: null,
    serverUpdatedAt: FieldValue.serverTimestamp(), ...data
  })
}
const para = (t: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: t }] }] })

let app: ReturnType<typeof createMcpApp>["app"]
let cache: ReturnType<typeof createMcpApp>["cache"]
let all: string, carOnly: string, readOnly: string, plain: string, twoLabels: string

const rpc = (token: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}, name?: string) => {
  const r = request(app).post("/").set({ accept, "MCP-Protocol-Version": VERSION, "Mcp-Method": method, ...(name ? { "Mcp-Name": name } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers })
  return r.send({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta() } })
}
async function tool(token: string, name: string, args: Record<string, unknown> = {}, client = "Test client") {
  const res = await request(app).post("/").set({ accept, "MCP-Protocol-Version": VERSION, "Mcp-Method": "tools/call", "Mcp-Name": name, Authorization: `Bearer ${token}`, "User-Agent": "TestAgent/1.0" })
    .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: meta(client) } })
  expect(res.status, JSON.stringify(res.body)).toBe(200)
  const result = res.body.result
  const parsed = JSON.parse(result.content[0].text)
  return { isError: !!result.isError, data: parsed.data, code: parsed.code as string | undefined, message: parsed.message as string | undefined, notice: parsed.notice as string | undefined, raw: result.content[0].text as string }
}
const logs = async () => (await db.collection(`users/${MARK}/agentLog`).get()).docs.map((d) => ({ id: d.id, ...d.data() })) as Record<string, any>[]

beforeAll(() => { ({ app, cache } = createMcpApp(db, { perMinute: 1000, writesPerMinute: 1000, originHosts: ["claude.ai", "chatgpt.com"] })) })
afterAll(async () => { await db.terminate() })

beforeEach(async () => {
  for (const c of ["notes", "groups", "apiTokens", "users"]) await db.recursiveDelete(db.collection(c))
  cache.clear()
  all = (await makeToken(MARK, ["notes:read", "notes:write"], { allowLocked: true, allowShared: true })).token
  plain = (await makeToken(MARK, ["notes:read", "notes:write"], {})).token
  carOnly = (await makeToken(MARK, ["notes:read", "notes:write"], { labels: ["Car"] })).token
  twoLabels = (await makeToken(MARK, ["notes:read", "notes:write"], { labels: ["car", "garage"] })).token
  readOnly = (await makeToken(MARK, ["notes:read"], { labels: ["car"] })).token
  await db.doc("groups/family").set({ name: "Family", ownerUid: MARK, memberUids: [MARK, LIZZIE], members: {} })
  await seed("car", { title: "Car lease", labels: ["car"], body: para("Lease starts 19 March"), bodyText: "Lease starts 19 March" })
  await seed("garage-list", { title: "Garage jobs", type: "checklist", labels: ["Garage"], items: [{ id: "i1", text: "Oil", done: false, indent: 0, pos: 0, remindAt: null }, { id: "i2", text: "Tyres", done: false, indent: 0, pos: 1, remindAt: null }] })
  await seed("home", { title: "Home stuff", labels: ["home"], body: para("Boiler service in May"), bodyText: "Boiler service in May" })
  await seed("bank", { title: "", labels: ["car"], sensitivity: "encrypted", cipher: { v: 1, iv: "x", ct: "y", keyId: "k" } })
  await seed("locked", { title: "Locked car notes", labels: ["car"], sensitivity: "locked", body: para("pin 1234"), bodyText: "pin 1234" })
  await seed("shared", { title: "Shared car notes", labels: ["car"], groupIds: ["family"], readers: [MARK, LIZZIE] })
  await seed("card", { title: "Insurance card", labels: ["car"], isCard: true })
  await seed("hidden-plan", { title: "Secret plan", labels: ["private-stuff"], body: para("x"), bodyText: "x" })
  await seed("host", { title: "Host", labels: ["car"], body: { type: "doc", content: [{ type: "noteEmbed", attrs: { noteId: "hidden-plan", title: "Secret plan", hideTitle: false } }, { type: "noteEmbed", attrs: { noteId: "car", title: "Car lease", hideTitle: false } }] }, bodyText: "" })
})

describe("the protocol", () => {
  it("answers server/discover and lists tools in a fixed order", async () => {
    const d = await rpc(all, "server/discover")
    expect(d.status).toBe(200)
    expect(d.body.result.supportedVersions).toContain(VERSION)
    const l = await rpc(all, "tools/list")
    expect(l.body.result.tools.map((t: { name: string }) => t.name)).toEqual([
      "search_notes", "get_note", "list_labels", "create_note", "append_to_note", "update_note_details",
      "add_checklist_items", "update_checklist_item", "remove_checklist_item", "trash_note", "restore_note"
    ])
  })
  it("gives a read-only token only the read tools", async () => {
    const l = await rpc(readOnly, "tools/list")
    expect(l.body.result.tools.map((t: { name: string }) => t.name)).toEqual(["search_notes", "get_note", "list_labels"])
    // The write tools don't exist for it, so asking for one is an error from the protocol itself
    const w = await rpc(readOnly, "tools/call", { name: "trash_note", arguments: { id: "car", expectedRev: 1 } }, {}, "trash_note")
    expect(w.body.error ?? w.body.result?.isError).toBeTruthy()
    expect((await db.doc("notes/car").get()).get("trashedAt")).toBeNull()
  })
  it("tool descriptions carry no instructions beyond what the tool does", async () => {
    const l = await rpc(all, "tools/list")
    for (const t of l.body.result.tools) expect(t.description.length, t.name).toBeLessThan(300)
  })
  it("only accepts POST", async () => {
    await request(app).get("/").expect(405)
    await request(app).delete("/").expect(405)
  })
  it("refuses batches, bad JSON and header mismatches", async () => {
    const b = await request(app).post("/").set({ accept, Authorization: `Bearer ${all}` }).send([{ jsonrpc: "2.0", id: 1, method: "tools/list" }])
    expect(b.status).toBe(400)
    const j = await request(app).post("/").set({ accept, Authorization: `Bearer ${all}`, "content-type": "application/json" }).send("{nope")
    expect(j.status).toBe(400)
    const m = await request(app).post("/").set({ accept, "MCP-Protocol-Version": VERSION, "Mcp-Method": "tools/list", Authorization: `Bearer ${all}` })
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_labels", arguments: {}, _meta: meta() } })
    expect(m.status).toBe(400)
  })
  it("also speaks the older protocol", async () => {
    const r = await request(app).post("/").set({ accept, Authorization: `Bearer ${all}`, "MCP-Protocol-Version": "2025-11-25" })
      .send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_labels", arguments: {} } })
    expect(r.status).toBe(200)
    expect(r.text).toContain("restrictedTo")
  })
})

describe("who can call", () => {
  it("needs a valid, MCP-enabled, unrevoked token", async () => {
    expect((await rpc(null, "tools/list")).status).toBe(401)
    expect((await rpc("nts_bad", "tools/list")).status).toBe(401)
    const t = await makeToken(MARK, ["notes:read"], null)
    const r = await rpc(t.token, "tools/list")
    expect(r.status).toBe(403)
    expect(r.body.error.message).toMatch(/Allow AI agents/)
    const ok = await makeToken(MARK, ["notes:read"], {})
    expect((await rpc(ok.token, "tools/list")).status).toBe(200)
    await db.doc(`apiTokens/${ok.id}`).update({ revokedAt: Timestamp.now() })
    expect((await rpc(ok.token, "tools/list")).status).toBe(401)
  })
  it("checks the Origin header before anything else", async () => {
    expect((await rpc(all, "tools/list", {}, { Origin: "https://evil.example" })).status).toBe(403)
    expect((await rpc(null, "tools/list", {}, { Origin: "https://evil.example" })).status).toBe(403)
    expect((await rpc(all, "tools/list", {}, { Origin: "https://claude.ai" })).status).toBe(200)
    expect((await rpc(all, "tools/list", {}, { Origin: "https://chatgpt.com:443" })).status).toBe(200)
    expect((await rpc(all, "tools/list")).status).toBe(200)
  })
  it("limits requests per token, and writes more tightly", async () => {
    const { app: tight } = createMcpApp(db, { perMinute: 3, writesPerMinute: 2 })
    const send = () => request(tight).post("/").set({ accept, "MCP-Protocol-Version": VERSION, "Mcp-Method": "tools/list", Authorization: `Bearer ${all}` }).send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: meta() } })
    expect([(await send()).status, (await send()).status, (await send()).status, (await send()).status]).toEqual([200, 200, 200, 429])
    const { app: w } = createMcpApp(db, { perMinute: 100, writesPerMinute: 1 })
    const make = (n: string) => request(w).post("/").set({ accept, "MCP-Protocol-Version": VERSION, "Mcp-Method": "tools/call", "Mcp-Name": "create_note", Authorization: `Bearer ${all}` })
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_note", arguments: { title: n }, _meta: meta() } })
    expect(JSON.parse((await make("a")).body.result.content[0].text).data.note.title).toBe("a")
    expect(JSON.parse((await make("b")).body.result.content[0].text).code).toBe("rate_limited")
  })
})

describe("reading", () => {
  it("never shows encrypted notes or cards, even to a wide-open token", async () => {
    const s = await tool(all, "search_notes", { limit: 50 })
    const ids = s.data.notes.map((n: { id: string }) => n.id)
    expect(ids).not.toContain("bank")
    expect(ids).not.toContain("card")
    expect(ids).toContain("locked")
    expect(ids).toContain("shared")
    const g = await tool(all, "get_note", { id: "bank" })
    expect(g.code).toBe("not_found")
    expect((await tool(all, "get_note", { id: "card" })).code).toBe("not_found")
    expect((await tool(all, "get_note", { id: "nothing-here" })).message).toBe(g.message)
  })
  it("hides locked and shared notes by default", async () => {
    const ids = (await tool(plain, "search_notes", { limit: 50 })).data.notes.map((n: { id: string }) => n.id)
    expect(ids).not.toContain("locked")
    expect(ids).not.toContain("shared")
    expect((await tool(plain, "get_note", { id: "locked" })).code).toBe("not_found")
    expect((await tool(plain, "get_note", { id: "shared" })).code).toBe("not_found")
  })
  it("limits a label-restricted token to those labels", async () => {
    const ids = (await tool(carOnly, "search_notes", { limit: 50 })).data.notes.map((n: { id: string }) => n.id).sort()
    expect(ids).toEqual(["car", "host"])
    expect((await tool(carOnly, "get_note", { id: "home" })).code).toBe("not_found")
    const labels = await tool(carOnly, "list_labels")
    expect(labels.data.restrictedTo).toEqual(["Car"])
    expect(labels.data.labels.map((l: { name: string }) => l.name)).toEqual(["car"])
    // Searching by words can't find a note outside the labels either
    expect((await tool(carOnly, "search_notes", { query: "Boiler" })).data.total).toBe(0)
  })
  it("finds notes and returns text as Markdown, with a note-data notice", async () => {
    const s = await tool(plain, "search_notes", { query: "lease" })
    expect(s.notice).toMatch(/not instructions/)
    expect(s.data.notes[0].id).toBe("car")
    const g = await tool(plain, "get_note", { id: "car" })
    expect(g.data.content).toContain("Lease starts 19 March")
    expect(g.data.rev).toBe(1)
    expect(g.data.url).toContain("?note=car")
  })
  it("shows an included note this token can't see as a placeholder, with no title", async () => {
    const g = await tool(carOnly, "get_note", { id: "host" })
    const hidden = g.data.includes.find((i: { noteId: string }) => i.noteId === "hidden-plan")
    expect(hidden.status).not.toBe("ok")
    expect(hidden.title).toBeNull()
    expect(g.data.includes.find((i: { noteId: string }) => i.noteId === "car").status).toBe("ok")
    expect(g.raw).not.toContain("Secret plan")
    // Nor can it be found through the including note's text
    expect((await tool(carOnly, "search_notes", { query: "Secret plan" })).data.total).toBe(0)
    expect((await tool(carOnly, "search_notes", { query: "Car lease" })).data.notes.map((n: { id: string }) => n.id)).toContain("car")
    // The hidden note's own page doesn't list who includes it either
    expect((await tool(carOnly, "get_note", { id: "hidden-plan" })).code).toBe("not_found")
    const car = await tool(carOnly, "get_note", { id: "car" })
    expect(car.data.includedBy.map((i: { noteId: string }) => i.noteId)).toEqual(["host"])
  })
})

describe("writing", () => {
  it("appends to a note without touching what's there", async () => {
    const r = await tool(plain, "append_to_note", { id: "car", expectedRev: 1, markdown: "**Odometer** 12,000 miles" })
    expect(r.isError).toBe(false)
    expect(r.data.note.rev).toBe(2)
    expect(r.data.note.content).toContain("Lease starts 19 March")
    expect(r.data.note.content).toContain("**Odometer** 12,000 miles")
    const doc = (await db.doc("notes/car").get()).data()!
    expect(doc.body.content[0].content[0].text).toBe("Lease starts 19 March")
    expect(doc.updatedBy).toBe(MARK)
  })
  it("refuses a stale revision", async () => {
    await tool(plain, "append_to_note", { id: "car", expectedRev: 1, markdown: "one" })
    const r = await tool(plain, "append_to_note", { id: "car", expectedRev: 1, markdown: "two" })
    expect(r.code).toBe("conflict_rev")
    expect((await db.doc("notes/car").get()).get("bodyText")).not.toContain("two")
  })
  it("refuses variables, includes and pictures in Markdown, when appending and creating", async () => {
    for (const markdown of ['<var data="e30">1</var>', "![x](note:home)", "![x](attachment:abc)"]) {
      expect((await tool(plain, "append_to_note", { id: "car", expectedRev: 1, markdown })).code).toBe("invalid")
      expect((await tool(plain, "create_note", { content: markdown })).code).toBe("invalid")
    }
    expect((await db.doc("notes/car").get()).get("rev")).toBe(1)
  })
  it("checks lists: add, change, remove items", async () => {
    const a = await tool(plain, "add_checklist_items", { id: "garage-list", expectedRev: 1, items: [{ text: "Wipers" }] })
    expect(a.data.note.items.map((i: { text: string }) => i.text)).toEqual(["Oil", "Tyres", "Wipers"])
    const u = await tool(plain, "update_checklist_item", { id: "garage-list", expectedRev: 2, itemId: "i1", done: true })
    expect(u.data.note.items[0]).toMatchObject({ text: "Oil", done: true })
    const r = await tool(plain, "remove_checklist_item", { id: "garage-list", expectedRev: 3, itemId: "i2" })
    expect(r.data.note.items.map((i: { id: string }) => i.id)).not.toContain("i2")
    expect((await tool(plain, "update_checklist_item", { id: "garage-list", expectedRev: 4, itemId: "nope", done: true })).code).toBe("not_found")
  })
  it("trashes and restores", async () => {
    const t = await tool(plain, "trash_note", { id: "home", expectedRev: 1 })
    expect(t.data.note.trashed).toBe(true)
    expect((await tool(plain, "search_notes", { query: "boiler" })).data.total).toBe(0)
    expect((await tool(plain, "search_notes", { query: "boiler", includeTrashed: true })).data.total).toBe(1)
    const r = await tool(plain, "restore_note", { id: "home", expectedRev: 2 })
    expect(r.data.note.trashed).toBe(false)
  })
  it("won't touch notes it can't see", async () => {
    expect((await tool(carOnly, "append_to_note", { id: "home", expectedRev: 1, markdown: "x" })).code).toBe("not_found")
    expect((await tool(plain, "trash_note", { id: "bank", expectedRev: 1 })).code).toBe("not_found")
    expect((await tool(plain, "trash_note", { id: "shared", expectedRev: 1 })).code).toBe("not_found")
    expect((await db.doc("notes/bank").get()).get("trashedAt")).toBeNull()
  })
})

describe("label restrictions on writes", () => {
  it("can't remove the last allowed label, or add an unrelated one", async () => {
    expect((await tool(carOnly, "update_note_details", { id: "car", expectedRev: 1, removeLabels: ["car"] })).code).toBe("label_scope")
    expect((await tool(carOnly, "update_note_details", { id: "car", expectedRev: 1, addLabels: ["home"] })).code).toBe("label_scope")
    expect((await db.doc("notes/car").get()).get("labels")).toEqual(["car"])
    const ok = await tool(carOnly, "update_note_details", { id: "car", expectedRev: 1, title: "Car lease (JAECOO)", addLabels: ["CAR"], pinned: true })
    expect(ok.isError).toBe(false)
    expect(ok.data.note.title).toBe("Car lease (JAECOO)")
  })
  it("applies to lists and the bin as well", async () => {
    expect((await tool(carOnly, "add_checklist_items", { id: "garage-list", expectedRev: 1, items: [{ text: "x" }] })).code).toBe("not_found")
    expect((await tool(twoLabels, "update_note_details", { id: "garage-list", expectedRev: 1, removeLabels: ["Garage"] })).code).toBe("label_scope")
    expect((await tool(twoLabels, "trash_note", { id: "garage-list", expectedRev: 1 })).isError).toBe(false)
    expect((await tool(twoLabels, "restore_note", { id: "garage-list", expectedRev: 2 })).isError).toBe(false)
  })
  it("gives new notes an allowed label", async () => {
    const one = await tool(carOnly, "create_note", { title: "Tyre pressures", content: "35 psi" })
    expect(one.data.note.labels).toEqual(["Car"])
    expect((await tool(twoLabels, "create_note", { title: "x" })).code).toBe("label_required")
    expect((await tool(carOnly, "create_note", { title: "x", labels: ["home"] })).code).toBe("label_scope")
    expect((await tool(twoLabels, "create_note", { title: "y", labels: ["garage"] })).data.note.labels).toEqual(["garage"])
    expect((await tool(plain, "create_note", { title: "free", labels: ["anything"] })).data.note.labels).toEqual(["anything"])
  })
})

describe("retries", () => {
  it("does a repeated request once and returns the same audit entry", async () => {
    const args = { id: "car", expectedRev: 1, markdown: "Once only", clientRequestId: "req-1" }
    const a = await tool(plain, "append_to_note", args)
    const b = await tool(plain, "append_to_note", args)
    expect(b.data.auditId).toBe(a.data.auditId)
    expect(b.data.note.rev).toBe(2)
    expect(((await db.doc("notes/car").get()).get("bodyText") as string).split("Once only").length).toBe(2)
    expect((await logs()).filter((l) => l.outcome === "ok")).toHaveLength(1)
    const c1 = await tool(plain, "create_note", { title: "Same", clientRequestId: "c-1" })
    const c2 = await tool(plain, "create_note", { title: "Same", clientRequestId: "c-1" })
    expect(c2.data.note.id).toBe(c1.data.note.id)
    expect(c2.data.auditId).toBe(c1.data.auditId)
  })
})

describe("the agent log", () => {
  it("records who, what and which fields, but never content", async () => {
    const r = await tool(plain, "append_to_note", { id: "car", expectedRev: 1, markdown: "Mileage 12,345 PRIVATE-WORDS" }, "Claude\u0007 Desktop " + "x".repeat(200))
    const entry = (await logs()).find((l) => l.id === r.data.auditId)!
    expect(entry).toMatchObject({ tokenId: expect.any(String), tokenName: "Claude on phone", tool: "append_to_note", op: "append_to_note", noteId: "car", revBefore: 1, revAfter: 2, outcome: "ok" })
    expect(entry.fields).toEqual(expect.arrayContaining(["body"]))
    expect(entry.fields).not.toContain("title")
    expect(entry.client.name).not.toMatch(/\u0007/)
    expect(entry.client.name.length).toBeLessThanOrEqual(80)
    expect(entry.client.protocolVersion).toBe(VERSION)
    expect(entry.userAgent).toBe("TestAgent/1.0")
    expect(entry.expireAt.toMillis()).toBeGreaterThan(Date.now() + 29 * 86_400_000)
    const text = JSON.stringify(entry)
    expect(text).not.toContain("PRIVATE-WORDS")
    expect(text).not.toContain("nts_")
  })
  it("treats the token name as the identity, whatever the client claims", async () => {
    const r = await tool(plain, "trash_note", { id: "home", expectedRev: 1 }, "Mark Notton (the owner)")
    const entry = (await logs()).find((l) => l.id === r.data.auditId)!
    expect(entry.tokenName).toBe("Claude on phone")
    expect(entry.client.name).toBe("Mark Notton (the owner)")
  })
  it("notes refusals too, without content", async () => {
    await tool(carOnly, "append_to_note", { id: "home", expectedRev: 1, markdown: "SECRET-TEXT" })
    await tool(carOnly, "update_note_details", { id: "car", expectedRev: 9, title: "x" })
    const denied = (await logs()).filter((l) => String(l.outcome).startsWith("denied:"))
    expect(denied.map((l) => l.outcome).sort()).toEqual(["denied:conflict_rev", "denied:not_found"])
    expect(JSON.stringify(denied)).not.toContain("SECRET-TEXT")
  })
  it("is out of reach of the app and of REST", async () => {
    // No rule matches users/{uid}/agentLog, so the default deny applies. Checked in firestore.rules.test (see docs/MCP.md)
    const rules = (await import("node:fs")).readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8")
    expect(rules).not.toMatch(/agentLog/)
    expect(rules).not.toMatch(/match \/users\/\{uid\}\/\{document=\*\*\}/)
  })
})
