import { useEffect, useRef, useState, useSyncExternalStore } from "react"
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

const ago = (t: number | null) => {
  if (!t) return "Not yet this session"
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1 ? "Just now" : m < 60 ? `${m} min ago` : new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

export function SyncChip({ engine }: { engine: SyncEngine }) {
  const s = useSyncExternalStore(engine.subscribe, engine.getStatus)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc)
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc) }
  }, [open])
  const cls = s.phase === "error" ? "sync--error" : s.phase === "offline" ? "sync--offline" : !s.pending && s.phase !== "syncing" ? "sync--synced" : ""
  const Icon = s.phase === "error" ? IconAlert : s.phase === "offline" ? IconCloudOff : s.pending || s.phase === "syncing" ? IconCloud : IconCloudCheck
  return (
    <span className="sync-wrap" ref={box}>
      <button className={`sync ${cls}`} aria-expanded={open} aria-label={`Sync: ${syncText(s)}`} title="Sync status" onClick={() => setOpen((o) => !o)}>
        {s.phase === "syncing" ? <span className="spinner" /> : <Icon />}
        <span className="sync__label">{syncText(s)}</span>
      </button>
      {open && (
        <div className="sync__pop" role="dialog" aria-label="Sync status">
          <strong>{syncText(s)}</strong>
          <p>Your notes are saved on this device first, then copied to your account so other devices can see them.</p>
          <dl>
            <dt>Last synced</dt><dd>{ago(s.lastSyncedAt)}</dd>
            <dt>Waiting to send</dt><dd>{s.pending ? `${s.pending} ${s.pending === 1 ? "note" : "notes"}` : "Nothing"}</dd>
          </dl>
          {s.lastError && <p className="sync__err">{s.lastError}</p>}
          <button className="btn btn--sm btn--secondary" disabled={s.phase === "syncing"} onClick={() => void engine.refresh()}>{s.phase === "syncing" ? "Syncing…" : "Sync now"}</button>
        </div>
      )}
    </span>
  )
}
