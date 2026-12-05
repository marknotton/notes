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

### Android

Needs Android Studio's SDK and NDK (`ANDROID_HOME`, `NDK_HOME`), Java 17+ and the Rust Android targets (`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`).

```bash
yarn android:dev                                         # run on a connected phone or emulator
yarn tauri android build --apk --debug --target aarch64  # debug APK
```

The Android project in `src-tauri/gen/android` is committed. Sharing to Notes from other apps goes through `ShareBridge.kt`, which hands the content to Rust over JNI.

### Firebase

Without Firebase config the app runs fully on the device, signed out. To turn on accounts and sync, copy `.env.example` to `.env.local` and fill in the `VITE_FIREBASE_*` values from your Firebase web app.

```bash
yarn --cwd functions install
yarn test:rules                         # security rules tests (Firestore emulator, needs Java)
yarn test:api                           # REST API tests (Firestore emulator)
yarn --cwd functions test               # Cloud Functions unit tests
firebase emulators:start                # local Auth, Firestore, Functions and Storage
firebase deploy --only firestore,storage,functions
```

Set `VITE_FIREBASE_EMULATORS=1` to point the app at the emulators.

## Docs

- [How sync works](docs/SYNC.md): local first storage, merging, conflicts and losing access
- [Security model](docs/SECURITY.md): who can see what, and what can't be taken back
- [REST API](docs/API.md): tokens, endpoints, webhooks and limits
- [Home Assistant](docs/home-assistant.md): sensors, commands, automations and AI assistant examples

## Stack

Tauri v2 (Rust shell) · React 19 · TypeScript (strict) · Vite · Yarn 4 · plain CSS with custom-property tokens. No UI framework.
