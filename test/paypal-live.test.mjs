import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { personalPlan, webhook, setVars, EVENTS } from "../scripts/paypal-live.mjs";

const fake = (answers) => { const log = []; const call = async (m, p, b) => { log.push(m + " " + p); const a = answers[m + " " + p.split("?")[0]]; return typeof a === "function" ? a(b) : a || {}; }; call.log = log; return call; };

test("a first run makes the plan and the webhook", async () => {
  let plan, hook;
  const call = fake({ "POST /v1/catalogs/products": { id: "PROD" }, "POST /v1/billing/plans": (b) => { plan = b; return { id: "P-9" }; }, "POST /v1/notifications/webhooks": (b) => { hook = b; return { id: "WH" }; } });
  assert.deepEqual(await personalPlan(call), { id: "P-9", made: true });
  assert.equal(plan.billing_cycles[0].pricing_scheme.fixed_price.value, "10.00"); assert.equal(plan.billing_cycles[0].total_cycles, 0); assert.equal(plan.product_id, "PROD");
  assert.equal((await webhook(call)).id, "WH"); assert.equal(hook.url, "https://aime-site-bxe.pages.dev/api/paypal-webhook"); assert.equal(hook.event_types.length, EVENTS.length);
});
test("a second run reuses them, and never an old price", async () => {
  const price = (v) => ({ billing_cycles: [{ pricing_scheme: { fixed_price: { value: v, currency_code: "USD" } } }] });
  const call = fake({ "GET /v1/catalogs/products": { products: [{ id: "PROD", name: "AIME" }] }, "GET /v1/billing/plans": { plans: [{ id: "P-old", name: "AIME Personal", status: "ACTIVE" }, { id: "P-9", name: "AIME Personal", status: "ACTIVE" }] }, "GET /v1/billing/plans/P-old": price("20.0"), "GET /v1/billing/plans/P-9": price("10.0"),
    "GET /v1/notifications/webhooks": { webhooks: [{ id: "WH", url: "https://aime-site-bxe.pages.dev/api/paypal-webhook", event_types: [{ name: "PAYMENT.SALE.COMPLETED" }] }] } });
  assert.deepEqual(await personalPlan(call), { id: "P-9", made: false });
  assert.deepEqual(await webhook(call), { id: "WH", made: false });
  assert.ok(call.log.includes("PATCH /v1/notifications/webhooks/WH")); assert.ok(!call.log.some((l) => l.startsWith("POST")));
});
test("the site's settings take the new values and stay readable", () => {
  const out = setVars(readFileSync(new URL("../site/wrangler.jsonc", import.meta.url), "utf8"), { PAYPAL_ENV: "live", PAYPAL_CLIENT_ID: "AB$&1", PAYPAL_PLAN_PERSONAL: "P-9" });
  const j = JSON.parse(out.replace(/^\s*\/\/.*$/gm, ""));
  assert.deepEqual(j.vars, { PAYPAL_ENV: "live", PAYPAL_CLIENT_ID: "AB$&1", PAYPAL_PLAN_PERSONAL: "P-9" }); assert.match(out, /Secrets stay out/);
});
