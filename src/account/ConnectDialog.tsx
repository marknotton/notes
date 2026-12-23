import { useEffect, useState } from "react"
import { Modal } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconKey } from "../icons"
import { call } from "../lib/firebase"
import { isTauri, openExternal } from "../lib/platform"

// ── Connecting an app (Claude and others) ─────────────────────────────────────
// An app sent you here from /?connect=<id>. You choose what it may do, then it
// gets a one-time code and you go back to it. See docs/MCP.md.

interface Info { clientName: string, redirectHost: string, scopes: string[] }

const failMsg = (e: unknown) => (e instanceof Error ? e.message.replace(/^Firebase: /, "") : "Something went wrong")
const go = (url: string) => { if (isTauri) void openExternal(url); else location.assign(url) }

export function ConnectDialog({ requestId, onClose }: { requestId: string, onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [write, setWrite] = useState(true)
  const [labels, setLabels] = useState("")
  const [allowLocked, setAllowLocked] = useState(false)
  const [allowShared, setAllowShared] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    call<{ requestId: string }, Info>("getConnectRequest", { requestId }).then((i) => { setInfo(i); setWrite(i.scopes.length === 0 || i.scopes.includes("notes:write")) }, (e) => setError(failMsg(e)))
  }, [requestId])

  const answer = async (allow: boolean) => {
    setBusy(true)
    try {
      const list = labels.split(",").map((l) => l.trim()).filter(Boolean)
      const r = allow
        ? await call<unknown, { redirectTo: string }>("approveConnect", { requestId, scopes: write ? ["notes:read", "notes:write"] : ["notes:read"], labels: list.length ? list : null, allowLocked, allowShared })
        : await call<{ requestId: string }, { redirectTo: string }>("denyConnect", { requestId })
      go(r.redirectTo)
      onClose()
    } catch (e) { toast(failMsg(e), { kind: "error" }); setBusy(false) }
  }

  if (error) return (
    <Modal onCancel={onClose}>
      <h2 className="modal__title"><IconKey /> Connect an app</h2>
      <div className="modal__body"><p>{error}</p></div>
      <div className="modal__actions"><button className="btn btn--primary" onClick={onClose}>Close</button></div>
    </Modal>
  )
  if (!info) return <Modal onCancel={onClose}><div className="modal__body"><span className="spinner" /></div></Modal>

  return (
    <Modal onCancel={() => void answer(false)}>
      <h2 className="modal__title"><IconKey /> Connect {info.clientName}?</h2>
      <div className="modal__body stack">
        <p><strong>{info.clientName}</strong> wants to read and change your notes. You'll go back to <code className="inline-code">{info.redirectHost}</code> afterwards. Only continue if you just asked that app to connect.</p>
        <div className="field"><span className="field__label">What it can do</span>
          <label className="row"><input type="checkbox" className="checkbox" checked disabled /> Read notes</label>
          <label className="row"><input type="checkbox" className="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} /> Create and change notes (add to them, edit details, checklists, bin)</label>
        </div>
        <label className="field"><span className="field__label">Only notes with these labels</span>
          <input className="input" value={labels} placeholder="Any label. Or e.g. car, garage" onChange={(e) => setLabels(e.target.value)} /></label>
        <label className="row"><input type="checkbox" className="checkbox" checked={allowLocked} onChange={(e) => setAllowLocked(e.target.checked)} /> Include locked notes</label>
        <label className="row"><input type="checkbox" className="checkbox" checked={allowShared} onChange={(e) => setAllowShared(e.target.checked)} /> Include shared notes</label>
        <p className="text-3">Encrypted notes and bank cards are never available to apps. You can disconnect it any time in Settings &gt; API.</p>
      </div>
      <div className="modal__actions">
        <button className="btn btn--secondary" disabled={busy} onClick={() => void answer(false)}>Cancel</button>
        <button className="btn btn--primary" disabled={busy} onClick={() => void answer(true)}>{busy ? <span className="spinner" /> : "Connect"}</button>
      </div>
    </Modal>
  )
}
