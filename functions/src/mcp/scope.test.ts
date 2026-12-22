import { describe, expect, it } from "vitest"
import { newNote, type Note } from "../../../shared/model"
import { AgentScope, grantFrom } from "./scope"

const n = (p: Partial<Note> = {}) => newNote("n1", { ownerUid: "me", readers: ["me"], labels: ["car"], ...p })
const scope = (g: Partial<{ labels: string[] | null, allowLocked: boolean, allowShared: boolean }> = {}) =>
  new AgentScope("me", { enabled: true, labels: ["Car"], allowLocked: false, allowShared: false, ...g })

describe("what a token can see", () => {
  it("hides encrypted notes and cards whatever the token allows", () => {
    const open = scope({ labels: null, allowLocked: true, allowShared: true })
    expect(open.canSee(n({ sensitivity: "encrypted" }))).toBe(false)
    expect(open.canSee(n({ isCard: true }))).toBe(false)
    expect(open.canSee(n({ card: { kind: "bank" } as unknown as Note["card"] }))).toBe(false)
    expect(open.canSee(n({ deletedAt: 5 }))).toBe(false)
  })
  it("hides locked notes unless allowed", () => {
    expect(scope().canSee(n({ sensitivity: "locked" }))).toBe(false)
    expect(scope({ allowLocked: true }).canSee(n({ sensitivity: "locked" }))).toBe(true)
  })
  it("hides shared notes unless allowed", () => {
    for (const p of [{ ownerUid: "other" }, { groupIds: ["g"] }, { sharedWith: ["x"] }]) {
      expect(scope().canSee(n(p))).toBe(false)
      expect(scope({ allowShared: true }).canSee(n(p))).toBe(true)
    }
  })
  it("matches labels without caring about case", () => {
    expect(scope().canSee(n({ labels: ["CAR", "other"] }))).toBe(true)
    expect(scope().canSee(n({ labels: ["home"] }))).toBe(false)
    expect(scope().canSee(n({ labels: [] }))).toBe(false)
    expect(scope({ labels: null }).canSee(n({ labels: [] }))).toBe(true)
  })
})

describe("what a token can change", () => {
  it("checks the note before and after", () => {
    const s = scope()
    const before = n()
    expect(() => s.assertWritable(before, { ...before, title: "x" })).not.toThrow()
    expect(() => s.assertWritable(before, { ...before, labels: [] })).toThrow(/label/)
    expect(() => s.assertWritable(before, { ...before, labels: ["car", "home"] })).toThrow(/can only add/)
    expect(() => s.assertWritable(before, { ...before, labels: ["car", "CAR"] })).not.toThrow()
    expect(() => s.assertWritable(n({ labels: ["home"] }), { ...before, labels: ["car"] })).toThrow(/doesn't exist/)
  })
  it("allows other labels the note already had to stay", () => {
    const s = scope()
    const before = n({ labels: ["car", "home"] })
    expect(() => s.assertWritable(before, { ...before, labels: ["car"] })).not.toThrow()
  })
  it("won't let a change make the note locked-out or shared", () => {
    const s = scope()
    const before = n()
    expect(() => s.assertWritable(before, { ...before, sensitivity: "locked" })).toThrow()
  })
})

describe("labels for a new note", () => {
  it("applies the one allowed label, asks when there are several, and refuses others", () => {
    expect(scope().labelsForCreate()).toEqual(["Car"])
    expect(scope({ labels: ["a", "b"] }).labelsForCreate(["B"])).toEqual(["B"])
    expect(() => scope({ labels: ["a", "b"] }).labelsForCreate()).toThrow(/one of these/)
    expect(() => scope().labelsForCreate(["home"])).toThrow(/only use/)
    expect(() => scope().labelsForCreate(["car", "home"])).toThrow(/only use/)
    expect(scope({ labels: null }).labelsForCreate(["x", " x "])).toEqual(["x"])
  })
})

describe("reading a token's mcp field", () => {
  it("only accepts an enabled grant", () => {
    expect(grantFrom(undefined)).toBeNull()
    expect(grantFrom({ enabled: false })).toBeNull()
    expect(grantFrom({ enabled: true })).toEqual({ enabled: true, labels: null, allowLocked: false, allowShared: false })
    expect(grantFrom({ enabled: true, labels: ["a", "", 4], allowLocked: true })?.labels).toEqual(["a"])
  })
})
