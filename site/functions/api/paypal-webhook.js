// POST /api/paypal-webhook
//
// PayPal tells this page when a subscription is activated, renewed, or
// cancelled. Like the Stripe webhook, it marks the customer's plan in the
// customers table.
//
// Set PAYPAL_WEBHOOK_ID (PayPal shows it when you add the endpoint in the
// dashboard) and PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET. The event is checked
// with PayPal's own verification API before it is believed: a webhook URL is
// public, so a post here proves nothing by itself.

import { json, ensureCustomers, recordPayment, markPaid, markEnded, addPack } from "../_lib/customers.js";
import { paypalToken } from "../_lib/paypal.js";

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "not connected to a database" }, 503);
  if (!env.PAYPAL_WEBHOOK_ID || !env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) return json({ error: "paypal webhook not set up" }, 503);
  const raw = await request.text();
  let ev = {};
  try { ev = JSON.parse(raw); } catch (e) { return json({ error: "bad json" }, 400); }

  const { base, token } = await paypalToken(env);
  if (!token) return json({ error: "could not reach paypal" }, 502);

  const check = await fetch(base + "/v1/notifications/verify-webhook-signature", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({
      auth_algo: request.headers.get("paypal-auth-algo"),
      cert_url: request.headers.get("paypal-cert-url"),
      transmission_id: request.headers.get("paypal-transmission-id"),
      transmission_sig: request.headers.get("paypal-transmission-sig"),
      transmission_time: request.headers.get("paypal-transmission-time"),
      webhook_id: env.PAYPAL_WEBHOOK_ID,
      webhook_event: ev,
    }),
  });
  const verdict = await check.json().catch(() => ({}));
  if (!check.ok || verdict.verification_status !== "SUCCESS") return json({ error: "bad signature" }, 400);

  const type = String(ev.event_type || "");
  const res = ev.resource || {};
  // "<customer id>:<plan>", set when the subscription was made. PayPal calls it
  // custom_id on a subscription and custom on a payment.
  const [customer, plan] = String(res.custom_id || res.custom || "").split(":");
  const email = res.subscriber ? res.subscriber.email_address : "";
  // A payment's own id is not the subscription's: that is billing_agreement_id.
  const subscription = type.startsWith("BILLING.SUBSCRIPTION.") ? res.id : res.billing_agreement_id;
  await ensureCustomers(env.DB);
  await recordPayment(env.DB, { id: ev.id, type, customer, email, processorCustomer: subscription });
  let updated = 0;
  if (type === "BILLING.SUBSCRIPTION.ACTIVATED" || type === "PAYMENT.SALE.COMPLETED") {
    updated = await markPaid(env.DB, { customer, email, processorCustomer: subscription, plan });
  } else if (type === "PAYMENT.CAPTURE.COMPLETED" && plan === "replies") {
    updated = await addPack(env.DB, { payment: res.id, customer, value: res.amount && res.amount.value, currency: res.amount && res.amount.currency_code });
  } else if (type === "BILLING.SUBSCRIPTION.CANCELLED" || type === "BILLING.SUBSCRIPTION.SUSPENDED" || type === "BILLING.SUBSCRIPTION.EXPIRED") {
    updated = await markEnded(env.DB, { customer, email, processorCustomer: subscription });
  }
  return json({ received: true, type, updated });
}
