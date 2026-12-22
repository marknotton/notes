import type { RichNode } from "./model"

// ── Variables ─────────────────────────────────────────────────────────────────
// A `variable` chip in a note's text reads like plain text but holds a value
// that can be worked out: a fixed value, a formula over other variables, a web
// request, or a script. The chip keeps its own definition (so it travels with the
// note: sync, encryption, backups) and the last value it showed (`value`), which
// is what exports, search, cards and the API see. Live values from web requests
// and scripts are kept per device, never in the note.
//
// This file is the pure part: names, references, the formula language, cycle
// detection and working values out. Nothing here touches the network or storage.

export type VariableKind = "ref" | "value" | "formula" | "http" | "script"
export type Val = string | number | boolean

/** The attrs of a `variable` node */
export interface VariableDef {
  name: string
  /** ref: another chip's variable used again here. Its own settings below are empty */
  kind: VariableKind
  /** value: the text. formula: the expression. script: the code */
  expr: string
  url: string
  method: "GET" | "POST"
  /** One "Name: value" per line */
  headers: string
  body: string
  /** Where the answer sits in a JSON reply, like data.items[0].temp. Empty: the whole reply */
  path: string
  /** How to show it, with {v} for the answer ("{v}°C"). Empty: as it is */
  format: string
  /** Ask the server to make the request (for sites that block browsers). Never reaches your own network */
  proxy: boolean
  /** Minutes between refreshes while the note is open. 0: only when asked */
  ttl: number
  /** The last value shown, kept with the note so every other place can read it */
  value: string
  /** When that value was worked out (ms) */
  at: number
}

export const BLANK_VARIABLE: VariableDef = { name: "", kind: "value", expr: "", url: "", method: "GET", headers: "", body: "", path: "", format: "", proxy: false, ttl: 15, value: "", at: 0 }
export const VARIABLE_NODE = "variable"
export const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/
/** Names that mean something inside {…} already */
export const RESERVED = new Set(["v", "secret"])
export const MAX_DEPTH = 12

export const isNetwork = (k: VariableKind) => k === "http" || k === "script"

/** Reads a node's attrs into a complete definition (older or hand-written nodes may miss fields) */
export function toDef(attrs: Record<string, unknown> | undefined): VariableDef {
  const a = attrs ?? {}
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "")
  const kind = (["ref", "value", "formula", "http", "script"] as const).includes(a.kind as VariableKind) ? (a.kind as VariableKind) : "value"
  const ttl = typeof a.ttl === "number" && a.ttl >= 0 ? Math.min(1440, Math.floor(a.ttl)) : 15
  return {
    name: s("name"), kind, expr: s("expr"), url: s("url"), method: a.method === "POST" ? "POST" : "GET", headers: s("headers"), body: s("body"),
    path: s("path"), format: s("format"), proxy: a.proxy === true, ttl, value: s("value"), at: typeof a.at === "number" ? a.at : 0
  }
}

export const nameKey = (n: string) => n.toLowerCase()

/** Every `variable` node in a document, in reading order */
export function variableNodes(doc: RichNode | null | undefined): RichNode[] {
  const out: RichNode[] = []
  const walk = (n: RichNode) => { if (n.type === VARIABLE_NODE) out.push(n); n.content?.forEach(walk) }
  if (doc) walk(doc)
  return out
}

/** The variables a note defines: the first chip with each name that isn't a plain reuse. Keyed by lower-case name */
export function collectDefs(doc: RichNode | null | undefined): Map<string, VariableDef> {
  const defs = new Map<string, VariableDef>()
  for (const n of variableNodes(doc)) {
    const d = toDef(n.attrs)
    if (d.kind === "ref" || !d.name) continue
    if (!defs.has(nameKey(d.name))) defs.set(nameKey(d.name), d)
  }
  return defs
}

// ── Showing values ──

export function show(v: Val | undefined): string {
  if (v === undefined) return ""
  if (typeof v === "number") return Number.isFinite(v) ? String(Number(v.toFixed(10))) : "NaN"
  return String(v)
}

/** A number from a value, if it reads as one ("21.5", " 3 ", "1,200") */
export function asNumber(v: Val): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null
  if (typeof v === "boolean") return v ? 1 : 0
  const t = v.trim().replace(/,(?=\d{3}\b)/g, "")
  if (!t || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null
  return Number(t)
}

