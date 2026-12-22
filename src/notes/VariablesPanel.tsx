import { useState, useSyncExternalStore } from "react"
import type { useDialogs } from "../components/Dialogs"
import { IconPlus, IconTrash } from "../icons"
import { toDef, isNetwork, nameKey, variableUsage, type VariableDef } from "../../shared/variables"
import type { Note } from "../../shared/model"
import type { NoteStore } from "../lib/store/noteStore"
import { VariableDialog } from "./Variable"
import { evaluateNote, liveFor, refreshNote, useLiveVersion } from "../lib/variables/engine"
import { GLOBAL_ID, getGlobalDefs, getGlobalList, globalDoc, removeGlobal, setGlobal } from "../lib/variables/library"
import { isTrusted, subscribeTrust, trust, trustVersion } from "../lib/variables/trust"
import { SECRET_NAME, deleteSecret, secretNames, secretsVersion, setSecret, subscribeSecrets } from "../lib/variables/secrets"

// ── Settings → Variables ──────────────────────────────────────────────────────
// Secrets that web variables can send, like a Home Assistant token. They stay on
// this device: never in notes, backups, exports or sync.

const noteName = (n: Note) => n.title.trim() || n.bodyText.trim().slice(0, 40) || "Untitled note"

export function VariablesPanel({ dialogs, store, onOpenNote }: { dialogs: ReturnType<typeof useDialogs>, store: NoteStore | null, onOpenNote: (note: Note) => void }) {
  const all = useSyncExternalStore(store ? store.subscribe : noSubscribe, store ? store.getSnapshot : noSnapshot)
  useSyncExternalStore(subscribeSecrets, secretsVersion)
  useSyncExternalStore(subscribeTrust, trustVersion)
  useLiveVersion()
  const [editing, setEditing] = useState<VariableDef | "new" | null>(null)
  const globals = getGlobalList()
  const defs = getGlobalDefs()
  const computed = evaluateNote(defs, GLOBAL_ID)
  const trusted = isTrusted(GLOBAL_ID, defs)
  const hasNetwork = globals.some((g) => isNetwork(g.kind))
  const host = { noteId: GLOBAL_ID, persist: true }
  // Encrypted notes keep their text sealed, so they can't be listed here
  const notes = new Map(all.filter((n) => !n.trashedAt && n.sensitivity !== "encrypted").map((n) => [n.id, n]))
  const usage = variableUsage([...notes.values()], defs)
  const openers = (ids: string[]) => ids.map((id) => notes.get(id)).filter((n): n is Note => !!n)
  const NoteLink = ({ note }: { note: Note }) => <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpenNote(note)}>{noteName(note)}</button>
  const removeGlobalVar = async (n: string) => {
    if (await dialogs.confirm({ title: `Remove “${n}”?`, body: "Notes that use it will show it as missing until you add it again.", confirmLabel: "Remove", danger: true })) removeGlobal(n)
  }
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
        <h3>Global variables</h3>
        <p className="text-3">Variables that belong to you, not to a note, so they keep working whatever happens to a note. Use one in any note by name, like <code>{"{millage}"}</code> in a formula, or add it as a chip with the <strong>{"{ }"}</strong> button. A variable inside a note with the same name wins. They can only use other global variables and secrets, and they sync with your account.</p>
      </div>
      <div className="secretlist">
        {globals.map((g) => {
          const c = computed.get(nameKey(g.name))
          const l = liveFor(GLOBAL_ID)[nameKey(g.name)]
          const idle = isNetwork(g.kind) && !trusted
          const text = c?.error && c.value === undefined ? c.error : (c?.text ?? g.value) || "Nothing yet"
          return (
            <div key={g.name} className="secretlist__row" style={{ flexWrap: "wrap" }}>
              <button type="button" className="btn btn--ghost btn--sm" style={{ flex: 1, justifyContent: "flex-start", textAlign: "left" }} onClick={() => setEditing(g)}>
                <code>{`{${g.name}}`}</code>&nbsp;<span className="text-3">· {g.kind === "http" ? "web request" : g.kind === "value" ? "text" : g.kind} · </span>{text}{idle ? <span className="text-3"> · not run on this device yet</span> : l?.error ? <span className="text-3"> · {l.error}</span> : null}
              </button>
              <button type="button" className="btn btn--icon btn--sm" aria-label={`Remove ${g.name}`} onClick={() => void removeGlobalVar(g.name)}><IconTrash /></button>
              {(() => { const used = openers(usage.byGlobal.get(nameKey(g.name)) ?? []); return used.length ? <div className="text-3" style={{ flexBasis: "100%" }}>Used in {used.slice(0, 6).map((n) => <NoteLink key={n.id} note={n} />)}{used.length > 6 ? ` and ${used.length - 6} more` : ""}</div> : null })()}
            </div>
          )
        })}
        {!globals.length && <p className="text-3">No global variables yet.</p>}
      </div>
      <div className="row">
        <button type="button" className="btn btn--secondary" onClick={() => setEditing("new")}><IconPlus /> Add a global variable</button>
        {hasNetwork && !trusted && <button type="button" className="btn btn--secondary" title="Look over the list first. Variables from your account or a backup don't run until you do" onClick={() => { trust(GLOBAL_ID, defs); void refreshNote({ noteId: GLOBAL_ID, doc: globalDoc(), persist: true, force: true, trusted: true }) }}>Run web and script variables</button>}
      </div>
      <div>
        <h3>Variables in your notes</h3>
        <p className="text-3">Every note that has its own variables or uses a global one. Click a note to open it.</p>
      </div>
      <div className="secretlist">
        {usage.perNote.map((p) => { const n = notes.get(p.id); return n ? (
          <div key={p.id} className="secretlist__row" style={{ flexWrap: "wrap" }}>
            <NoteLink note={n} />
            <span className="text-3" style={{ flex: 1 }}>
              {p.defines.length ? <>its own: {p.defines.map((d) => <code key={d}>{`{${d}}`} </code>)}</> : null}
              {p.defines.length && p.usesGlobal.length ? " · " : null}
              {p.usesGlobal.length ? <>global: {p.usesGlobal.map((d) => <code key={d}>{`{${d}}`} </code>)}</> : null}
            </span>
          </div>) : null })}
        {!usage.perNote.length && <p className="text-3">No note uses a variable yet.</p>}
      </div>
      {editing && (
        <VariableDialog host={host} existing={editing === "new" ? undefined : toDef(editing as unknown as Record<string, unknown>)} onClose={() => setEditing(null)}
          onSave={(next) => setGlobal(next)} onInsert={(next) => setGlobal(next)} onRemove={() => { const n = editing === "new" ? "" : editing.name; setEditing(null); if (n) void removeGlobalVar(n) }} />
      )}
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

const noSubscribe = () => () => {}
const noNotes: Note[] = []
const noSnapshot = () => noNotes
