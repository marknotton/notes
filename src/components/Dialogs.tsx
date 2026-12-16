import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"

// ── Promise-based dialogs ─────────────────────────────────────────────────────
// window.prompt/confirm don't work in Tauri's webview, so we roll our own.

interface PromptOpts { title: string, initial?: string, confirmLabel?: string, hint?: string }
interface ConfirmOpts {
  title: string, body?: ReactNode, confirmLabel?: string, danger?: boolean
  /** Shows a "Don't ask again" box; called with its value when the user confirms */
  onDontAsk?: (dontAsk: boolean) => void
}
interface UnsavedOpts { title: string, body?: ReactNode, saveLabel?: string, discardLabel?: string }
export type UnsavedChoice = "save" | "discard" | null

type State =
  | { kind: "prompt", opts: PromptOpts, resolve: (v: string | null) => void }
  | { kind: "confirm", opts: ConfirmOpts, resolve: (v: boolean) => void }
  | { kind: "unsaved", opts: UnsavedOpts, resolve: (v: UnsavedChoice) => void }
  | null

export function useDialogs() {
  const [state, setState] = useState<State>(null)

  const prompt = useCallback((opts: PromptOpts) =>
    new Promise<string | null>((resolve) => setState({ kind: "prompt", opts, resolve })), [])

  const confirm = useCallback((opts: ConfirmOpts) =>
    new Promise<boolean>((resolve) => setState({ kind: "confirm", opts, resolve })), [])

  /** Save, Don't save or Cancel (null) */
  const unsaved = useCallback((opts: UnsavedOpts) =>
    new Promise<UnsavedChoice>((resolve) => setState({ kind: "unsaved", opts, resolve })), [])

  const close = () => setState(null)

  const node = state && (
    state.kind === "prompt"
      ? <PromptDialog opts={state.opts} onDone={(v) => { state.resolve(v); close() }} />
      : state.kind === "confirm"
        ? <ConfirmDialog opts={state.opts} onDone={(v) => { state.resolve(v); close() }} />
        : <UnsavedDialog opts={state.opts} onDone={(v) => { state.resolve(v); close() }} />
  )

  return { node, prompt, confirm, unsaved }
}

export function Modal({ children, onCancel, wide, className = "" }: { children: ReactNode, onCancel: () => void, wide?: boolean, className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onCancel])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel() }}>
      <div className={`modal${wide ? " modal--wide" : ""}${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true">{children}</div>
    </div>
  )
}

function PromptDialog({ opts, onDone }: { opts: PromptOpts, onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(opts.initial ?? "")
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.select() }, [])
  const trimmed = value.trim()

  return (
    <Modal onCancel={() => onDone(null)}>
      <form onSubmit={(e) => { e.preventDefault(); if (trimmed) onDone(trimmed) }}>
        <h2 className="modal__title">{opts.title}</h2>
        {opts.hint && <p className="modal__body">{opts.hint}</p>}
        <input ref={input} className="input" value={value} maxLength={120} autoFocus
          onChange={(e) => setValue(e.target.value)} />
        <div className="modal__actions">
          <button type="button" className="btn btn--secondary" onClick={() => onDone(null)}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={!trimmed}>{opts.confirmLabel ?? "Save"}</button>
        </div>
      </form>
    </Modal>
  )
}

function ConfirmDialog({ opts, onDone }: { opts: ConfirmOpts, onDone: (v: boolean) => void }) {
  const [dontAsk, setDontAsk] = useState(false)
  return (
    <Modal onCancel={() => onDone(false)}>
      <h2 className="modal__title">{opts.title}</h2>
      {opts.body && <div className="modal__body">{opts.body}</div>}
      <div className="modal__actions">
        {opts.onDontAsk && (
          <label className="modal__aside modal__dont-ask">
            <input type="checkbox" className="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />
            <span>Don't ask again</span>
          </label>
        )}
        <button type="button" className="btn btn--secondary" onClick={() => onDone(false)}>Cancel</button>
        <button type="button" autoFocus className={`btn ${opts.danger ? "btn--danger" : "btn--primary"}`} onClick={() => { if (dontAsk) opts.onDontAsk?.(true); onDone(true) }}>
          {opts.confirmLabel ?? "OK"}
        </button>
      </div>
    </Modal>
  )
}

function UnsavedDialog({ opts, onDone }: { opts: UnsavedOpts, onDone: (v: UnsavedChoice) => void }) {
  return (
    <Modal onCancel={() => onDone(null)}>
      <h2 className="modal__title">{opts.title}</h2>
      {opts.body && <div className="modal__body">{opts.body}</div>}
      <div className="modal__actions">
        <button type="button" className="btn btn--secondary modal__aside" onClick={() => onDone("discard")}>{opts.discardLabel ?? "Don't save"}</button>
        <button type="button" className="btn btn--secondary" onClick={() => onDone(null)}>Cancel</button>
        <button type="button" autoFocus className="btn btn--primary" onClick={() => onDone("save")}>{opts.saveLabel ?? "Save"}</button>
      </div>
    </Modal>
  )
}
