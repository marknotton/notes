import http from "node:http"
import https from "node:https"
import type { LookupFunction } from "node:net"
import { HttpsError, onCall } from "firebase-functions/v2/https"
import { z } from "zod"
import { RateLimiter } from "./api/ratelimit"
import { UnfurlError, checkUrl, safeLookup } from "./unfurl"

// ── Web requests for variables ───────────────────────────────────────────────
// A variable can ask for its answer through the server, for public sites that
// don't allow requests from browsers (no CORS). Same guards as link previews: public
// addresses only, standard ports, the checked address pinned for the connection,
// redirects re-checked. Extra care because this carries the person's headers:
// nothing is logged or stored, and a redirect to another host drops the headers and
// body, so a token can't be handed to a different site. It can't reach anything on
// the person's own network, by design.

const MAX_BYTES = 1024 * 1024
const TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 3
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "connection", "transfer-encoding", "upgrade", "te", "trailer", "proxy-authorization", "proxy-connection", "expect", "keep-alive"])

export interface ProxyRequest { url: string, method: "GET" | "POST", headers: [string, string][], body: string }
export interface ProxyResult { status: number, body: string }
type Once = (u: URL, req: { method: string, headers: Record<string, string>, body: string }, lookup: LookupFunction) => Promise<{ status: number, location?: string, body: string }>

const target = (raw: string): URL => {
  try { return checkUrl(raw) } catch (e) { throw new UnfurlError(e instanceof Error ? e.message.replace(/can('| )t be previewed|can be previewed/, (m) => (m.includes("t be") ? "can't be reached" : "can be reached")) : "That address can't be reached") }
}

const once: Once = (u, req, lookup) => new Promise((resolve, reject) => {
  const mod = u.protocol === "https:" ? https : http
  const r = mod.request(u, { method: req.method, lookup, timeout: TIMEOUT_MS, headers: { "user-agent": "NotesVariables/1.0", accept: "application/json,text/plain;q=0.9,*/*;q=0.5", ...req.headers, ...(req.body ? { "content-length": String(Buffer.byteLength(req.body)) } : {}) } }, (res) => {
    const status = res.statusCode ?? 0
    if (status >= 300 && status < 400 && res.headers.location) { res.resume(); return resolve({ status, location: res.headers.location, body: "" }) }
    const chunks: Buffer[] = []
    let size = 0
    res.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BYTES) { r.destroy(); resolve({ status, body: Buffer.concat(chunks).toString("utf8") }) } else chunks.push(c) })
    res.on("end", () => resolve({ status, body: Buffer.concat(chunks).toString("utf8") }))
    res.on("error", reject)
  })
  r.on("timeout", () => r.destroy(new UnfurlError("It took too long to answer")))
  r.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "EBLOCKED" ? new UnfurlError(e.message) : e instanceof UnfurlError ? e : new UnfurlError("The site couldn't be reached")))
  if (req.body) r.write(req.body)
  r.end()
})

/** Makes the request. Exported for tests, which pass their own `get` */
export async function proxyFetch(input: ProxyRequest, lookup: LookupFunction = safeLookup, get: Once = once): Promise<ProxyResult> {
  let u = target(input.url)
  let req = {
    method: input.method,
    headers: Object.fromEntries(input.headers.filter(([k]) => !FORBIDDEN_HEADERS.has(k.toLowerCase())).map(([k, v]) => [k, v])),
    body: input.method === "POST" ? input.body : ""
  }
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const r = await get(u, req, lookup)
    if (r.location) {
      const next = target(new URL(r.location, u).toString())
      // Another host gets a plain request: no headers, no body, so a token isn't passed along
      if (next.host !== u.host) req = { method: "GET", headers: {}, body: "" }
      else if (r.status !== 307 && r.status !== 308) req = { ...req, method: "GET", body: "" }
      u = next
      continue
    }
    if (r.status >= 400) throw new UnfurlError(`The server answered ${r.status}`)
    return { status: r.status, body: r.body }
  }
  throw new UnfurlError("Too many redirects")
}

const limiter = new RateLimiter(60)
const Input = z.object({
  url: z.string().trim().min(8).max(2048),
  method: z.enum(["GET", "POST"]),
  headers: z.array(z.tuple([z.string().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/), z.string().max(2048).regex(/^[^\r\n\0]*$/)])).max(12),
  body: z.string().max(8192)
})

export const variableFetch = onCall({ timeoutSeconds: 20, memory: "256MiB" }, async (req) => {
  const uid = req.auth?.uid
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first")
  if (limiter.take(uid)) throw new HttpsError("resource-exhausted", "Too many requests at once. Try again in a minute")
  const parsed = Input.safeParse(req.data)
  if (!parsed.success) throw new HttpsError("invalid-argument", "That request isn't valid")
  try { return await proxyFetch(parsed.data) } catch (e) {
    // The message never includes the request: only what went wrong
    if (e instanceof UnfurlError) throw new HttpsError("failed-precondition", e.message)
    throw new HttpsError("unavailable", "The site couldn't be reached")
  }
})
