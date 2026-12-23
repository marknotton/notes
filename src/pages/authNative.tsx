import { useState } from "react"
import ReactDOM from "react-dom/client"
import { GoogleAuthProvider, browserPopupRedirectResolver, signInWithPopup, signOut } from "firebase/auth"
import { IconGoogle, Logo } from "../icons"
import { firebase, firebaseConfigured } from "../lib/firebase"
import "../styles.css"

// ── Google sign-in bridge for the desktop and Android apps ────────────────────
// /auth/native/?state=…&return=… is a real file, so it loads on direct
// navigation and refresh on GitHub Pages. It signs in to Google in the system
// browser, then sends the Google ID token back to the app that opened it:
//   return=http://127.0.0.1:<port>/callback (desktop, loopback only)
//   return=android                          (studio.yello.notes://auth)
// Any other return target is refused, so the token can't be sent elsewhere.
// The browser session is signed out straight away.

const params = new URLSearchParams(location.search)
const state = params.get("state") ?? ""
const target = (() => {
  const r = params.get("return") ?? ""
  if (r === "android") return "studio.yello.notes://auth"
  try {
    const u = new URL(r)
    if (u.protocol === "http:" && u.hostname === "127.0.0.1" && /^\d{2,5}$/.test(u.port) && u.pathname === "/callback") return u.toString()
  } catch { /* invalid */ }
  return null
})()
const validState = /^[0-9a-f]{32,128}$/.test(state)

function send(query: Record<string, string>) {
  const q = new URLSearchParams({ state, ...query }).toString()
  location.replace(`${target}?${q}`)
}

function Bridge() {
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "error">("idle")
  const [error, setError] = useState("")

  if (!firebaseConfigured || !target || !validState) {
    return <Card title="This link doesn't work"><p className="text-2">Start signing in from the Notes app, and it will open this page for you.</p></Card>
  }

  const go = async () => {
    setStatus("busy")
    try {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: "select_account" })
      const { auth } = firebase()
      const result = await signInWithPopup(auth, provider, browserPopupRedirectResolver)
      const idToken = GoogleAuthProvider.credentialFromResult(result)?.idToken
      await signOut(auth)
      if (!idToken) throw new Error("Google didn't return a sign-in token")
      setStatus("done")
      send({ id_token: idToken })
    } catch (e) {
      setStatus("error")
      setError(e instanceof Error ? e.message.replace(/^Firebase: /, "") : String(e))
    }
  }

  if (status === "done") return <Card title="Signed in"><p className="text-2">Going back to Notes… If nothing happens, switch back to the app.</p></Card>
  return (
    <Card title="Sign in to Notes">
      <p className="text-2">Continue with Google to sign in to the Notes app.</p>
      <button className="btn btn--secondary btn--lg btn--block" onClick={() => void go()} disabled={status === "busy"}>
        {status === "busy" ? <span className="spinner" /> : <IconGoogle />} Continue with Google
      </button>
      {status === "error" && (
        <>
          <p className="field__error">{error}</p>
          <button className="btn btn--ghost btn--sm" onClick={() => send({ error: "cancelled" })}>Cancel and go back to the app</button>
        </>
      )}
    </Card>
  )
}

function Card({ title, children }: { title: string, children: React.ReactNode }) {
  return (
    <div className="page">
      <div className="page__card">
        <Logo size={56} />
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  )
}

ReactDOM.createRoot(document.getElementById("root")!).render(<Bridge />)
