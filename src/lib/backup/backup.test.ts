import "fake-indexeddb/auto"
// @ts-expect-error the project has no Node type definitions
import { Blob as NodeBlob } from "node:buffer"
import { describe, expect, it, vi } from "vitest"
import { contentDiffers } from "../../../shared/merge"
import { embedNode } from "../../../shared/embeds"
import { newNote, type Note } from "../../../shared/model"
import { textToRich } from "../../../shared/text"
import { createKeys } from "../crypto/crypto"
import { Vault } from "../crypto/vault"
import { DEFAULT_SETTINGS } from "../settings"
import { NoteStore } from "../store/noteStore"
import { NeedsPassword, applyImport, openBackup, previewImport } from "./import"
import { createBackup } from "./export"
import { isProtected, protect, unprotect, WrongPassword } from "./container"
import { readZip, writeZip, bytesOf } from "./zip"
import "./labelStyles"
import "./footer"

// jsdom's Blob can't be read as bytes; real browsers and Node can
globalThis.Blob = NodeBlob as unknown as typeof Blob

vi.mock("../firebase", () => ({ firebase: () => { throw new Error("no network in tests") } }))

let n = 0
const fresh = (uid: string | null = "u1") => NoteStore.open(`bk-${++n}`, uid)
const png = (s: string) => new Blob([new TextEncoder().encode(s)], { type: "image/png" })
const text = async (b: Blob) => new TextDecoder().decode(await bytesOf(b))

async function vaultFor(store: NoteStore) {
  const { file } = await createKeys("correct horse", 1000)
  await store.setMeta("keys", file)
  const vault = new Vault(store, null, () => 5)
  await vault.ready
  await vault.unlock("correct horse")
  return vault
}

async function seed(store: NoteStore) {
  const a = await store.create({ title: "Shopping", type: "checklist", items: [{ id: "i1", text: "milk", done: true, indent: 0, pos: 1, remindAt: 5 }], labels: ["home", "food"], pinned: true, pinnedWidth: "wide", colour: "red" })
  const b = await store.create({ title: "Trashed", body: textToRich("old"), trashedAt: 100, labels: ["home"] })
  const c = await store.create({ title: "Archived", archived: true, labelOnly: true, labels: ["work"], outline: true, outlineTitle: "Arc", pictureShape: "1:1", pictureShapeInjected: "16:9", pictureHiddenInjected: true })
  const d = await store.create({ title: "Pictures", sensitivity: "locked", attachments: [{ id: "pic1", name: "a.png", mime: "image/png", size: 5, path: "notes/x/pic1", width: 1, height: 1, frame: { x: 1, y: 2, zoom: 3, rotate: 4 }, inline: false }] })
  await store.db.put("blobs", { id: "pic1", noteId: d.id, blob: png("hello"), name: "a.png", mime: "image/png", queuedAt: 1, uploaded: true })
  const e = await store.create({ title: "Master", body: { type: "doc", content: [embedNode(a.id, "Shopping")] } })
  const gone = await store.create({ title: "Gone" }); await store.purge(gone.id)
  return { a, b, c, d, e }
}

describe("zip", () => {
  it("round-trips files and notices damage", async () => {
    const z = await writeZip([{ name: "a.txt", data: new TextEncoder().encode("hi") as Uint8Array<ArrayBuffer> }, { name: "blobs/x", data: png("pic") }])
    const entries = await readZip(z)
    expect([...entries.keys()]).toEqual(["a.txt", "blobs/x"])
    expect(new TextDecoder().decode(await entries.get("a.txt")!.read())).toBe("hi")
    const bytes = await bytesOf(z)
    bytes[35] ^= 0xff
    const bad = await readZip(new Blob([bytes]))
    await expect(bad.get("a.txt")!.read()).rejects.toThrow(/damaged/)
    await expect(readZip(new Blob(["not a zip at all, definitely not"]))).rejects.toThrow()
  })
})

