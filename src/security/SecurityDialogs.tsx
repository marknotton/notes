import { useEffect, useRef, useState, type FormEvent } from "react"
import type { Note, Sensitivity } from "../../shared/model"
import { Modal } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconCopy, IconDevice, IconEye, IconEyeOff, IconLock, IconShield } from "../icons"
import { deviceUnlockAvailable } from "../lib/crypto/device"
import type { Vault } from "../lib/crypto/vault"
import { copyText, errorMessage, isTauri } from "../lib/platform"
import { useVaultVersion } from "./useVault"

export const MIN_PASSPHRASE = 8

// ── Small pieces ──────────────────────────────────────────────────────────────

function Secret({ label, value, onChange, autoFocus, autoComplete, inputMode }: {
  label: string, value: string, onChange: (v: string) => void, autoFocus?: boolean, autoComplete?: string, inputMode?: "numeric" | "text"
}) {
  const [show, setShow] = useState(false)
  return (
    <label className="field"><span className="field__label">{label}</span>
      <span className="secret-input">
        <input className="input" type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)}
          autoFocus={autoFocus} autoComplete={autoComplete ?? "off"} inputMode={inputMode} spellCheck={false} />
        <button type="button" className="btn btn--icon btn--sm" aria-label={show ? "Hide" : "Show"} onClick={() => setShow(!show)}>{show ? <IconEyeOff /> : <IconEye />}</button>
      </span>
    </label>
  )
}

function useBusy() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null)
    try { await fn() } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  return { busy, error, setError, run }
}

/** Shows a new recovery key once, and only lets you carry on once you say you've kept it */
export function RecoveryKey({ code, onDone }: { code: string, onDone: () => void }) {
  const [kept, setKept] = useState(false)
  return (
    <>
      <h2 className="modal__title"><IconShield /> Save your recovery key</h2>
      <div className="modal__body stack">
        <p>If you forget your passphrase, this key is the only other way to open your encrypted notes. Keep it somewhere safe, such as a password manager or on paper.</p>
        <code className="token-reveal recovery-key">{code}</code>
        <p className="text-3">It won't be shown again. If you lose both the passphrase and this key, encrypted notes can't be recovered by anyone, including us.</p>
        <label className="row"><input type="checkbox" className="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} /> I've saved my recovery key</label>
      </div>
      <div className="modal__actions">
        <button className="btn btn--secondary" onClick={() => void copyText(code).then(() => toast("Recovery key copied"))}><IconCopy /> Copy</button>
        <button className="btn btn--primary" disabled={!kept} onClick={onDone}>Done</button>
      </div>
    </>
  )
}

/** Choose a new passphrase (twice) */
export function NewPassphrase({ title, intro, action, onSubmit, onCancel }: {
  title: string, intro: string, action: string, onSubmit: (p: string) => Promise<void>, onCancel: () => void
}) {
  const [a, setA] = useState("")
  const [b, setB] = useState("")
  const { busy, error, run } = useBusy()
  const problem = a.length < MIN_PASSPHRASE ? `At least ${MIN_PASSPHRASE} characters` : a !== b ? "The passphrases don't match" : null
  const submit = (e: FormEvent) => { e.preventDefault(); if (!problem) void run(() => onSubmit(a)) }
  return (
    <form onSubmit={submit}>
      <h2 className="modal__title"><IconShield /> {title}</h2>
      <div className="modal__body stack">
        <p>{intro}</p>
        <Secret label="Passphrase" value={a} onChange={setA} autoFocus autoComplete="new-password" />
        <Secret label="Type it again" value={b} onChange={setB} autoComplete="new-password" />
        <p className="text-3">{a && problem ? problem : "A few unrelated words make a strong passphrase that's easy to remember."}</p>
        {error && <p className="field__error">{error}</p>}
      </div>
      <div className="modal__actions">
        <button type="button" className="btn btn--secondary" onClick={onCancel}>Cancel</button>
        <button className="btn btn--primary" disabled={busy || !!problem}>{busy ? <span className="spinner" /> : action}</button>
      </div>
    </form>
  )
}

/** Choose a PIN for locked notes on this device */
export function NewPin({ onSubmit, onCancel }: { onSubmit: (pin: string) => Promise<void>, onCancel: () => void }) {
  const [a, setA] = useState("")
  const [b, setB] = useState("")
  const { busy, error, run } = useBusy()
  const problem = a.length < 4 ? "At least 4 characters" : a !== b ? "The PINs don't match" : null
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!problem) void run(() => onSubmit(a)) }}>
      <h2 className="modal__title"><IconLock /> Choose a PIN</h2>
      <div className="modal__body stack">
        <p>Locked notes are hidden on this device until you enter this PIN. They're hidden, not encrypted: use "Encrypted" for anything truly private.</p>
        <Secret label="PIN" value={a} onChange={setA} autoFocus inputMode="numeric" autoComplete="new-password" />
        <Secret label="Type it again" value={b} onChange={setB} inputMode="numeric" autoComplete="new-password" />
        {a && problem && <p className="text-3">{problem}</p>}
        {error && <p className="field__error">{error}</p>}
      </div>
      <div className="modal__actions">
        <button type="button" className="btn btn--secondary" onClick={onCancel}>Cancel</button>
        <button className="btn btn--primary" disabled={busy || !!problem}>{busy ? <span className="spinner" /> : "Set PIN"}</button>
      </div>
    </form>
  )
}

