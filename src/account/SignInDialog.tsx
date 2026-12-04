import { useState, type FormEvent } from "react"
import { Modal } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconGoogle, IconX, Logo } from "../icons"
import { authMessage, resetPassword, signInWithEmail, signInWithGoogle, signUpWithEmail } from "../lib/auth"

// ── Sign in, create an account, or reset a password ───────────────────────────

type Mode = "signin" | "signup" | "reset"

export function SignInDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<Mode>("signin")
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const run = async (fn: () => Promise<unknown>, done?: () => void) => {
    setBusy(true); setError("")
    try { await fn(); done?.() } catch (e) { setError(authMessage(e)) } finally { setBusy(false) }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (mode === "reset") return void run(() => resetPassword(email), () => { toast("Check your inbox for a link to reset your password"); setMode("signin") })
    if (mode === "signup") {
      if (password.length < 8) return setError("Choose a password with at least 8 characters.")
      return void run(() => signUpWithEmail(name, email, password), () => { toast("Account created. We've sent you an email to verify your address"); onClose() })
    }
    void run(() => signInWithEmail(email, password), onClose)
  }

  const title = mode === "signup" ? "Create your account" : mode === "reset" ? "Reset your password" : "Sign in to Notes"

  return (
    <Modal onCancel={onClose}>
      <div className="auth">
        <button className="btn btn--icon auth__close" aria-label="Close" onClick={onClose}><IconX /></button>
        <Logo size={44} />
        <h2 className="modal__title">{title}</h2>
        <p className="text-2 auth__intro">
          {mode === "reset" ? "Enter your email and we'll send you a link to choose a new password." : "Sync your notes across your devices and share them with family."}
        </p>

        {mode !== "reset" && (
          <>
            <button className="btn btn--secondary btn--lg btn--block" disabled={busy} onClick={() => void run(signInWithGoogle, onClose)}>
              <IconGoogle /> Continue with Google
            </button>
            <div className="auth__or"><span>or</span></div>
          </>
        )}

        <form className="stack auth__form" onSubmit={submit}>
          {mode === "signup" && (
            <label className="field"><span className="field__label">Your name</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
            </label>
          )}
          <label className="field"><span className="field__label">Email</span>
            <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus />
          </label>
          {mode !== "reset" && (
            <label className="field"><span className="field__label">Password</span>
              <input className="input" type="password" required minLength={mode === "signup" ? 8 : undefined} value={password}
                onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} />
              {mode === "signup" && <span className="field__hint">At least 8 characters</span>}
            </label>
          )}
          {error && <p className="field__error" role="alert">{error}</p>}
          <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
            {busy ? <span className="spinner" /> : mode === "signup" ? "Create account" : mode === "reset" ? "Send reset link" : "Sign in"}
          </button>
        </form>

        <div className="auth__links">
          {mode === "signin" && <>
            <button className="btn btn--ghost btn--sm" onClick={() => { setMode("reset"); setError("") }}>Forgotten your password?</button>
            <button className="btn btn--ghost btn--sm" onClick={() => { setMode("signup"); setError("") }}>New here? Create an account</button>
          </>}
          {mode !== "signin" && <button className="btn btn--ghost btn--sm" onClick={() => { setMode("signin"); setError("") }}>Back to sign in</button>}
        </div>
      </div>
    </Modal>
  )
}
