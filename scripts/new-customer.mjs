#!/usr/bin/env node
// Set up the AIME that each paying customer bought: their own database, their own
// copy of the Worker, their own address, and a letter saying where it is.
//
//   node scripts/new-customer.mjs            set up everyone who has paid and has no AIME yet
//   node scripts/new-customer.mjs --list     only show who is waiting, who is live, who stopped
//   node scripts/new-customer.mjs --watch    keep looking, once a minute
//   node scripts/new-customer.mjs --update   put today's code on every customer's AIME
//   node scripts/new-customer.mjs --gift ada  set up ada's AIME free: they signed up, nobody pays
//   node scripts/new-customer.mjs --stop ada turn off ada's address (their data is kept)
//
// Uses wrangler's own sign-in (npx wrangler login). Safe to run again: each step
// looks for what is already there, and a customer is marked ready only at the end.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SETTINGS = {
  mailDomain: process.env.AIME_MAIL_DOMAIN || "agents.luminousworksllc.com",
  zone: process.env.AIME_MAIL_ZONE || "luminousworksllc.com",
  site: process.env.AIME_SITE || "https://aime-site-bxe.pages.dev",
  shop: "aime", // the D1 database the website writes
  replies: 1000,
};

export const workerName = (handle) => "aime-" + handle;
export const addressOf = (handle, s = SETTINGS) => handle + "@" + s.mailDomain;
const okHandle = (h) => /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/.test(String(h || ""));
const okId = (v) => /^[0-9a-f-]{36}$/.test(String(v || ""));

