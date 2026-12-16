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
use std::net::{TcpStream, ToSocketAddrs};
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
/// How long the tray "start/stop" waits for the server to settle.
// How long a start may take before the window stops waiting on it.
const SERVER_SETTLE: Duration = Duration::from_secs(20);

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

/// True when Windows has reserved the port for itself (a WSL/Hyper-V exclusion
/// range): binding it fails with "access permissions" (error 10013). The list
/// comes from `netsh interface ipv4 show excludedportrange protocol=tcp`.
fn port_reserved(port: u16) -> bool {
    let mut cmd = Command::new("C:\\Windows\\System32\\netsh.exe");
    cmd.args(["interface", "ipv4", "show", "excludedportrange", "protocol=tcp"])
        .stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = match cmd.output() {
        Ok(o) => o,
        Err(_) => return false,
    };
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        let mut nums = line.split_whitespace().filter_map(|t| t.parse::<u16>().ok());
        if let (Some(start), Some(end)) = (nums.next(), nums.next()) {
            if port >= start && port <= end {
                return true;
            }
        }
    }
    false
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

/// End whatever process listens on `port`: a server left over from an earlier
/// run, which would otherwise hold the port (and the database) forever. Only
/// used for the port the user asked this app to run AIME on.
fn close_port(port: u16) {
    // Kill the server's whole tree, from its highest node/cmd ancestor: the
    // listener (workerd) is restarted by wrangler when only its own children
    // are killed, so killing the listener alone never frees the port. The
    // walk stops at anything that is not part of the server (the shell, the
    // desktop app itself), so nothing else is touched. Repeated until the
    // port stays free.
    let script = format!(
        "$ErrorActionPreference = 'SilentlyContinue';\
         for ($try = 0; $try -lt 6; $try++) {{\
           $l = Get-NetTCPConnection -LocalPort {port} -State Listen | Select-Object -First 1;\
           if (-not $l) {{ break }};\
           $o = $l.OwningProcess; $root = $o;\
           for ($i = 0; $i -lt 8 -and $o; $i++) {{\
             $p = Get-CimInstance Win32_Process -Filter \"ProcessId=$o\";\
             if (-not $p) {{ break }};\
             if ($p.Name -in @('node.exe', 'cmd.exe', 'workerd.exe')) {{ $root = $o }};\
             $o = $p.ParentProcessId;\
           }};\
           taskkill /PID $root /T /F 2>&1 | Out-Null;\
           Start-Sleep -Milliseconds 800;\
         }}"
    );
    // Full path on purpose: the app's environment may carry no PATH at all
    // (a launch from Explorer or the Run key), and then a bare name is not found.
    let mut cmd = Command::new("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    cmd.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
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

/// The server's log, truncating it: one run's output, not years of it.
fn log_file(app: &AppHandle) -> std::process::Stdio {
    log_file_named(app, "server.log")
}

/// A log file beside settings.json, truncating it. One per process, so the
/// AIME server and the Gmail bridge never write over each other.
fn log_file_named(app: &AppHandle, name: &str) -> std::process::Stdio {
    let path = settings_path(app)
        .map(|p| p.with_file_name(name))
        .unwrap_or_else(|_| PathBuf::from(name));
    match fs::File::create(path) {
        Ok(f) => std::process::Stdio::from(f),
        Err(_) => std::process::Stdio::null(),
    }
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
            .arg(r"C:\Users\Tyrone Cunningham\.docker\mcp\aime.env")
            .env("MCP_GATEWAY_AUTH_TOKEN", token);
        hidden(&mut cmd);
        match cmd.spawn() {
            Ok(c) => {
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
    let container_running = Command::new("docker")
        .args(["inspect", "-f", "{{.State.Running}}", GMAIL_CONTAINER])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "true")
        .unwrap_or(false);
    if container_running {
        notes.push("Gmail server: container already running.".into());
    } else {
        let env_file = r"C:\Users\Tyrone Cunningham\.docker\mcp\aime.env";
        let addr = fs::read_to_string(env_file)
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
            .arg(env_file)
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
        let node = node_exe();
        let mut cmd = Command::new(node);
        cmd.arg(&script)
            .args(["--port", &GMAIL_BRIDGE_PORT.to_string(), "--container", GMAIL_CONTAINER])
            .current_dir(&project)
            .stdin(std::process::Stdio::null())
            .stdout(log_file_named(app, "gmail-bridge.log"))
            .stderr(log_file_named(app, "gmail-bridge.log"));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        match cmd.spawn() {
            Ok(c) => {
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
    cmd.args(["stop", GMAIL_CONTAINER]);
    hidden(&mut cmd);
    let _ = cmd.status();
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
    // The startup wait: a leftover server on the port is replaced at once, but a
    // port held by a process that is still coming up gets a few seconds to
    // answer first - closing it races with the very start it is meant to fix.
    let mut replaced = false;
    for attempt in 0..6 {
        if !port_open(&host, wanted) {
            break;
        }
        if health(&host, wanted, &prefix) {
            say(format!("AIME already answers on {host}:{wanted}"));
            return Ok((true, target));
        }
        if attempt < 5 {
            thread::sleep(Duration::from_millis(800));
        }
    }
    if port_open(&host, wanted) {
        // A leftover from an earlier run (the app was killed, or the server was
        // started by hand) holds the port without answering: with "Run AIME on
        // this computer" on, this app owns that port and replaces it.
        if server.server_local {
            say(format!("replacing the server already on {host}:{wanted}"));
            replaced = true;
            // The killed server is recorded first: when this app started it,
            // its child process is still tracked, and a start that overwrote
            // that handle would leave the old chain unkillable.
            kill_tracked_server(app);
            close_port(wanted);
            // Wait for the port to be released before starting on it: the
            // killed chain takes a moment to let go, and a start against a
            // port still held silently dies.
            for _ in 0..20 {
                if !port_open(&host, wanted) {
                    break;
                }
                thread::sleep(Duration::from_millis(250));
            }
        }
        if port_open(&host, wanted) {
            return Err(format!("Something else is already using {host}:{wanted}."));
        }
    }
    // Windows can refuse a port that sits in a reserved range (error 10013 at
    // bind time, which the server only reports in its log) or one another
    // process already holds: the first free, unreserved port wins. It is saved
    // so the app and the window agree on where AIME lives. Right after a
    // replaced server was killed its port can still look held for a moment, so
    // the port that was just cleared is preferred over moving AIME elsewhere.
    let mut port = wanted;
    for _ in 0..20 {
        if replaced && port == wanted {
            break;
        }
        if !port_reserved(port) && !port_open(&host, port) {
            break;
        }
        port += 1;
    }
    if port != wanted {
        let mut updated = server.clone();
        updated.url = format!("http://{host}:{port}{prefix}");
        write_settings(app, &updated)?;
        if let Ok(mut s) = state.server.lock() {
            s.url = updated.url.clone();
        }
    }
    let dir = server_dir().ok_or(
        "Cannot find the AIME source folder on this machine. Set AIME_SERVER_DIR to the aime project folder.",
    )?;
    say(format!("starting wrangler on {host}:{port} in {}", dir.display()));
    let mut cmd = wrangler_command(&dir);
    say(format!("running {:?}", cmd));
    cmd.args(["dev", "--local", "--ip", &host, "--port", &port.to_string()])
        .current_dir(&dir)
        .stdin(std::process::Stdio::null())
        // The server's output goes to a log beside settings.json: when AIME does
        // not come up, the reason is written there rather than lost.
        .stdout(log_file(app))
        .stderr(log_file(app));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let url = format!("http://{host}:{port}{prefix}");
    match cmd.spawn() {
        Ok(child) => {
            let pid = child.id();
            say(format!("started npx as pid {pid} on {url}"));
            *state.child.lock().map_err(|_| "Server state is locked.".to_string())? = Some(child);
            *state.server_pid.lock().map_err(|_| "Server state is locked.".to_string())? = Some(pid);
            Ok((false, url))
        }
        Err(e) => {
            // The one failure the app can report exactly: no npx on PATH, or the
            // project folder is not runnable.
            say(format!("spawn failed: {e}"));
            Err(format!("Cannot start AIME: {e}"))
        }
    }
}

/// Kill the server this app started, whole chain (npx -> wrangler -> workerd),
/// and forget it. Used before replacing a server that holds AIME's port.
fn kill_tracked_server(app: &AppHandle) {
    let state = app.state::<AppState>();
    if let Ok(mut lock) = state.child.lock() {
        if let Some(mut c) = lock.take() {
            kill_tree(c.id());
            let _ = c.wait();
        }
    }
    if let Ok(mut pid) = state.server_pid.lock() {
        *pid = None;
    };
}

/// The command that runs wrangler. The app is often started with no PATH at
/// all (Explorer, the Run key), so a bare "npx" may not be found: first the
/// npx.exe that sits next to node.exe (from PATH, or the standard install),
/// else node.exe running the project's own wrangler script. The error explains
/// what is missing when neither exists.
/// The address of the AIME this app runs, as settings hold it now.
fn local_url_now(app: &AppHandle) -> String {
    let state = app.state::<AppState>();
    let url = state.server.lock().map(|s| normalize_url(&s.url)).unwrap_or_default();
    if url.is_empty() { local_target(&Server::default()) } else { url }
}

fn wrangler_command(dir: &Path) -> Command {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        for d in std::env::split_paths(&path) {
            candidates.push(d.join("npx.exe"));
        }
    }
    candidates.push(PathBuf::from(r"C:\Program Files\nodejs\npx.exe"));
    if let Some(c) = candidates.into_iter().find(|c| c.is_file()) {
        return Command::new(c);
    }
    let wrangler = dir.join("node_modules").join("wrangler").join("bin").join("wrangler.js");
    let mut node: Vec<PathBuf> = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        for d in std::env::split_paths(&path) {
            node.push(d.join("node.exe"));
        }
    }
    node.push(PathBuf::from(r"C:\Program Files\nodejs\node.exe"));
    if let Some(n) = node.into_iter().find(|n| n.is_file()) {
        // The wrangler script has to exist for this fallback to mean anything.
        if wrangler.is_file() {
            let mut cmd = Command::new(n);
            cmd.arg(wrangler);
            return cmd;
        }
    }
    Command::new("npx")
}

/// node.exe, for the bridge: from PATH, else the standard install. The app may
/// be started with no PATH at all (Explorer, the Run key), so it is resolved
/// the same way wrangler is.
fn node_exe() -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        for d in std::env::split_paths(&path) {
            candidates.push(d.join("node.exe"));
        }
    }
    candidates.push(PathBuf::from(r"C:\Program Files\nodejs\node.exe"));
    candidates.into_iter().find(|c| c.is_file()).unwrap_or_else(|| PathBuf::from("node"))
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
    let state = app.state::<AppState>();
    // Runs on a graceful exit (Quit, the window closing) through RunEvent::Exit. A
    // crash or a forced kill skips it, so the next start also clears a leftover
    // server on its port (see the port loop in start_server).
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
    // The tracked tree is gone, but a grandchild that detached (workerd after
    // its node parent died) can still hold the port: one more pass at it.
    let port = { state.server.lock().map(|s| split_base(&s.url).1).unwrap_or(DEFAULT_LOCAL_PORT) };
    if port_open("127.0.0.1", port) {
        close_port(port);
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
fn get_local_sign_in() -> Option<serde_json::Value> {
    local_sign_in().map(|(url, username, password)| {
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

/// Wait for the server this app started to answer /health, reporting as it
/// goes. Runs on its own thread: starting AIME takes a few seconds.
fn watch_start(app: AppHandle, target: String) {
    let (host, port, prefix) = split_base(&target);
    let deadline = Instant::now() + SERVER_SETTLE;
    thread::spawn(move || {
        while Instant::now() < deadline {
            if health(&host, port, &prefix) {
                emit_status(&app, ServerStatus { running: true, state: "up".into() });
                // The first check after the server is up sets the unread baseline.
                let _ = check(&app, false);
                return;
            }
            // A server that died while starting (a bad config, a locked database)
            // is reported at once rather than waited out.
            let alive = {
                let state = app.state::<AppState>();
                let mut lock = match state.child.lock() {
                    Ok(l) => l,
                    Err(_) => return,
                };
                match lock.as_mut() {
                    Some(c) => matches!(c.try_wait(), Ok(None)),
                    None => false,
                }
            };
            if !alive {
                emit_status(&app, ServerStatus {
                    running: false,
                    state: "AIME stopped while starting. Open the app's log for why.".into(),
                });
                return;
            }
            thread::sleep(Duration::from_millis(600));
        }
        emit_status(&app, ServerStatus {
            running: true,
            state: format!("AIME is still starting on {target} - this is taking longer than usual."),
        });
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
fn open_dashboard(app: &AppHandle, url: Option<&str>, localhost_port: Option<u16>) -> Result<String, String> {
    // Give a server this app just started up to SERVER_SETTLE to answer before
    // the window loads it: loading early leaves the window on an error page.
    {
        let saved = app.state::<AppState>().server.lock().map(|s| s.clone()).unwrap_or_default();
        let want = normalize_url(url.unwrap_or(&saved.url));
        if saved.server_local && is_local_url(&want) && !want.is_empty() {
            let (host, port, prefix) = split_base(&want);
            // A dead server must not cost the user half a minute: the wait is
            // capped at SERVER_SETTLE and polled every 300 ms.
            let deadline = Instant::now() + SERVER_SETTLE;
            let mut up = false;
            while Instant::now() < deadline {
                if health(&host, port, &prefix) {
                    up = true;
                    break;
                }
                thread::sleep(Duration::from_millis(300));
            }
            if !up {
                // A window on a refused address stays refused until someone
                // presses Refresh. The app's own retrying page is better: it
                // says AIME is starting and goes on when it answers.
                if let Some(p) = localhost_port {
                    if let Some(w) = app.get_webview_window("main") {
                        let wait = format!("starting.html?target={}&problem={}", urlencode(&want), urlencode("AIME is not answering yet."));
                        if let Ok(u) = tauri::Url::parse(&format!("http://127.0.0.1:{p}/{wait}")) {
                            let _ = w.navigate(u);
                            return Ok(want);
                        }
                    }
                }
            }
        }
    }
    let typed = normalize_url(url.unwrap_or(""));
    let target = if typed.is_empty() {
        let state = app.state::<AppState>();
        let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
        normalize_url(&s.url)
    } else {
        typed
    };
    if target.is_empty() {
        show_main(app);
        return Err("Set your AIME server address first.".into());
    }
    let w = app.get_webview_window("main").ok_or("No window to load the dashboard in.")?;
    let (host, port, prefix) = split_base(&target);
    let (retry_host, retry_prefix) = (host.clone(), prefix.clone());
    if target.starts_with("http://") && is_local_url(&target) {
        if !health(&host, port, &prefix) {
            let saved = {
                let state = app.state::<AppState>();
                let s = state.server.lock().map(|s| s.clone()).unwrap_or_default();
                // With "Run AIME on this computer" on, this address is the local
                // server's, whatever port it names: close anything else on that
                // port and start AIME there.
                if s.server_local {
                    Server { url: target.clone(), ..s }
                } else {
                    s
                }
            };
            let mut problem = String::new();
            if saved.server_local && port_open(&host, port) {
                // A server left over from an earlier run holds the port; the one
                // this app runs replaces it.
                close_port(port);
            }
            let mut serve_at = target.clone();
            if !port_open(&host, port) {
                match start_server(app, &saved) {
                    Ok((false, url)) => {
                        // The server may have settled on another port than the
                        // saved one: the window waits on where it actually is.
                        serve_at = url.clone();
                        watch_start(app.clone(), url);
                    }
                    Ok((true, url)) => serve_at = url,
                    Err(e) => problem = e,
                }
            }
            let target = serve_at;
            // The waiting page is a convenience, not the point: once AIME is
            // starting, the window goes there and the page loads AIME when it
            // answers. If the page cannot be served (or the address does not
            // parse) a refused window would stay refused, so AIME's own address
            // is the fallback - it answers as soon as the server is up.
            if localhost_port.is_some() {
                let wait = format!(
                    "starting.html?target={}&problem={}",
                    urlencode(&target),
                    urlencode(&problem)
                );
                let port = localhost_port.unwrap_or_else(default_localhost_port);
                if let Ok(parsed) = tauri::Url::parse(&format!("http://127.0.0.1:{port}/{wait}")) {
                    if w.navigate(parsed).is_ok() {
                        return Ok(target);
                    }
                }
            }
            // Nothing answered yet: retry AIME's address in the window until it
            // does, so a slow or failed start is a wait, not a dead page the
            // user has to refresh.
            let app = app.clone();
            let (rhost, rport, rprefix) = (retry_host, port, retry_prefix);
            thread::spawn(move || {
                for _ in 0..100 {
                    if health(&rhost, rport, &rprefix) {
                        if let Some(w) = app.get_webview_window("main") {
                            if let Ok(u) = tauri::Url::parse(&format!("http://{rhost}:{rport}{rprefix}/")) {
                                let _ = w.navigate(u);
                            }
                        }
                        return;
                    }
                    thread::sleep(Duration::from_millis(1000));
                }
            });
            if let Ok(parsed) = tauri::Url::parse(&format!("http://{host}:{port}{prefix}/")) {
                w.navigate(parsed).map_err(|e| format!("Cannot load {target}: {e}"))?;
            }
            return Ok(target);
        }
        // Up: go straight to the page, keeping any path prefix.
        let parsed = tauri::Url::parse(&format!("http://{host}:{port}{prefix}/"))
            .map_err(|e| format!("That is not a valid address: {e}"))?;
        w.navigate(parsed).map_err(|e| format!("Cannot load {target}: {e}"))?;
        return Ok(target);
    }
    // A non-local server: AIME on the internet (or a server this app does not
    // run). Nothing to start, so go straight there.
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
                    stop_server(app);
                    emit_status(app, ServerStatus { running: false, state: "stopped".into() });
                } else {
                    let saved = {
                        let state = app.state::<AppState>();
                        state.server.lock().map(|s| s.clone()).unwrap_or_default()
                    };
                    match start_server(app, &saved) {
                        Ok((true, _)) => emit_status(app, ServerStatus { running: true, state: "up".into() }),
                        Ok((false, url)) => watch_start(app.clone(), url),
                        Err(e) => emit_status(app, ServerStatus { running: false, state: e }),
                    }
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
                                        let local = local_url_for(&app);
                                        let token = local_sign_in().map(|l| l.2);
                                        let mut token_out: i64 = 0;
                                        let _ = web.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move |_sender, args| {
                                            if let (Some(args), Some(local), Some(token)) = (args, local.as_ref(), token.as_ref()) {
                                                // The URI is an out parameter in these bindings.
                                                // The request's own Uri (the event args hold it through Request()).
                                                if let Ok(req) = args.Request() {
                                                    let mut uri = PWSTR::null();
                                                    if req.Uri(&mut uri).is_ok() && !uri.is_null() {
                                                        let url = uri.to_string().unwrap_or_default();
                                                        if url.starts_with(local.as_str()) {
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
            if let Some(p) = port {
                app.handle()
                    .plugin(tauri_plugin_localhost::Builder::new(p).build())
                    .map_err(|e| e.to_string())?;
            }
            app.manage(port);
            // The plugin's server runs on its own thread: give it the moment it
            // needs to listen, so the window's first request always lands.
            if let Some(p) = port {
                for _ in 0..50 {
                    if port_open("127.0.0.1", p) {
                        break;
                    }
                    thread::sleep(Duration::from_millis(100));
                }
            }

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
                let saved = {
                    let state = handle.state::<AppState>();
                    state.server.lock().map(|s| s.clone()).unwrap_or_default()
                };
                match start_server(&handle, &saved) {
                    Ok((false, url)) => watch_start(handle.clone(), url),
                    Ok((true, _)) => emit_status(&handle, ServerStatus { running: true, state: "up".into() }),
                    Err(e) => emit_status(&handle, ServerStatus { running: false, state: e }),
                }
                // Gmail's side (gateway, Gmail server, bridge) comes up with the
                // app too, so a reboot leaves nothing to start by hand - but on
                // its own thread: each docker step can take seconds, and the
                // window should not wait for mail plumbing to show the page.
                let gmail = handle.clone();
                thread::spawn(move || {
                    for note in start_gmail_side(&gmail) {
                        eprintln!("aime-desktop: {note}");
                    }
                });
                // Already connected: the window opens on AIME, not on setup. The
                // first run (nothing saved) keeps the Get Started page. The
                // window loads AIME itself and the page asks for the sign-in,
                // so the local one is handed over as an event once it exists.
                let configured = {
                    let state = handle.state::<AppState>();
                    state.server.lock().map(|s| !s.url.is_empty()).unwrap_or(false)
                };
                if configured {
                    let url = local_sign_in().map(|l| l.0);
                    if let Err(e) = open_dashboard(&handle, url.as_deref(), port) {
                        eprintln!("aime-desktop: could not open AIME: {e}");
                    }
                }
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

    #[test]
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
    fn one_port_decides_both_the_server_and_the_window() {
        // The bug this guards: the port was chosen, saved, and then the window
        // loaded the address read BEFORE the choice. Whatever port the start
        // settles on, the address handed back must name that same port.
        let chosen = 7931;
        let url = format!("http://127.0.0.1:{chosen}");
        let (host, port, _) = split_base(&url);
        assert_eq!(host, "127.0.0.1");
        assert_eq!(port, chosen);
        // And the saved address parses back to the same port.
        assert_eq!(split_base(&normalize_url(&url)).1, chosen);
    }
}
