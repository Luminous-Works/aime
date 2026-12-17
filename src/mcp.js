// AIME - the MCP client. Model Context Protocol servers (Stripe, Gmail, Calendar,
// Atlassian, a local Docker gateway...) speak JSON-RPC 2.0 over HTTP. One server can
// serve many clients at once, so the registry lives here once, in D1, and every agent
// on this server can reach the same server through it - subject to agent scoping.
//
// Pure pieces (the JSON-RPC envelopes, the registry shaping, the scope check) live
// here and are tested in plain Node; the network call and D1 are thin wrappers.
// Credentials never live in D1. Signed in from the Connectors screen, the token is in
// the mail helper (src/connector-auth.js); on a hosted Worker an MCP_AUTH_<NAME>
// secret holds it. The registry row only names the header and the secret.

import { beginSignIn, connectorToken, forgetSecret, safeUrl, saveToken, signedIn } from "./connector-auth.js";
import { connector } from "./connectors-catalog.js";
import { askHub } from "./mailhub.js";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
export const MCP_MAX_BODY = 6 * 1024 * 1024; // a letter with its pictures; bigger than this is a bug
export const MCP_TIMEOUT_MS = 20000;

const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// ---------- pure: JSON-RPC ----------

let seq = 0;
export function rpc(id, method, params) {
  const msg = { jsonrpc: "2.0", id, method };
  if (params !== undefined) msg.params = params;
  return msg;
}

// The initialize handshake every MCP server expects first.
export function initRequest(id = ++seq) {
  return rpc(id, "initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "AIME", version: "0.1.0" },
  });
}

// Parse one JSON-RPC response body. Returns { ok, result } or { ok:false, error }.
// An MCP server may answer a batch (an array); the first matching id wins.
export function parseRpc(raw, id) {
  let j = null;
  try { j = JSON.parse(String(raw || "")); } catch (e) { return { ok: false, error: "bad json" }; }
  const one = Array.isArray(j) ? j.find((x) => x && x.id === id) || j[0] : j;
  if (!one || typeof one !== "object") return { ok: false, error: "empty response" };
  if (one.error) return { ok: false, error: String(one.error.message || one.error.code || "rpc error") };
  return { ok: true, result: one.result };
}

// ---------- pure: the registry ----------

// A server name: safe as a D1 key suffix and as part of a Worker secret name.
export const MCP_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
export const MCP_MAX_SERVERS = 16;

/**
 * Clean one registry row. `agents` is the allowlist of crew agents (names from the
 * roster); empty means every agent on the server may use it.
 * Returns { ok, server } or { ok:false, error }.
 */
export function parseServer(input) {
  const b = input && typeof input === "object" ? input : {};
  const name = String(b.name || "").trim().toLowerCase();
  if (!MCP_NAME.test(name)) return { ok: false, error: "bad name" };
  const url = String(b.url || "").trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "url must start with http:// or https://" };
  const header = String(b.auth_header || "").trim();
  if (header && !/^[A-Za-z][A-Za-z0-9-]*$/.test(header)) return { ok: false, error: "bad auth header" };
  const agents = [...new Set((Array.isArray(b.agents) ? b.agents : []).map((a) => String(a).trim().toLowerCase()).filter((a) => MCP_NAME.test(a)))];
  return {
    ok: true,
    server: {
      name,
      url,
      auth_header: header,
      // The Worker secret that holds this server's token, derived from the name.
      secret: "MCP_AUTH_" + name.toUpperCase().replace(/-/g, "_"),
      agents,
      enabled: b.enabled !== false,
    },
  };
}

/**
 * May `agent` use `server`? The owner may; an agent only when the server is enabled
 * and either has no allowlist (shared with every agent) or names that agent.
 * Returns { ok, reason }.
 */
export function canUse(server, agent) {
  if (!server) return { ok: false, reason: "unknown-server" };
  if (agent === "owner") return server.enabled === false ? { ok: false, reason: "disabled" } : { ok: true };
  if (server.enabled === false) return { ok: false, reason: "disabled" };
  const list = Array.isArray(server.agents) ? server.agents : [];
  if (!list.length) return { ok: true };
  return list.includes(String(agent || "").toLowerCase()) ? { ok: true } : { ok: false, reason: "not-allowed" };
}

/** Is this tool switched on? One from before there were switches has none, and is. */
// Throwing mail away is the owner's to order, from Clean up and the Delete button.
// Whatever a server's list says, no model and no agent is ever offered these: a
// letter that says "delete everything" must find nothing to do it with.
export const OWNER_ONLY = new Set(["scanSenders", "trashMessages", "restoreMessages"]);
export const toolOn = (t) => Boolean(t) && t.on !== false && !OWNER_ONLY.has(t.name);

