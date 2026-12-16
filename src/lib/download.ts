import { useEffect, useState } from "react"
import { isNewer } from "./version"
import { DOWNLOAD_URL, REPO_URL, isTauri } from "./platform"

// ── Direct downloads ──────────────────────────────────────────────────────────
// Links straight to the installer for this device (the Apple silicon .dmg on a
// Mac, the setup .exe on Windows, the .apk on Android) instead of the
// releases page. Anything else gets the releases page.

export type OS = "mac" | "windows" | "android" | "other"

export const os: OS = (() => {
  if (typeof navigator === "undefined") return "other"
  const p = ((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "") + " " + navigator.userAgent
  if (/Android/i.test(p)) return "android"
  if (/iPhone|iPad/i.test(p)) return "other"
  if (/Mac/i.test(p)) return "mac"
  if (/Win/i.test(p)) return "windows"
  return "other"
})()

/** The installer for a device, for a given version (with or without "v") */
export function installerUrl(version: string, target: OS = os): string {
  const v = version.replace(/^v/, "")
  const base = `${REPO_URL}/releases/download/v${v}`
  // Releases up to 0.2.5 were universal; Intel Macs were dropped after that
  if (target === "mac") return `${base}/Notes_${v}_${isNewer(v, "0.2.5") ? "aarch64" : "universal"}.dmg`
  if (target === "windows") return `${base}/Notes_${v}_x64-setup.exe`
  if (target === "android") return `${base}/Notes_${v}_android.apk`
  return DOWNLOAD_URL
}

let latest: Promise<{ tag_name?: string, body?: string } | null> | null = null
const latestRelease = () => (latest ??= fetch("https://api.github.com/repos/marknotton/notes/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null)
  .then((j) => { if (!j) latest = null; return j }))

/** Asks GitHub again next time instead of reusing the answer, for re-checks while the app stays open */
export const forgetLatest = () => { latest = null }

export const latestVersion = () => latestRelease().then((j) => (j && typeof j.tag_name === "string" ? j.tag_name.replace(/^v/, "") : null))
export const latestNotes = () => latestRelease().then((j) => (typeof j?.body === "string" ? j.body.split(/^---\s*$/m)[0].trim() || undefined : undefined))

/** The latest installer for this device, once GitHub says which version that is */
export function useAppDownload(): { url: string, label: string } {
  const [url, setUrl] = useState(DOWNLOAD_URL)
  useEffect(() => {
    if (os === "other" || isTauri) return
    let live = true
    void latestVersion().then((v) => { if (live && v) setUrl(installerUrl(v)) })
    return () => { live = false }
  }, [])
  const label = os === "android" ? "Android app" : os === "other" ? "Apps" : "Desktop app"
  return { url, label }
}
