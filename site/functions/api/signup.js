// POST /api/signup  { name, email, password, handle, plan }
//
// Makes the account a customer signs into their AIME with, and holds the address
// they picked. Nothing is set up until a payment arrives (the webhooks).
//
// Answers: 201 { ok, customer, email, handle, plan } · 400 (bad input) · 409 (taken) · 503
// An account that never paid may try again with the same password: 200, same answer.
import { json, ensureCustomers, cleanHandle, handleProblem, hashPassword, ROUNDS } from "../_lib/customers.js";

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "Signup is not connected to a database yet." }, 503);
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: "Expected JSON." }, 400); }

  const name = String(body.name || "").replace(/[\x00-\x1f<>]+/g, " ").trim().slice(0, 80);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const handle = cleanHandle(body.handle);
  if (body.plan && body.plan !== "personal") return json({ error: "Personal is the plan on sale today." }, 400);

  if (!name) return json({ error: "Tell AIME your name: it introduces itself as your assistant." }, 400);
  if (email.length > 200 || !/^[^@\s,;<>"']+@[^@\s,;<>"']+\.[^@\s,;<>"']+$/.test(email)) return json({ error: "That does not look like an email address." }, 400);
  const bad = handleProblem(handle, email);
  if (bad) return json({ error: bad, field: "handle" }, 400);
  if (password.length < 10) return json({ error: "Make the password at least 10 characters." }, 400);
  if (password.length > 200) return json({ error: "That password is too long." }, 400);

  await ensureCustomers(env.DB);
  const mine = await env.DB.prepare("SELECT * FROM customers WHERE email = ?").bind(email).first();
  if (mine) {
    const taken = () => json({ error: "That email already has an account. Use the same password to finish paying, or write to us." }, 409);
    if (mine.paid_plan && !mine.ended_at && !mine.free_until) return taken(); // a free month may still sign up, to pay
    if ((await hashPassword(password, mine.salt, mine.rounds || ROUNDS)) !== mine.password_hash) return taken();
  }
  const other = await env.DB.prepare("SELECT email FROM customers WHERE handle = ?").bind(handle).first();
  if (other && other.email !== email) return json({ error: "Somebody already has that address. Pick another.", field: "handle" }, 409);
  if (mine) {
    // Once an AIME is set up its address stays.
    const keep = mine.ready_at ? mine.handle : handle;
    await env.DB.prepare("UPDATE customers SET name = ?, handle = ? WHERE id = ?").bind(name, keep, mine.id).run();
    return json({ ok: true, customer: mine.id, email, handle: keep, plan: "personal" });
  }

  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const id = crypto.randomUUID();
  await env.DB
    .prepare("INSERT INTO customers (id, email, name, password_hash, salt, rounds, plan, handle, created_at) VALUES (?, ?, ?, ?, ?, ?, 'personal', ?, ?)")
    .bind(id, email, name, await hashPassword(password, salt), salt, ROUNDS, handle, new Date().toISOString())
    .run();
  return json({ ok: true, customer: id, email, handle, plan: "personal" }, 201);
}
