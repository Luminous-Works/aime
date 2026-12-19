#!/usr/bin/env node
// Turn on real payments: asks for the live PayPal app's two keys, makes the $10
// plan and the webhook there, gives them to the website, and puts it online.
//
//   node scripts/paypal-live.mjs            live
//   node scripts/paypal-live.mjs --sandbox  the test side, same steps
//
// The secret is typed here, goes to PayPal and to Cloudflare's secret store, and
// is written nowhere else. Safe to run again: what exists already is reused.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = join(root, "site", "wrangler.jsonc");
const SITE = "https://aime-site-bxe.pages.dev";
const PRICE = "10.00", PLAN = "AIME Personal";
export const EVENTS = ["BILLING.SUBSCRIPTION.ACTIVATED", "BILLING.SUBSCRIPTION.CANCELLED", "BILLING.SUBSCRIPTION.SUSPENDED", "BILLING.SUBSCRIPTION.EXPIRED", "PAYMENT.SALE.COMPLETED", "PAYMENT.CAPTURE.COMPLETED"];

export async function connect(base, id, secret) {
  const r = await fetch(base + "/v1/oauth2/token", { method: "POST", headers: { authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64"), "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
  const t = await r.json().catch(() => ({}));
  if (!t.access_token) throw new Error("PayPal did not accept those keys: " + (t.error_description || r.status) + ". Check they are from the same app, on the " + (base.includes("sandbox") ? "Sandbox" : "Live") + " side.");
  return async (method, path, body) => {
    const q = await fetch(base + path, { method, headers: { authorization: "Bearer " + t.access_token, "content-type": "application/json", prefer: "return=representation" }, body: body && JSON.stringify(body) });
    const out = await q.json().catch(() => ({}));
    if (!q.ok) throw new Error("PayPal refused " + method + " " + path + ": " + (out.message || q.status) + (out.details ? " " + out.details.map((d) => d.description || d.issue).join("; ") : ""));
    return out;
  };
}

/** The $10 plan's id: the one that is there, or a new one. */
export async function personalPlan(call) {
  const products = (await call("GET", "/v1/catalogs/products?page_size=20")).products || [];
  const product = products.find((p) => p.name === "AIME") || (await call("POST", "/v1/catalogs/products", { name: "AIME", description: "The assistant that lives in your mail", type: "SERVICE", category: "SOFTWARE" }));
  const plans = (await call("GET", "/v1/billing/plans?page_size=20&product_id=" + encodeURIComponent(product.id))).plans || [];
  for (const p of plans.filter((x) => x.name === PLAN && x.status === "ACTIVE")) {
    const full = await call("GET", "/v1/billing/plans/" + p.id);
    const price = (((full.billing_cycles || [])[0] || {}).pricing_scheme || {}).fixed_price || {};
    if (Number(price.value) === Number(PRICE) && price.currency_code === "USD") return { id: p.id, made: false };
  }
  const p = await call("POST", "/v1/billing/plans", {
    product_id: product.id, name: PLAN, description: "AIME Personal, monthly", status: "ACTIVE",
    billing_cycles: [{ frequency: { interval_unit: "MONTH", interval_count: 1 }, tenure_type: "REGULAR", sequence: 1, total_cycles: 0, pricing_scheme: { fixed_price: { value: PRICE, currency_code: "USD" } } }],
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 2 },
  });
  return { id: p.id, made: true };
}

/** The webhook's id, listening for every event the site acts on. */
export async function webhook(call, url = SITE + "/api/paypal-webhook") {
  const event_types = EVENTS.map((name) => ({ name }));
  const found = ((await call("GET", "/v1/notifications/webhooks")).webhooks || []).find((w) => w.url === url);
  if (!found) return { id: (await call("POST", "/v1/notifications/webhooks", { url, event_types })).id, made: true };
  const has = new Set((found.event_types || []).map((e) => e.name));
  if (!has.has("*") && EVENTS.some((e) => !has.has(e))) await call("PATCH", "/v1/notifications/webhooks/" + found.id, [{ op: "replace", path: "/event_types", value: event_types }]);
  return { id: found.id, made: false };
}

/** Put the plain values in the site's settings, leaving its comments alone. */
export function setVars(text, vars) {
  for (const [k, v] of Object.entries(vars)) {
    const re = new RegExp('("' + k + '"\\s*:\\s*")[^"]*(")');
    if (!re.test(text)) throw new Error(k + " is not in site/wrangler.jsonc");
    text = text.replace(re, (_, a, b) => a + v + b);
  }
  return text;
}

function wrangler(args, input) {
  const r = spawnSync(process.execPath, [join(root, "node_modules", "wrangler", "bin", "wrangler.js"), ...args], { cwd: join(root, "site"), encoding: "utf8", input, env: { ...process.env, CI: "1", NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } });
  if (r.status !== 0) throw new Error("wrangler " + args.slice(0, 3).join(" ") + " failed:\n" + (r.stderr || r.stdout || "").trim().slice(-1200));
  return r.stdout;
}

function ask(question, hidden) {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write("\n"); done(a.trim()); });
    // Show that something was typed or pasted, never what.
    if (hidden) rl._writeToOutput = () => { process.stdout.write("\r\x1b[2K" + question + "*".repeat(Math.min(rl.line.length, 40))); };
  });
}

async function main() {
  const test = process.argv.includes("--sandbox"), side = test ? "sandbox" : "live";
  const base = test ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
  console.log("\nAIME payments, " + side + ". Both keys are on the app's page at developer.paypal.com, on the " + (test ? "Sandbox" : "Live") + " side.\n");
  const id = await ask("Client ID: "), secret = await ask("Secret (hidden): ", true);
  if (!id || !secret) throw new Error("Both are needed. Nothing was changed.");
  const call = await connect(base, id, secret); console.log("  PayPal accepted the keys");
  const plan = await personalPlan(call); console.log("  $10 a month plan: " + plan.id + (plan.made ? " (new)" : " (already there)"));
  const hook = await webhook(call); console.log("  webhook: " + hook.id + (hook.made ? " (new)" : " (already there)"));
  wrangler(["pages", "secret", "put", "PAYPAL_CLIENT_SECRET", "--project-name", "aime-site"], secret);
  wrangler(["pages", "secret", "put", "PAYPAL_WEBHOOK_ID", "--project-name", "aime-site"], hook.id); console.log("  secrets given to the website");
  writeFileSync(CONFIG, setVars(readFileSync(CONFIG, "utf8"), { PAYPAL_ENV: side, PAYPAL_CLIENT_ID: id, PAYPAL_PLAN_PERSONAL: plan.id }));
  wrangler(["pages", "deploy", ".", "--project-name", "aime-site"]); console.log("  website online again");
  // A post PayPal did not sign must be refused, which also proves the keys and the webhook id arrived.
  let said = "";
  for (let i = 0; i < 8 && !/bad signature/.test(said); i++) { await new Promise((r) => setTimeout(r, 3000)); said = await fetch(SITE + "/api/paypal-webhook", { method: "POST", body: "{}" }).then((r) => r.text()).catch(String); }
  if (!/bad signature/.test(said)) throw new Error("The website is up, but its PayPal check said: " + said.slice(0, 200));
  console.log("  the website checks PayPal's signature\n\n" + (test ? "SANDBOX IS READY" : "PAYMENTS ARE LIVE") + ": " + SITE + "/join.html\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error("\nSTOPPED: " + e.message); process.exit(1); });
