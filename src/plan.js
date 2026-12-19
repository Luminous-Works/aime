// AIME - what a hosted install includes: how many replies a month, and the
// owner's sign-in with the password they chose when they bought it.
// An install that runs on its owner's own machine sets none of this and has no limit.
//
//   AIME_REPLIES_PER_MONTH  1000   (unset or 0: no limit)
//   AIME_OWNER_PASS         "<iterations>$<salt hex>$<PBKDF2-SHA256 hex>"  (a secret)

import { rawSetting, setSetting } from "./settings.js";

export const monthlyLimit = (env) => Math.max(0, Math.floor(Number(env && env.AIME_REPLIES_PER_MONTH) || 0));
export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

/**
 * Where this month stands. Letters and chat lines both cost a model call, so both
 * count. Replies bought on top are used only once a month's own are gone, and
 * what is left of them carries over.
 */
export async function usage(db, env, now = new Date()) {
  const limit = monthlyLimit(env);
  const month = monthStart(now).slice(0, 7);
  const by = {};
  for (const sql of [
    "SELECT substr(created_at, 1, 7) AS m, COUNT(*) AS n FROM messages WHERE direction = 'out' GROUP BY m",
    "SELECT substr(created_at, 1, 7) AS m, COUNT(*) AS n FROM chat WHERE author = 'aime' AND kind != 'game' GROUP BY m",
  ]) {
    // A table that does not exist yet has nothing in it.
    try { for (const r of (await db.prepare(sql).all()).results || []) by[r.m] = (by[r.m] || 0) + r.n; } catch (e) {}
  }
  const used = by[month] || 0;
  if (!limit) return { used, limit, left: null, extra: 0 };
  let bought = 0;
  try { bought = Number(await rawSetting(db, BOUGHT)) || 0; } catch (e) {}
  const over = (m) => Math.max(0, (by[m] || 0) - limit);
  const earlier = Object.keys(by).filter((m) => m !== month).reduce((n, m) => n + over(m), 0);
  const extra = Math.max(0, bought - earlier - over(month));
  return { used, limit, extra, left: Math.max(0, limit - used) + extra };
}

// ---------- replies bought on the website ----------
//   AIME_SITE       https://...   where they are sold
//   AIME_CUSTOMER   the customer's id there
//   AIME_SITE_KEY   what proves which customer is asking (a secret)
const BOUGHT = "replies_bought";
let asked = 0;

/** Ask the website how many they have bought. At most every 30 seconds. */
export async function refreshBought(db, env, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!env || !env.AIME_SITE || !env.AIME_SITE_KEY || now - asked < 30000) return;
  asked = now;
  try {
    const r = await fetchImpl(env.AIME_SITE + "/api/replies", { headers: { authorization: "Bearer " + env.AIME_SITE_KEY }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return;
    const n = Number((await r.json()).bought);
    if (Number.isFinite(n) && n >= 0) await setSetting(db, BOUGHT, String(n));
  } catch (e) { console.error("[aime] could not ask how many replies were bought: " + (e && e.message)); }
}
export const moreUrl = (env) => (env && env.AIME_SITE && env.AIME_CUSTOMER ? env.AIME_SITE + "/api/replies?customer=" + encodeURIComponent(env.AIME_CUSTOMER) : "");

/** May AIME write one more? Always, where there is no limit. */
export async function mayReply(db, env, now = new Date()) {
  if (!monthlyLimit(env)) return true;
  if ((await usage(db, env, now)).left > 0) return true;
  await refreshBought(db, env);
  return (await usage(db, env, now)).left > 0;
}

// ---------- the owner's password ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const bytes = (h) => new Uint8Array((String(h).match(/../g) || []).map((x) => parseInt(x, 16)));
const same = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export async function passwordHash(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: bytes(saltHex), iterations, hash: "SHA-256" }, key, 256));
}

// The hash is slow on purpose and every request carries the password, so a
// right one is remembered (as a fast digest, in this process only).
let known = "";
// Wrong guesses: past this many in a minute, nobody is checked until it is over.
const MAX_WRONG = 20;
let wrong = { since: 0, n: 0 };

// A password changed on the sign-in page lives in this install's own database
// and replaces the one from the signup.
const CHANGED = "owner_pass";
export async function ownerPass(env) {
  if (!env || !env.AIME_OWNER_PASS) return "";
  try { const v = await rawSetting(env.DB, CHANGED); if (v) return v; } catch (e) {}
  return String(env.AIME_OWNER_PASS);
}
export async function changePassword(env, password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const rounds = 100000; // the most Cloudflare's runtime will do
  await setSetting(env.DB, CHANGED, rounds + "$" + salt + "$" + (await passwordHash(password, salt, rounds)));
}

/** Is this the owner's password? */
export async function checkPassword(env, pass, now = Date.now()) {
  const [iter, salt, want] = (await ownerPass(env)).split("$");
  if (!want || !/^\d+$/.test(iter) || !pass) return false;
  const quick = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(want + "\n" + pass)));
  if (known && same(known, quick)) return true;
  if (now - wrong.since > 60000) wrong = { since: now, n: 0 };
  if (wrong.n >= MAX_WRONG) return false;
  if (same(await passwordHash(pass, salt, Number(iter)), want)) { known = quick; return true; }
  wrong.n++;
  return false;
}

export async function ownerPasswordOk(request, env, now = Date.now()) {
  if (!env || !env.AIME_OWNER_PASS) return false;
  const m = /^Basic\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  if (!m) return false;
  let text = "";
  try { text = new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))); } catch (e) { return false; }
  const at = text.indexOf(":");
  return at < 0 ? false : checkPassword(env, text.slice(at + 1), now);
}

// ---------- signed slips: the sign-in cookie and the new-password link ----------
// "<expires>.<signature>". The signature covers the password's hash, so changing
// the password ends every sign-in and every unused link at once.
async function sign(env, what, until) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("aime-slip:" + env.EMAIL_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode([what, until, await ownerPass(env)].join("\n"))));
}
export async function slip(env, what, ms, now = Date.now()) {
  const until = now + ms;
  return until + "." + (await sign(env, what, until));
}
export async function slipOk(env, what, value, now = Date.now()) {
  const [until, sig] = String(value || "").split(".");
  if (!env || !env.EMAIL_SECRET || !env.AIME_OWNER_PASS || !sig || !/^\d{13}$/.test(until) || Number(until) < now) return false;
  return same(sig, await sign(env, what, until));
}

/** A page on another site may not act through a browser that is signed in here. */
export function fromAnotherSite(request) {
  if (/^(GET|HEAD|OPTIONS)$/.test(request.method)) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  return Boolean(origin && origin !== "null" && origin !== new URL(request.url).origin);
}
