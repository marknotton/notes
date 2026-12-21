import { describe, expect, it, vi } from "vitest"

// A stand-in for the Android Keystore: "encrypts" by reversing, and refuses
// without a scan, so we can check what the page stores and how failures show.
const state = { scan: "ok" as "ok" | "cancelled" | "invalidated", stored: [] as string[] }
vi.mock("../platform", () => {
  class BiometricError extends Error { constructor(public code: string, message: string) { super(message) } }
  return {
    BiometricError,
    isAndroidApp: true,
    isTauri: true,
    nativeBiometricsAvailable: async () => true,
    nativeBiometricForget: async () => {},
    nativeBiometricEnroll: async (secret: string, aad: string) => {
      if (state.scan !== "ok") throw new BiometricError("cancelled", "Cancelled")
      state.stored.push(secret)
      return { iv: "iv", ct: `${aad}|${[...secret].reverse().join("")}` }
    },
    nativeBiometricUnlock: async (w: { ct: string }, aad: string) => {
      if (state.scan === "invalidated") throw new BiometricError("invalidated", "gone")
      if (state.scan === "cancelled") throw new BiometricError("cancelled", "Cancelled")
      const [a, rev] = w.ct.split("|")
      if (a !== aad) throw new BiometricError("failed", "mismatch")
      return [...rev].reverse().join("")
    }
  }
})

const { deviceHoldsKey, deviceUnlockAvailable, DeviceResetError, registerDevice, unlockWithDevice } = await import("./device")

describe("Android device unlock", () => {
  it("is available when the phone has biometrics", async () => {
    expect(await deviceUnlockAvailable()).toBe(true)
  })

  it("gives the data key back after a scan, and never stores it in plain", async () => {
    state.scan = "ok"; state.stored = []
    const raw = new Uint8Array(32).map((_, i) => i + 1)
    const file = await registerDevice("Phone", raw, "key1")
    expect(file.kind).toBe("android")
    expect(deviceHoldsKey(file)).toBe(true)
    expect(JSON.stringify(file)).not.toContain(state.stored[0])
    expect(await unlockWithDevice(file)).toEqual(raw)
  })

  it("only opens locked notes when encrypted notes weren't unlocked at set-up", async () => {
    state.scan = "ok"
    const file = await registerDevice("Phone", null, null)
    expect(deviceHoldsKey(file)).toBe(false)
    expect(await unlockWithDevice(file)).toBeNull()
  })

  it("rejects when the scan is cancelled or the fingerprints changed", async () => {
    state.scan = "ok"
    const file = await registerDevice("Phone", new Uint8Array(32), "k")
    state.scan = "cancelled"
    await expect(unlockWithDevice(file)).rejects.toThrow("Cancelled")
    state.scan = "invalidated"
    await expect(unlockWithDevice(file)).rejects.toBeInstanceOf(DeviceResetError)
  })
})
