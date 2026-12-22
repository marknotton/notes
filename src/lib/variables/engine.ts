import { useSyncExternalStore } from "react"
import { call, firebase, firebaseConfigured } from "../firebase"
import {
  asNumber, collectDefs, depsOf, evaluateAll, expand, isDue, isNetwork, nameKey, parseHeaders, readAnswer, refreshOrder, scriptRefs, show,
  type Live, type Val, type VariableDef
} from "../../../shared/variables"
import type { RichNode } from "../../../shared/model"
import { fillSecrets } from "./secrets"
import { runScript, type FetchReq, type FetchRes } from "./sandbox"
import { isTrusted } from "./trust"

// ── Working variables out on this device ──────────────────────────────────────
// Fixed values and formulas are worked out as needed (shared/variables.ts). This
// file looks after the live answers of web and script variables: asking, keeping
// the last answer per device (so cards and other notes show it, and offline still
// has something), refreshing while a note is open, and never running anything in
// a note that hasn't been trusted. Answers are not written back to the note, so a
// refresh never makes a sync. Encrypted notes keep theirs in memory only.

const KEY = "notes.variableLive"
const MAX_BYTES = 1_000_000
const MIN_RETRY_MS = 60_000
const REQUEST_TIMEOUT_MS = 15_000

type Store = Record<string, Record<string, Live>>
const live = new Map<string, Record<string, Live>>()
const memoryOnly = new Set<string>()
let version = 0
const listeners = new Set<() => void>()

try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Store
  for (const [id, v] of Object.entries(raw)) live.set(id, v)
} catch { /* nothing saved */ }

function persist() {
  const out: Store = {}
  // Newest first, so a full store drops the oldest notes
  const entries = [...live.entries()].filter(([id]) => !memoryOnly.has(id))
    .sort((a, b) => Math.max(0, ...Object.values(b[1]).map((l) => l.at)) - Math.max(0, ...Object.values(a[1]).map((l) => l.at)))
  let size = 0
  for (const [id, v] of entries) {
    size += JSON.stringify(v).length + id.length
    if (size > MAX_BYTES) break
    out[id] = v
  }
  try { localStorage.setItem(KEY, JSON.stringify(out)) } catch { /* unavailable */ }
}

const notify = () => { version++; listeners.forEach((l) => l()) }
export const subscribeLive = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const liveVersion = () => version
export const liveFor = (noteId: string): Record<string, Live | undefined> => (noteId ? live.get(noteId) ?? {} : {})

/** Re-renders when any live answer changes */
export function useLiveVersion() { return useSyncExternalStore(subscribeLive, liveVersion) }

/** Forgets a note's answers (a note deleted for good, or made encrypted) */
export function forgetNote(noteId: string) { if (live.delete(noteId)) { persist(); notify() } }

function put(noteId: string, name: string, l: Live, keep: boolean) {
  if (!keep) memoryOnly.add(noteId); else memoryOnly.delete(noteId)
  live.set(noteId, { ...(live.get(noteId) ?? {}), [nameKey(name)]: l })
  persist()
  notify()
}

// ── Asking the web ──

const hint = (url: string) =>
  typeof location !== "undefined" && location.protocol === "https:" && /^http:/i.test(url)
    ? "This page is on https, so the browser won't call an http:// address. Use an https address, or the desktop or Android app"
    : "Couldn't reach it. Check the address, and that the site allows requests from browsers (CORS). “Ask the server” can help for public sites"

function checkedUrl(raw: string): string {
  let u: URL
  try { u = new URL(raw.trim()) } catch { throw new Error("That isn't a web address") }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http and https addresses work")
  return u.toString()
}

