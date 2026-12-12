// AIME Desktop - the native shell around an AIME server.
//
// The interface is the server's own dashboard, so this shell only adds what a
// browser tab cannot give: a tray icon, a native notification when mail lands,
// and the remembered server address and sign-in.
//
// Settings live in this machine's app config folder (settings.json):
//   { "url": "https://aime.example.com", "username": "owner", "password": "..." }
// The password never leaves the machine except as HTTP Basic auth to your server.

use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use std::thread;
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// How often the shell asks the server for unread counts.
const POLL_SECS: u64 = 60;

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Server {
    pub url: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    // App preferences kept in the same file. They are shell settings, not
    // server settings, but one settings.json is simpler than two.
    /// Start AIME Desktop when this user signs in (HKCU Run key).
    #[serde(default)]
    pub launch_at_startup: bool,
    /// Closing the window hides it to the tray instead of quitting.
    #[serde(default)]
    pub minimize_to_tray: bool,
}

struct AppState {
    server: Mutex<Server>,
    unread: AtomicU64,
}

/// "example.com/" -> "http://example.com"; keeps http:// and https:// as typed.
fn normalize_url(u: &str) -> String {
    let t = u.trim();
    if t.is_empty() {
        return String::new();
    }
    let with_scheme = if t.starts_with("http://") || t.starts_with("https://") {
        t.to_string()
    } else {
        format!("http://{t}")
    };
    with_scheme.trim_end_matches('/').to_string()
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

fn read_settings(app: &AppHandle) -> Server {
    settings_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<Server>(&t).ok())
        .unwrap_or_default()
}

fn write_settings(app: &AppHandle, s: &Server) -> Result<(), String> {
    let path = settings_path(app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| e.to_string())
}

