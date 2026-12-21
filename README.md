# Notes

Local-first notes, checklists and links for me and my family. One codebase ships as:

- **Web app (PWA)** at [notes.marknotton.uk](https://notes.marknotton.uk), served by GitHub Pages
- **Desktop app**: macOS (Apple silicon `.dmg`; no Intel Macs) and Windows (`.msi` / `.exe`) built with Tauri v2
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

To try your own build on a phone, either:

- **From GitHub:** Actions › **Android test build** › Run workflow. The signed `.apk` lands on the `android-test` pre-release at `https://github.com/marknotton/notes/releases/download/android-test/Notes_android_test.apk`. It never counts as a release, so installed apps don't offer it as an update.
- **From this Mac:** `yarn android:install` builds and installs on a connected device. It needs `src-tauri/gen/android/keystore.properties` (ignored by git) pointing at the same keystore as the releases; any other key and Android refuses to install over the release app.

Both are signed with the release key, so they install over a release and the other way round.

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

## Releases

Releases are made by hand: on GitHub, **Actions › Release › Run workflow**, enter a version (such as `0.2.0`) and an optional one-line summary. The workflow:

1. bumps the version in `package.json` and `src-tauri/Cargo.toml`, adds it to `HISTORY.md` (the summary you typed, or the commit subjects since the last release), checks every version agrees, commits `Release vX.Y.Z` to `main` and tags it
2. builds the macOS Apple silicon `.dmg`, the Windows `.msi` and setup `.exe`, and a signed Android `.apk`
3. publishes the release once all of them have built, and rebuilds the web app

`HISTORY.md` is the only home for release notes: About reads it, and the release page's "what's new" (shown in the update card) is the same text. Each app checks for updates on launch and again whenever it comes back to the front (at most hourly).

Stored data has its own version, `DB_VERSION` in `src/lib/store/db.ts`: raise it and add a step to `migrate` whenever the local stores change. An app that finds data from a newer version refuses to open it rather than risk damaging it.

Installed desktop apps update themselves from the release's `latest.json`. The Android app checks GitHub for a newer release and offers to download the `.apk`.

### Signing

| Secret | What it is |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | The updater's private key (the file's contents). Its public key is in `src-tauri/tauri.conf.json` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password |
| `ANDROID_KEYSTORE_BASE64` | The Android keystore, base64 encoded (`base64 -i notes-android.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | The keystore password |
| `ANDROID_KEY_ALIAS` | The key alias (`notes`) |
| `ANDROID_KEY_PASSWORD` | The key password (the same as the keystore's, if left empty) |

Keep the updater key and the Android keystore backed up somewhere safe. **If either is lost, installed apps can't take updates:** desktop apps would need reinstalling by hand, and Android would need the app uninstalled first (deleting its local data).

Without the updater secrets, desktop releases still build, just without in-app updates. Without the Android secrets, there's no `.apk`.

### Not signed by Apple or Microsoft

The apps are ad hoc signed, not signed with an Apple Developer ID or a Windows code-signing certificate, and they aren't notarised. So:

- **macOS:** the first time, right-click Notes in Applications and choose **Open** (or System Settings › Privacy & Security › Open Anyway). If an update can't install because macOS is running Notes from a locked copy, run `xattr -dr com.apple.quarantine /Applications/Notes.app` once.
- **Windows:** SmartScreen warns about an unknown publisher. Choose **More info › Run anyway**.
- **Android:** allow your browser or file manager to install apps when asked. Play Protect may ask you to confirm.

Proper signing needs an Apple Developer account (about £79 a year) and a Windows certificate. With them, add the signing secrets that [tauri-action](https://github.com/tauri-apps/tauri-action) documents and remove `signingIdentity: "-"` from `tauri.conf.json`.

## Docs

- [How sync works](docs/SYNC.md): local first storage, merging, conflicts and losing access
- [Security model](docs/SECURITY.md): who can see what, and what can't be taken back
- [Backup and restore](docs/BACKUP.md): the one-file backup, what's in it, encrypted notes and passwords, and what can still be lost
- [REST API](docs/API.md): tokens, endpoints, webhooks and limits
- [Home Assistant](docs/home-assistant.md): sensors, commands, automations and AI assistant examples
- [Costs](COSTS.md): what Firebase costs, what keeps it low, and how to cap it

## Stack

Tauri v2 (Rust shell) · React 19 · TypeScript (strict) · Vite · Yarn 4 · plain CSS with custom-property tokens. No UI framework.
