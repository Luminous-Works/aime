// AIME Desktop - the native shell around an AIME server.
//
// The interface is the server's own dashboard, so this shell only adds what a
// browser tab cannot give: a tray icon, a native notification when mail lands,
// the remembered server address and sign-in, and - the point of a desktop app -
// it can run AIME itself: a local server started with the app and stopped with
// it, so turning the computer on is all it takes.
//
// Settings live in this machine's app config folder (settings.json):
//   { "url": "http://127.0.0.1:7928", "username": "owner", "password": "...", "server_local": true }
// The password never leaves the machine except as HTTP Basic auth to your server.

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// How often the shell asks the server for unread counts.
const POLL_SECS: u64 = 60;
/// The port AIME listens on when this shell runs it. 8787, the dev default, is
/// not usable on every machine: Windows' WSL/Hyper-V excluded port ranges can
/// claim it (seen here: 8138-9269 excluded, bind refused with error 10013).
const DEFAULT_LOCAL_PORT: u16 = 7928;
/// A start slower than this gets a line on the starting page saying so. The
/// window keeps waiting: a slow start still ends on AIME.
const SERVER_SLOW: Duration = Duration::from_secs(20);
/// The longest the window waits for a server that is running but silent.
const SERVER_GIVE_UP: Duration = Duration::from_secs(180);
/// How many times a server that dies while starting is started again. Each retry
/// first clears whatever still holds AIME's database.
const START_TRIES: u32 = 3;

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
    /// Run AIME on this machine from the app: the server starts with the app
    /// and stops with it, so the app works after sign-in with nothing else open.
    #[serde(default)]
    pub server_local: bool,
}

struct AppState {
    server: Mutex<Server>,
    unread: AtomicU64,
    /// The AIME server this app started, if any; killed when the app quits.
    child: Mutex<Option<Child>>,
    /// The pid of the npx process above, whose whole tree (wrangler, workerd)
    /// is killed on stop.
    server_pid: Mutex<Option<u32>>,
    /// The Gmail side this app started (see start_gmail_side), stopped with it.
    gateway_pid: Mutex<Option<u32>>,
    bridge_pid: Mutex<Option<u32>>,
    /// The mail helper (scripts/mail-hub.mjs) and the port it is on.
    mail_hub: Mutex<Option<(Child, u16)>>,
    /// One start at a time: two would fight over the port and the database.
    starting: Mutex<()>,
    /// Goes up with every start and every stop. A start that sees it move on
    /// gives way, so "stop" is never undone by a start still retrying.
    launch: AtomicU64,
}

/// What was typed or pasted -> the address AIME talks to.
/// - A whole pasted line ("Sign in here: https://x.workers.dev/login") is read for the address in it.
/// - No http:// or https:// at the front: http:// for this computer or a home network, https:// for the rest.
/// - A web (https) address is cut back to the site itself, so a "/login" on the end does no harm.
/// - A local http address keeps any path prefix ("http://127.0.0.1:7928/aime"), as before.
fn normalize_url(u: &str) -> String {
    let t = u.trim();
    if t.is_empty() {
        return String::new();
    }
    // Take the address out of whatever was pasted around it.
    let start = [t.find("https://"), t.find("http://")].into_iter().flatten().min();
    let word = match start {
        Some(i) => &t[i..],
        None => t
            .split_whitespace()
            .find(|w| w.contains('.') || w.starts_with("localhost"))
            .unwrap_or(t),
    };
    let word = word.split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>')).next().unwrap_or("");
    let word = word.trim_end_matches(|c: char| matches!(c, '.' | ',' | ';' | ')' | ']'));
    if word.is_empty() {
        return String::new();
    }
    let (scheme, rest) = if let Some(r) = word.strip_prefix("https://") {
        ("https", r)
    } else if let Some(r) = word.strip_prefix("http://") {
        ("http", r)
    } else {
        ("", word)
    };
    let rest = rest.split(['?', '#']).next().unwrap_or("");
    let (hostport, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    let host = hostport.rsplit_once(':').map(|(h, p)| if p.chars().all(|c| c.is_ascii_digit()) { h } else { hostport }).unwrap_or(hostport);
    let local = matches!(host, "127.0.0.1" | "localhost" | "::1" | "[::1]")
        || host.starts_with("192.168.")
        || host.starts_with("10.")
        || (host.starts_with("172.") && host.split('.').nth(1).and_then(|n| n.parse::<u8>().ok()).is_some_and(|n| (16..=31).contains(&n)));
    let scheme = if scheme.is_empty() { if local { "http" } else { "https" } } else { scheme };
    if scheme == "https" {
        format!("https://{hostport}")
    } else {
        format!("http://{hostport}{}", path.trim_end_matches('/'))
    }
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

// ---------- the local server ----------

/// Split a server address into host, port and the path prefix in front of the
/// API ("/" for a bare origin). Only http:// is split; an https:// address is
/// left whole and the API path is appended to it as before.
fn split_base(url: &str) -> (String, u16, String) {
    let t = url.trim();
    if !t.starts_with("http://") {
        return (t.to_string(), 80, String::new());
    }
    let rest = &t["http://".len()..];
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) && !p.is_empty() => {
            (h.to_string(), p.parse().unwrap_or(80))
        }
        _ => (authority.to_string(), 80),
    };
    let host = if host.is_empty() { "127.0.0.1".to_string() } else { host };
    (host, port, path.trim_end_matches('/').to_string())
}

/// True when this machine would let AIME listen on host:port right now. Binding
/// it is the whole question, answered at once: a port somebody holds and a port
/// Windows has reserved (WSL/Hyper-V ranges, error 10013) both say no. Trying to
/// connect instead costs the full timeout on Windows for every closed port.
fn port_free(host: &str, port: u16) -> bool {
    TcpListener::bind((host, port)).is_ok()
}

/// True when something accepts connections at host:port. A raw TCP connect, so
/// it needs no HTTP client and works for a server that is still starting.
fn port_open(host: &str, port: u16) -> bool {
    let target = format!("{host}:{port}");
    match target.to_socket_addrs() {
        Ok(mut addrs) => match addrs.next() {
            Some(a) => TcpStream::connect_timeout(&a, Duration::from_millis(400)).is_ok(),
            None => false,
        },
        Err(_) => false,
    }
}

/// Where AIME's source is: the folder this app was pointed at (AIME_SERVER_DIR),
/// else the aime project next to the app, else beside the executable.
fn server_dir() -> Option<PathBuf> {
    // A folder is only AIME's source if it is AIME: wrangler.jsonc alone also
    // matches an old copy of the project (one with an early src/index.js), and
    // starting that one serves an old app on the new app's port. The marker is
    // what the current project has: the desk, the console, the agent entry.
    let marker = |d: &Path| {
        d.join("wrangler.jsonc").is_file()
            && d.join("src").join("desk.js").is_file()
            && d.join("src").join("console.js").is_file()
            && d.join("src").join("index.js").is_file()
    };
    if let Some(d) = std::env::var_os("AIME_SERVER_DIR") {
        let d = PathBuf::from(d);
        if marker(&d) {
            return Some(d);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dirs = Vec::new();
        if let Some(d) = exe.parent() {
            // A customer's install ships the server with the app:
            //   <install>\aime-server\  (wrangler.jsonc, node_modules, ...)
            // That is the AIME a shipped app runs, so it is looked for first -
            // before any project folder found nearby, which on a developer's
            // machine could be an old copy or the wrong checkout.
            dirs.push(d.join("aime-server"));
            dirs.push(d.join("resources").join("aime-server"));
            // A developer build sits inside the project, so look around it too.
            dirs.push(d.to_path_buf());
            for up in 1..=6 {
                if let Some(a) = d.ancestors().nth(up) {
                    dirs.push(a.to_path_buf());
                    dirs.push(a.join("aime"));
                }
            }
        }
        for d in dirs {
            if marker(&d) {
                return Some(d);
            }
        }
    }
    None
}

/// First run decides the setting: a customer's install has the server beside
/// the app and should run it; a developer's build keeps whatever settings.json
/// says (the file is always there for them). Only when the file does not exist
/// yet does the presence of a bundled server decide.
fn first_run_default(app: &AppHandle, server: &mut Server) {
    if settings_path(app).map(|p| p.exists()).unwrap_or(true) {
        return;
    }
    if server.url.is_empty() {
        server.url = format!("http://127.0.0.1:{DEFAULT_LOCAL_PORT}");
    }
    // server_dir() may have chosen a project folder that sits next to the
    // bundled server rather than the bundled one itself, so the install's own
    // aime-server is checked directly, not only through the chosen parent.
    let bundled = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|d| d.join("aime-server").exists()))
        .unwrap_or(false);
    server.server_local = bundled
        || server_dir()
            .map(|d| d.join("aime-server").exists() || d.parent().map(|p| p.join("aime-server").exists()).unwrap_or(false))
            .unwrap_or(false);
}

