import { useState } from "react"
import type { User } from "firebase/auth"
import type { useDialogs } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconGoogle, IconLogout, IconMail } from "../icons"
import { addPassword, authMessage, changePassword, deleteAccount, hasGoogle, hasPassword, linkGoogle, reauthenticate, resendVerification, updateName } from "../lib/auth"

// ── Settings → Account ────────────────────────────────────────────────────────

interface Props {
  user: User
  dialogs: ReturnType<typeof useDialogs>
  onSignOut: () => void
  /** Called once the account is gone, to clear this device */
  onDeleted: () => void
}

export function AccountPanel({ user, dialogs, onSignOut, onDeleted }: Props) {
  const [, force] = useState(0)
  const refresh = () => force((n) => n + 1)
  const attempt = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast(ok); refresh() } catch (e) { toast(authMessage(e), { kind: "error" }) }
  }

  const rename = async () => {
    const name = await dialogs.prompt({ title: "Your name", initial: user.displayName ?? "", hint: "Shown to people you share notes with." })
    if (name !== null) await attempt(() => updateName(user, name), "Name updated")
  }

  const setPassword = async () => {
    if (hasPassword(user)) {
      const current = await dialogs.prompt({ title: "Current password", confirmLabel: "Next" })
      if (!current) return
      const next = await dialogs.prompt({ title: "New password", hint: "At least 8 characters.", confirmLabel: "Change password" })
      if (!next) return
      if (next.length < 8) return toast("Choose a password with at least 8 characters.", { kind: "error" })
      await attempt(() => changePassword(user, current, next), "Password changed")
    } else {
      const next = await dialogs.prompt({ title: "Add a password", hint: `So you can also sign in with ${user.email} and a password. At least 8 characters.`, confirmLabel: "Add password" })
      if (!next) return
      if (next.length < 8) return toast("Choose a password with at least 8 characters.", { kind: "error" })
      await attempt(() => addPassword(user, next), "Password added")
    }
  }

  const remove = async () => {
    const ok = await dialogs.confirm({
      title: "Delete your account?",
      body: <>This permanently deletes your notes, the groups you own and your API tokens, on every device. Notes other people own and have shared with you stay with them. <strong>This can't be undone.</strong></>,
      confirmLabel: "Delete my account", danger: true
    })
    if (!ok) return
    try {
      let password: string | undefined
      if (hasPassword(user)) {
        const p = await dialogs.prompt({ title: "Enter your password to confirm", confirmLabel: "Delete my account" })
        if (!p) return
        password = p
      }
      await reauthenticate(user, password)
      await deleteAccount(user)
      onDeleted()
    } catch (e) { toast(authMessage(e), { kind: "error" }) }
  }

  const initial = (user.displayName || user.email || "?").slice(0, 1).toUpperCase()

  return (
    <div className="settings__section stack">
      <div className="account-head">
        <span className="avatar avatar--lg">{user.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : initial}</span>
        <div>
          <strong>{user.displayName || "No name yet"}</strong>
          <div className="text-3">{user.email}</div>
        </div>
        <span className="spacer" />
        <button className="btn btn--secondary btn--sm" onClick={() => void rename()}>Change name</button>
      </div>

      {user.email && !user.emailVerified && (
        <div className="banner banner--warning">
          <IconMail /><span>Verify your email address to accept invitations.</span><span className="spacer" />
          <button className="btn btn--sm btn--secondary" onClick={() => void attempt(() => resendVerification(user), "Verification email sent")}>Resend email</button>
          <button className="btn btn--sm btn--ghost" onClick={() => void attempt(() => user.reload())}>I've verified it</button>
        </div>
      )}

      <div className="panel__label">Ways to sign in</div>
      <div className="settings__row">
        <div><span><IconGoogle /> Google</span><span className="text-3">{hasGoogle(user) ? "Connected" : "Not connected"}</span></div>
        {!hasGoogle(user) && <button className="btn btn--secondary btn--sm" onClick={() => void attempt(() => linkGoogle(user), "Google connected")}>Connect Google</button>}
      </div>
      <div className="settings__row">
        <div><span>Email and password</span><span className="text-3">{hasPassword(user) ? "Set up" : "Not set up"}</span></div>
        {user.email && <button className="btn btn--secondary btn--sm" onClick={() => void setPassword()}>{hasPassword(user) ? "Change password" : "Add a password"}</button>}
      </div>

      <div className="panel__label">This device</div>
      <div className="settings__row">
        <div><span>Sign out</span><span className="text-3">Your notes are removed from this device. They stay in your account.</span></div>
        <button className="btn btn--secondary btn--sm" onClick={onSignOut}><IconLogout /> Sign out</button>
      </div>

      <div className="panel__label">Danger zone</div>
      <div className="settings__row">
        <div><span>Delete account</span><span className="text-3">Deletes everything you own, everywhere.</span></div>
        <button className="btn btn--danger btn--sm" onClick={() => void remove()}>Delete account</button>
      </div>
    </div>
  )
}
