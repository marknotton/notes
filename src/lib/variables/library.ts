import { doc, onSnapshot, runTransaction } from "firebase/firestore"
import { onAuthStateChanged } from "firebase/auth"
import { firebase, firebaseConfigured } from "../firebase"
import { globalDefs, mergeGlobals, nameKey, sanitiseGlobals, type GlobalVars, type VariableDef } from "../../../shared/variables"
import type { RichNode } from "../../../shared/model"
import { VARIABLE_NODE } from "../../../shared/variables"

// ── The global variable library ───────────────────────────────────────────────
// Variables that belong to you, not to a note: they keep working when a note's
// chip is deleted, and any note can use them by name. Local first like label
// styles: kept in localStorage, and signed in also synced through one private
// document, users/{uid}/private/globalVariables ({ json }), which only you can
// read or write (the existing rule for that folder). Secrets are not in it.
// A note's own variable with the same name wins over a global.

/** Stands in for a note id where a note's id is expected (live answers, trust) */
export const GLOBAL_ID = "@global"

const KEY = "notes.globalVariables"
const DIRTY = "notes.globalVariables.dirty"

let items: GlobalVars = {}
let version = 0
let dirty = false
const listeners = new Set<() => void>()
try {
  items = sanitiseGlobals(JSON.parse(localStorage.getItem(KEY) ?? "{}"))
  dirty = localStorage.getItem(DIRTY) === "1"
} catch { /* nothing saved */ }

const emit = () => { version++; listeners.forEach((l) => l()) }
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(items)); localStorage.setItem(DIRTY, dirty ? "1" : "0") } catch { /* unavailable */ }
}

export const subscribeGlobals = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const globalsVersion = () => version

/** The library's variables, keyed by lower-case name */
export const getGlobalDefs = (): Map<string, VariableDef> => globalDefs(items)
export const getGlobalList = (): VariableDef[] => [...getGlobalDefs().values()].sort((a, b) => a.name.localeCompare(b.name))

/** The library as a document of chips, so it can be refreshed and trusted like a note */
export function globalDoc(defs: Iterable<VariableDef> = getGlobalDefs().values()): RichNode {
  return { type: "doc", content: [{ type: "paragraph", content: [...defs].map((d) => ({ type: VARIABLE_NODE, attrs: { ...d } })) }] } as RichNode
}

export function setGlobal(def: VariableDef) {
  items = { ...items, [nameKey(def.name)]: { def, at: Date.now() } }
  changed()
}

export function removeGlobal(name: string) {
  const cur = items[nameKey(name)]
  if (!cur) return
  items = { ...items, [nameKey(name)]: { ...cur, deleted: true, at: Date.now() } }
  changed()
}

/** Takes in definitions from a backup, newest edit winning */
export function importGlobals(theirs: GlobalVars) {
  const merged = mergeGlobals(items, theirs)
  if (JSON.stringify(merged) === JSON.stringify(items)) return
  items = merged
  changed()
}

export const exportGlobals = (): GlobalVars => Object.fromEntries(Object.entries(items).filter(([, e]) => !e.deleted))

function changed() { dirty = true; save(); emit(); schedulePush() }

// ── Syncing ──

let uid: string | null = null
let unsub: (() => void) | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let started = false

const remote = () => (uid && firebaseConfigured ? doc(firebase().db, "users", uid, "private", "globalVariables") : null)
const parse = (json: unknown): GlobalVars => { try { return sanitiseGlobals(typeof json === "string" ? JSON.parse(json) : null) } catch { return {} } }

function schedulePush() {
  if (!remote()) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void push(), 700)
}

async function push() {
  const ref = remote()
  if (!ref) return
  try {
    // Read, merge and write in one go, so two devices saving together don't overwrite each other
    await runTransaction(firebase().db, async (tx) => {
      const snap = await tx.get(ref)
      tx.set(ref, { json: JSON.stringify(mergeGlobals(items, snap.exists() ? parse(snap.data().json) : {})), updatedAt: Date.now() })
    })
    dirty = false
    save()
  } catch { /* offline or signed out: stays marked, and goes again when we're back online or on the next change */ }
}

/** Starts keeping the library in step with your account. Call once when the app opens */
export function startGlobalSync() {
  if (started || !firebaseConfigured) return
  started = true
  onAuthStateChanged(firebase().auth, (user) => {
    unsub?.(); unsub = null
    uid = user?.uid ?? null
    const ref = remote()
    if (!ref) return
    unsub = onSnapshot(ref, (snap) => {
      const theirs = snap.exists() ? parse(snap.data().json) : {}
      const merged = mergeGlobals(items, theirs)
      if (JSON.stringify(merged) !== JSON.stringify(items)) { items = merged; save(); emit() }
      if (JSON.stringify(merged) !== JSON.stringify(theirs)) schedulePush()
    }, () => {})
  })
  if (typeof window !== "undefined") window.addEventListener("online", () => { if (dirty) schedulePush() })
}