describe("password container", () => {
  it("opens with the right password only, in several chunks", async () => {
    const zip = await writeZip([{ name: "a", data: new Uint8Array(5000).fill(7) }])
    const sealed = await protect(zip, "pw one", { rounds: 1000, chunk: 1024 })
    expect(await isProtected(sealed)).toBe(true)
    expect(await isProtected(zip)).toBe(false)
    expect(await text(sealed)).not.toContain("\u0007\u0007\u0007\u0007")
    expect((await bytesOf(await unprotect(sealed, "pw one"))).length).toBe(zip.size)
    await expect(unprotect(sealed, "pw two")).rejects.toBeInstanceOf(WrongPassword)
  })

  it("notices a changed, cut short or reordered file", async () => {
    const zip = await writeZip([{ name: "a", data: new Uint8Array(5000).fill(7) }])
    const sealed = await bytesOf(await protect(zip, "pw", { rounds: 1000, chunk: 1024 }))
    const flip = sealed.slice(); flip[flip.length - 30] ^= 1
    await expect(unprotect(new Blob([flip]), "pw")).rejects.toThrow()
    // cut at a chunk boundary: still a valid-looking file, but the last-chunk flag no longer matches
    const hl = new DataView(sealed.buffer).getUint32(8, false)
    const firstEnd = 12 + hl + 16 + new DataView(sealed.buffer).getUint32(12 + hl, false)
    await expect(unprotect(new Blob([sealed.slice(0, firstEnd)]), "pw")).rejects.toBeInstanceOf(WrongPassword)
    await expect(unprotect(new Blob([sealed.slice(0, sealed.length - 5)]), "pw")).rejects.toThrow()
  })
})

