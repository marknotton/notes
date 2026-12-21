import { useEffect, useState } from "react"
import type { AppSettings, ThemeMode } from "./settings"

// ── Applies appearance settings to <html> ─────────────────────────────────────
// Light/dark: "system" leaves data-theme off so the CSS media query decides.
// Preset, density and layout tokens are data attributes and CSS variables, so
// every rule in styles.css stays in plain CSS.

let base: ThemeMode = "system"
let override: ThemeMode | null = null
function applyTheme() {
  const root = document.documentElement
  const t = override ?? base
  if (t === "system") delete root.dataset.theme
  else root.dataset.theme = t
}
/** A label that's light or dark whatever the app is set to, while you're looking at it. null goes back to the app's setting */
export function setThemeOverride(mode: "light" | "dark" | null) { override = mode; applyTheme() }

const query = () => window.matchMedia("(prefers-color-scheme: dark)")

export function useAppearance(s: AppSettings | null) {
  const [systemDark, setSystemDark] = useState(() => query().matches)
  useEffect(() => {
    const mq = query()
    const on = () => setSystemDark(mq.matches)
    mq.addEventListener("change", on)
    return () => mq.removeEventListener("change", on)
  }, [])

  useEffect(() => {
    if (!s) return
    const root = document.documentElement
    base = s.theme
    applyTheme()
    root.dataset.preset = s.preset
    root.dataset.density = s.density
    root.style.setProperty("--card-w", `${s.cardWidth}px`)
    root.style.setProperty("--card-radius", `${s.radius}px`)
    root.style.setProperty("--font-scale", String(s.fontScale))
    if (s.accent) root.style.setProperty("--accent", s.accent)
    else root.style.removeProperty("--accent")
  }, [s])

  return s ? s.theme === "dark" || (s.theme === "system" && systemDark) : systemDark
}
