import { describe, expect, it } from "vitest"
import { noteIdFromUrl, noteReference } from "./noteLink"

describe("note links", () => {
  it("reads the note id from the query string", () => {
    expect(noteIdFromUrl("?note=abc-123")).toBe("abc-123")
    expect(noteIdFromUrl("?invite=x")).toBeNull()
    expect(noteIdFromUrl("?note=")).toBeNull()
  })
  it("never includes the title of an encrypted note", () => {
    const base = { id: "n1", title: "Bank PIN", type: "text" }
    expect(noteReference({ ...base, sensitivity: "none" })).toContain("Title: Bank PIN")
    const enc = noteReference({ ...base, sensitivity: "encrypted" })
    expect(enc).not.toContain("Bank PIN")
    expect(enc).toContain("Note ID: n1")
    expect(enc).toContain("?note=n1")
  })
})
