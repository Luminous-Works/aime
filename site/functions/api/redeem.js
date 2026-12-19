// POST /api/redeem  { email, password, code }  -> { ok, until }
//
// A redeem code is a month of AIME, full use, for someone who has signed up on the
// website. The code is single-use and kept only as a hash. A real PayPal payment later
// replaces the free month; if none does, the plan simply stops being active.
import { json, ensureCustomers, hashPassword, ROUNDS, codeHash } from "../_lib/customers.js";

const MAX_FAILS = 10;

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "Not connected yet. Try again in a minute." }, 503);
  let b = {};
  try { b = await request.json(); } catch (e) { return json({ error: "Fill in all three boxes." }, 400); }
  const email = String(b.email || "").trim().toLowerCase().slice(0, 200);
  const password = String(b.password || "");
  const code = String(b.code || "");
  if (!email || !password || !code.trim()) return json({ error: "Fill in all three boxes." }, 400);

  await ensureCustomers(env.DB);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS redeem_codes (hash TEXT PRIMARY KEY, days INTEGER NOT NULL, made_at TEXT NOT NULL, used_by TEXT, used_at TEXT)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS desktop_tries (email TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, hour))").run();
  const hour = new Date().toISOString().slice(0, 13);
  const seen = await env.DB.prepare("SELECT n FROM desktop_tries WHERE email = ? AND hour = ?").bind(email, hour).first();
  if (seen && seen.n >= MAX_FAILS) return json({ error: "Too many tries. Wait an hour and try again." }, 429);
  const fail = async (msg, status) => {
    await env.DB.prepare("INSERT INTO desktop_tries (email, hour, n) VALUES (?, ?, 1) ON CONFLICT(email, hour) DO UPDATE SET n = n + 1").bind(email, hour).run();
    return json({ error: msg }, status);
  };

  const c = await env.DB.prepare("SELECT id, password_hash, salt, rounds, paid_plan, ended_at, free_until FROM customers WHERE email = ?").bind(email).first();
  if (!c || (await hashPassword(password, c.salt, c.rounds || ROUNDS)) !== c.password_hash) return fail("That email and password do not match. First sign up on the Join page, then come back here.", 401);

  const now = new Date().toISOString();
  const hash = await codeHash(code);
  const row = await env.DB.prepare("SELECT days, used_by FROM redeem_codes WHERE hash = ?").bind(hash).first();
  if (!row) return fail("That code is not right. Check it and try again.", 404);
  if (row.used_by) return json({ error: "That code has already been used." }, 409);
  // Someone paying already, or with time left, keeps what they have.
  if (c.paid_plan && !c.ended_at && !c.free_until) return json({ error: "You already have a paid plan, so there is nothing to add." }, 409);

  // Claim the code first, so two tries at once cannot both win.
  const claim = await env.DB.prepare("UPDATE redeem_codes SET used_by = ?, used_at = ? WHERE hash = ? AND used_by IS NULL").bind(c.id, now, hash).run();
  if (claim && claim.meta && claim.meta.changes === 0) return json({ error: "That code has already been used." }, 409);
  const until = new Date(Date.now() + row.days * 86400000).toISOString();
  await env.DB.prepare("UPDATE customers SET paid_plan = 'personal', plan = 'personal', paid_at = COALESCE(paid_at, ?), ended_at = NULL, free_until = ? WHERE id = ?").bind(now, until, c.id).run();
  await env.DB.prepare("INSERT OR IGNORE INTO payments (id, type, customer, email, at) VALUES (?, 'REDEEM', ?, ?, ?)").bind("redeem-" + hash.slice(0, 16), c.id, email, now).run();
  return json({ ok: true, until });
}
