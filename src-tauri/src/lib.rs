// Notes: the native shell.
//
// Rust only does what the web view can't: settings files on disk, native
// menus, and OS events (quit/close, shared content from Android, deep links).
// Notes, sync, auth and everything else live in the TypeScript app.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, RunEvent};

// ── Shared state ──────────────────────────────────────────────────────────────

/// Content shared to the app (Android share sheet) before the page was ready to
/// receive it. The page drains this once on start-up with `take_pending_share`.
/// Global because the Android activity hands shares over through JNI, possibly
/// before the Tauri app has finished starting.
static PENDING_SHARES: Mutex<Vec<SharePayload>> = Mutex::new(Vec::new());
static APP: OnceLock<AppHandle> = OnceLock::new();
static PAGE_READY: AtomicBool = AtomicBool::new(false);

const SETTINGS_FILE: &str = "settings.json";
const MAX_SETTINGS_BYTES: u64 = 1024 * 1024;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharePayload {
    pub text: Option<String>,
    pub subject: Option<String>,
    /// Content URIs or file paths for shared attachments
    pub files: Vec<String>,
    pub mime: Option<String>,
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/// Joins a plain relative path onto `base`, refusing anything that could escape
/// it (`..`, absolute paths, drive prefixes) and anything without a `.json` name.
pub fn safe_join(base: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    if rel.is_empty() || rel_path.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("Refusing unsafe path: {rel}"));
    }
    let is_json = rel_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("json"))
        .unwrap_or(false);
    if !is_json {
        return Err(format!("Only .json files are allowed: {rel}"));
    }
    Ok(base.join(rel_path))
}

/// Writes to a sibling temp file, then renames over the target, so a crash
/// mid-write never leaves a half-written settings file behind.
pub fn write_atomic(path: &Path, contents: impl AsRef<[u8]>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

fn read_json_in(dir: &Path, name: &str) -> Result<Option<String>, String> {
    let path = safe_join(dir, name)?;
    if !path.exists() {
        return Ok(None);
    }
    let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > MAX_SETTINGS_BYTES {
        return Err("Settings file is too large".into());
    }
    fs::read_to_string(path).map(Some).map_err(|e| e.to_string())
}

fn write_json_in(dir: &Path, name: &str, json: &str) -> Result<(), String> {
    // Only ever write valid JSON, so a bad write can't corrupt settings
    serde_json::from_str::<serde_json::Value>(json).map_err(|e| format!("Not valid JSON: {e}"))?;
    if json.len() as u64 > MAX_SETTINGS_BYTES {
        return Err("Settings are too large".into());
    }
    write_atomic(&safe_join(dir, name)?, json)
}

// ── Commands: settings ────────────────────────────────────────────────────────

#[tauri::command]
fn load_settings(app: AppHandle) -> Result<Option<String>, String> {
    read_json_in(&config_dir(&app)?, SETTINGS_FILE)
}

#[tauri::command]
fn save_settings(app: AppHandle, json: String) -> Result<(), String> {
    write_json_in(&config_dir(&app)?, SETTINGS_FILE, &json)
}

// ── Commands: shared content ──────────────────────────────────────────────────

#[tauri::command]
fn take_pending_share() -> Vec<SharePayload> {
    PAGE_READY.store(true, Ordering::SeqCst);
    std::mem::take(&mut *PENDING_SHARES.lock().unwrap())
}

/// Called by the Android share bridge: hands the payload to a running page, or
/// queues it until the page asks (cold start).
pub fn deliver_share(payload: SharePayload) {
    if PAGE_READY.load(Ordering::SeqCst) {
        if let Some(app) = APP.get() {
            let _ = app.emit("share:received", payload);
            return;
        }
    }
    PENDING_SHARES.lock().unwrap().push(payload);
}

/// The Kotlin side of the bridge: `ShareBridge.deliver(json)` in the Android
/// project. The JSON is a SharePayload; files are copies in the app's cache.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_studio_yello_notes_ShareBridge_deliver(
    mut env: jni::JNIEnv,
    _class: jni::objects::JClass,
    json: jni::objects::JString,
) {
    let Ok(text) = env.get_string(&json) else { return };
    let text: String = text.into();
    if let Ok(payload) = serde_json::from_str::<SharePayload>(&text) {
        deliver_share(payload);
    }
}

/// Reads a shared file the Android bridge copied into the app's cache
/// (`<cache>/shared/`). Nothing outside that folder can be read.
#[tauri::command]
fn read_shared_file(app: AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("shared");
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.starts_with('.') {
        return Err("Not a shared file".into());
    }
    let path = dir.join(&name);
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&path);
    Ok(tauri::ipc::Response::new(bytes))
}

