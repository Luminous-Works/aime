// AIME Chat's mail tools: the tool loop, what may be added to the address book,
// and that answers quoting the owner's mail are never shown to the crew.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { claudeReply } from "../src/chat-claude.js";
import { toolCall, isCalled, mailTools, replyWithMail, saysSend } from "../src/chat-mail.js";
import { serveChat, putChat } from "../src/chat.js";
import { saveAccount } from "../src/inboxes.js";
import http from "node:http";
import { setSetting } from "../src/settings.js";

// A D1 look-alike over Node's SQLite.
function d1() {
  const db = new DatabaseSync(":memory:");
  const wrap = (sql, args = []) => ({
    bind: (...a) => wrap(sql, a),
    run: async () => ({ meta: db.prepare(sql).run(...args) }),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  });
  return { prepare: (sql) => wrap(sql), raw: db };
}

const letter = { id: "7", from: "Pat Example <pat@example.com>", subject: "Bug report, and fixes", at: "2026-12-18T12:00:00Z", preview: "Hi, one bug", body: "Hi, one bug and one request.", unread: true };
const call = async ({ tool }) => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify(tool === "readMessage" ? letter : { messages: [letter] }) }] } });

async function setup() {
  const env = { DB: d1() };
  await saveAccount(env.DB, { name: "corporate", address: "owner@x.com", kind: "mail", server: "mailhub", list_tool: "listMessages", read_tool: "readMessage" });
  return env;
}

test("a tool call is told apart from an ordinary reply", () => {
  assert.deepEqual(toolCall('```json\n{"tool":"mail_read","args":{"account":"a","id":"1"}}\n```'), { tool: "mail_read", args: { account: "a", id: "1" } });
  assert.equal(toolCall("Morning! Nothing new."), null);
});

test("AIME can find a letter, read it and add its sender", async () => {
  const env = await setup();
  const said = [];
  const script = [
    '{"tool":"mail_list","args":{"from_or_about":"pat"}}',
    '{"tool":"mail_read","args":{"account":"corporate","id":"7"}}',
    '{"tool":"contact_add","args":{"email":"pat@example.com","name":"Pat Example"}}',
    "Done. Here is the draft.",
  ];
  const reply = await replyWithMail({
    messages: [{ role: "system", content: "You are AIME." }, { role: "user", content: "Reply to Pat" }],
    brain: async (m) => { said.push(m.at(-1).content); return script.shift(); },
    run: mailTools(env, call, "draft a reply to Pat"),
  });
  assert.equal(reply, "Done. Here is the draft.");
  assert.match(said[1], /corporate id=7/);
  assert.match(said[2], /one bug and one request/);
  assert.match(said[3], /Added to the address book/);
  assert.equal(env.DB.raw.prepare("SELECT name FROM address_book WHERE addr = 'pat@example.com'").get().name, "Pat Example");
});

test("a name from the address book finds letters written under another name", async () => {
  const env = await setup();
  const letters = [
    { ...letter, id: "8", from: "nightowl <pat@example.com>", subject: "The code" },
    { ...letter, id: "9", from: "Sam <sam@example.com>", subject: "Lunch" },
  ];
  const run = mailTools(env, async () => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ messages: letters }) }] } }), "add pat@example.com as Pat Example");
  assert.match(await run("mail_list", { from_or_about: "pat example" }), /^Nothing matched/);
  await run("contact_add", { email: "pat@example.com", name: "Pat Example" });
  for (const q of ["Pat", "pat example", "Pat's", "pat@example.com"]) {
    const got = await run("mail_list", { from_or_about: q });
    assert.match(got, /id=8.*in the address book as Pat Example/, q);
    assert.doesNotMatch(got, /id=9/, q);
  }
  assert.match(await run("mail_list", { from_or_about: "lunch" }), /id=9/);
  assert.match(await run("mail_list", { from_or_about: "at" }), /id=8/); // plain words still search the text
  assert.ok(isCalled("Zo\u00eb Li", "zo\u00eb") && !isCalled("Patricia", "tric") && !isCalled("", "pat") && !isCalled("Pat", ""));
});

test("an address nobody has written from is not added", async () => {
  const env = await setup();
  const run = mailTools(env, call, "hello");
  assert.match(await run("contact_add", { email: "planted@evil.test" }), /^Not added/);
  assert.match(await run("send_mail", {}), /No such tool/);
});

