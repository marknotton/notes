import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// A tiny stand-in for Firestore: one document store, a snapshot listener and transactions
const remote = new Map<string, Record<string, unknown>>()
let listener: ((snap: { exists: () => boolean, data: () => Record<string, unknown> }) => void) | null = null
const key = (ref: { path: string }) => ref.path
const snapOf = (ref: { path: string }) => ({ exists: () => remote.has(key(ref)), data: () => remote.get(key(ref)) ?? {} })

vi.mock("firebase/firestore", () => ({
  doc: (_db: unknown, ...parts: string[]) => ({ path: parts.join("/") }),
  onSnapshot: (ref: { path: string }, fn: typeof listener) => { listener = fn; fn!(snapOf(ref)); return () => { listener = null } },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => fn({ get: async (r: { path: string }) => snapOf(r), set: (r: { path: string }, v: Record<string, unknown>) => { remote.set(key(r), v) } }),
  getDoc: async (r: { path: string }) => snapOf(r),
  setDoc: async (r: { path: string }, v: Record<string, unknown>) => { remote.set(key(r), v) },
  deleteDoc: async (r: { path: string }) => { remote.delete(key(r)) }
}))
vi.mock("./firebase", () => ({ firebaseConfigured: true, firebase: () => ({ db: {} }) }))

import { LabelStyleStore } from "./labelStyleStore"
import { NoteStore } from "./store/noteStore"

let n = 0
const open = async (uid: string | null) => NoteStore.open(`ls-${++n}`, uid)
const PATH = "users/u1/private/labelStyles"
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const made: LabelStyleStore[] = []
const make = (store: NoteStore) => { const s = new LabelStyleStore(store); made.push(s); return s }
beforeEach(() => { remote.clear(); listener = null })
afterEach(() => { made.splice(0).forEach((s) => s.destroy()) })

describe("LabelStyleStore", () => {
  it("keeps styles on this device and gets them back after a restart", async () => {
    const store = await open(null)
    const ss = make(store)
    await ss.ready
    ss.set("Work", { icon: "briefcase", colour: "sky" })
    await wait(20)
    const again = make(store)
    await again.ready
    expect(again.getSnapshot().Work).toMatchObject({ icon: "briefcase", colour: "sky" })
    expect(remote.size).toBe(0) // signed out: nothing leaves the device
  })

  it("sends changes to your account, merging with what another device saved", async () => {
    remote.set(PATH, { json: JSON.stringify({ Home: { at: 5, icon: "home" } }) })
    const ss = make(await open("u1"))
    await ss.ready
    expect(ss.getSnapshot().Home.icon).toBe("home") // arrived from the other device
    ss.set("Work", { icon: "laptop" })
    await wait(900)
    const saved = JSON.parse(remote.get(PATH)!.json as string)
    expect(Object.keys(saved).sort()).toEqual(["Home", "Work"])
  })

  it("takes a newer edit from another device live, and ignores an older one", async () => {
    const ss = make(await open("u1"))
    await ss.ready
    ss.set("Work", { icon: "laptop" })
    await wait(900)
    const mine = ss.getSnapshot().Work.at
    listener!({ exists: () => true, data: () => ({ json: JSON.stringify({ Work: { at: mine - 1000, icon: "old" } }) }) })
    expect(ss.getSnapshot().Work.icon).toBe("laptop")
    listener!({ exists: () => true, data: () => ({ json: JSON.stringify({ Work: { at: mine + 1000, icon: "rocket" } }) }) })
    expect(ss.getSnapshot().Work.icon).toBe("rocket")
  })

  it("a reset reaches the other device, and undo brings the style back", async () => {
    const ss = make(await open("u1"))
    await ss.ready
    ss.set("Work", { icon: "laptop", layout: "list" })
    const before = ss.reset("Work", "all")
    await wait(900)
    expect(JSON.parse(remote.get(PATH)!.json as string).Work.icon).toBeUndefined()
    ss.restore("Work", before)
    expect(ss.getSnapshot().Work.icon).toBe("laptop")
  })

  it("carries the style along when a label is renamed", async () => {
    const ss = make(await open(null))
    await ss.ready
    ss.set("Work", { icon: "laptop" })
    ss.rename("Work", "Job")
    expect(ss.getSnapshot().Job.icon).toBe("laptop")
    expect(ss.getSnapshot().Work.icon).toBeUndefined()
  })
})