describe("export and import", () => {
  it("round-trips every note, label, field and picture into an empty device, and again does nothing", async () => {
    const src = await fresh()
    const notes = await seed(src)
    const out = await createBackup({ store: src, vault: null, groups: [{ id: "g", name: "Family" }], settings: { ...DEFAULT_SETTINGS, accent: "#112233" }, readable: false, format: "zip" })
    expect(out.file.counts).toMatchObject({ notes: 5, trashed: 1, archived: 1, pictures: 1, labels: 3, locked: 1, skippedDeletedMarkers: 0 })
    expect(out.file.problems).toEqual([])
    expect(out.filename).toMatch(/^notes-backup-\d{4}-\d\d-\d\d-\d{4}\.zip$/)

    const dest = await fresh("u2")
    const opened = await openBackup(out.blob)
    expect(opened.damaged.size).toBe(0)
    const preview = await previewImport(opened, "merge", { store: dest, vault: null })
    expect(preview.summary).toMatchObject({ add: 5, same: 0 })
    let settings: unknown = null
    const r = await applyImport({ store: dest, vault: null, opened, mode: "merge", includeSettings: true, applySettings: (s) => { settings = s } })
    expect(r).toMatchObject({ added: 5, picturesRestored: 1, problems: [], settingsRestored: true })
    expect(settings).toMatchObject({ accent: "#112233" })

    for (const orig of Object.values(notes)) {
      const got = dest.get(orig.id)!
      expect(got, orig.title).toBeTruthy()
      expect(got).toMatchObject({ title: orig.title, labels: orig.labels, pinnedWidth: orig.pinnedWidth, labelOnly: orig.labelOnly, outline: orig.outline, outlineTitle: orig.outlineTitle, pictureShape: orig.pictureShape, pictureShapeInjected: orig.pictureShapeInjected, pictureHiddenInjected: orig.pictureHiddenInjected, trashedAt: orig.trashedAt, archived: orig.archived, sensitivity: orig.sensitivity, items: orig.items, body: orig.body, colour: orig.colour, pinned: orig.pinned })
      expect(got.ownerUid).toBe("u2")
      expect(got.rev).toBe(0)
      expect(got.updatedAt).toBe(orig.updatedAt)
    }
    expect(dest.get(notes.d.id)!.attachments[0]).toMatchObject({ id: "pic1", path: null, frame: { zoom: 3 } })
    const blob = await dest.db.get("blobs", "pic1")
    expect(await text(blob!.blob)).toBe("hello")
    expect(blob!.uploaded).toBe(false)

    // Same file again: nothing changes, nothing duplicates
    const again = await applyImport({ store: dest, vault: null, opened: await openBackup(out.blob), mode: "merge", includeSettings: false })
    expect(again).toMatchObject({ added: 0, updated: 0, copies: 0, unchanged: 5 })
    expect(dest.getSnapshot()).toHaveLength(5)
  })

  it("merge keeps newer local edits, takes newer backup edits, and brings back deleted notes as copies", async () => {
    const src = await fresh()
    const a = await src.create({ title: "A" })
    const b = await src.create({ title: "B" })
    const c = await src.create({ title: "C" })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    await new Promise((r) => setTimeout(r, 5))
    await src.update(a.id, { title: "A edited here" })      // local newer: kept
    await src.db.put("notes", { ...src.get(c.id)!, rev: 1 }); await src.reloadAll()   // as if it had synced
    await src.purge(c.id)                                    // deleted since, so it leaves a marker
    // Make the backup's copy of B newer than the device's
    const dest = await fresh()
    await dest.put({ ...b, title: "B old", updatedAt: 1 }, { keepTimes: true })
    const opened = await openBackup(out.blob)
    const preview = await previewImport(opened, "merge", { store: src, vault: null })
    expect(preview.summary).toMatchObject({ keep: 1, same: 1, copy: 1 })
    const r = await applyImport({ store: src, vault: null, opened, mode: "merge", includeSettings: false })
    expect(r).toMatchObject({ kept: 1, unchanged: 1, copies: 1 })
    expect(src.get(a.id)!.title).toBe("A edited here")
    const copy = src.getSnapshot().find((x) => x.title === "C")!
    expect(copy.id).not.toBe(c.id)
    const r2 = await applyImport({ store: dest, vault: null, opened, mode: "merge", includeSettings: false })
    expect(r2.updated).toBe(1)
    expect(dest.get(b.id)!.title).toBe("B")
    // And once more: the copy isn't made twice
    await applyImport({ store: src, vault: null, opened, mode: "merge", includeSettings: false })
    expect(src.getSnapshot().filter((x) => x.title === "C")).toHaveLength(1)
  })

  it("restore as copies gives new ids, points included notes at the copies, and doesn't duplicate on a repeat", async () => {
    const src = await fresh()
    const { a, e, d } = await seed(src)
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    const opened = await openBackup(out.blob)
    const before = src.getSnapshot().length
    await applyImport({ store: src, vault: null, opened, mode: "copies", includeSettings: false })
    expect(src.getSnapshot()).toHaveLength(before * 2)
    const copyOfMaster = src.getSnapshot().find((x) => x.title === "Master" && x.id !== e.id)!
    const copyOfShopping = src.getSnapshot().find((x) => x.title === "Shopping" && x.id !== a.id)!
    expect(copyOfMaster.body!.content![0].attrs!.noteId).toBe(copyOfShopping.id)
    const copyOfPics = src.getSnapshot().find((x) => x.title === "Pictures" && x.id !== d.id)!
    expect(copyOfPics.attachments[0].id).not.toBe("pic1")
    expect(await src.db.get("blobs", copyOfPics.attachments[0].id)).toBeTruthy()
    await applyImport({ store: src, vault: null, opened, mode: "copies", includeSettings: false })
    expect(src.getSnapshot()).toHaveLength(before * 2)
  })

  it("replace all makes the device match the backup", async () => {
    const src = await fresh()
    const a = await src.create({ title: "Keep" })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    await src.create({ title: "Extra" })
    await src.update(a.id, { title: "Changed" })
    const r = await applyImport({ store: src, vault: null, opened: await openBackup(out.blob), mode: "replace", includeSettings: false })
    expect(r).toMatchObject({ updated: 1, removed: 1 })
    expect(src.getSnapshot().map((x) => x.title)).toEqual(["Keep"])
  })

  it("lists pictures it can't find instead of dropping them quietly", async () => {
    const src = await fresh()
    await src.create({ title: "P", attachments: [{ id: "gone", name: "gone.png", mime: "image/png", size: 1, path: null }] })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    expect(out.file.problems).toHaveLength(1)
    expect(out.file.problems[0]).toMatchObject({ kind: "picture-missing", attachmentId: "gone" })
    const fetched = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false, fetchRemote: async () => { throw new Error("offline") } })
    expect(fetched.file.problems[0].message).toContain("gone.png")
  })

  it("fetches a picture from storage when it isn't on the device", async () => {
    const src = await fresh()
    await src.create({ title: "P", attachments: [{ id: "far", name: "far.png", mime: "image/png", size: 3, path: "notes/x/far" }] })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false, fetchRemote: async (p) => { expect(p).toBe("notes/x/far"); return png("remote") } })
    expect(out.file.problems).toEqual([])
    const dest = await fresh()
    await applyImport({ store: dest, vault: null, opened: await openBackup(out.blob), mode: "merge", includeSettings: false })
    expect(await text((await dest.db.get("blobs", "far"))!.blob)).toBe("remote")
  })

  it("won't import a note whose checksum fails, and says so", async () => {
    const src = await fresh()
    await src.create({ title: "Fine" })
    await src.create({ title: "Tampered" })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false, format: "zip" })
    const entries = await readZip(out.blob)
    const json = JSON.parse(new TextDecoder().decode(await entries.get("backup.json")!.read()))
    json.notes.find((x: { note: Note }) => x.note.title === "Tampered").note.title = "Edited by hand"
    const forged = await writeZip([{ name: "backup.json", data: new TextEncoder().encode(JSON.stringify(json)) as Uint8Array<ArrayBuffer> }])
    const opened = await openBackup(forged)
    expect(opened.damaged.size).toBe(1)
    const dest = await fresh()
    const r = await applyImport({ store: dest, vault: null, opened, mode: "merge", includeSettings: false })
    expect(r.added).toBe(1)
    expect(r.problems).toHaveLength(1)
    expect(r.problems[0].message).toMatch(/checksum/)
    expect(dest.getSnapshot().map((x) => x.title)).toEqual(["Fine"])
  })

  it("rejects files that aren't backups", async () => {
    await expect(openBackup(new Blob(["hello"]))).rejects.toThrow(/isn't a Notes backup/)
    await expect(openBackup(await writeZip([{ name: "x.txt", data: new Uint8Array(1) }]))).rejects.toThrow(/no backup.json/)
    await expect(openBackup(await writeZip([{ name: "backup.json", data: new TextEncoder().encode("{\"format\":\"notes-backup\",\"formatVersion\":1}") as Uint8Array<ArrayBuffer> }]))).rejects.toThrow(/damaged or incomplete/)
  })

  it("a password-protected backup needs the password, and works with it", async () => {
    const src = await fresh()
    await src.create({ title: "Private-ish" })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false, password: "hunter22 hunter22", rounds: 1000 })
    expect(out.filename).toMatch(/\.notesbackup$/)
    expect(await text(out.blob)).not.toContain("Private-ish")
    await expect(openBackup(out.blob)).rejects.toBeInstanceOf(NeedsPassword)
    await expect(openBackup(out.blob, "wrong")).rejects.toBeInstanceOf(WrongPassword)
    expect((await openBackup(out.blob, "hunter22 hunter22")).file.notes[0].note.title).toBe("Private-ish")
  })
})

