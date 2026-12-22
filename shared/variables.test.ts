import { describe, expect, it } from "vitest"
import { BLANK_VARIABLE, collectDefs, globalDefs, mergeGlobals, sanitiseGlobals, variableUsage, evalFormula, evaluateAll, findLoop, isDue, networkFingerprint, pickPath, readAnswer, refreshOrder, type VariableDef } from "./variables"
import { markdownToRich } from "./markdown"
import { richToMarkdown, richToText } from "./text"
import type { RichNode } from "./model"

const def = (name: string, p: Partial<VariableDef> = {}): VariableDef => ({ ...BLANK_VARIABLE, name, ...p })
const map = (...ds: VariableDef[]) => new Map(ds.map((d) => [d.name.toLowerCase(), d]))
const chip = (d: VariableDef): RichNode => ({ type: "variable", attrs: { ...d } })

describe("formulas", () => {
  const get = (n: string) => ({ a: 4, b: "3", name: "Ada" } as Record<string, string | number>)[n]
  it("does arithmetic with the usual order", () => {
    expect(evalFormula("1 + 2 * 3", get)).toBe(7)
    expect(evalFormula("(1 + 2) * 3", get)).toBe(9)
    expect(evalFormula("2 ^ 3 ^ 2", get)).toBe(512)
    expect(evalFormula("-{a} + 10 % 4", get)).toBe(-2)
  })
  it("reads variables, treating numeric text as numbers", () => {
    expect(evalFormula("{a} * {b}", get)).toBe(12)
    expect(evalFormula('"Hi " + {name}', get)).toBe("Hi Ada")
  })
  it("has functions", () => {
    expect(evalFormula("round(2.456, 1)", get)).toBe(2.5)
    expect(evalFormula("concat(commas(round({km} * 0.621371)), \" mi\")", (n) => (n === "km" ? "4540.9806728704" : ""))).toBe("2,822 mi")
    expect(evalFormula("max({a}, 9, 2)", get)).toBe(9)
    expect(evalFormula("if({a} > 3, \"big\", \"small\")", get)).toBe("big")
    expect(evalFormula("days(86400000 * 3, 0)", get)).toBe(3)
  })
  it("refuses nonsense without running anything", () => {
    expect(() => evalFormula("1 / 0", get)).toThrow(/zero/)
    expect(() => evalFormula("alert(1)", get)).toThrow(/function/)
    expect(() => evalFormula("constructor", get)).toThrow()
    expect(() => evalFormula("1 +", get)).toThrow()
    expect(() => evalFormula("{a", get)).toThrow()
    expect(() => evalFormula('"x" * 2', get)).toThrow(/number/)
  })
})

describe("evaluateAll", () => {
  it("works out formulas that use other variables, nested", () => {
    const r = evaluateAll(map(def("price", { kind: "value", expr: "20" }), def("qty", { kind: "value", expr: "3" }), def("net", { kind: "formula", expr: "{price} * {qty}" }), def("total", { kind: "formula", expr: "{net} * 1.2" })))
    expect(r.get("total")?.text).toBe("72")
  })
  it("expands variables inside text values", () => {
    const r = evaluateAll(map(def("who", { expr: "Ada" }), def("hello", { expr: "Hi {who}!" })))
    expect(r.get("hello")?.text).toBe("Hi Ada!")
  })
  it("catches loops instead of looping", () => {
    const defs = map(def("a", { kind: "formula", expr: "{b} + 1" }), def("b", { kind: "formula", expr: "{c}" }), def("c", { kind: "formula", expr: "{a}" }))
    const r = evaluateAll(defs)
    expect(r.get("a")?.error).toMatch(/Loops back to itself/)
    expect(findLoop(defs)).toEqual(["a", "b", "c", "a"])
    expect(evaluateAll(map(def("s", { kind: "formula", expr: "{s}" }))).get("s")?.error).toMatch(/Loops/)
  })
  it("carries an error to what depends on it", () => {
    const r = evaluateAll(map(def("x", { kind: "formula", expr: "1/0" }), def("y", { kind: "formula", expr: "{x} + 1" })))
    expect(r.get("y")?.error).toMatch(/x: Divided by zero/)
  })
  it("uses the live answer for web variables, else the saved value, and keeps a stale value on error", () => {
    const defs = map(def("temp", { kind: "http", value: "20", url: "https://x.test" }), def("f", { kind: "formula", expr: "{temp} * 2" }))
    expect(evaluateAll(defs).get("f")?.text).toBe("40")
    expect(evaluateAll(defs).get("temp")?.saved).toBe(true)
    expect(evaluateAll(defs, { temp: { value: "25", at: 1 } }).get("f")?.text).toBe("50")
    const bad = evaluateAll(defs, { temp: { value: "25", at: 1, error: "The server said no" } })
    expect(bad.get("f")?.text).toBe("50")
    expect(bad.get("temp")?.error).toBe("The server said no")
  })
  it("matches names whatever the case", () => {
    expect(evaluateAll(map(def("Rate", { expr: "5" }), def("t", { kind: "formula", expr: "{rate} * 2" }))).get("t")?.text).toBe("10")
  })
})

