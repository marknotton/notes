import { onRequest } from "firebase-functions/v2/https"
import { auth, db } from "../admin"
import { createApp } from "./app"

// The REST API, at https://europe-west2-<project>.cloudfunctions.net/api/v1
const { app } = createApp(db, {
  lookupUser: async (uid) => { const u = await auth.getUser(uid); return { name: u.displayName ?? null, email: u.email ?? null } }
})
export const api = onRequest({ maxInstances: 3, memory: "256MiB", timeoutSeconds: 30, concurrency: 40, cpu: 1 }, app)
