// Create AIME's two PayPal subscription plans (Personal $10, Executive $20)
// through PayPal's REST API, so nobody has to click through the dashboard.
//
//   node scripts/paypal-plans.mjs          (sandbox by default)
//   PAYPAL_ENV=live node scripts/paypal-plans.mjs
//
// Reads PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET from the environment, or from
// .dev.vars in this folder. Prints the plan ids to put in PAYPAL_PLAN_PERSONAL
// and PAYPAL_PLAN_EXECUTIVE. Nothing here is charged: a plan is a definition.

import { readFileSync } from "node:fs";

const API = { live: "https://api-m.paypal.com", sandbox: "https://api-m.sandbox.paypal.com" };

function fromDevVars(name) {
  try {
    const text = readFileSync(".dev.vars", "utf8");
    for (const line of text.split("\n")) if (line.startsWith(name + "=")) return line.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
  } catch (e) { /* no .dev.vars */ }
  return "";
}

const read = (n) => process.env[n] || fromDevVars(n);
const uuid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const base = process.env.PAYPAL_ENV === "live" ? API.live : API.sandbox;
const id = read("PAYPAL_CLIENT_ID");
const secret = read("PAYPAL_CLIENT_SECRET");
if (!id || !secret) {
  console.error("Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET in the environment or .dev.vars.");
  process.exit(1);
}

async function call(path, body) {
  const tok = await fetch(base + "/v1/oauth2/token", {
    method: "POST",
    headers: { authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64"), "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  const t = await tok.json();
  if (!t.access_token) { console.error("No PayPal token: " + (t.error_description || tok.status)); process.exit(1); }
  const r = await fetch(base + path, {
    method: "POST",
    headers: { authorization: "Bearer " + t.access_token, "content-type": "application/json", "PayPal-Request-Id": crypto.randomUUID() },
    body: JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(path + " failed: " + (out.message || r.status) + " " + JSON.stringify(out.details || "")); process.exit(1); }
  return out;
}

const product = await call("/v1/catalogs/products", { name: "AIME", description: "The assistant that lives in your mail", type: "SERVICE" });
console.log("product:", product.id);

for (const [plan, price] of [["PERSONAL", "10.00"], ["EXECUTIVE", "20.00"]]) {
  const p = await call("/v1/billing/plans", {
    product_id: product.id,
    name: "AIME " + plan[0] + plan.slice(1).toLowerCase(),
    status: "ACTIVE",
    billing_cycles: [{
      frequency: { interval_unit: "MONTH", interval_count: 1 },
      tenure_type: "REGULAR",
      sequence: 1,
      total_cycles: 0,
      pricing_scheme: { fixed_price: { value: price, currency_code: "USD" } },
    }],
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 2 },
  });
  console.log("PAYPAL_PLAN_" + plan + "=" + p.id);
}