describe("web answers", () => {
  it("picks from JSON and formats", () => {
    expect(pickPath({ a: { b: [{ c: 7 }] } }, "a.b[0].c")).toBe(7)
    expect(pickPath({ a: 1 }, "__proto__.x")).toBeUndefined()
    expect(readAnswer('{"data":{"temp":21.50}}', "data.temp", "{v}°C")).toBe("21.5°C")
    expect(readAnswer("on", "", "")).toBe("on")
    expect(() => readAnswer("nope", "a", "")).toThrow(/JSON/)
    expect(() => readAnswer('{"a":1}', "b", "")).toThrow(/Nothing at/)
  })
  it("orders refreshes after what they read, and knows when one is due", () => {
    const a = def("a", { kind: "http", url: "https://x.test/{b}" }), b = def("b", { kind: "script", expr: "return vars.c" }), c = def("c", { kind: "http", url: "https://y.test" })
    expect(refreshOrder(map(a, b, c)).map((d) => d.name)).toEqual(["c", "b", "a"])
    expect(isDue(c, undefined)).toBe(true)
    expect(isDue({ ...c, ttl: 15 }, { value: "1", at: 0 }, 16 * 60_000)).toBe(true)
    expect(isDue({ ...c, ttl: 0 }, { value: "1", at: 0 }, 1e12)).toBe(false)
  })
})

describe("trust fingerprint", () => {
  it("changes when a request changes, not when a value does", () => {
    const a = map(def("t", { kind: "http", url: "https://x.test" }), def("v", { expr: "1" }))
    const b = map(def("t", { kind: "http", url: "https://x.test", value: "99" }), def("v", { expr: "2" }))
    const c = map(def("t", { kind: "http", url: "https://evil.test" }))
    expect(networkFingerprint(a)).toBe(networkFingerprint(b))
    expect(networkFingerprint(a)).not.toBe(networkFingerprint(c))
    expect(networkFingerprint(map(def("v")))).toBe("")
  })
})

describe("in the note", () => {
  const doc: RichNode = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Now " }, chip(def("temp", { kind: "http", url: "https://x.test", path: "t", value: "21.5°C" })), { type: "text", text: "!" }] }] }
  it("reads as its value in text and search", () => {
    expect(richToText(doc)).toBe("Now 21.5°C!")
  })
  it("round-trips through Markdown with its definition", () => {
    const md = richToMarkdown(doc)
    expect(md).toContain("<var data=")
    const back = markdownToRich(md)
    const node = back.content![0].content!.find((n) => n.type === "variable")!
    expect(node.attrs).toMatchObject({ name: "temp", kind: "http", url: "https://x.test", path: "t", value: "21.5°C" })
    expect(collectDefs(back).get("temp")?.kind).toBe("http")
  })
  it("a reused chip adds no second definition", () => {
    const d: RichNode = { type: "doc", content: [{ type: "paragraph", content: [chip(def("a", { expr: "1" })), chip(def("a", { kind: "ref" }))] }] }
    expect(collectDefs(d).size).toBe(1)
  })
})

describe("global library", () => {
  const dv = (name: string, expr: string, kind: "value" | "formula" = "value") => def(name, { kind, expr })

  it("lets a note use a global by name, and its own variable wins", () => {
    const seed = evaluateAll(map(dv("millage", "4541")))
    const out = evaluateAll(map(dv("miles", "{millage} * 2", "formula")), {}, Date.now(), seed)
    expect(out.get("miles")?.text).toBe("9082")
    const own = evaluateAll(map(dv("millage", "10"), dv("miles", "{millage} * 2", "formula")), {}, Date.now(), seed)
    expect(own.get("miles")?.text).toBe("20")
  })

  it("names the missing variable", () => {
    const out = evaluateAll(map(dv("miles", "{Millage} * 2", "formula")))
    expect(out.get("miles")?.error).toContain("“millage”")
  })

  it("merges newest first and keeps removals", () => {
    const a = sanitiseGlobals({ x: { def: dv("x", "1"), at: 5 } })
    const b = sanitiseGlobals({ x: { def: dv("x", "2"), at: 9, deleted: true }, y: { def: dv("y", "3"), at: 1 } })
    const m = mergeGlobals(a, b)
    expect([...globalDefs(m).keys()]).toEqual(["y"])
    expect(m.x.at).toBe(9)
  })

  it("drops bad names and plain reuse chips", () => {
    expect(Object.keys(sanitiseGlobals({ a: { def: { name: "1bad", kind: "value" } }, b: { def: { name: "ok", kind: "ref" } }, c: { def: { name: "secret", kind: "value" } } }))).toEqual([])
  })
})

describe("offline fallbacks", () => {
  it("keeps going on a last known value and flags what depends on it", () => {
    const miles = def("millage", { kind: "http", url: "https://nas", value: "4541" })
    const out = evaluateAll(map(miles, def("km", { kind: "formula", expr: "{millage} * 2" })), { millage: { value: "4541", at: 1, error: "Couldn't reach it" } })
    expect(out.get("km")?.text).toBe("9082")
    expect(out.get("km")?.error).toContain("millage is offline")
  })
})

describe("variable usage", () => {
  const body = (...ds: VariableDef[]): RichNode => ({ type: "doc", content: [{ type: "paragraph", content: ds.map(chip) }] })
  it("lists what notes define and which globals they use", () => {
    const g = map(def("millage", { expr: "1" }))
    const u = variableUsage([
      { id: "a", body: body(def("miles", { kind: "formula", expr: "{millage} * 2" })) },
      { id: "b", body: body(def("millage", { kind: "ref" })) },
      { id: "c", body: body(def("own", { expr: "x" })) },
      { id: "d", body: null }
    ], g)
    expect(u.perNote.map((p) => [p.id, p.defines, p.usesGlobal])).toEqual([["a", ["miles"], ["millage"]], ["b", [], ["millage"]], ["c", ["own"], []]])
    expect(u.byGlobal.get("millage")).toEqual(["a", "b"])
  })
})
