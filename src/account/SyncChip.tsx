import { useSyncExternalStore } from "react"
import { IconCloud, IconCloudCheck, IconCloudOff, IconAlert } from "../icons"
import type { SyncEngine, SyncStatus } from "../lib/sync/engine"

// ── Sync status in the top bar. Click to sync now ─────────────────────────────

export function syncText(s: SyncStatus, pending = s.pending): string {
  switch (s.phase) {
    case "offline": return pending ? `Offline · ${pending} waiting` : "Offline"
    case "syncing": return pending ? `Syncing… (${pending})` : "Syncing…"
    case "error": return "Sync error (retrying)"
    case "synced": case "idle": case "follower": return pending ? "Saved on this device" : "All changes synced"
  }
}

export function SyncChip({ engine }: { engine: SyncEngine }) {
  const s = useSyncExternalStore(engine.subscribe, engine.getStatus)
  const cls = s.phase === "error" ? "sync--error" : s.phase === "offline" ? "sync--offline" : !s.pending && s.phase !== "syncing" ? "sync--synced" : ""
  const Icon = s.phase === "error" ? IconAlert : s.phase === "offline" ? IconCloudOff : s.pending || s.phase === "syncing" ? IconCloud : IconCloudCheck
  return (
    <button className={`sync ${cls}`} title={s.lastError ? `${s.lastError}. Click to try again` : "Sync now"} onClick={() => void engine.refresh()}>
      {s.phase === "syncing" ? <span className="spinner" /> : <Icon />}
      <span className="sync__label">{syncText(s)}</span>
    </button>
  )
}