// ── References ──

const REF_RE = /\{([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?\}/g

/** Names mentioned as {name} in some text (secrets and {v} excluded) */
export function refsIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(REF_RE)) if (!m[2] && !RESERVED.has(m[1].toLowerCase())) out.push(nameKey(m[1]))
  return out
}

/** Names of secrets mentioned as {secret.name} */
export function secretsIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(REF_RE)) if (m[1].toLowerCase() === "secret" && m[2]) out.push(m[2])
  return out
}

/** Names a script reads: vars.name or vars["name"] */
export function scriptRefs(code: string): string[] {
  const out = new Set<string>()
  for (const m of code.matchAll(/\bvars\.([A-Za-z_]\w*)|\bvars\[\s*["']([A-Za-z_]\w*)["']\s*\]/g)) out.add(nameKey(m[1] ?? m[2]))
  return [...out]
}

/** What a definition depends on, for ordering and loop checks */
export function depsOf(d: VariableDef): string[] {
  switch (d.kind) {
    case "value": case "formula": return refsIn(d.expr)
    case "http": return [...refsIn(d.url), ...refsIn(d.headers), ...refsIn(d.body)]
    case "script": return scriptRefs(d.expr)
    default: return []
  }
}

/** Replaces {name} with each variable's text. Unknown names are left as they are. Secrets are never replaced here */
export function expand(text: string, get: (name: string) => Val | undefined): string {
  return text.replace(REF_RE, (whole, a: string, b?: string) => {
    if (b || RESERVED.has(a.toLowerCase())) return whole
    const v = get(nameKey(a))
    return v === undefined ? whole : show(v)
  })
}

// ── The formula language ──
// Numbers, "text", {variables}, + - * / % ^, comparisons, && || !, brackets and a
// small set of functions. It is parsed and worked out here: no eval, no access to
// anything outside the values it is given.

export class FormulaError extends Error {}

type Tok = { t: "num", v: number } | { t: "str", v: string } | { t: "ref", v: string } | { t: "id", v: string } | { t: "op", v: string }

function tokenise(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(src.slice(i))
      if (!m) throw new FormulaError(`Unexpected "${c}"`)
      out.push({ t: "num", v: Number(m[0]) }); i += m[0].length; continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = ""
      while (j < src.length && src[j] !== c) { if (src[j] === "\\" && j + 1 < src.length) j++; s += src[j++] }
      if (j >= src.length) throw new FormulaError("A piece of text is missing its closing quote")
      out.push({ t: "str", v: s }); i = j + 1; continue
    }
    if (c === "{") {
      const j = src.indexOf("}", i)
      const name = j < 0 ? "" : src.slice(i + 1, j).trim()
      if (!NAME_RE.test(name)) throw new FormulaError("A { } needs a variable name inside it")
      out.push({ t: "ref", v: name }); i = j + 1; continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!
      out.push({ t: "id", v: m[0] }); i += m[0].length; continue
    }
    const two = src.slice(i, i + 2)
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) { out.push({ t: "op", v: two }); i += 2; continue }
    if ("+-*/%^<>()!,".includes(c)) { out.push({ t: "op", v: c }); i++; continue }
    throw new FormulaError(`Unexpected "${c}"`)
  }
  return out
}

type Expr =
  | { k: "lit", v: Val } | { k: "ref", name: string } | { k: "un", op: string, a: Expr }
  | { k: "bin", op: string, a: Expr, b: Expr } | { k: "call", fn: string, args: Expr[] }

function parse(src: string): Expr {
  const toks = tokenise(src)
  let p = 0
  const peek = () => toks[p]
  const isOp = (v: string) => peek()?.t === "op" && peek().v === v
  const eat = (v: string) => { if (!isOp(v)) throw new FormulaError(`Expected "${v}"`); p++ }
  const binary = (next: () => Expr, ops: string[]): Expr => {
    let a = next()
    while (peek()?.t === "op" && ops.includes(peek().v as string)) { const op = toks[p++].v as string; a = { k: "bin", op, a, b: next() } }
    return a
  }
  const or = (): Expr => binary(and, ["||"])
  const and = (): Expr => binary(cmp, ["&&"])
  const cmp = (): Expr => binary(add, ["==", "!=", "<", ">", "<=", ">="])
  const add = (): Expr => binary(mul, ["+", "-"])
  const mul = (): Expr => binary(unary, ["*", "/", "%"])
  const unary = (): Expr => {
    if (isOp("-") || isOp("!") || isOp("+")) { const op = toks[p++].v as string; return { k: "un", op, a: unary() } }
    return power()
  }
  const power = (): Expr => {
    const a = primary()
    if (isOp("^")) { p++; return { k: "bin", op: "^", a, b: unary() } }
    return a
  }
  const primary = (): Expr => {
    const t = toks[p++]
    if (!t) throw new FormulaError("The formula ends too soon")
    if (t.t === "num" || t.t === "str") return { k: "lit", v: t.v }
    if (t.t === "ref") return { k: "ref", name: nameKey(t.v) }
    if (t.t === "id") {
      const low = t.v.toLowerCase()
      if (low === "true" || low === "false") return { k: "lit", v: low === "true" }
      if (!isOp("(")) throw new FormulaError(`"${t.v}" isn't a variable. Put variable names in { }`)
      p++
      const args: Expr[] = []
      if (!isOp(")")) { do { args.push(or()) } while (isOp(",") && ++p) }
      eat(")")
      return { k: "call", fn: low, args }
    }
    if (t.v === "(") { const e = or(); eat(")"); return e }
    throw new FormulaError(`Unexpected "${t.v}"`)
  }
  const e = or()
  if (p < toks.length) throw new FormulaError(`Unexpected "${String(toks[p].v)}"`)
  return e
}

const num = (v: Val, what = "a number"): number => {
  const n = asNumber(v)
  if (n === null) throw new FormulaError(`"${show(v)}" isn't ${what}`)
  return n
}
const truthy = (v: Val) => (typeof v === "string" ? v !== "" && v.toLowerCase() !== "false" && v !== "0" : !!v)
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10)