describe("single JSON file", () => {
  it("is the default, is plain readable JSON, and round-trips notes and pictures", async () => {
    const src = await fresh()
    const notes = await seed(src)
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    expect(out.filename).toMatch(/\.json$/)
    const raw = await text(out.blob)
    const parsed = JSON.parse(raw)
    expect(parsed.format).toBe("notes-backup")
    expect(parsed.blobData.pic1).toBe(btoa("hello"))
    expect(parsed.notes).toHaveLength(5)
    const dest = await fresh("u2")
    const opened = await openBackup(out.blob)
    expect(opened.damaged.size).toBe(0)
    const r = await applyImport({ store: dest, vault: null, opened, mode: "merge", includeSettings: false })
    expect(r).toMatchObject({ added: 5, picturesRestored: 1, problems: [] })
    expect(dest.get(notes.a.id)!.title).toBe("Shopping")
    expect(await text((await dest.db.get("blobs", "pic1"))!.blob)).toBe("hello")
    expect(await applyImport({ store: dest, vault: null, opened: await openBackup(out.blob), mode: "merge", includeSettings: false })).toMatchObject({ added: 0, unchanged: 5 })
  })

  it("can be password protected, and a damaged picture is reported, not imported", async () => {
    const src = await fresh()
    await src.create({ title: "P", attachments: [{ id: "pic1", name: "a.png", mime: "image/png", size: 5, path: null }] })
    await src.db.put("blobs", { id: "pic1", noteId: "x", blob: png("hello"), name: "a.png", mime: "image/png", queuedAt: 1 })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false, password: "long enough pw", rounds: 1000 })
    expect(out.filename).toMatch(/\.notesbackup$/)
    expect(await text(out.blob)).not.toContain("blobData")
    const ok = await openBackup(out.blob, "long enough pw")
    expect(ok.entries.has("blobs/pic1")).toBe(true)
    const plain = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    const bad = new Blob([(await text(plain.blob)).replace(btoa("hello"), btoa("jello"))])
    const dest = await fresh()
    const r = await applyImport({ store: dest, vault: null, opened: await openBackup(bad), mode: "merge", includeSettings: false })
    expect(r.added).toBe(1)
    expect(r.problems[0].message).toMatch(/damaged/)
  })

  it("rejects text that isn't a backup", async () => {
    await expect(openBackup(new Blob(["{\"hello\":1}"]))).rejects.toThrow(/isn't a Notes backup/)
  })
})