// ── Commands: biometric key release (Android) ─────────────────────────────────
// The Kotlin side (BiometricVaultPlugin) holds an AES key in the Android
// Keystore that can only be used after a fingerprint or face scan. These
// commands pass JSON through; every answer is `{ ok, … }` so a cancelled scan
// isn't an error. Elsewhere there is no such plugin and the page uses WebAuthn.

#[cfg(target_os = "android")]
struct BiometricHandle(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
fn biometric_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::<tauri::Wry>::new("biometric-vault")
        .setup(|app, api| {
            let handle = api.register_android_plugin("studio.yello.notes", "BiometricVaultPlugin")?;
            app.manage(BiometricHandle(handle));
            Ok(())
        })
        .build()
}

/// Runs a Kotlin plugin command on a blocking thread, because the answer only
/// comes once the person has used their fingerprint.
#[cfg(target_os = "android")]
async fn biometric_call(app: AppHandle, command: &'static str, args: serde_json::Value) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<BiometricHandle>()
            .0
            .run_mobile_plugin::<serde_json::Value>(command, args)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn biometric_status(_app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    return biometric_call(_app, "status", serde_json::json!({})).await;
    #[cfg(not(target_os = "android"))]
    Ok(serde_json::json!({ "available": false, "reason": "unsupported" }))
}

#[tauri::command]
async fn biometric_enroll(_app: AppHandle, _args: serde_json::Value) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    return biometric_call(_app, "enroll", _args).await;
    #[cfg(not(target_os = "android"))]
    Err("Biometric unlock isn't available here".into())
}

#[tauri::command]
async fn biometric_unlock(_app: AppHandle, _args: serde_json::Value) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    return biometric_call(_app, "unlock", _args).await;
    #[cfg(not(target_os = "android"))]
    Err("Biometric unlock isn't available here".into())
}

#[tauri::command]
async fn biometric_forget(_app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    return biometric_call(_app, "forget", serde_json::json!({})).await;
    #[cfg(not(target_os = "android"))]
    Ok(serde_json::json!({ "ok": true }))
}

// ── Unsaved changes guard ─────────────────────────────────────────────────────
// The page says when a note has unsaved edits. Quitting or closing the window
// then asks the page first ("app:quit-requested"), which asks the user and
// calls quit_app when it's fine to go.

static UNSAVED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn set_unsaved(unsaved: bool) {
    UNSAVED.store(unsaved, Ordering::SeqCst);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    UNSAVED.store(false, Ordering::SeqCst);
    app.exit(0);
}

fn request_quit(app: &AppHandle) -> bool {
    if UNSAVED.load(Ordering::SeqCst) {
        let _ = app.emit("app:quit-requested", ());
        return false;
    }
    true
}

// ── Menu (desktop) ────────────────────────────────────────────────────────────

#[cfg(desktop)]
fn build_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{AboutMetadataBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder};

    let version = app.package_info().version.to_string();
    let about = AboutMetadataBuilder::new()
        .name(Some("Notes"))
        .version(Some(version))
        .authors(Some(vec!["Mark Notton".to_string()]))
        .copyright(Some("© 2026 Mark Notton"))
        .comments(Some("Local-first notes that sync across your devices"))
        .website(Some("https://notes.marknotton.uk"))
        .build();

    let settings = MenuItemBuilder::with_id("settings", "Settings…").accelerator("CmdOrCtrl+,").build(app)?;
    let updates = MenuItemBuilder::with_id("updates", "Check for updates…").build(app)?;
    let about_item = MenuItemBuilder::with_id("about", "About Notes").build(app)?;
    // Our own Quit, so unsaved edits get a say first
    let quit = MenuItemBuilder::with_id("quit", "Quit Notes").accelerator("CmdOrCtrl+Q").build(app)?;

    let cmd = |id: &str, label: &str, keys: &str| {
        let b = MenuItemBuilder::with_id(format!("cmd:{id}"), label);
        if keys.is_empty() { b.build(app) } else { b.accelerator(keys).build(app) }
    };

    let app_menu = SubmenuBuilder::new(app, "Notes")
        .about(Some(about))
        .item(&about_item)
        .item(&updates)
        .separator()
        .item(&settings)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;

    let file_menu = SubmenuBuilder::new(app, "File")
        .item(&cmd("newNote", "New note", "CmdOrCtrl+N")?)
        .item(&cmd("newList", "New list", "CmdOrCtrl+Shift+L")?)
        .separator()
        .item(&cmd("save", "Save", "CmdOrCtrl+S")?)
        .item(&cmd("refresh", "Refresh", "CmdOrCtrl+R")?)
        .separator()
        .item(&cmd("closeNote", "Close note", "CmdOrCtrl+W")?)
        .build()?;

    // Without an Edit menu, copy/paste shortcuts don't work in inputs on macOS.
    // Undo, redo and select all are our own items: the menu gets ⌘-shortcuts
    // before the page does, so they're sent to the page as commands.
    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&cmd("undo", "Undo", "CmdOrCtrl+Z")?)
        .item(&cmd("redo", "Redo", "CmdOrCtrl+Shift+Z")?)
        .separator()
        .cut()
        .copy()
        .paste()
        .item(&cmd("selectAll", "Select all", "CmdOrCtrl+A")?)
        .separator()
        .item(&cmd("search", "Search notes", "CmdOrCtrl+F")?)
        .build()?;

    let note_menu = SubmenuBuilder::new(app, "Note")
        .item(&cmd("pin", "Pin or unpin", "CmdOrCtrl+Shift+P")?)
        .item(&cmd("archive", "Archive or restore", "CmdOrCtrl+E")?)
        .item(&cmd("delete", "Move to bin", "CmdOrCtrl+Backspace")?)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "View")
        .item(&cmd("toggleSidebar", "Show or hide sidebar", "CmdOrCtrl+\\")?)
        .item(&cmd("cycleLayout", "Change layout", "CmdOrCtrl+Shift+G")?)
        .item(&cmd("toggleTheme", "Light or dark", "CmdOrCtrl+Shift+D")?)
        .build()?;

    let window_menu = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;

    let menu = MenuBuilder::new(app)
        .items(&[&app_menu, &file_menu, &edit_menu, &note_menu, &view_menu, &window_menu])
        .build()?;
    app.set_menu(menu)?;

    app.on_menu_event(|app, event| match event.id().as_ref() {
        "settings" => { let _ = app.emit("menu:settings", ()); }
        "updates" => { let _ = app.emit("menu:updates", ()); }
        "about" => { let _ = app.emit("menu:about", ()); }
        "quit" => { if request_quit(app) { app.exit(0); } }
        id if id.starts_with("cmd:") => {
            let _ = app.emit("menu:command", id.trim_start_matches("cmd:").to_string());
        }
        _ => {}
    });
    Ok(())
}

