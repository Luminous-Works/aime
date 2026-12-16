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

import http from "node:http";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { resolveMx } from "node:dns/promises";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";

export const hubToken = (admin) => createHash("sha256").update("aime-mailhub:" + admin).digest("hex");

// ---------- which server an address belongs to ----------

const ssl = (host, port) => ({ host, port, secure: true });
const PROVIDERS = [
  { id: "gmail", title: "Gmail", domains: /^(gmail|googlemail)\.com$/, mx: /\.(google|googlemail)\.com$/, imap: ssl("imap.gmail.com", 993), smtp: ssl("smtp.gmail.com", 465), help: "https://myaccount.google.com/apppasswords", how: "Gmail needs an app password, not your usual one. Turn on 2-Step Verification, then make one at the link and paste the 16 letters here." },
  { id: "aol", title: "AOL", domains: /^aol\.com$/, imap: ssl("imap.aol.com", 993), smtp: ssl("smtp.aol.com", 465), help: "https://login.aol.com/account/security", how: "AOL needs an app password, not your usual one. Make one under Account security." },
  { id: "yahoo", title: "Yahoo", domains: /^(yahoo\.[a-z.]+|ymail\.com|rocketmail\.com)$/, mx: /\.yahoodns\.net$/, imap: ssl("imap.mail.yahoo.com", 993), smtp: ssl("smtp.mail.yahoo.com", 465), help: "https://login.yahoo.com/account/security", how: "Yahoo needs an app password, not your usual one. Make one under Account security." },
  { id: "icloud", title: "iCloud", domains: /^(icloud|me|mac)\.com$/, mx: /\.icloud\.com$/, imap: ssl("imap.mail.me.com", 993), smtp: { host: "smtp.mail.me.com", port: 587, secure: false }, help: "https://account.apple.com", how: "iCloud needs an app-specific password. Make one at the link, under Sign-In and Security." },
  { id: "fastmail", title: "Fastmail", domains: /^fastmail\.(com|fm)$/, mx: /\.messagingengine\.com$/, imap: ssl("imap.fastmail.com", 993), smtp: ssl("smtp.fastmail.com", 465), help: "https://app.fastmail.com/settings/security", how: "Fastmail needs an app password, not your usual one. Make one under Privacy & Security." },
  { id: "zoho", title: "Zoho", domains: /^(zoho|zohomail)\.com$/, mx: /\.zoho\.com$/, imap: ssl("imap.zoho.com", 993), smtp: ssl("smtp.zoho.com", 465), help: "https://accounts.zoho.com/home#security/app_password", how: "Turn on IMAP in Zoho Mail's settings. With two-factor on, use an app password." },
  { id: "outlook", title: "Outlook", domains: /^(outlook|hotmail|live|msn)\.[a-z.]+$/, mx: /\.outlook\.com$/, blocked: "Microsoft does not let mail apps sign in with a password any more, so AIME cannot connect Outlook or Microsoft 365 mail yet." },
  { id: "proton", title: "Proton", domains: /^(proton\.me|protonmail\.com|pm\.me)$/, mx: /\.protonmail\.ch$/, imap: { host: "127.0.0.1", port: 1143, secure: false }, smtp: { host: "127.0.0.1", port: 1025, secure: false }, help: "https://proton.me/mail/bridge", how: "Proton needs its Bridge app running on this computer. Use the password Bridge shows you." },
];

const domainOf = (address) => String(address).split("@").pop().toLowerCase();
const publicView = (p) => ({ id: p.id, title: p.title, how: p.how || "", help: p.help || "", blocked: p.blocked || "" });

/** The provider behind an address: by its domain, else by who takes its mail. */
export async function detect(address, mxOf = resolveMx) {
  const domain = domainOf(address);
  const known = PROVIDERS.find((p) => p.domains.test(domain));
  if (known) return known;
  let hosts = [];
  try {
    hosts = (await mxOf(domain)).map((m) => String(m.exchange).toLowerCase().replace(/\.$/, ""));
  } catch { /* no answer: treated as a server of its own */ }
  const byMx = PROVIDERS.find((p) => p.mx && hosts.some((h) => p.mx.test("." + h)));
  return byMx || { id: "other", title: domain, how: "Use your mail password. If your provider has app passwords, use one of those.", guess: domain };
}

