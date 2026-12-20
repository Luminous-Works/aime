// AIME - inboxes. One entry per mail account AIME can see: the crew's own
// mailboxes (D1) plus external accounts (Gmail, Proton, ...) reached through an
// MCP server registered in mcp_servers.
//
// Accounts live in D1 (inbox_accounts): the address, the kind, which MCP server
// and tools to use, and whether it is enabled. Passwords and API keys never go
// here: Gmail's lives in the gateway's .env (EMAIL_ADDRESS / EMAIL_PASSWORD),
// Proton's in a Proton Bridge or a Proton API key held by a Worker secret.

import { allSignatures, setSignature } from "./signatures.js";
import { letterSent } from "./alerts.js";

const CREW_KINDS = "crew";

export async function ensureInboxes(db, agents = []) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS inbox_accounts (name TEXT PRIMARY KEY, address TEXT NOT NULL, kind TEXT NOT NULL, server TEXT, list_tool TEXT, read_tool TEXT, send_tool TEXT, find_tool TEXT, enabled INTEGER NOT NULL DEFAULT 1, label TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL)"
    )
    .run();
  // Columns that arrived after the table did: older databases get them now.
  const cols = (await db.prepare("PRAGMA table_info(inbox_accounts)").all()).results || [];
  for (const [name, ddl] of [
    ["label", "ALTER TABLE inbox_accounts ADD COLUMN label TEXT NOT NULL DEFAULT ''"],
    ["find_tool", "ALTER TABLE inbox_accounts ADD COLUMN find_tool TEXT"],
  ]) {
    if (!cols.some((c) => c.name === name)) {
      try {
        await db.prepare(ddl).run();
      } catch (e) {
        // Another request added it first: fine.
      }
    }
  }
  // The crew's mailboxes are always present: one account per agent.
  for (const a of agents) {
    await db
      .prepare("INSERT INTO inbox_accounts (name, address, kind, enabled, added_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(name) DO NOTHING")
      .bind(String(a), String(a), CREW_KINDS, new Date().toISOString())
      .run();
  }
}

function rowToAccount(r) {
  return {
    name: r.name,
    address: r.address,
    kind: r.kind,
    server: r.server || "",
    list_tool: r.list_tool || "",
    read_tool: r.read_tool || "",
    send_tool: r.send_tool || "",
    enabled: !!r.enabled,
    label: r.label || "",
    find_tool: r.find_tool || "",
  };
}

export async function listAccounts(db, agents = []) {
  await ensureInboxes(db, agents);
  const { results } = await db.prepare("SELECT name, address, kind, server, list_tool, read_tool, send_tool, find_tool, enabled, label FROM inbox_accounts ORDER BY kind, name").all();
  return (results || []).map(rowToAccount);
}

export async function getAccount(db, name, agents = []) {
  await ensureInboxes(db, agents);
  const row = await db.prepare("SELECT name, address, kind, server, list_tool, read_tool, send_tool, find_tool, enabled, label FROM inbox_accounts WHERE name = ?").bind(String(name)).first();
  return row ? rowToAccount(row) : null;
}

// Add or update an account. `name` is the short id used in the UI
// (e.g. "gmail", "proton", "claude").
export async function saveAccount(db, account, agents = []) {
  await ensureInboxes(db, agents);
  const name = String(account.name || "").trim().toLowerCase();
  if (!name || !account.address) return { ok: false, error: "name and address are required" };
  const kind = String(account.kind || (agents.includes(name) ? CREW_KINDS : "mcp"));
  await db
    .prepare(
      "INSERT INTO inbox_accounts (name, address, kind, server, list_tool, read_tool, send_tool, find_tool, enabled, label, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET address = excluded.address, kind = excluded.kind, server = excluded.server, list_tool = excluded.list_tool, read_tool = excluded.read_tool, send_tool = excluded.send_tool, find_tool = excluded.find_tool, enabled = excluded.enabled, label = excluded.label"
    )
    .bind(name, String(account.address), kind, String(account.server || ""), String(account.list_tool || ""), String(account.read_tool || ""), String(account.send_tool || ""), String(account.find_tool || ""), account.enabled === false ? 0 : 1, String(account.label || ""), new Date().toISOString())
    .run();
  return { ok: true, account: await getAccount(db, name, agents) };
}

