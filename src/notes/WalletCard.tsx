import type { CSSProperties, ReactNode } from "react"
import type { CardDetails, CardNetwork } from "../../shared/model"
import { last4, themeOf } from "./cardThemes"

// ── A bank card, drawn like one in a phone wallet ─────────────────────────────
// Icon top left, bank name and the note's title top right, the last four digits
// and security code bottom left, the card network bottom right. When onCopy is
// given, the number and the code are buttons that copy the real value.

export function NetworkLogo({ network }: { network: CardNetwork }) {
  if (network === "mastercard") return <svg viewBox="0 0 48 30" className="wcard__net" aria-label="Mastercard"><circle cx="17" cy="15" r="13" fill="#e30613" /><circle cx="31" cy="15" r="13" fill="#f59e0b" fillOpacity=".92" /><path d="M24 4.6a13 13 0 0 1 0 20.8 13 13 0 0 1 0-20.8Z" fill="#fb5a1b" /></svg>
  if (network === "maestro") return <svg viewBox="0 0 48 30" className="wcard__net" aria-label="Maestro"><circle cx="17" cy="15" r="13" fill="#e30613" /><circle cx="31" cy="15" r="13" fill="#2a6df4" fillOpacity=".92" /><path d="M24 4.6a13 13 0 0 1 0 20.8 13 13 0 0 1 0-20.8Z" fill="#7a4fa0" /></svg>
  if (network === "visa") return <svg viewBox="0 0 64 24" className="wcard__net wcard__net--wide" aria-label="Visa"><text x="32" y="20" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="800" fontStyle="italic" fontSize="24" fill="currentColor">VISA</text></svg>
  if (network === "amex") return <svg viewBox="0 0 64 28" className="wcard__net wcard__net--wide" aria-label="American Express"><rect x="1" y="1" width="62" height="26" rx="4" fill="#2e77bc" /><text x="32" y="19" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="800" fontSize="13" fill="#fff">AMEX</text></svg>
  return null
}

interface Props {
  card: CardDetails
  title: string
  /** Show the real security code (otherwise dots) */
  showCode?: boolean
  onCopy?: (label: string, value: string) => void
  className?: string
  children?: ReactNode
}

export function WalletCard({ card, title, showCode = false, onCopy, className = "", children }: Props) {
  const t = themeOf(card.theme)
  const l4 = last4(card.number)
  const style = { background: t.background, color: t.ink } as CSSProperties
  const Number_ = onCopy && card.number ? "button" : "span"
  const Code = onCopy && card.cvv ? "button" : "span"
  return (
    <div className={`wcard ${className}`} style={style}>
      <span className="wcard__icon" aria-hidden>{card.icon}</span>
      <div className="wcard__name">
        <span className="wcard__issuer">{card.issuer || "Bank"}</span>
        {(card.nickname || title) && <span className="wcard__label">{card.nickname || title}</span>}
        {card.virtual && <span className="wcard__virtual">Virtual</span>}
      </div>
      <div className="wcard__foot">
        <Number_ type={onCopy ? "button" : undefined} className="wcard__num" title={onCopy ? "Copy the card number" : undefined} onClick={onCopy && card.number ? (e) => { e.stopPropagation(); onCopy("Card number", card.number) } : undefined}>
          <span className="wcard__dots" aria-hidden>••••</span> {l4 || "0000"}
        </Number_>
        {(card.cvv || showCode) && (
          <Code type={onCopy ? "button" : undefined} className="wcard__cvv" title={onCopy ? "Copy the security code" : undefined} onClick={onCopy && card.cvv ? (e) => { e.stopPropagation(); onCopy("Security code", card.cvv) } : undefined}>
            {showCode ? card.cvv || "···" : "•".repeat(Math.max(3, card.cvv.length))}
          </Code>
        )}
      </div>
      <NetworkLogo network={card.network} />
      {children}
    </div>
  )
}
