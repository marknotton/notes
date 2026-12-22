import { useCallback, useEffect, useRef, useState } from "react"
import { getBlob, ref } from "firebase/storage"
import type { ImportMode } from "../../shared/backup"
import { BackupFormatError } from "../../shared/backup"
import type { useDialogs } from "../components/Dialogs"
import { Row, Toggle } from "../components/SettingsDialog"
import { toast } from "../components/Toasts"
import { IconDownload, IconUpload } from "../icons"
import { NeedsPassword, applyImport, openBackup, previewImport, type ImportResult, type OpenedBackup, type Preview } from "../lib/backup/import"
import { createBackup, type ExportResult } from "../lib/backup/export"
import { WrongPassword } from "../lib/backup/container"
import "../lib/backup/labelStyles"
import "../lib/backup/footer"
import "../lib/backup/globalVariables"
import type { Vault } from "../lib/crypto/vault"
import { firebase } from "../lib/firebase"
import { errorMessage, saveFile } from "../lib/platform"
import type { AppSettings } from "../lib/settings"
import type { NoteStore } from "../lib/store/noteStore"
import { UnlockDialog } from "../security/SecurityDialogs"
import { useVaultVersion } from "../security/useVault"

// ── Settings → Backup and restore ─────────────────────────────────────────────
// One file with everything: notes (bin and archive too), pictures, labels and
// settings. Import checks the file first and shows what it would do before
// anything changes. See docs/BACKUP.md.

const MIN_PASSWORD = 8
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`
const mb = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`)
const when = (t: number) => new Date(t).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })

interface Props {
  store: NoteStore
  vault: Vault | null
  signedIn: boolean
  groups: { id: string, name: string }[]
  settings: AppSettings
  update: (p: Partial<AppSettings>) => void
  dialogs: ReturnType<typeof useDialogs>
}

interface Last { at: number, notes: number, pictures: number, problems: number }

const MODES: { id: ImportMode, label: string, hint: string }[] = [
  { id: "merge", label: "Merge", hint: "Adds what's missing and takes the backup's version of notes it has newer. Anything newer on this device stays. Safe to do twice" },
  { id: "copies", label: "Restore as copies", hint: "Adds every note as a new note and leaves what's here alone. Safe to do twice" },
  { id: "replace", label: "Replace all", hint: "Makes this device match the backup. Notes that aren't in it are deleted" }
]

