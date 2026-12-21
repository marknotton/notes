import { useState } from "react"
import type { User } from "firebase/auth"
import { IconX, Logo } from "../icons"
import { APP_VERSION, CREDITS, HISTORY, type Release as ReleaseInfo } from "../lib/about"
import { buildDebugReport } from "../lib/debug"
import { REPO_URL, WEB_URL, copyText, errorMessage, isTauri } from "../lib/platform"
import type { AppSettings } from "../lib/settings"
import type { NoteStore } from "../lib/store/noteStore"
import type { SyncEngine } from "../lib/sync/engine"
import { useAppDownload } from "../lib/download"
import { Modal } from "./Dialogs"
import { toast } from "./Toasts"
import { UpdatePanel } from "./Updates"

// ── About Notes ───────────────────────────────────────────────────────────────

interface Props { user: User | null, store: NoteStore | null, engine: SyncEngine | null, settings: AppSettings | null, onClose: () => void }

export function AboutDialog({ user, store, engine, settings, onClose }: Props) {
  const download = useAppDownload()
  const [copying, setCopying] = useState(false)
  const [manual, setManual] = useState<string | null>(null)

  async function copyDebug() {
    setCopying(true)
    try {
      const report = await buildDebugReport({ user, store, engine, settings })
      try {
        await copyText(report)
        toast("Debug info copied")
      } catch {
        // Clipboard blocked: show it so it can be copied by hand
        setManual(report)
      }
    } catch (e) {
      toast(`Couldn't build the debug info: ${errorMessage(e)}`, { kind: "error" })
    } finally { setCopying(false) }
  }
  return (
    <Modal onCancel={onClose}>
      <div className="settings about">
        <div className="settings__head">
          <h2 className="modal__title">About</h2>
          <button className="btn btn--icon" aria-label="Close about" onClick={onClose}><IconX /></button>
        </div>

        <section className="settings__section about__intro">
          <Logo size={48} />
          <div>
            <div className="about__name">Notes <span className="pill">v{APP_VERSION}</span></div>
            <p className="text-2">Notes, lists and links that live on your device first and sync when you're online.</p>
            <div className="about__links">
              <a href={REPO_URL} target="_blank" rel="noopener">Source on GitHub</a>
              <a href={`${REPO_URL}/issues`} target="_blank" rel="noopener">Report a problem</a>
              <a href={`${REPO_URL}/blob/main/docs/API.md`} target="_blank" rel="noopener">API docs</a>
              {isTauri
                ? <a href={WEB_URL} target="_blank" rel="noopener">Web version</a>
                : <a href={download.url} target="_blank" rel="noopener">{download.label}</a>}
            </div>
            <UpdatePanel />
          </div>
        </section>

        <section className="settings__section">
          <span className="panel__label">Troubleshooting</span>
          <p className="text-3">Copies versions, sync state, counts and recent errors to the clipboard, ready to paste to whoever is fixing a problem. It never includes note text, titles, card details, keys or sign-in tokens.</p>
          <div><button className="btn" onClick={copyDebug} disabled={copying}>{copying ? "Collecting…" : "Copy debug info"}</button></div>
          {manual && <textarea className="input" readOnly rows={10} value={manual} aria-label="Debug info" onFocus={(e) => e.currentTarget.select()} />}
        </section>

        <section className="settings__section">
          <span className="panel__label">Version history</span>
          <Release r={HISTORY[0]} />
          {HISTORY.length > 1 && (
            <details className="accordion">
              <summary className="accordion__summary"><span className="text-2">Earlier versions ({HISTORY.length - 1})</span></summary>
              {HISTORY.slice(1).map((r) => <Release key={r.version} r={r} />)}
            </details>
          )}
        </section>

        <section className="settings__section">
          <span className="panel__label">Built with</span>
          <p className="text-3">Notes stands on the shoulders of these open source projects. Thank you to everyone who makes them.</p>
          <ul className="about__credits">
            {CREDITS.map((c) => (
              <li key={c.name}>
                <a href={c.url} target="_blank" rel="noopener">{c.name}</a> <span className="text-3">{c.licence}</span>
                <div className="text-2">{c.what}</div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Modal>
  )
}

function Release({ r }: { r: ReleaseInfo }) {
  return (
    <div className="about__release">
      <div className="about__release-head"><strong>{r.version}</strong> <span className="text-3">{r.date}</span></div>
      <ul>{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
    </div>
  )
}