describe("label styles", () => {
  it("travel in the backup with their background pictures, and merge back newest first", async () => {
    const src = await fresh()
    await src.create({ title: "Tagged", labels: ["home", "work"] })
    const img = "data:image/webp;base64,AAAA"
    await src.setMeta("labelStyles", { home: { at: 5, icon: "house", colour: "mint", image: "img1", layout: "list" }, work: { at: 9, colour: "sky" } })
    await src.setMeta("labelimg:img1", img)
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    expect(out.file.problems).toEqual([])
    expect(out.file.extensions.labelStyles).toMatchObject({ styles: { home: { icon: "house", image: "img1" } }, images: { img1: img } })

    const dest = await fresh("u2")
    await dest.setMeta("labelStyles", { work: { at: 20, colour: "coral" } })   // newer here: kept
    const opened = await openBackup(out.blob)
    expect((await previewImport(opened, "merge", { store: dest, vault: null })).labelLooks).toBe(2)
    await applyImport({ store: dest, vault: null, opened, mode: "merge", includeSettings: false })
    expect(await dest.getMeta("labelStyles")).toMatchObject({ home: { icon: "house", colour: "mint" }, work: { colour: "coral" } })
    expect(await dest.getMeta("labelimg:img1")).toBe(img)
  })

  it("says so when a background picture can't be found", async () => {
    const src = await fresh()
    await src.setMeta("labelStyles", { home: { at: 5, image: "lost" } })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    expect(out.file.problems[0].message).toContain('"home"')
  })
})

