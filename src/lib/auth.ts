import { useEffect, useState } from "react"
import {
  createUserWithEmailAndPassword, deleteUser, EmailAuthProvider, GoogleAuthProvider, linkWithCredential, linkWithPopup,
  onAuthStateChanged, reauthenticateWithCredential, sendEmailVerification, sendPasswordResetEmail, signInWithCredential,
  signInWithEmailAndPassword, signInWithPopup, browserPopupRedirectResolver, signOut as fbSignOut, updatePassword, updateProfile, type User, type AuthCredential
} from "firebase/auth"
import { firebase, firebaseConfigured, call } from "./firebase"
import { isAndroidApp, isDesktop, isTauri, listenFor, openExternal, WEB_URL } from "./platform"

// ── Accounts ──────────────────────────────────────────────────────────────────
// Email and password works the same everywhere through the Firebase SDK.
//
// Google sign-in: the web app uses Firebase's popup. The desktop and Android
// apps can't (their web views aren't allowed to run Google's OAuth pages), so
// they open the system browser at notes.marknotton.uk/auth/native/, which
// signs in with Google there and hands the Google ID token back:
//   desktop → a one-shot http://127.0.0.1:<port> server (tauri-plugin-oauth)
//   Android → the studio.yello.notes://auth deep link
// The app checks the random `state` it sent, then signs in to Firebase with
// that token. The browser keeps no session afterwards.

export interface AuthState { user: User | null, ready: boolean }

export function useAuth(): AuthState {
  const [state, setState] = useState<AuthState>({ user: null, ready: !firebaseConfigured })
  useEffect(() => {
    if (!firebaseConfigured) return
    return onAuthStateChanged(firebase().auth, (user) => setState({ user, ready: true }))
  }, [])
  return state
}

export const providers = (u: User) => u.providerData.map((p) => p.providerId)
export const hasPassword = (u: User) => providers(u).includes("password")
export const hasGoogle = (u: User) => providers(u).includes("google.com")

export async function signInWithEmail(email: string, password: string) {
  return signInWithEmailAndPassword(firebase().auth, email.trim(), password)
}

export async function signUpWithEmail(name: string, email: string, password: string) {
  const cred = await createUserWithEmailAndPassword(firebase().auth, email.trim(), password)
  if (name.trim()) await updateProfile(cred.user, { displayName: name.trim() })
  await sendEmailVerification(cred.user, { url: WEB_URL })
  return cred
}

export const resendVerification = (u: User) => sendEmailVerification(u, { url: WEB_URL })
export const resetPassword = (email: string) => sendPasswordResetEmail(firebase().auth, email.trim(), { url: WEB_URL })

function googleProvider() {
  const p = new GoogleAuthProvider()
  p.setCustomParameters({ prompt: "select_account" })
  return p
}

/** Google sign-in on any platform */
export async function signInWithGoogle(): Promise<void> {
  if (!isTauri) { await signInWithPopup(firebase().auth, googleProvider(), browserPopupRedirectResolver); return }
  const idToken = await nativeGoogleToken()
  await signInWithCredential(firebase().auth, GoogleAuthProvider.credential(idToken))
}

/** Adds Google to an email/password account (or the other way round, below) */
export async function linkGoogle(u: User) {
  if (!isTauri) { await linkWithPopup(u, googleProvider(), browserPopupRedirectResolver); return }
  const idToken = await nativeGoogleToken()
  await linkWithCredential(u, GoogleAuthProvider.credential(idToken))
}

export async function addPassword(u: User, password: string) {
  if (!u.email) throw new Error("This account has no email address")
  await linkWithCredential(u, EmailAuthProvider.credential(u.email, password))
}

export async function changePassword(u: User, current: string, next: string) {
  if (!u.email) throw new Error("This account has no email address")
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, current))
  await updatePassword(u, next)
}

/** Proves it's really you before something destructive */
export async function reauthenticate(u: User, password?: string) {
  let cred: AuthCredential
  if (password && u.email && hasPassword(u)) cred = EmailAuthProvider.credential(u.email, password)
  else if (hasGoogle(u)) cred = isTauri ? GoogleAuthProvider.credential(await nativeGoogleToken()) : (GoogleAuthProvider.credentialFromResult(await signInWithPopup(firebase().auth, googleProvider(), browserPopupRedirectResolver)) as AuthCredential)
  else throw new Error("Enter your password to continue")
  await reauthenticateWithCredential(u, cred)
}

