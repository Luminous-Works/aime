# AIME Desktop

A native shell around your AIME server: the same dashboard, in its own window,
with a tray icon and a desktop notification when mail lands.

## What it is

The interface is the AIME server's own dashboard, so there is nothing here to
keep in sync with the product. The shell adds only what a browser tab cannot:

- a tray icon that stays in the background (Open AIME, Check mail now, Quit)
- a native notification when the unread count goes up (checked every 60 s)
- your server address and sign-in, remembered on this machine

Settings are stored in this machine's app config folder as `settings.json`:

```json
{ "url": "http://127.0.0.1:8787", "username": "owner", "password": "..." }
```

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
