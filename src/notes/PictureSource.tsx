import { useEffect, useRef, useState } from "react"
import { Modal } from "../components/Dialogs"
import { toast } from "../components/Toasts"
import { IconImage } from "../icons"
import { useAuth } from "../lib/auth"
import { createSession, downloadPick, endSession, googlePhotosAvailable, photosToken, PhotosCancelled, waitForPick, type PickerSession } from "../lib/googlePhotos"
import { errorMessage } from "../lib/platform"

/**
 * Choosing one picture. Everyone gets the device's file picker; people signed in
 * with Google (on the web) are first asked whether they want a file or Google Photos.
 */
export function usePictureSource(onFile: (file: File) => void | Promise<void>) {
  const { user } = useAuth()
  const input = useRef<HTMLInputElement>(null)
  const [asking, setAsking] = useState(false)

  const pick = () => { if (googlePhotosAvailable(user)) setAsking(true); else input.current?.click() }

  const node = (
    <>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onFile(f) }} />
      {asking && googlePhotosAvailable(user) && (
        <SourceDialog user={user} onCancel={() => setAsking(false)}
          onDevice={() => { setAsking(false); input.current?.click() }}
          onFile={(f) => { setAsking(false); void onFile(f) }} />
      )}
    </>
  )
  return { pick, node }
}

type Phase = "choose" | "connecting" | "ready" | "waiting" | "saving"

function SourceDialog({ user, onCancel, onDevice, onFile }: { user: Parameters<typeof photosToken>[0], onCancel: () => void, onDevice: () => void, onFile: (f: File) => void }) {
  const [phase, setPhase] = useState<Phase>("choose")
  const session = useRef<{ token: string, s: PickerSession } | null>(null)
  const abort = useRef(new AbortController())
  useEffect(() => () => { abort.current.abort(); if (session.current) endSession(session.current.token, session.current.s) }, [])

  const fail = (e: unknown) => {
    if (!(e instanceof PhotosCancelled)) toast(`Couldn't use Google Photos. ${errorMessage(e)}`, { kind: "error", ms: 7000 })
    setPhase("choose")
  }

  const connect = async () => {
    setPhase("connecting")
    try {
      const token = await photosToken(user)
      session.current = { token, s: await createSession(token) }
      setPhase("ready")
    } catch (e) { fail(e) }
  }

  const open = async () => {
    const cur = session.current
    if (!cur) return
    window.open(cur.s.pickerUri, "_blank")
    setPhase("waiting")
    try {
      if (!(await waitForPick(cur.token, cur.s, abort.current.signal))) { toast("Google Photos timed out. Try again", { kind: "error" }); setPhase("choose"); return }
      setPhase("saving")
      onFile(await downloadPick(cur.token, cur.s))
    } catch (e) { fail(e) }
  }

  return (
    <Modal onCancel={onCancel}>
      <h2 className="modal__title"><IconImage /> Choose a picture</h2>
      {phase === "choose" && <>
        <p className="modal__body">Where is the picture?</p>
        <div className="modal__actions">
          <button className="btn btn--secondary" onClick={onCancel}>Cancel</button>
          <button className="btn btn--secondary" onClick={onDevice}>This device</button>
          <button className="btn btn--primary" onClick={() => void connect()}>Google Photos</button>
        </div>
      </>}
      {phase === "connecting" && <p className="modal__body">Checking with Google… If a window opened, follow it to let Notes pick one picture from Google Photos. Notes can only see the picture you choose.</p>}
      {phase === "ready" && <>
        <p className="modal__body">Ready. Google Photos opens in a new window, where you choose one picture.</p>
        <div className="modal__actions">
          <button className="btn btn--secondary" onClick={onCancel}>Cancel</button>
          <button className="btn btn--primary" onClick={() => void open()}>Open Google Photos</button>
        </div>
      </>}
      {(phase === "waiting" || phase === "saving") && <>
        <p className="modal__body" aria-live="polite">{phase === "waiting" ? "Waiting for you to choose a picture in Google Photos…" : "Getting your picture…"}</p>
        <div className="modal__actions"><button className="btn btn--secondary" onClick={onCancel}>Cancel</button></div>
      </>}
    </Modal>
  )
}
