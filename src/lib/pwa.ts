import { isTauri } from "./platform"

/** The browser version installs as an app and keeps working offline */
export function registerServiceWorker() {
  if (isTauri || !import.meta.env.PROD || !("serviceWorker" in navigator)) return
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {})
  })
}
