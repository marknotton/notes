import type { User } from "firebase/auth"
import type { AppSettings } from "./settings"
import type { NoteStore } from "./store/noteStore"
import type { SyncEngine } from "./sync/engine"
import { APP_VERSION } from "./about"
import { DB_VERSION } from "./store/db"
import { errorMessage, isAndroid, isAndroidApp, isDesktop, isTauri } from "./platform"

// ── Debug info ────────────────────────────────────────────────────────────────
// "Copy debug info" in About builds a text report to paste to whoever is
// fixing a problem. It holds counts, versions, states and recent errors, and
// never note text, titles, card details, keys, tokens or email addresses.

const MAX_LOGS = 150
const MAX_LINE = 400

interface LogLine { at: number, level: string, text: string }
const logs: LogLine[] = []
let installed = false

/** Takes anything that looks like a secret or an address out of a log line */
export function scrub(text: string): string {
  return text
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[token]")
    .replace(/\b(bearer|token|key|secret|password|passphrase|pin)\b(\s*[:=]\s*)[^\s&]+/gi, "$1$2[hidden]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/([?&](?:key|token|access_token|api_key|code)=)[^&\s]+/gi, "$1[hidden]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[long-id]")
    .slice(0, MAX_LINE)
}

function show(a: unknown): string {
  if (a instanceof Error) return `${a.name}: ${a.message}`
  if (typeof a === "string") return a
  try { return JSON.stringify(a) ?? String(a) } catch { return String(a) }
}

function record(level: string, args: unknown[]) {
  logs.push({ at: Date.now(), level, text: scrub(args.map(show).join(" ")) })
  if (logs.length > MAX_LOGS) logs.shift()
}

/** Starts keeping recent warnings, errors and unhandled rejections. Safe to call twice */
export function installLogCapture() {
  if (installed || typeof window === "undefined") return
  installed = true
  for (const level of ["warn", "error"] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => { record(level, args); original(...args) }
  }
  window.addEventListener("error", (e) => record("uncaught", [e.message, e.filename ? `(${e.filename.split("/").pop()}:${e.lineno})` : ""]))
  window.addEventListener("unhandledrejection", (e) => record("rejection", [e.reason]))
}

export interface DebugSource {
  store: NoteStore | null
  engine: SyncEngine | null
  user: User | null
  settings: AppSettings | null
}

const when = (t: number | null | undefined) => (t ? new Date(t).toISOString() : "never")
const section = (title: string, lines: string[]) => `## ${title}\n${lines.map((l) => `- ${l}`).join("\n")}`

async function safe<T>(fn: () => Promise<T> | T, fallback: string): Promise<T | string> {
  try { return await fn() } catch (e) { return `${fallback}: ${scrub(errorMessage(e))}` }
}

export async function buildDebugReport(src: DebugSource): Promise<string> {
  const now = Date.now()
  const platform = isAndroidApp ? "Android app (Tauri)" : isDesktop ? "Desktop app (Tauri)" : isTauri ? "Tauri" : isAndroid ? "Web on Android" : "Web"
  const standalone = typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches
  const parts: string[] = [`# Notes debug info\nCreated ${new Date(now).toISOString()}. No note text, titles, card details, keys or tokens are included.`]

  parts.push(section("App", [
    `Version ${APP_VERSION} (${import.meta.env.PROD ? "production" : "development"} build)`,
    `Platform: ${platform}${standalone ? ", installed as an app" : ""}`,
    `Address: ${location.origin}${location.pathname}`,
    `User agent: ${navigator.userAgent}`,
    `Language ${navigator.language}, online ${navigator.onLine}, viewport ${innerWidth}x${innerHeight} at ${devicePixelRatio}x`
  ]))

  const u = src.user
  parts.push(section("Account", u
    ? [`Signed in, uid ${u.uid}`, `Providers: ${u.providerData.map((p) => p.providerId).join(", ") || "none"}`, `Email verified: ${u.emailVerified}`]
    : ["Signed out (notes stay on this device)"]))

  const s = src.engine?.status
  parts.push(section("Sync", s
    ? [
        `Phase: ${s.phase}`,
        `Pending changes: ${s.pending}`,
        `Last synced: ${when(s.lastSyncedAt)}`,
        `Last error: ${s.lastError ? scrub(s.lastError) : "none"}`
      ]
    : [src.user ? "Engine not running" : "Not syncing (signed out)"]))

  const store = src.store
  if (store) {
    const notes = store.getSnapshot()
    const live = notes.filter((n) => !n.deletedAt)
    const atts = live.flatMap((n) => n.attachments)
    const stored = await safe(async () => {
      const [ops, blobs] = await Promise.all([store.db.getAll("outbox"), store.db.getAllKeys("blobs")])
      let waiting = 0
      let cursor = await store.db.transaction("blobs").store.openCursor()
      while (cursor) { if (!cursor.value.uploaded) waiting++; cursor = await cursor.continue() }
      return { ops, blobs: blobs.length, waiting }
    }, "Could not read")
    parts.push(section("Storage on this device", [
      `Database ${store.db.name}, version ${store.db.version} (app expects ${DB_VERSION})`,
      `Notes: ${live.length} (${live.filter((n) => n.trashedAt).length} in bin, ${live.filter((n) => n.archived).length} archived, ${notes.length - live.length} deleted markers)`,
      `Locked ${live.filter((n) => n.sensitivity === "locked").length}, encrypted ${live.filter((n) => n.sensitivity === "encrypted").length}, shared ${live.filter((n) => n.sharedWith.length).length}`,
      `Pictures and files: ${atts.length}, ${atts.filter((a) => !a.path).length} not uploaded yet`,
      ...(typeof stored === "string"
        ? [stored]
        : [
            `Outbox: ${stored.ops.length} waiting${stored.ops.length ? " (" + stored.ops.slice(0, 10).map((o) => `${o.attempts} attempts, next ${when(o.nextAttemptAt)}, error ${o.lastError ? scrub(o.lastError) : "none"}`).join("; ") + ")" : ""}`,
            `Local file copies: ${stored.blobs}, ${stored.waiting} waiting to upload`
          ])
    ]))
  }

  const est = await safe(async () => {
    const e = await navigator.storage?.estimate?.()
    return e ? `${Math.round((e.usage ?? 0) / 1048576)} MB used of ${Math.round((e.quota ?? 0) / 1048576)} MB quota` : "not available"
  }, "Could not read")
  const sw = await safe(async () => {
    if (!("serviceWorker" in navigator)) return "not supported"
    const regs = await navigator.serviceWorker.getRegistrations()
    const caches_ = "caches" in window ? await caches.keys() : []
    return `${regs.length} registered${regs[0] ? ` (${regs[0].active?.state ?? "no active worker"}${regs[0].waiting ? ", update waiting" : ""})` : ""}, controlling this page: ${!!navigator.serviceWorker.controller}, caches: ${caches_.join(", ") || "none"}`
  }, "Could not read")
  parts.push(section("Browser", [`Service worker: ${sw}`, `Quota: ${est}`, `Persistent storage: ${await safe(async () => String(await navigator.storage?.persisted?.()), "unknown")}`]))

  if (src.settings) {
    const { wallpaper, ...rest } = src.settings
    const wp = wallpaper ? (wallpaper.startsWith("data:") || wallpaper.startsWith("http") ? "custom image" : wallpaper) : "none"
    parts.push(section("Settings", [`${JSON.stringify({ ...rest, wallpaper: wp })}`]))
  }

  parts.push(`## Recent warnings and errors (${logs.length}, newest last)\n` + (logs.length
    ? "```\n" + logs.map((l) => `${new Date(l.at).toISOString().slice(11, 19)} ${l.level} ${l.text}`).join("\n") + "\n```"
    : "None since the app started."))

  return parts.join("\n\n") + "\n"
}