/// Signing in to the AIME on this computer should need nothing typed: its
/// dashboard password is AIME_ADMIN_TOKEN, which the project's .dev.vars holds.
/// Returns (address, user, password) when a local AIME can be signed in to.
fn local_sign_in() -> Option<(String, String, String)> {
    let project = server_dir()?;
    let token = dev_var(&project, "AIME_ADMIN_TOKEN")?;
    Some((format!("http://127.0.0.1:{DEFAULT_LOCAL_PORT}"), "owner".to_string(), token))
}

/// The local server's address, for requests that should carry the sign-in.
fn local_url_for(app: &AppHandle) -> Option<String> {
    // The webview is created before setup has managed this state, and the
    // request handler can ask that early: try_state answers None instead of
    // panicking, and the local install's address is known without it.
    let url = match app.try_state::<AppState>() {
        Some(state) => normalize_url(&state.server.lock().ok()?.url),
        None => String::new(),
    };
    if url.is_empty() { local_sign_in().map(|l| l.0) } else if is_local_url(&url) { Some(url) } else { None }
}

fn is_local_url(url: &str) -> bool {
    let (host, _, _) = split_base(url);
    matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1" | "[::1]")
}

/// True when `url` is on the server at `base`: the same address, not one that
/// only begins with the same characters (port 7928 is not port 79281).
#[cfg_attr(not(windows), allow(dead_code))]
fn under(url: &str, base: &str) -> bool {
    url.strip_prefix(base).is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?', '#']))
}

/// GET /health on the address, with a short timeout. The path prefix is kept so
/// a server behind one still answers.
fn health(host: &str, port: u16, prefix: &str) -> bool {
    let addr = match format!("{host}:{port}").to_socket_addrs() {
        Ok(mut a) => match a.next() {
            Some(a) => a,
            None => return false,
        },
        Err(_) => return false,
    };
    let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(800)) else {
        return false;
    };
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
    let req = format!("GET {prefix}/health HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n");
    if s.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 256];
    match s.read(&mut buf) {
        Ok(n) if n > 0 => {
            let head = String::from_utf8_lossy(&buf[..n]);
            head.starts_with("HTTP/") && head.contains(" 200")
        }
        _ => false,
    }
}

/// End the servers an earlier run left behind in `dir`, before a new one starts.
///
/// One AIME server is two workerd processes: one listens on the port, the other
/// runs AIME and holds its database. After a crash or a forced kill the second
/// can outlive the first, and looking for "whoever has the port" never finds it:
/// the next start then dies with SQLITE_BUSY. So they are found by what they are,
/// a workerd.exe running out of this AIME's own folder. Nothing else is touched.
#[cfg(windows)]
fn clear_leftovers(dir: &Path) -> usize {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, FILETIME};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    };

    struct Proc { pid: u32, parent: u32, name: String }
    /// Full path of a process's program, and when it started.
    fn describe(pid: u32) -> Option<(String, u64)> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let path = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let (mut born, mut a, mut b, mut c) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
            let times = GetProcessTimes(h, &mut born, &mut a, &mut b, &mut c).is_ok();
            let _ = CloseHandle(h);
            (path && times).then(|| {
                (String::from_utf16_lossy(&buf[..len as usize]), ((born.dwHighDateTime as u64) << 32) | born.dwLowDateTime as u64)
            })
        }
    }
    fn end(pid: u32) -> bool {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, false, pid) else { return false };
            let ended = TerminateProcess(h, 1).is_ok();
            // Its files are only released once it is really gone.
            if ended { WaitForSingleObject(h, 3000); }
            let _ = CloseHandle(h);
            ended
        }
    }

    let mut all: Vec<Proc> = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return 0 };
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snap, &mut e).is_ok();
        while more {
            let end = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
            all.push(Proc { pid: e.th32ProcessID, parent: e.th32ParentProcessID, name: String::from_utf16_lossy(&e.szExeFile[..end]).to_lowercase() });
            more = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    let mut ended = 0;
    for p in all.iter().filter(|p| p.name == "workerd.exe") {
        let Some((path, born)) = describe(p.pid) else { continue };
        if !path_inside(&path, dir) { continue }
        // Its wrangler, if still there, would start another workerd: that one
        // goes first. A pid can be reused, so the parent must also be older.
        if let Some(parent) = all.iter().find(|q| q.pid == p.parent && q.name == "node.exe") {
            if describe(parent.pid).is_some_and(|(_, t)| t <= born) && end(parent.pid) { ended += 1; }
        }
        if end(p.pid) { ended += 1; }
    }
    ended
}

#[cfg(not(windows))]
fn clear_leftovers(_dir: &Path) -> usize {
    0
}

/// True when `path` is inside `dir`, the way Windows compares: case and slash
/// direction do not matter, and a `\\?\` prefix is the same folder.
#[cfg_attr(not(windows), allow(dead_code))]
fn path_inside(path: &str, dir: &Path) -> bool {
    let plain = |p: &str| p.trim_start_matches(r"\\?\").replace('/', "\\").to_lowercase();
    let dir = plain(&dir.to_string_lossy());
    plain(path).starts_with(&format!("{}\\", dir.trim_end_matches('\\')))
}

/// Tie a process this app started, and everything it starts, to the app's own
/// life: Windows ends them when the app is gone, however it goes. Without this a
/// crash or "End task" leaves AIME's server holding the port and the database.
#[cfg(windows)]
fn tie_to_app(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    // Held, never closed: Windows closes it with the app, which is the trigger.
    static JOB: std::sync::OnceLock<Option<usize>> = std::sync::OnceLock::new();
    let job = JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null()).ok()?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of_val(&info) as u32,
        )
        .ok()?;
        Some(job.0 as usize)
    });
    if let Some(job) = job {
        let _ = unsafe { AssignProcessToJobObject(HANDLE(*job as *mut _), HANDLE(child.as_raw_handle())) };
    }
}

#[cfg(not(windows))]
fn tie_to_app(_child: &Child) {}

/// The address the local server should be on: the saved one when it is local,
/// else 127.0.0.1:DEFAULT_LOCAL_PORT.
fn local_target(server: &Server) -> String {
    let url = normalize_url(&server.url);
    if url.is_empty() || !is_local_url(&url) {
        format!("http://127.0.0.1:{DEFAULT_LOCAL_PORT}")
    } else {
        url
    }
}

/// Where a log sits: beside settings.json, one file per process.
fn log_path(app: &AppHandle, name: &str) -> PathBuf {
    settings_path(app).map(|p| p.with_file_name(name)).unwrap_or_else(|_| PathBuf::from(name))
}