const FUNCS: Record<string, (a: Val[], now: number) => Val> = {
  round: (a) => { const d = a[1] === undefined ? 0 : num(a[1]); const f = 10 ** d; return Math.round(num(a[0]) * f) / f },
  floor: (a) => Math.floor(num(a[0])), ceil: (a) => Math.ceil(num(a[0])), abs: (a) => Math.abs(num(a[0])), sqrt: (a) => Math.sqrt(num(a[0])),
  pow: (a) => num(a[0]) ** num(a[1]),
  min: (a) => Math.min(...a.map((x) => num(x))), max: (a) => Math.max(...a.map((x) => num(x))),
  sum: (a) => a.reduce<number>((s, x) => s + num(x), 0),
  avg: (a) => (a.length ? a.reduce<number>((s, x) => s + num(x), 0) / a.length : 0),
  len: (a) => show(a[0]).length, upper: (a) => show(a[0]).toUpperCase(), lower: (a) => show(a[0]).toLowerCase(), trim: (a) => show(a[0]).trim(),
  commas: (a) => { const d = a[1] === undefined ? 0 : num(a[1]); return num(a[0]).toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }) },
  concat: (a) => a.map(show).join(""), text: (a) => show(a[0]), number: (a) => num(a[0]),
  if: (a) => (truthy(a[0]) ? a[1] : a[2]) ?? "",
  now: (_a, now) => now, today: (_a, now) => isoDate(now), date: (a) => isoDate(num(a[0])),
  days: (a) => Math.round((num(a[0]) - num(a[1])) / 86_400_000)
}

