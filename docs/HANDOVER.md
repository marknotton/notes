# Notes: full project handover (for an agent with no prior context)

Written 2026-12-21 at commit `f5fd6b3` on `main`. Owner: **Mark Notton** (mark@marknotton.uk; personal GitHub `marknotton`). This file is for a machine reader: it is dense and complete rather than pretty. Read it top to bottom once, then use `CLAUDE.md`, `README.md` and `docs/*` as references.

Other docs in this repo: `CLAUDE.md` (house rules, short), `README.md` (dev + release), `docs/SYNC.md`, `docs/SECURITY.md`, `docs/API.md`, `docs/home-assistant.md`, `docs/AGENT-HANDOVER.md` (a *different* handover, for the Home Assistant agent that uses the REST API), `COSTS.md`, `HISTORY.md` (release notes; the About dialog reads it).

---

## 0. First things to do in a new session

1. `cd /Users/marknotton/Personal/Notes && git pull --rebase`
2. **Node**: the shell's default `node` is v10 and breaks every JS tool ("SyntaxError: Unexpected string"). In every shell call run: `export PATH=$HOME/.nvm/versions/node/v22.22.2/bin:$PATH` first. (Node 22 is also what CI uses. Yarn 4 via Corepack; `npx tsc`, `npx vitest`, `npx vite` all work under Node 22.)
3. Verify green: `npx tsc --noEmit && npx vitest run` (81 tests) and `npx vite build`.
4. **Always run `npx tsc --noEmit` and `npx vite build` before every push.** The dev server accepts CSS that the production build (lightningcss minify) rejects; this once broke the Pages deploy silently.
5. Dev preview: `.claude/launch.json` has `web` (port 1420) and `web-alt` (port 1431, strictPort). Start with the preview tool, name `web-alt`. The signed-out app seeds demo notes (Garden, Dinner plans).
6. After pushing, the web deploy is the GitHub Actions workflow **Web app** (`pages.yml`); check it succeeded with `gh run list -R marknotton/notes --workflow pages.yml --limit 2`. A failed deploy leaves the old site live with no warning to the user.

## 1. Standing rules from the user (obey these)

- **Commit and push straight to `main`.** No branches, no PRs.
- **GitHub account:** push as `marknotton` (`gh auth switch -u marknotton`), never `marknotton-yello`. Repo-local git identity uses the GitHub noreply address.
- **Web only until asked.** (User, 2026-12-17.) Changes go live by pushing to `main` (the Web app workflow deploys GitHub Pages). **Do not run the Release workflow, and do not offer it as a default next step**, unless the user explicitly says "release X.Y.Z". Saved as memory `web-only-until-release` (`/Users/marknotton/.claude/projects/-Users-marknotton-Personal-Notes/memory/`).
- **Commit trailer:** end commit messages with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` (use whatever attribution the session's system reminder gives).
- **Language/UI:** British English (colour, optimise, licence), sentence case, plain friendly UI copy. Descriptions on settings, not jargon.
- **Code:** plain CSS with tokens in `src/styles.css` (no Tailwind/UI kits/component libraries). Icons are inline SVG components in `src/icons.tsx` (16px, stroke=currentColor, 1.5 stroke). Strict TypeScript. Rust (`src-tauri/src/lib.rs`) only does file I/O for settings, native menus, OS events; everything else is TypeScript. All desktop/browser differences go through `src/lib/platform.ts`. Use `useDialogs()` (not `window.prompt/confirm`, which don't work in Tauri's webview).
- New network origins must be added to the CSP in `src-tauri/tauri.conf.json`.
- Deep-linkable pages (`/invite/`, `/auth/native/`) are real HTML entry points in `vite.config.ts`; use query strings, never path params.
- Don't create accounts, tokens or secrets on production for the user. Signing keys/keystore are secrets kept **outside the repo** at `/Users/marknotton/Personal/notes-signing/` (`notes-android.jks`, `passwords.txt`, `tauri-updater.key`, `.pub`). Never print or commit them.
- The user types fast and informally (typos). Interpret intent; they iterate in short bursts and send follow-ups mid-task. They want visible verification (screenshots/measurements in the preview) and short, plain summaries.
- Cloud actions on the user's Firebase/GCP project are allowed only when needed for a feature they asked for (e.g. one IAM grant was made, see §7). Say so.

## 2. What the product is

"Notes": a local-first Google-Keep-style notes app for Mark and close family, plus a REST API that a Home Assistant agent uses. One codebase ships as:

- **Web app/PWA:** https://notes.marknotton.uk (GitHub Pages, `public/CNAME`, Cloudflare DNS CNAME `notes` → `marknotton.github.io`, proxy off).
- **Desktop:** Tauri v2, macOS **Apple silicon only** (Intel dropped) and Windows (`.msi` + `.exe`). In-app updates from GitHub Releases `latest.json`.
- **Android:** Tauri v2 signed APK; updates via GitHub latest release (opens APK URL).
- Bundle ID `studio.yello.notes`. Repo https://github.com/marknotton/notes. Working dir `/Users/marknotton/Personal/Notes`.

Stack: React 19, strict TypeScript, Vite, Yarn 4 (node-modules linker), plain CSS tokens, Tiptap v3 (rich text), dnd-kit, idb (IndexedDB), zod, Firebase (project `notes-16f97`, Blaze, region `europe-west2`: Auth, Firestore, Storage, Cloud Functions v2 Node 22), Vitest.

## 3. Repository map

```
CLAUDE.md README.md HISTORY.md COSTS.md   house rules, dev/release docs, release notes, costs
docs/                                     SYNC, SECURITY, API, home-assistant, AGENT-HANDOVER, this file
shared/                                   code shared by app and functions (pure TS, tested)
  model.ts      Note type, CONTENT_FIELDS, newNote, CardDetails/BLANK_CARD, featuredPictures, picture types
  merge.ts      3-way merge: SCALARS (incl. card, isCard, outline), SETS, items, attachments, body; contentDiffers; `same` (undefined==null)
  embeds.ts     Notes inside notes: what can be included, cycle/depth rules, expansion for copy (parses/writes ![Title](note:ID))
  markdown.ts   Markdown -> Tiptap JSON (also parses ![alt](attachment:ID "w=50 a=right") -> noteImage)
  text.ts       richToText, richToMarkdown, tidyCopy, noteToClipboard, noteToMarkdown, search scoring
  structure.ts  dashesToRules (3+ dash paragraph -> horizontalRule), isDashLine, headingsOf (H1/H2 for outline)
