// AIME inboxes: accounts registry, per-account inbox loading and the
// /api/inboxes routes. Crew mailboxes read D1; external accounts (Gmail,
// Proton, ...) go through an MCP server via the injected `call`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMessages, loadInbox, sendFromAccount, decodeWords, senderName, readFromAccount } from "../src/inboxes.js";

function fakeDb(mailRows = [], accounts = []) {
  const state = { accounts: new Map(accounts.map((a) => [a.name, a])) };
  const stmt = (sql) => {
    const s = {
      _b: [],
      bind(...b) {
        s._b = b;
        return s;
      },
      async run() {
        if (sql.includes("INSERT INTO inbox_accounts")) {
          const [name, address, kind, server, list_tool, read_tool, send_tool, enabled] = s._b;
          state.accounts.set(name, { name, address, kind, server, list_tool, read_tool, send_tool, enabled });
        }
        return { success: true };
      },
      async all() {
        if (sql.includes("FROM mail")) return { results: mailRows };
        return { results: [...state.accounts.values()] };
      },
      async first() {
        if (sql.includes("FROM inbox_accounts")) return state.accounts.get(s._b[0]) || null;
        return null;
      },
    };
    return s;
  };
  return { prepare: stmt, state };
}

test("parseMessages reads JSON text blocks and keeps plain text", () => {
  const r = {
    content: [
      { type: "text", text: JSON.stringify({ from: "a@x", subject: "hi" }) },
      { type: "text", text: JSON.stringify([{ from: "b@x" }, { from: "c@x" }]) },
      { type: "text", text: "not json" },
    ],
  };
  const out = parseMessages(r);
  assert.equal(out.length, 4);
  assert.equal(out[0].subject, "hi");
  assert.equal(out[3].text, "not json");
});

test("parseMessages on an empty result is empty", () => {
  assert.deepEqual(parseMessages(null), []);
});

test("loadInbox for a crew mailbox reads D1 mail", async () => {
  const db = fakeDb([{ id: 2, direction: "in", peer: "owner@x", subject: "Test", body: "hello", is_read: 0, created_at: "2026-01-01" }]);
  const account = { name: "claude", address: "claude", kind: "crew", enabled: true };
  const r = await loadInbox(db, account, async () => ({ ok: false }), {});
  assert.equal(r.ok, true);
  assert.equal(r.messages.length, 1);
  assert.equal(r.messages[0].from, "owner@x");
  assert.equal(r.messages[0].unread, true);
});

test("loadInbox for an MCP account calls its list tool", async () => {
  const db = fakeDb();
  const account = { name: "gmail", address: "t@x", kind: "mcp", server: "docker", list_tool: "listMessages", enabled: true };
  const seen = [];
  const r = await loadInbox(db, account, async (c) => (seen.push(c), { ok: true, result: { content: [{ type: "text", text: JSON.stringify({ from: "m@x" }) }] } }), { limit: 10 });
  assert.equal(r.ok, true);
  assert.equal(r.messages.length, 1);
  // The account's email addresses the mailbox, and limit is a number (the
  // query string delivers a string, which MCP schemas reject).
  assert.deepEqual(seen[0], { server: "docker", tool: "listMessages", args: { account: "t@x", limit: 10 } });
});

test("loadInbox reports the tool error", async () => {
  const db = fakeDb();
  const account = { name: "gmail", address: "t@x", kind: "mcp", server: "docker", list_tool: "listMessages", enabled: true };
  const r = await loadInbox(db, account, async () => ({ ok: false, error: "Invalid credentials" }), {});
  assert.equal(r.ok, false);
  assert.match(r.error, /Invalid credentials/);
});

test("loadInbox refuses an account with no server or tool", async () => {
  const db = fakeDb();
  const r = await loadInbox(db, { name: "proton", kind: "mcp", enabled: true }, async () => ({ ok: true }), {});
  assert.equal(r.ok, false);
  assert.match(r.error, /not configured/);
});

