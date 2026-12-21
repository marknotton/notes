import React from "react"
import ReactDOM from "react-dom/client"
import App from "./App"
import { isAndroidApp, isDesktop, isMac, isTauri } from "./lib/platform"
import { installLogCapture } from "./lib/debug"
import { registerServiceWorker } from "./lib/pwa"
import "./styles.css"

installLogCapture()

const root = document.documentElement
root.classList.add(isTauri ? "is-app" : "is-web")
if (isDesktop) root.classList.add("is-desktop")
if (isAndroidApp) root.classList.add("is-android")
if (isMac) root.classList.add("is-mac")

registerServiceWorker()

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
