import { describe, expect, it } from "vitest"
import { imageName, pickScale } from "./cardImage"

describe("pickScale", () => {
  it("draws a normal card at twice the size", () => expect(pickScale(560, 800, 3)).toBe(2))
  it("follows a plain screen's pixel ratio", () => expect(pickScale(560, 800, 1)).toBe(1))
  it("never goes below 1 for a short card on a low-density screen", () => expect(pickScale(560, 800, 0.5)).toBeGreaterThanOrEqual(1))
  it("backs off for a very tall card so it stays under the canvas limit", () => {
    const s = pickScale(560, 12000, 2)
    expect(s).toBeLessThan(2)
    expect(560 * s * 12000 * s).toBeLessThanOrEqual(12_000_000)
  })
  it("keeps a floor so the text stays readable", () => expect(pickScale(560, 90000, 2)).toBe(0.5))
})

describe("imageName", () => {
  it("makes a tidy file name", () => expect(imageName("Dinner plans: Friday!")).toBe("dinner-plans-friday.png"))
  it("drops accents", () => expect(imageName("Café crème", "jpg")).toBe("cafe-creme.jpg"))
  it("falls back for an empty or symbol-only title", () => { expect(imageName("")).toBe("note.png"); expect(imageName("🎉🎉")).toBe("note.png") })
  it("keeps it short", () => expect(imageName("a".repeat(200)).length).toBeLessThanOrEqual(52))
})