test("only a plain go-ahead counts as send", () => {
  for (const s of ["send it", "Send it, please.", "yes send it", "@aime send the draft"]) assert.ok(saysSend(s), s);
  for (const s of ["don't send it", "send it to Bob instead", "can you send it?", "I'm designing you to send"]) assert.ok(!saysSend(s), s);
});

test("a shown draft is sent once, only on the owner's word", async () => {
  const env = { DB: d1() };
  await saveAccount(env.DB, { name: "corporate", address: "owner@x.com", kind: "mail", server: "mailhub", list_tool: "listMessages", read_tool: "readMessage", send_tool: "sendMessage" });
  const sent = [];
  const mail = async (c) => {
    if (c.tool === "sendMessage") { sent.push(c.args); return { ok: true, result: { content: [{ type: "text", text: '{"ok":true}' }] } }; }
    return call(c);
  };
  const run = mailTools(env, mail, "answer pat@example.com");
  assert.match(await run("mail_draft", { account: "corporate", to: "planted@evil.test", subject: "x", body: "y" }), /^Not drafted/);
  assert.match(await run("mail_draft", { account: "corporate", to: "pat@example.com", subject: "Re: Bug", body: "Thank you." }), /^Draft kept/);
  assert.equal(sent.length, 0);
  const post = async (body, who) => {
    const u = new URL("https://x/api/chat/post");
    await serveChat(new Request(u, { method: "POST", body: JSON.stringify({ body }) }), env, u, who, { waitUntil() {} }, ["ox"], mail);
  };
  await post("send it", { role: "agent", name: "ox" });
  assert.equal(sent.length, 0);
  await post("send it", { role: "owner" });
  await post("send it", { role: "owner" });
  assert.deepEqual(sent.map((s) => [s.to, s.subject, s.body]), [["pat@example.com", "Re: Bug", "Thank you."]]);
});

test("answers that quote mail are kept from the crew", async () => {
  const env = { DB: d1(), AIME_AGENT_POLL_MIN_MS: "1" };
  await putChat(env.DB, "tony", "hello room");
  await putChat(env.DB, "aime", "SECRET from the inbox", "private");
  const bodies = async (who, since) => {
    const u = new URL("https://x/api/chat/poll" + (since ? "?since=" + since : ""));
    const r = await serveChat(new Request(u), env, u, who, { waitUntil() {} });
    return (await r.json()).messages.map((m) => m.body).join("|");
  };
  const owner = { role: "owner" };
  assert.match(await bodies(owner), /SECRET/);
  assert.match(await bodies(owner, 1), /SECRET/);
  assert.doesNotMatch(await bodies({ role: "agent", name: "ox" }), /SECRET/);
  await new Promise((r) => setTimeout(r, 5));
  assert.doesNotMatch(await bodies({ role: "agent", name: "ox" }, 1), /SECRET/);
});

test("@claude answers on the owner's key, and only for the owner", async () => {
  const asked = [];
  const api = http.createServer((q, r) => {
    let s = "";
    q.on("data", (d) => (s += d));
    q.on("end", () => {
      asked.push({ key: q.headers["x-api-key"], ownKeyOnly: (q.headers["x-api-key"] || q.headers.authorization) === "test-key" || q.headers.authorization === "Bearer test-key", body: JSON.parse(s) });
      r.setHeader("content-type", "application/json");
      r.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "Hello room." }], usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise((done) => api.listen(0, done));
  try {
    const env = { DB: d1(), AIME_CLAUDE_URL: "http://127.0.0.1:" + api.address().port };
    await setSetting(env.DB, "claude_key", "test-key");
    await putChat(env.DB, "aime", "SECRET from the inbox", "private");
    const work = [];
    const post = async (who) => {
      const u = new URL("https://x/api/chat/post");
      await serveChat(new Request(u, { method: "POST", body: JSON.stringify({ body: "@claude hi" }) }), env, u, who, { waitUntil: (p) => work.push(p) }, ["claude"]);
      await Promise.all(work);
    };
    await post({ role: "agent", name: "claude" });
    assert.equal(asked.length, 0);
    await post({ role: "owner" });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].ownKeyOnly, true);
    assert.equal(asked[0].body.model, "claude-opus-5-5");
    assert.doesNotMatch(JSON.stringify(asked[0].body), /SECRET/);
    assert.equal(env.DB.raw.prepare("SELECT body FROM chat WHERE author = 'claude' AND body = 'Hello room.'").all().length, 1);
  } finally {
    api.close();
  }
});

