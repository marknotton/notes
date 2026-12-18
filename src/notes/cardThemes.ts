import type { CardNetwork } from "../../shared/model"

// ── Looks for wallet cards ────────────────────────────────────────────────────

export interface CardTheme { id: string, label: string, background: string, ink: string }

export const CARD_THEMES: CardTheme[] = [
  { id: "sunset", label: "Sunset", background: "linear-gradient(115deg, #d4e03a -10%, #f9a12e 30%, #fd7a2c 65%, #fc5a22 100%)", ink: "#fff" },
  { id: "ocean", label: "Ocean", background: "linear-gradient(135deg, #1fa2ff 0%, #2a6df4 50%, #5b3fd6 100%)", ink: "#fff" },
  { id: "forest", label: "Forest", background: "linear-gradient(135deg, #0f9b6e 0%, #107a5a 55%, #0b4f44 100%)", ink: "#fff" },
  { id: "berry", label: "Berry", background: "linear-gradient(135deg, #f0508c 0%, #c4378f 50%, #6d2b9e 100%)", ink: "#fff" },
  { id: "midnight", label: "Midnight", background: "linear-gradient(135deg, #2b2f55 0%, #1b1d38 60%, #101126 100%)", ink: "#fff" },
  { id: "graphite", label: "Graphite", background: "linear-gradient(135deg, #5a5f6b 0%, #3b3f48 55%, #25282f 100%)", ink: "#fff" },
  { id: "gold", label: "Gold", background: "linear-gradient(135deg, #f4d97a 0%, #d9ac3f 55%, #b9822a 100%)", ink: "#2c2209" },
  { id: "mint", label: "Mint", background: "linear-gradient(135deg, #c9f5e1 0%, #8fe0c0 100%)", ink: "#10372b" }
]

export const themeOf = (id: string) => CARD_THEMES.find((t) => t.id === id) ?? CARD_THEMES[0]

export const NETWORKS: { id: CardNetwork, label: string }[] = [
  { id: "visa", label: "Visa" }, { id: "mastercard", label: "Mastercard" }, { id: "amex", label: "Amex" }, { id: "maestro", label: "Maestro" }, { id: "other", label: "None" }
]

export const digits = (s: string) => s.replace(/\D/g, "")
export const last4 = (number: string) => digits(number).slice(-4)
/** 4-4-4-4, or 4-6-5 for Amex */
export function groupNumber(number: string, network?: CardNetwork) {
  const d = digits(number)
  if (network === "amex" || /^3[47]/.test(d)) return [d.slice(0, 4), d.slice(4, 10), d.slice(10, 15)].filter(Boolean).join(" ")
  return d.replace(/(.{4})/g, "$1 ").trim()
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
/** "03/31" as "03/31 - March 2031" (empty if it isn't a valid date) */
export function expiryLong(expiry: string) {
  const m = /^(\d{2})\/(\d{2})$/.exec(expiry)
  if (!m || +m[1] < 1 || +m[1] > 12) return expiry
  return `${expiry} - ${MONTHS[+m[1] - 1]} 20${m[2]}`
}
/** Typing "0331" gives "03/31" */
export function formatExpiry(raw: string) {
  const d = digits(raw).slice(0, 4)
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d
}