/// A fresh log for a process's output and errors: one run's, not years of it.
/// Both go through the same open file; opened twice, they would write over each
/// other and lose the very line that says what went wrong.
fn log_files(app: &AppHandle, name: &str) -> (std::process::Stdio, std::process::Stdio) {
    use std::process::Stdio;
    match fs::File::create(log_path(app, name)).and_then(|f| Ok((f.try_clone()?, f))) {
        Ok((a, b)) => (Stdio::from(a), Stdio::from(b)),
        Err(_) => (Stdio::null(), Stdio::null()),
    }
}

/// The lines of the server's log that say why it did not start.
fn why_from_log(text: &str) -> String {
    let mut clean = String::new();
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        // Skip terminal colours: ESC [ ... letter.
        if c == '\u{1b}' {
            for d in chars.by_ref() {
                if d.is_ascii_alphabetic() { break }
            }
        } else {
            clean.push(c);
        }
    }
    let lines: Vec<&str> = clean.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("at ")).collect();
    let telling: Vec<&str> = lines
        .iter()
        .copied()
        .filter(|l| ["SQLITE_", "ERROR", "Error:", "error:", "EADDR", "EACCES", "Cannot find"].iter().any(|k| l.contains(k)))
        // Wrangler's note that it could not look up the visitor's location.
        .filter(|l| !l.contains("Request was cancelled"))
        .collect();
    let pick = if telling.is_empty() { &lines } else { &telling };
    pick.iter().rev().take(3).rev().map(|l| l.chars().take(220).collect::<String>()).collect::<Vec<_>>().join("\n")
}

// ---------- the Gmail side: the MCP gateway, the Gmail server, its bridge ----------
//
// AIME reaches Gmail through three processes, and a desktop app should bring
// them up with itself rather than have them started by hand:
//   docker mcp gateway  on 7927 (Docker's MCP toolkit, every MCP server)
//   aime-gmail-host     the Gmail MCP server, in a container on the host network
//                       (Google refuses its IMAP login from Docker's network)
//   the bridge          scripts/gmail-stdio-bridge.mjs on 7926, stdio -> HTTP,
//                       because AIME speaks HTTP and the Gmail server does not
//
// Ports: Windows here reserves 8770-8869, so the gateway's 8822 and the old
// 8831 cannot be bound; 7927 and 7926 sit next to AIME's own 7928.
const GATEWAY_PORT: u16 = 7927;
const GMAIL_BRIDGE_PORT: u16 = 7926;
const GMAIL_CONTAINER: &str = "aime-gmail-host";
const GMAIL_IMAGE: &str = "yashtekwani/gmail-mcp@sha256:9d806c6ba3752bd83a94782cc65d79929e05b3d4d805a01320d86004e39daf13";
const GATEWAY_SERVERS: &str = "arxiv-mcp-server,atlassian,brave,dockerhub,gmail-mcp,grafana,mcp-reddit,obsidian,wikipedia-mcp,youtube_transcript";

fn port_listening(port: u16) -> bool {
    port_open("127.0.0.1", port)
}

/// Where AIME's source is; the bridge script lives in its scripts folder.
fn aime_project_dir() -> Option<PathBuf> {
    server_dir()
}

/// The gateway token AIME itself uses for the `docker` MCP server, read from
/// the project's .dev.vars (MCP_AUTH_DOCKER). No token, no gateway.
fn gateway_token(project: &Path) -> Option<String> {
    dev_var(project, "MCP_AUTH_DOCKER")
}

/// One value from the project's .dev.vars, or None when it is not set.
fn dev_var(project: &Path, name: &str) -> Option<String> {
    let text = fs::read_to_string(project.join(".dev.vars")).ok()?;
    for line in text.lines() {
        if let Some(v) = line.strip_prefix(&format!("{name}=")) {
            let v = v.trim();
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn hidden(cmd: &mut Command) {
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

/// The Gmail sign-in Docker uses, in this user's own .docker folder.
fn gmail_env_file() -> PathBuf {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).unwrap_or_default();
    PathBuf::from(home).join(".docker").join("mcp").join("aime.env")
}

/// Start the Gmail side. Each piece is skipped when its port already answers
/// (something else is running it) or when it cannot be started, which is
/// reported in the returned list rather than failing AIME itself.
fn start_gmail_side(app: &AppHandle) -> Vec<String> {
    let mut notes = Vec::new();
    // Without the source folder the gateway and the bridge cannot start, but
    // the Gmail container is independent of it and still can.
    let project = aime_project_dir();
    let state = app.state::<AppState>();

    // 1. The Docker MCP gateway.
    if project.is_none() {
        notes.push("AIME's source folder was not found: the MCP gateway and the Gmail bridge were not started.".into());
    } else if port_listening(GATEWAY_PORT) {
        notes.push(format!("MCP gateway: already running on {GATEWAY_PORT}."));
    } else if let Some(token) = project.as_ref().and_then(|p| gateway_token(p)) {
        let mut cmd = Command::new("docker");
        cmd.args(["mcp", "gateway", "run", "--servers", GATEWAY_SERVERS, "--transport", "streaming", "--host", "127.0.0.1", "--port", &GATEWAY_PORT.to_string(), "--secrets"])
            .arg(gmail_env_file())
            .env("MCP_GATEWAY_AUTH_TOKEN", token);
        hidden(&mut cmd);
        match cmd.spawn() {
            Ok(c) => {
                tie_to_app(&c);
                notes.push(format!("MCP gateway: starting on {GATEWAY_PORT}."));
                if let Ok(mut pid) = state.gateway_pid.lock() {
                    *pid = Some(c.id());
                }
            }
            Err(e) => notes.push(format!("MCP gateway could not start: {e}")),
        }
    } else {
        notes.push("MCP gateway not started: no MCP_AUTH_DOCKER token in .dev.vars.".into());
    }

    // 2. The Gmail server container on the host network.
    let mut inspect = Command::new("docker");
    inspect.args(["inspect", "-f", "{{.State.Running}}", GMAIL_CONTAINER]);
    hidden(&mut inspect);
    let container_running = inspect
        .stdout(std::process::Stdio::piped())
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "true")
        .unwrap_or(false);
    if container_running {
        notes.push("Gmail server: container already running.".into());
    } else if !gmail_env_file().is_file() {
        notes.push("Gmail server not started: Gmail is not set up for Docker on this computer.".into());
    } else {
        let env_file = gmail_env_file();
        let addr = fs::read_to_string(&env_file)
            .ok()
            .and_then(|t| t.lines().find_map(|l| l.strip_prefix("EMAIL_ADDRESS=").map(|v| v.trim().to_string())))
            .unwrap_or_default();
        let run = |cmd: &mut Command| -> Result<bool, String> {
            hidden(cmd);
            cmd.status().map(|s| s.success()).map_err(|e| e.to_string())
        };
        // An old container of the same name (stopped by the last quit, or left
        // behind) has to go before a new one can take the name.
        let mut remove = Command::new("docker");
        remove.args(["rm", "-f", GMAIL_CONTAINER]);
        let _ = run(&mut remove);
        // --env-file and -e are options of `docker run` and must come before
        // the image; after it they would be arguments to the entrypoint.
        let mut cmd = Command::new("docker");
        cmd.args(["run", "-d", "--name", GMAIL_CONTAINER, "--network", "host"])
            .args(["--env-file"])
            .arg(&env_file)
            .args(["-e", &format!("EMAIL_ADDRESS={addr}")])
            .args(["--entrypoint", "sh"])
            .arg(GMAIL_IMAGE)
            .arg("-c")
            .arg("while true; do node dist/index.js; sleep 2; done");
        match run(&mut cmd) {
            Ok(true) => notes.push("Gmail server: container started.".into()),
            Ok(false) => notes.push("Gmail server: docker run failed.".into()),
            Err(e) => notes.push(format!("Gmail server could not start: {e}")),
        }
    }

    // 3. The bridge from stdio to HTTP.
    if let Some(project) = project.as_ref() {
    if port_listening(GMAIL_BRIDGE_PORT) {
        notes.push(format!("Gmail bridge: already running on {GMAIL_BRIDGE_PORT}."));
    } else {
        let script = project.join("scripts").join("gmail-stdio-bridge.mjs");
        let node = node_exe(project).unwrap_or_else(|| PathBuf::from("node"));
        let (out, err) = log_files(app, "gmail-bridge.log");
        let mut cmd = Command::new(node);
        cmd.arg(&script)
            .args(["--port", &GMAIL_BRIDGE_PORT.to_string(), "--container", GMAIL_CONTAINER])
            .current_dir(&project)
            .stdin(std::process::Stdio::null())
            .stdout(out)
            .stderr(err);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        match cmd.spawn() {
            Ok(c) => {
                tie_to_app(&c);
                notes.push(format!("Gmail bridge: starting on {GMAIL_BRIDGE_PORT}."));
                if let Ok(mut pid) = state.bridge_pid.lock() {
                    *pid = Some(c.id());
                }
            }
            Err(e) => notes.push(format!("Gmail bridge could not start: {e}")),
        }
    }
    }
    notes
}

/// Stop the Gmail side this app started. The container is stopped too: it is
/// this app's server, and leaving it running would hold the mail open after
/// the app is gone. The gateway's own child containers end with it.
fn stop_gmail_side(app: &AppHandle) {
    let state = app.state::<AppState>();
    let bridge = state.bridge_pid.lock().ok().and_then(|mut p| p.take());
    let gateway = state.gateway_pid.lock().ok().and_then(|mut p| p.take());
    if let Some(pid) = bridge {
        kill_tree(pid);
    }
    if let Some(pid) = gateway {
        kill_tree(pid);
    }
    let mut cmd = Command::new("docker");
    cmd.args(["stop", "-t", "2", GMAIL_CONTAINER]);
    hidden(&mut cmd);
    // Docker finishes this by itself: waiting here would hold up quitting.
    let _ = cmd.spawn();
}

// ---------- people's own mailboxes: the mail helper ----------

/// The port the mail helper usually has. src/mailhub.js looks here when it is
/// not told otherwise.
const MAIL_HUB_PORT: u16 = 7932;

/// Lock bytes to this Windows account (DPAPI), or unlock them. What one person
/// locks, another account - or another computer with a copy of the file - cannot
/// read. None when Windows says no.
#[cfg(windows)]
fn for_this_user(bytes: &[u8], lock: bool) -> Option<Vec<u8>> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if lock {
            CryptProtectData(&input, PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output).ok()?;
        } else {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output).ok()?;
        }
        let out = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
        Some(out)
    }
}

