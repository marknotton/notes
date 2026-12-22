import { describe, expect, it, vi } from "vitest"

vi.mock("./admin", () => ({ db: {} }))
const { proxyFetch } = await import("./variableFetch")

type Get = NonNullable<Parameters<typeof proxyFetch>[2]>
const base = { method: "GET" as const, headers: [["Authorization", "Bearer tok"]] as [string, string][], body: "" }

describe("variable requests through the server", () => {
  it("refuses private and odd addresses", async () => {
    for (const url of ["http://127.0.0.1/", "http://localhost/", "http://169.254.169.254/latest", "https://example.com:6379/", "file:///etc/passwd", "http://user:pw@example.com/"]) {
      await expect(proxyFetch({ ...base, url }, undefined, async () => ({ status: 200, body: "x" })), url).rejects.toThrow()
    }
  })

  it("sends the headers to the site asked", async () => {
    const seen: Record<string, string>[] = []
    const get: Get = async (_u, r) => { seen.push(r.headers); return { status: 200, body: '{"a":1}' } }
    expect(await proxyFetch({ ...base, url: "https://api.example.com/x" }, undefined, get)).toEqual({ status: 200, body: '{"a":1}' })
    expect(seen[0].Authorization).toBe("Bearer tok")
  })

  it("drops hop-by-hop headers", async () => {
    let sent: Record<string, string> = {}
    await proxyFetch({ ...base, headers: [["Host", "evil"], ["Content-Length", "1"], ["X-Key", "k"]], url: "https://api.example.com/x" }, undefined, async (_u, r) => { sent = r.headers; return { status: 200, body: "" } })
    expect(Object.keys(sent)).toEqual(["X-Key"])
  })

  it("doesn't pass headers or a body to a different host after a redirect", async () => {
    const calls: { host: string, headers: Record<string, string>, method: string, body: string }[] = []
    const get: Get = async (u, r) => {
      calls.push({ host: u.host, headers: r.headers, method: r.method, body: r.body })
      return u.host === "api.example.com" ? { status: 302, location: "https://other.example.net/y", body: "" } : { status: 200, body: "ok" }
    }
    await proxyFetch({ url: "https://api.example.com/x", method: "POST", headers: [["Authorization", "Bearer tok"]], body: "secret body" }, undefined, get)
    expect(calls[1]).toEqual({ host: "other.example.net", headers: {}, method: "GET", body: "" })
  })

  it("keeps headers on a redirect within the same host, and checks where it goes", async () => {
    const get: Get = async (u, r) => (u.pathname === "/x" ? { status: 301, location: "/y", body: "" } : { status: 200, body: r.headers.Authorization ?? "none" })
    expect((await proxyFetch({ ...base, url: "https://api.example.com/x" }, undefined, get)).body).toBe("Bearer tok")
    const toPrivate: Get = async () => ({ status: 302, location: "http://169.254.169.254/", body: "" })
    await expect(proxyFetch({ ...base, url: "https://api.example.com/x" }, undefined, toPrivate)).rejects.toThrow(/public internet/)
  })

  it("reports an error status without echoing the request", async () => {
    const err = await proxyFetch({ ...base, url: "https://api.example.com/x" }, undefined, async () => ({ status: 401, body: "no" })).catch((e: Error) => e)
    expect((err as Error).message).toBe("The server answered 401")
    expect((err as Error).message).not.toMatch(/tok|example/)
  })
})
