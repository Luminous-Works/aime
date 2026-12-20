// POST /api/checkout  { plan, email, customer, provider }
//
// Turns a plan into a payment page. Two providers, one route:
//   provider "stripe" (the default) -> a Stripe Checkout session
//   provider "paypal"               -> a PayPal order the buyer approves
//
// Nothing secret lives in this file: the Stripe key and price ids come from
// the environment (STRIPE_SECRET_KEY, STRIPE_PRICE_PERSONAL,
// STRIPE_PRICE_EXECUTIVE) and PayPal's from PAYPAL_CLIENT_ID,
// PAYPAL_CLIENT_SECRET and PAYPAL_PLAN_PERSONAL / PAYPAL_PLAN_EXECUTIVE.
//
// Answers: 200 { ok, url } · 400 (bad input) · 502 (the provider refused)
//          503 (that provider is not set up yet)

import { paypalToken } from "../_lib/paypal.js";

const STRIPE_PLAN = { personal: "STRIPE_PRICE_PERSONAL", executive: "STRIPE_PRICE_EXECUTIVE" };
const PAYPAL_PLAN = { personal: "PAYPAL_PLAN_PERSONAL", executive: "PAYPAL_PLAN_EXECUTIVE" };
function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

const notReady = () => json({ error: "Checkout is opening soon. Write to owner@luminousworksllc.com and we will set you up today." }, 503);

// ---------- Stripe ----------

async function stripeCheckout(env, { plan, email, customer, origin }) {
  const price = env[STRIPE_PLAN[plan]];
  if (!env.STRIPE_SECRET_KEY || !price) return notReady();
  const params = new URLSearchParams();
  params.set("mode", "subscription");
  params.set("line_items[0][price]", price);
  params.set("line_items[0][quantity]", "1");
  params.set("success_url", origin + "/welcome.html?paid=1&via=stripe");
  params.set("cancel_url", origin + "/index.html#pricing");
  params.set("allow_promotion_codes", "true");
  // The webhook reads these back: which plan was bought, for which account.
  params.set("metadata[plan]", plan);
  if (customer) params.set("metadata[customer]", customer);
  if (email) params.set("customer_email", email);

  const r = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: "Bearer " + env.STRIPE_SECRET_KEY, "content-type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out.url) {
    // Stripe's own message when it gives one (a wrong price id, a test key in live mode...)
    const why = out && out.error && out.error.message ? out.error.message : "Stripe answered " + r.status;
    return json({ error: "Could not start checkout: " + why }, 502);
  }
  return json({ ok: true, provider: "stripe", url: out.url });
}

// ---------- PayPal ----------

async function paypalCheckout(env, { plan, email, customer, origin }) {
  const planId = env[PAYPAL_PLAN[plan]];
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET || !planId) return notReady();
  const got = await paypalToken(env);
  if (got.error) return json({ error: "Could not start PayPal: " + got.error }, 502);

  const r = await fetch(got.base + "/v1/billing/subscriptions", {
    method: "POST",
    headers: { authorization: "Bearer " + got.token, "content-type": "application/json", "PayPal-Request-Id": crypto.randomUUID() },
    body: JSON.stringify({
      plan_id: planId,
      custom_id: [customer || "", plan].join(":"),
      ...(email ? { subscriber: { email_address: email } } : {}),
      application_context: {
        brand_name: "AIME",
        user_action: "SUBSCRIBE_NOW",
        shipping_preference: "NO_SHIPPING",
        return_url: origin + "/welcome.html?paid=1&via=paypal",
        cancel_url: origin + "/index.html#pricing",
      },
    }),
  });
  const out = await r.json().catch(() => ({}));
  const approve = (out.links || []).find((l) => l.rel === "approve" || l.rel === "payer-action");
  if (!r.ok || !approve) {
    const why = out && out.message ? out.message : "PayPal answered " + r.status;
    return json({ error: "Could not start PayPal: " + why }, 502);
  }
  return json({ ok: true, provider: "paypal", url: approve.href, id: out.id });
}

// ---------- the route ----------

// What the page needs to draw PayPal's buttons. A client id is public by design.
export async function onRequestGet({ env }) {
  const ready = Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_PLAN_PERSONAL);
  return json({ paypal: ready ? env.PAYPAL_CLIENT_ID : "" });
}

export async function onRequestPost({ request, env }) {
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: "Expected JSON." }, 400); }
  const plan = String(body.plan || "");
  const provider = String(body.provider || "stripe");
  if (plan === "executive") return json({ error: "Executive opens in January. Join the list and we will write to you." }, 400);
  if (plan !== "personal") return json({ error: "Pick a plan." }, 400);
  // Money with no account behind it is money we cannot deliver on.
  if (!body.customer) return json({ error: "Make your account first, so your AIME has an owner." }, 400);
  if (provider !== "stripe" && provider !== "paypal") return json({ error: "Pick Stripe or PayPal." }, 400);
  const origin = new URL(request.url).origin;
  const details = {
    plan,
    origin,
    email: String(body.email || "").trim().toLowerCase(),
    customer: String(body.customer || "").slice(0, 64),
  };
  return provider === "paypal" ? paypalCheckout(env, details) : stripeCheckout(env, details);
}
