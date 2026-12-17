import { describe, expect, it } from "vitest"
import { DEFAULT_SETTINGS, sanitiseSettings } from "./settings"

describe("sanitiseSettings", () => {
  it("returns defaults for junk", () => {
    expect(sanitiseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(sanitiseSettings("nope")).toEqual(DEFAULT_SETTINGS)
  })
  it("keeps valid values and clamps numbers", () => {
    const s = sanitiseSettings({ theme: "dark", cardWidth: 9999, radius: -5, accent: "#ABCDEF", layout: "list" })
    expect(s.theme).toBe("dark")
    expect(s.cardWidth).toBe(420)
    expect(s.radius).toBe(0)
    expect(s.accent).toBe("#ABCDEF")
    expect(s.layout).toBe("list")
  })
  it("drops invalid enums and accents", () => {
    const s = sanitiseSettings({ theme: "purple", accent: "red" })
    expect(s.theme).toBe("system")
    expect(s.accent).toBeNull()
  })
})

describe("pictureMaxHeight", () => {
  it("stays within 60 to 600 and falls back to the default", () => {
    expect(sanitiseSettings({ pictureShape: "16:9", pictureMaxHeight: 5000 }).pictureMaxHeight).toBe(600)
    expect(sanitiseSettings({ pictureShape: "16:9", pictureMaxHeight: 3 }).pictureMaxHeight).toBe(60)
    expect(sanitiseSettings({ pictureMaxHeight: "tall" }).pictureMaxHeight).toBe(420)
  })
})

describe("pictureShape", () => {
  it("defaults to 16:9 and reads the old natural height as match", () => {
    expect(sanitiseSettings({}).pictureShape).toBe("16:9")
    expect(sanitiseSettings({ pictureHeight: "natural" }).pictureShape).toBe("match")
    expect(sanitiseSettings({ pictureShape: "4:3" }).pictureShape).toBe("4:3")
    expect(sanitiseSettings({ pictureShape: "weird" }).pictureShape).toBe("16:9")
  })
})

it("drops the old 220px default but keeps a chosen one", () => {
  expect(sanitiseSettings({ pictureMaxHeight: 220 }).pictureMaxHeight).toBe(420)
  expect(sanitiseSettings({ pictureShape: "match", pictureMaxHeight: 220 }).pictureMaxHeight).toBe(220)
})
