# Notes

Local-first notes, checklists and links for me and my family. One codebase ships as:

- **Web app (PWA)** at [notes.marknotton.uk](https://notes.marknotton.uk), served by GitHub Pages
- **Desktop app**: macOS (universal `.dmg`) and Windows (`.msi` / `.exe`) built with Tauri v2
- **Android app**: a signed `.apk`, also built with Tauri v2

Notes are saved on your device first and sync through Firebase when you're online. A REST API lets Home Assistant and other tools read and write notes.

> 🚧 Under active development. See the docs folder as features land.

## Development

```bash
yarn install
yarn dev          # web app at http://localhost:1420
yarn tauri dev    # desktop app
yarn test         # unit tests (Vitest)
yarn build        # type-check and build
```

Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml`.

## Stack

Tauri v2 (Rust shell) · React 19 · TypeScript (strict) · Vite · Yarn 4 · plain CSS with custom-property tokens. No UI framework.