// ── App entry point ───────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init())
            // One-shot localhost server for the Google sign-in callback
            .plugin(tauri_plugin_oauth::init());
    }

    #[cfg(target_os = "android")]
    {
        builder = builder.plugin(biometric_plugin());
    }

    let app = builder
        .setup(|_app| {
            let _ = APP.set(_app.handle().clone());
            #[cfg(desktop)]
            build_menu(_app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            take_pending_share,
            read_shared_file,
            set_unsaved,
            quit_app,
            biometric_status,
            biometric_enroll,
            biometric_unlock,
            biometric_forget
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| match &event {
        RunEvent::WindowEvent { event: tauri::WindowEvent::CloseRequested { api, .. }, .. } => {
            if !request_quit(handle) { api.prevent_close(); }
        }
        RunEvent::ExitRequested { api, code: None, .. } => {
            if !request_quit(handle) { api.prevent_exit(); }
        }
        _ => {}
    });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("notes-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn safe_join_rejects_escapes() {
        let base = Path::new("/tmp/base");
        assert!(safe_join(base, "../evil.json").is_err());
        assert!(safe_join(base, "/etc/passwd.json").is_err());
        assert!(safe_join(base, "a/../../b.json").is_err());
        assert!(safe_join(base, "").is_err());
        assert!(safe_join(base, "settings.txt").is_err());
        assert_eq!(safe_join(base, "settings.json").unwrap(), base.join("settings.json"));
        assert_eq!(safe_join(base, "sub/x.JSON").unwrap(), base.join("sub/x.JSON"));
    }

    #[test]
    fn atomic_write_round_trips_and_leaves_no_temp() {
        let dir = temp_dir("atomic");
        write_json_in(&dir, "settings.json", r#"{"a":1}"#).unwrap();
        assert_eq!(read_json_in(&dir, "settings.json").unwrap().as_deref(), Some(r#"{"a":1}"#));
        write_json_in(&dir, "settings.json", r#"{"a":2}"#).unwrap();
        assert_eq!(read_json_in(&dir, "settings.json").unwrap().as_deref(), Some(r#"{"a":2}"#));
        assert!(!dir.join("settings.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_invalid_json() {
        let dir = temp_dir("invalid");
        assert!(write_json_in(&dir, "settings.json", "{nope").is_err());
        assert_eq!(read_json_in(&dir, "settings.json").unwrap(), None);
    }

    #[test]
    fn share_payload_uses_camel_case() {
        let p = SharePayload { text: Some("hi".into()), subject: None, files: vec![], mime: Some("text/plain".into()) };
        let json = serde_json::to_string(&p).unwrap();
        assert!(json.contains("\"mime\":\"text/plain\""));
        let back: SharePayload = serde_json::from_str(&json).unwrap();
        assert_eq!(back, p);
    }
}
