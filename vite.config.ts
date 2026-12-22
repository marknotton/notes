/// <reference types="vitest/config" />
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import pkg from "./package.json" with { type: "json" }

const web = !!process.env.NOTES_WEB

export default defineConfig(async () => ({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // Served from the root of notes.marknotton.uk (GitHub Pages custom domain)
  base: "/",
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/functions/**"] }
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  worker: { format: "es" as const },
  build: {
    // WKWebView on macOS, WebView2 (Chromium) on Windows, Android System WebView.
    // The browser build aims at current evergreen browsers
    target: process.env.TAURI_ENV_PLATFORM === "windows" || process.env.TAURI_ENV_PLATFORM === "android"
      ? "chrome105"
      : web ? ["chrome111", "safari16", "firefox115"] : "safari16",
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    rollupOptions: {
      // Real HTML files for the deep-linkable pages, so GitHub Pages serves
      // them with a 200 on direct navigation and refresh (no SPA 404 trick)
      input: {
        main: "index.html",
        invite: "invite/index.html",
        authNative: "auth/native/index.html",
        privacy: "privacy/index.html"
      }
    }
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "shared/**/*.test.ts"],
    setupFiles: ["src/test/setup.ts"]
  }
}))