export async function removeAccount(db, name) {
  await ensureInboxes(db);
  await db.prepare("DELETE FROM inbox_accounts WHERE name = ? AND kind != ?").bind(String(name), CREW_KINDS).run();
  return { ok: true };
}

// Mail headers arrive in "encoded words": =?utf-8?B?<base64>?= (or ?Q? with
// quoted-printable). Left as they are, every non-ASCII subject shows as
// gibberish in the inbox, so each word is decoded back to its text.
export function decodeWords(s) {
  return String(s || "")
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (whole, _charset, enc, text) => {
      try {
        if (enc.toUpperCase() === "B") return Buffer.from(text, "base64").toString("utf8");
        return Buffer.from(text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
      } catch (e) {
        return whole;
      }
    })
    // Adjacent encoded words are joined without the whitespace between them.
    .replace(/\?=\s+=\?/g, "?==?");
}

// "\"Atlassian\" <info@e.atlassian.com>" -> "Atlassian"; a bare address stays
// as it is. The inbox reads people, not header syntax.
export function senderName(s) {
  const t = decodeWords(s).trim();
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(t);
  if (!m) return t;
  const name = m[1].trim();
  return name || m[2].trim();
}

// Some servers (Gmail's) hand over a preview still written as HTML: "Claude&#39;s".
// The page shows text as text, so what comes out here is never treated as markup.
const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function entities(s) {
  return String(s).replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, dec, hex, name) => {
    if (name) return ENTITY[name.toLowerCase()];
    const n = dec ? Number(dec) : parseInt(hex, 16);
    return n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

// Turn one MCP tool result into a list of messages. Gmail's listMessages
// returns text blocks that are JSON per message, so parse every JSON block and
// fall back to the raw text when nothing parses.
export function parseMessages(result) {
  const out = [];
  const blocks = (result && result.content) || [];
  for (const b of blocks) {
    if (b.type !== "text" || !b.text) continue;
    let v = null;
    try {
      v = JSON.parse(b.text);
    } catch {
      v = null;
    }
    if (v && Array.isArray(v)) v.forEach((m) => out.push(m));
    else if (v && Array.isArray(v.messages)) v.messages.forEach((m) => out.push(m));
    else if (v && typeof v === "object") out.push(v);
    else out.push({ text: b.text });
  }
  // Every message leaves here readable: the subject and sender decoded, at in
  // a form a date can be made from.
  return out.map((m) => {
    if (!m || typeof m !== "object") return m;
    const clean = { ...m };
    if (clean.subject) clean.subject = entities(decodeWords(clean.subject));
    for (const k of ["preview", "snippet"]) if (clean[k]) clean[k] = entities(clean[k]);
    for (const k of ["from", "sender"]) if (clean[k]) clean[k] = decodeWords(clean[k]);
    if (clean.from) clean.sender = senderName(clean.from);
    if (clean.date && !clean.at) clean.at = clean.date;
    return clean;
  });
}

// Load one account's inbox. Crew mailboxes read D1 directly; MCP accounts call
// their list tool through `call` ({server, tool, args}) which the caller binds
// to runTool with the signed-in identity.
export async function loadInbox(db, account, call, { limit = 25 } = {}) {
  if (account.kind === CREW_KINDS) {
    const { results } = await db
      .prepare("SELECT id, direction, peer, subject, body, is_read, created_at FROM mail WHERE mailbox = ? ORDER BY id DESC LIMIT ?")
      .bind(account.name, Number(limit) || 25)
      .all();
    return { ok: true, messages: (results || []).map((m) => ({ id: m.id, from: m.direction === "in" ? m.peer : account.address, subject: m.subject, preview: m.body, at: m.created_at, unread: !m.is_read })) };
  }
  if (!account.enabled || !account.server || !account.list_tool) return { ok: false, error: "account is not configured with a server and list tool", messages: [] };
  // An MCP account is addressed by its email (Gmail's listMessages takes
  // `account`), and limit must be a number: the query string delivers a string.
  const r = await call({ server: account.server, tool: account.list_tool, args: { account: account.address, limit: Number(limit) || 25 } });
  if (!r || !r.ok) return { ok: false, error: (r && r.error) || "tool call failed", messages: [] };
  return { ok: true, messages: parseMessages(r.result) };
}

// Read one message. `read` is the account's read tool when the connector has
// one; Gmail's connector does not, so its search tool (`find`) is used with the
// id as the query instead.
export async function readFromAccount(db, account, call, { id, read, find }) {
  if (account.kind === CREW_KINDS) {
    const row = await db
      .prepare("SELECT id, direction, peer, subject, body, created_at FROM mail WHERE id = ? AND mailbox = ?")
      .bind(Number(id), account.name)
      .first();
    if (!row) return { ok: false, error: "no such message" };
    return { ok: true, message: { id: row.id, from: row.direction === "in" ? row.peer : account.address, subject: row.subject, body: row.body, at: row.created_at } };
  }
  if (!account.enabled) return { ok: false, error: "account is disabled" };
  const tool = read || find;
  if (!account.server || !tool) return { ok: false, error: "account has no read tool" };
  const args = read ? { account: account.address, id } : { account: account.address, query: String(id) };
  return call({ server: account.server, tool, args });
}

export async function sendFromAccount(db, account, call, { to, subject, body, in_reply_to }) {
  if (account.kind === CREW_KINDS) return { ok: false, error: "use the crew mail send route for agent mailboxes" };
  if (!account.enabled || !account.server || !account.send_tool) return { ok: false, error: "account has no send tool" };
  // Same as loadInbox: the send tool is addressed by the account's email.
  return call({ server: account.server, tool: account.send_tool, args: { account: account.address, to, subject, body, ...(account.kind === "mail" && in_reply_to ? { in_reply_to } : {}) } });
}

// ---- HTTP routes: /api/inboxes ----
export async function serveInboxes(request, env, url, who, agents = [], call) {
  const p = url.pathname;
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  const owner = who.role === "owner";
  const me = owner ? "owner" : who.name || "";

  if (p === "/api/inboxes" && request.method === "GET") {
    const accounts = await listAccounts(env.DB, agents);
    // Agents only see their own mailbox.
    return json(owner ? accounts : accounts.filter((a) => a.name === who.name));
  }
  if (p === "/api/inboxes" && request.method === "POST") {
    if (!owner) return json({ error: "owner only" }, 403);
    const body = await request.json().catch(() => ({}));
    const r = await saveAccount(env.DB, body, agents);
    return json(r, r.ok ? 200 : 400);
  }
  if (p.startsWith("/api/inboxes/") && request.method === "DELETE") {
    if (!owner) return json({ error: "owner only" }, 403);
    return json(await removeAccount(env.DB, decodeURIComponent(p.slice("/api/inboxes/".length))));
  }
  if (p === "/api/inboxes/signatures") {
    if (!owner) return json({ error: "owner only" }, 403);
    if (request.method === "GET") return json({ signatures: await allSignatures(env.DB) });
    const body = await request.json().catch(() => ({}));
    const r = await setSignature(env.DB, body.name, body.body);
    return json(r, r.ok ? 200 : 400);
  }
  if (p === "/api/inboxes/messages" && request.method === "GET") {
    const name = url.searchParams.get("name") || who.name || "";
    const account = await getAccount(env.DB, name, agents);
    if (!account) return json({ error: "unknown inbox" }, 404);
    if (!owner && account.name !== who.name) return json({ error: "not yours" }, 403);
    return json(await loadInbox(env.DB, account, call, { limit: url.searchParams.get("limit") }));
  }
  if (p === "/api/inboxes/read" && request.method === "GET") {
    const name = url.searchParams.get("name") || "";
    const id = url.searchParams.get("id") || "";
    const account = await getAccount(env.DB, name, agents);
    if (!account) return json({ error: "unknown inbox" }, 404);
    if (!owner && account.name !== who.name) return json({ error: "not yours" }, 403);
    if (!id) return json({ error: "id required" }, 400);
    return json(await readFromAccount(env.DB, account, call, { id, read: account.read_tool, find: account.find_tool }));
  }
  if (p === "/api/inboxes/send" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const account = await getAccount(env.DB, body.name || "", agents);
    if (!account) return json({ error: "unknown inbox" }, 404);
    if (!owner && account.name !== who.name) return json({ error: "not yours" }, 403);
    const r = await sendFromAccount(env.DB, account, call, body);
    // Sent is sent: trouble with the reminder must not read as "not sent".
    if (owner && r && r.ok) r.reminder = await letterSent(env.DB, { account: account.name, to: body.to, subject: body.subject, remind_at: body.remind_at }).catch(() => null);
    return json(r);
  }
  return json({ error: "not found" }, 404);
}
