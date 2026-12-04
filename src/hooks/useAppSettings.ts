import { useCallback, useEffect, useRef, useState } from "react"
import { loadSettings, saveSettings } from "../lib/platform"
import { sanitiseSettings, type AppSettings } from "../lib/settings"

// ── Persistent device settings ────────────────────────────────────────────────
// settings.json in the app config folder (desktop/Android) or localStorage.
// Saves are debounced, with a flush when the window goes away.

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const latest = useRef<AppSettings | null>(null)

  useEffect(() => {
    loadSettings()
      .then((json) => setSettings(sanitiseSettings(json ? JSON.parse(json) : null)))
      .catch((e) => {
        console.error("Couldn't load settings", e)
        setSettings(sanitiseSettings(null))
      })
  }, [])

  useEffect(() => {
    if (!settings) return
    latest.current = settings
    const t = setTimeout(() => {
      saveSettings(JSON.stringify(settings, null, 2)).catch((e) => console.error("Couldn't save settings", e))
    }, 250)
    return () => clearTimeout(t)
  }, [settings])

  useEffect(() => {
    const flush = () => { if (latest.current) saveSettings(JSON.stringify(latest.current, null, 2)).catch(() => {}) }
    window.addEventListener("beforeunload", flush)
    return () => window.removeEventListener("beforeunload", flush)
  }, [])

  const update = useCallback((patch: Partial<AppSettings> | ((s: AppSettings) => AppSettings)) => {
    setSettings((s) => (s ? (typeof patch === "function" ? patch(s) : { ...s, ...patch }) : s))
  }, [])

  return { settings, update }
}
