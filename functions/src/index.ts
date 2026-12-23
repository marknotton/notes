// Cloud Functions entry point. Every function runs in europe-west2 with
// maxInstances capped (see admin.ts).
export { syncManifest, dailyCleanup } from "./sync"
export { deleteAccount } from "./account"
export { onGroupWritten, onInviteCreated, respondInvite } from "./groups"
export { onNoteWritten } from "./notes"
export { createApiToken, revokeApiToken, testWebhook } from "./tokens"
export { api } from "./api/index"
export { mcp } from "./mcp/index"
export { oauth, getConnectRequest, approveConnect, denyConnect, listConnectedApps, revokeConnectedApp } from "./oauth/index"
export { unfurl } from "./unfurl"
export { variableFetch } from "./variableFetch"
