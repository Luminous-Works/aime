// AIME's mail helper: the people's own mailboxes (Gmail, Yahoo, iCloud, any
// IMAP account), so that adding one takes an address and a password.
//
//   Accounts page --> AIME (src/mailhub.js) --> this process --> the mail server
//
// AIME Desktop starts it with the app and stops it with the app. It is separate
// from AIME's server because it holds the one thing that must not be in AIME's
// database: the mail passwords. They are kept in <data>/accounts.json, each
// encrypted (AES-256-GCM) with a key the app hands over in the environment; on
// Windows the app keeps that key locked to the Windows account (DPAPI).
//
// It listens on this computer only, and answers only to AIME: every request
// needs a token derived from AIME's own (hubToken). Without that, any web page
// open on the computer could ask for the mail.
//
// Environment: AIME_ADMIN_TOKEN, AIME_MAIL_KEY (32 bytes, hex).
// Run: node scripts/mail-hub.mjs --port 7932 --data <folder>

import { askClaudeCode } from "./claude-code.mjs";
import { askCodex, hasCodex } from "./codex.mjs";
import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { resolveMx } from "node:dns/promises";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createMail, detect, isLoopback } from "../src/mail-core.js";

export { detect };

export const hubToken = (admin) => createHash("sha256").update("aime-mailhub:" + admin).digest("hex");

// ---------- the store ----------


/** Open a page in the person's own browser. Web pages only, and never through a shell. */
export function openInBrowser(address, run = spawn, platform = process.platform) {
  let u;
  try { u = new URL(String(address)); } catch { return { ok: false, error: "bad address" }; }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u.hostname))) return { ok: false, error: "bad address" };
  const [cmd, ...args] = platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", u.href] : [platform === "darwin" ? "open" : "xdg-open", u.href];
  return new Promise((done) => {
    const p = run(cmd, args, { detached: true, stdio: "ignore" });
    p.once("error", () => done({ ok: false, error: "Could not open the browser." }));
    p.once("spawn", () => { p.unref(); done({ ok: true }); });
  });
}

export function createHub({ data, key, imapOptions = {}, mxOf = resolveMx } = {}) {
  const file = join(data, "accounts.json");
  mkdirSync(data, { recursive: true });
  let accounts = [];
  try { accounts = JSON.parse(readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; }

  const save = (accounts) => {
    writeFileSync(file + ".new", JSON.stringify(accounts, null, 2), { mode: 0o600 });
    renameSync(file + ".new", file);
  };
  const mail = createMail({ accounts, save, key, imapOptions, mxOf });
  const { lock, unlock } = mail;
  // ---------- the connectors' tokens (src/connector-auth.js), kept the same way ----------

  const vault = join(data, "connectors.json");
  let secrets = {};
  try { secrets = JSON.parse(readFileSync(vault, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; }
  const keep = () => {
    const now = Date.now();
    for (const [k, v] of Object.entries(secrets)) if (v.until && v.until < now) delete secrets[k];
    writeFileSync(vault + ".new", JSON.stringify(secrets, null, 2), { mode: 0o600 });
    renameSync(vault + ".new", vault);
  };
  const secret = {
    set: ({ name, value, minutes }) => {
      if (!/^(mcp:|~signin:)[\w-]{1,64}$/.test(String(name))) return { ok: false, error: "bad name" };
      secrets[name] = { secret: lock(name, JSON.stringify(value)), ...(minutes ? { until: Date.now() + minutes * 60000 } : {}) };
      keep();
      return { ok: true };
    },
    get: ({ name }) => {
      const v = Object.hasOwn(secrets, String(name)) ? secrets[name] : null;
      if (!v || (v.until && v.until < Date.now())) return { ok: true, value: null };
      // One this computer can no longer open is one to sign in to again.
      try { return { ok: true, value: JSON.parse(unlock({ address: name, secret: v.secret })) }; } catch { return { ok: true, value: null }; }
    },
    forget: ({ name }) => { if (Object.hasOwn(secrets, String(name))) { delete secrets[name]; keep(); } return { ok: true }; },
    list: () => ({ ok: true, names: Object.keys(secrets) }),
  };
  async function handle(path, b) {
    if (path === "/open") return openInBrowser(b.url);
    if (path === "/claude") return askClaudeCode(b);
    if (path === "/codex/has") return { ok: true, has: hasCodex() };
    if (path === "/codex") return askCodex(b);
    const about = /^\/secret\/(set|get|forget|list)$/.exec(path);
    if (about) return secret[about[1]](b);
    return mail.handle(path, b);
  }
  return { handle, close: mail.close };
}

// ---------- HTTP, for AIME only ----------

export function serve(hub, token) {
  const want = Buffer.from("Bearer " + token);
  return http.createServer(async (req, res) => {
    const send = (status, o) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const got = Buffer.from(String(req.headers.authorization || ""));
    if (got.length !== want.length || !timingSafeEqual(got, want)) return send(401, { ok: false, error: "not AIME" });
    if (req.method !== "POST") return send(405, { ok: false, error: "POST only" });
    try {
      let size = 0;
      const parts = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1024 * 1024) return send(413, { ok: false, error: "too large" });
        parts.push(chunk);
      }
      const answer = await hub.handle(req.url, JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"));
      send(answer ? 200 : 404, answer || { ok: false, error: "not found" });
    } catch (e) {
      send(200, { ok: false, error: String((e && e.message) || e).slice(0, 300) });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : ""; };
  const admin = process.env.AIME_ADMIN_TOKEN || "", key = Buffer.from(process.env.AIME_MAIL_KEY || "", "hex");
  if (!admin || key.length !== 32 || !arg("data")) {
    console.error("mail-hub: needs AIME_ADMIN_TOKEN, AIME_MAIL_KEY (32 bytes, hex) and --data <folder>");
    process.exit(1);
  }
  const port = Number(arg("port") || 7932);
  serve(createHub({ data: arg("data"), key }), hubToken(admin)).listen(port, "127.0.0.1", () => console.log("AIME mail helper on 127.0.0.1:" + port));
}