export const signOut = () => fbSignOut(firebase().auth)

/** Deletes the account and everything it owns (server side), then the login */
export async function deleteAccount(u: User) {
  await call<Record<string, never>, { ok: true }>("deleteAccount", {})
  await deleteUser(u)
}

export const updateName = (u: User, name: string) => updateProfile(u, { displayName: name.trim() || null })

// ── Native Google sign-in ─────────────────────────────────────────────────────

const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("")

const BRIDGE_DONE_HTML = `<!doctype html><meta charset="utf-8"><title>Notes</title><style>body{font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#f6f5fb;color:#1d1b2c}div{text-align:center}</style><div><h1>You're signed in</h1><p>You can close this tab and go back to Notes.</p></div>`

async function nativeGoogleToken(): Promise<string> {
  const state = randomState()
  if (isDesktop) {
    const oauth = await import("@fabianlars/tauri-plugin-oauth")
    const port = await oauth.start({ response: BRIDGE_DONE_HTML })
    try {
      const token = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Sign-in timed out. Try again.")), 5 * 60_000)
        void oauth.onUrl((url) => {
          const p = new URL(url).searchParams
          if (p.get("state") !== state) return
          clearTimeout(timer)
          const t = p.get("id_token")
          if (t) resolve(t)
          else reject(new Error(p.get("error") || "Sign-in was cancelled"))
        })
      })
      await openExternal(`${WEB_URL}/auth/native/?state=${state}&return=${encodeURIComponent(`http://127.0.0.1:${port}/callback`)}`)
      return await token
    } finally {
      void oauth.cancel(port).catch(() => {})
    }
  }
  if (isAndroidApp) {
    const token = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error("Sign-in timed out. Try again.")) }, 5 * 60_000)
      const handle = (urls: string[]) => {
        for (const raw of urls) {
          if (!raw.startsWith("studio.yello.notes://auth")) continue
          const p = new URL(raw.replace("studio.yello.notes://", "https://x/")).searchParams
          if (p.get("state") !== state) continue
          clearTimeout(timer); off()
          const t = p.get("id_token")
          if (t) resolve(t)
          else reject(new Error(p.get("error") || "Sign-in was cancelled"))
        }
      }
      let unlisten: (() => void) | null = null
      const off = () => unlisten?.()
      void import("@tauri-apps/plugin-deep-link").then((dl) => dl.onOpenUrl(handle).then((u) => { unlisten = u }))
    })
    await openExternal(`${WEB_URL}/auth/native/?state=${state}&return=android`)
    return token
  }
  throw new Error("Google sign-in isn't available here")
}

export { listenFor }

/** Friendly messages for Firebase auth errors */
export function authMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? ""
  const map: Record<string, string> = {
    "auth/invalid-credential": "That email and password don't match.",
    "auth/wrong-password": "That password isn't right.",
    "auth/user-not-found": "There's no account with that email.",
    "auth/email-already-in-use": "There's already an account with that email. Try signing in instead.",
    "auth/weak-password": "Choose a password with at least 8 characters.",
    "auth/invalid-email": "That email address doesn't look right.",
    "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
    "auth/network-request-failed": "Couldn't reach the server. Are you online?",
    "auth/popup-closed-by-user": "The sign-in window was closed.",
    "auth/cancelled-popup-request": "The sign-in window was closed.",
    "auth/popup-blocked": "Your browser blocked the sign-in window. Allow pop-ups and try again.",
    "auth/account-exists-with-different-credential": "You already have an account with this email. Sign in with your password, then add Google from Account settings.",
    "auth/credential-already-in-use": "That Google account is already linked to another Notes account.",
    "auth/requires-recent-login": "For your security, sign in again first.",
    "auth/provider-already-linked": "That sign-in method is already set up."
  }
  return map[code] ?? (e instanceof Error ? e.message.replace(/^Firebase: /, "") : String(e))
}