src/
  App.tsx main.tsx styles.css icons.tsx
  notes/        Board, NoteGrid, NoteCard, NoteEditor, RichEditor, RichPreview, Checklist, Sidebar, view.ts,
                AttachmentStrip, FrameEditor, PictureMenu, pictureOptions, NoteImage (inline pictures), TextSize,
                WalletCard, CardPanel, cardThemes, NoteSettings (settings dialog), Outline, pickers, LabelsDialog, LinkPreviewCard
  security/     SecurityDialogs (unlock/choose privacy), SecurityPanel (Settings > Security), useVault
  account/      useSession, SignInDialog, AccountPanel, ApiPanel (tokens+webhooks UI), SyncChip (status popover)
  groups/       GroupsDialog, ShareDialog, Invite*, data
  components/   Dialogs (Modal, prompt/confirm/unsaved), Popover (portal, z 160), SettingsDialog (+Row, Toggle), AboutDialog, Updates, Toasts, AppBar, HexColour
  lib/          store/ (db.ts IndexedDB + DB_VERSION/migrate, noteStore.ts), sync/ (engine.ts, serialise.ts), crypto/ (crypto.ts, vault.ts, device.ts),
                attachments.ts (resize, blobs, Uploader), firebase.ts, auth.ts, settings.ts, theme.ts, platform.ts, tauri.ts, updates.ts,
                download.ts, version.ts, about.ts, history.ts, reminders.ts, unfurl.ts, backgrounds.ts, commands.ts, pwa.ts
  pages/        invite.tsx authNative.tsx    (/invite/?id=…, /auth/native/)
functions/src/  index.ts exports: syncManifest, dailyCleanup, deleteAccount, onGroupWritten, onInviteCreated, respondInvite,
                onNoteWritten, createApiToken, revokeApiToken, testWebhook, api (Express-like app in api/), unfurl
