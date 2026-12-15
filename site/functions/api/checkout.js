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

const STRIPE_PLAN = { personal: "STRIPE_PRICE_PERSONAL", executive: "STRIPE_PRICE_EXECUTIVE" };
const PAYPAL_PLAN = { personal: "PAYPAL_PLAN_PERSONAL", executive: "PAYPAL_PLAN_EXECUTIVE" };
const PAYPAL_API = {
  live: "https://api-m.paypal.com",
  sandbox: "https://api-m.sandbox.paypal.com",
};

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

// An access token from the client id and secret. Cached for the life of one
// request only: a token lasts ~9 hours and this route is called once per buyer.
async function paypalToken(env) {
  const base = env.PAYPAL_ENV === "live" ? PAYPAL_API.live : PAYPAL_API.sandbox;
  const auth = btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET);
  const r = await fetch(base + "/v1/oauth2/token", {
    method: "POST",
    headers: { authorization: "Basic " + auth, "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out.access_token) {
    return { error: out && out.error_description ? out.error_description : "PayPal answered " + r.status };
  }
  return { base, token: out.access_token };
}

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

export async function onRequestPost({ request, env }) {
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: "Expected JSON." }, 400); }
  const plan = String(body.plan || "");
  const provider = String(body.provider || "stripe");
  if (!STRIPE_PLAN[plan]) return json({ error: "Pick a plan: personal or executive." }, 400);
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