describe("encrypted notes", () => {
  async function withSecret() {
    const store = await fresh()
    const vault = await vaultFor(store)
    const draft = { ...newNote("sec1", { title: "Bank", card: { holder: "M", nickname: "Main", issuer: "", number: "4111111111111111", expiry: "01/30", cvv: "123", network: "visa" as const, icon: "", theme: "sunset", virtual: false }, isCard: true, body: textToRich("pin is hidden"), ownerUid: "u1" }), sensitivity: "encrypted" as const }
    await vault.save(draft, draft)
    return { store, vault }
  }

  it("keeps encrypted notes sealed by default: no readable text in the file, and they come back unchanged", async () => {
    const { store, vault } = await withSecret()
    const out = await createBackup({ store, vault, groups: [], settings: null, readable: false, format: "zip" })
    const json = await text((await readZip(out.blob)).get("backup.json") ? new Blob([await (await readZip(out.blob)).get("backup.json")!.read()]) : out.blob)
    expect(json).not.toContain("4111111111111111")
    expect(json).not.toContain("pin is hidden")
    expect(out.file.encryptedNotes).toBe("sealed")
    expect(out.file.notes[0].exportedDecrypted).toBeUndefined()
    expect(out.file.notes[0].note.cipher).toBeTruthy()
    const dest = await fresh()
    await applyImport({ store: dest, vault: null, opened: await openBackup(out.blob), mode: "merge", includeSettings: false })
    expect(dest.get("sec1")!.cipher).toEqual(store.get("sec1")!.cipher)
    expect(dest.get("sec1")!.isCard).toBe(true)
    // The same key opens it on the other device
    const v2 = new Vault(dest, null, () => 5); await v2.ready
    expect((await vault.openForEditing(dest.get("sec1")!)).card!.number).toBe("4111111111111111")
  })

  it("readable export flags the note, and import seals it again with the current key", async () => {
    const { store, vault } = await withSecret()
    const out = await createBackup({ store, vault, groups: [], settings: null, readable: true })
    const rec = out.file.notes[0]
    expect(rec).toMatchObject({ exportedDecrypted: true })
    expect(rec.note).toMatchObject({ sensitivity: "encrypted", title: "Bank", cipher: null })
    expect(rec.note.card!.number).toBe("4111111111111111")
    expect(out.file.encryptedNotes).toBe("readable")

    // A fresh account with its own key, unlocked
    const dest = await fresh("u9")
    const v2 = await vaultFor(dest)
    const opened = await openBackup(out.blob)
    const r = await applyImport({ store: dest, vault: v2, opened, mode: "merge", includeSettings: false })
    expect(r).toMatchObject({ added: 1, problems: [] })
    const stored = await dest.db.get("notes", "sec1")
    expect(stored).toMatchObject({ sensitivity: "encrypted", title: "", bodyText: "" })
    expect(stored!.cipher).toBeTruthy()
    expect(stored!.card).toBeNull()
    expect(JSON.stringify(stored)).not.toContain("4111111111111111")
    expect((await v2.openForEditing(stored!)).card!.number).toBe("4111111111111111")
  })

  it("refuses to import readable encrypted notes as plain text when it can't encrypt them", async () => {
    const { store, vault } = await withSecret()
    const out = await createBackup({ store, vault, groups: [], settings: null, readable: true })
    const dest = await fresh("u9")      // no keys set up
    const opened = await openBackup(out.blob)
    const preview = await previewImport(opened, "merge", { store: dest, vault: null })
    expect(preview.summary.skip).toBe(1)
    const r = await applyImport({ store: dest, vault: null, opened, mode: "merge", includeSettings: false })
    expect(r.added).toBe(0)
    expect(r.problems[0].message).toMatch(/encrypted again/)
    expect(dest.getSnapshot()).toHaveLength(0)
    // Keys set up but locked: it is stopped in the same way, not saved readable
    const locked = await fresh("u9"); const v = await vaultFor(locked); await v.lock()
    const r2 = await applyImport({ store: locked, vault: v, opened, mode: "merge", includeSettings: false })
    expect(r2.added).toBe(0)
    expect(r2.problems[0].message).toMatch(/Unlock/)
    expect(locked.getSnapshot()).toHaveLength(0)
  })

  it("keeps a note sealed and reports it if it can't be opened for a readable export", async () => {
    const { store } = await withSecret()
    const out = await createBackup({ store, vault: null, groups: [], settings: null, readable: true })
    expect(out.file.problems[0].kind).toBe("decrypt-failed")
    expect(out.file.notes[0].exportedDecrypted).toBeUndefined()
    expect(out.file.notes[0].note.cipher).toBeTruthy()
  })

  it("never lets the plain encrypted note reach the store", async () => {
    const { store, vault } = await withSecret()
    const out = await createBackup({ store, vault, groups: [], settings: null, readable: true })
    const dest = await fresh("u9"); const v2 = await vaultFor(dest)
    await applyImport({ store: dest, vault: v2, opened: await openBackup(out.blob), mode: "copies", includeSettings: false })
    expect(contentDiffers(dest.getSnapshot()[0], dest.getSnapshot()[0])).toBe(false)
    for (const x of await dest.db.getAll("notes")) expect(x.title).toBe("")
  })

  it("moves a sealed note to a copy only by opening and sealing it again", async () => {
    const { store, vault } = await withSecret()
    const out = await createBackup({ store, vault, groups: [], settings: null, readable: false })
    const opened = await openBackup(out.blob)
    const r = await applyImport({ store, vault, opened, mode: "copies", includeSettings: false })
    expect(r.copies).toBe(1)
    const copy = store.getSnapshot().find((x) => x.id !== "sec1")!
    expect((await vault.openForEditing(copy)).title).toBe("Bank")
    // Locked: it can't be moved, and says so
    await vault.lock()
    const r2 = await applyImport({ store: await fresh(), vault, opened, mode: "copies", includeSettings: false })
    expect(r2.copies).toBe(0)
    expect(r2.problems[0].message).toMatch(/Unlock/)
  })
})

describe("note footer layout", () => {
  it("travels in the backup and the newer arrangement wins", async () => {
    const src = await fresh()
    await src.setMeta("footerLayout", { at: 50, shown: ["settings", "labels"], hidden: ["pin"] })
    const out = await createBackup({ store: src, vault: null, groups: [], settings: null, readable: false })
    const dest = await fresh("u2")
    const opened = await openBackup(out.blob)
    expect((await previewImport(opened, "merge", { store: dest, vault: null })).footerLayout).toBe(true)
    await applyImport({ store: dest, vault: null, opened, mode: "merge", includeSettings: false })
    expect(await dest.getMeta("footerLayout")).toMatchObject({ at: 50, shown: expect.arrayContaining(["settings", "labels"]) })
    const newer = await fresh("u3")
    await newer.setMeta("footerLayout", { at: 99, shown: ["settings"], hidden: [] })
    await applyImport({ store: newer, vault: null, opened, mode: "merge", includeSettings: false })
    expect((await newer.getMeta<{ at: number }>("footerLayout"))?.at).toBe(99)
  })
})
