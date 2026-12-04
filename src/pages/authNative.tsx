import ReactDOM from "react-dom/client"
import { Logo } from "../icons"
import "../styles.css"

// Google sign-in bridge for the desktop and Android apps (Phase C).
function AuthNativePage() {
  return (
    <div className="page">
      <div className="page__card">
        <Logo size={56} />
        <h1>Sign in to Notes</h1>
        <p className="text-2">Getting things ready…</p>
      </div>
    </div>
  )
}

ReactDOM.createRoot(document.getElementById("root")!).render(<AuthNativePage />)
