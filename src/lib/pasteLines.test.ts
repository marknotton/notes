import { describe, expect, it } from "vitest"
import { decodeEntities, pastedLines } from "./pasteLines"

describe("pastedLines", () => {
  it("splits at line breaks, trims and skips blanks", () => {
    expect(pastedLines("20L refuse bags\r\n  Double cream \n\n\nEggs\n")).toEqual(["20L refuse bags", "Double cream", "Eggs"])
  })
  it("leaves single lines to paste as usual", () => {
    expect(pastedLines("just one\n")).toBeNull()
    expect(pastedLines("")).toBeNull()
  })
  it("decodes entities", () => {
    expect(pastedLines("Kids&#39; toothpaste\nTea &amp; coffee")).toEqual(["Kids' toothpaste", "Tea & coffee"])
  })
})

describe("decodeEntities", () => {
  it("handles numeric, hex and named, and ignores unknowns", () => {
    expect(decodeEntities("&#39; &#x27; &quot; &bogus; &#0;")).toBe("' ' \" &bogus; &#0;")
  })
})
