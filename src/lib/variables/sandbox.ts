// ── Running a variable script ─────────────────────────────────────────────────
// Scripts run in a hidden iframe with no access to the app, its storage or the
// network (see public/sandbox.html). They get the other variables' values and a
// `fetch` that comes back here. A script that runs over time is cut off.

export interface FetchReq { url: string, method: "GET" | "POST", headers: Record<string, string>, body: string }
export interface FetchRes { status: number, body: string }

export const SCRIPT_TIMEOUT_MS = 6000

export function runScript(code: string, vars: Record<string, string | number | boolean>, doFetch: (r: FetchReq) => Promise<FetchRes>): Promise<string | number | boolean> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe")
    // allow-scripts without allow-same-origin: the page gets its own empty origin
    frame.setAttribute("sandbox", "allow-scripts")
    frame.setAttribute("aria-hidden", "true")
    frame.tabIndex = -1
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden"
    frame.src = "/sandbox.html"
    let finished = false
    const finish = (fn: () => void) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      window.removeEventListener("message", onMessage)
      frame.remove()
      fn()
    }
    const timer = setTimeout(() => finish(() => reject(new Error("The script took too long, or scripts can't run here"))), SCRIPT_TIMEOUT_MS)
    const reply = (m: unknown) => frame.contentWindow?.postMessage(m, "*")
    function onMessage(e: MessageEvent) {
      // The frame has no origin of its own, so the sender is checked, not the origin
      if (e.source !== frame.contentWindow) return
      const m = e.data as { type?: string, [k: string]: unknown }
      if (m.type === "ready") reply({ type: "run", code, vars })
      else if (m.type === "fetch") {
        const id = m.id, req = m.req as FetchReq
        doFetch({ url: String(req?.url ?? ""), method: req?.method === "POST" ? "POST" : "GET", headers: typeof req?.headers === "object" && req.headers ? req.headers : {}, body: String(req?.body ?? "") })
          .then((r) => reply({ type: "fetched", id, ok: true, status: r.status, body: r.body }),
            (err) => reply({ type: "fetched", id, ok: false, error: err instanceof Error ? err.message : "The request failed" }))
      } else if (m.type === "result") {
        finish(() => m.ok ? resolve(m.value as string | number | boolean) : reject(new Error(String(m.error ?? "The script failed"))))
      }
    }
    window.addEventListener("message", onMessage)
    document.body.appendChild(frame)
  })
}
