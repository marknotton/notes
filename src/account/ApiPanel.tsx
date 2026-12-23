import { useEffect, useState } from "react"
import type { User } from "firebase/auth"
import { addDoc, collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, updateDoc, where, type Timestamp } from "firebase/firestore"
import type { useDialogs } from "../components/Dialogs"
import { Modal } from "../components/Dialogs"
import { Toggle } from "../components/SettingsDialog"
import { toast } from "../components/Toasts"
import { IconCopy, IconKey, IconPlus, IconTrash, IconWebhook } from "../icons"
import { apiBaseUrl, call, firebase, mcpUrl } from "../lib/firebase"
import { copyText, openExternal, REPO_URL } from "../lib/platform"

// ── Settings → API ────────────────────────────────────────────────────────────
// Tokens let Home Assistant and other tools use your notes through the REST
// API. Webhooks tell them when a note changes. See docs/API.md.

const SCOPES = [
  { id: "notes:read", label: "Read notes" },
  { id: "notes:write", label: "Create and change notes" },
  { id: "groups:read", label: "See your groups" }
] as const

interface McpInfo { labels: string[] | null, allowLocked: boolean, allowShared: boolean }
interface AppRow { id: string, name: string, host: string, scopes: string[], mcp: McpInfo, createdAt: number | null, lastUsedAt: number | null }
interface TokenRow { id: string, name: string, scopes: string[], mcp?: McpInfo | null, oauthGrantId?: string, prefix: string, createdAt: Timestamp | null, lastUsedAt: Timestamp | null, revokedAt: Timestamp | null }
interface HookRow { id: string, url: string, events: string[], active: boolean, lastStatus?: number, failures?: number }

