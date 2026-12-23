import { useState, type FormEvent } from "react"
import type { User } from "firebase/auth"
import { toast } from "../components/Toasts"
import { IconCopy, IconMail } from "../icons"
import { copyText, openExternal } from "../lib/platform"
import { inviteLink, inviteMailto, sendInvite, validEmail, type Invite } from "./data"

// ── Invite someone by email ───────────────────────────────────────────────────
// Creates the invitation, then offers the link two ways: your own email app
// (so Notes never needs to send email itself) or copy it to send however.

interface Props { user: User, type: Invite["type"], targetId: string, what: string, disabledReason?: string }

export function InviteBox({ user, type, targetId, what, disabledReason }: Props) {
  const [email, setEmail] = useState("")
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ id: string, email: string } | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!validEmail(email)) return toast("That email address doesn't look right", { kind: "error" })
    if (email.trim().toLowerCase() === user.email?.toLowerCase()) return toast("That's your own email address", { kind: "error" })
    setBusy(true)
    try {
      const id = await sendInvite(user, type, targetId, email)
      setSent({ id, email: email.trim() })
      setEmail("")
    } catch {
      toast("Couldn't create the invitation. Are you online?", { kind: "error" })
    } finally { setBusy(false) }
  }

  if (disabledReason) return <p className="text-3">{disabledReason}</p>

  const from = user.displayName || user.email || "Someone"
  return (
    <div className="stack invite-box">
      <form className="row" noValidate onSubmit={(e) => void submit(e)}>
        <input className="input" type="email" inputMode="email" name="invite-email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="send" placeholder="Their email address" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email address to invite" />
        <button className="btn btn--primary" disabled={busy || !email.trim()}>Invite</button>
      </form>
      {sent && (
        <div className="banner">
          <span>Invitation ready for <strong>{sent.email}</strong>. Send them the link:</span>
          <span className="spacer" />
          <button className="btn btn--sm btn--secondary" onClick={() => void openExternal(inviteMailto(sent.email, sent.id, what, from))}><IconMail /> Email</button>
          <button className="btn btn--sm btn--secondary" onClick={() => void copyText(inviteLink(sent.id)).then(() => toast("Link copied"))}><IconCopy /> Copy link</button>
        </div>
      )}
      <p className="text-3">They'll need to sign in with that email address. Invitations expire after two weeks.</p>
    </div>
  )
}
