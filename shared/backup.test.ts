import { describe, expect, it } from "vitest"
import { BACKUP_FORMAT, BACKUP_VERSION, BackupFormatError, applyContent, canonical, deriveId, noteChecksum, parseBackup, planImport, remapIds, restoreAttachments, summarise, toBackupNote, type BackupFile, type BackupNote } from "./backup"
import { newNote, type Note } from "./model"
import { embedNode } from "./embeds"

const rec = async (n: Note, extra: Partial<BackupNote> = {}): Promise<BackupNote> => ({ id: n.id, sha256: await noteChecksum(n), note: n, ...extra })
const file = async (notes: Note[]): Promise<BackupFile> => ({
  format: BACKUP_FORMAT, formatVersion: BACKUP_VERSION, appVersion: "0.0.0", exportedAt: 1000, source: "web", encryptedNotes: "none",
  counts: { notes: notes.length, trashed: 0, archived: 0, labels: 0, pictures: 0, picturesBytes: 0, encrypted: 0, locked: 0, shared: 0, skippedDeletedMarkers: 0 },
  notes: await Promise.all(notes.map((n) => rec(n))), blobs: [], labels: [], groups: [], settings: null, extensions: {}, problems: []
})
const opts = (local: Note[] = [], mode: "merge" | "copies" | "replace" = "merge") => ({ mode, local, damaged: new Set<string>(), canEverSeal: true, copyId: (id: string) => `copy-${id}` })

describe("backup format", () => {
  it("parses what it writes, and keeps unknown fields", async () => {
    const f = await file([newNote("a", { title: "A" })])
    const text = JSON.stringify({ ...f, somethingNew: 1, extensions: { labelThemes: { x: 1 } } })
    const back = parseBackup(text)
    expect(back.notes[0].note.title).toBe("A")
    expect(back.extensions.labelThemes).toEqual({ x: 1 })
    expect((back as unknown as Record<string, unknown>).somethingNew).toBe(1)
  })

  it("rejects anything that isn't a backup, in plain words", () => {
    expect(() => parseBackup("nope")).toThrow(BackupFormatError)
    expect(() => parseBackup("{}")).toThrow(/isn't a Notes backup/)
    expect(() => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, formatVersion: 99 }))).toThrow(/newer version/)
  })

  it("rejects malformed notes and checksums", async () => {
    const f = await file([newNote("a")])
    const bad = (mut: (x: Record<string, any>) => void) => { const c = JSON.parse(JSON.stringify(f)); mut(c); return JSON.stringify(c) }
    expect(() => parseBackup(bad((c) => { c.notes[0].note.type = "poem" }))).toThrow(/damaged or incomplete/)
    expect(() => parseBackup(bad((c) => { c.notes[0].sha256 = "xyz" }))).toThrow(BackupFormatError)
    expect(() => parseBackup(bad((c) => { c.notes[0].note.labels = "work" }))).toThrow(BackupFormatError)
    expect(() => parseBackup(bad((c) => { delete c.notes }))).toThrow(BackupFormatError)
    expect(() => parseBackup(bad((c) => { c.notes[0].note.sensitivity = "secret" }))).toThrow(BackupFormatError)
  })

  it("checksums don't depend on key order, and notice any change", async () => {
    const n = newNote("a", { title: "A" })
    const shuffled = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(n).reverse()))) as Note
    expect(canonical(n)).toBe(canonical(shuffled))
    expect(await noteChecksum(n)).toBe(await noteChecksum(shuffled))
    expect(await noteChecksum({ ...n, title: "B" })).not.toBe(await noteChecksum(n))
  })

  it("strips what ties a note to an account or to other people", () => {
    const n = newNote("a", { ownerUid: "u1", updatedBy: "u1", readers: ["u2"], people: { u2: { name: "X", email: "x@y.z", photoURL: null } }, recentOps: ["op"], sharedWith: ["u2"] })
    const out = toBackupNote(n)
    expect(out.ownerUid).toBeNull()
    expect(out.readers).toEqual([])
    expect(out.people).toEqual({})
    expect(JSON.stringify(out)).not.toContain("x@y.z")
  })
})

