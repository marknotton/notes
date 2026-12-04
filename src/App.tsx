import { useCallback, useEffect, useState } from "react"
import { AppBar } from "./components/AppBar"
import { AboutDialog } from "./components/AboutDialog"
import { useDialogs } from "./components/Dialogs"
import { SettingsDialog } from "./components/SettingsDialog"
import { Toasts } from "./components/Toasts"
import { UpdateNotice } from "./components/Updates"
import { useAppSettings } from "./hooks/useAppSettings"
import { IconGear, Logo } from "./icons"
import { listenForCommands, useCommands } from "./lib/commands"
import { listenFor, listenForQuit, quitApp, setUnsavedGuard } from "./lib/platform"
import { useAppearance } from "./lib/theme"
import { setUpdateGuard } from "./lib/updates"
import { backgroundCss } from "./lib/backgrounds"

export default function App() {
  const { settings, update } = useAppSettings()
  useAppearance(settings)
  const dialogs = useDialogs()
  const [showSettings, setShowSettings] = useState(false)
  const [showAbout, setShowAbout] = useState(false)
  const [dirty] = useState(false)

  useEffect(() => listenForCommands(), [])
  useEffect(() => listenFor("menu:settings", () => setShowSettings(true)), [])
  useEffect(() => listenFor("menu:about", () => setShowAbout(true)), [])
  useEffect(() => listenFor("menu:updates", () => setShowAbout(true)), [])

  // Closing or quitting with unsaved edits asks first
  useEffect(() => setUnsavedGuard(dirty), [dirty])
  const settle = useCallback(async (action: string) => {
    if (!dirty) return true
    const choice = await dialogs.unsaved({ title: "Save your changes?", body: `You have unsaved edits. Save them before you ${action}?` })
    return choice !== null
  }, [dirty, dialogs])
  useEffect(() => listenForQuit(() => { void settle("quit").then((ok) => { if (ok) void quitApp() }) }), [settle])
  useEffect(() => setUpdateGuard(() => settle("update Notes")), [settle])

  useCommands((cmd) => {
    if (cmd === "settings") { setShowSettings(true); return true }
    return false
  })

  if (!settings) return null
  const wallpaper = backgroundCss(settings.wallpaper)

  return (
    <div className="app" style={wallpaper.backgroundImage ? { backgroundImage: wallpaper.backgroundImage, backgroundSize: wallpaper.backgroundSize } : undefined}>
      <AppBar />
      <header className="topbar">
        <button className="brand" onClick={() => setShowAbout(true)} title="About Notes"><Logo size={26} /> <span className="brand__label">Notes</span></button>
        <div className="spacer" />
        <div className="topbar__actions">
          <button className="btn btn--icon" aria-label="Settings" title="Settings" onClick={() => setShowSettings(true)}><IconGear /></button>
        </div>
      </header>
      <div className="app__body">
        <main className="app__main" />
      </div>

      {showSettings && <SettingsDialog settings={settings} update={update} onClose={() => setShowSettings(false)} />}
      {showAbout && <AboutDialog onClose={() => setShowAbout(false)} />}
      {dialogs.node}
      <UpdateNotice />
      <Toasts />
    </div>
  )
}
