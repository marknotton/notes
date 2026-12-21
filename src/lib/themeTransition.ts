import { flushSync } from "react-dom"

// ── Fading between looks ──────────────────────────────────────────────────────
// Where the browser has the View Transitions API, the whole page cross-fades from
// the old look to the new one: colours, text, gradients, pictures, even light to
// dark. It's drawn by the compositor, so it stays smooth on a phone. Elsewhere a
// short "theming" class on <html> eases colours and the backdrop fades instead.
// Nothing animates for people who've asked for reduced motion.

type Doc = Document & { startViewTransition?: (cb: () => void) => unknown }

export const prefersReducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

let timer: ReturnType<typeof setTimeout> | undefined

/** Runs a state change that alters the page's look, fading from the old look to the new */
export function themed(change: () => void, enabled = true) {
  if (!enabled || prefersReducedMotion()) { change(); return }
  const doc = document as Doc
  if (doc.startViewTransition) { doc.startViewTransition(() => flushSync(change)); return }
  const root = document.documentElement
  root.classList.add("theming")
  change()
  clearTimeout(timer)
  timer = setTimeout(() => root.classList.remove("theming"), 700)
}
