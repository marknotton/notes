import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { cleanName, parseRefresh, pkceMatches, redirectMatches, validChallenge, validRedirectUri, withParams } from "./pure"

const verifier = "a".repeat(50)
const challenge = createHash("sha256").update(verifier).digest("base64url")

describe("PKCE", () => {
  it("accepts the matching verifier only", () => {
    expect(validChallenge(challenge)).toBe(true)
    expect(pkceMatches(verifier, challenge)).toBe(true)
    expect(pkceMatches("b".repeat(50), challenge)).toBe(false)
    expect(pkceMatches("short", challenge)).toBe(false)
    expect(validChallenge("plain-text-challenge")).toBe(false)
  })
})

describe("redirect addresses", () => {
  it("allows https and loopback http, nothing else", () => {
    expect(validRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true)
    expect(validRedirectUri("http://localhost:8080/cb")).toBe(true)
    expect(validRedirectUri("http://127.0.0.1/cb")).toBe(true)
    for (const bad of ["http://evil.example/cb", "javascript:alert(1)", "https://a.example/cb#frag", "https://user:pw@a.example/cb", "app://cb", "nonsense", 5]) expect(validRedirectUri(bad)).toBe(false)
  })
  it("matches exactly, except the port on loopback", () => {
    expect(redirectMatches(["https://a.example/cb"], "https://a.example/cb")).toBe(true)
    expect(redirectMatches(["https://a.example/cb"], "https://a.example/cb2")).toBe(false)
    expect(redirectMatches(["https://a.example/cb"], "https://a.example:444/cb")).toBe(false)
    expect(redirectMatches(["http://localhost:1/cb"], "http://localhost:5555/cb")).toBe(true)
    expect(redirectMatches(["http://localhost:1/cb"], "http://localhost:5555/other")).toBe(false)
  })
  it("adds parameters safely", () => {
    expect(withParams("https://a.example/cb?x=1", { code: "c", state: "s s", skip: undefined })).toBe("https://a.example/cb?x=1&code=c&state=s+s")
  })
})

it("trims client names", () => {
  expect(cleanName("  <b>Claude</b>\n\n  Desktop ")).toBe("b Claude /b Desktop")
  expect(cleanName(undefined)).toBe("An app")
  expect(cleanName("x".repeat(200)).length).toBe(60)
})

describe("refresh tokens", () => {
  it("split the same way whatever characters the secret holds", () => {
    const id = "g_AbCdEfGh12345678"
    for (const secret of ["a".repeat(43), "_".repeat(43), "-".repeat(43), "a_b-".repeat(10) + "abc", `x${"_".repeat(41)}y`]) {
      expect(parseRefresh(`ntr_${id}_${secret}`)).toEqual({ grantId: id, secret })
    }
    expect(parseRefresh(`ntr_${id}_short`)).toBeNull()
    expect(parseRefresh("nts_whatever")).toBeNull()
    expect(parseRefresh(undefined)).toBeNull()
  })
})
