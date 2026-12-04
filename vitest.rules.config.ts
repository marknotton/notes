import { defineConfig } from "vitest/config"

// Security rules tests. Needs the Firestore emulator: yarn test:rules
export default defineConfig({
  test: { include: ["tests/rules/**/*.test.ts"], environment: "node", testTimeout: 20_000, fileParallelism: false }
})