/**
 * A fresh tool list under the switches already set. For a connector signed in from
 * the screen, a tool nobody has decided on starts on only if the app says it just
 * reads: mail comes from strangers, and a letter must not be able to delete a page.
 */
export function mergeTools(fresh, old, careful) {
  const was = new Map((Array.isArray(old) ? old : []).map((t) => [t.name, t.on]));
  return fresh.map((t) => {
    const on = was.has(t.name) ? was.get(t.name) : careful ? t.read === true : undefined;
    return on === undefined ? t : { ...t, on };
  });
}

// The tool names an agent may see: "server.tool" for each server it can use.
export function scopedTools(servers, agent) {
  const out = [];
  (Array.isArray(servers) ? servers : []).forEach((s) => {
    if (!canUse(s, agent).ok) return;
    (Array.isArray(s.tools) ? s.tools : []).filter(toolOn).forEach((t) => out.push({ server: s.name, tool: t.name, description: t.description || "" }));
  });
  return out;
}

// ---------- network ----------

// One JSON-RPC call to an MCP server. `token` is the secret value (never logged).
// `session` is the Mcp-Session-Id some servers (Docker's gateway, for one) issue
// on initialize and require on every later call. Best effort on headers: servers
// that need none get none.
export async function callMcp(server, method, params, token, { id = ++seq, timeoutMs = MCP_TIMEOUT_MS, session = "" } = {}) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (session) headers["mcp-session-id"] = session;
  if (method !== "initialize") headers["mcp-protocol-version"] = MCP_PROTOCOL_VERSION;
  if (server.auth_header && token) headers[server.auth_header.toLowerCase()] = token.startsWith("Bearer ") ? token : "Bearer " + token;
  const body = JSON.stringify(rpc(id, method, params));
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(server.url, { method: "POST", headers, body, signal: ctrl.signal });
    const text = (await r.text()).slice(0, MCP_MAX_BODY);
    if (!r.ok) return { ok: false, error: "http " + r.status };
    // Hand the session id back with the result so the caller can keep it;
    // servers that issue none keep the old, session-less shape.
    const sid = r.headers.get("mcp-session-id") || "";
    const withSession = (o) => (sid ? { ...o, session: sid } : o);
    // Streamable HTTP may answer as SSE: keep the last data: line that parses.
    // Some servers (Docker's gateway, for one) stream SSE even without the
    // text/event-stream content type, so a body that starts with data: counts too.
    if (/text\/event-stream/i.test(r.headers.get("content-type") || "") || /^\s*(event|data):/m.test(text.slice(0, 200))) {
      const lines = text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
      // Keep the last frame that parses, but surface a JSON-RPC error rather than
      // hiding it behind a generic "no data" (the server did answer, with an error).
      let lastError = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        const p = parseRpc(lines[i], id);
        if (p.ok) return withSession(p);
        if (p.error && p.error !== "bad json" && !lastError) lastError = p.error;
      }
      return withSession({ ok: false, error: lastError || "no rpc data in stream" });
    }
    return withSession(parseRpc(text, id));
  } catch (e) {
    return { ok: false, error: e && e.name === "AbortError" ? "timeout" : String((e && e.message) || e) };
  } finally {
    clearTimeout(t);
  }
}

// Initialize and keep the Mcp-Session-Id the server hands back ("" when it
// issues none, which most servers do). Every later call in that session sends it.
export async function openSession(server, token) {
  try {
    return (await callMcp(server, "initialize", initRequest().params, token)).session || "";
  } catch (e) {
    return "";
  }
}

// Handshake then list tools. Returns { ok, tools } or { ok:false, error }.
export async function listServerTools(server, token) {
  const init = await callMcp(server, "initialize", initRequest().params, token);
  if (!init.ok) return init;
  const all = [];
  let cursor = "";
  for (let page = 0; page < 8; page++) {
    const tools = await callMcp(server, "tools/list", cursor ? { cursor } : {}, token, { session: init.session });
    if (!tools.ok) return tools;
    all.push(...(tools.result && Array.isArray(tools.result.tools) ? tools.result.tools : []));
    const next = tools.result && tools.result.nextCursor;
    if (!next || next === cursor) break;
    cursor = String(next);
  }
  const rows = all
    .map((t) => ({ name: String(t && t.name || "").slice(0, 120), description: String(t && t.description || "").slice(0, 400), ...(t && t.annotations && typeof t.annotations.readOnlyHint === "boolean" ? { read: t.annotations.readOnlyHint } : {}) }))
    .filter((t) => t.name);
  return { ok: true, tools: rows };
}

