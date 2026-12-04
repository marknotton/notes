import ReactDOM from "react-dom/client"
import { Logo } from "../icons"
import "../styles.css"

// Invitation landing page: /invite/?id=… (a real file, so it works on direct
// navigation and refresh on GitHub Pages). It hands over to the app, which
// asks you to sign in and then shows the invitation to accept or decline.
function InvitePage() {
  const id = new URLSearchParams(location.search).get("id")
  return (
    <div className="page">
      <div className="page__card">
        <Logo size={56} />
        <h1>You've been invited</h1>
        <p className="text-2">{id ? "Open Notes and sign in with the email address the invitation was sent to. You'll see it at the top of your notes, ready to accept." : "This invitation link looks incomplete. Ask for a new one."}</p>
        <a className="btn btn--primary" href={`/?invite=${encodeURIComponent(id ?? "")}`}>Open Notes</a>
      </div>
    </div>
  )
}

ReactDOM.createRoot(document.getElementById("root")!).render(<InvitePage />)
