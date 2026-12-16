import { describe, expect, it } from "vitest"
import { parseHistory } from "./history"
import raw from "../../HISTORY.md?raw"
import pkg from "../../package.json"

describe("parseHistory", () => {
  it("reads versions, dates and notes, newest first", () => {
    const h = parseHistory("# History\n\n## v1.2.0 (2026-12-09)\n\n- One\n- Two\n\n## v1.1.0 (2026-01-02)\n\n- Three\n")
    expect(h).toEqual([
      { version: "1.2.0", date: "9 December 2026", notes: ["One", "Two"] },
      { version: "1.1.0", date: "2 January 2026", notes: ["Three"] }
    ])
  })
  it("HISTORY.md's newest entry is the current version", () => {
    expect(parseHistory(raw)[0]?.version).toBe(pkg.version)
  })
})
