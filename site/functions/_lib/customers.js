// The customer table, in one place: signup writes it, the payment webhooks mark
// it paid, and scripts/new-customer.mjs reads it to set up what was bought.

export function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const COLUMNS = {
  handle: "TEXT", // the AIME address they picked: <handle>@agents...
  paid_plan: "TEXT", // what a payment processor says they bought; NULL until it does
  paid_at: "TEXT",
  free_until: "TEXT", // set by a redeem code: the free month ends then, unless a real payment replaces it
  ended_at: "TEXT", // the subscription stopped
  ready_at: "TEXT", // their AIME is set up
  url: "TEXT", // where their AIME is
  rounds: "INTEGER", // PBKDF2 rounds of password_hash
  site_key: "TEXT", // what their AIME shows this site to ask how many replies they bought
};

export async function ensureCustomers(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, password_hash TEXT NOT NULL, salt TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', stripe_customer TEXT, created_at TEXT NOT NULL)"
    )
    .run();
  const { results } = await db.prepare("SELECT name FROM pragma_table_info('customers')").all();
  const have = new Set((results || []).map((r) => r.name));
  for (const [name, type] of Object.entries(COLUMNS)) {
    if (have.has(name)) continue;
    try { await db.prepare(`ALTER TABLE customers ADD COLUMN ${name} ${type}`).run(); } catch (e) { if (!/duplicate/i.test(String(e))) throw e; }
  }
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS customers_handle ON customers (handle)").run();
  // Every verified payment event, so money that matches no account is never lost sight of.
  await db.prepare("CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, type TEXT NOT NULL, customer TEXT, email TEXT, subscription TEXT, at TEXT NOT NULL)").run();
  // One row per pack of extra replies, keyed by PayPal's own payment id so it counts once.
  await db.prepare("CREATE TABLE IF NOT EXISTS topups (id TEXT PRIMARY KEY, customer TEXT NOT NULL, replies INTEGER NOT NULL, at TEXT NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS waitlist (email TEXT PRIMARY KEY, name TEXT, company TEXT, plan TEXT NOT NULL, created_at TEXT NOT NULL)").run();
}

// ---------- the address they pick ----------
const RESERVED = new Set((
  "aime amy claude chatgpt gemini glm ox pickle owner admin administrator root postmaster hostmaster webmaster abuse security support help info sales billing " +
  "contact hello mail mailer-daemon noreply no-reply bounce bounces tony luminous luminousworks lumina paypal stripe api www status team news legal privacy staff official"
).split(" "));

// Kept for one person, by the email they sign up with.
const KEPT_FOR = { tony: "owner@luminousworksllc.com" };

export function cleanHandle(v) {
  return String(v || "").trim().toLowerCase();
}
/** "" when it can be used, else what is wrong with it. */
export function handleProblem(h, email = "") {
  if (!/^[a-z][a-z0-9-]{1,28}[a-z0-9]$/.test(h) || h.includes("--")) return "Pick an address of 3 to 30 letters, numbers or single dashes, starting with a letter.";
  if (Object.hasOwn(KEPT_FOR, h) && KEPT_FOR[h] === email) return "";
  if (RESERVED.has(h)) return "That address is kept for us. Pick another.";
  return "";
}

// ---------- passwords ----------
// PBKDF2-SHA256 through WebCrypto. 100,000 rounds is the most Cloudflare's
// runtime will do; asking for more makes the signup fail.
export const ROUNDS = 100000;
export async function hashPassword(password, saltHex, rounds = ROUNDS) {
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: rounds, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- payments ----------
async function findCustomer(db, { customer, processorCustomer, email }) {
  let row = null;
  if (customer) row = await db.prepare("SELECT * FROM customers WHERE id = ?").bind(customer).first();
  if (!row && processorCustomer) row = await db.prepare("SELECT * FROM customers WHERE stripe_customer = ?").bind(processorCustomer).first();
  if (!row && email) row = await db.prepare("SELECT * FROM customers WHERE email = ?").bind(String(email).toLowerCase()).first();
  return row;
}

export async function recordPayment(db, { id, type, customer, email, processorCustomer }) {
  await db.prepare("INSERT OR IGNORE INTO payments (id, type, customer, email, subscription, at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(String(id || crypto.randomUUID()), String(type), customer || null, email || null, processorCustomer || null, new Date().toISOString()).run();
}

/** A payment came in. A renewal does not name the plan, so it keeps the one they have. */
export async function markPaid(db, { customer, email, processorCustomer, plan }) {
  const row = await findCustomer(db, { customer, email, processorCustomer });
  if (!row) return 0;
  const bought = plan || row.paid_plan || row.plan || "personal";
  await db.prepare("UPDATE customers SET paid_plan = ?, plan = ?, paid_at = COALESCE(paid_at, ?), ended_at = NULL, free_until = NULL, stripe_customer = COALESCE(?, stripe_customer) WHERE id = ?")
    .bind(bought, bought, new Date().toISOString(), processorCustomer || null, row.id).run();
  return 1;
}

/** A subscription stopped. Only the one they are on: an old, replaced one changes nothing. */
export async function markEnded(db, { customer, email, processorCustomer }) {
  const row = await findCustomer(db, { customer, email, processorCustomer });
  if (!row || !row.paid_plan) return 0;
  if (processorCustomer && row.stripe_customer && row.stripe_customer !== processorCustomer) return 0;
  await db.prepare("UPDATE customers SET ended_at = ? WHERE id = ?").bind(new Date().toISOString(), row.id).run();
  return 1;
}

// ---------- more replies ----------
/** One pack: what it holds and what it costs. The only place either is set. */
export const PACK = { replies: 1000, usd: "5.00" };

/** Count a finished payment once, however many times PayPal tells us of it. */
export async function addPack(db, { payment, customer, value, currency }) {
  if (!payment || !customer || currency !== "USD" || Number(value) < Number(PACK.usd)) return 0;
  const row = await db.prepare("SELECT id FROM customers WHERE id = ?").bind(customer).first();
  if (!row) return 0;
  const r = await db.prepare("INSERT OR IGNORE INTO topups (id, customer, replies, at) VALUES (?, ?, ?, ?)").bind(payment, customer, PACK.replies, new Date().toISOString()).run();
  return (r.meta && r.meta.changes) || 0;
}

/** A plan in force: paid or redeemed, not ended, and a free month not run out. Bind the time as ?. */
export const ACTIVE_SQL = "paid_plan IS NOT NULL AND ended_at IS NULL AND (free_until IS NULL OR free_until > ?)";

/** A redeem code is kept as its SHA-256, so a copy of the database holds no usable codes. */
export async function codeHash(code) {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("aime-code:" + clean));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
