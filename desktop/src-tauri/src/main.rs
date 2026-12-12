// AIME Desktop - the native shell around an AIME server.
// Keep this tiny: the interface is the server's dashboard, so the shell only
// adds what a browser tab cannot - a tray icon, native notifications, and the
// remembered server address and password.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    aime_desktop_lib::run()
}
