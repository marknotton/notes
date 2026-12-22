// Notes service worker: makes the browser version installable and offline.
// Hashed build assets never change, so they're served from the cache first.
// Pages try the network and fall back to the last copy. Notes themselves live
// in IndexedDB, not here. Firebase and other origins are never cached.

const CACHE = "notes-v1"
const SHELL = ["/", "/invite/", "/auth/native/", "/sandbox.html", "/sandbox.js", "/manifest.webmanifest", "/icons/icon-192.png"]

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))))
  self.clients.claim()
})

self.addEventListener("fetch", (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== "GET" || url.origin !== location.origin) return
  if (/\/assets\//.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)) }
      return res
    })))
    return
  }
  // Pages: match on the path alone, so "/?share=1…" still finds "/" offline
  const key = req.mode === "navigate" ? url.pathname : req
  // GitHub Pages lets browsers keep a page for 10 minutes. "no-cache" makes them check first, so a new version shows on the next load
  e.respondWith(fetch(req, req.mode === "navigate" ? { cache: "no-cache" } : undefined).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)) }
    return res
  }).catch(() => caches.match(key).then((hit) => hit || caches.match("/"))))
})
