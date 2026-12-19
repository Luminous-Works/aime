import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../site/functions/api/desktop-key.js";
import { hashPassword } from "../site/functions/_lib/customers.js";

const SALT = "ab".repeat(16), KEY = "c".repeat(64);
async function env(row, fails = 0) {
  const hash = await hashPassword("right-pass", SALT, 1000);
  const c = row === null ? null : { password_hash: hash, salt: SALT, rounds: 1000, paid_plan: "personal", ended_at: null, site_key: KEY, ...row };
  let f = fails;
  return { DB: { prepare(sql) { const q = { args: [], bind(...a) { q.args = a; return q; },
    async all() { return { results: [] }; },
    async run() { if (/INSERT INTO desktop_tries/.test(sql)) f++; return {}; },
    async first() { if (/FROM desktop_tries/.test(sql)) return f ? { n: f } : null; if (/FROM customers/.test(sql)) return c; return null; } }; return q; } } };
}
const req = (b) => new Request("https://x/api/desktop-key", { method: "POST", body: JSON.stringify(b) });
const ask = async (e, b) => { const r = await onRequestPost({ request: req(b), env: e }); return [r.status, await r.json()]; };

test("right email and password returns the key", async () => {
  const [s, j] = await ask(await env({}), { email: "A@B.com", password: "right-pass" });
  assert.equal(s, 200); assert.equal(j.key, KEY);
});
test("wrong password or unknown email is refused alike", async () => {
  assert.equal((await ask(await env({}), { email: "a@b.com", password: "nope" }))[0], 401);
  assert.equal((await ask(await env(null), { email: "a@b.com", password: "right-pass" }))[0], 401);
});
test("unpaid and ended are refused, and a missing key is made", async () => {
  assert.equal((await ask(await env({ paid_plan: null }), { email: "a@b.com", password: "right-pass" }))[0], 402);
  assert.equal((await ask(await env({ ended_at: "2026-12-01" }), { email: "a@b.com", password: "right-pass" }))[0], 402);
  const [s2, j2] = await ask(await env({ site_key: null }), { email: "a@b.com", password: "right-pass" });
  assert.equal(s2, 200); assert.match(j2.key, /^[0-9a-f]{64}$/);
});
test("too many wrong tries locks the hour", async () => {
  assert.equal((await ask(await env({}, 10), { email: "a@b.com", password: "right-pass" }))[0], 429);
});