// ---------- errors a person can act on ----------

function explain(e, provider) {
  const code = String((e && e.code) || "");
  const said = String((e && (e.responseText || e.response || e.message)) || e || "");
  if ((e && e.authenticationFailed) || code === "EAUTH" || /AUTHENTICATIONFAILED|invalid credentials/i.test(said)) {
    return "That password was refused. " + (provider.how || "Check it and try again.");
  }
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "Could not find the mail server. Check the address, or fill in the servers below.";
  if (["ETIMEDOUT", "ECONNREFUSED", "ESOCKET", "ECONNECTION", "CONNECT_TIMEOUT", "GREETING_TIMEOUT", "ECONNRESET"].includes(code)) {
    return provider.id === "proton" ? "Proton Bridge did not answer. Open it, then try again." : "The mail server did not answer. Check your internet connection and try again.";
  }
  if (/CERT|SELF_SIGNED|ALTNAME/i.test(code)) return "The mail server's security certificate is not valid, so AIME did not send your password.";
  return said.slice(0, 200) || "Could not connect.";
}

// ---------- the store ----------

const isLoopback = (host) => /^(127\.\d+\.\d+\.\d+|localhost|::1)$/.test(host);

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

export function createHub({ data, key, imapOptions = {}, mxOf } = {}) {
  const file = join(data, "accounts.json");
  mkdirSync(data, { recursive: true });
  let accounts = [];
  try { accounts = JSON.parse(readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; }

  const save = () => {
    writeFileSync(file + ".new", JSON.stringify(accounts, null, 2), { mode: 0o600 });
    renameSync(file + ".new", file);
  };
  // The address is bound in, so one account's password cannot be moved to another.
  const lock = (address, text) => {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(Buffer.from(address));
    const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
  };
  const unlock = (a) => {
    const raw = Buffer.from(a.secret, "base64");
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAAD(Buffer.from(a.address));
    d.setAuthTag(raw.subarray(12, 28));
    try {
      return d.update(raw.subarray(28), undefined, "utf8") + d.final("utf8");
    } catch {
      throw new Error("AIME can no longer read the saved password for " + a.address + ". Connect it again on Accounts.");
    }
  };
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
  const find = (address) => accounts.find((a) => a.address === String(address || "").trim().toLowerCase());

  // ---------- connections: one per account, kept open while it is used ----------

  const open = new Map(); // address -> { client, idle, previews }
  const tlsFor = (host) => (isLoopback(host) ? { rejectUnauthorized: false } : {});

  async function dial(a, pass) {
    const client = new ImapFlow({
      host: a.imap.host, port: a.imap.port, secure: a.imap.secure, auth: { user: a.address, pass },
      // Never the password in the clear: a server that is not TLS from the start has to upgrade.
      doSTARTTLS: a.imap.secure ? undefined : true,
      logger: false, tls: tlsFor(a.imap.host), connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 60000,
      ...imapOptions,
    });
    client.on("error", () => {}); // a dropped line is found, and redialled, by the next call
    await client.connect();
    return client;
  }
  const drop = (address) => {
    const o = open.get(address);
    open.delete(address);
    if (o) { clearTimeout(o.idle); o.client.close(); }
  };
  async function withInbox(a, fn) {
    for (let attempt = 0; ; attempt++) {
      let o = open.get(a.address);
      const reused = !!(o && o.client.usable);
      if (!reused) {
        if (o) drop(a.address);
        o = { client: await dial(a, unlock(a)), previews: (o && o.previews) || new Map() };
        open.set(a.address, o);
      }
      clearTimeout(o.idle);
      o.idle = setTimeout(() => drop(a.address), 5 * 60 * 1000);
      o.idle.unref();
      try {
        const held = await o.client.getMailboxLock("INBOX");
        try { return await fn(o.client, o.previews); } finally { held.release(); }
      } catch (e) {
        // The server hung up on an idle line: once more on a new one.
        if (reused && !o.client.usable && attempt === 0) continue;
        throw e;
      }
    }
  }
  const mailer = (a, pass) => nodemailer.createTransport({
    host: a.smtp.host, port: a.smtp.port, secure: a.smtp.secure, requireTLS: !a.smtp.secure && !imapOptions.disableTLS, ignoreTLS: !!imapOptions.disableTLS,
    auth: { user: a.address, pass }, tls: tlsFor(a.smtp.host), connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 30000,
  });

  // ---------- messages ----------

  const person = (list) => (list || []).map((p) => (p.name ? `${p.name} <${p.address || ""}>` : p.address || "")).join(", ");
  async function rows(client, previews, range, options) {
    const out = [], stamp = String(client.mailbox.uidValidity);
    // Enough of each message for a line of preview; kept, so a refresh is quick.
    const wanted = { uid: true, envelope: true, flags: true, internalDate: true, source: { start: 0, maxLength: 24576 } };
    for await (const m of client.fetch(range, wanted, options)) {
      const k = stamp + ":" + m.uid;
      if (!previews.has(k)) {
        let text = "";
        try { text = (await simpleParser(m.source, { skipImageLinks: true })).text || ""; } catch { /* a part cut short */ }
        previews.set(k, text.replace(/https?:\/\/\S+/g, "").replace(/[\s​-‏͏﻿­]+/g, " ").trim().slice(0, 200));
        if (previews.size > 500) previews.delete(previews.keys().next().value);
      }
      const at = (m.envelope && m.envelope.date) || m.internalDate;
      out.push({
        id: String(m.uid), subject: (m.envelope && m.envelope.subject) || "(no subject)", from: person(m.envelope && m.envelope.from), to: person(m.envelope && m.envelope.to),
        at: at && !isNaN(new Date(at)) ? new Date(at).toISOString() : "", unread: !m.flags.has("\\Seen"), preview: previews.get(k),
      });
    }
    return out.reverse();
  }
  const uidOf = (id) => {
    const n = Number(id);
    if (!Number.isInteger(n) || n < 1) throw new Error("No such message.");
    return String(n);
  };

  const tools = {
    listMessages: (a, { limit }) => withInbox(a, async (c, previews) => {
      const n = Math.max(1, Math.min(Number(limit) || 25, 50)), total = c.mailbox.exists;
      return { ok: true, messages: total ? await rows(c, previews, `${Math.max(1, total - n + 1)}:*`) : [] };
    }),
    findMessage: (a, { query }) => withInbox(a, async (c, previews) => {
      const q = String(query || "").trim();
      const hits = q ? (await c.search({ text: q }, { uid: true })) || [] : [];
      return { ok: true, messages: hits.length ? await rows(c, previews, hits.slice(-25).join(","), { uid: true }) : [] };
    }),
    readMessage: (a, { id }) => withInbox(a, async (c) => {
      const uid = uidOf(id);
      const m = await c.fetchOne(uid, { uid: true, envelope: true, source: { start: 0, maxLength: 12 * 1024 * 1024 } }, { uid: true });
      if (!m) return { ok: false, error: "That message is not in the inbox any more." };
      const p = await simpleParser(m.source, { skipImageLinks: true });
      // Opened is read, here and on every other device, as in any mail app.
      await c.messageFlagsAdd(uid, ["\\Seen"], { uid: true }).catch(() => {});
      return {
        ok: true, id: uid, messageId: p.messageId || "", subject: p.subject || "(no subject)", from: person(m.envelope.from), reply_to: person(m.envelope.replyTo), to: person(m.envelope.to),
        at: p.date ? p.date.toISOString() : "", body: (p.text || "(This message has no text.)").slice(0, 100000),
        attachments: p.attachments.filter((x) => !x.related).map((x) => ({ name: x.filename || "file", size: x.size })),
      };
    }),
    sendMessage: async (a, { to, subject, body, in_reply_to }) => {
      if (!String(to || "").trim()) return { ok: false, error: "Who is it to?" };
      const sent = await mailer(a, unlock(a)).sendMail({ from: a.address, to: String(to), subject: String(subject || ""), text: String(body || ""), ...(in_reply_to ? { inReplyTo: String(in_reply_to), references: String(in_reply_to) } : {}) });
      return { ok: true, sent: true, id: sent.messageId };
    },
  };

  // ---------- what AIME asks ----------

  const server = (s, port) => {
    const host = String((s && s.host) || "").trim().toLowerCase();
    if (!host) return null;
    if (!/^[a-z0-9.:-]+$/.test(host)) throw new Error("That server name is not valid.");
    const p = Number(s.port) || port;
    // Encrypted from the first byte, but for the ports that start plain and
    // upgrade - which dial() and mailer() then insist on.
    return { host, port: p, secure: ![25, 143, 587, 1025, 1143, 2525].includes(p) };
  };

  async function connect(b) {
    const address = String(b.address || "").trim().toLowerCase();
    if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(address)) return { ok: false, error: "That does not look like an email address." };
    if (!b.password) return { ok: false, error: "The password is missing." };
    const provider = await detect(address, mxOf);
    const imap = server(b.imap, 993), smtp = server(b.smtp, 465);
    if (provider.blocked && !imap) return { ok: false, error: provider.blocked };
    // Google shows an app password in four groups; the spaces are not part of it.
    const squeezed = String(b.password).replace(/\s+/g, "");
    const pass = provider.id === "gmail" || /^([a-z]{4}\s){3}[a-z]{4}$/.test(b.password) ? squeezed : String(b.password);

    const ways = imap
      ? [{ imap, smtp: smtp || ssl(imap.host.replace(/^imap\./, "smtp."), 465) }]
      : provider.guess
        ? ["imap.", "mail."].map((h) => ({ imap: ssl(h + provider.guess, 993), smtp: smtp || ssl((h === "imap." ? "smtp." : h) + provider.guess, 465) }))
        : [{ imap: provider.imap, smtp: provider.smtp }];
    let account = null, failed = null;
    for (const way of ways) {
      const a = { address, provider: provider.id, ...way };
      try {
        const client = await dial(a, pass);
        await client.logout().catch(() => {});
        account = a;
        break;
      } catch (e) {
        failed = e;
        if (e.authenticationFailed) break; // the right server, the wrong password
      }
    }
    if (!account) return { ok: false, error: explain(failed, provider), help: provider.help || "", needServers: !!provider.guess };

    // Reading works. Sending is checked too, but is no reason to turn anyone away.
    let warning = "";
    const out = mailer(account, pass);
    try { await out.verify(); } catch (e) { warning = "You can read this mail, but sending is not working yet: " + explain(e, provider); } finally { out.close(); }

    drop(address);
    account.secret = lock(address, pass);
    accounts = accounts.filter((a) => a.address !== address).concat(account);
    save();
    return { ok: true, address, provider: provider.id, title: provider.title, canSend: !warning, warning };
  }

  async function handle(path, b) {
    if (path === "/detect") return { ok: true, provider: publicView(await detect(b.address, mxOf)) };
    if (path === "/connect") return connect(b);
    if (path === "/open") return openInBrowser(b.url);
    const about = /^\/secret\/(set|get|forget|list)$/.exec(path);
    if (about) return secret[about[1]](b);
    if (path === "/forget") {
      const a = find(b.address);
      if (a) { drop(a.address); accounts = accounts.filter((x) => x !== a); save(); }
      return { ok: true };
    }
    if (path === "/call") {
      const a = find(b.args && b.args.account);
      if (!a) return { ok: false, error: "This mailbox is not connected on this computer. Connect it on Accounts." };
      if (!Object.prototype.hasOwnProperty.call(tools, b.tool)) return { ok: false, error: "unknown tool" };
      const provider = PROVIDERS.find((p) => p.id === a.provider) || { id: "other" };
      try { return await tools[b.tool](a, b.args || {}); } catch (e) { return { ok: false, error: explain(e, provider) }; }
    }
    return null;
  }
  return { handle, close: () => [...open.keys()].forEach(drop) };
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