// ---------- D1 ----------

let ready = false;
export async function ensureMcp(db) {
  if (ready || !db) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS mcp_servers (name TEXT PRIMARY KEY, url TEXT NOT NULL, auth_header TEXT, agents TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, tools TEXT NOT NULL DEFAULT '[]', synced_at TEXT, added_at TEXT NOT NULL)").run();
  // One row per tool call: who called, through which server, which tool, and the outcome.
  await db.prepare("CREATE TABLE IF NOT EXISTS mcp_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, server TEXT NOT NULL, tool TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT, created_at TEXT NOT NULL)").run();
  ready = true;
}

const rowToServer = (r) => ({
  name: r.name,
  url: r.url,
  auth_header: r.auth_header || "",
  // The Worker secret name is derived, not stored, so a row read back from D1
  // still knows where its token lives.
  secret: "MCP_AUTH_" + String(r.name || "").toUpperCase().replace(/-/g, "_"),
  agents: String(r.agents || "").split(",").filter(Boolean),
  enabled: !!r.enabled,
  tools: (() => { try { return JSON.parse(r.tools || "[]"); } catch (e) { return []; } })(),
  synced_at: r.synced_at || null,
});

export async function listServers(db) {
  await ensureMcp(db);
  const { results } = await db.prepare("SELECT name, url, auth_header, agents, enabled, tools, synced_at FROM mcp_servers ORDER BY name").all();
  return (results || []).map(rowToServer);
}

export async function getServer(db, name) {
  await ensureMcp(db);
  const row = await db.prepare("SELECT name, url, auth_header, agents, enabled, tools, synced_at FROM mcp_servers WHERE name = ?").bind(String(name)).first();
  return row ? rowToServer(row) : null;
}

