import { useSyncExternalStore } from "react"

// ── Toasts ────────────────────────────────────────────────────────────────────
// toast("Moved to bin", { action: { label: "Undo", run } }) from anywhere.

export interface Toast { id: number, text: string, kind?: "info" | "error", action?: { label: string, run: () => void } }

let toasts: Toast[] = []
let nextId = 1
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

export function toast(text: string, opts: { kind?: Toast["kind"], action?: Toast["action"], ms?: number } = {}) {
  const t: Toast = { id: nextId++, text, kind: opts.kind, action: opts.action }
  toasts = [...toasts.slice(-2), t]
  emit()
  setTimeout(() => dismiss(t.id), opts.ms ?? (opts.action ? 6000 : 3500))
  return t.id
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

export function Toasts() {
  const list = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => toasts)
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast${t.kind === "error" ? " toast--error" : ""}`} role={t.kind === "error" ? "alert" : "status"}>
          <span>{t.text}</span>
          {t.action && <button onClick={() => { t.action!.run(); dismiss(t.id) }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  )
}
