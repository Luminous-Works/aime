// POST /api/stripe-webhook
//
// Stripe tells this page when a checkout is paid or a subscription changes.
// Each event marks the customer's plan in the customers table (the one signup
// writes), so a paid account is the same account you signed up with.
//
// Set STRIPE_WEBHOOK_SECRET when you register the endpoint in Stripe; without
// it every event is refused, because anyone could post here otherwise.

function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// Stripe's scheme: signed_payload = "<timestamp>.<raw body>", HMAC-SHA256 with
// the endpoint secret, compared against the v1 signatures in the header.
async function verify(raw, header, secret) {
  const parts = String(header || "").split(",").map((p) => p.trim().split("="));
  const t = (parts.find((p) => p[0] === "t") || [])[1];
  const sigs = parts.filter((p) => p[0] === "v1").map((p) => p[1]);
  if (!t || !sigs.length) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t + "." + raw)));
  return sigs.some((s) => s === mac);
}

async function setPlan(db, { email, stripeCustomer, plan }) {
  if (!email && !stripeCustomer) return 0;
  const row = email
    ? await db.prepare("SELECT id FROM customers WHERE email = ?").bind(email).first()
    : await db.prepare("SELECT id FROM customers WHERE stripe_customer = ?").bind(stripeCustomer).first();
  if (!row) return 0;
  await db.prepare("UPDATE customers SET plan = ?, stripe_customer = ? WHERE id = ?").bind(plan, stripeCustomer || null, row.id).run();
  return 1;
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "not connected to a database" }, 503);
  const raw = await request.text();
  if (env.STRIPE_WEBHOOK_SECRET) {
    const ok = await verify(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET);
    if (!ok) return json({ error: "bad signature" }, 400);
  } else {
    return json({ error: "webhook secret not set" }, 503);
  }
  let ev = {};
  try { ev = JSON.parse(raw); } catch (e) { return json({ error: "bad json" }, 400); }
  const obj = (ev.data && ev.data.object) || {};
  const email = obj.customer_details ? obj.customer_details.email : obj.customer_email;
  const stripeCustomer = typeof obj.customer === "string" ? obj.customer : "";
  let plan = "";
  let touched = 0;
  if (ev.type === "checkout.session.completed" || ev.type === "checkout.session.async_payment_succeeded") {
    // The plan is the one on the price that was bought; the metadata we send at
    // checkout carries it, and a session without it is at least a paid one.
    plan = (obj.metadata && obj.metadata.plan) || "personal";
    touched = await setPlan(env.DB, { email, stripeCustomer, plan });
  } else if (ev.type === "customer.subscription.deleted") {
    touched = await setPlan(env.DB, { email, stripeCustomer, plan: "free" });
  }
  return json({ received: true, type: ev.type, updated: touched });
}
