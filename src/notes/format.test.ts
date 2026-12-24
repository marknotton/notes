import { describe, expect, it } from "vitest"
import { editedTitle, formatEditedBy, lastEditor } from "./format"

const n = (extra = {}) => ({ updatedAt: Date.now() - 5 * 60_000, updatedBy: "me", updatedVia: null, people: { sam: { name: "Sam", email: "", photoURL: null } }, sharedWith: [] as string[], groupIds: [] as string[], ...extra })

describe("who edited last", () => {
  it("says nothing about you on a note that isn't shared", () => {
    expect(lastEditor(n(), "me")).toBeNull()
    expect(formatEditedBy(n(), "me")).toBe("Edited 5 min ago")
  })
  it("says 'you' on a shared note, and names someone else", () => {
    expect(formatEditedBy(n({ sharedWith: ["sam"] }), "me")).toBe("Edited 5 min ago by you")
    expect(formatEditedBy(n({ sharedWith: ["sam"], updatedBy: "sam" }), "me")).toBe("Edited 5 min ago by Sam")
    expect(lastEditor(n({ updatedBy: "nobody-known" }), "me")).toBe("someone else")
  })
  it("names the AI agent, on any note", () => {
    expect(formatEditedBy(n({ updatedVia: "Claude" }), "me")).toBe("Edited 5 min ago by Claude")
    expect(editedTitle(n({ updatedVia: "Claude" }), "me")).toContain("by Claude (AI agent or API)")
  })
  it("adds the time once it's a day old", () => {
    expect(formatEditedBy(n({ updatedAt: Date.now() - 3 * 86_400_000 }), "me")).toMatch(/^Edited .+, \d\d:\d\d$/)
  })
})
