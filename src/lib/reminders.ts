import { liveItems, type Note } from "../../shared/model"
import { isTauri } from "./platform"

// ── Reminders ─────────────────────────────────────────────────────────────────
// Scheduled in the running app: a timer for the next due reminder, which shows
// a system notification. Sensitive notes never put their text in a
// notification. (Reminders while the app is fully closed would need push
// notifications, which aren't set up.)

interface Due { key: string, at: number, noteId: string, title: string, body: string }

const FIRED_KEY = "notes:firedReminders"
const fired = new Set<string>((() => { try { return JSON.parse(localStorage.getItem(FIRED_KEY) ?? "[]") as string[] } catch { return [] } })())
const remember = (k: string) => {
  fired.add(k)
  try { localStorage.setItem(FIRED_KEY, JSON.stringify([...fired].slice(-500))) } catch { /* unavailable */ }
}

export function dueReminders(notes: Note[]): Due[] {
  const out: Due[] = []
  for (const n of notes) {
    if (n.deletedAt || n.trashedAt) continue
    const hide = n.sensitivity !== "none"
    const title = hide ? "Reminder" : n.title || "Reminder"
    if (n.reminderAt) out.push({ key: `${n.id}:${n.reminderAt}`, at: n.reminderAt, noteId: n.id, title, body: hide ? "You have a reminder in Notes" : n.bodyText.slice(0, 140) || "Open Notes to see it" })
    for (const i of liveItems(n.items)) {
      if (i.remindAt && !i.done) out.push({ key: `${n.id}:${i.id}:${i.remindAt}`, at: i.remindAt, noteId: n.id, title, body: hide ? "You have a reminder in Notes" : i.text })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

async function notify(d: Due) {
  if (isTauri) {
    const n = await import("@tauri-apps/plugin-notification")
    let ok = await n.isPermissionGranted()
    if (!ok) ok = (await n.requestPermission()) === "granted"
    if (ok) n.sendNotification({ title: d.title, body: d.body })
    return
  }
  if (!("Notification" in window)) return
  if (Notification.permission === "default") await Notification.requestPermission()
  if (Notification.permission === "granted") new Notification(d.title, { body: d.body, tag: d.key, icon: "/icons/icon-192.png" })
}

export async function askForNotifications() {
  if (isTauri) {
    const n = await import("@tauri-apps/plugin-notification")
    if (!await n.isPermissionGranted()) await n.requestPermission()
  } else if ("Notification" in window && Notification.permission === "default") {
    await Notification.requestPermission()
  }
}

let timer: ReturnType<typeof setTimeout> | null = null

/** (Re)schedules the next reminder. Call whenever notes change */
export function scheduleReminders(notes: Note[], onOpen?: (noteId: string) => void) {
  if (timer) clearTimeout(timer)
  const now = Date.now()
  const list = dueReminders(notes).filter((d) => !fired.has(d.key))
  // Anything that came due in the last 12 hours while the app was closed
  for (const d of list.filter((x) => x.at <= now && x.at > now - 12 * 3_600_000)) { remember(d.key); void notify(d) }
  for (const d of list.filter((x) => x.at <= now)) remember(d.key)
  const next = list.find((d) => d.at > now)
  if (!next) return
  // setTimeout can't wait longer than ~24 days; re-check daily instead
  timer = setTimeout(() => scheduleReminders(notes, onOpen), Math.min(next.at - now, 86_400_000))
  void onOpen
}
