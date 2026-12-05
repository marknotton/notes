import type { LinkPreview } from "../../shared/model"
import { call, firebase, firebaseConfigured } from "./firebase"

// ── Link previews ─────────────────────────────────────────────────────────────
// Pages are fetched by the `unfurl` Cloud Function, which blocks private
// addresses and caches results for a week. Needs an account; signed out, links
// just show their address.

export const MAX_LINKS = 5
const cache = new Map<string, Promise<LinkPreview | null>>()

export const isUrl = (s: string) => /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(s)

export function fetchPreview(url: string): Promise<LinkPreview | null> {
  if (!firebaseConfigured || !firebase().auth.currentUser) return Promise.resolve(null)
  let p = cache.get(url)
  if (!p) {
    p = call<{ url: string }, LinkPreview>("unfurl", { url }).catch(() => null)
    cache.set(url, p)
    void p.then((r) => { if (!r) cache.delete(url) })
  }
  return p
}
