import { describe, expect, it, vi } from "vitest"
import { BLANK_CARD, newNote, type Note } from "../../../shared/model"
import { textToRich } from "../../../shared/text"
import type { NoteStore } from "../store/noteStore"
import { createKeys, hashPin } from "./crypto"
import { Vault } from "./vault"

vi.mock("../firebase", () => ({ firebase: () => { throw new Error("no network in tests") } }))

/** Just enough of NoteStore for the vault, with the same "never store plain encrypted notes" guard */
function fakeStore() {
  const notes = new Map<string, Note>()
  const meta = new Map<string, unknown>()
  return {
    notes,
    get: (id: string) => notes.get(id),
    getSnapshot: () => [...notes.values()],
    getMeta: async <T,>(k: string) => meta.get(k) as T | undefined,
    setMeta: async (k: string, v: unknown) => { meta.set(k, v) },
    put: async (n: Note) => {
      if (n.sensitivity === "encrypted" && (n.title || n.body || n.items.length)) throw new Error("plaintext")
      const saved = { ...n, rev: n.rev + 1, updatedAt: Date.now() }
      notes.set(n.id, saved)
      return saved
    },
    meta
  }
}

async function setUp() {
  const store = fakeStore()
  const { file } = await createKeys("correct horse", 1000)
  store.meta.set("keys", file)
  store.meta.set("pin", await hashPin("1234", 1000))
  const vault = new Vault(store as unknown as NoteStore, null, () => 5)
  await vault.ready
  return { store, vault }
}

const plain = (id = "n1") => newNote(id, { title: "Secret", body: textToRich("Hello"), bodyText: "Hello" })

describe("vault", () => {
  it("unlocks signed-in notes offline from the key file kept on this device", async () => {
    const store = fakeStore()
    const { file } = await createKeys("correct horse", 1000)
    store.meta.set("keys", file)
    const vault = new Vault(store as unknown as NoteStore, "u1", () => 5)
    await vault.ready // firebase() throws here, like having no connection
    await vault.unlock("correct horse")
    expect(vault.encryptedOpen).toBe(true)
  })

  it("stores encrypted notes only as ciphertext, and shows them decrypted while unlocked", async () => {
    const { store, vault } = await setUp()
    await vault.unlock("correct horse")
    const draft = { ...plain(), sensitivity: "encrypted" as const }
    const { note } = await vault.save(draft, draft)
    const stored = store.get("n1")!
    expect(stored.title).toBe("")
    expect(stored.bodyText).toBe("")
    expect(stored.cipher?.ct).toBeTruthy()
    expect(note.title).toBe("Secret")
    expect(vault.reveal(stored)?.title).toBe("Secret")
  })

  it("keeps bank card details only inside the ciphertext", async () => {
    const { store, vault } = await setUp()
    await vault.unlock("correct horse")
    const card = { ...BLANK_CARD, number: "5412751234565245", cvv: "719", holder: "M Notton" }
    const draft = { ...plain(), sensitivity: "encrypted" as const, card, isCard: true }
    await vault.save(draft, draft)
    const stored = store.get("n1")!
    expect(JSON.stringify(stored)).not.toContain("5412751234565245")
    expect(stored.card).toBeNull()
    expect(stored.isCard).toBe(true)
    expect(vault.reveal(stored)?.card?.cvv).toBe("719")
  })

  it("refuses to save card details in a note that isn't encrypted", async () => {
    const { vault } = await setUp()
    await vault.unlock("correct horse")
    const draft = { ...plain(), card: { ...BLANK_CARD, number: "4111111111111111" } }
    await expect(vault.save(draft, draft)).rejects.toThrow(/encrypted/)
  })

  it("forgets the key and the decrypted copies on lock", async () => {
    const { store, vault } = await setUp()
    await vault.unlock("correct horse")
    const draft = { ...plain(), sensitivity: "encrypted" as const }
    await vault.save(draft, draft)
    await vault.lock()
    expect(vault.encryptedOpen).toBe(false)
    expect(vault.reveal(store.get("n1")!)).toBeNull()
    await expect(vault.openForEditing(store.get("n1")!)).rejects.toThrow()
  })

  it("merges a change that arrived meanwhile on the decrypted text", async () => {
    const { store, vault } = await setUp()
    await vault.unlock("correct horse")
    const first = { ...plain(), sensitivity: "encrypted" as const, items: [] }
    const { note: original } = await vault.save(first, first)
    // Another device changes the colour meanwhile
    const other = await vault.openForEditing(store.get("n1")!)
    await vault.save(other, { ...other, colour: "sage" })
    // This editor changes the title from the older copy
    const { note } = await vault.save(original, { ...original, title: "Renamed" })
    expect(note.title).toBe("Renamed")
    expect(note.colour).toBe("sage")
    expect((await vault.openForEditing(store.get("n1")!)).title).toBe("Renamed")
  })

  it("decrypting a note stores it as plain text again", async () => {
    const { store, vault } = await setUp()
    await vault.unlock("correct horse")
    const enc = { ...plain(), sensitivity: "encrypted" as const }
    const { note } = await vault.save(enc, enc)
    await vault.save(note, { ...note, sensitivity: "none" })
    expect(store.get("n1")!.title).toBe("Secret")
    expect(store.get("n1")!.cipher).toBeNull()
  })

  it("refuses to encrypt a note with pictures", async () => {
    const { vault } = await setUp()
    await vault.unlock("correct horse")
    const n = { ...plain(), sensitivity: "encrypted" as const, attachments: [{ id: "a", name: "x.webp", mime: "image/webp", size: 1, width: 1, height: 1, path: null }] } as Note
    await expect(vault.save(n, n)).rejects.toThrow(/Pictures/)
  })

  it("locked notes open with the PIN or the passphrase", async () => {
    const { vault } = await setUp()
    const locked = { ...plain(), sensitivity: "locked" as const }
    expect(vault.isOpen(locked)).toBe(false)
    await expect(vault.unlockPin("0000")).rejects.toThrow()
    await vault.unlockPin("1234")
    expect(vault.isOpen(locked)).toBe(true)
    await vault.lock()
    await vault.unlock("correct horse")
    expect(vault.isOpen(locked)).toBe(true)
  })
})
