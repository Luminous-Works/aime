// POST /api/desktop-key  { email, password }  -> { key }
//
// Lets AIME Desktop turn on the hosted brain for someone who signed up and paid on this
// site, by signing in with the same email and password. The person never sees a key.
// Answers only for an active paid plan; wrong passwords are counted and locked out.
import { json, ensureCustomers, hashPassword, ROUNDS } from "../_lib/customers.js";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
const reply = (o, s = 200) => { const r = json(o, s); for (const [k, v] of Object.entries(CORS)) r.headers.set(k, v); return r; };
const MAX_FAILS = 10;

export const onRequestOptions = () => new Response(null, { status: 204, headers: CORS });

export async function onRequestPost({ request, env }) {
  if (!env.DB) return reply({ error: "Not connected yet. Try again in a minute." }, 503);
  let b = {};
  try { b = await request.json(); } catch (e) { return reply({ error: "Type your email and password." }, 400); }
  const email = String(b.email || "").trim().toLowerCase().slice(0, 200);
  const password = String(b.password || "");
  if (!email || !password) return reply({ error: "Type the email and password you used on the AIME website." }, 400);

  await ensureCustomers(env.DB);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS desktop_tries (email TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, hour))").run();
  const hour = new Date().toISOString().slice(0, 13);
  const seen = await env.DB.prepare("SELECT n FROM desktop_tries WHERE email = ? AND hour = ?").bind(email, hour).first();
  if (seen && seen.n >= MAX_FAILS) return reply({ error: "Too many tries. Wait an hour and try again." }, 429);

  const c = await env.DB.prepare("SELECT password_hash, salt, rounds, paid_plan, ended_at, free_until, site_key FROM customers WHERE email = ?").bind(email).first();
  const good = c && (await hashPassword(password, c.salt, c.rounds || ROUNDS)) === c.password_hash;
  if (!good) {
    await env.DB.prepare("INSERT INTO desktop_tries (email, hour, n) VALUES (?, ?, 1) ON CONFLICT(email, hour) DO UPDATE SET n = n + 1").bind(email, hour).run();
    return reply({ error: "That email and password do not match. Use the ones from the AIME website." }, 401);
  }
  if (!c.paid_plan || c.ended_at || (c.free_until && c.free_until <= new Date().toISOString())) return reply({ error: "Your plan is not active yet. Finish the $10 sign-up, or use a code, on the AIME website first." }, 402);
  // Made here, the first time, so the desktop app never waits on anything else. The hosted
  // AIME setup keeps a key that is already there.
  let key = c.site_key;
  if (!/^[0-9a-f]{64}$/.test(key || "")) {
    key = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, "0")).join("");
    await env.DB.prepare("UPDATE customers SET site_key = ? WHERE email = ? AND (site_key IS NULL OR site_key = '')").bind(key, email).run();
    const now = await env.DB.prepare("SELECT site_key FROM customers WHERE email = ?").bind(email).first();
    key = (now && now.site_key) || key;
  }
  return reply({ key });
}
