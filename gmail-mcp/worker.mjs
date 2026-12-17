// Gmail MCP server for AIME, on Cloudflare Workers.
//
// Routes:
//   POST /mcp             MCP (Streamable HTTP): list, read, send, listAccounts, scanSenders, trash, restore
//   GET  /connect         sign a Gmail account in (personal, work, ...) via Google OAuth
//   GET  /start           redirects to Google's consent screen
//   GET  /callback        Google's redirect target; stores the refresh token, then shows the result
//   GET  /accounts        connected addresses (never tokens); needs the bearer token
//   POST /accounts/remove forget one account; needs the bearer token
//
// Secrets (wrangler secret put): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, TOKEN_KEY, MCP_BEARER.
// Vars: GOOGLE_REDIRECT_URI (the deployed /callback URL).
// AIME reaches /mcp with MCP_AUTH_<NAME> as a bearer token; AIME never sees a Google token.
import { createMcpHandler } from "mcp-handler";
import { GmailTokenStore, authUrl, exchangeCode, emailOf } from "./lib/oauth.mjs";
import { registerGmailTools } from "./lib/server.mjs";

export { GmailTokenStore };

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const PAGE = (title, inner) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{margin:0;background:#020609;color:#e6eef7;font:16px/1.5 Georgia,serif;display:grid;place-items:center;min-height:100vh}
main{max-width:560px;padding:28px;border:1px solid rgba(46,204,113,.35);border-radius:12px;background:#060d14}
h1{font:700 22px 'Arial Narrow',sans-serif;letter-spacing:.12em;color:#2ECC71;text-transform:uppercase;margin:0 0 12px}
a{color:#2ECC71}code{font:13px 'Courier New',monospace;color:#e8b84b}input{background:#020609;border:1px solid rgba(46,204,113,.35);border-radius:6px;padding:7px 9px;color:#e6eef7;font:14px 'Courier New',monospace;width:100%}
button{background:#2ECC71;color:#04120a;border:0;border-radius:6px;padding:9px 18px;font:700 15px 'Arial Narrow',sans-serif;letter-spacing:.1em;text-transform:uppercase;cursor:pointer;margin-top:10px}
li{margin:6px 0}.muted{color:#8fa8ba;font-size:14px}</style></head><body><main>${inner}</main></body></html>`;

const html = (body, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });

// Every read and write of the token table goes through the one Durable Object.
async function store(env, op, body, query = "") {
  const s = env.GMAIL_TOKENS.get(env.GMAIL_TOKENS.idFromName("tokens"));
  const r = await s.fetch("https://store" + op + query, body ? { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } } : undefined);
  return r.json();
}

// One MCP handler per request: tools close over this request's env.
function mcp(env) {
  return createMcpHandler((server) => {
    registerGmailTools(server, async (email) => {
      if (!email) return { accounts: (await store(env, "/list")).map((a) => a.email) };
      return store(env, "/token", null, "?email=" + encodeURIComponent(email));
    });
  }, { serverInfo: { name: "gmail-oauth", version: "0.1.0" } });
}

function bearerOk(env, request) {
  const want = String(env.MCP_BEARER || "");
  if (!want) return false;
  return (request.headers.get("authorization") || "") === "Bearer " + want;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";

    if (p === "/mcp") {
      if (!bearerOk(env, request)) return new Response("unauthorized", { status: 401, headers: { "www-authenticate": 'Bearer realm="gmail-oauth"' } });
      return mcp(env)(request);
    }

    if (p === "/connect" && request.method === "GET") {
      return html(PAGE("Connect Gmail", `<h1>Connect a Gmail account</h1>
<p>Sign in with Google to let AIME read, send, and move mail to Trash for one account. Do it once per account: your personal one, then your work one.</p>
<form method="get" action="/start"><label>Label (optional) <input name="label" placeholder="personal, work"></label><button>Sign in with Google</button></form>
<p class="muted">AIME cannot delete anything for good, and you can take this back any time on your Google account's security page.</p>`));
    }

    if (p === "/start") {
      const label = url.searchParams.get("label") || "";
      return Response.redirect(authUrl(env, label), 302);
    }

    if (p === "/callback") {
      const code = url.searchParams.get("code") || "";
      const err = url.searchParams.get("error") || "";
      if (err) return html(PAGE("Gmail", `<h1>Not connected</h1><p>Google said: ${esc(err)}</p><p><a href="/connect">Try again</a></p>`), 400);
      if (!code) return new Response("missing code", { status: 400 });
      const ex = await exchangeCode(env, code);
      if (!ex.ok) return html(PAGE("Gmail", `<h1>Not connected</h1><p>${esc(ex.error)}</p><p><a href="/connect">Try again</a></p>`), 400);
      const email = await emailOf(ex.access_token);
      if (!email) return new Response("could not read the account's address", { status: 502 });
      await store(env, "/save", { email, refresh_token: ex.refresh_token, scope: ex.scope });
      return html(PAGE("Gmail", `<h1>Connected</h1><p><code>${esc(email)}</code> is now an inbox in AIME. You can close this page.</p><p><a href="/connect">Connect another</a></p>`));
    }

    // Whose mail is here, and forgetting one, are nobody else's business.
    if (p.startsWith("/accounts") && !bearerOk(env, request)) return new Response("not found", { status: 404 });

    if (p === "/accounts" && request.method === "GET") {
      const rows = await store(env, "/list");
      const list = rows.length
        ? "<ul>" + rows.map((a) => `<li><code>${esc(a.email)}</code> <span class="muted">connected ${esc(String(a.connected_at).slice(0, 10))}</span></li>`).join("") + "</ul>"
        : "<p>No Gmail accounts connected yet.</p>";
      return html(PAGE("Gmail accounts", `<h1>Connected accounts</h1>${list}<p><a href="/connect">Connect another</a></p>`));
    }

    if (p === "/accounts/remove" && request.method === "POST") {
      const { email } = await request.json().catch(() => ({}));
      if (!email) return new Response("email required", { status: 400 });
      await store(env, "/remove", { email });
      return html(PAGE("Gmail accounts", `<h1>Removed</h1><p><code>${esc(email)}</code> is no longer connected.</p><p><a href="/accounts">Connected accounts</a></p>`));
    }

    return new Response("not found", { status: 404 });
  },
};
