import { test } from "node:test";
import assert from "node:assert/strict";
import { serveChat } from "../src/chat.js";

// a database that answers every query with nothing, and counts how often it is asked
const fakeDb = () => {
  const db = { asked: 0 };
  const stmt = { bind: () => stmt, run: async () => ({}), first: async () => null, all: async () => ({ results: [] }) };
  db.prepare = () => { db.asked++; return stmt; };
  return db;
};
const poll = (env, who) => serveChat(new Request("https://x/api/chat/poll"), env, new URL("https://x/api/chat/poll"), who, { waitUntil() {} });

test("a second agent poll inside the minute is refused with 429 and never touches the database", async () => {
  const env = { DB: fakeDb(), AIME_AGENT_POLL_MIN_MS: "60000" };
  const who = { role: "agent", name: "capcheck-agent" };
  assert.equal((await poll(env, who)).status, 200);
  const asked = env.DB.asked;
  const second = await poll(env, who);
  assert.equal(second.status, 429);
  assert.ok(Number(second.headers.get("retry-after")) > 0);
  assert.equal(env.DB.asked, asked, "the refused poll made no database query");
});

test("Tony is never capped", async () => {
  const env = { DB: fakeDb() };
  const who = { role: "owner", name: "tony" };
  assert.equal((await poll(env, who)).status, 200);
  assert.equal((await poll(env, who)).status, 200);
});
