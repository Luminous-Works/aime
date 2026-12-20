// POST /api/find  { email, password }  -> { url, email }
//
// For AIME Desktop's first sign-in: the person types only the email and password they
// made on the website, and the app asks here where their AIME lives. Nobody ever sees or
// types a server address. The password is only checked against the hash the signup page
// stored (the same check as /api/desktop-key); it is never kept or sent anywhere else.
// Wrong passwords are counted and locked out, like desktop-key.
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
  if (!email || !password) return reply({ error: "Type the email and password you made on the AIME website." }, 400);

  await ensureCustomers(env.DB);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS desktop_tries (email TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, hour))").run();
  const hour = new Date().toISOString().slice(0, 13);
  const seen = await env.DB.prepare("SELECT n FROM desktop_tries WHERE email = ? AND hour = ?").bind(email, hour).first();
  if (seen && seen.n >= MAX_FAILS) return reply({ error: "Too many tries. Wait an hour and try again." }, 429);

  const c = await env.DB.prepare("SELECT password_hash, salt, rounds, paid_plan, ended_at, free_until, ready_at, url FROM customers WHERE email = ?").bind(email).first();
  const good = c && (await hashPassword(password, c.salt, c.rounds || ROUNDS)) === c.password_hash;
  if (!good) {
    await env.DB.prepare("INSERT INTO desktop_tries (email, hour, n) VALUES (?, ?, 1) ON CONFLICT(email, hour) DO UPDATE SET n = n + 1").bind(email, hour).run();
    return reply({ error: "That email and password do not match. Use the ones you made on the AIME website." }, 401);
  }
  if (!c.paid_plan || c.ended_at || (c.free_until && c.free_until <= new Date().toISOString())) return reply({ error: "Your plan is not active yet. Finish signing up on the AIME website first." }, 402);
  if (!c.ready_at || !/^https:\/\/[a-z0-9.-]+$/.test(c.url || "")) return reply({ error: "Your AIME is still being set up. It takes a few minutes after you sign up. Try again soon; we will also email you when it is ready." }, 409);
  return reply({ url: c.url, email });
}