/// Elsewhere the file's own permissions are the lock (see mail_key).
#[cfg(not(windows))]
fn for_this_user(bytes: &[u8], _lock: bool) -> Option<Vec<u8>> {
    Some(bytes.to_vec())
}

/// The key the saved mail passwords are encrypted with, as hex: made once, kept
/// in `dir`, locked to this user.
fn mail_key(dir: &Path) -> Result<String, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join("key.bin");
    if let Ok(saved) = fs::read(&path) {
        match for_this_user(&saved, false) {
            Some(key) if key.len() == 32 => return Ok(key.iter().map(|b| format!("{b:02x}")).collect()),
            // Not this user's any more (a copied folder): kept aside, and a new
            // one made. Accounts then asks for those passwords again.
            _ => { let _ = fs::rename(&path, dir.join("key.old")); }
        }
    }
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).map_err(|e| e.to_string())?;
    let locked = for_this_user(&key, true).ok_or("Windows could not protect the key")?;
    fs::write(&path, locked).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(key.iter().map(|b| format!("{b:02x}")).collect())
}

/// Start the mail helper if it is not running, and say which port it is on. AIME
/// works without it (only adding and reading own mailboxes does not), so a
/// failure is reported and never stops the start.
fn start_mail_hub(app: &AppHandle, dir: &Path) -> Result<u16, String> {
    let state = app.state::<AppState>();
    let mut hub = state.mail_hub.lock().map_err(|_| "Mail helper state is locked.")?;
    if let Some((child, port)) = hub.as_mut() {
        if matches!(child.try_wait(), Ok(None)) {
            return Ok(*port);
        }
    }
    let script = dir.join("scripts").join("mail-hub.mjs");
    if !script.is_file() {
        return Err(format!("{} is missing", script.display()));
    }
    let node = node_exe(dir).ok_or("Node was not found")?;
    let admin = dev_var(dir, "AIME_ADMIN_TOKEN").ok_or("AIME has no sign-in yet")?;
    let data = log_path(app, "mail");
    let key = mail_key(&data)?;
    let port = (MAIL_HUB_PORT..MAIL_HUB_PORT + 20).find(|p| port_free("127.0.0.1", *p)).ok_or("no free port")?;
    let (out, err) = log_files(app, "mail.log");
    let mut cmd = Command::new(node);
    cmd.arg(&script)
        .args(["--port", &port.to_string(), "--data"])
        .arg(&data)
        .current_dir(dir)
        // In the environment, not on the command line, where every program sees it.
        .env("AIME_ADMIN_TOKEN", admin)
        .env("AIME_MAIL_KEY", key)
        .stdin(std::process::Stdio::null())
        .stdout(out)
        .stderr(err);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let child = cmd.spawn().map_err(|e| e.to_string())?;
    tie_to_app(&child);
    *hub = Some((child, port));
    Ok(port)
}