export function BackupPanel({ store, vault, signedIn, groups, settings, update, dialogs }: Props) {
  useVaultVersion(vault)
  const [unlocking, setUnlocking] = useState(false)
  const [last, setLast] = useState<Last | null>(null)
  const [counts, setCounts] = useState<{ notes: number, encrypted: number }>({ notes: 0, encrypted: 0 })
  const refresh = useCallback(async () => {
    setLast((await store.getMeta<Last>("lastBackup")) ?? null)
    const live = store.getSnapshot()
    setCounts({ notes: live.length, encrypted: live.filter((n) => n.sensitivity === "encrypted").length })
  }, [store])
  useEffect(() => { void refresh() }, [refresh])

  // ── Export ──
  const [readable, setReadable] = useState(false)
  const [protectIt, setProtectIt] = useState(false)
  const [format, setFormat] = useState<"json" | "zip">("json")
  const [password, setPassword] = useState("")
  const [again, setAgain] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [pct, setPct] = useState<number | null>(null)
  const [exported, setExported] = useState<ExportResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const progress = (phase: string, done: number, total: number) => { setBusy(phase); setPct(total ? Math.round((done / total) * 100) : null) }
  const fetchRemote = store.syncs ? (path: string) => getBlob(ref(firebase().storage, path)) : undefined

  // About how big the file will be: base64 makes pictures a third bigger inside one JSON file
  const pictureBytes = store.getSnapshot().reduce((n, x) => n + x.attachments.reduce((m, a) => m + (a.size || 0), 0), 0)
  const estimate = format === "json" ? Math.round(pictureBytes * 4 / 3) + counts.notes * 3000 : pictureBytes + counts.notes * 3000
  const passwordOk = !protectIt || (password.length >= MIN_PASSWORD && password === again)

  const runExport = async (opts: { readable: boolean, password?: string }): Promise<ExportResult | null> => {
    const r = await createBackup({ store, vault, groups, settings, format, readable: opts.readable, password: opts.password, fetchRemote, onProgress: progress })
    const how = await saveFile(r.blob, r.filename, r.mime)
    if (how === "cancelled") return null
    await refresh()
    return r
  }

  const doExport = async () => {
    setError(null); setExported(null)
    if (readable) {
      const ok = await dialogs.confirm({
        title: "Write encrypted notes as readable text?",
        danger: true,
        confirmLabel: protectIt ? "Export readable, with a password" : "Export as readable text",
        body: (
          <div className="stack">
            <p><strong>This is unsafe.</strong> Your encrypted notes and bank card details will be written into the backup as plain, readable text. Anyone who gets the file can read them, with no passphrase.</p>
            {protectIt
              ? <p>The file will be locked with your backup password, which keeps them as safe as that password is. Don't lose the password: it can't be recovered.</p>
              : <p><strong>You haven't chosen a password for the file.</strong> Cancel and turn on "Protect the file with a password" unless you really need it unprotected.</p>}
            <p className="text-3">They're marked in the file, and when you import it they're encrypted again with your current key.</p>
          </div>
        )
      })
      if (!ok) return
    }
    setBusy("Starting"); setPct(0)
    try {
      const r = await runExport({ readable, password: protectIt ? password : undefined })
      if (r) {
        setExported(r)
        toast(r.file.problems.length ? "Backup saved, but some things couldn't be included" : "Backup saved", { kind: r.file.problems.length ? "error" : undefined })
        setPassword(""); setAgain("")
      }
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(null); setPct(null) }
  }

  // ── Import ──
  const picker = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<File | null>(null)
  const [filePassword, setFilePassword] = useState("")
  const [needsPassword, setNeedsPassword] = useState(false)
  const [opened, setOpened] = useState<OpenedBackup | null>(null)
  const [mode, setMode] = useState<ImportMode>("merge")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [withSettings, setWithSettings] = useState(true)
  const [safety, setSafety] = useState(true)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [importError, setImportError] = useState<string | null>(null)

  const reset = () => { setPicked(null); setOpened(null); setPreview(null); setResult(null); setNeedsPassword(false); setFilePassword(""); setImportError(null) }

  const open = async (file: File, pw?: string) => {
    setImportError(null); setResult(null); setBusy("Reading the backup"); setPct(null)
    try {
      const o = await openBackup(file, pw, (d, t) => progress("Unlocking the file", d, t))
      setNeedsPassword(false); setOpened(o)
    } catch (e) {
      setOpened(null); setPreview(null)
      if (e instanceof NeedsPassword) setNeedsPassword(true)
      else if (e instanceof WrongPassword) { setNeedsPassword(true); setImportError(e.message) }
      else setImportError(e instanceof BackupFormatError ? e.message : errorMessage(e))
    } finally { setBusy(null); setPct(null) }
  }

  const choose = (file: File | undefined) => {
    if (!file) return
    reset(); setPicked(file); void open(file)
  }

  const vaultVersionKey = vault?.encryptedOpen
  useEffect(() => {
    if (!opened) return
    let live = true
    void previewImport(opened, mode, { store, vault }).then((p) => { if (live) setPreview(p) }).catch((e) => setImportError(errorMessage(e)))
    return () => { live = false }
  }, [opened, mode, store, vault, vaultVersionKey])

  const locked = !!preview && preview.summary.needsUnlock > 0 && !vault?.encryptedOpen
  const changes = preview ? preview.summary.add + preview.summary.update + preview.summary.copy : 0

  const doImport = async () => {
    if (!opened || !preview) return
    setImportError(null)
    if (mode === "replace") {
      const ok = await dialogs.confirm({
        title: "Replace everything on this device?",
        danger: true, confirmLabel: "Continue",
        body: <p>Every note here that isn't in this backup will be <strong>deleted for good</strong>, and notes that are in it go back to how they were. {signedIn ? "Your other devices will follow." : ""} {safety ? "A backup of what's here now is saved first." : "No backup of what's here now will be made."}</p>
      })
      if (!ok) return
      const typed = await dialogs.prompt({ title: "Type REPLACE to confirm", hint: "This can't be undone.", confirmLabel: "Replace everything" })
      if (typed === null || typed.trim().toUpperCase() !== "REPLACE") { if (typed !== null) toast("That wasn't REPLACE, so nothing was changed"); return }
    }
    setBusy("Importing"); setPct(0)
    try {
      if (mode === "replace" && safety) {
        setBusy("Saving a backup of this device first")
        const sealed = await runExport({ readable: false })
        if (!sealed) { toast("Nothing was changed"); return }
        setBusy("Importing")
      }
      const r = await applyImport({
        store, vault, opened, mode, includeSettings: withSettings && preview.hasSettings,
        applySettings: (s) => update(s), onProgress: (d, t) => progress("Importing", d, t)
      })
      setResult(r); setOpened(null); setPreview(null); setPicked(null)
      await refresh()
      toast(r.problems.length ? "Imported, but some things didn't come back" : "Backup imported", { kind: r.problems.length ? "error" : undefined })
    } catch (e) { setImportError(errorMessage(e)) } finally { setBusy(null); setPct(null) }
  }

  const sum = preview?.summary
  return (
    <>
      <section className="settings__section">
        <span className="panel__label">Back up</span>
        <p className="text-3">One file with all your notes (including the bin and archive), pictures, labels and settings. Keep it somewhere safe. It works without internet and without an account.</p>
        <Row label="Last backed up" hint={last ? `${plural(last.notes, "note")} and ${plural(last.pictures, "picture")}${last.problems ? `, ${plural(last.problems, "problem")}` : ""}` : `You have ${plural(counts.notes, "note")} that aren't in a backup yet`}>
          <span className={last ? "text-3" : "backup__warn"}>{last ? when(last.at) : "Never"}</span>
        </Row>
        <Row label="Pictures" hint="Your notes' text and settings are saved in the file. The picture files are kept separately from the text on this device, so they have to go in the backup too, or the pictures would be missing after a restore">
          <div className="segmented">
            <button aria-pressed={format === "json"} onClick={() => setFormat("json")}>One JSON file</button>
            <button aria-pressed={format === "zip"} onClick={() => setFormat("zip")}>Pictures as separate files</button>
          </div>
        </Row>
        <p className="text-3">{format === "json"
          ? "One .json file with everything, pictures included as text. Simple to keep and to read, but pictures make it about a third bigger."
          : "A .zip with your notes as JSON and each picture as its own file. Smaller and faster for big libraries."}
          {" "}Estimated size: about {mb(estimate)}.</p>
        {format === "json" && estimate > 50 * 1048576 && <p className="backup__warn">That's a big JSON file and can be slow to make and open. "Pictures as separate files" is smaller and faster.</p>}
        <Row label="Protect the file with a password" hint="Locks the whole file. You'll need the password to restore it, and it can't be recovered">
          <Toggle label="Protect the file with a password" checked={protectIt} onChange={setProtectIt} />
        </Row>
        {protectIt && (
          <div className="backup__box stack">
            <label className="field"><span className="field__label">Password</span>
              <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <label className="field"><span className="field__label">Password again</span>
              <input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
              <span className="field__hint">{password && password.length < MIN_PASSWORD ? `At least ${MIN_PASSWORD} characters` : again && password !== again ? "The two don't match" : "Use something you can remember. It isn't your account password"}</span></label>
          </div>
        )}
        {counts.encrypted > 0 && (
          <Row label="Write encrypted notes as readable text" hint={`${plural(counts.encrypted, "encrypted note")}. Off: they stay encrypted in the file, and you need your passphrase to read them after restoring. Turning this on is unsafe${vault?.encryptedOpen ? "" : ", and needs encrypted notes unlocked"}`}>
            <div className="row">
              {!vault?.encryptedOpen && <button className="btn btn--secondary btn--sm" onClick={() => setUnlocking(true)}>Unlock</button>}
              <Toggle label="Write encrypted notes as readable text" checked={readable} disabled={!vault?.encryptedOpen} onChange={(v) => { setReadable(v); if (v && !protectIt) setProtectIt(true) }} />
            </div>
          </Row>
        )}
        {readable && <p className="backup__alert">Readable export puts card numbers and encrypted text in the file as plain text. A password is the safer way to do it.</p>}
        <div className="row">
          <button className="btn btn--primary" disabled={!!busy || !passwordOk} onClick={() => void doExport()}><IconDownload /> Back up everything</button>
          {busy && <ProgressBar label={busy} pct={pct} />}
        </div>
        {error && <p className="backup__alert" role="alert">{error}</p>}
        {exported && <ExportSummary r={exported} />}
      </section>

      <section className="settings__section">
        <span className="panel__label">Restore</span>
        <p className="text-3">Choose a backup file made by Notes. You'll see what it would do before anything changes.</p>
        <div className="row">
          <input ref={picker} type="file" hidden accept=".json,.zip,.notesbackup,application/json,application/zip,application/octet-stream" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = "" }} />
          <button className="btn btn--secondary" disabled={!!busy} onClick={() => picker.current?.click()}><IconUpload /> Choose a backup file…</button>
          {picked && !busy && <span className="text-3">{picked.name}</span>}
          {busy && !exported && <ProgressBar label={busy} pct={pct} />}
        </div>

        {needsPassword && picked && (
          <form className="backup__box stack" onSubmit={(e) => { e.preventDefault(); void open(picked, filePassword) }}>
            <label className="field"><span className="field__label">This backup is protected. Enter its password</span>
              <input className="input" type="password" autoFocus autoComplete="off" value={filePassword} onChange={(e) => setFilePassword(e.target.value)} /></label>
            <div><button className="btn btn--primary btn--sm" type="submit" disabled={!filePassword || !!busy}>Open backup</button></div>
          </form>
        )}
        {importError && <p className="backup__alert" role="alert">{importError}</p>}

        {opened && preview && sum && (
          <div className="backup__box stack">
            <div>
              <strong>Backup from {when(opened.file.exportedAt)}</strong>
              <div className="text-3">{plural(opened.file.notes.length, "note")}, {plural(preview.pictures, "picture")}, {plural(opened.file.labels.length, "label")} · made by Notes {opened.file.appVersion} · {mb(opened.size)}</div>
            </div>
            <div className="stack" role="radiogroup" aria-label="How to restore">
              {MODES.map((m) => (
                <label key={m.id} className="backup__mode">
                  <input type="radio" name="mode" className="checkbox" checked={mode === m.id} onChange={() => setMode(m.id)} />
                  <span><strong>{m.label}</strong><span className="text-3">{m.hint}</span></span>
                </label>
              ))}
            </div>
            <ul className="backup__list">
              {sum.add > 0 && <li>{plural(sum.add, "note")} will be added</li>}
              {sum.update > 0 && <li>{plural(sum.update, "note")} will {mode === "replace" ? "go back to the backup's version" : "take the backup's newer version"}</li>}
              {sum.copy > 0 && <li>{plural(sum.copy, "note")} will be added as {sum.copy === 1 ? "a new copy" : "new copies"}</li>}
              {sum.same > 0 && <li>{plural(sum.same, "note")} {sum.same === 1 ? "is" : "are"} already here and the same</li>}
              {sum.keep > 0 && <li>{plural(sum.keep, "note")} {sum.keep === 1 ? "is" : "are"} newer on this device and will be kept as {sum.keep === 1 ? "it is" : "they are"}</li>}
              {mode === "replace" && <li className="backup__warn">Notes here that aren't in the backup will be deleted</li>}
              {sum.damaged > 0 && <li className="backup__warn">{plural(sum.damaged, "note")} failed {sum.damaged === 1 ? "its" : "their"} checksum and won't be imported</li>}
              {sum.skip > 0 && <li className="backup__warn">{plural(sum.skip, "note")} can't be imported right now</li>}
              {preview.picturesMissing > 0 && <li className="backup__warn">{plural(preview.picturesMissing, "picture")} {preview.picturesMissing === 1 ? "isn't" : "aren't"} in this file</li>}
              {opened.file.problems.length > 0 && <li className="backup__warn">When this backup was made, {plural(opened.file.problems.length, "thing")} couldn't be included</li>}
              {preview.sealed > 0 && <li>{plural(preview.sealed, "encrypted note")} {preview.sealed === 1 ? "stays" : "stay"} encrypted</li>}
              {preview.otherKey > 0 && <li className="backup__warn">{plural(preview.otherKey, "encrypted note")} {preview.otherKey === 1 ? "was" : "were"} locked with a different key from this account's. {preview.otherKey === 1 ? "It" : "They"}'ll import but can only be read with the passphrase from when the backup was made</li>}
              {preview.readable > 0 && <li>{plural(preview.readable, "encrypted note")} {preview.readable === 1 ? "was" : "were"} saved as readable text and will be encrypted again with your key</li>}
              {preview.labelLooks > 0 && <li>The look of {plural(preview.labelLooks, "label")} (colour, icon, background) will be merged in</li>}
              {preview.footerLayout && <li>Your note footer arrangement will be kept if it's newer than this device's</li>}
              {sum.add + sum.update + sum.copy > 0 && opened.file.counts.shared > 0 && <li className="text-3">{plural(opened.file.counts.shared, "note")} {opened.file.counts.shared === 1 ? "was" : "were"} shared. Sharing isn't restored, so {opened.file.counts.shared === 1 ? "it comes" : "they come"} back as your own</li>}
            </ul>
            {(sum.update + sum.keep + sum.copy + sum.skip + sum.damaged > 0) && (
              <details className="backup__details">
                <summary>See the notes that aren't a plain add</summary>
                <ul className="backup__list">
                  {preview.plan.filter((p) => p.verdict !== "add" && p.verdict !== "same").slice(0, 200).map((p) => (
                    <li key={p.id}><strong>{p.title || "Encrypted note"}</strong> <span className="text-3">{VERDICT[p.verdict]}{p.why ? `. ${p.why}` : ""}</span></li>
                  ))}
                </ul>
              </details>
            )}
            {preview.hasSettings && (
              <Row label="Restore settings too" hint="Appearance and behaviour on this device">
                <Toggle label="Restore settings too" checked={withSettings} onChange={setWithSettings} />
              </Row>
            )}
            {mode === "replace" && (
              <Row label="Save a backup of this device first" hint="Downloads a file with what's here now, so Replace can be undone">
                <Toggle label="Save a backup of this device first" checked={safety} onChange={setSafety} />
              </Row>
            )}
            {locked && (
              <div className="row">
                <span className="backup__warn">{plural(sum.needsUnlock, "note")} need your encryption key.</span>
                {vault?.hasKeys
                  ? <button className="btn btn--secondary btn--sm" onClick={() => setUnlocking(true)}>Unlock encrypted notes</button>
                  : <span className="text-3">{signedIn ? "Set up encrypted notes in Security first." : "Sign in and set up encrypted notes first."}</span>}
              </div>
            )}
            <div className="row">
              <button className={`btn ${mode === "replace" ? "btn--danger" : "btn--primary"}`} disabled={!!busy || locked || (changes === 0 && mode !== "replace")} onClick={() => void doImport()}>
                {mode === "replace" ? "Replace everything…" : mode === "copies" ? "Add as copies" : "Import"}
              </button>
              <button className="btn btn--ghost" disabled={!!busy} onClick={reset}>Cancel</button>
              {changes === 0 && mode !== "replace" && <span className="text-3">There's nothing to import</span>}
            </div>
          </div>
        )}

        {result && <ImportSummary r={result} />}
      </section>

      {unlocking && vault && <UnlockDialog vault={vault} need="encrypted" signedIn={signedIn} onDone={() => setUnlocking(false)} />}
    </>
  )
}

const VERDICT = { add: "Added", update: "Updated", same: "Same", keep: "Kept as it is", copy: "Added as a copy", damaged: "Not imported", skip: "Not imported" } as const

function ProgressBar({ label, pct }: { label: string, pct: number | null }) {
  return (
    <span className="backup__progress" role="status">
      <progress max={100} value={pct ?? undefined} aria-label={label} />
      <span className="text-3">{label}{pct !== null ? ` ${pct}%` : "…"}</span>
    </span>
  )
}

function ExportSummary({ r }: { r: ExportResult }) {
  const c = r.file.counts
  return (
    <div className="backup__box stack" role="status">
      <strong>Saved {r.filename}</strong>
      <div className="text-3">{plural(c.notes, "note")} ({c.trashed} in the bin, {c.archived} archived), {plural(c.pictures, "picture")} ({mb(c.picturesBytes)}), {plural(c.labels, "label")}, settings.
        {c.encrypted > 0 && (r.file.encryptedNotes === "readable" ? ` ${plural(c.encrypted, "encrypted note")} written as readable text.` : r.file.encryptedNotes === "mixed" ? " Some encrypted notes are readable, some sealed." : ` ${plural(c.encrypted, "encrypted note")} kept encrypted.`)}
        {r.protectedWithPassword ? " The file is protected by your password." : ""}</div>
      {r.file.problems.length === 0
        ? <span className="text-3">Everything was included.</span>
        : <div><span className="backup__warn">{plural(r.file.problems.length, "thing")} couldn't be included:</span>
            <ul className="backup__list">{r.file.problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul></div>}
      <span className="text-3">Not in the file: pictures that couldn't be found, sharing (only recorded), API tokens, PINs, passphrases and recovery keys.</span>
    </div>
  )
}

function ImportSummary({ r }: { r: ImportResult }) {
  const parts = [r.added && `${plural(r.added, "note")} added`, r.updated && `${plural(r.updated, "note")} updated`, r.copies && `${plural(r.copies, "copy", "copies")} added`, r.removed && `${plural(r.removed, "note")} deleted`,
    r.unchanged && `${r.unchanged} already the same`, r.kept && `${r.kept} kept as they were`, r.picturesRestored && `${plural(r.picturesRestored, "picture")} restored`, r.settingsRestored && "settings restored"].filter(Boolean)
  return (
    <div className="backup__box stack" role="status">
      <strong>{r.problems.length ? "Imported, with problems" : "Imported"}</strong>
      <div className="text-3">{parts.join(" · ") || "Nothing needed changing"}</div>
      {r.problems.length > 0 && (
        <div><span className="backup__warn">{plural(r.problems.length, "thing")} didn't come back:</span>
          <ul className="backup__list">{r.problems.map((p, i) => <li key={i}><strong>{p.title || "Note"}</strong> <span className="text-3">{p.message}</span></li>)}</ul></div>
      )}
    </div>
  )
}
