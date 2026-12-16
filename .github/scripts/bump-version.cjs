// Bumps the version for a release (run by .github/workflows/release.yml).
// Reads VERSION and NOTES from the environment; writes tag and version to GITHUB_OUTPUT.
const fs = require("fs")
const v = process.env.VERSION.trim().replace(/^v/, "")
if (!/^\d+\.\d+\.\d+$/.test(v)) { console.error(`"${v}" isn't a version like 1.2.3`); process.exit(1) }
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"))
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false }
if (!newer(v, pkg.version)) { console.error(`${v} must be newer than ${pkg.version}`); process.exit(1) }
pkg.version = v
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n")
const cargo = "src-tauri/Cargo.toml"
fs.writeFileSync(cargo, fs.readFileSync(cargo, "utf8").replace(/^version = ".*"$/m, `version = "${v}"`))
const lock = "src-tauri/Cargo.lock"
fs.writeFileSync(lock, fs.readFileSync(lock, "utf8").replace(/(\[\[package\]\]\nname = "notes"\nversion = )".*"/, `$1"${v}"`))
const date = new Date().toISOString().slice(0, 10)
// Notes typed into the form win; otherwise the commit subjects since the last release
const { execSync } = require("child_process")
const typed = (process.env.NOTES || "").trim()
let lines = typed ? [typed] : []
if (!lines.length) {
  try {
    const last = execSync("git describe --tags --abbrev=0", { encoding: "utf8" }).trim()
    lines = execSync(`git log ${last}..HEAD --no-merges --pretty=%s`, { encoding: "utf8" }).split("\n").map((l) => l.trim()).filter((l) => l && !/^Release v\d/.test(l))
  } catch { /* no earlier tag */ }
}
if (!lines.length) lines = ["Updates and fixes"]
const old = fs.existsSync("HISTORY.md") ? fs.readFileSync("HISTORY.md", "utf8").replace(/^# History\n+/, "") : ""
fs.writeFileSync("HISTORY.md", `# History\n\n## v${v} (${date})\n\n${lines.map((l) => `- ${l}`).join("\n")}\n\n${old}`)
// The release page's text (not committed): the notes, then a rule, then install help
fs.writeFileSync(".release-notes.md", lines.map((l) => `- ${l}`).join("\n") + "\n")
fs.appendFileSync(process.env.GITHUB_OUTPUT, `tag=v${v}\nversion=${v}\n`)