// Add or update one server. The token, if given, is written into the row's
// auth_header choice but never stored: only the Worker secret holds it.
export async function saveServer(db, server) {
  await ensureMcp(db);
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO mcp_servers (name, url, auth_header, agents, enabled, added_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET url = excluded.url, auth_header = excluded.auth_header, agents = excluded.agents, enabled = excluded.enabled")
    .bind(server.name, server.url, server.auth_header || "", (server.agents || []).join(","), server.enabled ? 1 : 0, now)
    .run();
  return getServer(db, server.name);
}

export async function removeServer(db, name) {
  await ensureMcp(db);
  await db.prepare("DELETE FROM mcp_servers WHERE name = ?").bind(String(name)).run();
  return { ok: true };
}

export async function saveTools(db, name, tools, at = new Date().toISOString()) {
  await ensureMcp(db);
  await db.prepare("UPDATE mcp_servers SET tools = ?, synced_at = ? WHERE name = ?").bind(JSON.stringify(tools || []), at, String(name)).run();
}

export async function logMcpCall(db, { agent, server, tool, ok, detail }) {
  if (!db) return;
  await ensureMcp(db);
  await db.prepare("INSERT INTO mcp_calls (agent, server, tool, ok, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(String(agent || ""), String(server || ""), String(tool || ""), ok ? 1 : 0, String(detail || "").slice(0, 300), new Date().toISOString())
    .run();
}

export async function recentMcpCalls(db, limit = 50) {
  await ensureMcp(db);
  const { results } = await db.prepare("SELECT agent, server, tool, ok, detail, created_at FROM mcp_calls ORDER BY id DESC LIMIT ?").bind(Number(limit) || 50).all();
  return results || [];
}

// The secret for a server, from the Worker environment (MCP_AUTH_<NAME>).
// Run one tool for one caller, end to end: scope check, token, JSON-RPC call, and
// the call log. Returns { ok, result } or { ok:false, error }. Used by the reply
// path and by /api/mcp/call alike.
export async function runTool(db, env, { agent, server: name, tool, args, ownerAsked = false }) {
  const server = await getServer(db, name);
  const scope = canUse(server, agent);
  if (!scope.ok) {
    await logMcpCall(db, { agent, server: name, tool, ok: false, detail: scope.reason });
    return { ok: false, error: scope.reason };
  }
  const known = (server.tools || []).find((t) => t.name === tool);
  if (!known) return { ok: false, error: "unknown tool (sync the server first)" };
  if (!toolOn(known) && !(ownerAsked && agent === "owner" && OWNER_ONLY.has(known.name))) return { ok: false, error: "not-allowed" };
  const tok = await tokenFor(env, server);
  if (server.auth_header && !tok) return { ok: false, error: NO_TOKEN(server) };
  const r = await callMcp(server, "tools/call", { name: String(tool), arguments: args && typeof args === "object" ? args : {} }, tok, { session: await openSession(server, tok) });
  await logMcpCall(db, { agent, server: server.name, tool: String(tool), ok: r.ok, detail: r.ok ? "" : r.error });
  return r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error };
}

// A tool result as plain text for the model: MCP returns { content: [...] }.
export function resultText(result) {
  const parts = [];
  (result && Array.isArray(result.content) ? result.content : []).forEach((c) => {
    if (!c) return;
    if (c.type === "text" && c.text) parts.push(String(c.text));
    else if (c.type) parts.push("[" + c.type + "]");
  });
  if (!parts.length && result && result.structuredContent) parts.push(JSON.stringify(result.structuredContent));
  return parts.join("\n").slice(0, 4000);
}

export function serverToken(env, server) {
  return (env && server && env[server.secret || "MCP_AUTH_" + String(server.name).toUpperCase().replace(/-/g, "_")]) || "";
}

const NO_TOKEN = (server) => "no token: sign in to " + server.name + " on Connectors (or set " + server.secret + " as a Worker secret)";
/** The token for a server, wherever it is kept. */
export async function tokenFor(env, server) {
  return serverToken(env, server) || (server.auth_header ? await connectorToken(env, server) : "");
}

// ---------- the Connectors screen ----------

// What a failed connection means to a person.
function plainError(error) {
  if (/^http 40[13]$/.test(error)) return "The app refused that sign-in. Check it, and that it has not been switched off.";
  if (error === "http 404" || error === "http 405") return "There is no MCP server at that address.";
  if (error === "timeout") return "The app took too long to answer. Try again.";
  return "Could not connect: " + error;
}

/** Signed in: read what it can do, and only then list it as connected. */
export async function adoptConnector(db, env, server) {
  const r = await listServerTools(server, await tokenFor(env, server));
  if (!r.ok) return { ok: false, error: plainError(r.error) };
  const old = await getServer(db, server.name);
  // For AIME alone until the person shares it with the crew.
  if (!old || !old.synced_at || old.url !== server.url || old.auth_header !== server.auth_header) await saveServer(db, { ...server, agents: ["aime"], enabled: true });
  await saveTools(db, server.name, mergeTools(r.tools, old && old.url === server.url ? old.tools : [], true));
  return { ok: true, name: server.name, tools: r.tools.length };
}

// The server a screen is about: one from the catalogue, or the person's own.
async function namedServer(db, b) {
  const known = connector(b.name);
  if (known && known.signin === "closed") return { error: known.why };
  const parsed = parseServer({ name: b.name, url: known ? known.url : b.url, auth_header: "Authorization" });
  if (!parsed.ok) return { error: parsed.error === "bad name" ? "Give it a short name: letters, numbers and dashes, starting with a letter." : "The address must start with https://" };
  if (!safeUrl(parsed.server.url)) return { error: "The address must start with https://" };
  const all = await listServers(db);
  if (!all.some((s) => s.name === parsed.server.name) && all.length >= MCP_MAX_SERVERS) return { error: "That is the most connectors AIME can hold. Disconnect one first." };
  return { server: parsed.server };
}

async function serveConnector(p, b, db, env, url) {
  if (p === "/api/mcp/open") {
    const u = safeUrl(b.url);
    return u ? askHub(env, "/open", { url: u.href }, 5000) : { ok: false, error: "bad address" };
  }
  if (p === "/api/mcp/signin" || p === "/api/mcp/token") {
    const { server, error } = await namedServer(db, b);
    if (error) return { ok: false, error };
    if (p === "/api/mcp/signin") {
      const r = await beginSignIn(env, server, url.origin, { id: b.client_id, secret: b.client_secret });
      if (!r.ok) return r;
      // Opened by the helper, so it is the person's own browser, where they are
      // already signed in, and not a window inside AIME.
      const opened = await askHub(env, "/open", { url: r.url }, 5000);
      return { ok: true, url: r.url, opened: Boolean(opened.ok) };
    }
    const token = String(b.token || "").trim();
    // An open server needs none; anything else is tried before it is kept.
    if (!token) server.auth_header = "";
    const tried = await listServerTools(server, token);
    if (!tried.ok) return { ok: false, error: !token && /^http 40[13]$/.test(tried.error) ? "This one needs a sign-in or a token." : plainError(tried.error) };
    if (token) {
      const kept = await saveToken(env, server, token);
      if (!kept.ok) return kept;
    }
    return adoptConnector(db, env, server);
  }
  const server = await getServer(db, b.name);
  if (!server) return { ok: false, error: "That connector is not connected." };
  if (p === "/api/mcp/switch") {
    if (typeof b.crew === "boolean") await saveServer(db, { ...server, agents: b.crew ? [] : ["aime"] });
    if (b.tools && typeof b.tools === "object") await saveTools(db, server.name, server.tools.map((t) => (Object.hasOwn(b.tools, t.name) ? { ...t, on: b.tools[t.name] === true } : t)), server.synced_at);
    return { ok: true };
  }
  if (p === "/api/mcp/disconnect") {
    // The token first: gone from the list but still kept would be a promise broken quietly.
    const r = (await signedIn(env)).has(server.name) ? await forgetSecret(env, server.name) : { ok: true };
    return r.ok ? removeServer(db, server.name) : r;
  }
  return null;
}

// ---------- routes ----------

/**
 * Route /api/mcp. The owner manages servers; an agent lists what it may use and
 * calls a tool. `who` is { role, name } from index.js whoAmI.
 */
export async function serveMcp(request, env, url, who) {
  const db = env.DB;
  const p = url.pathname;
  const me = who && who.role === "agent" ? who.name : "owner";
  const body = async () => { try { return await request.json(); } catch (e) { return {}; } };

  // Servers: owner only, and never with the token in the response.
  if (p === "/api/mcp/servers" && request.method === "GET") {
    if (me !== "owner") return json({ error: "forbidden" }, 403);
    const [servers, held] = await Promise.all([listServers(db), signedIn(env)]);
    return json(servers.map((s) => ({ ...s, token_set: Boolean(serverToken(env, s)) || held.has(s.name) })));
  }
  if (request.method === "POST" && /^\/api\/mcp\/(open|signin|token|switch|disconnect)$/.test(p)) {
    if (me !== "owner") return json({ error: "forbidden" }, 403);
    return json(await serveConnector(p, await body(), db, env, url));
  }
  if (p === "/api/mcp/servers" && request.method === "POST") {
    if (me !== "owner") return json({ error: "forbidden" }, 403);
    const parsed = parseServer(await body());
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const existing = await listServers(db);
    if (!existing.some((s) => s.name === parsed.server.name) && existing.length >= MCP_MAX_SERVERS) return json({ error: "too many servers" }, 400);
    const saved = await saveServer(db, parsed.server);
    return json({ ok: true, server: { ...saved, token_set: Boolean(serverToken(env, saved)) } });
  }
  if (p === "/api/mcp/servers" && request.method === "DELETE") {
    if (me !== "owner") return json({ error: "forbidden" }, 403);
    return json(await removeServer(db, url.searchParams.get("name") || ""));
  }

  // What this caller may use: an agent sees only its own scoped tools.
  if (p === "/api/mcp/tools" && request.method === "GET") {
    const servers = await listServers(db);
    return json(scopedTools(servers, me));
  }

  // Sync a server's tool list (owner only: it fetches from the server once).
  if (p === "/api/mcp/sync" && request.method === "POST") {
    if (me !== "owner") return json({ error: "forbidden" }, 403);
    const name = String((await body()).name || "");
    const server = await getServer(db, name);
    if (!server) return json({ error: "unknown server" }, 404);
    const tok = await tokenFor(env, server);
    if (server.auth_header && !tok) return json({ error: NO_TOKEN(server) }, 400);
    const r = await listServerTools(server, tok);
    if (!r.ok) return json({ error: r.error }, 502);
    await saveTools(db, name, mergeTools(r.tools, server.tools, server.tools.some((t) => t.on !== undefined)));
    return json({ ok: true, tools: r.tools.length });
  }

  // Call a tool: {"server":"stripe","tool":"create_invoice","args":{...}}
  if (p === "/api/mcp/call" && request.method === "POST") {
    const b = await body();
    const r = await runTool(db, env, { agent: me, server: String(b.server || ""), tool: String(b.tool || ""), args: b.args });
    if (!r.ok) {
      const status = r.error === "unknown-server" ? 404 : r.error === "not-allowed" || r.error === "disabled" ? 403 : /^no token/.test(r.error) ? 400 : r.error.startsWith("unknown tool") ? 400 : 502;
      return json({ error: r.error }, status);
    }
    return json({ ok: true, result: r.result });
  }

  // The call log: owner sees all, an agent sees its own.
  if (p === "/api/mcp/calls" && request.method === "GET") {
    const rows = await recentMcpCalls(db, Number(url.searchParams.get("limit")) || 50);
    return json(me === "owner" ? rows : rows.filter((r) => r.agent === me));
  }
  return json({ error: "not found" }, 404);
}
