import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

vi.mock("./admin", () => ({ db: {}, FieldValue: {} }))
const { eventFor, sign, summary } = await import("./webhooks")

describe("webhooks", () => {
  it("names the event", () => {
    expect(eventFor(null, { rev: 1 })).toBe("note.created")
    expect(eventFor({ rev: 1 }, { rev: 2 })).toBe("note.updated")
    expect(eventFor({ rev: 2 }, { rev: 3, deletedAt: 5 })).toBe("note.deleted")
  })

  it("never includes the content of sensitive notes", () => {
    const s = summary("n1", { title: "PIN codes", bodyText: "1234", sensitivity: "locked", items: [{ id: "a", text: "x", done: false }] })
    expect(s).toMatchObject({ title: null, text: null, items: null, sensitive: true })
  })

  it("drops deleted checklist items", () => {
    const s = summary("n1", { title: "List", items: [{ id: "a", text: "Milk", done: false }, { id: "b", text: "", done: false, deleted: true }] })
    expect(s.items).toEqual([{ id: "a", text: "Milk", done: false }])
  })

  it("signs the exact body with HMAC-SHA256", () => {
    const body = JSON.stringify({ event: "note.updated" })
    expect(sign("secret", body)).toBe(`sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`)
  })
})
