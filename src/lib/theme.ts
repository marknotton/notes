import { useEffect, useState } from "react"
import type { AppSettings } from "./settings"

// ── Applies appearance settings to <html> ─────────────────────────────────────
// Light/dark: "system" leaves data-theme off so the CSS media query decides.
// Preset, density and layout tokens are data attributes and CSS variables, so
// every rule in styles.css stays in plain CSS.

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
    if (s.theme === "system") delete root.dataset.theme
    else root.dataset.theme = s.theme
    root.dataset.preset = s.preset
    root.dataset.density = s.density
    root.dataset.picHeight = s.pictureHeight
    root.style.setProperty("--pic-fit", s.pictureFit)
    root.dataset.picFit = s.pictureFit
    root.style.setProperty("--pic-h", `${s.pictureMaxHeight}px`)
    root.style.setProperty("--card-w", `${s.cardWidth}px`)
    root.style.setProperty("--card-radius", `${s.radius}px`)
    root.style.setProperty("--font-scale", String(s.fontScale))
    if (s.accent) root.style.setProperty("--accent", s.accent)
    else root.style.removeProperty("--accent")
  }, [s])

  return s ? s.theme === "dark" || (s.theme === "system" && systemDark) : systemDark
}
