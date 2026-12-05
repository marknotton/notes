import { describe, expect, it, vi } from "vitest"

vi.mock("./admin", () => ({ db: {} }))
const { checkUrl, isPublicIp, parsePreview, safeFetch } = await import("./unfurl")

describe("address checks", () => {
  it("allows public addresses only", () => {
    for (const ip of ["8.8.8.8", "151.101.1.69", "2606:4700::1111"]) expect(isPublicIp(ip)).toBe(true)
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "224.0.0.1", "not an ip"]) {
      expect(isPublicIp(ip), ip).toBe(false)
    }
  })

  it("refuses unsafe links before fetching", () => {
    for (const u of ["ftp://example.com", "file:///etc/passwd", "http://localhost/", "http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/latest", "http://example.com:8080/", "http://user:pw@example.com/", "http://metadata.google.internal/", "http://printer.local/"]) {
      expect(() => checkUrl(u), u).toThrow()
    }
    expect(checkUrl("https://example.com/a#frag").toString()).toBe("https://example.com/a")
  })
})

describe("fetching", () => {
  type Get = NonNullable<Parameters<typeof safeFetch>[2]>
  const redirectTo = (location: string): Get => async (u) => u.pathname === "/start" ? { status: 302, location, type: "", body: "" } : { status: 200, type: "text/html", body: "<title>ok</title>" }

  it("follows safe redirects and refuses ones to private addresses or odd ports", async () => {
    expect((await safeFetch("https://example.com/start", undefined, redirectTo("/next"))).url).toBe("https://example.com/next")
    await expect(safeFetch("https://example.com/start", undefined, redirectTo("http://169.254.169.254/latest/meta-data"))).rejects.toThrow(/public internet/)
    await expect(safeFetch("https://example.com/start", undefined, redirectTo("http://localhost/"))).rejects.toThrow(/public internet/)
    await expect(safeFetch("https://example.com/start", undefined, redirectTo("http://example.com:6379/"))).rejects.toThrow(/standard ports/)
  })

  it("gives up after too many redirects", async () => {
    await expect(safeFetch("https://example.com/start", undefined, async () => ({ status: 302, location: "/start", type: "", body: "" }))).rejects.toThrow(/Too many/)
  })

  it("the lookup refuses hosts whose DNS points somewhere private", async () => {
    const { safeLookup } = await import("./unfurl")
    await expect(new Promise((ok, fail) => safeLookup("localhost", {}, (e, a) => (e ? fail(e) : ok(a))))).rejects.toThrow(/public internet/)
  })

  it("reads previews from HTML", () => {
    const p = parsePreview({ url: "https://www.example.com/post", type: "text/html", body: '<title>T</title><meta property="og:title" content="A page"><meta name="description" content="About it"><meta property="og:image" content="/pic.png">' })
    expect(p).toMatchObject({ title: "A page", description: "About it", image: "https://www.example.com/pic.png", siteName: "example.com" })
  })

  it("pretty-prints JSON", () => {
    const p = parsePreview({ url: "https://api.example.com/v1/status", type: "application/json", body: '{"ok":true}' })
    expect(p.title).toBe("api.example.com/v1/status")
    expect(p.description).toContain('"ok": true')
  })
})
