import { useState } from "react"
import { BLANK_CARD, type CardDetails, type CardNetwork } from "../../shared/model"
import { toast } from "../components/Toasts"
import { IconCheck, IconCopy, IconPencil } from "../icons"
import { copyText } from "../lib/platform"
import { CARD_THEMES, NETWORKS, digits, expiryLong, formatExpiry, groupNumber } from "./cardThemes"
import { WalletCard } from "./WalletCard"

// ── A card inside an open note ────────────────────────────────────────────────
// The card as it looks in the wallet, then each detail on its own line. Click a
// detail, or the number or code on the card itself, to copy it.

interface Props { card: CardDetails, title: string, onChange: (c: CardDetails) => void, onRemove: () => void }

export function CardPanel({ card, title, onChange, onRemove }: Props) {
  const [editing, setEditing] = useState(!card.number && !card.holder && !card.cvv)
  const [copied, setCopied] = useState<string | null>(null)
  const set = (p: Partial<CardDetails>) => onChange({ ...BLANK_CARD, ...card, ...p })
  const copy = (label: string, value: string) => {
    if (!value) return
    void copyText(value).then(() => { setCopied(label); setTimeout(() => setCopied((c) => (c === label ? null : c)), 1500); toast(`${label} copied`) })
  }
  const rows: [string, string, string][] = [
    ["Name", card.holder, card.holder],
    ["Card number", groupNumber(card.number, card.network), digits(card.number)],
    ["Expiry", card.expiry ? expiryLong(card.expiry) : "", card.expiry],
    ["CVV", card.cvv, card.cvv]
  ]
  return (
    <section className="cardpanel" aria-label="Bank card">
      <WalletCard card={card} title={title} showCode onCopy={copy} className="wcard--open" />
      <ul className="cardpanel__rows">
        {rows.filter(([, v]) => v).map(([label, shown, value]) => (
          <li key={label}>
            <button type="button" className="cardpanel__row" onClick={() => copy(label, value)} title={`Copy ${label.toLowerCase()}`}>
              <span className="cardpanel__label">{label}</span>
              <span className="cardpanel__value">{label === "Expiry" ? `Expiry: ${shown}` : shown}</span>
              {copied === label ? <IconCheck /> : <IconCopy />}
            </button>
          </li>
        ))}
      </ul>
      <div className="row row--wrap">
        <button type="button" className="btn btn--sm btn--secondary" onClick={() => setEditing((e) => !e)}><IconPencil /> {editing ? "Done editing" : "Edit card"}</button>
        <button type="button" className="btn btn--sm btn--ghost" onClick={onRemove}>Remove card details</button>
      </div>
      {editing && (
        <div className="cardform">
          <label className="field"><span className="field__label">Name</span><input className="input" value={card.holder} onChange={(e) => set({ holder: e.target.value })} autoComplete="off" placeholder="As printed on the card" /></label>
          <label className="field"><span className="field__label">Nickname</span><input className="input" value={card.nickname} onChange={(e) => set({ nickname: e.target.value })} autoComplete="off" placeholder="Shopping" /></label>
          <label className="field"><span className="field__label">Bank <span className="text-3">(optional)</span></span><input className="input" value={card.issuer} onChange={(e) => set({ issuer: e.target.value })} autoComplete="off" placeholder="Monzo" /></label>
          <label className="field cardform__wide"><span className="field__label">Card number</span><input className="input" inputMode="numeric" autoComplete="off" value={groupNumber(card.number, card.network)} onChange={(e) => set({ number: digits(e.target.value).slice(0, 19) })} placeholder="0000 0000 0000 0000" /></label>
          <label className="field"><span className="field__label">Expiry</span><input className="input" inputMode="numeric" autoComplete="off" value={card.expiry} onChange={(e) => set({ expiry: formatExpiry(e.target.value) })} placeholder="MM/YY" />
            {card.expiry.length === 5 && <span className="text-3">{expiryLong(card.expiry)}</span>}</label>
          <label className="field"><span className="field__label">CVV</span><input className="input" inputMode="numeric" autoComplete="off" value={card.cvv} onChange={(e) => set({ cvv: digits(e.target.value).slice(0, 4) })} placeholder="123" /></label>
          <div className="field cardform__wide"><span className="field__label">Card type</span>
            <div className="segmented">{NETWORKS.map((n) => <button key={n.id} type="button" aria-pressed={card.network === n.id} onClick={() => set({ network: n.id as CardNetwork })}>{n.label}</button>)}</div></div>
          <label className="field"><span className="field__label">Icon</span><input className="input" value={card.icon} onChange={(e) => set({ icon: [...e.target.value].slice(-1).join("") })} autoComplete="off" placeholder="🍌 or a letter" /></label>
          <label className="cardform__switch"><input type="checkbox" className="checkbox" checked={card.virtual} onChange={(e) => set({ virtual: e.target.checked })} /> Virtual card</label>
          <div className="field cardform__wide"><span className="field__label">Theme</span>
            <div className="cardform__themes">{CARD_THEMES.map((t) => <button key={t.id} type="button" className="cardform__theme" aria-pressed={card.theme === t.id} aria-label={t.label} title={t.label} style={{ background: t.background }} onClick={() => set({ theme: t.id })} />)}</div></div>
        </div>
      )}
    </section>
  )
}
