import { onRequest } from "firebase-functions/v2/https"
import { db } from "../admin"
import { createMcpApp } from "./app"

// The MCP server, at https://europe-west2-<project>.cloudfunctions.net/mcp
const { app } = createMcpApp(db)
export const mcp = onRequest({ maxInstances: 3, memory: "256MiB", timeoutSeconds: 30, concurrency: 40, cpu: 1 }, app)
