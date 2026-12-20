// More replies for a customer's AIME, paid once.
//
//   GET  /api/replies                     their AIME asks (Bearer <site key>) -> { bought }
//   GET  /api/replies?customer=<id>       their browser: on to PayPal
//   GET  /api/replies?token=<order id>    back from PayPal: take the payment
import { json, ensureCustomers, recordPayment, addPack, PACK } from "../_lib/customers.js";
import { paypalReady, paypalToken } from "../_lib/paypal.js";

const go = (url) => new Response(null, { status: 303, headers: { location: url, "cache-control": "no-store" } });

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: "not connected to a database" }, 503);
  await ensureCustomers(env.DB);
  const url = new URL(request.url);
  const done = (how) => go(url.origin + "/replies.html?" + how);

  const key = (/^Bearer\s+([0-9a-f]{64})$/.exec(request.headers.get("authorization") || "") || [])[1];
  if (key) {
    const c = await env.DB.prepare("SELECT id FROM customers WHERE site_key = ?").bind(key).first();
    if (!c) return json({ error: "unknown key" }, 401);
    const r = await env.DB.prepare("SELECT COALESCE(SUM(replies), 0) AS n FROM topups WHERE customer = ?").bind(c.id).first();
    return json({ bought: r.n, pack: PACK });
  }

  if (!paypalReady(env)) return done("soon=1");
  const pp = await paypalToken(env);
  if (pp.error) return done("failed=1");
  const call = (path, body, id) => fetch(pp.base + path, {
    method: "POST",
    headers: { authorization: "Bearer " + pp.token, "content-type": "application/json", "PayPal-Request-Id": id },
    body: JSON.stringify(body),
  });

  const order = url.searchParams.get("token");
  if (order) {
    if (!/^[A-Z0-9]{10,30}$/.test(order)) return done("failed=1");
    const r = await call("/v2/checkout/orders/" + order + "/capture", {}, "capture-" + order);
    const out = await r.json().catch(() => ({}));
    const unit = (out.purchase_units || [])[0] || {};
    const cap = ((unit.payments || {}).captures || [])[0] || {};
    const customer = String(cap.custom_id || "").split(":")[0];
    if (cap.status === "COMPLETED") {
      await recordPayment(env.DB, { id: cap.id, type: "REPLIES.CAPTURED", customer });
      await addPack(env.DB, { payment: cap.id, customer, value: cap.amount && cap.amount.value, currency: cap.amount && cap.amount.currency_code });
      return done("paid=1");
    }
    // Already taken (a page refresh), or waiting on PayPal: the webhook settles it.
    const already = JSON.stringify(out).includes("ORDER_ALREADY_CAPTURED");
    return done(already ? "paid=1" : cap.status === "PENDING" ? "pending=1" : "failed=1");
  }

  const customer = String(url.searchParams.get("customer") || "").slice(0, 64);
  const c = await env.DB.prepare("SELECT id FROM customers WHERE id = ? AND paid_plan IS NOT NULL").bind(customer).first();
  if (!c) return done("unknown=1");
  const r = await call("/v2/checkout/orders", {
    intent: "CAPTURE",
    purchase_units: [{ custom_id: c.id + ":replies", description: PACK.replies.toLocaleString("en-US") + " more AIME replies", amount: { currency_code: "USD", value: PACK.usd } }],
    application_context: { brand_name: "AIME", user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING", landing_page: "BILLING", return_url: url.origin + "/api/replies", cancel_url: url.origin + "/replies.html?cancelled=1" },
  }, crypto.randomUUID());
  const out = await r.json().catch(() => ({}));
  const approve = (out.links || []).find((l) => l.rel === "approve" || l.rel === "payer-action");
  return approve ? go(approve.href) : done("failed=1");
}