/// Unread counts from the server, as a map of mailbox -> number.
async fn fetch_counts(server: &Server) -> Result<(u64, serde_json::Value), String> {
    let base = normalize_url(&server.url);
    if base.is_empty() {
        return Err("Set your AIME server address first.".into());
    }
    let user = if server.username.trim().is_empty() { "owner" } else { server.username.trim() };
    let cred = base64::engine::general_purpose::STANDARD.encode(format!("{user}:{}", server.password));
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let r = client
        .get(format!("{base}/api/mail/counts"))
        .header("authorization", format!("Basic {cred}"))
        .send()
        .await
        .map_err(|e| format!("Cannot reach {base}: {e}"))?;
    match r.status().as_u16() {
        401 => return Err("Wrong password for that server.".into()),
        s if !(200..300).contains(&s) => return Err(format!("The server answered {s}.")),
        _ => {}
    }
    // Lenient on purpose: a mailbox named like the envelope keys ("ok",
    // "total", ...) would break a strict struct, and a count the server sends
    // as a string should still count.
    let j: serde_json::Value = r.json().await.map_err(|e| e.to_string())?;
    let total: u64 = j
        .as_object()
        .map(|o| {
            o.values()
                .filter_map(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
                .sum()
        })
        .unwrap_or(0);
    Ok((total, j))
}

/// Ask the server for unread mail. When it went up and `notify` is set, raise a
/// native notification. Returns the total unread.
fn check(app: &AppHandle, notify: bool) -> Result<u64, String> {
    let state = app.state::<AppState>();
    let server = {
        let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
        s
    };
    let prev = state.unread.load(Ordering::SeqCst);
    let (total, _) = tauri::async_runtime::block_on(fetch_counts(&server))?;
    state.unread.store(total, Ordering::SeqCst);
    if notify && total > prev {
        let n = total - prev;
        let _ = app
            .notification()
            .builder()
            .title("AIME")
            .body(format!("{n} new letter{} waiting.", if n == 1 { "" } else { "s" }))
            .show();
    }
    let _ = app.emit("unread", total);
    Ok(total)
}

// ---------- app preferences ----------

/// The HKCU Run key value that starts the app at sign-in.
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_VALUE: &str = "AIME Desktop";

fn set_run_at_startup(enable: bool) -> Result<(), String> {
    // reg.exe wants the hive name: HKCU, not just the subkey path.
    let key = format!("HKCU\\{RUN_KEY}");
    let args = if enable {
        vec![
            "add".to_string(),
            key,
            "/v".to_string(),
            RUN_VALUE.to_string(),
            "/t".to_string(),
            "REG_SZ".to_string(),
            "/d".to_string(),
            format!("\"{}\"", std::env::current_exe().map_err(|e| e.to_string())?.display()),
            "/f".to_string(),
        ]
    } else {
        vec!["delete".to_string(), key, "/v".to_string(), RUN_VALUE.to_string(), "/f".to_string()]
    };
    // reg.exe ships with Windows; no extra crate or plugin for one registry value.
    let out = Command::new("reg")
        .args(&args)
        .output()
        .map_err(|e| format!("Cannot run reg.exe: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Prefs {
    pub launch_at_startup: bool,
    pub minimize_to_tray: bool,
}

#[tauri::command]
fn get_prefs(state: State<'_, AppState>) -> Prefs {
    let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
    Prefs { launch_at_startup: s.launch_at_startup, minimize_to_tray: s.minimize_to_tray }
}

#[tauri::command]
fn save_prefs(app: AppHandle, prefs: Prefs) -> Result<Prefs, String> {
    set_run_at_startup(prefs.launch_at_startup)?;
    let state = app.state::<AppState>();
    let saved = {
        let locked = state.server.lock();
        let mut s = locked.map_err(|_| "Settings are locked.".to_string())?;
        s.launch_at_startup = prefs.launch_at_startup;
        s.minimize_to_tray = prefs.minimize_to_tray;
        s.clone()
    };
    write_settings(&app, &saved)?;
    Ok(Prefs { launch_at_startup: saved.launch_at_startup, minimize_to_tray: saved.minimize_to_tray })
}

// ---------- commands the setup window calls ----------

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Server {
    state.server.lock().map(|s| s.clone()).unwrap_or_default()
}

/// Save the server address and sign-in, then test them. Saved even if the test
/// fails, so a typo can be corrected without retyping everything.
#[tauri::command]
async fn save_settings(app: AppHandle, server: Server) -> Result<serde_json::Value, String> {
    // Keep the shell preferences: saving the server must not reset them.
    let (launch_at_startup, minimize_to_tray) = {
        let state = app.state::<AppState>();
        let locked = state.server.lock();
        locked.as_ref().map(|s| (s.launch_at_startup, s.minimize_to_tray)).unwrap_or((false, false))
    };
    let server = Server { url: normalize_url(&server.url), username: server.username.trim().to_string(), password: server.password, launch_at_startup, minimize_to_tray };
    write_settings(&app, &server)?;
    {
        let state = app.state::<AppState>();
        // Bind the lock result first so its guard is dropped before `state`.
        let locked = state.server.lock();
        if let Ok(mut s) = locked {
            *s = server.clone();
        }
    }    let (total, counts) = fetch_counts(&server).await?;
    app.state::<AppState>().unread.store(total, Ordering::SeqCst);
    let _ = app.emit("unread", total);
    Ok(serde_json::json!({ "url": server.url, "unread": total, "counts": counts }))
}

// Sync on purpose: check() drives the async client with block_on, which must not
// run inside an async command's own runtime.
#[tauri::command]
fn check_now(app: AppHandle) -> Result<u64, String> {
    check(&app, false)
}

// ---------- tray ----------

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Open the AIME dashboard (the server's own web UI) in the default browser.
fn open_dashboard(app: &AppHandle) -> Result<(), String> {
    let base = {
        let state = app.state::<AppState>();
        let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
        s.url
    };
    let base = normalize_url(&base);
    if base.is_empty() {
        show_main(app);
        return Err("Set your AIME server address first.".into());
    }
    app.opener()
        .open_url(base.clone(), None::<String>)
        .map_err(|e| format!("Cannot open {base}: {e}"))
}

/// Show the AIME dashboard inside this app's own window, at the address typed
/// in the setup window (it need not be saved yet); with nothing typed, use the
/// saved one. A browser tab is only a fallback if the window cannot load it.
#[tauri::command]
fn open_dashboard_window(app: AppHandle, url: Option<String>) -> Result<String, String> {
    let typed = normalize_url(url.as_deref().unwrap_or(""));
    let target = if typed.is_empty() {
        let state = app.state::<AppState>();
        let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
        normalize_url(&s.url)
    } else {
        typed
    };
    if target.is_empty() {
        show_main(&app);
        return Err("Set your AIME server address first.".into());
    }
    let w = app.get_webview_window("main").ok_or("No window to load the dashboard in.")?;
    let parsed = tauri::Url::parse(&target).map_err(|e| format!("That is not a valid address: {e}"))?;
    w.navigate(parsed).map_err(|e| format!("Cannot load {target}: {e}"))?;
    Ok(target)
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open AIME", true, None::<&str>)?;
    let dash = MenuItem::with_id(app, "dashboard", "Open dashboard in browser", true, None::<&str>)?;
    let check_item = MenuItem::with_id(app, "check", "Check mail now", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &dash, &check_item, &quit])?;
    // The go-dashboard event tells the setup window to switch to its dashboard button.
    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("AIME Desktop")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                show_main(app);
                let _ = app.emit("go-dashboard", ());
            }
            "dashboard" => {
                let _ = open_dashboard(app);
            }
            "check" => {
                if let Err(e) = check(app, true) {
                    let _ = app
                        .notification()
                        .builder()
                        .title("AIME")
                        .body(e)
                        .show();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                let app = tray.app_handle();
                show_main(app);
                let _ = app.emit("go-dashboard", ());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

// ---------- entry ----------

pub fn run() {
    tauri::Builder::default()
        // A second launch just shows the window that is already open.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let server = read_settings(&handle);
            app.manage(AppState { server: Mutex::new(server), unread: AtomicU64::new(0) });
            build_tray(&handle)?;
            // Poll in the background; the first check only sets the baseline.
            thread::spawn(move || {
                let mut first = true;
                loop {
                    let _ = check(&handle, !first);
                    first = false;
                    thread::sleep(Duration::from_secs(POLL_SECS));
                }
            });
            Ok(())
        })
        // Closing the window hides it to the tray when the preference is on;
        // Quit still exits from the tray menu.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let hide = window
                    .app_handle()
                    .state::<AppState>()
                    .server
                    .lock()
                    .map(|s| s.minimize_to_tray)
                    .unwrap_or(false);
                if hide {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![get_settings, save_settings, check_now, open_dashboard_window, get_prefs, save_prefs])
        .run(tauri::generate_context!())
        .expect("AIME Desktop failed to start");
}
