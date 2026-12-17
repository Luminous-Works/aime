// POST /api/waitlist  { name, email, company }  -> Executive, coming in January.
import { json, ensureCustomers } from "../_lib/customers.js";

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "The list is not connected yet." }, 503);
  let b = {};
  try { b = await request.json(); } catch (e) { return json({ error: "Expected JSON." }, 400); }
  const email = String(b.email || "").trim().toLowerCase();
  if (email.length > 200 || !/^[^@\s,;<>"']+@[^@\s,;<>"']+\.[^@\s,;<>"']+$/.test(email)) return json({ error: "That does not look like an email address." }, 400);
  await ensureCustomers(env.DB);
  await env.DB.prepare("INSERT OR IGNORE INTO waitlist (email, name, company, plan, created_at) VALUES (?, ?, ?, 'executive', ?)")
    .bind(email, String(b.name || "").slice(0, 80), String(b.company || "").slice(0, 80), new Date().toISOString()).run();
  return json({ ok: true });
}
