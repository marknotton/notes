// Fails if the app's version isn't the same everywhere it's written.
// Run by the release workflow after the bump, and by the tests.
const fs = require("fs")
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")).version
const conf = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"))
const cargo = /^version = "(.*)"$/m.exec(fs.readFileSync("src-tauri/Cargo.toml", "utf8"))?.[1]
const lock = /\[\[package\]\]\nname = "notes"\nversion = "(.*)"/.exec(fs.readFileSync("src-tauri/Cargo.lock", "utf8"))?.[1]
const history = /^## v(\d+\.\d+\.\d+)/m.exec(fs.readFileSync("HISTORY.md", "utf8"))?.[1]
const found = { "package.json": pkg, "Cargo.toml": cargo, "Cargo.lock": lock, "HISTORY.md (newest)": history }
const problems = Object.entries(found).filter(([, v]) => v !== pkg).map(([k, v]) => `${k} says ${v}, package.json says ${pkg}`)
if (!/^\d+\.\d+\.\d+$/.test(pkg)) problems.push(`package.json version "${pkg}" isn't like 1.2.3`)
if (conf.version !== "../package.json") problems.push(`tauri.conf.json version must be "../package.json", not ${conf.version}`)
// Android derives its versionCode from this (major * 1,000,000 + minor * 1,000 + patch), so parts must stay under 1000
if (pkg.split(".").some((n) => Number(n) > 999)) problems.push("A version part is over 999, which would break the Android versionCode")
if (problems.length) { console.error(problems.join("\n")); process.exit(1) }
console.log(`All versions are ${pkg}`)
