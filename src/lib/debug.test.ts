import { describe, expect, it } from "vitest"
import { scrub } from "./debug"

describe("scrub", () => {
  it("hides emails, tokens and long ids", () => {
    expect(scrub("failed for a.b@example.com")).toBe("failed for [email]")
    expect(scrub("token: abc123")).toBe("token: [hidden]")
    expect(scrub("GET /x?key=SECRET&a=1")).toBe("GET /x?key=[hidden]&a=1")
    expect(scrub("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY.abcdefghijk")).toBe("jwt [token]")
    expect(scrub("id " + "a".repeat(40))).toBe("id [long-id]")
  })
  it("caps length", () => { expect(scrub("x ".repeat(500)).length).toBeLessThanOrEqual(400) })
})