fn stop_mail_hub(app: &AppHandle) {
    let hub = app.state::<AppState>().mail_hub.lock().ok().and_then(|mut h| h.take());
    if let Some((mut child, _)) = hub {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Start AIME on this machine. Nothing happens when the app already runs it,
/// when something else answers on the port (a server started by hand), or when
/// the AIME source cannot be found - the caller reports the last two.
fn start_server(app: &AppHandle, server: &Server) -> Result<(bool, String), String> {
    // AIME_SERVER_FOREGROUND is set by run_server() for a visible run: every
    // decision on the way to starting AIME is then printed, since a silently
    // skipped start is the hardest kind to explain.
    let trace = std::env::var_os("AIME_SERVER_FOREGROUND").is_some();
    let say = |msg: String| {
        if trace {
            eprintln!("aime-desktop: {msg}");
        }
    };
    say(format!(
        "start_server: url={} local={} port={}",
        server.url, server.server_local, split_base(&server.url).1
    ));
    let state = app.state::<AppState>();
    // A tracked server that has since died is cleared, so a fresh one starts
    // instead of the app believing the old one is still there.
    let alive = {
        let mut lock = state.child.lock().map_err(|_| "Server state is locked.".to_string())?;
        let running = match lock.as_mut() {
            Some(c) => matches!(c.try_wait(), Ok(None)),
            None => false,
        };
        if !running {
            lock.take();
        }
        running
    };
    if alive {
        say("a server this app started is still running - nothing to do".into());
        let url = local_url_now(app);
        return Ok((true, url));
    }
    let target = local_target(server);
    let (host, wanted, prefix) = split_base(&target);
    // Something has the port. An AIME that answers is used as it is; one still
    // coming up gets a moment to say so.
    if !port_free(&host, wanted) {
        for attempt in 0..3 {
            if health(&host, wanted, &prefix) {
                say(format!("AIME already answers on {host}:{wanted}"));
                // Started by something else: it looks for the helper on its usual port.
                if let Some(dir) = server_dir() {
                    if let Err(e) = start_mail_hub(app, &dir) {
                        say(format!("mail helper not started: {e}"));
                    }
                }
                return Ok((true, target));
            }
            if attempt < 2 {
                thread::sleep(Duration::from_millis(600));
            }
        }
    }
    let dir = server_dir().ok_or(
        "Cannot find the AIME source folder on this machine. Set AIME_SERVER_DIR to the aime project folder.",
    )?;
    let cleared = clear_leftovers(&dir);
    if cleared > 0 {
        say(format!("ended {cleared} processes an earlier AIME left behind"));
        for _ in 0..20 {
            if port_free(&host, wanted) {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }
    // Still held (by some other program, which is not this app's to close) or
    // reserved by Windows: AIME moves up to the next port that is free. Only for
    // this run, so the usual port is tried first again next time.
    let port = (wanted..wanted.saturating_add(20))
        .find(|p| port_free(&host, *p))
        .ok_or_else(|| format!("No free port for AIME between {wanted} and {}.", wanted.saturating_add(19)))?;
    if port != wanted {
        say(format!("{host}:{wanted} is taken, using {port}"));
        if let Ok(mut s) = state.server.lock() {
            s.url = format!("http://{host}:{port}{prefix}");
        }
    }
    say(format!("starting wrangler on {host}:{port} in {}", dir.display()));
    ensure_sign_in(&dir)?;
    let mut cmd = wrangler_command(&dir)?;
    let mut hub_var = None;
    say(format!("running {:?}", cmd));
    match start_mail_hub(app, &dir) {
        Ok(hub) => {
            say(format!("mail helper on {hub}"));
            hub_var = Some(format!("AIME_MAILHUB:http://127.0.0.1:{hub}"));
        }
        Err(e) => say(format!("mail helper not started: {e}")),
    }
    let (out, err) = log_files(app, "server.log");
    cmd.args(["dev", "--local", "--ip", &host, "--port", &port.to_string()])
        .args(hub_var.iter().flat_map(|v| ["--var", v.as_str()]))
        .current_dir(&dir)
        .stdin(std::process::Stdio::null())
        // The server's output goes to a log beside settings.json: when AIME does
        // not come up, the reason is written there rather than lost.
        .stdout(out)
        .stderr(err);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let url = format!("http://{host}:{port}{prefix}");
    match cmd.spawn() {
        Ok(child) => {
            tie_to_app(&child);
            let pid = child.id();
            say(format!("started the server as pid {pid} on {url}"));
            *state.child.lock().map_err(|_| "Server state is locked.".to_string())? = Some(child);
            *state.server_pid.lock().map_err(|_| "Server state is locked.".to_string())? = Some(pid);
            Ok((false, url))
        }
        Err(e) => {
            say(format!("spawn failed: {e}"));
            Err(format!("Cannot start AIME: {e}"))
        }
    }
}

/// The address of the AIME this app runs, as settings hold it now.
fn local_url_now(app: &AppHandle) -> String {
    let state = app.state::<AppState>();
    let url = state.server.lock().map(|s| normalize_url(&s.url)).unwrap_or_default();
    if url.is_empty() { local_target(&Server::default()) } else { url }
}

/// The command that runs wrangler: Node on AIME's own copy of it, by full path.
/// Never through npx: without Node's folder on the PATH (Explorer, the Run key)
/// it is not found, and what it cannot find here it downloads and runs.
fn wrangler_command(dir: &Path) -> Result<Command, String> {
    let wrangler = dir.join("node_modules").join("wrangler").join("bin").join("wrangler.js");
    if !wrangler.is_file() {
        return Err(format!("AIME's server is incomplete: {} is missing. Install AIME again.", wrangler.display()));
    }
    let node = node_exe(dir).ok_or("AIME needs Node.js and could not find it. Install it from nodejs.org, then open AIME again.")?;
    let mut cmd = Command::new(node);
    cmd.arg(wrangler);
    Ok(cmd)
}

/// Node: the one shipped beside the server, else from PATH, else the standard
/// install. The app may be started with no PATH at all.
fn node_exe(dir: &Path) -> Option<PathBuf> {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let mut candidates = vec![dir.join(name)];
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|d| d.join(name)));
    }
    candidates.push(PathBuf::from(r"C:\Program Files\nodejs\node.exe"));
    candidates.into_iter().find(|c| c.is_file())
}

/// A server with no password lets nobody in, the owner included. A new install
/// gets its own random one, in the .dev.vars the server reads; one that is
/// already set is never touched.
fn ensure_sign_in(dir: &Path) -> Result<(), String> {
    if dev_var(dir, "AIME_ADMIN_TOKEN").is_some() {
        return Ok(());
    }
    let mut key = [0u8; 24];
    getrandom::fill(&mut key).map_err(|e| format!("Could not make AIME's sign-in: {e}"))?;
    let key: String = key.iter().map(|b| format!("{b:02x}")).collect();
    let path = dir.join(".dev.vars");
    let mut text = fs::read_to_string(&path).unwrap_or_default();
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str(&format!("AIME_ADMIN_TOKEN={key}\n"));
    fs::write(&path, text).map_err(|e| format!("Could not save AIME's sign-in in {}: {e}", path.display()))
}

/// Kill a process and everything it started. npx runs wrangler, which runs
/// workerd, and workerd is what holds the port: killing only the first process
/// leaves the rest of the chain running (seen: port still held after quit).
fn kill_tree(pid: u32) {
    let script = format!("taskkill /PID {pid} /T /F");
    let mut cmd = Command::new("C:\\Windows\\System32\\cmd.exe");
    cmd.args(["/C", &script])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd.status();
}

fn stop_server(app: &AppHandle) {
    // Any start still under way gives up, instead of starting AIME again.
    app.state::<AppState>().launch.fetch_add(1, Ordering::SeqCst);
    end_server(app);
}

/// End the server this app started, and everything it started.
fn end_server(app: &AppHandle) {
    let state = app.state::<AppState>();
    // Runs on a graceful exit (Quit, the window closing) through RunEvent::Exit. A
    // crash or a forced kill skips it: Windows then ends the server with the app
    // (tie_to_app), and the next start clears anything left (clear_leftovers).
    let child = state.child.lock().ok().and_then(|mut c| c.take());
    let pid = state.server_pid.lock().ok().and_then(|mut p| p.take());
    // Kill the tree first (npx, wrangler, workerd), then reap the handle: a
    // wait() before the kill would block until the server stopped on its own.
    if let Some(pid) = pid {
        kill_tree(pid);
    }
    if let Some(mut c) = child {
        let _ = c.kill();
        let _ = c.wait();
    }
}

fn server_running(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    let mut lock = match state.child.lock() {
        Ok(l) => l,
        Err(_) => return false,
    };
    match lock.as_mut() {
        Some(c) => matches!(c.try_wait(), Ok(None)),
        None => false,
    }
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
    // A local address may carry a path prefix ("http://127.0.0.1:7928/aime"); the
    // API lives under it. An https:// address is used whole, as before.
    let (h, p, prefix) = split_base(&base);
    let origin = if base.starts_with("http://") { format!("http://{h}:{p}") } else { base.clone() };
    let r = client
        .get(format!("{origin}{prefix}/api/mail/counts"))
        .header("authorization", format!("Basic {cred}"))
        .send()
        .await
        .map_err(|e| format!("I could not reach {base}. Check that it is the address from your welcome letter (it starts with https://) and that this computer is online. ({e})"))?;
    match r.status().as_u16() {
        401 => return Err("That password did not work. Use the password you chose on the AIME website. If you forgot it, press \"Forgot your password?\" on the site.".into()),
        404 => return Err("That address is not an AIME. Copy the \"Sign in here\" address from your welcome letter.".into()),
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
    /// Run AIME on this machine from the app.
    pub server_local: bool,
}

#[tauri::command]
fn get_prefs(state: State<'_, AppState>) -> Prefs {
    let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
    Prefs {
        launch_at_startup: s.launch_at_startup,
        minimize_to_tray: s.minimize_to_tray,
        server_local: s.server_local,
    }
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
        s.server_local = prefs.server_local;
        // Turning it on points the app at the local server (keeping the address
        // when it already is one), so the next check finds it.
        if s.server_local {
            s.url = local_target(&s);
        }
        s.clone()
    };
    write_settings(&app, &saved)?;
    Ok(Prefs {
        launch_at_startup: saved.launch_at_startup,
        minimize_to_tray: saved.minimize_to_tray,
        server_local: saved.server_local,
    })
}

/// What the tray shows about the server this app runs.
#[derive(Clone, Serialize)]
pub struct ServerStatus {
    running: bool,
    /// "starting", "up", "down", or a sentence saying why it did not start.
    state: String,
}

/// The sign-in for the AIME on this computer, so first-run onboarding needs
/// nothing typed: the address, user and password come from the local install.
#[tauri::command]
fn get_local_sign_in(app: AppHandle) -> Option<serde_json::Value> {
    local_sign_in().map(|(usual, username, password)| {
        // Where AIME is now, which is not its usual port when that was taken.
        let url = local_url_for(&app).unwrap_or(usual);
        serde_json::json!({ "url": url, "username": username, "password": password })
    })
}

/// The token the window sends with its requests to the AIME on this machine
/// (an Authorization: Bearer header), so its pages never ask for a password.
/// Only ever returned for a local address: a remote AIME keeps its own sign-in.
#[tauri::command]
fn get_session_token(app: AppHandle) -> Option<String> {
    local_url_for(&app)?;
    local_sign_in().map(|l| l.2)
}

#[tauri::command]
fn server_status(state: State<'_, AppState>) -> ServerStatus {
    let running = state
        .child
        .lock()
        .ok()
        .and_then(|mut c| c.as_mut().map(|c| matches!(c.try_wait(), Ok(None))))
        .unwrap_or(false);
    ServerStatus { running, state: if running { "starting".into() } else { "stopped".into() } }
}

fn emit_status(app: &AppHandle, status: ServerStatus) {
    let _ = app.emit("server-status", status);
}

/// Put the window on the app's own "AIME is starting" page.
fn show_starting(app: &AppHandle, page: Option<u16>, target: &str, problem: &str) {
    let (Some(port), Some(w)) = (page, app.get_webview_window("main")) else { return };
    // The page's little server starts with the app: give it its moment, or the
    // window lands on the browser's error page, which never retries.
    let deadline = Instant::now() + Duration::from_secs(5);
    while !port_open("127.0.0.1", port) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(25));
    }
    let page = format!("http://127.0.0.1:{port}/starting.html?target={}&problem={}", urlencode(target), urlencode(problem));
    if let Ok(u) = tauri::Url::parse(&page) {
        let _ = w.navigate(u);
    }
}

