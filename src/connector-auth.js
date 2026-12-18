// AIME - signing in to a connector (Notion, Linear, Atlassian, GitHub, any MCP
// server), from the Connectors screen.
//
//   Sign in --> the person's own browser --> the app's consent page
//           --> /oauth/callback here --> the token, locked away in the mail helper
//
// This is MCP's own sign-in: find the app's sign-in server from the MCP server,
// introduce AIME to it, then OAuth with PKCE. Apps that will not be introduced to
// (Slack, Google) take a client ID the person makes once; GitHub takes a token.
//
// The token never touches D1 or the page. scripts/mail-hub.mjs keeps it, encrypted
// with the same key as the mail passwords, and it is only ever sent to the address
// it was given for.

import { askHub } from "./mailhub.js";

const te = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const isHere = (host) => /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/.test(host);

/** An address a secret may be sent to: https, or this computer. */
export function safeUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === "https:" || (u.protocol === "http:" && isHere(u.hostname)) ? u : null;
  } catch (e) { return null; }
}

// ---------- what the mail helper keeps ----------

const slot = (name) => "mcp:" + name;
export const readSecret = async (env, name) => (await askHub(env, "/secret/get", { name: slot(name) }, 5000)).value || null;
const writeSecret = (env, name, value) => askHub(env, "/secret/set", { name: slot(name), value }, 5000);
export const forgetSecret = (env, name) => askHub(env, "/secret/forget", { name: slot(name) }, 5000);
/** The names of the connectors that are signed in. */
export async function signedIn(env) {
  const r = await askHub(env, "/secret/list", {}, 5000);
  return new Set((r.ok ? r.names : []).filter((n) => n.startsWith("mcp:")).map((n) => n.slice(4)));
}
export const saveToken = (env, server, token) => writeSecret(env, server.name, { url: server.url, access: token });

// ---------- finding the sign-in server ----------

async function getJson(url) {
  try {
    const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}
const wellKnown = (u, name) => {
  const path = u.pathname.replace(/\/+$/, "");
  return [u.origin + "/.well-known/" + name + path, u.origin + "/.well-known/" + name].filter((x, i, a) => a.indexOf(x) === i);
};

/** Where `server` sends people to sign in, or { error }. */
export async function discover(server) {
  const u = safeUrl(server);
  if (!u) return { error: "The address must start with https://" };
  // The server names its own document when it turns an unsigned call away.
  let hint = null, challenge = "";
  try {
    const r = await fetch(u.href, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), signal: AbortSignal.timeout(12000) });
    challenge = r.headers.get("www-authenticate") || "";
    if (r.body) await r.body.cancel();
    hint = safeUrl((/resource_metadata="([^"]+)"/i.exec(challenge) || [])[1]);
  } catch (e) { return { error: "That server did not answer. Check your internet connection and the address." }; }
  let resource = null;
  for (const at of [...(hint ? [hint.href] : []), ...wellKnown(u, "oauth-protected-resource")]) {
    resource = await getJson(at);
    if (resource && Array.isArray(resource.authorization_servers)) break;
    resource = null;
  }
  const issuer = safeUrl(resource ? resource.authorization_servers[0] : u.origin);
  if (!issuer) return { error: "That app's sign-in address is not secure, so AIME did not use it." };
  let meta = null;
  const path = issuer.pathname.replace(/\/+$/, "");
  for (const at of [...wellKnown(issuer, "oauth-authorization-server"), ...wellKnown(issuer, "openid-configuration"), issuer.origin + path + "/.well-known/openid-configuration"]) {
    meta = await getJson(at);
    if (meta && safeUrl(meta.authorization_endpoint) && safeUrl(meta.token_endpoint)) break;
    meta = null;
  }
  if (!meta) return { error: "That server has no sign-in page AIME can use. If the app gave you a token, paste it instead." };
  const asked = (/scope="([^"]+)"/i.exec(challenge) || [])[1];
  return {
    issuer: String(meta.issuer || issuer.href), authorize: meta.authorization_endpoint, token: meta.token_endpoint,
    register: safeUrl(meta.registration_endpoint) ? meta.registration_endpoint : "",
    methods: meta.token_endpoint_auth_methods_supported || ["client_secret_basic"],
    issInReply: meta.authorization_response_iss_parameter_supported === true,
    resource: String((resource && resource.resource) || u.href),
    scope: asked || ((resource && resource.scopes_supported) || []).join(" "),
  };
}

// ---------- signing in ----------

const CALLBACK = "/oauth/callback";
const PENDING = "~signin:"; // one per sign-in under way, in the helper, ten minutes at most

/**
 * Begin: returns { ok, url } to open in the browser. `client` is { id, secret }
 * when the person made their own; otherwise AIME introduces itself to the app.
 */