firestore.rules storage.rules firestore.indexes.json storage.cors.json firebase.json .firebaserc
src-tauri/      Rust shell; tauri.conf.json (CSP, updater pubkey); Cargo.toml; gen/android committed (ShareBridge.kt <-> Rust JNI name must match)
public/         sw.js (service worker, navigations fetched with cache:"no-cache"), manifest.webmanifest, CNAME, icons
.github/workflows/  pages.yml (web deploy), ci.yml, release.yml (manual), android-test.yml (manual)
.github/scripts/    bump-version.cjs, check-versions.cjs
scripts/        android-install.sh, web-icons.sh
tests/rules/    Firestore rules tests (emulator)
```

## 4. Data model (shared/model.ts, `Note`)

Key fields: `id, ownerUid, type ("text"|"checklist"), title, body (Tiptap JSON RichNode), bodyText, items (ChecklistItem[]), colour, background, labels, pinned, archived, trashedAt, deletedAt (tombstone), sensitivity ("none"|"locked"|"encrypted"), cipher, reminderAt, attachments (Attachment[]), links, groupIds (<=5), sharedWith, people, readers (server-maintained), rev, recentOps, createdAt, updatedAt, updatedBy, conflictOf`.

Added this session (all optional, in `CONTENT_FIELDS` and merge `SCALARS`): `pictureShape, pictureFit, pictureShapeOpen, pictureFitOpen` (per-note card/open picture shape+fit; null = follow defaults/card), `card` (CardDetails), `isCard` (plain marker, so encrypted card notes can be found), `outline` (show the heading sidebar), `pinnedWidth` (normal/wide/full; only honoured while pinned; masonry bands in NoteGrid.tsx, `columnSpan` in model.ts).

`Attachment`: `id,name,mime,size,path,width?,height?,frame?,frameOpen?,inline?`. `frame/frameOpen` = {x,y (% of picture), zoom, rotate}. `inline: true` = a picture placed inside the text (not the card's featured picture). `featuredPictures(n)` = attachments where !inline. A card has ONE featured picture; others are inline.

`CardDetails`: `holder, nickname, issuer, number (digits), expiry "MM/YY", cvv, network (visa|mastercard|amex|maestro|other), icon, theme (cardThemes.ts id), virtual`.

Included notes: Tiptap node `noteEmbed` {noteId, title (snapshot, only for placeholders and exports), showTitle}. Stored by reference, drawn live by src/notes/NoteEmbed.tsx. Read-only in the host with an Open note jump. Locked, encrypted and bank card notes are never includable (placeholder); cycles stop at the first repeat, depth limit 3; search indexes only the host's own text. Note field `outlineTitle` is the name a note goes by in another note's outline sidebar.

Rich text extras: Tiptap node `noteImage` {attachmentId, alt, width 10-100, align left|center|right}; mark `textSize` {size small|large|huge}; `linkCard` via editorExtensions registry.

Markdown for inline pictures: `![name](attachment:ID "w=50 a=right")` on its own line.

**Encryption:** `SECRET_FIELDS = title, body, items, links, card` are sealed into `cipher` (AES-GCM, noteId bound as AAD); the plain fields are blanked (`card: null`). `isCard`, colour, labels, pinned etc. stay readable. `NoteStore.put` throws if an encrypted note still has plain title/body/items/links/**card**. `Vault.save` throws if a non-encrypted note has `card`. Encrypted notes cannot hold pictures (`Vault.seal` throws) and the editor hides inline-picture adding for them.

IndexedDB: one DB per account (`notes-<uid>`) + `notes-local`. Stores: notes, base, outbox, meta, blobs. `DB_VERSION=1`; raise it and add a `migrate` step for any store change; newer-than-known data refuses to open.

## 5. Features built (state as of this handover)

Core: local-first notes, checklists (undo/redo history, checklists as blocks inside rich text; "Lists" filter = any taskList), labels, colours/backgrounds, pinned/archive/bin (30-day purge via dailyCleanup), search, masonry/grid/list layouts, reminders, drag reorder, multi-select, link previews (`unfurl` callable), share sheet on Android.

Accounts/sync: Email+password and Google sign-in (native bridge via system browser + loopback/deep link), outbox sync engine with 3-way merge and conflict copies, groups, invites (`/invite/?id=`), sharing, `readers` maintained by functions, manifest check.

Sensitive notes: Locked (PIN, hidden only) and Encrypted (passphrase + recovery key). **Biometrics:** WebAuthn platform credential (Touch ID/Windows Hello/fingerprint) via `src/lib/crypto/device.ts`; with PRF it unlocks encrypted notes, without PRF only locked notes. Web only (`!isTauri`); the unlock dialog now auto-prompts when set up; Settings > Security toggle "Unlock with fingerprint or face". **Android app:** native `BiometricVaultPlugin.kt` (own Tauri mobile plugin, registered in `lib.rs`, bridged by `biometric_*` commands, TS in `platform.ts`/`device.ts`): Keystore AES-GCM key needing a biometric scan per use wraps the data key. Needs an Android release; not yet built on a device.

Pictures: resize to 2048px WebP on device, stored in IndexedDB `blobs`, uploaded to Storage `notes/{noteId}/{id}` once the note has synced (rev>0). Per-card + per-open-note shape (16:9, 4:3 (default), 3:2, 1:1, 21:9, match picture) and fit (cover/contain); "Style this picture" dialog (FrameEditor) with drag/zoom/rotate; **one placement rule everywhere** via `pictureVars()` (CSS vars --iw --ih --fx --fy --fz --fr) so card, open note and styling window match. Settings > Cards and pictures sets defaults. Right-click a card picture = PictureMenu. Removing the card picture asks for confirmation. Inline pictures: toolbar picture button / paste / drop into the text; click to get 25/50/75/100%, left/centre/right, drag handle, bin; unused inline attachments are pruned when the note closes (so undo works while editing).

Bank cards (new): footer card icon / Note settings "Bank card" toggle (requires Encrypted; otherwise prompts the encryption flow). `WalletCard` (themed gradient, icon top-left, bank+nickname top-right, "•••• last4" + CVV in white box, network logo, Virtual tag), `CardPanel` (click any row, or the number/CVV on the card, to copy; edit form with name, nickname, bank, number, expiry with "03/31 - March 2031" display, CVV, card type, icon, theme, virtual switch). Board cards show masked CVV. Sidebar "Cards" view (kind "cards", uses plain `isCard`). The REST API cannot see card details (encrypted).

Editor UX: Back button/swipe-back closes the open note (history pushState in NoteEditor, deferred a tick for StrictMode; unsaved prompt still applies); outline sidebar per note (`outline` field; H1/H2; chips on phones); lines of 3+ dashes become dividers (on load/preview, and on Enter); text sizes small/large/huge (`textSize` mark, toolbar "Aa", not headings); Note settings dialog (gear in footer; every row has a description; footer shortcut buttons remain); WYSIWYG toolbar is full-width, square, joined to the footer; editor up to 94dvh/1400px tall, picture capped at 34dvh; sync status chip opens a popover (status, last synced, waiting count, error, Sync now); Settings is a sidebar-style fixed-height dialog opened from the avatar (account button) or ⌘, (the sidebar Settings button was removed); settings dialog bottom-left shows Version + "About and updates" link; logo/brand hidden on mobile; mobile new-note FAB sits 16px from the bottom.

Updates/versioning: `HISTORY.md` single source of release notes; version drift guarded by `src/lib/versions.test.ts` and `check-versions.cjs`; update checks on launch+3s and on focus (hourly max); web SW checks on page load.

REST API / Home Assistant: see `docs/API.md`, `docs/home-assistant.md`, `docs/AGENT-HANDOVER.md`. Base `https://europe-west2-notes-16f97.cloudfunctions.net/api/v1`. Tokens made in Settings > API (shown once, SHA-256 hashed). Encrypted notes (incl. all bank cards) are invisible to it by design.

