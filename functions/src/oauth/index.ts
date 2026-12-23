import { onRequest } from "firebase-functions/v2/https"
import { db } from "../admin"
import { createOAuthApp } from "./app"

// The OAuth server, at https://europe-west2-<project>.cloudfunctions.net/oauth
const { app } = createOAuthApp(db)
export const oauth = onRequest({ maxInstances: 3, memory: "256MiB", timeoutSeconds: 30, concurrency: 40, cpu: 1 }, app)
export { getConnectRequest, approveConnect, denyConnect, listConnectedApps, revokeConnectedApp } from "./callables"
