// POST /api/signup  { name, email, password, plan }
//
// Makes the account a customer signs into, and remembers the plan they picked
// so checkout can charge for it. Runs as a Cloudflare Pages Function next to
// the site, on the same D1 database the AIME Worker uses.
//
// Answers: 201 { ok, email, plan } · 400 (bad input) · 409 (email taken) · 503 (not set up yet)

const PLANS = ["free", "personal", "executive"];

function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

// The same address the mail side uses: lower case, trimmed.
function cleanAddress(a) {
  return String(a || "").trim().toLowerCase();
}

async function ensureCustomerTable(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, password_hash TEXT NOT NULL, salt TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', stripe_customer TEXT, created_at TEXT NOT NULL)"
    )
    .run();
}

// PBKDF2-SHA256 through WebCrypto: the Worker runtime has it, and it is the
// right shape for a password (slow on purpose, salted per account).
async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "Signup is not connected to a database yet." }, 503);
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: "Expected JSON." }, 400); }

  const name = String(body.name || "").trim().slice(0, 120);
  const email = cleanAddress(body.email);
  const password = String(body.password || "");
  const plan = PLANS.includes(body.plan) ? body.plan : "free";

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "That does not look like an email address." }, 400);
  if (password.length < 8) return json({ error: "Make the password at least 8 characters." }, 400);

  await ensureCustomerTable(env.DB);
  const existing = await env.DB.prepare("SELECT id FROM customers WHERE email = ?").bind(email).first();
  if (existing) return json({ error: "An account with that email already exists. Sign in instead." }, 409);

  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const hash = await hashPassword(password, salt);
  const id = crypto.randomUUID();
  await env.DB
    .prepare("INSERT INTO customers (id, email, name, password_hash, salt, plan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, email, name, hash, salt, plan, new Date().toISOString())
    .run();

  return json({ ok: true, customer: id, email, plan }, 201);
}
