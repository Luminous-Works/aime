import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost, BRAIN_PER_MONTH } from "../site/functions/api/brain.js";

const KEY = "a".repeat(64);
function env({ paid = true, used = 0, ai } = {}) {
  let n = used;
  const db = { prepare(sql) { const q = { sql, args: [], bind(...a) { q.args = a; return q; },
    async all() { return { results: [] }; },
    async run() { if (/INSERT INTO brain_use/.test(sql)) n++; return {}; },
    async first() {
      if (/FROM customers WHERE site_key/.test(sql)) return q.args[0] === KEY && paid ? { id: "c1" } : null;
      if (/FROM brain_use/.test(sql)) return { n };
      return null; } }; return q; } };
  return { DB: db, AI: ai || { run: async () => ({ response: " hello " }) } };
}
const req = (body, key = KEY) => new Request("https://x/api/brain", { method: "POST", headers: { authorization: "Bearer " + key }, body: JSON.stringify(body) });

test("a paid key gets an OpenAI-style answer", async () => {
  const r = await onRequestPost({ request: req({ messages: [{ role: "user", content: "hi" }] }), env: env() });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.choices[0].message.content, "hello");
});
test("unknown or unpaid key is refused", async () => {
  assert.equal((await onRequestPost({ request: req({ messages: [{ role: "user", content: "x" }] }, "b".repeat(64)), env: env() })).status, 401);
  assert.equal((await onRequestPost({ request: req({ messages: [{ role: "user", content: "x" }] }), env: env({ paid: false }) })).status, 401);
});
test("the monthly cap stops it", async () => {
  const r = await onRequestPost({ request: req({ messages: [{ role: "user", content: "x" }] }), env: env({ used: BRAIN_PER_MONTH }) });
  assert.equal(r.status, 429);
});
test("bad bodies are refused", async () => {
  assert.equal((await onRequestPost({ request: req({ messages: [] }), env: env() })).status, 400);
});
