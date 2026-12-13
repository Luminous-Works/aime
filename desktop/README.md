# AIME Desktop

A native shell around your AIME server: the same dashboard, in its own window,
with a tray icon and a desktop notification when mail lands.

## What it is

The interface is the AIME server's own dashboard, so there is nothing here to
keep in sync with the product. The shell adds only what a browser tab cannot:

- a tray icon that stays in the background (Open AIME, Check mail now, Run AIME
  on this computer, Quit)
- a native notification when the unread count goes up (checked every 60 s)
- your server address and sign-in, remembered on this machine
- **it can run AIME itself**: with "Run AIME on this computer" on, the app starts
  the local server when it starts (at sign-in too) and stops it when it quits,
  so turning the computer on is enough - nothing else has to be opened

Settings are stored in this machine's app config folder as `settings.json`:

```json
{ "url": "http://127.0.0.1:7928", "username": "owner", "password": "...", "server_local": true, "launch_at_startup": true }
```

`server_local` is the "Run AIME on this computer" switch; `launch_at_startup`
puts the app in the HKCU Run key. The local server's output goes to `server.log`
next to `settings.json`, which is where to look when AIME does not come up.

The local server is `npx wrangler dev --local` from the AIME project folder. The
app finds that folder by looking for `wrangler.jsonc` near itself (the default
port is 7928, since Windows' WSL/Hyper-V reserved ranges can claim 8787). Set
`AIME_SERVER_DIR` to the project folder if it lives somewhere else. Starting
the server takes a few seconds; the window shows an "AIME is starting" page
from the app's own local server (port 1430) and goes on to AIME when it answers.

The password is only ever sent to your server as HTTP Basic auth.

## Run it

Needs [Rust](https://rustup.rs) and Node 20+.

```powershell
cd desktop
npm install
npm run dev     # tauri dev
```

Point it at a running AIME (for example `npx wrangler dev` in the project root on
`http://127.0.0.1:8787`), or at your deployed worker URL.

## Build an installer

```powershell
npm run build   # tauri build -> src-tauri/target/release/bundle
```

On Windows that produces an NSIS installer and an `.msi`, installed per user.

## Icons

`npm run icons` redraws `src-tauri/icons` from `scripts/make-icons.mjs` (an
envelope with a green A, AIME's colours). Replace the files with your own art if
you prefer; keep the same names.