/** One request, sent straight from this device. `{secret.x}` is filled in only here, at the last moment */
async function direct(req: FetchReq): Promise<FetchRes> {
  const url = checkedUrl(fillSecrets(req.url))
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS)
  try {
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, fillSecrets(String(v))]))
    const res = await fetch(url, {
      method: req.method, headers, body: req.method === "POST" && req.body ? fillSecrets(req.body) : undefined,
      signal: ctl.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer"
    })
    const body = (await res.text()).slice(0, 1_000_000)
    if (!res.ok) throw new Error(`The server answered ${res.status}`)
    return { status: res.status, body }
  } catch (e) {
    if (e instanceof Error && /^(The server|The secret|That isn't|Only http)/.test(e.message)) throw e
    if (e instanceof DOMException && e.name === "AbortError") throw new Error("It took too long to answer")
    // Never pass on the browser's own message: it can quote the address, secrets and all
    throw new Error(hint(req.url))
  } finally { clearTimeout(timer) }
}

/** The same request, made by our server for sites that block browsers. Can't reach your own network */
async function viaServer(req: FetchReq): Promise<FetchRes> {
  if (!firebaseConfigured || !firebase().auth.currentUser) throw new Error("“Ask the server” needs you to be signed in")
  const url = checkedUrl(fillSecrets(req.url))
  const headers = Object.entries(req.headers).map(([k, v]) => [k, fillSecrets(String(v))] as [string, string])
  try {
    return await call<{ url: string, method: string, headers: [string, string][], body: string }, FetchRes>("variableFetch", { url, method: req.method, headers, body: req.method === "POST" ? fillSecrets(req.body) : "" })
  } catch (e) {
    const m = e instanceof Error ? e.message.replace(/^Firebase: /, "") : ""
    throw new Error(m && !/internal|unavailable/i.test(m) ? m : "The server couldn't make that request")
  }
}

const request = (req: FetchReq, proxy: boolean) => (proxy ? viaServer(req) : direct(req))

// ── Refreshing ──

export interface RefreshOpts {
  noteId: string
  doc: RichNode | null
  /** False for encrypted notes: answers stay in memory and are never written to this device */
  persist: boolean
  /** Ask now, whatever the refresh time says. `only` limits it to one variable (and what it reads) */
  force?: boolean
  only?: string
  /** Skip the trust check. Only for a person who has just looked at the variable and pressed Run */
  trusted?: boolean
}

const inflight = new Map<string, Promise<void>>()
const tried = new Map<string, number>()

/** Brings web and script variables up to date. Never throws: failures are kept with the variable */
export async function refreshNote(o: RefreshOpts): Promise<void> {
  const defs = collectDefs(o.doc)
  if (![...defs.values()].some((d) => isNetwork(d.kind))) return
  if (!o.trusted && !isTrusted(o.noteId, defs)) return
  let order = refreshOrder(defs)
  if (o.only) {
    const need = new Set<string>()
    const add = (k: string) => { if (need.has(k)) return; need.add(k); const d = defs.get(k); if (d) for (const dep of depsOf(d)) add(dep) }
    add(nameKey(o.only))
    order = order.filter((d) => need.has(nameKey(d.name)))
  }
  for (const d of order) {
    const key = `${o.noteId}/${nameKey(d.name)}`
    const cur = liveFor(o.noteId)[nameKey(d.name)]
    const now = Date.now()
    if (!o.force && (!isDue(d, cur, now) || now - (tried.get(key) ?? 0) < MIN_RETRY_MS)) continue
    let p = inflight.get(key)
    if (!p) {
      tried.set(key, now)
      p = refreshOne(o, defs, d).finally(() => inflight.delete(key))
      inflight.set(key, p)
    }
    await p
  }
}

async function refreshOne(o: RefreshOpts, defs: Map<string, VariableDef>, d: VariableDef): Promise<void> {
  const key = nameKey(d.name)
  const before = liveFor(o.noteId)[key]
  try {
    const computed = evaluateAll(defs, liveFor(o.noteId))
    // What this variable reads, as text. A dependency that failed with nothing to show stops this one too
    const read = (n: string): Val => {
      const c = computed.get(nameKey(n))
      if (!c || (c.error && c.value === undefined)) throw new Error(`${n}: ${c?.error ?? "no such variable"}`)
      return c.value as Val
    }
    let text: string
    if (d.kind === "http") {
      const fill = (t: string) => expand(t, (n) => read(n))
      const headers = Object.fromEntries(parseHeaders(fill(d.headers)))
      const res = await request({ url: fill(d.url), method: d.method, headers, body: fill(d.body) }, d.proxy)
      text = readAnswer(res.body, d.path, d.format)
    } else {
      const vars: Record<string, Val> = {}
      for (const n of scriptRefs(d.expr)) { if (n !== key) { const v = read(n); const num = asNumber(v); vars[n] = typeof v === "string" && num !== null ? num : v } }
      const out = await runScript(d.expr, vars, (r) => request({ ...r, url: expand(r.url, (n) => read(n)) }, d.proxy))
      text = d.format.trim() ? d.format.replace(/\{v\}/g, show(out)) : show(out)
    }
    put(o.noteId, d.name, { value: text.slice(0, 2000), at: Date.now() }, o.persist)
  } catch (e) {
    // Keep what was last known, and say why it isn't fresh
    put(o.noteId, d.name, { value: before?.value ?? d.value, at: before?.at ?? 0, error: e instanceof Error ? e.message : "Couldn't refresh" }, o.persist)
  }
}
