import { afterEach, describe, expect, it, vi } from "vitest"
import { createSession, downloadPick } from "./googlePhotos"

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))
afterEach(() => vi.unstubAllGlobals())

describe("google photos picker", () => {
  it("opens the picker with /autoclose and reads Google's polling rhythm", async () => {
    vi.stubGlobal("fetch", vi.fn(() => reply({ id: "s1", pickerUri: "https://photos.google.com/picker/abc", pollingConfig: { pollInterval: "4s", timeoutIn: "300s" } })))
    const s = await createSession("tok")
    expect(s).toEqual({ id: "s1", pickerUri: "https://photos.google.com/picker/abc/autoclose", pollMs: 4000, timeoutMs: 300000 })
  })

  it("refuses videos and sends the token when downloading", async () => {
    const f = vi.fn((url: string) => url.includes("mediaItems")
      ? reply({ mediaItems: [{ type: "PHOTO", mediaFile: { baseUrl: "https://lh3.example/x", mimeType: "image/jpeg", filename: "a.jpg" } }] })
      : Promise.resolve(({ ok: true, blob: async () => new Blob(["x"], { type: "image/jpeg" }) })))
    vi.stubGlobal("fetch", f)
    const file = await downloadPick("tok", { id: "s1", pickerUri: "", pollMs: 1, timeoutMs: 1 })
    expect(file.name).toBe("a.jpg")
    expect(f).toHaveBeenLastCalledWith("https://lh3.example/x=w2048-h2048", { headers: { Authorization: "Bearer tok" } })
    vi.stubGlobal("fetch", vi.fn(() => reply({ mediaItems: [{ type: "VIDEO", mediaFile: { baseUrl: "u" } }] })))
    await expect(downloadPick("tok", { id: "s1", pickerUri: "", pollMs: 1, timeoutMs: 1 })).rejects.toThrow(/video/)
  })
})