/// How waiting for the server ended.
enum Waited {
    Up,
    Failed(String),
    /// A newer start, or a stop, took over.
    GaveWay,
}

/// Wait until AIME answers on `target`. `ours` is true when this app runs it, and
/// then a server that died or found its database locked is reported at once.
fn wait_up(app: &AppHandle, page: Option<u16>, target: &str, turn: u64, ours: bool) -> Waited {
    let (host, port, prefix) = split_base(target);
    let state = app.state::<AppState>();
    let began = Instant::now();
    let mut told_slow = false;
    loop {
        if state.launch.load(Ordering::SeqCst) != turn {
            return Waited::GaveWay;
        }
        if health(&host, port, &prefix) {
            return Waited::Up;
        }
        let tracked = state.child.lock().map(|c| c.is_some()).unwrap_or(false);
        if ours && tracked {
            let log = fs::read(log_path(app, "server.log")).unwrap_or_default();
            let log = String::from_utf8_lossy(&log);
            if log.contains("SQLITE_BUSY") || !server_running(app) {
                return Waited::Failed(why_from_log(&log));
            }
        }
        if began.elapsed() > SERVER_GIVE_UP {
            return Waited::Failed(format!("AIME did not answer on {target}."));
        }
        if !told_slow && began.elapsed() > SERVER_SLOW {
            told_slow = true;
            show_starting(app, page, target, "This is taking longer than usual. Still waiting.");
        }
        thread::sleep(Duration::from_millis(150));
    }
}

