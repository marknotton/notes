import { describe, expect, it } from "vitest"
import pkg from "../../package.json"
import conf from "../../src-tauri/tauri.conf.json"
import cargo from "../../src-tauri/Cargo.toml?raw"
import lock from "../../src-tauri/Cargo.lock?raw"
import history from "../../HISTORY.md?raw"

// The release workflow runs .github/scripts/check-versions.cjs; this catches drift in a normal test run
describe("versions", () => {
  it("package.json, Cargo, tauri.conf and HISTORY.md agree", () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(conf.version).toBe("../package.json")
    expect(/^version = "(.*)"$/m.exec(cargo)?.[1]).toBe(pkg.version)
    expect(/name = "notes"\nversion = "(.*)"/.exec(lock)?.[1]).toBe(pkg.version)
    expect(/^## v(\d+\.\d+\.\d+)/m.exec(history)?.[1]).toBe(pkg.version)
  })
})
