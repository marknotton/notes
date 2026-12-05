import { Readability } from "@mozilla/readability"
import { createHash } from "node:crypto"
import { lookup as dnsLookup } from "node:dns"
import http from "node:http"
import https from "node:https"
import { BlockList, isIP, type LookupFunction } from "node:net"
import { HttpsError, onCall } from "firebase-functions/v2/https"
import { parseHTML } from "linkedom"
import { z } from "zod"
import { db } from "./admin"
import { RateLimiter } from "./api/ratelimit"

// ── Link previews ─────────────────────────────────────────────────────────────
// Fetches a page on the server (so the app needn't, and pages can't see who's
// reading) and returns its title, description and image. Guarded against
// being used to reach private networks: http(s) on standard ports only, every
// address checked after DNS, the checked address pinned for the connection
// (no DNS rebinding), redirects re-checked, 2 MB and 8 second limits.

export interface Preview { url: string, title?: string, description?: string, image?: string, siteName?: string }

const MAX_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 8000
const MAX_REDIRECTS = 5
const CACHE_DAYS = 7

const blocked = new BlockList()
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4]
] as const) blocked.addSubnet(net, bits, "ipv4")
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2001:db8::", 32], ["100::", 64]
] as const) blocked.addSubnet(net, bits, "ipv6")

/** True only for addresses on the public internet */
export function isPublicIp(ip: string): boolean {
  const v = isIP(ip)
  if (!v) return false
  if (v === 6) {
    const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPublicIp(mapped[1])
    if (/^::ffff:/i.test(ip)) return false
    return !blocked.check(ip, "ipv6")
  }
  return !blocked.check(ip, "ipv4")
}

export class UnfurlError extends Error {}

/** Checks a URL is one we're willing to fetch at all (before DNS) */
export function checkUrl(raw: string): URL {
  let u: URL
  try { u = new URL(raw) } catch { throw new UnfurlError("That isn't a valid link") }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new UnfurlError("Only http and https links can be previewed")
  if (u.username || u.password) throw new UnfurlError("Links with a username or password can't be previewed")
  if (u.port && u.port !== "80" && u.port !== "443") throw new UnfurlError("Only links on standard ports can be previewed")
  const host = u.hostname.replace(/^\[|\]$/g, "")
  if (isIP(host) && !isPublicIp(host)) throw new UnfurlError("That address isn't on the public internet")
  if (/^(localhost|.*\.local|.*\.localhost|.*\.internal|metadata\.google\.internal)$/i.test(host)) throw new UnfurlError("That address isn't on the public internet")
  u.hash = ""
  return u
}

/** DNS lookup that refuses non-public addresses. Used by the connection itself, so what's checked is what's used */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0)
    const list = addresses as { address: string, family: number }[]
    if (!list.length || list.some((a) => !isPublicIp(a.address))) {
      return callback(Object.assign(new Error("That address isn't on the public internet"), { code: "EBLOCKED" }), "", 0)
    }
    if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: typeof list) => void)(null, list)
    else callback(null, list[0].address, list[0].family)
  })
}

interface Fetched { url: string, type: string, body: string }

function getOnce(u: URL, lookup: LookupFunction): Promise<{ status: number, location?: string, type: string, body: string }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http
    const req = mod.request(u, {
      method: "GET", lookup, timeout: TIMEOUT_MS,
      headers: { "user-agent": "NotesLinkPreview/1.0 (+https://notes.marknotton.uk)", accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5", "accept-language": "en-GB,en;q=0.8" }
    }, (res) => {
      const status = res.statusCode ?? 0
      const type = String(res.headers["content-type"] ?? "")
      if (status >= 300 && status < 400) { res.resume(); return resolve({ status, location: res.headers.location, type, body: "" }) }
      const chunks: Buffer[] = []
      let size = 0
      res.on("data", (c: Buffer) => {
        size += c.length
        if (size > MAX_BYTES) { req.destroy(); resolve({ status, type, body: Buffer.concat(chunks).toString("utf8") }) } else chunks.push(c)
      })
      res.on("end", () => resolve({ status, type, body: Buffer.concat(chunks).toString("utf8") }))
      res.on("error", reject)
    })
    req.on("timeout", () => req.destroy(new UnfurlError("The page took too long to respond")))
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "EBLOCKED" ? new UnfurlError(e.message) : e instanceof UnfurlError ? e : new UnfurlError("The page couldn't be reached")))
    req.end()
  })
}