const when = (t: Timestamp | number | null) => (t ? (typeof t === "number" ? new Date(t) : t.toDate()).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never")
const mcpSummary = (m: McpInfo) => [
  m.labels?.length ? `Only notes labelled ${m.labels.join(", ")}` : "Any label",
  m.allowLocked ? "locked notes allowed" : "no locked notes",
  m.allowShared ? "shared notes allowed" : "no shared notes",
  "never encrypted notes or cards"
].join(" · ")
const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("")
const failMsg = (e: unknown) => (e instanceof Error ? e.message.replace(/^Firebase: /, "") : "Something went wrong")

export function ApiPanel({ user, dialogs }: { user: User, dialogs: ReturnType<typeof useDialogs> }) {
  const [tokens, setTokens] = useState<TokenRow[]>([])
  const [hooks, setHooks] = useState<HookRow[]>([])
  const [apps, setApps] = useState<AppRow[]>([])
  const [creating, setCreating] = useState(false)
  const [newToken, setNewToken] = useState<string | null>(null)

  useEffect(() => {
    const { db } = firebase()
    const a = onSnapshot(query(collection(db, "apiTokens"), where("uid", "==", user.uid)),
      (s) => setTokens(s.docs.map((d) => ({ id: d.id, ...d.data() }) as TokenRow).filter((t) => !t.revokedAt && !t.oauthGrantId).sort((x, y) => (y.createdAt?.toMillis() ?? 0) - (x.createdAt?.toMillis() ?? 0))), () => {})
    const b = onSnapshot(collection(db, "users", user.uid, "webhooks"), (s) => setHooks(s.docs.map((d) => ({ id: d.id, ...d.data() }) as HookRow)), () => {})
    return () => { a(); b() }
  }, [user.uid])

  const loadApps = () => call<Record<string, never>, { apps: AppRow[] }>("listConnectedApps", {}).then((r) => setApps(r.apps), () => {})
  useEffect(() => { void loadApps() }, [user.uid])
  const disconnect = async (a: AppRow) => {
    const ok = await dialogs.confirm({ title: `Disconnect “${a.name}”?`, body: "It stops working straight away and has to ask you again to reconnect.", confirmLabel: "Disconnect", danger: true })
    if (ok) call("revokeConnectedApp", { id: a.id }).then(() => { toast("Disconnected"); void loadApps() }, (e) => toast(failMsg(e), { kind: "error" }))
  }

  const revoke = async (t: TokenRow) => {
    const ok = await dialogs.confirm({ title: `Revoke “${t.name}”?`, body: "Anything using this token stops working straight away. This can't be undone.", confirmLabel: "Revoke", danger: true })
    if (ok) call("revokeApiToken", { id: t.id }).then(() => toast("Token revoked"), (e) => toast(failMsg(e), { kind: "error" }))
  }

  const addHook = async () => {
    const url = await dialogs.prompt({ title: "Add a webhook", hint: "The https address to send note changes to, such as a Home Assistant webhook URL.", confirmLabel: "Add webhook" })
    if (!url) return
    if (!/^https:\/\/[^/\s]+\.[^/\s]+/.test(url)) return toast("Use a public https address", { kind: "error" })
    const secret = randomSecret()
    try {
      await addDoc(collection(firebase().db, "users", user.uid, "webhooks"), { url: url.trim(), secret, events: [], active: true, createdAt: serverTimestamp(), failures: 0 })
      await dialogs.confirm({ title: "Webhook added", body: <><p>Each request is signed with this secret in the <code>X-Notes-Signature</code> header (HMAC-SHA256). Copy it now if you want to check signatures.</p><code className="token-reveal">{secret}</code></>, confirmLabel: "Done" })
    } catch (e) { toast(failMsg(e), { kind: "error" }) }
  }

  const test = async (h: HookRow) => {
    try {
      const r = await call<{ id: string }, { ok: boolean, status: number, message?: string }>("testWebhook", { id: h.id })
      toast(r.ok ? `Delivered (${r.status})` : r.status ? `It answered ${r.status}` : r.message ?? "Couldn't connect", { kind: r.ok ? "info" : "error" })
    } catch (e) { toast(failMsg(e), { kind: "error" }) }
  }

  return (
    <div className="settings__section stack">
      <p className="text-2">Let Home Assistant and other tools read and add notes. Your API address is <code className="inline-code">{apiBaseUrl()}</code>
        {" "}<button className="btn btn--ghost btn--sm" onClick={() => void copyText(apiBaseUrl()).then(() => toast("Copied"))}><IconCopy /> Copy</button></p>
      <p className="text-3">AI agents (Claude and others) connect to <code className="inline-code">{mcpUrl()}</code>
        {" "}<button className="btn btn--ghost btn--sm" onClick={() => void copyText(mcpUrl()).then(() => toast("Copied"))}><IconCopy /> Copy</button>
        {" "}Add it as a connector in Claude and sign in when asked, or use a token with “Allow AI agents” ticked.</p>
      <p><button className="btn btn--ghost btn--sm" onClick={() => void openExternal(`${REPO_URL}/blob/main/docs/home-assistant.md`)}>Home Assistant guide</button>
        <button className="btn btn--ghost btn--sm" onClick={() => void openExternal(`${REPO_URL}/blob/main/docs/API.md`)}>API reference</button>
        <button className="btn btn--ghost btn--sm" onClick={() => void openExternal(`${REPO_URL}/blob/main/docs/MCP.md`)}>AI agents guide</button></p>

      <div className="row"><div className="panel__label">Tokens</div><span className="spacer" />
        <button className="btn btn--secondary btn--sm" onClick={() => setCreating(true)}><IconPlus /> New token</button></div>
      {tokens.length === 0 && <p className="text-3">No tokens yet.</p>}
      {tokens.map((t) => (
        <div key={t.id} className="settings__row">
          <div><span><IconKey /> {t.name} <code className="inline-code">{t.prefix}…</code>{t.mcp && <>{" "}<span className="pill pill--accent">AI agents</span></>}</span>
            <span className="text-3">{t.scopes.map((s) => SCOPES.find((x) => x.id === s)?.label ?? s).join(", ")} · made {when(t.createdAt)} · last used {when(t.lastUsedAt)}</span>
            {t.mcp && <span className="text-3">{mcpSummary(t.mcp)}</span>}</div>
          <button className="btn btn--ghost btn--sm" onClick={() => void revoke(t)}>Revoke</button>
        </div>
      ))}

      <div className="row"><div className="panel__label">Connected apps</div></div>
      <p className="text-3">Apps you've signed in to Notes from, such as Claude. Disconnecting one signs it out at once.</p>
      {apps.length === 0 && <p className="text-3">No apps connected.</p>}
      {apps.map((a) => (
        <div key={a.id} className="settings__row">
          <div><span><IconKey /> {a.name} <code className="inline-code">{a.host}</code></span>
            <span className="text-3">{a.scopes.includes("notes:write") ? "Read and change notes" : "Read notes"} · connected {when(a.createdAt)} · last used {when(a.lastUsedAt)}</span>
            <span className="text-3">{mcpSummary(a.mcp)}</span></div>
          <button className="btn btn--ghost btn--sm" onClick={() => void disconnect(a)}>Disconnect</button>
        </div>
      ))}

      <div className="row"><div className="panel__label">Webhooks</div><span className="spacer" />
        <button className="btn btn--secondary btn--sm" onClick={() => void addHook()}><IconPlus /> Add webhook</button></div>
      <p className="text-3">Called whenever a note you can see is created, changed or deleted. Locked and encrypted notes never include their content.</p>
      {hooks.map((h) => (
        <div key={h.id} className="settings__row">
          <div><span><IconWebhook /> <span className="hook-url">{h.url}</span></span>
            <span className="text-3">{!h.active && (h.failures ?? 0) >= 10 ? "Turned off after 10 failed deliveries" : h.lastStatus !== undefined ? `Last response: ${h.lastStatus || "no connection"}` : "Not called yet"}</span></div>
          <Toggle label="Active" checked={h.active} onChange={(v) => void updateDoc(doc(firebase().db, "users", user.uid, "webhooks", h.id), { active: v, failures: 0 })} />
          <button className="btn btn--ghost btn--sm" onClick={() => void test(h)}>Test</button>
          <button className="btn btn--icon btn--sm" aria-label="Remove webhook" title="Remove" onClick={() => void deleteDoc(doc(firebase().db, "users", user.uid, "webhooks", h.id))}><IconTrash /></button>
        </div>
      ))}

      {creating && <CreateToken onClose={() => setCreating(false)} onCreated={(t) => { setCreating(false); setNewToken(t) }} />}
      {newToken && (
        <Modal onCancel={() => setNewToken(null)}>
          <h2 className="modal__title">Copy your token now</h2>
          <div className="modal__body stack">
            <p>This is the only time it's shown. Store it somewhere safe, such as Home Assistant's <code className="inline-code">secrets.yaml</code>.</p>
            <code className="token-reveal">{newToken}</code>
          </div>
          <div className="modal__actions">
            <button className="btn btn--secondary" onClick={() => void copyText(newToken).then(() => toast("Token copied"))}><IconCopy /> Copy</button>
            <button className="btn btn--primary" onClick={() => setNewToken(null)}>Done</button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function CreateToken({ onClose, onCreated }: { onClose: () => void, onCreated: (token: string) => void }) {
  const [name, setName] = useState("Home Assistant")
  const [scopes, setScopes] = useState<string[]>(["notes:read", "notes:write"])
  const [agent, setAgent] = useState(false)
  const [labels, setLabels] = useState("")
  const [allowLocked, setAllowLocked] = useState(false)
  const [allowShared, setAllowShared] = useState(false)
  const [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true)
    try {
      const list = labels.split(",").map((l) => l.trim()).filter(Boolean)
      const mcp = agent ? { labels: list.length ? list : null, allowLocked, allowShared } : undefined
      const r = await call<{ name: string, scopes: string[], mcp?: { labels: string[] | null, allowLocked: boolean, allowShared: boolean } }, { id: string, token: string }>("createApiToken", { name, scopes, ...(mcp ? { mcp } : {}) })
      onCreated(r.token)
    } catch (e) { toast(failMsg(e), { kind: "error" }); setBusy(false) }
  }
  return (
    <Modal onCancel={onClose}>
      <h2 className="modal__title"><IconKey /> New API token</h2>
      <div className="modal__body stack">
        <label className="field"><span className="field__label">Name</span>
          <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <div className="field"><span className="field__label">What it can do</span>
          {SCOPES.map((s) => (
            <label key={s.id} className="row"><input type="checkbox" className="checkbox" checked={scopes.includes(s.id)}
              onChange={(e) => setScopes(e.target.checked ? [...scopes, s.id] : scopes.filter((x) => x !== s.id))} /> {s.label}</label>
          ))}
        </div>
        <div className="field"><span className="field__label">AI agents</span>
          <label className="row"><input type="checkbox" className="checkbox" checked={agent} onChange={(e) => setAgent(e.target.checked)} /> Allow AI agents (Claude and others)</label>
          <span className="text-3">Lets an agent use this token through the MCP address. Encrypted notes and cards are never available to agents. This can't be changed later, so make a new token to change it.</span>
          {agent && (
            <div className="stack">
              <label className="field"><span className="field__label">Only notes with these labels</span>
                <input className="input" value={labels} placeholder="Any label. Or e.g. car, garage" onChange={(e) => setLabels(e.target.value)} /></label>
              <label className="row"><input type="checkbox" className="checkbox" checked={allowLocked} onChange={(e) => setAllowLocked(e.target.checked)} /> Include locked notes</label>
              <label className="row"><input type="checkbox" className="checkbox" checked={allowShared} onChange={(e) => setAllowShared(e.target.checked)} /> Include shared notes</label>
            </div>
          )}
        </div>
      </div>
      <div className="modal__actions">
        <button className="btn btn--secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn--primary" disabled={busy || !name.trim() || !scopes.length} onClick={() => void create()}>{busy ? <span className="spinner" /> : "Create token"}</button>
      </div>
    </Modal>
  )
}
