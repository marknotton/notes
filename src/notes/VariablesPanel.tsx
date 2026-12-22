import { useState, useSyncExternalStore } from "react"
import type { useDialogs } from "../components/Dialogs"
import { IconPlus, IconTrash } from "../icons"
import { SECRET_NAME, deleteSecret, secretNames, secretsVersion, setSecret, subscribeSecrets } from "../lib/variables/secrets"

// ── Settings → Variables ──────────────────────────────────────────────────────
// Secrets that web variables can send, like a Home Assistant token. They stay on
// this device: never in notes, backups, exports or sync.

export function VariablesPanel({ dialogs }: { dialogs: ReturnType<typeof useDialogs> }) {
  useSyncExternalStore(subscribeSecrets, secretsVersion)
  const names = secretNames()
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const bad = name && !SECRET_NAME.test(name) ? "Use letters, numbers and underscores, starting with a letter" : name && names.some((n) => n.toLowerCase() === name.toLowerCase()) ? "That name is already used. Remove it first to change it" : ""

  const add = () => { if (name && value && !bad) { setSecret(name, value); setName(""); setValue("") } }
  const remove = async (n: string) => {
    if (await dialogs.confirm({ title: `Remove “${n}”?`, body: "Variables that use it stop refreshing on this device until you add it again.", confirmLabel: "Remove", danger: true })) deleteSecret(n)
  }

  return (
    <section className="settings__section">
      <div>
        <h3>Secrets for variables</h3>
        <p className="text-3">Tokens and keys that web variables send, like a Home Assistant token. Write <code>{"{secret.name}"}</code> in a variable's headers, address or body and it's filled in as the request is sent. They stay on this device only: never in a note, backup, export or sync, so add them on each device you use.</p>
      </div>
      <div className="secretlist">
        {names.map((n) => (
          <div key={n} className="secretlist__row">
            <span><code>{`{secret.${n}}`}</code> <span className="text-3">· saved</span></span>
            <button type="button" className="btn btn--icon btn--sm" aria-label={`Remove ${n}`} onClick={() => void remove(n)}><IconTrash /></button>
          </div>
        ))}
        {!names.length && <p className="text-3">No secrets yet.</p>}
      </div>
      <form className="field" onSubmit={(e) => { e.preventDefault(); add() }}>
        <label htmlFor="secret-name">Add a secret</label>
        <div className="row">
          <input id="secret-name" className="input" style={{ flex: 1 }} placeholder="ha_token" value={name} spellCheck={false} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <input className="input" style={{ flex: 2 }} type="password" placeholder="The token or key" aria-label="Secret value" value={value} autoComplete="off" onChange={(e) => setValue(e.target.value)} />
          <button type="submit" className="btn btn--secondary" disabled={!name || !value || !!bad}><IconPlus /> Add</button>
        </div>
        {bad && <span className="vardlg__err">{bad}</span>}
      </form>
      <div>
        <h3>Running variables</h3>
        <p className="text-3">Web and script variables only run in a note this device has been told to trust, and stop if their requests or code change, such as when someone edits a shared note. Scripts run in a sandbox with no access to your notes. Nothing here is ever sent to our servers unless a variable is set to “Ask our server”.</p>
      </div>
    </section>
  )
}
