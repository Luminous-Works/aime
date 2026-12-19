// AIME - signing in to a hosted AIME: a page of its own instead of the
// browser's username box, a cookie, and a way back in for a forgotten password.
// Only where the owner has a password of their own (AIME_OWNER_PASS); the
// desktop app and self-hosted installs keep their token.
import { checkPassword, changePassword, slip, slipOk, fromAnotherSite } from "./plan.js";
import { rawSetting, setSetting } from "./settings.js";

const COOKIE = "__Host-aime";
const STAY = 30 * 24 * 3600 * 1000, LINK = 30 * 60 * 1000, AGAIN = 2 * 60 * 1000;
export const hosted = (env) => Boolean(env && env.AIME_OWNER_PASS && env.EMAIL_SECRET);

const readCookie = (request) => ((request.headers.get("cookie") || "").match(/(?:^|;\s*)__Host-aime=([^;]+)/) || [])[1] || "";
export const cookieOk = async (request, env) => hosted(env) && slipOk(env, "session", readCookie(request));
const cookie = (value, seconds) => `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

const esc = (v) => String(v || "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const go = (to, headers = {}) => new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store", ...headers } });

function page(env, title, inner, status = 200) {
  const address = esc(env.AIME_ADDRESS), site = esc(env.AIME_SITE);
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · AIME</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px 20px;background:#020609 radial-gradient(1100px 620px at 75% -10%,#0b1825 0%,transparent 60%);color:#e6eef7;font:18px/1.5 Twemoji Country Flags,Georgia,serif}
main{width:100%;max-width:440px;background:#060d14;border:1px solid rgba(46,204,113,.35);border-radius:14px;padding:34px}
.mark{font:700 22px "Arial Narrow",Arial,sans-serif;letter-spacing:.16em;color:#2ecc71}
h1{font:600 36px/1.1 "Arial Narrow",Arial,sans-serif;margin:14px 0 4px}
p{color:#a9bfce;margin:0 0 18px}.who{font:14px Twemoji Country Flags,ui-monospace,Consolas,monospace;color:#2ecc71;word-break:break-all}
label{display:block;font:700 13px ui-monospace,Consolas,monospace;letter-spacing:.08em;color:#a9bfce;margin:0 0 6px}
input{width:100%;font:18px Twemoji Country Flags,ui-monospace,Consolas,monospace;color:#e6eef7;background:#03080d;border:1px solid rgba(46,204,113,.45);border-radius:8px;padding:13px 14px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #2ecc71;outline-offset:2px}
button{width:100%;margin-top:16px;padding:14px;border:0;border-radius:8px;background:#2ecc71;color:#03170b;font:700 17px Arial,sans-serif;cursor:pointer}
button.link{background:none;color:#7fe3a8;text-decoration:underline;padding:8px;font-weight:400;font-size:16px}
.bad{color:#ff8a7d;font-size:16px;margin:12px 0 0}a{color:#7fe3a8}.foot{margin:18px 0 0;font-size:15px}
</style></head><body><main><div class="mark">AIME</div>${inner}${site ? `<p class="foot"><a href="${site}">About AIME</a></p>` : ""}</main></body></html>`.replace("{{address}}", address), {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
  });
}

const form = (env, bad = "") => page(env, "Sign in", `
<h1>Welcome back</h1><p class="who">{{address}}</p>
<form method="post" action="/login"><input type="email" name="username" autocomplete="username" value="${esc(env.AIME_OWNER)}" hidden>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus>
${bad ? `<p class="bad" role="alert">${bad}</p>` : ""}<button>Sign in</button></form>
<form method="post" action="/login/forgot"><button class="link">Forgot your password?</button></form>`, bad ? 401 : 200);

const fresh = (env, t, bad = "") => page(env, "New password", `
<h1>New password</h1><p class="who">{{address}}</p>
<form method="post" action="/login/new"><input type="hidden" name="t" value="${esc(t)}">
<label for="p">New password</label><input id="p" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="200" required autofocus>
<p style="margin:8px 0 0;font-size:15px">At least 10 characters.</p>${bad ? `<p class="bad" role="alert">${bad}</p>` : ""}<button>Save and sign in</button></form>`, bad ? 400 : 200);

const stale = (env) => page(env, "Link ended", `<h1>That link has ended</h1><p>It works once, for 30 minutes.</p><form method="post" action="/login/forgot"><button>Send me a new one</button></form>`, 400);

/** Where a browser without a sign-in is sent. */
export const toSignIn = () => go("/login");

async function sendLink(env, origin) {
  const last = Number(await rawSetting(env.DB, "reset_at").catch(() => 0)) || 0;
  if (Date.now() - last < AGAIN) return;
  await setSetting(env.DB, "reset_at", String(Date.now()));
  const link = origin + "/login/new?t=" + (await slip(env, "new-password", LINK));
  // Only ever to the address the account was bought with.
  await env.EMAIL.send({ to: env.AIME_OWNER, from: { email: env.AIME_ADDRESS, name: "AIME" }, subject: "Set a new AIME password",
    text: `Open this link to choose a new password for your AIME (${env.AIME_ADDRESS}). It works once, for 30 minutes:\n\n${link}\n\nIf you did not ask for this, do nothing: your password stays as it is.\n\nAIME` });
}

/** Everything under /login and /logout. null: not ours. */
export async function serveSignIn(request, env, url) {
  if (!hosted(env) || !/^\/(login(\/.*)?|logout)$/.test(url.pathname)) return null;
  const post = request.method === "POST";
  if (post && fromAnotherSite(request)) return page(env, "Sign in", "<h1>Try again</h1><p>Open your AIME's own page and sign in there.</p>", 403);
  const signedIn = async () => go("/", { "set-cookie": cookie(await slip(env, "session", STAY), STAY / 1000) });
  const field = async (names) => { const f = await request.formData().catch(() => new FormData()); return names.map((n) => String(f.get(n) || "")); };
  switch ((post ? "POST " : "GET ") + url.pathname) {
    case "GET /login": return (await cookieOk(request, env)) ? go("/") : form(env);
    case "POST /login": {
      const [p] = await field(["password"]);
      return (await checkPassword(env, p.slice(0, 200))) ? signedIn() : form(env, "That password is not right. After many wrong tries, wait a minute.");
    }
    case "POST /login/forgot":
      try { await sendLink(env, url.origin); } catch (e) {
        console.error("[aime] password letter failed: " + (e && e.message));
        return page(env, "Not sent", `<h1>That did not send</h1><p>Write to ${esc(env.AIME_HELP || "the people you bought AIME from")} and a person will help you in.</p>`, 502);
      }
      return page(env, "Check your mail", `<h1>Check your mail</h1><p>A link to choose a new password is on its way to the email you signed up with. Look in spam too. It works for 30 minutes.</p><p><a href="/login">Back to sign in</a></p>`);
    case "GET /login/new": { const t = url.searchParams.get("t"); return (await slipOk(env, "new-password", t)) ? fresh(env, t) : stale(env); }
    case "POST /login/new": {
      const [p, t] = await field(["password", "t"]);
      if (!(await slipOk(env, "new-password", t))) return stale(env);
      if (p.length < 10 || p.length > 200) return fresh(env, t, "Use at least 10 characters.");
      await changePassword(env, p);
      return signedIn();
    }
    case "POST /logout": return go("/login", { "set-cookie": cookie("", 0) });
    default: return go("/login");
  }
}
