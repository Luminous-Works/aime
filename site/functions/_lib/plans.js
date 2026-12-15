// Shared by the two payment webhooks (Stripe and PayPal): the customer table
// signup writes, and the one update both need - set an account's plan.

export function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

// The table, in case a webhook arrives before the first signup made it.
export async function ensureCustomerTable(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, password_hash TEXT NOT NULL, salt TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', stripe_customer TEXT, created_at TEXT NOT NULL)"
    )
    .run();
}

// Find the account by our own id first (the checkout carried it), then by
// email, then by the processor's customer id. Returns rows changed (0 or 1).
export async function setPlan(db, { customer, email, processorCustomer, plan }) {
  await ensureCustomerTable(db);
  let row = null;
  if (customer) row = await db.prepare("SELECT id FROM customers WHERE id = ?").bind(customer).first();
  if (!row && email) row = await db.prepare("SELECT id FROM customers WHERE email = ?").bind(String(email).toLowerCase()).first();
  if (!row && processorCustomer) row = await db.prepare("SELECT id FROM customers WHERE stripe_customer = ?").bind(processorCustomer).first();
  if (!row) return 0;
  await db.prepare("UPDATE customers SET plan = ?, stripe_customer = COALESCE(?, stripe_customer) WHERE id = ?").bind(plan, processorCustomer || null, row.id).run();
  return 1;
}
