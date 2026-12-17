import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost as signup } from "../site/functions/api/signup.js";
import { onRequestPost as checkout } from "../site/functions/api/checkout.js";
import { onRequestPost as hook } from "../site/functions/api/paypal-webhook.js";
import { onRequestGet as replies } from "../site/functions/api/replies.js";
import { onRequestPost as waitlist } from "../site/functions/api/waitlist.js";
import { usage, mayReply, ownerPasswordOk, fromAnotherSite, refreshBought } from "../src/plan.js";
import { setSetting } from "../src/settings.js";
import { ownerOf } from "../src/owner.js";
import { logMessage, personThread } from "../src/db.js";
import { readFileSync } from "node:fs";
import { hostedConfig, welcomeLetter } from "../scripts/new-customer.mjs";

// Cloudflare's D1, on the SQLite inside Node.
function d1() {
  const db = new DatabaseSync(":memory:");
  return { prepare(sql) {
    let b = [];
    const s = { bind: (...a) => { b = a; return s; },
      first: async () => db.prepare(sql).get(...b) || null,
      all: async () => ({ results: db.prepare(sql).all(...b) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...b).changes) } }) };
    return s;
  } };
}
const post = (body, headers = {}) => new Request("https://site.test/api/x", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const ADA = { name: "Ada Lovelace", email: "Ada@Example.com", password: "correct horse", handle: "Ada" };
const make = async (DB, over = {}) => { const r = await signup({ request: post({ ...ADA, ...over }), env: { DB } }); return { status: r.status, ...(await r.json()) }; };
const row = (DB, id) => DB.prepare("SELECT * FROM customers WHERE id = ?").bind(id).first();
const PP = { PAYPAL_CLIENT_ID: "i", PAYPAL_CLIENT_SECRET: "s", PAYPAL_WEBHOOK_ID: "w", PAYPAL_PLAN_PERSONAL: "P-1" };

// PayPal, as its own documentation describes the answers.
function fakePaypal(t, capture) {
  const real = globalThis.fetch, calls = [];
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, o = {}) => {
    calls.push({ url: String(url), body: o.body });
    const j = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (/oauth2/.test(url)) return j({ access_token: "t" });
    if (/verify-webhook/.test(url)) return j({ verification_status: JSON.parse(o.body).transmission_sig === "good" ? "SUCCESS" : "FAILURE" });
    if (/capture$/.test(url)) return j(capture);
    return j({ id: "X", links: [{ rel: "approve", href: "https://paypal.test/approve" }] });
  };
  return calls;
}
const event = (DB, ev, sig = "good") => hook({ request: post(ev, { "paypal-transmission-sig": sig }), env: { DB, ...PP } }).then((r) => r.json());

