import { describe, expect, it } from "vitest"
import { activeTypers, typingLabel, TYPING_MS } from "./presence"

const s = (uid: string, name: string, seenAt: number) => ({ uid, name, stamp: 1, seenAt })

describe("activeTypers", () => {
  it("lists others seen recently, never us or history", () => {
    const now = 100000
    const seen = [s("me", "Mark", now - 100), s("a", "Sam", now - 1000), s("b", "Lizzie", now - TYPING_MS - 1), s("c", "Old", 0)]
    expect(activeTypers(seen, now, "me")).toEqual(["Sam"])
  })
  it("falls back to Someone", () => { expect(activeTypers([s("a", "", 5)], 10, "me")).toEqual(["Someone"]) })
})

describe("typingLabel", () => {
  it("reads naturally", () => {
    expect(typingLabel([])).toBe("")
    expect(typingLabel(["Sam"])).toBe("Sam is typing…")
    expect(typingLabel(["Sam", "Lizzie"])).toBe("Sam and Lizzie are typing…")
    expect(typingLabel(["a", "b", "c"])).toBe("3 people are typing…")
  })
})
