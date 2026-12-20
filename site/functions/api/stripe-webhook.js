// POST /api/stripe-webhook
//
// Stripe tells this page when a checkout is paid or a subscription changes.
// Each event marks the customer's plan in the customers table (the one signup
// writes), so a paid account is the same account you signed up with.
//
// Set STRIPE_WEBHOOK_SECRET when you register the endpoint in Stripe; without
// it every event is refused, because anyone could post here otherwise.

import { json, ensureCustomers, recordPayment, markPaid, markEnded } from "../_lib/customers.js";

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

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "not connected to a database" }, 503);
  const raw = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET) return json({ error: "webhook secret not set" }, 503);
  const ok = await verify(raw, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET);
  if (!ok) return json({ error: "bad signature" }, 400);

  let ev = {};
  try { ev = JSON.parse(raw); } catch (e) { return json({ error: "bad json" }, 400); }
  const obj = (ev.data && ev.data.object) || {};
  const meta = obj.metadata || {};
  const email = obj.customer_details ? obj.customer_details.email : obj.customer_email;
  const processorCustomer = typeof obj.customer === "string" ? obj.customer : "";
  await ensureCustomers(env.DB);
  await recordPayment(env.DB, { id: ev.id, type: ev.type, customer: meta.customer, email, processorCustomer });
  let updated = 0;
  if (ev.type === "checkout.session.completed" || ev.type === "checkout.session.async_payment_succeeded") {
    // The plan is the one that was bought; a session without it was at least paid.
    updated = await markPaid(env.DB, { customer: meta.customer, email, processorCustomer, plan: meta.plan });
  } else if (ev.type === "customer.subscription.deleted") {
    updated = await markEnded(env.DB, { email, processorCustomer });
  }
  return json({ received: true, type: ev.type, updated });
}