test("sendFromAccount uses the account's send tool and refuses crew mailboxes", async () => {
  const db = fakeDb();
  const seen = [];
  const account = { name: "gmail", address: "t@x", kind: "mcp", server: "docker", send_tool: "sendMessage", enabled: true };
  await sendFromAccount(db, account, async (c) => (seen.push(c), { ok: true }), { to: "a@x", subject: "s", body: "b" });
  assert.equal(seen[0].tool, "sendMessage");
  assert.deepEqual(seen[0].args, { account: "t@x", to: "a@x", subject: "s", body: "b" });
  const crew = await sendFromAccount(db, { name: "claude", kind: "crew", enabled: true }, async () => ({ ok: true }), {});
  assert.equal(crew.ok, false);
});

test("parseMessages unwraps the {success, count, messages} envelope Gmail sends", () => {
  const r = {
    content: [
      {
        type: "text",
        text: JSON.stringify({ success: true, count: 2, messages: [{ id: "1", subject: "a" }, { id: "2", subject: "b" }] }),
      },
    ],
  };
  const out = parseMessages(r);
  assert.equal(out.length, 2);
  assert.equal(out[1].subject, "b");
});

test("decodeWords turns MIME encoded words back into text", () => {
  assert.equal(decodeWords("=?utf-8?B?cmU6IFN1bmRheSBicmllZg==?="), "re: Sunday brief");
  assert.equal(decodeWords("=?utf-8?Q?caf=C3=A9?="), "café");
  assert.equal(decodeWords("=?utf-8?B?QUlNRQ==?= <aime@agents.luminousworksllc.com>"), "AIME <aime@agents.luminousworksllc.com>");
  assert.equal(decodeWords("plain subject"), "plain subject");
});

test("senderName reads the name, and keeps a bare address", () => {
  assert.equal(senderName('"Atlassian" <info@e.atlassian.com>'), "Atlassian");
  assert.equal(senderName("Google <no-reply@accounts.google.com>"), "Google");
  assert.equal(senderName("someone@example.com"), "someone@example.com");
});

test("parseMessages decodes subjects and senders and fills at from date", () => {
  const r = {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          success: true,
          messages: [{ id: "9", subject: "=?utf-8?B?cmU6IEhlbGxv?=", from: '"AIME" <aime@agents.x>', date: "2026-12-13T14:58:44.000Z" }],
        }),
      },
    ],
  };
  const [m] = parseMessages(r);
  assert.equal(m.subject, "re: Hello");
  assert.equal(m.sender, "AIME");
  assert.equal(m.at, "2026-12-13T14:58:44.000Z");
});

test("readFromAccount falls back to the search tool when the connector has no read tool", async () => {
  const calls = [];
  const call = async (c) => { calls.push(c); return { ok: true, result: { content: [] } }; };
  const account = { name: "gmail", address: "me@x", kind: "mcp", server: "gmail", enabled: true, read_tool: "", find_tool: "findMessage" };
  const r = await readFromAccount(fakeDb(), account, call, { id: "42", read: account.read_tool, find: account.find_tool });
  assert.equal(r.ok, true);
  assert.deepEqual(calls[0], { server: "gmail", tool: "findMessage", args: { account: "me@x", query: "42" } });
});

test("readFromAccount reads a crew mailbox from D1", async () => {
  const db = fakeDb();
  db.prepare = () => ({
    bind: () => ({
      first: async () => ({ id: 7, direction: "in", peer: "a@x", subject: "Hi", body: "there", created_at: "2026-01-01" }),
    }),
  });
  const account = { name: "claude", address: "claude", kind: "crew", enabled: true };
  const r = await readFromAccount(db, account, async () => ({ ok: false }), { id: 7 });
  assert.equal(r.ok, true);
  assert.equal(r.message.subject, "Hi");
  assert.equal(r.message.from, "a@x");
});
