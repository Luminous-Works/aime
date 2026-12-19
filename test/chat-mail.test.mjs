// AIME Chat's mail tools: the tool loop, what may be added to the address book,
// and that answers quoting the owner's mail are never shown to the crew.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { toolCall, mailTools, replyWithMail, saysSend } from "../src/chat-mail.js";
import { serveChat, putChat } from "../src/chat.js";
import { saveAccount } from "../src/inboxes.js";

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
