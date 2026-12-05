import { defineConfig } from "vitest/config"
// API tests against the Firestore emulator (yarn test:api from the repo root)
export default defineConfig({ test: { include: ["src/**/*.emulator.test.ts"], testTimeout: 20_000, fileParallelism: false } })
