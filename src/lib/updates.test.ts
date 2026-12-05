import { describe, expect, it } from "vitest"
import { isNewer } from "./updates"

describe("version comparison", () => {
  it("compares numerically, part by part", () => {
    expect(isNewer("0.2.0", "0.1.9")).toBe(true)
    expect(isNewer("1.10.0", "1.9.3")).toBe(true)
    expect(isNewer("v1.0.0", "1.0.0")).toBe(false)
    expect(isNewer("0.9.9", "1.0.0")).toBe(false)
  })
})