/** Works out a formula. `get` supplies variables (and may throw for ones that failed) */
export function evalFormula(src: string, get: (name: string) => Val, now = Date.now()): Val {
  if (!src.trim()) throw new FormulaError("The formula is empty")
  const run = (e: Expr): Val => {
    switch (e.k) {
      case "lit": return e.v
      case "ref": return get(e.name)
      case "un": { const v = run(e.a); return e.op === "!" ? !truthy(v) : e.op === "-" ? -num(v) : num(v) }
      case "call": {
        const f = FUNCS[e.fn]
        if (!f) throw new FormulaError(`There's no function called ${e.fn}`)
        return f(e.args.map(run), now)
      }
      case "bin": {
        if (e.op === "&&") return truthy(run(e.a)) && truthy(run(e.b))
        if (e.op === "||") return truthy(run(e.a)) || truthy(run(e.b))
        const a = run(e.a), b = run(e.b)
        const an = asNumber(a), bn = asNumber(b)
        switch (e.op) {
          // + joins text when either side isn't a number
          case "+": return an !== null && bn !== null ? an + bn : show(a) + show(b)
          case "-": return num(a) - num(b)
          case "*": return num(a) * num(b)
          case "/": { const d = num(b); if (d === 0) throw new FormulaError("Divided by zero"); return num(a) / d }
          case "%": { const d = num(b); if (d === 0) throw new FormulaError("Divided by zero"); return num(a) % d }
          case "^": return num(a) ** num(b)
          case "==": return an !== null && bn !== null ? an === bn : show(a) === show(b)
          case "!=": return an !== null && bn !== null ? an !== bn : show(a) !== show(b)
          default: {
            const x = an !== null && bn !== null ? an : show(a), y = an !== null && bn !== null ? bn : show(b)
            return e.op === "<" ? x < y : e.op === ">" ? x > y : e.op === "<=" ? x <= y : x >= y
          }
        }
      }
    }
  }
  const out = run(parse(src))
  if (typeof out === "number" && !Number.isFinite(out)) throw new FormulaError("That doesn't work out to a number")
  return out
}

// ── Working everything out ──

/** What a network variable last answered on this device */
export interface Live { value: string, at: number, error?: string }

export interface Computed {
  /** The value, when there is one (an old one is kept while a refresh fails) */
  value: Val | undefined
  text: string
  error?: string
  /** A web or script variable with no answer on this device yet: showing the value saved with the note */
  saved?: boolean
}

/**
 * Works out every variable. Fixed values and formulas are worked out here; web and
 * script variables use their live answer, else the value saved with the note.
 * A variable that depends on itself (through any others) gets an error, not a loop.
 */
export function evaluateAll(defs: Map<string, VariableDef>, live: Record<string, Live | undefined> = {}, now = Date.now(), seed?: Map<string, Computed>): Map<string, Computed> {
  // `seed` holds answers already worked out elsewhere (the global library). A definition here with the same name wins
  const done = new Map<string, Computed>()
  if (seed) for (const [k, c] of seed) if (!defs.has(k)) done.set(k, c)
  const names = new Map<string, string>()

  const work = (key: string, stack: string[]): Computed => {
    const hit = done.get(key)
    if (hit) return hit
    const d = defs.get(key)
    if (!d) return { value: undefined, text: "", error: `There's no variable called “${names.get(key) ?? key}”. Add it in the note, or under Settings → Variables` }
    if (stack.includes(key)) return { value: undefined, text: "", error: `Loops back to itself (${[...stack.slice(stack.indexOf(key)), key].map((k) => defs.get(k)?.name ?? k).join(" → ")})` }
    if (stack.length >= MAX_DEPTH) return { value: undefined, text: "", error: "Too many variables inside variables" }
    const next = [...stack, key]
    // A dependency that is offline but has a last known value: keep going with it, and say so
    let stale = ""
    const lookup = (name: string): Val => {
      names.set(nameKey(name), name)
      const c = work(nameKey(name), next)
      if (c.error && c.value !== undefined && !stale) stale = `${defs.get(nameKey(name))?.name ?? name} is offline. Using its last known value`
      if (c.error && c.value === undefined) throw new FormulaError(c.error.startsWith("There's no") || c.error.startsWith("Loops") ? c.error : `${defs.get(nameKey(name))?.name ?? name}: ${c.error}`)
      return c.value as Val
    }
    let out: Computed
    try {
      if (d.kind === "value") {
        const t = expand(d.expr, (n) => lookup(n))
        out = { value: t, text: t }
      } else if (d.kind === "formula") {
        const v = evalFormula(d.expr, lookup, now)
        out = { value: v, text: show(v) }
      } else {
        // http / script: the dependencies still have to be sound, or the loop would only show up on refresh
        for (const dep of depsOf(d)) { if (defs.has(dep)) lookup(dep) }
        const l = live[key]
        const v = l ? l.value : d.value
        out = { value: v, text: v, ...(l?.error ? { error: l.error } : {}), ...(!l ? { saved: true } : {}) }
      }
    } catch (e) {
      out = { value: undefined, text: "", error: e instanceof Error ? e.message : "Couldn't work this out" }
    }
    if (stale && out.value !== undefined && !out.error) out = { ...out, error: stale }
    done.set(key, out)
    return out
  }

  for (const key of defs.keys()) work(key, [])
  return done
}