test("signup holds the address, and is not a payment", async () => {
  const DB = d1(), a = await make(DB);
  assert.equal(a.status, 201); assert.equal(a.handle, "ada"); assert.equal(a.email, "ada@example.com");
  assert.equal((await row(DB, a.customer)).paid_plan, null);
  for (const [over, why] of [[{ handle: "claude" }, /kept for us/], [{ handle: "a" }, /3 to 30/], [{ handle: "x'; DROP" }, /3 to 30/], [{ password: "short" }, /10 characters/], [{ name: "" }, /name/], [{ email: "a'b@c.d" }, /email/], [{ plan: "executive" }, /Personal/]]) {
    const r = await make(DB, { email: "b@example.com", ...over }); assert.equal(r.status, 400); assert.match(r.error, why);
  }
  assert.equal((await make(DB, { email: "b@example.com" })).status, 409); // ada is taken
  assert.equal((await make(DB, { email: "b@example.com", handle: "tony" })).status, 400);
  assert.equal((await make(DB, { email: "Owner@LuminousWorksLLC.com", handle: "tony" })).status, 201);
});
test("someone who left before paying can come back, with the same password only", async () => {
  const DB = d1(), a = await make(DB);
  const again = await make(DB, { handle: "ada-l" });
  assert.equal(again.status, 200); assert.equal(again.customer, a.customer); assert.equal(again.handle, "ada-l");
  assert.equal((await make(DB, { password: "somebody else" })).status, 409);
});
test("checkout needs an account, and Executive is not on sale", async (t) => {
  fakePaypal(t); const env = { ...PP };
  const ask = (b) => checkout({ request: post({ provider: "paypal", ...b }), env });
  assert.equal((await ask({ plan: "personal" })).status, 400);
  assert.equal((await ask({ plan: "executive", customer: "c" })).status, 400);
  assert.equal((await (await ask({ plan: "personal", customer: "c" })).json()).url, "https://paypal.test/approve");
});
test("PayPal's events: paid, renewed, stopped; a forged one does nothing", async (t) => {
  fakePaypal(t); const DB = d1(), { customer } = await make(DB);
  const start = { id: "E1", event_type: "BILLING.SUBSCRIPTION.ACTIVATED", resource: { id: "I-1", custom_id: customer + ":personal", subscriber: { email_address: "other@paypal.com" } } };
  assert.equal((await event(DB, start, "bad")).error, "bad signature");
  assert.equal((await row(DB, customer)).paid_plan, null);
  assert.equal((await event(DB, start)).updated, 1);
  assert.equal((await row(DB, customer)).paid_plan, "personal");
  // A renewal carries the payment's own id and the subscription's.
  assert.equal((await event(DB, { id: "E2", event_type: "PAYMENT.SALE.COMPLETED", resource: { id: "SALE9", billing_agreement_id: "I-1" } })).updated, 1);
  assert.equal((await row(DB, customer)).stripe_customer, "I-1");
  assert.equal((await event(DB, { id: "E3", event_type: "BILLING.SUBSCRIPTION.CANCELLED", resource: { id: "I-old", custom_id: customer + ":personal" } })).updated, 0);
  assert.equal((await event(DB, { id: "E4", event_type: "BILLING.SUBSCRIPTION.CANCELLED", resource: { id: "I-1", custom_id: customer + ":personal" } })).updated, 1);
  assert.ok((await row(DB, customer)).ended_at);
  assert.equal((await event(DB, { id: "E5", event_type: "BILLING.SUBSCRIPTION.ACTIVATED", resource: { id: "I-7", custom_id: "" } })).updated, 0);
  assert.equal((await DB.prepare("SELECT COUNT(*) AS n FROM payments WHERE subscription = 'I-7'").first()).n, 1); // not lost
});
test("a pack of replies is paid for once and counted once", async (t) => {
  const DB = d1(), { customer } = await make(DB), amount = { value: "5.00", currency_code: "USD" };
  fakePaypal(t, { purchase_units: [{ payments: { captures: [{ id: "CAP1", status: "COMPLETED", custom_id: customer + ":replies", amount }] } }] });
  const get = (q, h = {}) => replies({ request: new Request("https://site.test/api/replies" + q, { headers: h }), env: { DB, ...PP } });
  assert.match((await get("?customer=" + customer)).headers.get("location"), /unknown/); // has not bought a plan
  await DB.prepare("UPDATE customers SET paid_plan = 'personal', site_key = ? WHERE id = ?").bind("a".repeat(64), customer).run();
  assert.equal((await get("?customer=" + customer)).headers.get("location"), "https://paypal.test/approve");
  assert.match((await get("?token=ORDER1234567")).headers.get("location"), /paid=1/);
  await event(DB, { id: "E9", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP1", custom_id: customer + ":replies", amount } });
  await event(DB, { id: "E10", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP2", custom_id: customer + ":replies", amount: { ...amount, value: "0.01" } } });
  assert.equal((await (await get("", { authorization: "Bearer " + "a".repeat(64) })).json()).bought, 1000);
  assert.equal((await get("", { authorization: "Bearer " + "b".repeat(64) })).status, 401);
});
test("the waiting list takes a name once", async () => {
  const DB = d1();
  for (let i = 0; i < 2; i++) assert.equal((await waitlist({ request: post({ email: "boss@co.com" }), env: { DB } })).status, 200);
  assert.equal((await DB.prepare("SELECT COUNT(*) AS n FROM waitlist").first()).n, 1);
});

test("1,000 a month, then the bought ones, which carry over", async () => {
  const DB = d1(), env = { AIME_REPLIES_PER_MONTH: "3" }, dec = new Date("2026-12-20T00:00:00Z"), jan = new Date("2027-01-05T00:00:00Z");
  assert.equal(await mayReply(DB, {}), true);
  await DB.prepare("CREATE TABLE messages (direction TEXT, created_at TEXT)").run();
  const reply = (at) => DB.prepare("INSERT INTO messages VALUES ('out', ?)").bind(at).run();
  for (let i = 0; i < 3; i++) await reply("2026-12-1" + i + "T00:00:00.000Z");
  assert.equal(await mayReply(DB, env, dec), false);
  assert.equal(await mayReply(DB, env, jan), true); // a new month
  await setSetting(DB, "replies_bought", "2");
  assert.deepEqual(await usage(DB, env, dec), { used: 3, limit: 3, extra: 2, left: 2 });
  await reply("2026-12-19T00:00:00.000Z"); // uses one of the two
  assert.deepEqual(await usage(DB, env, jan), { used: 0, limit: 3, extra: 1, left: 4 });
});
test("their AIME learns of a pack from the site, and survives the site being down", async () => {
  const DB = d1(), env = { AIME_REPLIES_PER_MONTH: "1", AIME_SITE: "https://site.test", AIME_SITE_KEY: "k" };
  await DB.prepare("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)").run(); // src makes it once per process
  await refreshBought(DB, env, { now: 1e12, fetchImpl: async () => new Response('{"bought":1000}') });
  assert.equal((await usage(DB, env)).extra, 1000);
  await refreshBought(DB, env, { now: 2e12, fetchImpl: async () => { throw new Error("down"); } });
  assert.equal((await usage(DB, env)).extra, 1000);
});
test("the password from signup opens their AIME, and only that one", async () => {
  const DB = d1(), { customer } = await make(DB, { password: "pässword ten" }), c = await row(DB, customer);
  const env = { AIME_OWNER_PASS: `${c.rounds}$${c.salt}$${c.password_hash}` };
  const ask = (p) => ownerPasswordOk(new Request("https://a.test/", { headers: { authorization: "Basic " + Buffer.from("ada@example.com:" + p).toString("base64") } }), env);
  assert.equal(await ask("wrong"), false); assert.equal(await ask("pässword ten"), true); assert.equal(await ask("pässword ten"), true); assert.equal(await ask(""), false);
  assert.equal(await ownerPasswordOk(new Request("https://a.test/"), env), false);
  assert.equal(await ownerPasswordOk(new Request("https://a.test/", { headers: { authorization: "Basic " + btoa("a:") } }), {}), false);
});
test("another website cannot act through a signed-in browser", () => {
  const r = (h, method = "POST") => fromAnotherSite(new Request("https://a.test/api/settings", { method, headers: h }));
  assert.equal(r({ "sec-fetch-site": "cross-site" }), true); assert.equal(r({ "sec-fetch-site": "same-origin" }), false);
  assert.equal(r({ origin: "https://evil.test" }), true); assert.equal(r({}), false); assert.equal(r({ "sec-fetch-site": "cross-site" }, "GET"), false);
});
test("a hosted AIME is the customer's: their name, their address, none of our crew", () => {
  const c = { id: "1", handle: "ada", email: "ada@gmail.com", name: "Ada Lovelace" }, cfg = hostedConfig(c, "db");
  const o = ownerOf(cfg.vars);
  assert.equal(o.mailbox, "ada@agents.luminousworksllc.com"); assert.equal(o.email, "ada@gmail.com"); assert.equal(o.domain, "aime.invalid");
  assert.doesNotMatch(JSON.stringify({ ...cfg.vars, AIME_HELP: "" }), /tony|pickle|owner@/i);
  assert.equal(cfg.d1_databases[0].database_name, "aime-ada");
  assert.match(welcomeLetter(c, "https://x.workers.dev"), /Hi Ada,[\s\S]*ada@agents/);
  // The letter tells a first-timer exactly what the app will ask for, in the app's words.
  const letter = welcomeLetter(c, "https://x.workers.dev");
  assert.match(letter, /Your AIME address:\s+https:\/\/x\.workers\.dev\n/);
  assert.match(letter, /Password:\s+the one you chose on the website/);
});
test("one person's letters never reach another's reply", async () => {
  const DB = d1();
  await logMessage(DB, { thread: "ada@example.com", direction: "in", sender: "ada@example.com", subject: "s", body: "my salary is secret" });
  await logMessage(DB, { thread: "ada@example.com", direction: "out", sender: "ada@example.com", subject: "s", body: "noted" });
  await logMessage(DB, { thread: "bo@example.org", direction: "in", sender: "bo@example.org", subject: "s", body: "hello" });
  assert.deepEqual((await personThread(DB, "bo@example.org")).map((x) => x.text), ["hello"]);
  assert.deepEqual((await personThread(DB, "ada@example.com")).map((x) => x.role), ["user", "assistant"]);
  assert.doesNotMatch(readFileSync(new URL("../src/index.js", import.meta.url), "utf8"), /state\.thread/);
});
test("the sign-in page: password, cookie, forgotten password, sign out", async () => {
  const { serveSignIn, cookieOk } = await import("../src/signin.js");
  const DB = d1(), { customer } = await make(DB), c = await row(DB, customer), sent = [];
  await DB.prepare("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
  const env = { DB, EMAIL_SECRET: "s", AIME_OWNER: "ada@example.com", AIME_ADDRESS: "ada@a.test", AIME_OWNER_PASS: `${c.rounds}$${c.salt}$${c.password_hash}`, EMAIL: { send: async (m) => sent.push(m) } };
  const ask = (path, body, headers = {}) => { const u = "https://x.test" + path; return serveSignIn(new Request(u, body ? { method: "POST", headers, body: new URLSearchParams(body) } : { headers }), env, new URL(u)); };
  const cookieOf = (r) => r.headers.get("set-cookie").split(";")[0], known = (ck) => cookieOk(new Request("https://x.test/", { headers: { cookie: "a=b; " + ck } }), env);
  assert.equal(await serveSignIn(new Request("https://x.test/login"), { DB }, new URL("https://x.test/login")), null); // desktop and self-hosted
  assert.match(await (await ask("/login")).text(), /Welcome back[\s\S]*ada@a\.test/);
  assert.equal((await ask("/login", { password: "wrong one here" })).status, 401);
  const r = await ask("/login", { password: "correct horse" }); assert.equal(r.status, 303);
  assert.match(r.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax/);
  const ck = cookieOf(r); assert.equal(await known(ck), true); assert.equal(await known(ck.slice(0, -1) + (ck.endsWith("0") ? "1" : "0")), false); assert.equal(await known("x=y"), false);
  assert.equal((await ask("/login/forgot", { a: "1" }, { "sec-fetch-site": "cross-site" })).status, 403);
  await ask("/login/forgot", { a: "1" }); await ask("/login/forgot", { a: "1" });
  assert.equal(sent.length, 1); assert.equal(sent[0].to, "ada@example.com");
  const t = sent[0].text.match(/t=(\S+)/)[1];
  assert.equal((await ask("/login/new?t=" + ck.split("=")[1])).status, 400); // a sign-in is not a reset link
  assert.equal((await ask("/login/new", { t, password: "short" })).status, 400);
  const n = await ask("/login/new", { t, password: "a brand new one" }); assert.equal(n.status, 303);
  assert.equal(await known(ck), false); assert.equal(await known(cookieOf(n)), true); // old sign-ins end
  assert.equal((await ask("/login/new", { t, password: "once more please" })).status, 400); // once only
  assert.equal((await ask("/login", { password: "correct horse" })).status, 401);
  assert.equal((await ask("/login", { password: "a brand new one" })).status, 303);
  assert.match((await ask("/logout", { a: "1" })).headers.get("set-cookie"), /Max-Age=0/);
});
test("the website's Sign in finds your AIME, and says so when it is not ready", async () => {
  const { onRequestGet } = await import("../site/functions/api/signin.js");
  const DB = d1(), { customer } = await make(DB), ask = async (a) => { const r = await onRequestGet({ request: new Request("https://s.test/api/signin?address=" + encodeURIComponent(a)), env: { DB } }); return { s: r.status, ...(await r.json()) }; };
  assert.equal((await ask("ada")).s, 404);
  await DB.prepare("UPDATE customers SET paid_plan = 'personal' WHERE id = ?").bind(customer).run(); assert.equal((await ask("ada")).s, 409);
  await DB.prepare("UPDATE customers SET ready_at = 'x', url = 'https://aime-ada.w.workers.dev' WHERE id = ?").bind(customer).run();
  assert.equal((await ask(" Ada@agents.luminousworksllc.com ")).url, "https://aime-ada.w.workers.dev/login");
  assert.equal((await ask("ada@gmail.com")).s, 400);
});
test("a forged sender is nobody", async () => {
  const { senderVerdict: v } = await import("../src/sender.js");
  const AR = (x) => ({ key: "authentication-results", value: x }), cf = (x) => AR("mx.cloudflare.net; " + x), ada = "ada@example.com";
  const same = (headers, o = {}) => v({ headers, envelope: ada, from: "Ada <" + ada + ">", ...o });
  assert.equal(same([cf("spf=pass; dkim=pass; dmarc=pass")]), "verified");
  assert.equal(same([cf("dkim=pass header.d=example.com header.s=x; dmarc=pass header.from=example.com policy.dmarc=none; spf=none (mx.cloudflare.net: no SPF) smtp.helo=a; spf=pass smtp.mailfrom=" + ada)]), "verified");
  assert.equal(same([cf("spf=fail; dkim=none; dmarc=fail")]), "failed");
  assert.equal(same([cf("spf=softfail; dmarc=none")]), "failed");
  assert.equal(same([cf("spf=fail; dmarc=none"), cf("dmarc=pass")]), "failed"); // their own header under Cloudflare's
  assert.equal(same([cf("spf=fail (dmarc=pass); dmarc=fail")]), "failed"); // hidden in a comment
  assert.equal(same([cf("spf=pass; dmarc=pass")], { from: "mallory@evil.test" }), "failed"); // Ada on the envelope, a real pass for somebody else
  assert.equal(same([cf("spf=pass; dmarc=pass")], { envelope: "mallory@evil.test" }), "failed");
  assert.equal(same([cf("spf=fail; dkim=pass header.d=evil.test; dmarc=none")]), "failed"); // a good signature, the wrong signer
  assert.equal(same([cf("spf=fail; dkim=pass header.d=example.com; dmarc=none")]), "verified");
  assert.equal(same([cf("spf=pass; dmarc=none")]), "verified");
  assert.equal(v({ headers: [cf("spf=fail; dmarc=none")], envelope: "bounces@cf-bounce.a.test", from: ada, ours: "bounces@cf-bounce.a.test" }), "failed");
  assert.equal(same([]), "unchecked"); assert.equal(same([AR("mx.evil.test; dmarc=pass")]), "unchecked");
});
