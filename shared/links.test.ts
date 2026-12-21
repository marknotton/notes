import { describe, expect, it } from "vitest"
import { findLinks, safeHref, splitLinks } from "./links"
import { markdownToRich } from "./markdown"

describe("safeHref", () => {
  it("allows web, mail and phone links", () => {
    for (const h of ["https://a.com/x?y=1", "http://a.com", "mailto:a@b.co", "tel:+441234"]) expect(safeHref(h)).toBe(h)
  })
  it("adds https:// to www. addresses", () => expect(safeHref("www.example.com/a")).toBe("https://www.example.com/a"))
  it("repairs links saved without a scheme", () => {
    expect(safeHref("lloydlatchford.co.uk/")).toBe("https://lloydlatchford.co.uk/")
    expect(safeHref("me@example.com")).toBe("mailto:me@example.com")
  })
  it("refuses anything else", () => {
    for (const h of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,hi", "/relative", "ftp://x.com", "", null, "https://a.com/ b"]) expect(safeHref(h)).toBeNull()
  })
})

describe("findLinks", () => {
  const hrefs = (t: string) => findLinks(t).map((l) => l.href)
  it("finds urls, www. addresses and emails", () => {
    expect(hrefs("see https://a.com/x and www.b.org, mail me@c.io.")).toEqual(["https://a.com/x", "https://www.b.org", "mailto:me@c.io"])
  })
  it("leaves trailing punctuation out", () => expect(splitLinks("(https://a.com/x).")).toEqual([{ text: "(" }, { text: "https://a.com/x", href: "https://a.com/x" }, { text: ")." }]))
  it("doesn't pull an email out of a url", () => expect(hrefs("https://u@host.com/p")).toEqual(["https://u@host.com/p"]))
  it("stops at the bracket of Markdown it didn't parse", () => expect(hrefs("[https://a.com/](https://a.com/)")).toEqual(["https://a.com/", "https://a.com/"]))
  it("ignores plain words", () => expect(findLinks("no links here, just a.b and @handle")).toEqual([]))
})

describe("markdown links", () => {
  const marks = (md: string) => JSON.stringify(markdownToRich(md))
  it("links bare www. addresses and emails", () => {
    expect(marks("go to www.a.com or me@b.co")).toContain('"href":"https://www.a.com"')
    expect(marks("go to www.a.com or me@b.co")).toContain('"href":"mailto:me@b.co"')
  })
  it("drops unsafe link targets but keeps the words", () => {
    const out = marks("[click](javascript:alert(1))")
    expect(out).not.toContain("javascript")
    expect(out).toContain("click")
  })
})
