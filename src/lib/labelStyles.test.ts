import { describe, expect, it } from "vitest"
import { DEFAULT_SETTINGS } from "./settings"
import { effectiveSettings, isStyled, layoutPatch, mergeStyles, renameStyle, resetStyle, sanitiseStyle, sanitiseStyles } from "./labelStyles"

describe("sanitiseStyle", () => {
  it("keeps valid choices and drops junk", () => {
    const s = sanitiseStyle({ at: 5, icon: "rocket", colour: "sky", layout: "list", cardWidth: 9999, density: "huge", pictureShape: "1:1", showCardMeta: "yes", image: "bad id!" })!
    expect(s).toEqual({ at: 5, icon: "rocket", colour: "sky", layout: "list", cardWidth: 420, pictureShape: "1:1" })
  })
  it("keeps a light or dark mode and drops anything else", () => {
    expect(sanitiseStyle({ at: 1, mode: "dark" })!.mode).toBe("dark")
    expect(sanitiseStyle({ at: 1, mode: "neon" })!.mode).toBeUndefined()
  })
  it("accepts custom hex colours but not the no-colour value", () => {
    expect(sanitiseStyle({ at: 1, colour: "#AABBCC" })!.colour).toBe("#AABBCC")
    expect(sanitiseStyle({ at: 1, colour: "default" })!.colour).toBeUndefined()
    expect(sanitiseStyle("nope")).toBeNull()
  })
  it("drops unusable entries from a map", () => {
    expect(Object.keys(sanitiseStyles({ Work: { at: 1, icon: "briefcase" }, Bad: 3, "": { at: 1 } }))).toEqual(["Work"])
  })
})

describe("mergeStyles", () => {
  it("lets the newest edit win per label", () => {
    const a = { Work: { at: 10, icon: "briefcase" }, Home: { at: 30, colour: "sky" } }
    const b = { Work: { at: 20, icon: "laptop" }, Home: { at: 5, colour: "coral" }, Fun: { at: 1, icon: "star" } }
    expect(mergeStyles(a, b, 100)).toEqual({ Work: { at: 20, icon: "laptop" }, Home: { at: 30, colour: "sky" }, Fun: { at: 1, icon: "star" } })
  })
  it("carries a reset to the other device, then tidies it away once old", () => {
    const styled = { Work: { at: 10, icon: "briefcase" } }
    const reset = { Work: resetStyle(styled.Work, "all", 20) }
    expect(mergeStyles(styled, reset, 30)).toEqual({ Work: { at: 20 } })
    expect(mergeStyles(styled, reset, 20 + 31 * 86_400_000)).toEqual({})
  })
})

describe("resetStyle", () => {
  const s = { at: 1, icon: "rocket", colour: "sky", layout: "list" as const, cardWidth: 300 }
  it("resets one section at a time", () => {
    expect(resetStyle(s, "appearance", 2)).toEqual({ at: 2, layout: "list", cardWidth: 300 })
    expect(resetStyle(s, "layout", 2)).toEqual({ at: 2, icon: "rocket", colour: "sky" })
    expect(isStyled(resetStyle(s, "all", 2))).toBe(false)
  })
})

describe("renameStyle", () => {
  it("moves the style to the new name", () => {
    const out = renameStyle({ Work: { at: 1, icon: "briefcase" } }, "Work", "Job", 9)
    expect(out.Job).toEqual({ at: 9, icon: "briefcase" })
    expect(isStyled(out.Work)).toBe(false)
  })
})

describe("effectiveSettings", () => {
  it("overlays only what the label chose", () => {
    const e = effectiveSettings(DEFAULT_SETTINGS, { at: 1, layout: "list", icon: "star" })
    expect(e.layout).toBe("list")
    expect(e.cardWidth).toBe(DEFAULT_SETTINGS.cardWidth)
    expect(effectiveSettings(DEFAULT_SETTINGS, { at: 1, icon: "star" })).toBe(DEFAULT_SETTINGS)
  })
  it("keeps only layout keys from a settings patch", () => {
    expect(layoutPatch({ layout: "grid", theme: "dark", pictureFit: "contain" })).toEqual({ layout: "grid", pictureFit: "contain" })
  })
})
