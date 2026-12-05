import { describe, expect, it, vi } from "vitest"

vi.mock("./admin", () => ({ db: {}, FieldValue: {}, bucket: () => ({}) }))
vi.mock("firebase-functions/v2/firestore", () => ({ onDocumentWritten: () => () => {} }))
const { removedFiles } = await import("./notes")

describe("removedFiles", () => {
  it("lists pictures that were removed, ignoring ones not uploaded yet", () => {
    const before = { attachments: [{ path: "notes/n/a" }, { path: "notes/n/b" }, { path: null }] }
    const after = { attachments: [{ path: "notes/n/b" }] }
    expect(removedFiles(before, after)).toEqual(["notes/n/a"])
    expect(removedFiles(undefined, after)).toEqual([])
    expect(removedFiles(after, { attachments: [] })).toEqual(["notes/n/b"])
  })
})