/** The first loop among the definitions, or null. For telling someone as they type */
export function findLoop(defs: Map<string, VariableDef>): string[] | null {
  const state = new Map<string, 1 | 2>()
  let found: string[] | null = null
  const visit = (k: string, stack: string[]) => {
    if (found) return
    if (state.get(k) === 2) return
    if (state.get(k) === 1) { found = [...stack.slice(stack.indexOf(k)), k].map((x) => defs.get(x)?.name ?? x); return }
    state.set(k, 1)
    for (const dep of depsOf(defs.get(k)!)) if (defs.has(dep)) visit(dep, [...stack, k])
    state.set(k, 2)
  }
  for (const k of defs.keys()) visit(k, [])
  return found
}

/** Web and script variables, dependencies first, so each is refreshed after what it reads */
export function refreshOrder(defs: Map<string, VariableDef>): VariableDef[] {
  const out: VariableDef[] = []
  const seen = new Set<string>()
  const visit = (k: string) => {
    if (seen.has(k)) return
    seen.add(k)
    const d = defs.get(k)
    if (!d) return
    for (const dep of depsOf(d)) visit(dep)
    if (isNetwork(d.kind)) out.push(d)
  }
  for (const k of defs.keys()) visit(k)
  return out
}

/** Whether a variable is due: never answered, or older than its refresh time (0 means only when asked) */
export const isDue = (d: VariableDef, l: Live | undefined, now = Date.now()) =>
  !l || (d.ttl > 0 && now - l.at >= d.ttl * 60_000)

// ── Web answers ──

/** Reads a path like data.items[0].temp out of parsed JSON. Empty path: the whole thing */
export function pickPath(data: unknown, path: string): unknown {
  const p = path.trim().replace(/^\$\.?/, "")
  if (!p) return data
  let cur: unknown = data
  for (const m of p.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    if (cur === null || typeof cur !== "object") return undefined
    const key = m[1] ?? m[2]
    if (key === "__proto__" || key === "constructor" || key === "prototype") return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

/** Turns an HTTP reply body into the variable's text: pick from JSON by path, then apply the format */
export function readAnswer(body: string, path: string, format: string): string {
  let raw: string
  const t = body.trim()
  let data: unknown = undefined
  let isJson = false
  if (t.startsWith("{") || t.startsWith("[") || path.trim()) {
    try { data = JSON.parse(t); isJson = true } catch { /* not JSON */ }
  }
  if (path.trim() && !isJson) throw new FormulaError("The reply wasn't JSON, so the path can't be used")
  if (isJson) {
    const v = pickPath(data, path)
    if (v === undefined) throw new FormulaError(`Nothing at “${path}” in the reply`)
    raw = typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v)
  } else raw = t
  raw = raw.length > 2000 ? `${raw.slice(0, 2000)}…` : raw
  const n = asNumber(raw)
  return format.trim() ? format.replace(/\{v\}/g, n !== null ? show(n) : raw) : n !== null ? show(n) : raw
}

/** "Name: value" lines to headers. Blank and malformed lines are skipped */
export function parseHeaders(text: string): [string, string][] {
  const out: [string, string][] = []
  for (const line of text.split("\n")) {
    const i = line.indexOf(":")
    if (i < 1) continue
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim()
    if (/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(k)) out.push([k, v])
  }
  return out
}

// ── Trust ──

/** A short fingerprint of everything in a note that would call out or run code. A note is trusted on a device only while this is unchanged */
export function networkFingerprint(defs: Map<string, VariableDef>): string {
  const parts = [...defs.values()].filter((d) => isNetwork(d.kind)).sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => JSON.stringify([d.name, d.kind, d.expr, d.url, d.method, d.headers, d.body, d.path, d.format, d.proxy]))
  if (!parts.length) return ""
  // cyrb53: not secret, only has to change when the text does
  const s = parts.join("\n")
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677) }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${parts.length}-${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`
}

// ── Markdown ──
// A chip is written as <var data="…">value</var>, with the definition as URL-encoded
// JSON, so a copy or export keeps it. Secrets are only ever named in a definition,
// never included.

export const VAR_TAG = /<var data="([^"]*)">([\s\S]*?)<\/var>/

export function variableToMarkdown(attrs: Record<string, unknown> | undefined): string {
  const d = toDef(attrs)
  const slim: Partial<VariableDef> = {}
  for (const [k, v] of Object.entries(d)) if (v !== BLANK_VARIABLE[k as keyof VariableDef] || k === "name" || k === "kind") (slim as Record<string, unknown>)[k] = v
  const text = d.value.replace(/[<>\n]/g, " ")
  return `<var data="${encodeURIComponent(JSON.stringify(slim)).replace(/"/g, "%22")}">${text}</var>`
}

