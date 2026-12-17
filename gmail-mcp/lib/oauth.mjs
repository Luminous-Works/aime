// Google OAuth for one Gmail account, kept in a Durable Object.
//
// The flow is the desktop-app one: the Worker renders a consent page, Google
// redirects back to GOOGLE_REDIRECT_URI with a code, the code is exchanged for an
// access token plus a long-lived refresh token, and the refresh token is stored
// here (encrypted, if TOKEN_KEY is set). AIME never sees the tokens: it calls the
// MCP server, and the MCP server calls Google.
//
// Tokens are per email address, so a personal and a work Gmail are two rows and
// the MCP server serves both from the same deployment.

export const SCOPES = [
  // Read, and move to and from Trash. Not full access: nothing here can delete for good.
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/userinfo.email",
];

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ROWS = "CREATE TABLE IF NOT EXISTS tokens (email TEXT PRIMARY KEY, refresh_token TEXT NOT NULL, scope TEXT, connected_at TEXT NOT NULL, updated_at TEXT NOT NULL)";

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// AES-GCM with a key derived from TOKEN_KEY. Without a key the token is stored
// as-is: acceptable on a private deployment, never for a shared one.
async function keyFrom(secret) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(secret, plain) {
  if (!secret) return "plain:" + plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(secret);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain));
  return "enc:" + b64(iv) + ":" + b64(ct);
}

export async function unseal(secret, sealed) {
  if (sealed.startsWith("plain:")) return sealed.slice(6);
  if (!secret) throw new Error("TOKEN_KEY is required to read stored tokens");
  const [, ivb, ctb] = sealed.split(":");
  const key = await keyFrom(secret);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(ivb) }, key, unb64(ctb));
  return new TextDecoder().decode(pt);
}

// The consent URL. `state` is the account name the user typed on our page, so the
// callback knows which inbox the token belongs to; it is not trusted for anything
// else (the token's own email address is what gets stored).
export function authUrl(env, state) {
  const u = new URL(AUTH_URL);
  u.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  u.searchParams.set("redirect_uri", env.GOOGLE_REDIRECT_URI);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", SCOPES.join(" "));
  // offline + consent so Google returns a refresh token every time, not only the first.
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  if (state) u.searchParams.set("state", state);
  return u.toString();
}

export async function exchangeCode(env, code) {
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.refresh_token) return { ok: false, error: (j.error_description || j.error || "token exchange failed") + (j.refresh_token === undefined && r.ok ? " (no refresh token: revoke the app's access and try again)" : "") };
  return { ok: true, refresh_token: j.refresh_token, access_token: j.access_token, expires_in: j.expires_in, scope: j.scope || "" };
}

export async function refreshAccessToken(env, refreshToken) {
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      grant_type: "refresh_token",
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, error: j.error_description || j.error || "refresh failed" };
  return { ok: true, access_token: j.access_token, expires_in: j.expires_in };
}

export async function emailOf(accessToken) {
  const r = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { authorization: "Bearer " + accessToken } });
  if (!r.ok) return "";
  const j = await r.json().catch(() => ({}));
  return String(j.email || "");
}

// ---- the Durable Object ----

export class GmailTokenStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.cache = {}; // email -> { access_token, expires_at }
  }

  async init() {
    if (!this.ready) {
      this.sql.exec(ROWS);
      this.ready = true;
    }
  }

  async fetch(request) {
    await this.init();
    const url = new URL(request.url);
    const op = url.pathname;
    if (op === "/save") {
      const { email, refresh_token, scope = "" } = await request.json();
      const now = new Date().toISOString();
      const sealed = await seal(this.env.TOKEN_KEY, refresh_token);
      this.sql.exec("INSERT INTO tokens (email, refresh_token, scope, connected_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET refresh_token = excluded.refresh_token, scope = excluded.scope, updated_at = excluded.updated_at", String(email).toLowerCase(), sealed, scope, now, now);
      delete this.cache[String(email).toLowerCase()];
      return Response.json({ ok: true, email: String(email).toLowerCase() });
    }
    if (op === "/list") {
      const rows = [...this.sql.exec("SELECT email, scope, connected_at, updated_at FROM tokens ORDER BY email")];
      return Response.json(rows);
    }
    if (op === "/remove") {
      const { email } = await request.json();
      this.sql.exec("DELETE FROM tokens WHERE email = ?", String(email || "").toLowerCase());
      delete this.cache[String(email || "").toLowerCase()];
      return Response.json({ ok: true });
    }
    if (op === "/token") {
      // A fresh access token for one account: cached until a minute before it expires.
      const email = String(url.searchParams.get("email") || "").toLowerCase();
      const c = this.cache[email];
      if (c && c.expires_at > Date.now() + 60000) return Response.json({ ok: true, access_token: c.access_token });
      const row = [...this.sql.exec("SELECT refresh_token FROM tokens WHERE email = ?", email)][0];
      if (!row) return Response.json({ ok: false, error: "no Gmail account connected for " + email + " (open /connect to sign one in)" }, { status: 404 });
      const refresh = await unseal(this.env.TOKEN_KEY, row.refresh_token);
      const r = await refreshAccessToken(this.env, refresh);
      if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: 502 });
      this.cache[email] = { access_token: r.access_token, expires_at: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
      return Response.json({ ok: true, access_token: r.access_token });
    }
    return new Response("not found", { status: 404 });
  }
}