/** Fetches a page, re-checking every redirect */
export async function safeFetch(raw: string, lookup: LookupFunction = safeLookup, get = getOnce): Promise<Fetched> {
  let u = checkUrl(raw)
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const r = await get(u, lookup)
    if (r.location) { u = checkUrl(new URL(r.location, u).toString()); continue }
    if (r.status >= 400) throw new UnfurlError(`The page returned an error (${r.status})`)
    return { url: u.toString(), type: r.type, body: r.body }
  }
  throw new UnfurlError("Too many redirects")
}

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim()
  return t ? (t.length > n ? `${t.slice(0, n - 1)}…` : t) : undefined
}

/** Reads a page's title, description and image from its HTML or JSON */
export function parsePreview(f: Fetched): Preview {
  const host = new URL(f.url).hostname.replace(/^www\./, "")
  if (/json/i.test(f.type)) {
    let pretty = f.body
    try { pretty = JSON.stringify(JSON.parse(f.body), null, 2) } catch { /* keep raw */ }
    return { url: f.url, title: `${host}${new URL(f.url).pathname}`, description: clip(pretty, 300), siteName: host }
  }
  if (!/html|xml/i.test(f.type) && f.type) return { url: f.url, title: decodeURIComponent(new URL(f.url).pathname.split("/").pop() || host), siteName: host }
  const { document } = parseHTML(f.body)
  const meta = (...keys: string[]) => {
    for (const k of keys) {
      const el = document.querySelector(`meta[property="${k}"], meta[name="${k}"]`)
      const v = el?.getAttribute("content")
      if (v?.trim()) return v
    }
    return undefined
  }
  const abs = (v?: string) => {
    if (!v) return undefined
    try { const x = new URL(v, f.url); return x.protocol === "https:" || x.protocol === "http:" ? x.toString() : undefined } catch { return undefined }
  }
  let description = meta("og:description", "twitter:description", "description")
  if (!description) {
    try { description = new Readability(document as unknown as Document).parse()?.excerpt ?? undefined } catch { /* no article */ }
  }
  return {
    url: f.url,
    title: clip(meta("og:title", "twitter:title") ?? document.querySelector("title")?.textContent, 200),
    description: clip(description, 300),
    image: abs(meta("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src")),
    siteName: clip(meta("og:site_name", "application-name"), 80) ?? host
  }
}

const limiter = new RateLimiter(30)
const Input = z.object({ url: z.string().trim().min(8).max(2048) })

export const unfurl = onCall({ timeoutSeconds: 20, memory: "256MiB" }, async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")
  if (limiter.take(uid)) throw new HttpsError("resource-exhausted", "Too many link previews at once. Try again in a minute")
  const parsed = Input.safeParse(req.data)
  if (!parsed.success) throw new HttpsError("invalid-argument", "That isn't a valid link")
  let url: URL
  try { url = checkUrl(parsed.data.url) } catch (e) { throw new HttpsError("invalid-argument", (e as Error).message) }
  const key = createHash("sha256").update(url.toString()).digest("hex")
  const ref = db.doc(`unfurlCache/${key}`)
  const hit = await ref.get()
  if (hit.exists && Date.now() - (hit.get("fetchedAt") as number) < CACHE_DAYS * 86_400_000) return { ...(hit.get("preview") as Preview), url: url.toString() }
  try {
    const preview = { ...parsePreview(await safeFetch(url.toString())), url: url.toString() }
    const clean = Object.fromEntries(Object.entries(preview).filter(([, v]) => v !== undefined)) as unknown as Preview
    await ref.set({ preview: clean, fetchedAt: Date.now() })
    return clean
  } catch (e) {
    if (e instanceof UnfurlError) throw new HttpsError("failed-precondition", e.message)
    throw new HttpsError("unavailable", "The page couldn't be reached")
  }
})