// ── Unlocking ─────────────────────────────────────────────────────────────────

type UnlockMode = "pin" | "passphrase" | "recovery" | "forgot" | "newPin"

/** Asks for whatever opens this kind of note. Resolves true once it's open */
export function UnlockDialog({ vault, need, signedIn, onDone }: { vault: Vault, need: Exclude<Sensitivity, "none">, signedIn: boolean, onDone: (ok: boolean) => void }) {
  useVaultVersion(vault)
  const initial: UnlockMode = need === "encrypted" ? "passphrase" : vault.hasPin ? "pin" : vault.hasKeys ? "passphrase" : "newPin"
  const [mode, setMode] = useState<UnlockMode>(initial)
  const [value, setValue] = useState("")
  const { busy, error, setError, run } = useBusy()
  const [deviceOk, setDeviceOk] = useState(false)
  useEffect(() => { if (!isTauri) void deviceUnlockAvailable().then(setDeviceOk) }, [])
  const device = vault.deviceFile
  const canDevice = deviceOk && !!device && (need === "locked" || !!device.wrapped)
  const done = () => { if (vault.isOpen({ sensitivity: need } as Note)) onDone(true) }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      if (mode === "pin") await vault.unlockPin(value)
      else if (mode === "passphrase") await vault.unlock(value)
      else if (mode === "recovery") await vault.unlockWithRecovery(value)
      done()
    })
  }
  const useDevice = () => void run(async () => {
    const r = await vault.unlockDevice()
    if (need === "encrypted" && !r.encrypted) throw new Error("This device can't open encrypted notes with a fingerprint. Use your passphrase")
    done()
  })
  // Offer the fingerprint or face scan straight away where this device has it set up
  const autoTried = useRef(false)
  useEffect(() => {
    if (canDevice && !autoTried.current && (mode === "pin" || mode === "passphrase")) { autoTried.current = true; useDevice() }
  }, [canDevice]) // eslint-disable-line react-hooks/exhaustive-deps
  const switchTo = (m: UnlockMode) => { setMode(m); setValue(""); setError(null) }

  if (mode === "newPin") return <Modal onCancel={() => onDone(false)}><NewPin onCancel={() => onDone(false)} onSubmit={async (p) => { await vault.setPin(p); onDone(true) }} /></Modal>

  if (mode === "forgot") {
    return (
      <Modal onCancel={() => onDone(false)}>
        <h2 className="modal__title"><IconLock /> Forgot your PIN?</h2>
        <div className="modal__body stack">
          <p>The PIN only hides locked notes on this device, so it can be reset.</p>
          {vault.hasKeys && <p>If you use encrypted notes, your passphrase opens locked notes too.</p>}
          {signedIn
            ? <p>To reset it, sign out of this device and sign in again (Settings → Account). Your notes are kept in your account.</p>
            : <p>Notes on this device aren't in an account, so resetting the PIN just removes it.</p>}
        </div>
        <div className="modal__actions">
          <button className="btn btn--secondary" onClick={() => switchTo("pin")}>Back</button>
          {vault.hasKeys && <button className="btn btn--secondary" onClick={() => switchTo("passphrase")}>Use passphrase</button>}
          {!signedIn && <button className="btn btn--danger" onClick={() => void vault.removePin().then(() => switchTo("newPin"))}>Reset PIN</button>}
        </div>
      </Modal>
    )
  }

  const label = mode === "pin" ? "PIN" : mode === "recovery" ? "Recovery key" : "Passphrase"
  return (
    <Modal onCancel={() => onDone(false)}>
      <form onSubmit={submit}>
        <h2 className="modal__title">{need === "encrypted" ? <><IconShield /> Unlock encrypted notes</> : <><IconLock /> Unlock locked notes</>}</h2>
        <div className="modal__body stack">
          {mode === "recovery"
            ? <p>Enter the recovery key you saved when you set up encrypted notes. Afterwards, choose a new passphrase in Settings → Security.</p>
            : need === "encrypted" ? <p>Encrypted notes stay unlocked until you lock them, the app is in the background, or you're inactive for a while.</p> : null}
          {mode === "recovery"
            ? <label className="field"><span className="field__label">{label}</span>
                <input className="input recovery-input" value={value} onChange={(e) => setValue(e.target.value)} autoFocus spellCheck={false} autoComplete="off" placeholder="XXXX-XXXX-…" /></label>
            : <Secret label={label} value={value} onChange={setValue} autoFocus inputMode={mode === "pin" ? "numeric" : "text"} autoComplete={mode === "pin" ? "off" : "current-password"} />}
          {error && <p className="field__error">{error}</p>}
          <div className="row row--wrap">
            {mode === "pin" && <button type="button" className="btn btn--ghost btn--sm" onClick={() => switchTo("forgot")}>Forgot PIN?</button>}
            {mode === "pin" && vault.hasKeys && <button type="button" className="btn btn--ghost btn--sm" onClick={() => switchTo("passphrase")}>Use passphrase</button>}
            {mode === "passphrase" && <button type="button" className="btn btn--ghost btn--sm" onClick={() => switchTo("recovery")}>Forgot passphrase? Use your recovery key</button>}
            {mode !== "passphrase" && mode !== "pin" && <button type="button" className="btn btn--ghost btn--sm" onClick={() => switchTo(need === "locked" && vault.hasPin ? "pin" : "passphrase")}>Back</button>}
          </div>
        </div>
        <div className="modal__actions">
          {canDevice && <button type="button" className="btn btn--secondary" disabled={busy} onClick={useDevice}><IconDevice /> Use fingerprint or face</button>}
          <button type="button" className="btn btn--secondary" onClick={() => onDone(false)}>Cancel</button>
          <button className="btn btn--primary" disabled={busy || !value.trim()}>{busy ? <span className="spinner" /> : "Unlock"}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── Choosing how private a note is ────────────────────────────────────────────

type Step = "choose" | "pin" | "setUp" | "recovery" | "unlock"

export function SensitivityDialog({ vault, note, signedIn, onPick, onClose }: {
  vault: Vault, note: Note, signedIn: boolean, onPick: (s: Sensitivity) => void, onClose: () => void
}) {
  useVaultVersion(vault)
  const [choice, setChoice] = useState<Sensitivity>(note.sensitivity)
  const [step, setStep] = useState<Step>("choose")
  const [code, setCode] = useState("")
  const finish = (s: Sensitivity) => { onPick(s); onClose() }

  const confirm = () => {
    if (choice === "locked" && !vault.hasPin) return setStep("pin")
    if (choice === "encrypted") {
      if (!vault.hasKeys) return setStep("setUp")
      if (!vault.encryptedOpen) return setStep("unlock")
    }
    finish(choice)
  }

  if (step === "pin") return <Modal onCancel={onClose}><NewPin onCancel={() => setStep("choose")} onSubmit={async (p) => { await vault.setPin(p); finish("locked") }} /></Modal>
  if (step === "setUp") {
    return (
      <Modal onCancel={onClose}>
        <NewPassphrase title="Set up encrypted notes" action="Set up"
          intro="Encrypted notes are locked with a passphrase that only you know. They're encrypted on your devices before they're saved or synced, so nobody else can read them, not even with access to the server."
          onCancel={() => setStep("choose")} onSubmit={async (p) => { setCode(await vault.setUp(p)); setStep("recovery") }} />
      </Modal>
    )
  }
  if (step === "recovery") return <Modal onCancel={() => {}}><RecoveryKey code={code} onDone={() => finish("encrypted")} /></Modal>
  if (step === "unlock") return <UnlockDialog vault={vault} need="encrypted" signedIn={signedIn} onDone={(ok) => { if (ok) finish("encrypted"); else setStep("choose") }} />

  const pictures = note.attachments.length > 0
  const shared = note.sharedWith.length > 0 || note.groupIds.length > 0
  const options: { id: Sensitivity, title: string, body: string, disabled?: string }[] = [
    { id: "none", title: "Normal", body: "Shown on cards and in search, and available to the API and to anyone it's shared with." },
    { id: "locked", title: "Locked", body: "Hidden on this device until you enter your PIN. Not encrypted: it still syncs and the API can read it." },
    {
      id: "encrypted", title: "Encrypted",
      body: "Encrypted with your passphrase before it leaves the editor. Can't be searched, read by the API or opened by people you share with.",
      disabled: !signedIn ? "Sign in to use encrypted notes" : pictures ? "Pictures can't be encrypted. Remove them first" : undefined
    }
  ]
  return (
    <Modal onCancel={onClose}>
      <h2 className="modal__title"><IconShield /> Lock or encrypt</h2>
      <div className="modal__body stack">
        <div className="choice-list" role="radiogroup">
          {options.map((o) => (
            <label key={o.id} className={`choice${choice === o.id ? " is-on" : ""}${o.disabled ? " is-disabled" : ""}`}>
              <input type="radio" name="sensitivity" checked={choice === o.id} disabled={!!o.disabled} onChange={() => setChoice(o.id)} />
              <span><strong>{o.title}</strong><span className="text-3">{o.disabled ?? o.body}</span></span>
            </label>
          ))}
        </div>
        {choice === "encrypted" && shared && <p className="text-3">People this note is shared with will only see that it's encrypted. They can't open it.</p>}
      </div>
      <div className="modal__actions">
        <button className="btn btn--secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn--primary" onClick={confirm} disabled={choice === note.sensitivity}>Apply</button>
      </div>
    </Modal>
  )
}
