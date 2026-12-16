import { useEffect, useState } from "react"
import { IconX } from "../icons"
import { installerUrl } from "../lib/download"
import { RELEASES_URL, canUpdate, checkForUpdate, currentVersion, installUpdate, skippedVersion, useUpdateState, type UpdateState } from "../lib/updates"

// ── Updates: the About panel and the notice on launch ─────────────────────────

/** In About: checks as it opens, then says up to date or offers the update */
export function UpdatePanel() {
  const s = useUpdateState()
  useEffect(() => { if (s.status === "idle" || s.status === "current" || s.status === "error") void checkForUpdate() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!canUpdate) return null
  return (
    <div className={`update update--${s.status}`} aria-live="polite">
      <Status s={s} />
      <div className="update__acts">
        {s.status === "available" && <button className="btn btn--primary btn--sm" onClick={() => void installUpdate()}>Update now</button>}
        {(s.status === "current" || s.status === "error") && <button className="btn btn--secondary btn--sm" onClick={() => void checkForUpdate()}>Check again</button>}
      </div>
      {s.status === "available" && s.notes && <Notes text={s.notes} />}
    </div>
  )
}

function Status({ s }: { s: UpdateState }) {
  switch (s.status) {
    case "idle":
    case "checking": return <span className="update__line"><span className="spinner" /> Checking for updates…</span>
    case "current": return <span className="update__line"><span className="update__dot update__dot--ok" /> You're on the latest version, v{currentVersion}</span>
    case "available": return <span className="update__line"><span className="update__dot update__dot--new" /> <span><strong>v{s.version}</strong> is available</span> (you have v{currentVersion})</span>
    case "downloading": return (
      <span className="update__line update__line--grow">
        <span className="spinner" /> Downloading v{s.version}…
        <span className="update__bar"><span style={{ width: s.progress === undefined ? "35%" : `${Math.round(s.progress * 100)}%` }} className={s.progress === undefined ? "is-unknown" : ""} /></span>
      </span>
    )
    case "restarting": return <span className="update__line"><span className="spinner" /> Installed. Restarting Notes…</span>
    case "installed": return <span className="update__line"><span className="update__dot update__dot--ok" /> v{s.version} is installed. Quit and reopen Notes to use it</span>
    case "error": {
      // macOS runs a quarantined app from a read-only copy, so it can't replace itself
      const stuck = /read-only|translocat|permission|denied|not permitted|EACCES|EROFS/i.test(s.error ?? "")
      return (
        <span className="update__error">
          <span className="update__line text-2">
            <span>{s.version ? "Couldn't install the update." : "Couldn't reach GitHub to check. Are you online?"} <a href={s.version ? installerUrl(s.version) : RELEASES_URL} target="_blank" rel="noopener">{s.version ? `Download v${s.version}` : "See releases"}</a></span>
          </span>
          {s.version && stuck && (
            <span className="text-3">macOS is running Notes from a locked copy. Run <code>xattr -dr com.apple.quarantine /Applications/Notes.app</code> in Terminal once, reopen Notes and try again.</span>
          )}
          {s.error && <details className="update__why"><summary className="text-3">Details</summary><code>{s.error}</code></details>}
        </span>
      )
    }
  }
}

function Notes({ text }: { text: string }) {
  return <pre className="update__notes">{text}</pre>
}

/**
 * On launch the desktop app checks quietly. If there's a newer version that
 * hasn't been skipped, a card offers it: Update now, Skip this release or Later
 */
export function UpdateNotice() {
  const s = useUpdateState()
  const [shown, setShown] = useState(false)
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    if (!canUpdate) return
    const t = setTimeout(() => {
      void checkForUpdate().then((r) => { if (r.status === "available" && r.version !== skippedVersion.get()) setShown(true) })
    }, 3000)
    // Phones keep apps open for days, so look again when it comes back to the front (at most hourly)
    let last = Date.now()
    const back = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 3_600_000) return
      last = Date.now()
      void checkForUpdate().then((r) => { if (r.status === "available" && r.version !== skippedVersion.get()) { setShown(true); setClosed(false) } })
    }
    document.addEventListener("visibilitychange", back)
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", back) }
  }, [])
  if (!shown || closed) return null
  const busy = s.status === "downloading" || s.status === "restarting"
  return (
    <div className="update-notice" role="dialog" aria-label="Update available">
      <div className="update-notice__head">
        <strong>A new version of Notes is ready</strong>
        {!busy && <button className="btn btn--icon" aria-label="Later" title="Later" onClick={() => setClosed(true)}><IconX /></button>}
      </div>
      <Status s={s} />
      {s.status === "available" && s.notes && <Notes text={s.notes} />}
      {!busy && (
        <div className="update-notice__acts">
          <button className="btn btn--secondary btn--sm" onClick={() => { if (s.version) skippedVersion.set(s.version); setClosed(true) }}>Skip this release</button>
          <button className="btn btn--secondary btn--sm" onClick={() => setClosed(true)}>Later</button>
          {s.status === "available" && <button className="btn btn--primary btn--sm" onClick={() => void installUpdate()}>Update now</button>}
        </div>
      )}
    </div>
  )
}
