import { useState } from "react"
import { toast } from "../components/Toasts"
import { IconUsers } from "../icons"
import { respondInvite, type Invite } from "./data"

// ── Invitations waiting for you ───────────────────────────────────────────────

export function InvitesBanner({ invites, onAccepted }: { invites: Invite[], onAccepted: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  if (!invites.length) return null
  const answer = async (i: Invite, accept: boolean) => {
    setBusy(i.id)
    try {
      await respondInvite(i.id, accept)
      if (accept) { toast(i.type === "group" ? `You've joined ${i.targetName ?? "the group"}` : "The note has been shared with you"); onAccepted() }
    } catch (e) {
      toast(e instanceof Error ? e.message.replace(/^Firebase: /, "") : "Couldn't answer the invitation", { kind: "error" })
    } finally { setBusy(null) }
  }
  return (
    <div className="stack invites">
      {invites.map((i) => (
        <div key={i.id} className="banner">
          <IconUsers />
          <span><strong>{i.inviterName ?? "Someone"}</strong> invited you to {i.type === "group" ? <>join <strong>{i.targetName ?? "a group"}</strong></> : <>a note{i.targetName ? <>, <strong>{i.targetName}</strong></> : null}</>}.</span>
          <span className="spacer" />
          <button className="btn btn--sm btn--ghost" disabled={busy === i.id} onClick={() => void answer(i, false)}>Decline</button>
          <button className="btn btn--sm btn--primary" disabled={busy === i.id} onClick={() => void answer(i, true)}>Accept</button>
        </div>
      ))}
    </div>
  )
}
