import { describe, expect, it } from "vitest"
import { newNote } from "../../../shared/model"
import { textToRich } from "../../../shared/text"
import { changePassphrase, checkPin, createKeys, decodeRecovery, encodeRecovery, hashPin, newRecoveryKey, openNote, random, sealNote, unlockWithPassphrase, unlockWithRecovery, WrongSecret } from "./crypto"

// Fewer PBKDF2 rounds keep the tests quick; the code path is the same
const ROUNDS = 1000

const sample = () => newNote("note-1", {
  title: "Bank details", body: textToRich("Sort code 00-00-00"), bodyText: "Sort code 00-00-00",
  items: [{ id: "a", text: "Call the bank", done: false, indent: 0, pos: 0, remindAt: null }], links: [{ url: "https://example.com" }],
  labels: ["money"], colour: "sage", pinned: true
})

describe("recovery keys", () => {
  it("round-trip through the printed form, forgiving spaces, case and look-alike letters", () => {
    const bytes = random(16)
    const code = encodeRecovery(bytes)
    expect(code).toMatch(/^([0-9A-Z]{4}-){6}[0-9A-Z]{2}$/)
    expect(decodeRecovery(code)).toEqual(bytes)
    expect(decodeRecovery(code.toLowerCase().replace(/-/g, " "))).toEqual(bytes)
    expect(decodeRecovery("not a key")).toBeNull()
  })
})

describe("keys", () => {
  it("unlock with the passphrase or the recovery key, and refuse wrong ones", async () => {
    const { file, raw, recoveryCode } = await createKeys("correct horse battery", ROUNDS)
    expect(file.passphrase.rounds).toBe(ROUNDS)
    expect(await unlockWithPassphrase(file, "correct horse battery")).toEqual(raw)
    expect(await unlockWithRecovery(file, recoveryCode)).toEqual(raw)
    await expect(unlockWithPassphrase(file, "wrong horse")).rejects.toBeInstanceOf(WrongSecret)
    await expect(unlockWithRecovery(file, encodeRecovery(random(16)))).rejects.toBeInstanceOf(WrongSecret)
    expect(JSON.stringify(file)).not.toContain("correct horse")
  })

  it("changing the passphrase or recovery key keeps the same data key", async () => {
    const { file, raw, recoveryCode } = await createKeys("first passphrase", ROUNDS)
    const changed = await changePassphrase(file, raw, "second passphrase", ROUNDS)
    expect(await unlockWithPassphrase(changed, "second passphrase")).toEqual(raw)
    await expect(unlockWithPassphrase(changed, "first passphrase")).rejects.toBeInstanceOf(WrongSecret)
    expect(await unlockWithRecovery(changed, recoveryCode)).toEqual(raw)
    const fresh = await newRecoveryKey(changed, raw)
    expect(await unlockWithRecovery(fresh.file, fresh.recoveryCode)).toEqual(raw)
    await expect(unlockWithRecovery(fresh.file, recoveryCode)).rejects.toBeInstanceOf(WrongSecret)
  })
})

describe("notes", () => {
  it("seal leaves nothing readable but layout, and open restores everything", async () => {
    const { file, raw } = await createKeys("passphrase here", ROUNDS)
    const sealed = await sealNote(sample(), raw, file.keyId)
    expect(sealed).toMatchObject({ title: "", body: null, bodyText: "", items: [], links: [], sensitivity: "encrypted", labels: ["money"], pinned: true })
    expect(JSON.stringify(sealed)).not.toMatch(/Bank|Sort code|Call the bank|example\.com/)
    const opened = await openNote(sealed, raw)
    expect(opened).toMatchObject({ title: "Bank details", bodyText: "Sort code 00-00-00", items: [{ text: "Call the bank" }], links: [{ url: "https://example.com" }] })
  })

  it("uses a fresh IV every time", async () => {
    const { file, raw } = await createKeys("passphrase here", ROUNDS)
    const a = await sealNote(sample(), raw, file.keyId)
    const b = await sealNote(sample(), raw, file.keyId)
    expect(a.cipher!.iv).not.toBe(b.cipher!.iv)
    expect(a.cipher!.ct).not.toBe(b.cipher!.ct)
  })

  it("detects tampering, the wrong key, and a cipher moved to another note", async () => {
    const { file, raw } = await createKeys("passphrase here", ROUNDS)
    const sealed = await sealNote(sample(), raw, file.keyId)
    const ct = Uint8Array.from(atob(sealed.cipher!.ct), (c) => c.charCodeAt(0))
    ct[5] ^= 1
    const tampered = { ...sealed, cipher: { ...sealed.cipher!, ct: btoa(String.fromCharCode(...ct)) } }
    await expect(openNote(tampered, raw)).rejects.toBeInstanceOf(WrongSecret)
    await expect(openNote(sealed, random(32))).rejects.toBeInstanceOf(WrongSecret)
    await expect(openNote({ ...sealed, id: "note-2" }, raw)).rejects.toBeInstanceOf(WrongSecret)
  })
})

describe("PINs", () => {
  it("check only the right PIN", async () => {
    const f = await hashPin("4821", 1000)
    expect(await checkPin("4821", f)).toBe(true)
    expect(await checkPin("4822", f)).toBe(false)
    expect(f.hash).not.toContain("4821")
  })
})
