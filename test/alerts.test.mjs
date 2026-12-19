import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ALERT_DEFAULTS, ALERT_TYPES, cleanAlerts, thread, answerTo, addReminder, openReminders, letterSent, poll, serveAlerts } from "../src/alerts.js";
import { ALERTS_SCRIPT, ALERTS_CSS } from "../src/alerts-view.js";
import { SOUNDS } from "../src/alert-sounds.js";
import { entities } from "../src/inboxes.js";
import { addressOf } from "../src/desk.js";
import { renderConsole } from "../src/console.js";

// One database for all of them: the modules make their tables once per process.
const db = new DatabaseSync(":memory:");
function d1() {
  db.exec("DROP TABLE IF EXISTS reminders");
  const st = (sql, args = []) => ({
    bind: (...a) => st(sql, a),
    run: async () => db.prepare(sql).run(...args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
  });
  return { prepare: (sql) => st(sql) };
}
const soon = () => new Date(Date.now() + 86400000).toISOString();
const past = (ms = 60000) => new Date(Date.now() - ms).toISOString();
const ahead = () => new Date(Date.now() + 1000).toISOString();
const news = (messages, looked = ["work"]) => async () => ({ messages, looked });

test("every kind of alert starts with a sound that exists", () => {
  assert.deepEqual(Object.keys(ALERT_DEFAULTS.sounds), ALERT_TYPES);
  for (const s of Object.values(ALERT_DEFAULTS.sounds)) assert.ok(SOUNDS[s], s);
  for (const [id, b64] of Object.entries(SOUNDS)) assert.ok(Buffer.from(b64, "base64").length > 1500, id);
  for (const id of Object.keys(SOUNDS)) assert.ok(ALERTS_SCRIPT.includes("'" + id + "':"), id + " has a name in the picker");
});
test("choices are cleaned: unknown sounds and odd volumes fall back", () => {
  const c = cleanAlerts({ volume: 900, sounds: { mail: "constructor", chat: "none" }, people: { " Dee@X.co ": "glow", "a@b.co": "nope" }, inboxes: null });
  assert.equal(c.volume, 100); assert.equal(c.sounds.mail, "dewdrop"); assert.equal(c.sounds.chat, "none");
  assert.deepEqual(c.people, { "dee@x.co": "glow" }); assert.equal(c.on, true);
  assert.equal(cleanAlerts(null).volume, 70); assert.equal(cleanAlerts({ volume: 0 }).volume, 0);
});
test("the same thread, however many times it was answered", () => {
  assert.equal(thread("Re: RE: Fwd: The  quote"), "the quote");
  assert.notEqual(thread("Automatic reply: The quote"), "the quote");
});
test("an answer is from them, later, in the same thread", () => {
  const r = { peer: "dee@x.co", subject: "Re: The quote", created_at: "2026-12-17T10:00:00Z" };
  const m = (from, at, subject = "RE: The quote") => ({ from, at, subject });
  assert.ok(answerTo(r, [m("Dee <Dee@x.co>", "Thu, 17 Dec 2026 11:00:00 +0000")]));
  assert.equal(answerTo(r, [m("dee@x.co", "2026-12-17T09:59:00Z")]), null, "the letter that was answered");
  assert.equal(answerTo(r, [m("sam@x.co", "2026-12-17T11:00:00Z")]), null);
  assert.equal(answerTo(r, [m("dee@x.co", "2026-12-17T11:00:00Z", "Automatic reply: The quote")]), null);
});
test("a reminder closes itself when the answer lands, and says so once", async () => {
  const db = d1(), env = { DB: db };
  const sent = await letterSent(db, { account: "work", to: "Dee <dee@x.co>", subject: "The quote", remind_at: soon() });
  assert.equal(sent.ok, true);
  assert.equal((await poll(env, null, 1, news([]))).reminders.length, 1);
  const r = await poll(env, null, 1, news([{ id: 7, account: "work", incoming: true, from: "Dee <dee@x.co>", subject: "Re: The quote", at: ahead(), unread: true, rank: "normal" }]));
  assert.equal(r.reminders.length, 0);
  assert.equal(r.answered.length, 1); assert.equal(r.answered[0].peer, "dee@x.co");
  assert.equal(r.mail[0].addr, "dee@x.co");
});
test("one that comes due looks through the mailbox before it bothers anyone", async () => {
  const db = d1(), env = { DB: db }; let asked = 0;
  await addReminder(db, { kind: "waiting", account: "work", peer: "dee@x.co", subject: "The quote", due_at: past() });
  await db.prepare("UPDATE reminders SET created_at = ?").bind(past(7200000)).run();
  await poll(env, null, 0, news([])); // makes the other tables
  const { saveAccount } = await import("../src/inboxes.js");
  await saveAccount(db, { name: "work", address: "me@x.co", kind: "mail", server: "mailhub", list_tool: "l", find_tool: "findMessage" });
  await db.prepare("UPDATE reminders SET looked_at = NULL").run();
  const call = (found) => async (c) => { asked++; assert.equal(c.args.query, "dee@x.co"); return { ok: true, result: { content: [{ type: "text", text: JSON.stringify({ messages: found }) }] } }; };
  assert.equal((await poll(env, call([]), 1, news([]))).reminders.length, 1);
  await poll(env, call([]), 1, news([]));
  assert.equal(asked, 1, "searched once, not at every look");
  await db.prepare("UPDATE reminders SET looked_at = NULL").run();
  assert.equal((await poll(env, call([{ from: "dee@x.co", subject: "re: the quote", at: past(60000) }]), 1, news([]))).reminders.length, 0);
});
test("what you owe closes when you answer it, and not when you write about something else", async () => {
  const db = d1();
  await addReminder(db, { kind: "owe", account: "work", peer: "dee@x.co", subject: "The quote", due_at: soon() });
  await letterSent(db, { account: "work", to: "dee@x.co", subject: "Lunch" });
  assert.equal((await openReminders(db)).length, 1);
  await letterSent(db, { account: "work", to: "Dee <dee@x.co>", subject: "Re: The quote" });
  assert.equal((await openReminders(db)).length, 0);
});
test("choosing again moves a reminder instead of adding one; bad ones are refused", async () => {
  const db = d1(), b = { kind: "owe", peer: "dee@x.co", subject: "Hi" };
  await addReminder(db, { ...b, due_at: soon() });
  await addReminder(db, { ...b, subject: "Re: Hi", due_at: soon() });
  assert.equal((await openReminders(db)).length, 1);
  assert.equal((await addReminder(db, { ...b, due_at: "whenever" })).ok, false);
  assert.equal((await addReminder(db, { kind: "note", subject: " ", due_at: soon() })).ok, false);
});
test("the poll leaves out what went out, and the owner's own letters to AIME", async () => {
  const db = d1(), env = { DB: db, AIME_OWNER: "ada@example.com" };
  const m = (x) => ({ id: 1, account: "claude", crew: true, incoming: true, subject: "s", rank: "normal", ...x });
  const r = await poll(env, null, 0, news([m({ from: "ada@example.com" }), m({ id: 2, incoming: false, from: "claude" }), m({ id: 3, from: "Sam <sam@x.co>" })], ["claude"]));
  assert.deepEqual(r.mail.map((x) => x.id), ["3"]); assert.deepEqual(r.looked, ["claude"]);
});
test("the routes: choices are kept, sounds are served, snooze and done work", async () => {
  const env = { DB: d1() };
  const ask = (p, b) => serveAlerts(new Request("http://x" + p, b ? { method: "POST", body: JSON.stringify(b) } : {}), env, new URL("http://x" + p), null);
  await ask("/api/alerts", { volume: 40, sounds: { mail: "claude-pan" } });
  const got = await (await ask("/api/alerts")).json();
  assert.equal(got.volume, 40); assert.equal(got.sounds.mail, "claude-pan"); assert.equal(got.sounds.gate, "claude-knock");
  const s = await ask("/api/alerts/sound/glow");
  assert.equal(s.headers.get("content-type"), "audio/mpeg"); assert.ok((await s.arrayBuffer()).byteLength > 1500);
  assert.equal((await ask("/api/alerts/sound/constructor")).status, 404);
  await ask("/api/reminders", { kind: "note", subject: "Call Sam", due_at: past() });
  const [r] = await (await ask("/api/reminders")).json();
  const later = soon();
  await ask("/api/reminders/" + r.id, { due_at: later });
  assert.equal((await (await ask("/api/reminders")).json())[0].due_at, later);
  await ask("/api/reminders/" + r.id, { done: true });
  assert.deepEqual(await (await ask("/api/reminders")).json(), []);
});
test("a preview written as HTML is read as text, and a name is told from its address", () => {
  assert.equal(entities("Claude&#39;s &amp; Ox&#x27;s &lt;b&gt; &bogus; &#7;"), "Claude's & Ox's <b> &bogus; &#7;");
  assert.equal(entities("&amp;lt;"), "&lt;", "decoded once, not twice");
  assert.equal(addressOf('"Dee, Q" <Dee@X.co>'), "dee@x.co"); assert.equal(addressOf("claude"), "claude");
});
test("the page carries it all once, parses, and sorts newest first by time", () => {
  const html = renderConsole("SubQ", "0.1.0");
  for (const x of ['id="remBtn"', 'data-p="alerts"', 'id="pane-alerts"', 'id="briefRem"', ALERTS_SCRIPT.trim(), ALERTS_CSS.trim()]) assert.equal(html.split(x).length, 2, x.slice(0, 40));
  const src = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
  assert.doesNotThrow(() => new Function(src));
  assert.ok(!src.includes("blip("));
  const line = src.split("\n").find((l) => l.includes("function orderMessages"));
  const order = new Function("rows", "var inboxSort='newest',RANK_ORDER={};" + line + ";return orderMessages(rows)");
  const rows = order([{ id: 1, at: "Mon, 14 Dec 2026 20:00:00 +0000" }, { id: 2, at: "Wed, 16 Dec 2026 20:00:00 +0000" }, { id: 3, at: "Thu, 17 Dec 2026 09:00:00 -0500" }, { id: 4, at: "2026-12-17T13:00:00Z" }]);
  assert.deepEqual(rows.map((r) => r.id), [3, 4, 2, 1]);
});
