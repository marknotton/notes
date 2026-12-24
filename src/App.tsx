import { VariablesPanel } from "./notes/VariablesPanel"
import { startGlobalSync } from "./lib/variables/library"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AppBar } from "./components/AppBar"
import { AboutDialog } from "./components/AboutDialog"
import { useDialogs } from "./components/Dialogs"
import { SettingsDialog } from "./components/SettingsDialog"
import { Toasts } from "./components/Toasts"
import { UpdateNotice } from "./components/Updates"
import { useAppSettings } from "./hooks/useAppSettings"
import { Logo } from "./icons"
import { listenForCommands, useCommands } from "./lib/commands"
import { listenFor, listenForQuit, listenForShare, quitApp, sharedFiles, setUnsavedGuard, type SharePayload } from "./lib/platform"
import { useAppearance } from "./lib/theme"
import { setUpdateGuard } from "./lib/updates"
import { backgroundCss } from "./lib/backgrounds"
import { uuid } from "./lib/store/noteStore"
import { Board, type BoardHooks } from "./notes/Board"
import { AccountPanel } from "./account/AccountPanel"
import { ApiPanel } from "./account/ApiPanel"
import { ConnectDialog } from "./account/ConnectDialog"
import { SignInDialog } from "./account/SignInDialog"
import { SyncChip, syncText } from "./account/SyncChip"
import { rememberedUid, useSession } from "./account/useSession"
import { useAuth } from "./lib/auth"
import { firebaseConfigured } from "./lib/firebase"
import type { SettingsTab } from "./components/SettingsDialog"
import { useGroups } from "./groups/data"
import { GroupsDialog } from "./groups/GroupsDialog"
import { InvitesBanner } from "./groups/InvitesBanner"
import { ShareDialog } from "./groups/ShareDialog"
import { toast } from "./components/Toasts"
import { newNote, type Note } from "../shared/model"
import { textToRich } from "../shared/text"
import { Vault } from "./lib/crypto/vault"
import { addImages } from "./lib/attachments"
import { SecurityPanel } from "./security/SecurityPanel"
import { BackupPanel } from "./backup/BackupPanel"
import { FooterPanel } from "./notes/FooterPanel"
import { SensitivityDialog, UnlockDialog } from "./security/SecurityDialogs"
import { useVaultVersion } from "./security/useVault"
import { IconGear, IconLock } from "./icons"
import type { Sensitivity } from "../shared/model"

type VaultUi =
  | { kind: "unlock", need: Exclude<Sensitivity, "none">, resolve: (ok: boolean) => void }
  | { kind: "sensitivity", note: Note, set: (p: Partial<Note>) => void }