describe("planning an import", () => {
  const old = newNote("a", { title: "Old", updatedAt: 100 })
  const newer = { ...old, title: "Newer", updatedAt: 200 }

  it("adds what's missing, skips what's the same, and the second import is a no-op", async () => {
    const f = await file([old])
    expect(planImport(f, opts())[0].verdict).toBe("add")
    expect(planImport(f, opts([old]))[0].verdict).toBe("same")
  })

  it("merge keeps whichever side is newer, never overwriting quietly", async () => {
    expect(planImport(await file([newer]), opts([old]))[0].verdict).toBe("update")
    expect(planImport(await file([old]), opts([newer]))[0].verdict).toBe("keep")
  })

  it("brings back a note deleted for good as a copy, not under the same id", async () => {
    const gone = { ...old, deletedAt: 5, title: "" }
    const p = planImport(await file([old]), opts([gone]))[0]
    expect(p.verdict).toBe("copy")
    expect(p.newId).toBe("copy-a")
  })

  it("copies mode gives everything a new id, and an earlier copy counts as already there", async () => {
    const f = await file([old])
    expect(planImport(f, opts([], "copies"))[0]).toMatchObject({ verdict: "copy", newId: "copy-a" })
    expect(planImport(f, opts([{ ...old, id: "copy-a" }], "copies"))[0].verdict).toBe("same")
  })

  it("replace takes the backup's version even when this device's is newer", async () => {
    expect(planImport(await file([old]), opts([newer], "replace"))[0].verdict).toBe("update")
  })

  it("leaves out damaged notes, and notes that need a key that isn't there", async () => {
    const enc = newNote("e", { sensitivity: "encrypted", title: "Secret" })
    const f = await file([old, enc])
    f.notes[1].exportedDecrypted = true
    const plan = planImport(f, { ...opts(), damaged: new Set(["a"]), canEverSeal: false })
    expect(plan.map((p) => p.verdict)).toEqual(["damaged", "skip"])
    expect(summarise(plan)).toMatchObject({ damaged: 1, skip: 1, add: 0 })
  })

  it("flags readable encrypted notes as needing the key, and sealed ones as needing it only to move", async () => {
    const readable = newNote("r", { sensitivity: "encrypted", title: "Plain now" })
    const sealed = newNote("s", { sensitivity: "encrypted", cipher: { v: 1, iv: "", ct: "", keyId: "k" } })
    const f = await file([readable, sealed])
    f.notes[0].exportedDecrypted = true
    const merge = planImport(f, opts())
    expect(merge.map((p) => p.needsUnlock)).toEqual([true, false])
    expect(planImport(f, opts([], "copies")).map((p) => p.needsUnlock)).toEqual([true, true])
    expect(merge[1].title).toBe("")
  })
})

describe("restoring notes", () => {
  it("applyContent keeps this device's account fields and drops shares", () => {
    const local = newNote("a", { ownerUid: "me", rev: 4, sharedWith: ["x"], title: "Old" })
    const inc = newNote("a", { title: "New", colour: "red", sharedWith: ["someone"], groupIds: ["g"], rev: 9 })
    const out = applyContent(local, inc, "me")
    expect(out).toMatchObject({ title: "New", colour: "red", rev: 4, ownerUid: "me", sharedWith: ["x"] })
    const fresh = applyContent(undefined, inc, "me")
    expect(fresh).toMatchObject({ rev: 0, ownerUid: "me", sharedWith: [], groupIds: [] })
  })

  it("keeps a picture's upload path if the server already has it, else uploads again", () => {
    const a = { id: "p", name: "p", mime: "image/png", size: 1, path: "notes/old/p" }
    expect(restoreAttachments([a], new Set(["p"]), undefined)[0].path).toBeNull()
    expect(restoreAttachments([a], new Set(), undefined)[0].path).toBe("notes/old/p")
    expect(restoreAttachments([{ ...a, path: null }], new Set(["p"]), [a])[0].path).toBe("notes/old/p")
  })

  it("remaps included notes and picture ids in text", () => {
    const body = { type: "doc", content: [embedNode("a", "A"), { type: "paragraph", content: [{ type: "text", text: "a" }] }] }
    const out = remapIds(body, new Map([["a", "b"]]))!
    expect(out.content![0].attrs!.noteId).toBe("b")
    expect(out.content![1].content![0].text).toBe("a")
  })

  it("derives the same copy id every time, and different ones for different notes", async () => {
    expect(await deriveId("1", "a")).toBe(await deriveId("1", "a"))
    expect(await deriveId("1", "a")).not.toBe(await deriveId("1", "b"))
    expect(await deriveId("1", "a")).not.toBe(await deriveId("2", "a"))
    expect(await deriveId("1", "a")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})
