// PayPal's API, live or sandbox by PAYPAL_ENV.
const PAYPAL_API = {
  live: "https://api-m.paypal.com",
  sandbox: "https://api-m.sandbox.paypal.com",
};

export const paypalReady = (env) => Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET);

/** { base, token } or { error }. */
export async function paypalToken(env) {
  const base = env.PAYPAL_ENV === "live" ? PAYPAL_API.live : PAYPAL_API.sandbox;
  const r = await fetch(base + "/v1/oauth2/token", {
    method: "POST",
    headers: { authorization: "Basic " + btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET), "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out.access_token) return { error: out.error_description || "PayPal answered " + r.status };
  return { base, token: out.access_token };
}