## 6. Releases and CI

- `pages.yml`: on push to `main`, builds `yarn build:web` with `VITE_FIREBASE_*` repo **variables** and deploys Pages.
- `release.yml`: `workflow_dispatch` only, inputs `version`, `notes`. `prepare` bumps `package.json`, `src-tauri/Cargo.toml`, `Cargo.lock`, prepends `HISTORY.md` (typed notes or commit subjects since last tag), runs `check-versions.cjs`, commits "Release vX.Y.Z", tags, creates a draft release; `desktop` matrix (macos-latest `--target aarch64-apple-darwin`, windows-latest) via tauri-action; `android` builds a signed APK; `publish` verifies files (`_aarch64.dmg`, `_x64-setup.exe`, `.msi`, `_android.apk`, `latest.json`), publishes, triggers pages. Release body = notes, a `---` line, then install help; the app shows only the text above `---`. Android job sometimes fails with Maven Central HTTP 429: `gh run rerun --failed`.
- `android-test.yml`: manual; builds signed APK to the rolling pre-release `android-test`. `yarn android:install` builds+installs locally (needs gitignored `src-tauri/gen/android/keystore.properties`, release keystore). Local Android SDK at `~/Library/Android/sdk` (NDK 30.0.14904198); no device connected.
- Repo secrets: `TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)`, `ANDROID_KEYSTORE_BASE64/PASSWORD`, `ANDROID_KEY_ALIAS/PASSWORD`. Repo variables: `VITE_FIREBASE_{API_KEY,APP_ID,AUTH_DOMAIN,MESSAGING_SENDER_ID,PROJECT_ID,REGION,STORAGE_BUCKET}`.
- Latest published release: **v0.2.6** (Mac aarch64 dmg, Windows exe/msi, Android APK, latest.json). **Everything after commit `8b8d3ad` is web-only and unreleased** (11+ commits: picture card/open split, inline pictures, bank cards, outline, text sizes, note settings, Back handling, sync popover, etc.). When the user says "release", versions are bumped by the workflow (don't tag by hand); `HISTORY.md` entries should summarise those.

## 7. Firebase / GCP facts

- Project `notes-16f97` (number `237115045175`), region `europe-west2`. Bucket `notes-16f97.firebasestorage.app` (CORS for notes.marknotton.uk, localhost:1420, tauri origins; GET only; see `storage.cors.json`).
- CLI logins available on this Mac: `firebase`, `gcloud` (`mark.notton@gmail.com` active; `mark@yello.studio` also present), `gsutil`. Deploy: `firebase deploy --only firestore,storage,functions`. Functions are live and ACTIVE (api, createApiToken, revokeApiToken, dailyCleanup, deleteAccount, onGroupWritten, onInviteCreated, onNoteWritten, respondInvite, plus unfurl/syncManifest/testWebhook per index.ts).
- Rules: Firestore `readers array-contains uid` model; Storage rules use `firestore.get(...)` to check `readers`. Rules are deployed (Storage ruleset identical to repo).
- **Open issue (most important):** pictures added on one device never reached other devices because nothing had ever uploaded (bucket empty; every attachment had `path: null`). Diagnosed likely cause: the Storage service agent lacked permission for `firestore.get()` in the rules. On 2026-12-17 I granted `roles/firebaserules.firestoreServiceAgent` to `service-237115045175@gcp-sa-firebasestorage.iam.gserviceaccount.com`. **Not yet verified.** To verify: ask the user to open the app on the device that holds the pictures (Mac Chrome, signed in), wait a few minutes (uploader backs off up to 5 min), then `gsutil ls gs://notes-16f97.firebasestorage.app/notes/` should show objects and Firestore attachments get a `path`. If not, inspect the browser console on that device (Uploader logs "Picture upload failed"), the rules log, and consider `firebase deploy --only storage`. Query note docs via Firestore REST with `gcloud auth print-access-token` + header `x-goog-user-project: notes-16f97` (that is how attachments were inspected).
- Costs: see `COSTS.md` (expected ~£0-1/month; functions have maxInstances caps).

## 8. Gotchas that have bitten before

- Default shell Node is v10 (see §0).
- `sed -i` on macOS needs `''`; prefer python for multi-line edits.
- Production CSS minifier is stricter than dev; always `npx vite build` before pushing.
- GitHub Pages sends `max-age=600`; the SW fetches navigations with `cache:"no-cache"` so updates show; users may need one hard refresh.
- Modals stack at z-index 100; `.menu` popovers are portaled at z 160 so they show above modals.
- `.editor__body` is the scroll container; `.editor__split` wraps it (and the Outline). The WYSIWYG `.rich-toolbar` is `position: sticky` inside the body, with negative margins to run edge to edge and `margin-top:auto` so it sits at the bottom.
- Tiptap `NodeView` for pictures reads attachments through the `InlinePictures` React context provided in `NoteEditor`; card previews pass `pictures={n.attachments}` to `RichPreview`.
- Hooks: `useCommands` (src/lib/commands.ts) carries menu/keyboard commands (undo/redo/save/closeNote/pin/archive) because native macOS menus take ⌘ shortcuts before the page. Native Edit menu must exist or copy/paste breaks in inputs.
- Quit is a custom menu item so the unsaved guard can answer (`set_unsaved`/`app:quit-requested`).
- Android share: Rust fn `Java_studio_yello_notes_ShareBridge_deliver` must match the Kotlin package/object.
- `src-tauri/gen/android` is committed, but `generated/`, `jniLibs`, `tauri.properties` are rebuilt/ignored.
- Updater public key lives in `tauri.conf.json`; losing the private key or Android keystore means installed apps can't update.
- Versions live in `package.json`, `src-tauri/Cargo.toml`, `Cargo.lock`, top of `HISTORY.md`; all parts < 1000 (Android versionCode).
- New picture fields must be in `CONTENT_FIELDS` and merge `SCALARS` or they won't sync/merge. Same for any new note field.
- `same()` in merge.ts treats undefined and null as equal; keep it that way when adding optional fields.
- Settings (`src/lib/settings.ts`) `version` is now 2 (default picture shape became 4:3; an old saved 16:9 from v1 files is deliberately dropped). `pictureMaxHeight` default 420 (cap for "match picture").

## 9. Verification state / what was and wasn't tested

Tested in the browser preview (signed-out, demo data): picture placement parity card/open/styler, inline picture insert/resize/align/card preview, outline sidebar, dash-line conversion, note settings dialog (incl. popover over modal), toolbar edge-to-edge, text sizes (huge span, outline unaffected), wallet card + card form (in a throwaway page, since encrypted notes need Firebase).

NOT verified: (a) picture upload/cross-device sync after the IAM grant; (b) Back-button handling after the final StrictMode timing change (an earlier version worked: back closed the note, Done popped the entry; the later `setTimeout` version was only partly retested: Done path OK, check back on a real phone); (c) card notes end-to-end in a real encrypted note and biometric unlock on a real device; (d) touch/mobile layouts of the new picture UI, outline chips, note settings and card panel; (e) the most recent Pages deploy (commit `f5fd6b3`); (f) Android install/update on a real device and the in-app updater end to end; (g) Mac 0.2.5 -> 0.2.6 in-app update (bundle changed to Apple-silicon-only).

## 10. Known gaps / backlog (nothing is committed to; propose before building)

- Verify and, if needed, fix picture hosting (§7).
- The right-click card picture menu and Settings > Cards and pictures only set the card (closed) shape/fit, not the open-view ones.
- Grid layout caps a card's picture at 120px tall (so its crop differs from the open note); offered to the user, not decided.
- Native biometric unlock for the Android app: code is in main but unreleased and untested on a device.
- Signed-out phone users can't reach Settings (no avatar; ⌘, is desktop-only). The About dialog on mobile is reachable only from the Settings dialog's version line.
- Text sizes and inline pictures don't survive in plain-text/Markdown exports as formatting (sizes are dropped; pictures export as the `attachment:` link syntax).
- Bank cards: only encrypted notes; no "reveal on tap" masking on the open note; clipboard isn't auto-cleared after copy.
- Apple/Microsoft code signing not set up (apps are ad hoc signed; see README "Not signed").

## 11. Commit history since the last release (newest first)

```
f5fd6b3 Text sizes, proper cog icon, tighter outline links
20eed67 Outline sidebar per note, dash lines -> dividers, note settings dialog, toolbar joined to footer
fa49141 Handover for the Home Assistant agent
22cb51c Bank cards: wallet-style card notes in encrypted notes, click-to-copy, Cards view, fingerprint prompt
547e78e Open notes use the height of tall screens; picture <= a third
2c2fdfb Lower the new-note button on phones
bce3f21 Back closes an open note, sync status popover, version in settings, no sidebar Settings button, no logo on mobile
e56594e Inline pictures, one card picture + remove confirmation, 4:3 default
baa8974 Fix stray CSS that broke web build
17c9b6c Pictures identical on card/open/styler; simpler panel
f3e0c72 Style pictures separately for card and open note, replace picture
8b8d3ad Release v0.2.6   <- last release
```

## 12. How to work with this user

- Mid-task messages are normal; fold them in. Keep going without asking for permission on obvious next steps; ask only for real decisions.
- Show proof from the preview (read page / measure with JS / screenshot) before saying something works; say plainly what was not tested.
- End each turn with: what changed, that it is live on the web only (if pushed), what is unverified. No release unless asked.
- Typical request style: small UX fixes and one bigger feature per message; they care about visual polish (spacing, radii, alignment) and consistency between card (closed) and dialog (open) views.