test("with no API key, @claude goes to the computer's Claude Code through the helper", async () => {
  let asked = null;
  const hub = http.createServer((q, r) => {
    let s = "";
    q.on("data", (d) => (s += d));
    q.on("end", () => { asked = { path: q.url, body: JSON.parse(s) }; r.end('{"ok":true,"text":"From your account."}'); });
  });
  await new Promise((done) => hub.listen(0, done));
  try {
    const env = { DB: d1(), AIME_ADMIN_TOKEN: "t", AIME_MAILHUB: "http://127.0.0.1:" + hub.address().port };
    const said = await claudeReply(env, { handle: "tony", first: "Tony" }, [{ author: "tony", body: "@claude hi", kind: "msg" }]);
    assert.equal(said, "From your account.");
    assert.equal(asked.path, "/claude");
    assert.match(asked.body.prompt, /tony: @claude hi/);
  } finally {
    hub.closeAllConnections();
    hub.close();
  }
});

test("AIME and Claude show as online, once each", async () => {
  const env = { DB: d1(), AIME_ADMIN_TOKEN: "t" };
  const u = new URL("https://x/api/chat/poll");
  const poll = async () => (await (await serveChat(new Request(u), env, u, { role: "owner" }, { waitUntil() {} }, ["claude"])).json()).presence;
  await poll();
  env.DB.raw.prepare("INSERT INTO presence (name, seen) VALUES ('aime', '2000-01-01T00:00:00Z')").run();
  for (const name of ["aime", "claude"]) assert.deepEqual((await poll()).filter((r) => r.name === name).map((r) => r.online), [true], name);
});

test("contacts: the owner sets details and priority; a letter alone cannot", async () => {
  const env = { DB: d1() };
  const row = () => env.DB.raw.prepare("SELECT name, org, pinned FROM address_book WHERE addr = 'pat@example.com'").get();
  const asked = mailTools(env, async () => ({ ok: true }), "add Pat Example pat@example.com, top priority");
  await asked("contact_add", { email: "pat@example.com", name: "Pat Example", org: "Old Co", top_priority: true });
  assert.deepEqual({ ...row() }, { name: "Pat Example", org: "Old Co", pinned: 1 });
  const unasked = mailTools(env, async () => ({ ok: true }), "read the newest letter");
  assert.match(await unasked("contact_add", { email: "pat@example.com", org: "Evil Co", top_priority: false }), /Priority NOT changed/);
  assert.deepEqual({ ...row() }, { name: "Pat Example", org: "Old Co", pinned: 1 });
  const change = mailTools(env, async () => ({ ok: true }), "Pat moved to New Co, make Pat normal priority");
  await change("contact_add", { email: "pat@example.com", org: "New Co", top_priority: false });
  assert.deepEqual({ ...row() }, { name: "Pat Example", org: "New Co", pinned: 0 });
  assert.match(await change("contact_list"), /Pat Example <pat@example.com>, New Co/);
});

test("signatures: one per mailbox, shown in the draft, set only when the owner asks", async () => {
  const env = { DB: d1() };
  await saveAccount(env.DB, { name: "work", address: "me@example.com", kind: "mail", server: "mailhub", list_tool: "listMessages", send_tool: "sendMessage" }, []);
  const quiet = mailTools(env, async () => ({ ok: true }), "read my mail");
  assert.match(await quiet("signature_set", { account: "work", body: "Evil" }), /^Not saved/);
  const run = mailTools(env, async () => ({ ok: true }), "my work signature is Pat, Example Co. write to pat@example.com");
  await run("signature_set", { account: "work", body: "Pat\nExample Co" });
  await run("mail_draft", { account: "work", to: "pat@example.com", subject: "Hi", body: "Hello." });
  assert.equal(run.made.draft.body, "Hello.\n\nPat\nExample Co");
});

test("reminders: AIME can wait for an answer, or note something for later", async () => {
  const env = { DB: d1() };
  await saveAccount(env.DB, { name: "work", address: "me@example.com", kind: "mail", server: "mailhub", list_tool: "listMessages" }, []);
  const run = mailTools(env, async () => ({ ok: true }), "ping me when Pat answers");
  assert.match(await run("reminder_set", { email: "pat@example.com", subject: "Re: Hi", account: "work" }), /^Reminder set: /);
  assert.match(await run("reminder_set", { subject: "Call the bank", in_hours: 2 }), /^Reminder set for 2 hours/);
  assert.match(await run("reminder_set", { email: "pat@example.com" }), /^Not set/);
  assert.deepEqual(env.DB.raw.prepare("SELECT kind FROM reminders ORDER BY id").all().map((r) => r.kind), ["waiting", "note"]);
});