export async function beginSignIn(env, server, origin, client = {}) {
  const here = safeUrl(origin);
  if (!here || !isHere(here.hostname)) return { ok: false, error: "Signing in to apps works in AIME Desktop, not from another computer." };
  const at = await discover(server.url);
  if (at.error) return { ok: false, error: at.error };
  const redirect = here.origin + CALLBACK;
  let id = String(client.id || "").trim(), secret = String(client.secret || "").trim(), method = "";
  if (!id) {
    if (!at.register) return { ok: false, error: "This app wants its own client ID first. Fill it in below.", needClient: true };
    let r = null;
    try {
      r = await fetch(at.register, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ client_name: "AIME", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", ...(at.scope ? { scope: at.scope } : {}) }),
      });
    } catch (e) { /* said below */ }
    const c = r && r.ok ? await r.json().catch(() => null) : null;
    if (!c || !c.client_id) return { ok: false, error: "The app would not let AIME introduce itself" + (r ? " (it answered " + r.status + ")" : "") + ". If you have your own client ID for it, fill that in below.", needClient: true };
    id = c.client_id; secret = c.client_secret || ""; method = c.token_endpoint_auth_method || "";
  }
  if (!secret) method = "none";
  else if (!method || method === "none") method = at.methods.includes("client_secret_post") ? "client_secret_post" : "client_secret_basic";
  const state = random(), verifier = random();
  const kept = await askHub(env, "/secret/set", {
    name: PENDING + state, minutes: 10,
    value: { server, redirect, verifier, id, secret, method, token: at.token, issuer: at.issuer, issInReply: at.issInReply, resource: at.resource },
  }, 5000);
  if (!kept.ok) return { ok: false, error: kept.error };
  const go = new URL(at.authorize);
  const q = { response_type: "code", client_id: id, redirect_uri: redirect, state, code_challenge: b64(await crypto.subtle.digest("SHA-256", te.encode(verifier))), code_challenge_method: "S256", resource: at.resource, ...(at.scope ? { scope: at.scope } : {}) };
  // Google only hands out a lasting sign-in when asked for one.
  if (/(^|\.)google\.com$/.test(go.hostname)) Object.assign(q, { access_type: "offline", prompt: "consent" });
  for (const [k, v] of Object.entries(q)) go.searchParams.set(k, v);
  return { ok: true, url: go.href };
}

async function askToken(rec, fields) {
  const body = new URLSearchParams({ ...fields, ...(rec.resource ? { resource: rec.resource } : {}) });
  const headers = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (rec.method === "client_secret_basic") headers.authorization = "Basic " + btoa(encodeURIComponent(rec.id) + ":" + encodeURIComponent(rec.secret));
  else { body.set("client_id", rec.id); if (rec.secret) body.set("client_secret", rec.secret); }
  const r = await fetch(rec.token, { method: "POST", headers, body: body.toString(), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  // Slack nests a person's token; everyone else answers as the standard says.
  const t = j.access_token ? j : j.authed_user || {};
  return t.access_token
    ? { ok: true, access: t.access_token, refresh: t.refresh_token || "", expires: t.expires_in ? Date.now() + Number(t.expires_in) * 1000 : 0 }
    : { ok: false, refused: r.status < 500, error: String(j.error_description || j.error || "http " + r.status).slice(0, 200) };
}

/** The browser came back. Returns { ok, server } or { ok:false, error }. */
export async function finishSignIn(env, url) {
  const state = url.searchParams.get("state") || "";
  if (!/^[\w-]{43}$/.test(state)) return { ok: false, error: "This page is only for coming back from a sign-in." };
  const p = (await askHub(env, "/secret/get", { name: PENDING + state }, 5000)).value;
  if (!p) return { ok: false, error: "That sign-in has expired. Start it again in AIME." };
  await askHub(env, "/secret/forget", { name: PENDING + state }, 5000); // used once
  const iss = url.searchParams.get("iss");
  if (iss ? iss !== p.issuer : p.issInReply) return { ok: false, error: "The answer came from a different sign-in page, so AIME ignored it." };
  const code = url.searchParams.get("code");
  if (!code) return { ok: false, error: url.searchParams.get("error") === "access_denied" ? "You said no, so nothing was connected." : "The app did not finish the sign-in: " + String(url.searchParams.get("error_description") || url.searchParams.get("error") || "no reason given").slice(0, 200) };
  let t;
  try { t = await askToken(p, { grant_type: "authorization_code", code, redirect_uri: p.redirect, code_verifier: p.verifier }); } catch (e) { return { ok: false, error: "The app stopped answering. Try again." }; }
  if (!t.ok) return { ok: false, error: "The app refused the sign-in: " + t.error };
  const kept = await writeSecret(env, p.server.name, { url: p.server.url, access: t.access, refresh: t.refresh, expires: t.expires, token: p.token, id: p.id, secret: p.secret, method: p.method, resource: p.resource });
  return kept.ok ? { ok: true, server: p.server } : { ok: false, error: kept.error };
}

const renewing = new Map(); // one renewal at a time: a second would spend the same ticket
/** The token for a server's address, renewed when it is about to run out; "" when not signed in. */
export async function connectorToken(env, server) {
  const rec = await readSecret(env, server.name);
  if (!rec || rec.url !== server.url) return "";
  if (!rec.expires || rec.expires > Date.now() + 60000) return rec.access;
  if (!rec.refresh) return "";
  if (!renewing.has(server.name)) {
    renewing.set(server.name, (async () => {
      const t = await askToken(rec, { grant_type: "refresh_token", refresh_token: rec.refresh }).catch(() => null);
      if (t && t.ok) { await writeSecret(env, server.name, { ...rec, access: t.access, refresh: t.refresh || rec.refresh, expires: t.expires }); return t.access; }
      if (t && t.refused) await forgetSecret(env, server.name); // the app ended it: say so, rather than fail each time
      return "";
    })().finally(() => renewing.delete(server.name)));
  }
  return renewing.get(server.name);
}

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
/** What the browser shows at the end. */
export function doneSigningIn(ok, title, text) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AIME</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:linear-gradient(170deg,#16134a,#4a3a96 55%,#d9688f);color:#fff;font:20px/1.5 Twemoji Country Flags,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}main{max-width:30rem;margin:1rem;padding:2.2rem 2.4rem;border-radius:22px;background:rgba(24,20,78,.62);border:1px solid rgba(255,255,255,.28)}h1{margin:0 0 .5rem;font-size:30px;color:${ok ? "#7dffb8" : "#ffb3bd"}}p{margin:0}</style><main><h1>${esc(title)}</h1><p>${esc(text)}</p></main></html>`, {
    status: ok ? 200 : 400,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });
}
