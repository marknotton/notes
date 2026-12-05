import { useSyncExternalStore } from "react"
import type { Vault } from "../lib/crypto/vault"

/** Re-renders when the vault locks, unlocks or decrypts something */
export function useVaultVersion(vault: Vault | null) {
  return useSyncExternalStore(vault?.subscribe ?? noop, vault?.getVersion ?? zero)
}
const noop = () => () => {}
const zero = () => 0
