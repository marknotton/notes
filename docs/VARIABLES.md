# Variables in notes

A variable is a chip in a note's text that reads like plain text but holds a value that is worked out. Add one from the **{ }** button in the editor toolbar. Click a chip to edit it.

## Kinds

| Kind | What it does |
| --- | --- |
| Text | A fixed value. `{other}` is replaced by that variable's value. |
| Formula | Maths on other variables: `{price} * {qty} * 1.2`. Operators `+ - * / % ^`, comparisons, `&& || !`, and `round commas min max sum avg abs floor ceil sqrt pow if len upper lower trim concat text number now today date days`. `commas(n)` adds thousands separators (`commas(4541)` is 4,541; a second number sets decimals). No `eval`. |
| Web request | GET or POST to an address, optional headers and body, a path into the JSON reply (`data.items[0].temp`) and a format (`{v}°C`). |
| Script | JavaScript run in a sandbox. `vars.name` reads another variable, `await fetch(url)` gives `.json`, `.text`, `.status`. Return the value. |

A variable used again elsewhere in the note is a *reuse* chip: pick it in the dialog's "use one that's already in this note".

## Global variables

**Settings → Variables → Global variables** is a library that belongs to you, not to a note. Add the same kinds (text, formula, web request, script). A global works by name in any note: `{millage}` in a formula, or a chip made with "use one that's already in this note, or in your global variables". Deleting a note, or a chip, never breaks it.

- **Make global:** open any variable in a note and press it to copy the definition into the library. The chip becomes a plain reuse of the global, so other chips and formulas keep working. It's blocked if the name is already global, or if it reads variables that only exist in the note (make those global first, since globals never see a note's own).
- Settings → Variables also lists **every note that has variables**: what each defines itself and which globals it uses, with a click to open the note. Each global shows the notes using it. Encrypted notes can't be listed (their text is sealed).
- A variable inside a note with the same name wins over the global.
- A global can only read other globals and secrets, never a note's own variables, so a note can't change what a global asks for by reusing its name. A note's formula may use both.
- The name can't be changed once saved (remove it and add it again).
- Synced per account through `users/{uid}/private/globalVariables` (`{ json }`, newest edit per name wins, removals are kept as markers). Local copy in `localStorage` (`notes.globalVariables`). No rules deploy needed. Code: `src/lib/variables/library.ts`.
- Live answers of web and script globals are kept per device like any other (under `@global`). They refresh whenever a note that uses one is open.
- **Trust:** the whole library is trusted or not, like a note, by fingerprint (`@global` in `notes.variableTrust`). Saving a variable in Settings trusts it. A library that arrived from your account on another device or from a backup shows "not run on this device yet" until you press **Run web and script variables**. A shared note can only *use* a global by name; it can't change what it runs, and a note's own web or script variables still need that note to be trusted.
- Secrets stay device-only and are named `{secret.name}` inside a global, as ever.
- Backups carry the definitions (`globalVariables` extension, `src/lib/backup/globalVariables.ts`), never secrets. Restored web and script globals wait to be run.
- A name nothing defines (not in the note, not global) shows the exact name: "There's no variable called “millage”…". A chip reusing a missing variable turns red with the same message.

## References and loops

References are by name, case-insensitive, inside this note (and the global library). Variables can use other variables to any depth (up to 12). A variable that depends on itself, however indirectly, is shown as an error ("Loops back to itself (a → b → a)") and can't be saved.

## Where things are kept

- The **definition** and the **last value shown** live in the chip, so they sync, back up and encrypt with the note.
- Text, search, card images, the REST API's `text` and plain exports read the saved value.
- Markdown writes a chip as `<var data="…">value</var>` (definition as URL-encoded JSON) and reads it back.
- **Live answers** of web and script variables are kept per device (`localStorage`, `notes.variableLive`), not in the note, so a refresh never causes a sync. Encrypted notes keep theirs in memory only. The saved value is brought up to date when the note is edited, or when you press Save or Test.
- **Secrets** (`{secret.name}`) are device-only (`notes.variableSecrets`, Settings → Variables). They are only ever filled in as a request is sent, never into text, backups or exports.

## When a source is down

A web or script variable that can't be reached (NAS off, Home Assistant down) keeps its **last known value**, on the chip, on cards and in included notes. Nothing turns red: the chip just gets a faint amber underline, and hovering or opening it says what went wrong ("looks offline or broken… showing the last known value"). Variables that read it (formulas, text) keep working on that value and get the same hint. Red only shows when there has never been a value to show.

## Refreshing

Only while a note is open in the editor: on open, then each variable at its own interval (never, 1, 5, 15 minutes, hourly, daily), with at least 60 s between tries after a failure. Cards and included notes show the last answer. Offline, or after an error, the last value stays with the reason in its tooltip.

## Trust

Web and script variables only run in a note this device has trusted, and only while their requests and code are exactly as trusted (a fingerprint in `notes.variableTrust`). Saving a variable in the editor trusts it, unless the note already had other untrusted web or script variables. Notes edited by someone else, imported, restored or synced from another device ask once (the chip shows an amber underline; open it and press **Run**). Notes with only text and formula variables never need trust.

## Web requests and where they can go

- **Directly from the device** (default): subject to the site's CORS rules. The web app is on https, so it can't call `http://` addresses (Home Assistant on your LAN needs an https address there). The desktop app's webview has the same CORS rules.
- **Ask our server** (per variable): the `variableFetch` Cloud Function makes the request, for public sites that block browsers. Public addresses only, standard ports, redirects re-checked, headers and body dropped on a redirect to another host, nothing logged or stored. It sees the request and any secrets in it, and can't reach your own network.
- The desktop CSP allows `https:`/`http:` in `connect-src` for this, and `frame-src 'self'` for the script sandbox.

## Script sandbox

`public/sandbox.html` loads in a hidden `<iframe sandbox="allow-scripts">` (own empty origin, no storage, no DOM access to the app). Its own CSP is `default-src 'none'; script-src 'self' 'unsafe-eval'`, so the only way out is the `fetch` the app passes in, which goes through the same rules as a web request (and `{secret.x}` in its headers). Scripts are cut off after 6 s. Where the page can't run (it needs `unsafe-eval` in its own document), the variable shows "The script took too long, or scripts can't run here".

## Not done yet

Reading another note's variables (`{note.name}`), the API writing variables, and pushing a value in from a webhook. A Tauri HTTP plugin would let the desktop and Android apps skip CORS for local-network sites.
