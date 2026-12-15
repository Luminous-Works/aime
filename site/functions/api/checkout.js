// POST /api/checkout  { plan, email }
//
// Turns a plan into a payment page. The Stripe price for each plan comes from
// the environment (STRIPE_PRICE_PERSONAL, STRIPE_PRICE_EXECUTIVE) so the code
// never hard-codes an id that does not exist yet; the secret key is a Worker
// secret (STRIPE_SECRET_KEY), never in this file.
//
// Answers: 200 { ok, url } · 400 · 503 (payments not set up yet)

const PLAN_ENV = { personal: "STRIPE_PRICE_PERSONAL", executive: "STRIPE_PRICE_EXECUTIVE" };

function json(o, s = 200) {
  return new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export async function onRequestPost({ request, env }) {
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: "Expected JSON." }, 400); }
  const plan = String(body.plan || "");
  const priceEnv = PLAN_ENV[plan];
  if (!priceEnv) return json({ error: "Pick a plan: personal or executive." }, 400);
  const price = env[priceEnv];
  if (!env.STRIPE_SECRET_KEY || !price) {
    return json({ error: "Checkout is opening soon. Write to owner@luminousworksllc.com and we will set you up today." }, 503);
  }

  const origin = new URL(request.url).origin;
  const params = new URLSearchParams();
  params.set("mode", "subscription");
  params.set("line_items[0][price]", price);
  params.set("line_items[0][quantity]", "1");
  params.set("success_url", origin + "/welcome.html?paid=1");
  params.set("cancel_url", origin + "/index.html#pricing");
  params.set("allow_promotion_codes", "true");
  // The webhook reads this back to know which plan was bought.
  params.set("metadata[plan]", plan);
  const email = String(body.email || "").trim().toLowerCase();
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
  return json({ ok: true, url: out.url });
}
