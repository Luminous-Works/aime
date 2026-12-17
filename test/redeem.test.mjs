import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../site/functions/api/redeem.js";
import { onRequestPost as desktopKey } from "../site/functions/api/desktop-key.js";
import { hashPassword, codeHash } from "../site/functions/_lib/customers.js";
import { makeCode, hashOf } from "../scripts/new-codes.mjs";

const SALT = "ab".repeat(16);
async function world({ code = "AIME-ABCD-EFGH-JKMN", used = null, cust = {} } = {}) {
  const st = { cust: { id: "c1", password_hash: await hashPassword("pw-ok", SALT, 1000), salt: SALT, rounds: 1000, paid_plan: null, ended_at: null, free_until: null, site_key: null, ...cust },
    code: { days: 30, used_by: used }, fails: 0, updated: null };
  const h = await codeHash(code);
  const db = { prepare(sql) { const q = { args: [], bind(...a) { q.args = a; return q; },
    async all() { return { results: [] }; },
    async run() {
      if (/INSERT INTO desktop_tries/.test(sql)) st.fails++;
      if (/UPDATE redeem_codes/.test(sql)) { if (st.code.used_by) return { meta: { changes: 0 } }; st.code.used_by = q.args[0]; return { meta: { changes: 1 } }; }
      if (/UPDATE customers SET paid_plan = 'personal'/.test(sql)) { st.cust.paid_plan = "personal"; st.cust.free_until = q.args[1]; }
      if (/UPDATE customers SET site_key/.test(sql)) st.cust.site_key = q.args[0];
      return { meta: { changes: 1 } }; },
    async first() {
      if (/FROM desktop_tries/.test(sql)) return st.fails ? { n: st.fails } : null;
      if (/FROM redeem_codes/.test(sql)) return q.args[0] === h ? st.code : null;
      if (/FROM customers/.test(sql)) return st.cust;
      return null; } }; return q; } };
  return { st, env: { DB: db } };
}
const post = (fn, env, b) => fn({ request: new Request("https://x", { method: "POST", body: JSON.stringify(b) }), env }).then(async (r) => [r.status, await r.json()]);
const good = { email: "a@b.com", password: "pw-ok", code: "aime-abcd-efgh-jkmn" };

test("a right code gives a free month and the plan turns on", async () => {
  const { st, env } = await world();
  const [s, j] = await post(onRequestPost, env, good);
  assert.equal(s, 200); assert.ok(j.until > new Date().toISOString());
  assert.equal(st.cust.paid_plan, "personal");
  const days = (Date.parse(j.until) - Date.now()) / 86400000;
  assert.ok(days > 29 && days < 31);
});
test("a used code, a wrong code and a wrong password are refused", async () => {
  assert.equal((await post(onRequestPost, (await world({ used: "someone" })).env, good))[0], 409);
  assert.equal((await post(onRequestPost, (await world()).env, { ...good, code: "AIME-AAAA-AAAA-AAAA" }))[0], 404);
  assert.equal((await post(onRequestPost, (await world()).env, { ...good, password: "nope" }))[0], 401);
});
test("someone already paying is told, and keeps their plan", async () => {
  const { env } = await world({ cust: { paid_plan: "personal" } });
  assert.equal((await post(onRequestPost, env, good))[0], 409);
});
test("an ended free month stops the desktop sign-in", async () => {
  const { env } = await world({ cust: { paid_plan: "personal", free_until: "2020-01-01T00:00:00.000Z", site_key: "d".repeat(64) } });
  assert.equal((await post(desktopKey, env, { email: "a@b.com", password: "pw-ok" }))[0], 402);
});
test("a free month still running lets the desktop in", async () => {
  const { env } = await world({ cust: { paid_plan: "personal", free_until: "2999-01-01T00:00:00.000Z", site_key: "d".repeat(64) } });
  assert.equal((await post(desktopKey, env, { email: "a@b.com", password: "pw-ok" }))[0], 200);
});
test("the script and the site hash a code the same way", async () => {
  const c = makeCode();
  assert.match(c, /^AIME-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(hashOf(c), await codeHash(c));
});

test("an account on a free month can sign up again, to pay; a paying one cannot", async () => {
  const { onRequestPost: signup } = await import("../site/functions/api/signup.js");
  const row = async (extra) => ({ id: "c1", email: "a@b.com", handle: "ada", ready_at: null, paid_plan: "personal", ended_at: null, free_until: null, password_hash: await hashPassword("long-enough-pw", SALT, 1000), salt: SALT, rounds: 1000, ...extra });
  const run = async (r) => {
    const db = { prepare(sql) { const q = { bind() { return q; }, async all() { return { results: [] }; }, async run() { return {}; },
      async first() { return /FROM customers WHERE email/.test(sql) ? r : /handle = \?/.test(sql) ? null : null; } }; return q; } };
    const res = await signup({ request: new Request("https://x", { method: "POST", body: JSON.stringify({ name: "Ada", email: "a@b.com", password: "long-enough-pw", handle: "adalove", plan: "personal" }) }), env: { DB: db } });
    return res.status;
  };
  assert.equal(await run(await row({ free_until: "2999-01-01T00:00:00.000Z" })), 200);
  assert.equal(await run(await row({})), 409);
});
