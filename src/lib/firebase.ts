import { initializeApp, type FirebaseApp } from "firebase/app"
import { connectAuthEmulator, getAuth, indexedDBLocalPersistence, initializeAuth, type Auth } from "firebase/auth"
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, type Firestore } from "firebase/firestore"
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from "firebase/functions"
import { connectStorageEmulator, getStorage, type FirebaseStorage } from "firebase/storage"

// ── Firebase ──────────────────────────────────────────────────────────────────
// Config comes from VITE_FIREBASE_* (see .env.example). Without it the app
// still works fully on this device, just without accounts or sync.
//
// Firestore uses a memory cache on purpose: IndexedDB (src/lib/store) is the
// source of truth and has its own outbox, so a second offline queue inside
// Firestore would only duplicate writes and fight our transactions.

const env = import.meta.env
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined
}

export const REGION = (env.VITE_FIREBASE_REGION as string | undefined) || "europe-west2"
export const useEmulators = env.VITE_FIREBASE_EMULATORS === "1"
export const firebaseConfigured = !!(config.apiKey && config.projectId && config.appId)

let app: FirebaseApp | null = null
let auth: Auth | null = null
let db: Firestore | null = null
let fns: Functions | null = null
let storage: FirebaseStorage | null = null

export function firebase() {
  if (!firebaseConfigured) throw new Error("Firebase isn't configured for this build")
  if (!app) {
    app = initializeApp(config)
    // No popupRedirectResolver here: giving one makes Firebase load Google's sign-in
    // iframe before it will report who's signed in, which hangs offline and kept
    // the whole app waiting. Popups pass the resolver themselves (auth.ts)
    auth = initializeAuth(app, { persistence: indexedDBLocalPersistence })
    db = initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true })
    fns = getFunctions(app, REGION)
    storage = getStorage(app)
    if (useEmulators) {
      connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true })
      connectFirestoreEmulator(db, "127.0.0.1", 8080)
      connectFunctionsEmulator(fns, "127.0.0.1", 5001)
      connectStorageEmulator(storage, "127.0.0.1", 9199)
    }
  }
  return { app, auth: auth ?? getAuth(app), db: db!, fns: fns!, storage: storage! }
}

/** Calls an HTTPS callable Cloud Function */
export async function call<Req, Res>(name: string, data: Req): Promise<Res> {
  const fn = httpsCallable<Req, Res>(firebase().fns, name)
  return (await fn(data)).data
}

/** The public base URL of the REST API, for the docs and the tokens panel */
/** Where AI agents connect (the MCP server) */
export function mcpUrl() {
  if (useEmulators) return `http://127.0.0.1:5001/${config.projectId}/${REGION}/mcp`
  return `https://${REGION}-${config.projectId}.cloudfunctions.net/mcp`
}

export function apiBaseUrl() {
  if (useEmulators) return `http://127.0.0.1:5001/${config.projectId}/${REGION}/api/v1`
  return `https://${REGION}-${config.projectId}.cloudfunctions.net/api/v1`
}