export default function App() {
  const { settings, update } = useAppSettings()
  useAppearance(settings)
  const dialogs = useDialogs()
  const [showSettings, setShowSettings] = useState<false | string>(false)
  const [showSignIn, setShowSignIn] = useState(false)
  const [showAbout, setShowAbout] = useState(false)
  const [dirty, setDirty] = useState(false)
  const { user, ready } = useAuth()
  const { store, engine, signOutHere, forget } = useSession(user, ready, dialogs)
  const { groups, incoming, outgoing } = useGroups(user)
  const [showGroups, setShowGroups] = useState(false)
  const [sharing, setSharing] = useState<string | null>(null)
  const [openRequest, setOpenRequest] = useState<{ note: Note, isNew: boolean } | null>(null)

  // Sensitive notes: one vault per account's notes, locked whenever the account changes
  const autoLock = useRef(5); autoLock.current = settings?.autoLockMinutes ?? 5
  const vault = useMemo(() => (store ? new Vault(store, store.uid, () => autoLock.current) : null), [store])
  useEffect(() => { if (!vault) return; const stop = vault.startAutoLock(); return () => { stop(); void vault.lock() } }, [vault])
  useEffect(() => { if (vault && user && ready && store?.uid === user.uid) vault.syncKeys() }, [vault, user, ready, store])
  const vaultVersion = useVaultVersion(vault)
  const [vaultUi, setVaultUi] = useState<VaultUi | null>(null)

  // /?invite=… from an invitation link: sign in first, then it shows as a banner
  useEffect(() => {
    if (!ready) return
    const params = new URLSearchParams(location.search)
    if (!params.has("invite")) return
    history.replaceState(null, "", location.pathname)
    if (!firebaseConfigured) return
    if (!user) { setShowSignIn(true); toast("Sign in with the email address the invitation was sent to") }
    else if (!user.emailVerified) toast("Verify your email address to see your invitation. Check your inbox")
  }, [ready, user])

  // /?connect=… from an app asking to be connected (Claude and others): sign in, then approve
  const [connectId, setConnectId] = useState<string | null>(null)
  useEffect(() => {
    if (!ready) return
    const id = new URLSearchParams(location.search).get("connect")
    if (!id) return
    history.replaceState(null, "", location.pathname)
    setConnectId(id)
    if (firebaseConfigured && !user) { setShowSignIn(true); toast("Sign in to connect the app") }
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => listenForCommands(), [])
  useEffect(() => { startGlobalSync() }, [])
  useEffect(() => listenFor("menu:settings", () => setShowSettings("appearance")), [])
  useEffect(() => listenFor("menu:about", () => setShowAbout(true)), [])
  useEffect(() => listenFor("menu:updates", () => setShowAbout(true)), [])

  // Shared content (Android share sheet, PWA share target) and ?new= shortcuts
  useEffect(() => {
    if (!store) return
    const fromShare = async (p: SharePayload) => {
      const note = noteFromShare(p, store.uid)
      const files = await sharedFiles(p)
      if (files.length) {
        const { added, skipped } = await addImages(store, note.id, files)
        note.attachments = added
        if (skipped.length) toast(skipped.join(". "), { kind: "error" })
      }
      setOpenRequest({ note, isNew: true })
    }
    const off = listenForShare((p) => void fromShare(p))
    const params = new URLSearchParams(location.search)
    const kind = params.get("new")
    if (kind === "note" || kind === "list") {
      setOpenRequest({ note: newNote(uuid(), { type: kind === "list" ? "checklist" : "text", ownerUid: store.uid, items: kind === "list" ? [{ id: uuid(), text: "", done: false, indent: 0, pos: 0, remindAt: null }] : [] }), isNew: true })
      history.replaceState(null, "", location.pathname)
    }
    return off
  }, [store])

  // Closing or quitting with unsaved edits asks first
  useEffect(() => setUnsavedGuard(dirty), [dirty])
  const settle = useCallback(async (action: string) => {
    if (!dirty) return true
    const choice = await dialogs.unsaved({ title: "Leave without saving?", body: `A note has unsaved edits. Discard them and ${action}?`, saveLabel: "Keep editing", discardLabel: "Discard" })
    return choice === "discard"
  }, [dirty, dialogs])
  useEffect(() => listenForQuit(() => { void settle("quit").then((ok) => { if (ok) void quitApp() }) }), [settle])
  useEffect(() => setUpdateGuard(() => settle("update Notes")), [settle])

  useCommands((cmd) => {
    if (cmd === "settings") { setShowSettings("appearance"); return true }
    if (cmd === "refresh") { if (engine) void engine.refresh(); else void store?.reloadAll(); return true }
    return false
  })

  const initial = (user?.displayName || user?.email || "?").slice(0, 1).toUpperCase()
  const hooks: BoardHooks = useMemo(() => ({
    brand: <button className="brand" onClick={() => setShowAbout(true)} title="About Notes"><Logo size={26} /> <span className="brand__label">Notes</span></button>,
    topRight: (
      <>
        {engine && <SyncChip engine={engine} />}
        {vault && (vault.encryptedOpen || vault.lockedNotesOpen) && (
          <button className="btn btn--icon" aria-label="Lock sensitive notes" title="Lock sensitive notes" onClick={() => void vault.lock()}><IconLock /></button>
        )}
        {firebaseConfigured && (user
          ? <button className="avatar account-button" title={`Account: ${user.email ?? ""}`} onClick={() => setShowSettings("account")}>
              {user.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : initial}
            </button>
          : !ready && rememberedUid()
            ? <span className="avatar account-button" aria-hidden="true" />
            : <button className="btn btn--primary btn--sm" onClick={() => setShowSignIn(true)}>Sign in</button>)}
        {!user && <button className="btn btn--icon" aria-label="Settings" title="Settings" onClick={() => setShowSettings("appearance")}><IconGear /></button>}
      </>
    ),
    groups: groups.map((g) => ({ id: g.id, name: g.name, members: g.memberUids.length })),
    onManageGroups: user ? () => setShowGroups(true) : undefined,
    onShare: user ? (n: Note) => setSharing(n.id) : undefined,
    banner: <InvitesBanner invites={incoming} onAccepted={() => void engine?.refresh()} />,
    isUnlocked: (n: Note) => !vault || vault.isOpen(n),
    unlock: (n: Note) => new Promise<boolean>((resolve) => {
      if (!vault || n.sensitivity === "none") return resolve(true)
      setVaultUi({ kind: "unlock", need: n.sensitivity, resolve })
    }),
    reveal: vault ? (n: Note) => vault.reveal(n) : undefined,
    openVersion: vault ? (n: Note) => vault.openForEditing(n) : undefined,
    prepare: vault ? (n: Note) => vault.openForEditing(n) : undefined,
    save: vault && store ? async (original: Note | null, draft: Note) => {
      const sensitive = draft.sensitivity === "encrypted" || original?.sensitivity === "encrypted"
      if (sensitive) return vault.save(original ?? draft, draft)
      return original ? store.saveEdit(original, draft) : { note: await store.put(draft), conflictCopy: null }
    } : undefined,
    onLock: vault ? (fn: () => Promise<void> | void) => vault.onBeforeLock(fn) : undefined,
    relock: vault ? () => void vault.lock() : undefined,
    onSensitivity: vault ? (note: Note, set: (p: Partial<Note>) => void) => setVaultUi({ kind: "sensitivity", note, set }) : undefined,
    syncLabel: (pending: boolean) => engine ? syncText(engine.getStatus(), pending ? 1 : 0) : "Saved on this device"
  }), [engine, user, initial, groups, incoming, vault, store, vaultVersion]) // eslint-disable-line react-hooks/exhaustive-deps

  const securityTab: SettingsTab[] = vault && settings
    ? [{ id: "security", label: "Security", render: () => <SecurityPanel vault={vault} signedIn={!!user} settings={settings} update={update} dialogs={dialogs} /> }]
    : []
  const backupTab: SettingsTab[] = store && settings
    ? [{ id: "backup", label: "Backup and restore", render: () => <BackupPanel store={store} vault={vault} signedIn={!!user} groups={groups.map((g) => ({ id: g.id, name: g.name }))} settings={settings} update={update} dialogs={dialogs} /> }]
    : []
  const footerTab: SettingsTab[] = store ? [{ id: "footer", label: "Note footer", render: () => <FooterPanel store={store} /> }] : []
  const variablesTab: SettingsTab[] = [{ id: "variables", label: "Variables", render: () => <VariablesPanel dialogs={dialogs} store={store} onOpenNote={(note) => { setShowSettings(false); setOpenRequest({ note, isNew: false }) }} /> }]
  const extraTabs: SettingsTab[] = user
    ? [...footerTab, ...securityTab, ...backupTab, ...variablesTab, { id: "account", label: "Account", render: () => <AccountPanel user={user} dialogs={dialogs} onSignOut={() => { setShowSettings(false); void signOutHere() }} onDeleted={() => void forget()} /> },
      { id: "api", label: "API", render: () => <ApiPanel user={user} dialogs={dialogs} /> }]
    : [...footerTab, ...securityTab, ...backupTab, ...variablesTab]

  if (!settings || !store) return null
  const wallpaper = backgroundCss(settings.wallpaper)

  return (
    <div className="app" style={wallpaper.backgroundImage ? { backgroundImage: wallpaper.backgroundImage, backgroundSize: wallpaper.backgroundSize ?? "auto" } : undefined}>
      <AppBar />
      <Board key={store.scope} store={store} settings={settings} update={update} dialogs={dialogs} onDirty={setDirty} hooks={hooks}
        openRequest={openRequest} clearOpenRequest={() => setOpenRequest(null)} />

      {showSettings && <SettingsDialog settings={settings} update={update} onClose={() => setShowSettings(false)} extraTabs={extraTabs} initialTab={showSettings} onAbout={() => { setShowSettings(false); setShowAbout(true) }} />}
      {connectId && user && <ConnectDialog requestId={connectId} onClose={() => setConnectId(null)} />}
      {showSignIn && <SignInDialog onClose={() => setShowSignIn(false)} />}
      {showGroups && user && <GroupsDialog user={user} groups={groups} outgoing={outgoing} dialogs={dialogs} onClose={() => setShowGroups(false)} />}
      {sharing && user && <ShareDialog user={user} store={store} noteId={sharing} groups={groups} outgoing={outgoing} dialogs={dialogs}
        onClose={() => setSharing(null)} onManageGroups={() => { setSharing(null); setShowGroups(true) }} />}
      {vault && vaultUi?.kind === "unlock" && (
        <UnlockDialog vault={vault} need={vaultUi.need} signedIn={!!user} onDone={(ok) => { vaultUi.resolve(ok); setVaultUi(null) }} />
      )}
      {vault && vaultUi?.kind === "sensitivity" && (
        <SensitivityDialog vault={vault} note={vaultUi.note} signedIn={!!user} onClose={() => setVaultUi(null)}
          onPick={(s) => { vaultUi.set({ sensitivity: s }); if (s !== vaultUi.note.sensitivity && !settings.autosave) toast(s === "encrypted" ? "Save the note to encrypt it" : s === "locked" ? "Save the note to lock it" : "Save the note to apply this") }} />
      )}
      {showAbout && <AboutDialog user={user} store={store} engine={engine} settings={settings} onClose={() => setShowAbout(false)} />}
      {dialogs.node}
      <UpdateNotice />
      <Toasts />
    </div>
  )
}

/** A new note from shared text: URLs become link previews later, text the body */
export function noteFromShare(p: SharePayload, uid: string | null): Note {
  const text = (p.text ?? "").trim()
  const urlMatch = text.match(/https?:\/\/\S+/)
  const onlyUrl = urlMatch && text === urlMatch[0]
  return newNote(uuid(), {
    ownerUid: uid,
    title: (p.subject ?? "").trim().slice(0, 300),
    body: text && !onlyUrl ? textToRich(text) : null,
    bodyText: onlyUrl ? "" : text,
    links: urlMatch ? [{ url: urlMatch[0] }] : []
  })
}