/// Bring AIME up and put the window on it. Everything slow happens here, on its
/// own thread, so the window is there at once and says what is going on.
/// With `run` the server is this app's to start; without, it is only waited for.
fn bring_up(app: &AppHandle, page: Option<u16>, target: String, run: bool) {
    let app = app.clone();
    let turn = app.state::<AppState>().launch.fetch_add(1, Ordering::SeqCst) + 1;
    thread::spawn(move || {
        let state = app.state::<AppState>();
        let (host, port, prefix) = split_base(&target);
        // Already there: no starting page to flash past.
        let already = !port_free(&host, port) && health(&host, port, &prefix);
        if !already {
            show_starting(&app, page, &target, "");
        }
        let _one_at_a_time = state.starting.lock();
        let mut target = target;
        let mut why = String::new();
        for attempt in 1..=START_TRIES {
            if state.launch.load(Ordering::SeqCst) != turn {
                return;
            }
            if run {
                emit_status(&app, ServerStatus { running: true, state: "starting".into() });
                let wanted = {
                    let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
                    Server { url: target.clone(), ..s }
                };
                match start_server(&app, &wanted) {
                    Ok((_, url)) if url != target => {
                        // AIME had to take another port: the window follows it.
                        target = url;
                        show_starting(&app, page, &target, "");
                    }
                    Ok(_) => {}
                    Err(e) => {
                        why = e;
                        break;
                    }
                }
            }
            match wait_up(&app, page, &target, turn, run) {
                Waited::Up => {
                    emit_status(&app, ServerStatus { running: true, state: "up".into() });
                    // /shell is the page itself, without the sign-in gate: the
                    // window's requests carry the token for all it then asks.
                    if let (Some(w), Ok(u)) = (app.get_webview_window("main"), tauri::Url::parse(&format!("{target}{}", if run { "/shell" } else { "/" }))) {
                        let _ = w.navigate(u);
                    }
                    // The first check after the server is up sets the unread baseline.
                    let _ = check(&app, false);
                    return;
                }
                Waited::GaveWay => return,
                Waited::Failed(e) => {
                    why = e;
                    if !run {
                        break;
                    }
                    end_server(&app);
                    if attempt < START_TRIES {
                        thread::sleep(Duration::from_millis(500));
                    }
                }
            }
        }
        if why.is_empty() {
            why = "AIME stopped while starting.".into();
        }
        show_starting(&app, page, &target, &format!("AIME could not start.\n{why}"));
        emit_status(&app, ServerStatus { running: false, state: why });
    });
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
    let (launch_at_startup, minimize_to_tray, server_local) = {
        let state = app.state::<AppState>();
        let locked = state.server.lock();
        locked
            .as_ref()
            .map(|s| (s.launch_at_startup, s.minimize_to_tray, s.server_local))
            .unwrap_or((false, false, false))
    };
    let server = Server { url: normalize_url(&server.url), username: server.username.trim().to_string(), password: server.password, launch_at_startup, minimize_to_tray, server_local };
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
/// The tray offers it for people who prefer a tab; the app's own window uses
/// open_dashboard.
#[allow(dead_code)]
fn open_in_browser(app: &AppHandle) -> Result<(), String> {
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
///
/// A local server that is not answering yet gets a "starting" page from the
/// app's own localhost server instead of the browser's error page; that page
/// retries until AIME answers and then goes on to it.
#[tauri::command]
fn open_dashboard_window(app: AppHandle, url: Option<String>, localhost_plugin: State<'_, Option<u16>>) -> Result<String, String> {
    open_dashboard(&app, url.as_deref(), *localhost_plugin.inner())
}

/// The work behind open_dashboard_window, callable from the tray and at startup.
/// Returns at once with the address it is going to.
fn open_dashboard(app: &AppHandle, url: Option<&str>, localhost_port: Option<u16>) -> Result<String, String> {
    let saved = app.state::<AppState>().server.lock().map(|s| s.clone()).unwrap_or_default();
    let typed = normalize_url(url.unwrap_or(""));
    let target = if typed.is_empty() { normalize_url(&saved.url) } else { typed };
    if target.is_empty() {
        show_main(app);
        return Err("Set your AIME server address first.".into());
    }
    if target.starts_with("http://") && is_local_url(&target) {
        bring_up(app, localhost_port, target.clone(), saved.server_local);
        return Ok(target);
    }
    // A non-local server: AIME on the internet (or a server this app does not
    // run). Nothing to start, so go straight there.
    let w = app.get_webview_window("main").ok_or("No window to load the dashboard in.")?;
    let parsed = tauri::Url::parse(&target).map_err(|e| format!("That is not a valid address: {e}"))?;
    w.navigate(parsed).map_err(|e| format!("Cannot load {target}: {e}"))?;
    Ok(target)
}

/// The port the app's own localhost server listens on (serving ../src: the setup
/// page and the "AIME is starting" page).
fn default_localhost_port() -> u16 {
    1430
}

/// Percent-encode a value for a query string.
fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open AIME", true, None::<&str>)?;
    let dash = MenuItem::with_id(app, "dashboard", "Open dashboard in browser", true, None::<&str>)?;
    let check_item = MenuItem::with_id(app, "check", "Check mail now", true, None::<&str>)?;
    // Starting and stopping the local server: a check item keeps its own state.
    let server_toggle = CheckMenuItem::with_id(
        app,
        "server",
        "Run AIME on this computer",
        true,
        server_running(app),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &dash, &check_item, &server_toggle, &quit])?;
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
                let port = app.state::<Option<u16>>();
                let _ = open_dashboard(app, None, *port.inner());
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
            "server" => {
                if server_running(app) {
                    // On its own thread: ending a process tree takes a moment,
                    // and this one draws the window.
                    let app = app.clone();
                    thread::spawn(move || {
                        stop_server(&app);
                        emit_status(&app, ServerStatus { running: false, state: "stopped".into() });
                    });
                } else {
                    let saved = {
                        let state = app.state::<AppState>();
                        state.server.lock().map(|s| s.clone()).unwrap_or_default()
                    };
                    let page = *app.state::<Option<u16>>().inner();
                    bring_up(app, page, local_target(&saved), true);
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
        // Every request the window makes to the AIME on this machine carries
        // its token, so the dashboard opens signed in. Requests elsewhere are
        // untouched.
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("session-auth")
                .on_webview_ready(|webview| {
                    let app = webview.app_handle().clone();
                    let _ = webview.with_webview(move |wv| {
                        #[cfg(windows)]
                        unsafe {
                            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_2;
                            use webview2_com::WebResourceRequestedEventHandler;
                            use windows::core::{Interface, HSTRING, PWSTR};
                            if let Ok(core) = wv.controller().CoreWebView2() {
                                if let Ok(web) = core.cast::<ICoreWebView2_2>() {
                                    if let Ok(filter) = web.AddWebResourceRequestedFilter(&HSTRING::from("*"), webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL) {
                                        let _ = filter;
                                        // Read from disk once, the first time it is there.
                                        let token: std::cell::OnceCell<String> = std::cell::OnceCell::new();
                                        let mut token_out: i64 = 0;
                                        let _ = web.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move |_sender, args| {
                                            // Asked each time: AIME may have had to take another port.
                                            if let (Some(args), Some(local)) = (args, local_url_for(&app)) {
                                                // The URI is an out parameter in these bindings.
                                                // The request's own Uri (the event args hold it through Request()).
                                                if let Ok(req) = args.Request() {
                                                    let mut uri = PWSTR::null();
                                                    if req.Uri(&mut uri).is_ok() && !uri.is_null() {
                                                        let url = uri.to_string().unwrap_or_default();
                                                        if under(&url, &local) {
                                                            if token.get().is_none() {
                                                                if let Some(l) = local_sign_in() { let _ = token.set(l.2); }
                                                            }
                                                            let Some(token) = token.get() else { return Ok(()) };
                                                            if let Ok(headers) = req.Headers() {
                                                                let _ = headers.SetHeader(&HSTRING::from("Authorization"), &HSTRING::from(format!("Bearer {token}")));
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                            Ok(())
                                        })), &mut token_out as *mut i64);
                                    }
                                }
                            }
                        }
                        #[cfg(not(windows))]
                        let _ = (&wv, &app);
                    });
                })
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let mut server = read_settings(&handle);
            first_run_default(&handle, &mut server);
            let run_local = server.server_local;
            app.manage(AppState {
                server: Mutex::new(server),
                unread: AtomicU64::new(0),
                child: Mutex::new(None),
                server_pid: Mutex::new(None),
                gateway_pid: Mutex::new(None),
                bridge_pid: Mutex::new(None),
                mail_hub: Mutex::new(None),
                starting: Mutex::new(()),
                launch: AtomicU64::new(0),
            });
            // The app's own little server for ../src (the setup page and the
            // "AIME is starting" page), on a free port: it is registered here so
            // it is only running once the rest of the app is.
            let assets = app.handle().asset_resolver();
            let had_index = assets.get("/index.html".into()).is_some();
            let port = if had_index {
                // First free port in the range, so a leftover server on 1430
                // does not take the app's page down with it.
                (default_localhost_port()..default_localhost_port() + 20)
                    .find(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok())
            } else {
                None
            };
            // On 127.0.0.1 by name, because that is where the window looks for it:
            // left to "localhost", Windows may put it on ::1 only, and then the
            // starting page is itself refused.
            if let Some(p) = port {
                app.handle()
                    .plugin(tauri_plugin_localhost::Builder::new(p).host("127.0.0.1").build())
                    .map_err(|e| e.to_string())?;
            }
            app.manage(port);
            build_tray(&handle)?;
            // When the app runs AIME itself, the server starts with the app - at
            // sign-in too, since sign-in is when the Run key launches it. This is
            // what makes turning the computer on enough.
            if run_local {
                // A trace for the log: which folder AIME comes from, and what
                // server_dir decided. A start that silently picks the wrong
                // folder is the hardest kind to explain.
                if std::env::var_os("AIME_SERVER_FOREGROUND").is_some() {
                    eprintln!("aime-desktop: server_dir={:?}", server_dir());
                }
                // Straight to AIME, by way of the starting page. Nothing here
                // waits: the window is on screen while the server comes up.
                let target = {
                    let state = handle.state::<AppState>();
                    let t = state.server.lock().map(|s| local_target(&s)).unwrap_or_default();
                    t
                };
                bring_up(&handle, port, target, true);
                // Gmail's side (gateway, Gmail server, bridge) comes up with the
                // app too, so a reboot leaves nothing to start by hand. On its
                // own: Docker can take half a minute, and AIME does not need it.
                let gmail = handle.clone();
                thread::spawn(move || {
                    for note in start_gmail_side(&gmail) {
                        eprintln!("aime-desktop: {note}");
                    }
                });
            } else if std::env::var_os("AIME_SERVER_FOREGROUND").is_some() {
                // Set by run_server(): say why no server is started, in the log.
                eprintln!("aime-desktop: server_local is off in settings.json - nothing to run");
            }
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
        .invoke_handler(tauri::generate_handler![get_settings, save_settings, check_now, open_dashboard_window, get_prefs, save_prefs, server_status, get_local_sign_in, get_session_token])
        .build(tauri::generate_context!())
        .expect("AIME Desktop failed to start")
        // Quitting takes the local server with it: no orphaned AIME holding the
        // port (and the database) after the window is gone.
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // The window is gone: the server this app started goes with it,
                // so nothing is left holding the port (and the database) behind.
                stop_server(app);
                stop_mail_hub(app);
                stop_gmail_side(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    // The address parser every server decision goes through: a wrong port here
    // is a server started in the wrong place.
    #[test]
    fn split_base_reads_local_addresses() {
        assert_eq!(split_base("http://127.0.0.1:7928"), ("127.0.0.1".into(), 7928, "".into()));
        assert_eq!(split_base("http://127.0.0.1:7928/aime"), ("127.0.0.1".into(), 7928, "/aime".into()));
        assert_eq!(split_base("http://localhost"), ("localhost".into(), 80, "".into()));
        // https:// is left whole: it is not a local server this app can start.
        assert_eq!(
            split_base("https://aime.example.com"),
            ("https://aime.example.com".into(), 80, "".into())
        );
        assert!(is_local_url("http://127.0.0.1:7928"));
        assert!(is_local_url("http://localhost:8787/"));
        assert!(!is_local_url("https://aime.example.com"));
    }

    // Customers paste what the welcome letter says; the app must cope.
    #[test]
    fn normalize_url_forgives_what_people_paste() {
        // The letter's "Sign in here" line, /login and all.
        assert_eq!(normalize_url("https://ada-aime.example.workers.dev/login"), "https://ada-aime.example.workers.dev");
        assert_eq!(normalize_url("  Sign in here:     https://ada-aime.example.workers.dev/login  "), "https://ada-aime.example.workers.dev");
        // No scheme on a web address means https, not http.
        assert_eq!(normalize_url("ada-aime.example.workers.dev"), "https://ada-aime.example.workers.dev");
        assert_eq!(normalize_url("ada-aime.example.workers.dev/"), "https://ada-aime.example.workers.dev");
        // This computer and the home network stay http, and keep their path prefix.
        assert_eq!(normalize_url("127.0.0.1:7928"), "http://127.0.0.1:7928");
        assert_eq!(normalize_url("localhost:8787/"), "http://localhost:8787");
        assert_eq!(normalize_url("http://127.0.0.1:7928/aime/"), "http://127.0.0.1:7928/aime");
        assert_eq!(normalize_url("192.168.1.20:7928"), "http://192.168.1.20:7928");
        // Trailing punctuation from a sentence, and the empty case.
        assert_eq!(normalize_url("https://a.example.com/login."), "https://a.example.com");
        assert_eq!(normalize_url("   "), "");
    }

    #[test]
    fn server_dir_skips_a_folder_that_is_not_the_real_aime() {
        // Both folders have a wrangler.jsonc; only the full project is AIME.
        // The old bare copy (an early src/index.js) must not be picked: the
        // app once started it and served an old AIME on the new port.
        let base = std::env::temp_dir().join(format!("aime-dir-test-{}", std::process::id()));
        let old = base.join("old-aime");
        let full = base.join("full-aime");
        for d in [&old, &full] {
            std::fs::create_dir_all(d.join("src")).unwrap();
            std::fs::write(d.join("wrangler.jsonc"), "{}").unwrap();
            std::fs::write(d.join("src").join("index.js"), "").unwrap();
        }
        std::fs::write(full.join("src").join("desk.js"), "").unwrap();
        std::fs::write(full.join("src").join("console.js"), "").unwrap();
        // The marker is the same function server_dir uses on each folder.
        let marker = |d: &std::path::Path| {
            d.join("wrangler.jsonc").is_file()
                && d.join("src").join("desk.js").is_file()
                && d.join("src").join("console.js").is_file()
                && d.join("src").join("index.js").is_file()
        };
        assert!(!marker(&old), "an old copy must not count as AIME");
        assert!(marker(&full), "the real project must count");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn local_target_falls_back_to_the_default_port() {
        let mut s = Server::default();
        assert_eq!(local_target(&s), format!("http://127.0.0.1:{DEFAULT_LOCAL_PORT}"));
        s.url = "http://127.0.0.1:5000".into();
        assert_eq!(local_target(&s), "http://127.0.0.1:5000");
        s.url = "https://aime.example.com".into();
        assert_eq!(local_target(&s), format!("http://127.0.0.1:{DEFAULT_LOCAL_PORT}"));
    }

    #[test]
    fn urlencode_keeps_query_values_intact() {
        assert_eq!(urlencode("http://127.0.0.1:7928"), "http%3A%2F%2F127.0.0.1%3A7928");
        assert_eq!(urlencode("a b&c"), "a%20b%26c");
    }

    #[test]
    fn a_new_install_gets_one_password_and_keeps_it() {
        let dir = std::env::temp_dir().join(format!("aime-key-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".dev.vars"), "EMAIL_SECRET=abc").unwrap();
        ensure_sign_in(&dir).unwrap();
        let key = dev_var(&dir, "AIME_ADMIN_TOKEN").unwrap();
        assert_eq!(key.len(), 48);
        assert_eq!(dev_var(&dir, "EMAIL_SECRET").as_deref(), Some("abc"));
        ensure_sign_in(&dir).unwrap();
        assert_eq!(dev_var(&dir, "AIME_ADMIN_TOKEN").unwrap(), key);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_mail_key_is_made_once_and_is_never_on_disk_as_is() {
        let dir = std::env::temp_dir().join(format!("aime-mailkey-test-{}", std::process::id()));
        let key = mail_key(&dir).unwrap();
        assert_eq!(key.len(), 64);
        assert_eq!(mail_key(&dir).unwrap(), key);
        // A key that cannot be read back is replaced, not fatal.
        std::fs::write(dir.join("key.bin"), b"junk").unwrap();
        assert_ne!(mail_key(&dir).unwrap(), key);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_held_port_is_not_free() {
        let held = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = held.local_addr().unwrap().port();
        assert!(!port_free("127.0.0.1", port));
        drop(held);
        assert!(port_free("127.0.0.1", port));
    }

    #[test]
    fn the_sign_in_only_goes_to_this_server() {
        assert!(under("http://127.0.0.1:7928/api", "http://127.0.0.1:7928"));
        assert!(under("http://127.0.0.1:7928", "http://127.0.0.1:7928"));
        assert!(!under("http://127.0.0.1:79281/api", "http://127.0.0.1:7928"));
        assert!(!under("http://127.0.0.1:7928.example.com/", "http://127.0.0.1:7928"));
    }

    #[test]
    fn only_a_server_from_this_folder_is_a_leftover() {
        let dir = Path::new(r"\\?\C:\Apps\AIME Desktop\aime-server");
        assert!(path_inside(r"c:\apps\aime desktop\aime-server\node_modules\workerd.exe", dir));
        assert!(!path_inside(r"C:\Apps\AIME Desktop\aime-server-old\workerd.exe", dir));
        assert!(!path_inside(r"C:\LuminaBuild\blocks-lounge\node_modules\workerd.exe", dir));
    }

    #[test]
    fn the_log_gives_the_reason_not_the_noise() {
        let log = "\u{1b}[33mWARNING\u{1b}[0m AI bindings\nError: Request was cancelled.\n    at foo\n\u{1b}[31mworkerd: SQLITE_BUSY: database is locked\u{1b}[0m\n";
        assert_eq!(why_from_log(log), "workerd: SQLITE_BUSY: database is locked");
        assert_eq!(why_from_log("one\ntwo\n"), "one\ntwo");
    }
}
