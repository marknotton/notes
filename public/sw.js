// Notes service worker: makes the browser version installable and fully offline.
// The app is local-first, so opening it must never wait on the network:
//  - every built file is stored when the worker installs (asset-manifest.json),
//    so even lazy chunks are there offline
//  - pages and files come from that copy straight away; the network is only
//    asked afterwards, to keep the copy fresh for the next open
// Notes themselves live in IndexedDB, not here. Firebase and other origins are
// never touched.

const CACHE = "notes-v2"
const SHELL = ["/", "/invite/", "/auth/native/", "/privacy/", "/sandbox.html", "/sandbox.js", "/manifest.webmanifest", "/icons/icon-192.png"]

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    let built = []
    try { built = await (await fetch("/asset-manifest.json", { cache: "reload" })).json() } catch { /* shell only */ }
    await cache.addAll([...SHELL, ...built.filter((f) => !SHELL.includes(f))].map((u) => new Request(u, { cache: "reload" })))
  })())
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
  // Pages: match on the path alone, so "/?note=…" still finds "/"
  const nav = req.mode === "navigate"
  const key = nav ? url.pathname : req
  const refresh = () => fetch(req, { cache: "no-cache" }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)) }
    return res
  })
  e.respondWith(caches.match(key).then((hit) => {
    if (hit) {
      // Hashed build files never change, so there's nothing to refresh
      if (!/\/assets\//.test(url.pathname)) e.waitUntil(refresh().catch(() => {}))
      return hit
    }
    return refresh().catch(() => caches.match("/").then((home) => (nav && home) || Response.error()))
  }))
})
