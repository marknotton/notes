import { useEffect, useState } from "react"
import { Modal, type useDialogs } from "../components/Dialogs"
import { Row, Toggle } from "../components/SettingsDialog"
import { toast } from "../components/Toasts"
import { IconLock, IconShield } from "../icons"
import { deviceLabel, deviceUnlockAvailable } from "../lib/crypto/device"
import type { Vault } from "../lib/crypto/vault"
import { errorMessage, isAndroidApp } from "../lib/platform"
import type { AppSettings } from "../lib/settings"
import { NewPassphrase, NewPin, RecoveryKey, UnlockDialog } from "./SecurityDialogs"
import { useVaultVersion } from "./useVault"

type Sheet = null | "pin" | "setUp" | "change" | "unlock" | { recovery: string }

export function SecurityPanel({ vault, signedIn, settings: s, update, dialogs }: {
  vault: Vault, signedIn: boolean, settings: AppSettings, update: (p: Partial<AppSettings>) => void, dialogs: ReturnType<typeof useDialogs>
}) {
  useVaultVersion(vault)
  const [sheet, setSheet] = useState<Sheet>(null)
  const [deviceOk, setDeviceOk] = useState(false)
  useEffect(() => { void deviceUnlockAvailable().then(setDeviceOk) }, [])
  const anyOpen = vault.encryptedOpen || vault.lockedNotesOpen
  const close = () => setSheet(null)

  const newRecovery = async () => {
    if (!await dialogs.confirm({ title: "Make a new recovery key?", body: "Your old recovery key will stop working.", confirmLabel: "Make new key" })) return
    try { setSheet({ recovery: await vault.newRecoveryKey() }) } catch (e) { toast(errorMessage(e), { kind: "error" }) }
  }
  const toggleDevice = async (on: boolean) => {
    try {
      if (!on) { await vault.disableDevice(); return }
      const r = await vault.enableDevice(deviceLabel())
      toast(r.encrypted ? "This device can now unlock locked and encrypted notes" : vault.encryptedOpen
        ? "This device can unlock locked notes. It doesn't support fingerprint unlock for encrypted notes"
        : "This device can unlock locked notes. Unlock encrypted notes first, then turn this on again, to use it for those too", { ms: 7000 })
    } catch (e) { toast(errorMessage(e), { kind: "error" }) }
  }

  return (
    <section className="settings__section">
      <Row label="Lock now" hint={anyOpen ? "Hide locked notes and forget the encryption key" : "Nothing is unlocked"}>
        <button className="btn btn--secondary btn--sm" disabled={!anyOpen} onClick={() => void vault.lock()}><IconLock /> Lock</button>
      </Row>
      <Row label="Lock automatically after" hint="Minutes without activity. Also locks when the app has been in the background for 30 seconds">
        <select className="select" style={{ width: 120 }} value={s.autoLockMinutes} onChange={(e) => update({ autoLockMinutes: Number(e.target.value) })}>
          {[1, 2, 5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
        </select>
      </Row>

      <h3 className="settings__heading"><IconLock /> Locked notes</h3>
      <p className="text-3">Hidden on this device until you enter a PIN. They aren't encrypted, so they still sync and the API can read them.</p>
      <Row label="PIN" hint={vault.hasPin ? "Set on this device" : "Not set"}>
        <div className="row">
          <button className="btn btn--secondary btn--sm" onClick={() => setSheet("pin")}>{vault.hasPin ? "Change" : "Set PIN"}</button>
          {vault.hasPin && vault.lockedNotesOpen && <button className="btn btn--ghost btn--sm" onClick={() => void vault.removePin()}>Remove</button>}
        </div>
      </Row>

      <h3 className="settings__heading"><IconShield /> Encrypted notes</h3>
      <p className="text-3">Encrypted on your devices with your passphrase before they're saved or synced. Nobody else can read them, including anyone with access to the server. They can't be searched, read by the API, or opened by people you share with.</p>
      {!signedIn ? <p className="text-3">Sign in to use encrypted notes.</p> : !vault.hasKeys ? (
        <Row label="Set up encryption" hint="Choose a passphrase. You'll get a recovery key to keep safe">
          <button className="btn btn--primary btn--sm" onClick={() => setSheet("setUp")}>Set up</button>
        </Row>
      ) : (
        <>
          <Row label="Status" hint={vault.encryptedOpen ? "Unlocked on this device" : "Locked"}>
            {!vault.encryptedOpen && <button className="btn btn--secondary btn--sm" onClick={() => setSheet("unlock")}>Unlock</button>}
          </Row>
          <Row label="Passphrase" hint={vault.encryptedOpen ? "Changing it doesn't re-encrypt your notes, so it's quick" : "Unlock to change it"}>
            <button className="btn btn--secondary btn--sm" disabled={!vault.encryptedOpen} onClick={() => setSheet("change")}>Change</button>
          </Row>
          <Row label="Recovery key" hint={vault.encryptedOpen ? "Lost it? Make a new one" : "Unlock to make a new one"}>
            <button className="btn btn--secondary btn--sm" disabled={!vault.encryptedOpen} onClick={() => void newRecovery()}>New key</button>
          </Row>
        </>
      )}

      {deviceOk && (
        <>
          <h3 className="settings__heading">Unlock with this device</h3>
          <Row label="Use Touch ID, Windows Hello or fingerprint" hint={isAndroidApp ? "Opens locked and encrypted notes. The key stays in this phone's secure hardware" : "Encrypted notes too, where the browser supports it. Only on this device"}>
            <Toggle label="Unlock with fingerprint or face" checked={!!vault.deviceFile} onChange={(v) => void toggleDevice(v)} />
          </Row>
        </>
      )}

      {sheet === "pin" && <Modal onCancel={close}><NewPin onCancel={close} onSubmit={async (p) => { await vault.setPin(p); close(); toast("PIN set") }} /></Modal>}
      {sheet === "setUp" && (
        <Modal onCancel={close}>
          <NewPassphrase title="Set up encrypted notes" action="Set up" intro="Choose a passphrase only you know. If you forget it, your recovery key is the only other way in."
            onCancel={close} onSubmit={async (p) => setSheet({ recovery: await vault.setUp(p) })} />
        </Modal>
      )}
      {sheet === "change" && (
        <Modal onCancel={close}>
          <NewPassphrase title="Change passphrase" action="Change" intro="Your other devices will use the new passphrase next time they unlock."
            onCancel={close} onSubmit={async (p) => { await vault.changePassphrase(p); close(); toast("Passphrase changed") }} />
        </Modal>
      )}
      {sheet === "unlock" && <UnlockDialog vault={vault} need="encrypted" signedIn={signedIn} onDone={close} />}
      {sheet && typeof sheet === "object" && <Modal onCancel={() => {}}><RecoveryKey code={sheet.recovery} onDone={close} /></Modal>}
    </section>
  )
}