/** The wrangler settings of one customer's AIME. Nothing secret is in it. */
export function hostedConfig(c, databaseId, s = SETTINGS) {
  return {
    name: workerName(c.handle),
    main: join(root, "src", "index.js"),
    compatibility_date: "2026-10-09",
    compatibility_flags: ["nodejs_compat"],
    workers_dev: true,
    preview_urls: false,
    send_email: [{ name: "EMAIL" }],
    ai: { binding: "AI" },
    d1_databases: [{ binding: "DB", database_name: workerName(c.handle), database_id: databaseId }],
    durable_objects: { bindings: [{ name: "EmailAgent", class_name: "EmailAgent" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["EmailAgent"] }],
    vars: {
      AIME_FROM_NAME: "AIME",
      AIME_OWNER: c.email,
      AIME_OWNER_NAME: c.name || "",
      AIME_ADDRESS: addressOf(c.handle, s),
      AIME_DOMAIN: "aime.invalid", // the crew's mailboxes are inside their AIME, not on our domain
      AIME_AGENTS: "claude,chatgpt,gemini",
      AIME_REPLIES_PER_MONTH: String(s.replies),
      AIME_SITE: s.site,
      AIME_CUSTOMER: c.id,
      AIME_HELP: "owner@luminousworksllc.com",
    },
    observability: { enabled: true },
    triggers: { crons: ["0 */6 * * *"] },
  };
}

export function welcomeLetter(c, url, s = SETTINGS) {
  const first = String(c.name || "").trim().split(/\s+/)[0];
  return [
    first ? `Hi ${first},` : "Hello,",
    "",
    "Your AIME is ready.",
    "",
    `Its address:      ${addressOf(c.handle, s)}`,
    `Sign in here:     ${url}/login`,
    "",
    "To use it in the AIME app on your computer, the app asks for three things:",
    `   Your AIME address:  ${url}`,
    "   Your email:         type your email (any name works)",
    "   Password:           the one you chose on the website when you signed up",
    "You can paste the address exactly as it is here; the app sorts out the rest.",
    "",
    `If you don't remember your password, press "Forgot your password?" on the signup page. You can also always get in from ${s.site}: press Sign in.`,
    "",
    `Try it now: send a letter to ${addressOf(c.handle, s)} from this address, and AIME will answer. When somebody new writes, they get one polite acknowledgement and wait in People until you approve them.`,
    "",
    `Your plan includes ${s.replies.toLocaleString("en-US")} replies a month. If you ever need more, you can add them under Settings > You.`,
    "",
    "Questions, or something not working? Write to owner@luminousworksllc.com. A person reads it.",
    "",
    "Tony Cunningham",
    "Luminous Works",
  ].join("\n");
}

// ---------- wrangler ----------
// Run by Node on its own file: no shell, so nothing a customer typed is ever read as a command.
function wrangler(args, { ok = true, cwd = root } = {}) {
  const r = spawnSync(process.execPath, [join(root, "node_modules", "wrangler", "bin", "wrangler.js"), ...args], {
    cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1" },
  });
  if (r.error) throw r.error;
  if (r.status !== 0 && ok) throw new Error("wrangler " + args.slice(0, 4).join(" ") + " failed:\n" + (r.stderr || r.stdout || "").trim().slice(-1500));
  return { status: r.status, out: (r.stdout || "") + "\n" + (r.stderr || ""), stdout: r.stdout || "" };
}
const jsonIn = (text) => { const i = text.search(/^[\[{]/m); if (i < 0) throw new Error("No answer from wrangler: " + text.slice(0, 300)); return JSON.parse(text.slice(i)); };
const sql = (q) => jsonIn(wrangler(["d1", "execute", SETTINGS.shop, "--remote", "--json", "--yes", "--command", q]).stdout)[0].results || [];

function customers() {
  // Older tables have fewer columns until the website's first signup adds them.
  const have = new Set(sql("SELECT name FROM pragma_table_info('customers')").map((r) => r.name));
  if (!have.has("paid_plan") || !have.has("site_key")) return [];
  return sql("SELECT id, email, name, handle, password_hash, salt, rounds, paid_plan, paid_at, ended_at, ready_at, url, site_key FROM customers WHERE paid_plan IS NOT NULL ORDER BY paid_at");
}

function databaseFor(name) {
  const found = () => jsonIn(wrangler(["d1", "list", "--json"]).stdout).find((d) => d.name === name);
  let d = found();
  if (!d) { wrangler(["d1", "create", name]); d = found(); }
  if (!d) throw new Error("The database " + name + " was made but is not listed.");
  return d.uuid;
}

function ruleFor(address) {
  const { stdout } = wrangler(["email", "routing", "rules", "list", SETTINGS.zone]);
  return stdout.toLowerCase().includes(address.toLowerCase());
}

async function setUp(c, { letter = true } = {}) {
  if (!okHandle(c.handle) || !okId(c.id)) throw new Error("This account has no usable address: " + c.email);
  const name = workerName(c.handle);
  const say = (t) => console.log("   " + t);
  const db = databaseFor(name); say("database");
  let key = /^[0-9a-f]{64}$/.test(c.site_key || "") ? c.site_key : "";
  if (!key) { key = randomBytes(32).toString("hex"); sql(`UPDATE customers SET site_key = '${key}' WHERE id = '${c.id}'`); }

  const dir = mkdtempSync(join(tmpdir(), "aime-customer-"));
  let url = "";
  try {
    const config = join(dir, "wrangler.json"), secrets = join(dir, "secrets.json");
    writeFileSync(config, JSON.stringify(hostedConfig(c, db), null, 2));
    // Their password is never known to us: only the slow hash the website kept.
    const put = { AIME_OWNER_PASS: `${c.rounds || 100000}$${c.salt}$${c.password_hash}`, AIME_SITE_KEY: key };
    // Signs reply routing; made once, so an update does not break letters in flight.
    if (!c.ready_at) put.EMAIL_SECRET = randomBytes(32).toString("hex");
    writeFileSync(secrets, JSON.stringify(put), { mode: 0o600 });
    const { out } = wrangler(["deploy", "--config", config, "--secrets-file", secrets]);
    url = (out.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i) || [])[0] || c.url || "";
  } finally { rmSync(dir, { recursive: true, force: true }); }
  if (!url) throw new Error("It deployed, but wrangler gave no address for it.");
  say("AIME at " + url);

  const address = addressOf(c.handle);
  if (!ruleFor(address)) {
    wrangler(["email", "routing", "rules", "create", SETTINGS.zone, "--name", name, "--match-type", "literal", "--match-field", "to", "--match-value", address, "--action-type", "worker", "--action-value", name]);
  }
  say("mail to " + address);

  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    try { up = (await fetch(url + "/health", { signal: AbortSignal.timeout(5000) })).ok && (await fetch(url + "/login")).ok && (await fetch(url + "/api/settings")).status === 401; } catch (e) {}
    if (!up) await new Promise((r) => setTimeout(r, 3000));
  }
  if (!up) throw new Error(url + " does not answer yet. Run this again in a few minutes.");
  say("answers, and asks for a sign-in");

  sql(`UPDATE customers SET ready_at = COALESCE(ready_at, '${new Date().toISOString()}'), url = '${url}' WHERE id = '${c.id}'`);
  if (letter) {
    const r = wrangler(["email", "sending", "send", "--from", "aime@" + SETTINGS.mailDomain, "--from-name", "AIME", "--reply-to", "owner@luminousworksllc.com", "--to", c.email, "--subject", "Your AIME is ready", "--text", welcomeLetter(c, url)], { ok: false });
    if (r.status === 0) say("letter sent to " + c.email);
    else console.log("   THE LETTER DID NOT GO OUT. Send this to " + c.email + " yourself:\n\n" + welcomeLetter(c, url) + "\n\n   Why: " + r.out.trim().slice(-400));
  }
}

async function round(list) {
  const all = customers();
  const waiting = all.filter((c) => !c.ready_at && !c.ended_at), live = all.filter((c) => c.ready_at && !c.ended_at), over = all.filter((c) => c.ended_at);
  if (list) {
    const row = (c) => console.log("   " + (c.handle || "?").padEnd(20) + c.email + (c.url ? "  " + c.url : ""));
    for (const [title, rows] of [["Paid, waiting to be set up", waiting], ["Live", live], ["Stopped paying", over]]) { console.log(title + ": " + rows.length); rows.forEach(row); }
    if (all.length) {
      const lost = sql("SELECT type, email, subscription, at FROM payments WHERE type IN ('BILLING.SUBSCRIPTION.ACTIVATED','checkout.session.completed') AND (subscription IS NULL OR subscription NOT IN (SELECT stripe_customer FROM customers WHERE stripe_customer IS NOT NULL)) ORDER BY at DESC LIMIT 20");
      if (lost.length) { console.log("PAID, BUT MATCHES NO ACCOUNT: " + lost.length); lost.forEach((p) => console.log("   " + p.at + "  " + (p.email || "no email") + "  " + (p.subscription || ""))); }
    }
    return 0;
  }
  let failed = 0;
  for (const c of waiting) {
    console.log("\n" + (c.name || c.email) + " <" + c.email + ">");
    try { await setUp(c); console.log("   READY"); } catch (e) { failed++; console.log("   NOT READY: " + e.message); }
  }
  if (!waiting.length) console.log(new Date().toLocaleTimeString() + "  Nobody is waiting. " + live.length + " live.");
  return failed;
}

async function main(args) {
  if (args[0] === "--stop") {
    const handle = String(args[1] || "");
    if (!okHandle(handle)) throw new Error("Say whose address to stop: --stop ada");
    const { stdout } = wrangler(["email", "routing", "rules", "list", SETTINGS.zone]);
    const at = stdout.toLowerCase().indexOf(addressOf(handle));
    const ids = [...stdout.matchAll(/\b[0-9a-f]{32}\b/g)].filter((m) => m.index < at);
    if (at < 0) return console.log(addressOf(handle) + " has no mail rule: it is already off.");
    if (!ids.length) throw new Error("Could not read the rule's id. Turn it off in Cloudflare: Email Routing > Routing rules > " + addressOf(handle));
    console.log("Delete this rule to stop " + addressOf(handle) + " (their data stays):\n   npx wrangler email routing rules delete " + SETTINGS.zone + " " + ids.at(-1)[0] + "\nCheck it names the right address first:\n\n" + stdout);
    return;
  }
  if (args[0] === "--gift") {
    const handle = String(args[1] || "");
    if (!okHandle(handle)) throw new Error("Say whose AIME is free: --gift ada");
    const found = sql(`SELECT id, email, paid_plan FROM customers WHERE handle = '${handle}'`)[0];
    if (!found) throw new Error("Nobody has signed up for " + addressOf(handle) + " yet. Fill in the form on the website first; stop at PayPal.");
    if (found.paid_plan) console.log(addressOf(handle) + " already has a plan.");
    else {
      sql(`UPDATE customers SET paid_plan = 'personal', paid_at = '${new Date().toISOString()}' WHERE id = '${found.id}' AND paid_plan IS NULL`);
      sql(`INSERT OR IGNORE INTO payments (id, type, customer, email, at) VALUES ('gift-${found.id}', 'GIFT', '${found.id}', NULL, '${new Date().toISOString()}')`);
      console.log(addressOf(handle) + " is free, for " + found.email);
    }
  }
  if (args.includes("--update")) {
    for (const c of customers().filter((x) => x.ready_at && !x.ended_at)) { console.log("\n" + c.handle); await setUp(c, { letter: false }); }
    return;
  }
  if (args.includes("--watch")) {
    console.log("Watching for new customers. Ctrl+C stops it.");
    for (;;) { try { await round(false); } catch (e) { console.log("   " + e.message); } await new Promise((r) => setTimeout(r, 60000)); }
  }
  process.exitCode = (await round(args.includes("--list"))) ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
