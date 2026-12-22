// Runs one variable script. Receives {code, vars} from the app, and may only talk to it by message.
// `fetch` here is not the browser's: it asks the app, which applies the same rules as a web variable.
(function () {
  var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  var pending = {}
  var n = 0

  function bridgeFetch(url, opts) {
    return new Promise(function (resolve, reject) {
      var id = ++n
      pending[id] = { resolve: resolve, reject: reject }
      var o = opts || {}
      parent.postMessage({ type: "fetch", id: id, req: { url: String(url), method: o.method === "POST" ? "POST" : "GET", headers: o.headers || {}, body: o.body == null ? "" : String(o.body) } }, "*")
    })
  }

  window.addEventListener("message", function (e) {
    if (e.source !== parent) return
    var m = e.data || {}
    if (m.type === "fetched") {
      var p = pending[m.id]
      if (!p) return
      delete pending[m.id]
      if (!m.ok) { p.reject(new Error(m.error || "The request failed")); return }
      var body = m.body
      p.resolve({ ok: true, status: m.status, text: body, json: (function () { try { return JSON.parse(body) } catch (_) { return undefined } })() })
    } else if (m.type === "run") {
      var fn
      try { fn = new AsyncFunction("vars", "fetch", String(m.code)) } catch (err) { parent.postMessage({ type: "result", ok: false, error: String(err && err.message || err) }, "*"); return }
      fn(Object.freeze(m.vars || {}), bridgeFetch).then(
        function (v) { parent.postMessage({ type: "result", ok: true, value: v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : v }, "*") },
        function (err) { parent.postMessage({ type: "result", ok: false, error: String(err && err.message || err) }, "*") }
      )
    }
  })
  parent.postMessage({ type: "ready" }, "*")
})()
