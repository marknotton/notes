import { describe, expect, it } from "vitest"
import { FOOTER_IDS, arrangeFooter, defaultFooter, isDefaultFooter, mergeFooter, resetFooter, sanitiseFooter } from "./footer"

describe("footer layout", () => {
  it("starts with every default button and the rest in the spare row", () => {
    const d = defaultFooter()
    expect([...d.shown, ...d.hidden].sort()).toEqual([...FOOTER_IDS].sort())
    expect(d.shown).toContain("settings")
    expect(d.hidden).toContain("pin")
    expect(isDefaultFooter(d)).toBe(true)
  })

  it("always keeps note settings in the footer, and every button in exactly one row", () => {
    const l = sanitiseFooter({ shown: ["labels", "labels", "bogus", 4], hidden: ["settings", "labels", "reminder"], at: 5 })
    expect(l.shown).toContain("settings")
    expect(l.hidden).not.toContain("settings")
    expect(l.shown.filter((x) => x === "labels")).toHaveLength(1)
    expect(l.hidden).not.toContain("labels")
    expect([...l.shown, ...l.hidden].sort()).toEqual([...FOOTER_IDS].sort())
    expect(l.at).toBe(5)
  })

  it("puts buttons added later where they start by default", () => {
    const l = sanitiseFooter({ shown: ["settings", "reminder"], hidden: [], at: 3 })
    expect(l.shown).toEqual(expect.arrayContaining(["settings", "reminder", "colour"]))
    expect(l.hidden).toContain("pin")
  })

  it("copes with junk", () => {
    expect(sanitiseFooter(null)).toEqual(defaultFooter())
    expect(sanitiseFooter("x")).toEqual(defaultFooter())
    expect(sanitiseFooter({ shown: "labels", at: "now" }).at).toBe(0)
  })

  it("keeps the order people choose", () => {
    const l = arrangeFooter(["settings", "archive", "labels"], ["reminder"], 10)
    expect(l.shown.slice(0, 3)).toEqual(["settings", "archive", "labels"])
    expect(l.hidden[0]).toBe("reminder")
    expect(isDefaultFooter(l)).toBe(false)
  })

  it("the newer arrangement wins whole, and a reset counts as one", () => {
    const mine = arrangeFooter(["settings"], [], 10)
    const theirs = arrangeFooter(["labels", "settings"], [], 20)
    expect(mergeFooter(mine, theirs)).toBe(theirs)
    expect(mergeFooter(theirs, mine)).toBe(theirs)
    const reset = resetFooter(30)
    expect(mergeFooter(theirs, reset).at).toBe(30)
    expect(isDefaultFooter(reset)).toBe(true)
  })
})
