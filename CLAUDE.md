# CLAUDE.md

Working notes and gotchas for this repo. Keep them short and true.

## Conventions
- British English (colour, optimise, licence), sentence case, plain friendly UI copy.
- Commit and push straight to `main`. No branches or PRs.
- Push with the personal `marknotton` GitHub account (`gh auth switch -u marknotton`), never `marknotton-yello`. Repo-local git identity uses the GitHub noreply address.
- Plain CSS with tokens in `src/styles.css`. No Tailwind, UI kits or component libraries. Icons are inline SVG components in `src/icons.tsx` (16px, stroke=currentColor, 1.5 stroke).
- Rust (`src-tauri/src/lib.rs`) only does file I/O for settings, native menus and OS events. Everything else is TypeScript.
- All desktop/browser differences go through `src/lib/platform.ts`.

## Gotchas
- Without an Edit menu, copy/paste don't work in inputs on macOS. The menu also takes ⌘-shortcuts before the page, so undo/redo/select all go through `menu:command` → `src/lib/commands.ts`.
- Quit is a custom menu item so the unsaved-changes guard gets a say (`set_unsaved` / `app:quit-requested`).
- `window.prompt/confirm` don't work in Tauri's webview: use `useDialogs()`.
- Deep-linkable pages (`/invite/`, `/auth/native/`) are real HTML entry points in `vite.config.ts`, so GitHub Pages serves them with a 200 on direct navigation and refresh. Use query strings (`/invite/?id=…`), never path params.
- Tauri reads its version from `package.json`, but `src-tauri/Cargo.toml` has its own that must be bumped too (the release workflow does both).
- New network origins must be added to the CSP in `src-tauri/tauri.conf.json`.
- Android share sheet: `ShareBridge.kt` calls Rust through JNI. The Rust function name `Java_studio_yello_notes_ShareBridge_deliver` must match the Kotlin package and object, so renaming either breaks sharing silently.
- `src-tauri/gen/android` is committed, but its `generated/`, `jniLibs` and `tauri.properties` are rebuilt by Tauri and ignored.
- Releases only come from the Release workflow (Actions › Release), which bumps versions, tags and publishes. Don't tag by hand. Its commit doesn't trigger other workflows (GITHUB_TOKEN), so it starts the Pages build itself.
- The updater public key lives in `tauri.conf.json`; the private key and the Android keystore are secrets and kept outside the repo. Losing either means installed apps can't update.
- Versions live in `package.json`, `src-tauri/Cargo.toml`, `Cargo.lock` and the top of `HISTORY.md`; `src/lib/versions.test.ts` and the release workflow fail if they disagree. About reads `HISTORY.md` (no second copy). Release notes above a `---` line are what the update card shows.
- Note deep links are `/?note=<id>` (`src/lib/noteLink.ts`). Board reads and strips the param on load and opens the note; NoteEditor's `pushState` puts it back while open, so Back and close leave the URL clean. Copy actions live in Note settings and must never include body text, card details or an encrypted note's title.
- Changing the local IndexedDB stores means raising `DB_VERSION` and adding a `migrate` step in `src/lib/store/db.ts`.
- Android test builds: Actions › Android test build (pre-release `android-test`) or `yarn android:install`. Both must be signed with the release keystore.
- Encrypted notes must go through `Vault.save` (`src/lib/crypto/vault.ts`); `NoteStore.put` throws if an encrypted note still has plain text.
- Label styles (icon, colour, background, cards and pictures) are per account, not on notes: `src/lib/labelStyles.ts` (pure merge, newest `at` wins per label) and `labelStyleStore.ts` (local meta + `users/{uid}/private/labelStyles`, and `labelimg-{id}` docs for uploaded backgrounds, covered by the existing private-folder rule). A reset keeps an empty stamped style so other devices follow. Renaming a label must go through `renameLabel` so its style moves too.
- Label icons are Lucide (ISC), generated into `src/lib/labelIcons/*.generated.ts` by `scripts/gen-label-icons.mjs` and loaded as lazy chunks. Don't hand-edit them or fetch icons from a CDN.
- Variables (`{ }` chips): the pure rules are in `shared/variables.ts` (formulas without `eval`, loop detection, markdown `<var data="…">`), the device side in `src/lib/variables/` (live answers per device, device-only secrets, per-note trust fingerprint, script sandbox in `public/sandbox.*`). Definitions and last values live in the chip, so they ride along with sync, encryption and backups; live answers never go in the note. Encrypted notes must keep answers in memory only. Secrets only ever expand at send time. The `variableFetch` function is a second, header-carrying proxy: keep it in step with `unfurl`'s address guards. See `docs/VARIABLES.md`.
- Google Photos card pictures (web, Google sign-in only): `src/lib/googlePhotos.ts` + `src/notes/PictureSource.tsx`. The access token is memory-only; chosen pictures go through the normal `addImages` path. Desktop/Android fall back to the file picker. Setup and gaps in `docs/GOOGLE-PHOTOS.md`.
- Note footer buttons are per account: `FOOTER_ITEMS` in `src/lib/footer.ts` is the registry (id, label, hint, required, hidden-by-default). Icons are in `src/notes/footerIcons.tsx`, and what each button does is the `tools` map in `NoteEditor.tsx`. A new button needs an entry in all three. Layout is `footerStore.ts` (local meta `footerLayout` + `users/{uid}/private/footer`, newest `at` wins whole) and is in backups (`lib/backup/footer.ts`). Note settings is `required`; the separate Lock button for unlocked private notes isn't customisable, so you can always relock. Settings page: `FooterPanel.tsx` (dnd-kit, press-and-hold on touch, move/remove buttons for keyboard).
- Global variables (Settings > Variables): `src/lib/variables/library.ts` (localStorage + `users/{uid}/private/globalVariables`, pure merge in `shared/variables.ts`). Notes evaluate through `evaluateNote` (engine.ts), which seeds globals behind the note's own variables; globals are evaluated only against globals, and trusted as the `@global` "note". Always use `evaluateNote`, not bare `evaluateAll`, for anything a person sees.
- AI agents (MCP): `functions/src/mcp/` (official SDK, one JSON-RPC message per POST, no sessions). A token only works there if it was made with `mcp` set (`createApiToken`, never editable). Everything an agent sees or changes goes through `AgentScope` (`scope.ts`); writes go through `AgentService` (`service.ts`) and `changeNote`/`createNote` with an audit hook, so the log entry is in the same transaction. Markdown from agents goes through `safeMarkdown`. Shared change builders are `api/changes.ts`, shared search is `api/search.ts`. A new tool needs a place in `tools.ts`, a test in `mcp.emulator.test.ts` and a row in `docs/MCP.md`. Deploys are `functions:mcp` and `functions:createApiToken` together. See `docs/MCP.md`.