export function variableFromMarkdown(data: string): RichNode | null {
  try {
    const raw = JSON.parse(decodeURIComponent(data)) as Record<string, unknown>
    if (!raw || typeof raw !== "object") return null
    return { type: VARIABLE_NODE, attrs: { ...toDef(raw) } }
  } catch { return null }
}

/** The text a chip stands for in plain text, search and exports */
export const variableText = (attrs: Record<string, unknown> | undefined): string => toDef(attrs).value

// ── The global library ──
// Variables that belong to the account, not to a note. Each is a normal definition
// (never a plain reuse), stamped with when it was last changed. A removed one stays
// as a marker so that deleting it on one device sticks on the others. Newest wins.
// A global can only read other globals and secrets, never a note's own variables,
// so a note can't change what a global asks for by reusing one of its names.

export interface GlobalEntry { def: VariableDef, at: number, deleted?: boolean }
export type GlobalVars = Record<string, GlobalEntry>

export function sanitiseGlobals(raw: unknown): GlobalVars {
  const out: GlobalVars = {}
  if (!raw || typeof raw !== "object") return out
  for (const v of Object.values(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue
    const e = v as Record<string, unknown>
    const def = toDef(e.def as Record<string, unknown> | undefined)
    if (def.kind === "ref" || !NAME_RE.test(def.name) || RESERVED.has(nameKey(def.name))) continue
    const at = typeof e.at === "number" && Number.isFinite(e.at) ? e.at : 0
    out[nameKey(def.name)] = { def, at, ...(e.deleted === true ? { deleted: true } : {}) }
  }
  return out
}

export function mergeGlobals(a: GlobalVars, b: GlobalVars): GlobalVars {
  const out: GlobalVars = { ...a }
  for (const [k, e] of Object.entries(b)) if (!out[k] || e.at > out[k].at) out[k] = e
  return out
}

/** The live definitions, ready to use as a scope */
export function globalDefs(g: GlobalVars): Map<string, VariableDef> {
  return new Map(Object.entries(g).filter(([, e]) => !e.deleted).map(([k, e]) => [k, e.def]))
}

// ── Where variables are used ──

export interface NoteVariables {
  id: string
  /** Names this note defines itself (its own chips, not reuses of another) */
  defines: string[]
  /** Global variables it reads, by their library name */
  usesGlobal: string[]
}

/** For Settings: which notes define variables of their own and which use the global library. Notes without either are left out */
export function variableUsage(notes: { id: string, body: RichNode | null }[], globals: Map<string, VariableDef>): { perNote: NoteVariables[], byGlobal: Map<string, string[]> } {
  const perNote: NoteVariables[] = []
  const byGlobal = new Map<string, string[]>()
  for (const n of notes) {
    const nodes = variableNodes(n.body)
    if (!nodes.length) continue
    const local = collectDefs(n.body)
    const used = new Set<string>()
    for (const node of nodes) {
      const d = toDef(node.attrs)
      if (d.kind === "ref") used.add(nameKey(d.name))
    }
    for (const d of local.values()) for (const dep of depsOf(d)) used.add(dep)
    const usesGlobal = [...used].filter((k) => !local.has(k) && globals.has(k)).map((k) => globals.get(k)!.name)
    for (const g of usesGlobal) byGlobal.set(nameKey(g), [...(byGlobal.get(nameKey(g)) ?? []), n.id])
    if (local.size || usesGlobal.length) perNote.push({ id: n.id, defines: [...local.values()].map((d) => d.name), usesGlobal })
  }
  return { perNote, byGlobal }
}
