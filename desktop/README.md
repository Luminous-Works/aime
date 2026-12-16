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

The local server is AIME's own copy of wrangler (`wrangler dev --local`), run by
the `node.exe` shipped beside it, or an installed Node. The app looks for the
server in `aime-server` beside itself first, then for an AIME project folder
nearby; set `AIME_SERVER_DIR` to choose one. A new install gets its own random
sign-in key the first time it starts.

People's own mailboxes go through a small helper (`scripts/mail-hub.mjs`, port
7932 or the next free one) that the app starts and stops. It holds the mail
passwords: encrypted, in `mail/` beside `settings.json`, with a key that Windows
locks to the person's account. They are never in AIME's database. What it prints
is in `mail.log`.

The window is on screen at once, on an "AIME is starting" page (served by the app
on 127.0.0.1, port 1430 or the next free one), and moves to AIME when it answers.
The usual port is 7928. If another program has it, AIME takes the next free one
for that run. If the database is locked by a server left over from a crash, the
app ends that server and tries again, up to three times; after that the page says
what the log says.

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
npm run build   # stages the server, then builds src-tauri/target/release/bundle
```

On Windows that produces an NSIS installer and an `.msi`, installed per user.

## Icons

`npm run icons` redraws `src-tauri/icons` from `scripts/make-icons.mjs` (an
envelope with a green A, AIME's colours). Replace the files with your own art if
you prefer; keep the same names.
