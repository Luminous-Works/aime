// The mail itself: finding a provider, signing in, reading, sending, sorting out
// and throwing away, over IMAP and SMTP. Two things run it: the helper beside
// AIME Desktop (scripts/mail-hub.mjs, passwords in a file) and a hosted AIME
// (src/hosted-mail.js, passwords in its own database). Where the accounts are
// kept is theirs; what happens to the mail is here, once.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { scanRows } from "./senders.js";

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
export async function detect(address, mxOf = async () => []) {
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

// ---------- the accounts ----------

export const isLoopback = (host) => /^(127\.\d+\.\d+\.\d+|localhost|::1)$/.test(host);

/** `accounts` is the saved list; `save(list)` keeps a changed one. `hosted`: on a
    server of ours, where only public mail servers on their usual ports may be named. */
export function createMail({ accounts, save, key, imapOptions = {}, mxOf, hosted = false }) {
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
      if (o.idle && o.idle.unref) o.idle.unref();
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

  const uidList = (ids) => [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 1000);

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
      const p = await simpleParser(m.source, { skipImageLinks: false });
      // Opened is read, here and on every other device, as in any mail app.
      await c.messageFlagsAdd(uid, ["\\Seen"], { uid: true }).catch(() => {});
      // Pictures inside the letter are already in its HTML as data (simpleParser puts them
      // there); photos sent along are shown under it, up to a few megabytes.
      let left = 3500000;
      const isPic = (x) => /^image\/(png|jpe?g|gif|webp)$/i.test(x.contentType) && !x.related;
      const pictures = p.attachments.filter(isPic).slice(0, 8).filter((x) => (left -= x.size * 1.4) > 0);
      return {
        html: p.html ? String(p.html).slice(0, 5000000) : "", pictures: pictures.map((x) => ({ name: x.filename || "", url: "data:" + x.contentType.toLowerCase() + ";base64," + x.content.toString("base64") })),
        ok: true, id: uid, messageId: p.messageId || "", subject: p.subject || "(no subject)", from: person(m.envelope.from), reply_to: person(m.envelope.replyTo), to: person(m.envelope.to),
        at: p.date ? p.date.toISOString() : "", body: (p.text || "(This message has no text.)").slice(0, 100000),
        attachments: p.attachments.filter((x) => !x.related && !pictures.includes(x)).map((x) => ({ name: x.filename || "file", size: x.size })),
      };
    }),
    // One stretch of the inbox, newest first: who wrote, how often, and how to make
    // them stop. `cursor` is the sequence number to go down from.
    scanSenders: (a, { cursor, limit }) => withInbox(a, async (c) => {
      const total = c.mailbox.exists, top = Math.min(Number(cursor) || total, total), n = Math.max(1, Math.min(Number(limit) || 500, 1000));
      if (!total || top < 1) return { ok: true, total, seen: 0, next: null, rows: [] };
      const from = Math.max(1, top - n + 1), found = [];
      for await (const m of c.fetch(`${from}:${top}`, { uid: true, envelope: true, headers: ["list-unsubscribe", "list-unsubscribe-post"] })) {
        const p = ((m.envelope && m.envelope.from) || [])[0] || {};
        const h = {};
        for (const line of String(m.headers || "").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) { const k = /^([\w-]+):\s*(.*)$/.exec(line); if (k) h[k[1].toLowerCase()] = k[2]; }
        found.push({ id: String(m.uid), addr: p.address || "", name: p.name || "", subject: (m.envelope && m.envelope.subject) || "", at: m.envelope && m.envelope.date && !isNaN(new Date(m.envelope.date)) ? new Date(m.envelope.date).toISOString() : "", list: h["list-unsubscribe"] || "", post: h["list-unsubscribe-post"] || "" });
      }
      return { ok: true, total, seen: found.length, next: from > 1 ? from - 1 : null, rows: scanRows(found.reverse()) };
    }),
    // To the Trash, never gone for good: the provider empties that in its own time.
    trashMessages: (a, { ids }) => withInbox(a, async (c) => {
      const uids = uidList(ids);
      if (!uids.length) return { ok: true, moved: 0, undo: null };
      const bin = (await c.list()).find((b) => b.specialUse === "\\Trash");
      if (!bin) return { ok: false, error: "This mailbox has no Trash folder, so nothing was deleted." };
      const r = await c.messageMove(uids.join(","), bin.path, { uid: true });
      if (!r) return { ok: false, error: "The mail server did not move them. Nothing was deleted." };
      const now = r.uidMap ? [...r.uidMap.values()].map(String) : [];
      return { ok: true, moved: r.uidMap ? now.length : uids.length, undo: now.length ? { box: bin.path, ids: now } : null };
    }),
    restoreMessages: (a, { undo }) => withInbox(a, async (c) => {
      const uids = uidList(undo && undo.ids), bin = (await c.list()).find((b) => b.specialUse === "\\Trash");
      if (!uids.length || !bin || bin.path !== undo.box) return { ok: false, error: "There is nothing to put back." };
      const held = await c.getMailboxLock(bin.path);
      try { const r = await c.messageMove(uids.join(","), "INBOX", { uid: true }); return r ? { ok: true, moved: uids.length } : { ok: false, error: "The mail server did not put them back. They are in Trash." }; } finally { held.release(); }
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
    if (hosted && (![465, 587, 993].includes(p) || isLoopback(host) || !host.includes(".") || /^[\d.:]+$/.test(host) || /\.(local|internal|localhost)$/.test(host))) throw new Error("Use your mail provider's public server name.");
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
    await save(accounts);
    return { ok: true, address, provider: provider.id, title: provider.title, canSend: !warning, warning };
  }

  async function handle(path, b) {
    if (path === "/detect") return { ok: true, provider: publicView(await detect(b.address, mxOf)) };
    if (path === "/connect") return connect(b);
    if (path === "/forget") {
      const a = find(b.address);
      if (a) { drop(a.address); accounts = accounts.filter((x) => x !== a); await save(accounts); }
      return { ok: true };
    }
    if (path === "/call") {
      const a = find(b.args && b.args.account);
      if (!a) return { ok: false, error: "This mailbox is not connected here. Connect it on Accounts." };
      if (!Object.prototype.hasOwnProperty.call(tools, b.tool)) return { ok: false, error: "unknown tool" };
      const provider = PROVIDERS.find((p) => p.id === a.provider) || { id: "other" };
      try { return await tools[b.tool](a, b.args || {}); } catch (e) { return { ok: false, error: explain(e, provider) }; }
    }
    return null;
  }
  return { handle, lock, unlock, close: () => [...open.keys()].forEach(drop) };
}
