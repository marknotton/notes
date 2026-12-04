import { initializeApp, getApps } from "firebase-admin/app"
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore"
import { getAuth } from "firebase-admin/auth"
import { getStorage } from "firebase-admin/storage"
import { setGlobalOptions } from "firebase-functions/v2"

// Shared Firebase Admin handles and global function options.
// maxInstances caps every function, so a runaway loop or a flood of requests
// can't scale up costs. Raise per function only if real use needs it.

if (!getApps().length) initializeApp()

export const REGION = "europe-west2"
setGlobalOptions({ region: REGION, maxInstances: 3, memory: "256MiB", timeoutSeconds: 60 })

export const db = getFirestore()
export const auth = getAuth()
export const bucket = () => getStorage().bucket()
export { FieldValue, Timestamp }

export const MAX_GROUPS_PER_NOTE = 5
