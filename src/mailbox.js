// AIME - agent mailboxes. A closed, controlled mail network: each agent gets a
// personal address on the subdomain; mail can only flow between those addresses
// and the owner. Pure decisions live here (testable in plain Node); D1 + sending
// are injected so nothing here touches Cloudflare directly.
import { canonicalAddress } from "./core.js";
import { getOwner } from "./owner.js";
import { senderVerdict } from "./sender.js";

// The crew on this server. Customers bring their own agents (Hermes, OpenClaw,
// their own assistant...), so this is a default only: the roster saved in
// Settings (src/settings.js roster()) or AIME_AGENTS replaces it at runtime.
// The pure functions below take the roster as an argument.
export const AGENTS = ["claude", "pickle", "ox", "glm", "gemini"];
export const LIMITS = { perDay: 12, perPeerPerDay: 4, maxBody: 6000, maxSubject: 200 };

export function localPart(addr) {
  const a = canonicalAddress(addr);
  return a.includes("@") ? a.slice(0, a.indexOf("@")) : a;
}
export function domainOf(addr) {
  const a = canonicalAddress(addr);
  return a.includes("@") ? a.slice(a.indexOf("@") + 1) : "";
}
export function agentAddress(name, domain) {
  return String(name).toLowerCase() + "@" + domain;
}
export function isAgentAddress(addr, domain, agents = AGENTS) {
  return domainOf(addr) === domain && agents.includes(localPart(addr));
}
// Who may write INTO an agent mailbox: the owner, another agent, or anyone Tony
// added to the dashboard allowlist. Everyone else is dropped and logged.
export function mayDeliver({ from, domain, owner, extra = [], agents = AGENTS }) {
  const f = canonicalAddress(from);
  if (!f) return { ok: false, reason: "no-sender" };
  if (f === canonicalAddress(owner)) return { ok: true };
  if (isAgentAddress(f, domain, agents)) return { ok: true };
  if (extra.map(canonicalAddress).includes(f)) return { ok: true };
  return { ok: false, reason: "not-allowed" };
}
// Who an agent may write TO: another agent mailbox or the owner. Nobody else,
// no cc/bcc, no lists. This is the guardrail that keeps agents from mass-mailing.
export function maySend({ from, to, subject, body, domain, owner, sentToday = 0, sentToPeerToday = 0, agents = AGENTS }) {
  if (!isAgentAddress(from, domain, agents)) return { ok: false, reason: "unknown-sender-mailbox" };
  const t = canonicalAddress(to);
  if (!t || t.includes(",") || t.includes(";") || /\s/.test(t)) return { ok: false, reason: "one-recipient-only" };
  const internal = isAgentAddress(t, domain, agents);
  const isAime = t === "aime@" + domain;
  if (!internal && !isAime && t !== canonicalAddress(owner)) return { ok: false, reason: "recipient-not-allowed" };
  if (t === canonicalAddress(from)) return { ok: false, reason: "not-to-self" };
  if (!String(body || "").trim()) return { ok: false, reason: "empty" };
  if (String(body).length > LIMITS.maxBody) return { ok: false, reason: "too-large" };
  if (String(subject || "").length > LIMITS.maxSubject) return { ok: false, reason: "subject-too-long" };
  if (sentToday >= LIMITS.perDay) return { ok: false, reason: "daily-limit" };
  if (sentToPeerToday >= LIMITS.perPeerPerDay) return { ok: false, reason: "peer-daily-limit" };
  return { ok: true, internal };
}

let ready = false;
export async function ensureMail(db) {
  if (ready || !db) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS mail (id INTEGER PRIMARY KEY AUTOINCREMENT, mailbox TEXT NOT NULL, direction TEXT NOT NULL, peer TEXT NOT NULL, subject TEXT, body TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_mail_box ON mail(mailbox, id)").run();
  ready = true;
}
export async function putMail(db, { mailbox, direction, peer, subject, body }) {
  await ensureMail(db);
  await db.prepare("INSERT INTO mail (mailbox, direction, peer, subject, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(mailbox, direction, canonicalAddress(peer), String(subject || "").slice(0, 500), String(body || ""), direction === "out" ? 1 : 0, new Date().toISOString()).run();
}
export async function getInbox(db, mailbox, { unread = false, limit = 50 } = {}) {
  await ensureMail(db);
  const sql = "SELECT id, direction, peer, subject, body, is_read, created_at FROM mail WHERE mailbox = ?" + (unread ? " AND direction = 'in' AND is_read = 0" : "") + " ORDER BY id DESC LIMIT ?";
  const { results } = await db.prepare(sql).bind(mailbox, Math.min(Number(limit) || 50, 200)).all();
  return results || [];
}
export async function markRead(db, mailbox, id) {
  await ensureMail(db);
  await db.prepare("UPDATE mail SET is_read = 1 WHERE id = ? AND mailbox = ?").bind(Number(id), mailbox).run();
}
// Delete one letter, or a list of them (the bulk delete), from one mailbox.
// Only this AIME's own store is touched: a letter that also lives in Gmail is
// still in Gmail, so the answer says what was done here, plainly.
export async function deleteMail(db, mailbox, ids) {
  await ensureMail(db);
  const rows = (Array.isArray(ids) ? ids : [ids]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!rows.length) return 0;
  const marks = rows.map(() => '?').join(',');
  const r = await db.prepare('DELETE FROM mail WHERE mailbox = ? AND id IN (' + marks + ')').bind(mailbox, ...rows).run();
  return r.meta ? r.meta.changes : rows.length;
}
export async function countSent(db, mailbox, peer) {
  await ensureMail(db);
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const q = peer
    ? db.prepare("SELECT COUNT(*) AS n FROM mail WHERE mailbox = ? AND direction = 'out' AND peer = ? AND created_at > ?").bind(mailbox, canonicalAddress(peer), since)
    : db.prepare("SELECT COUNT(*) AS n FROM mail WHERE mailbox = ? AND direction = 'out' AND created_at > ?").bind(mailbox, since);
  const row = await q.first();
  return row && row.n ? row.n : 0;
}

// Inbound from the wire (a real email arrived at an agent address).
export async function receive({ env, message, domain, owner, extra, parse, agents = AGENTS }) {
  const to = canonicalAddress(message.to);
  const box = localPart(to);
  const from = canonicalAddress(message.from);
  const g = mayDeliver({ from, domain, owner, extra, agents });
  if (!g.ok) return { stored: false, reason: g.reason };
  const raw = await new Response(message.raw).arrayBuffer();
  const parsed = await parse(raw);
  const headers = parsed.headers || [];
  if (senderVerdict({ headers, envelope: from, from: parsed.from && parsed.from.address }) === "failed") return { stored: false, reason: "unproven-sender" };
  const auto = headers.some((h) => /^(auto-submitted|x-auto-response-suppress|precedence)$/i.test(h.key) && !/^no$/i.test(String(h.value).trim()));
  if (auto) return { stored: false, reason: "auto-reply" };
  const body = String(parsed.text || parsed.html || "").slice(0, LIMITS.maxBody);
  await putMail(env.DB, { mailbox: box, direction: "in", peer: from, subject: parsed.subject || "(no subject)", body });
  return { stored: true, box };
}

// Outbound: validated, rate-limited, logged. Internal mail is delivered straight
// into the recipient's mailbox; mail to the owner goes out through Email Sending.
export async function send({ env, from, to, subject, body, domain, owner, fromName, agents = AGENTS }) {
  const sentToday = await countSent(env.DB, localPart(from));
  const sentToPeerToday = await countSent(env.DB, localPart(from), to);
  const v = maySend({ from, to, subject, body, domain, owner, sentToday, sentToPeerToday, agents });
  if (!v.ok) return { ok: false, reason: v.reason };
  const subj = String(subject || "(no subject)");
  if (v.internal) {
    await putMail(env.DB, { mailbox: localPart(to), direction: "in", peer: from, subject: subj, body });
  } else {
    if (!env.EMAIL) return { ok: false, reason: "no-outgoing-mail" };
    await env.EMAIL.send({ to: canonicalAddress(to), from: { email: canonicalAddress(from), name: fromName || localPart(from) }, subject: subj, text: body });
  }
  await putMail(env.DB, { mailbox: localPart(from), direction: "out", peer: to, subject: subj, body });
  return { ok: true, delivered: v.internal ? "mailbox" : "email" };
}

export async function getAll(db, { limit = 200 } = {}) {
  await ensureMail(db);
  const { results } = await db.prepare("SELECT id, mailbox, direction, peer, subject, body, is_read, created_at FROM mail ORDER BY id DESC LIMIT ?").bind(Math.min(Number(limit) || 200, 500)).all();
  return results || [];
}
export async function unreadCounts(db, agents = AGENTS) {
  await ensureMail(db);
  const { results } = await db.prepare("SELECT mailbox, COUNT(*) AS n FROM mail WHERE direction = 'in' AND is_read = 0 GROUP BY mailbox").all();
  const out = {}; agents.forEach((a) => { out[a] = 0; }); (results || []).forEach((r) => { out[r.mailbox] = r.n; });
  return out;
}
// The owner writing to the crew from the dashboard: no daily cap, still one place only (their mailbox).
export async function ownerSend(db, { to, subject, body, owner, agents = AGENTS }) {
  const text = String(body || "").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > LIMITS.maxBody) return { ok: false, reason: "too-large" };
  const names = String(to).toLowerCase() === "all" ? agents : [String(to).toLowerCase()];
  if (!names.every((n) => agents.includes(n))) return { ok: false, reason: "unknown-mailbox" };
  for (const n of names) await putMail(db, { mailbox: n, direction: "in", peer: owner, subject: String(subject || "(no subject)").slice(0, 200), body: text });
  return { ok: true, delivered: names };
}
// ---------- per-agent keys: scoped, revocable, stored only as a SHA-256 fingerprint ----------
const KEY_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"; // no look-alikes (no 0 o 1 l i)
export function newKey() {
  const b = new Uint8Array(32); crypto.getRandomValues(b);
  const chars = Array.from(b, (x) => KEY_ALPHABET[x % KEY_ALPHABET.length]).join("");
  return "aime-" + chars.match(/.{1,4}/g).join("-");
}
export async function hashKey(key) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(key).trim()));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, "0")).join("");
}
let keysReady = false;
async function ensureKeys(db) {
  if (keysReady || !db) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS agent_keys (agent TEXT PRIMARY KEY, key_hash TEXT NOT NULL, created_at TEXT NOT NULL, last_used TEXT)").run();
  keysReady = true;
}
export async function issueKey(db, agent, agents = AGENTS) {
  if (!agents.includes(agent)) return { ok: false, reason: "unknown-agent" };
  await ensureKeys(db);
  const key = newKey();
  await db.prepare("INSERT OR REPLACE INTO agent_keys (agent, key_hash, created_at, last_used) VALUES (?, ?, ?, NULL)").bind(agent, await hashKey(key), new Date().toISOString()).run();
  return { ok: true, agent, key }; // the only time the key exists in the clear
}
export async function revokeKey(db, agent) {
  await ensureKeys(db);
  await db.prepare("DELETE FROM agent_keys WHERE agent = ?").bind(agent).run();
  return { ok: true };
}
export async function listKeys(db, agents = AGENTS) {
  await ensureKeys(db);
  const { results } = await db.prepare("SELECT agent, created_at, last_used FROM agent_keys").all();
  const by = {}; (results || []).forEach((r) => { by[r.agent] = r; });
  return agents.map((a) => ({ agent: a, has_key: !!by[a], created_at: by[a] ? by[a].created_at : null, last_used: by[a] ? by[a].last_used : null }));
}
export async function verifyAgentKey(db, agent, key, agents = AGENTS) {
  if (!agents.includes(agent) || !key) return false;
  await ensureKeys(db);
  const row = await db.prepare("SELECT key_hash FROM agent_keys WHERE agent = ?").bind(agent).first();
  if (!row) return false;
  const h = await hashKey(key); let diff = row.key_hash.length ^ h.length;
  for (let i = 0; i < Math.min(h.length, row.key_hash.length); i++) diff |= h.charCodeAt(i) ^ row.key_hash.charCodeAt(i);
  if (diff !== 0) return false;
  try { await db.prepare("UPDATE agent_keys SET last_used = ? WHERE agent = ?").bind(new Date().toISOString(), agent).run(); } catch (e) {}
  return true;
}
// What may a caller do? The owner (dashboard password) may do everything. An agent key may
// only read its own mailbox, mark its own mail read, and send as itself.
export function authorize(who, action, mailbox) {
  if (!who) return { ok: false, status: 401 };
  if (who.role === "owner") return { ok: true };
  if (action === "mailboxes") return { ok: true };
  if (["inbox", "read", "send", "delete"].includes(action) && who.name === String(mailbox || "").toLowerCase()) return { ok: true };
  return { ok: false, status: 403 };
}
export async function serveKeys(request, env, url, agents = AGENTS) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  if (url.pathname === "/api/keys" && request.method === "GET") return json(await listKeys(env.DB, agents));
  let b = {}; try { b = await request.json(); } catch (e) {}
  const agent = String(b.agent || "").toLowerCase();
  if (url.pathname === "/api/keys/issue" && request.method === "POST") return json(await issueKey(env.DB, agent, agents));
  if (url.pathname === "/api/keys/revoke" && request.method === "POST") return json(await revokeKey(env.DB, agent));
  return json({ error: "not found" }, 404);
}
export async function serveMail(request, env, url, who, agents = AGENTS) {
  const { domain, email: owner } = await getOwner(env.DB, env);
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  const deny = (a, box) => { const r = authorize(who, a, box); return r.ok ? null : json({ error: r.status === 401 ? "auth required" : "forbidden" }, r.status); };
  const p = url.pathname;
  const body = async () => { try { return await request.json(); } catch (e) { return null; } };
  // owner only
  if (p === "/api/mail/all" && request.method === "GET") return deny("all", "") || json(await getAll(env.DB, { limit: url.searchParams.get("limit") }));
  if (p === "/api/mail/counts" && request.method === "GET") return deny("counts", "") || json(await unreadCounts(env.DB, agents));
  if (p === "/api/mail/owner" && request.method === "POST") {
    const d = deny("owner", ""); if (d) return d;
    const b = await body(); if (!b) return json({ error: "bad json" }, 400);
    return json(await ownerSend(env.DB, { to: b.to, subject: b.subject, body: b.body, owner, agents }));
  }
  // anyone signed in
  if (p === "/api/mail/mailboxes") return json(agents.map((a) => agentAddress(a, domain)));
  // an agent key reaches only its own mailbox
  if (p === "/api/mail/inbox" && request.method === "GET") {
    const box = String(url.searchParams.get("mailbox") || "").toLowerCase();
    if (!agents.includes(box)) return json({ error: "unknown mailbox" }, 400);
    return deny("inbox", box) || json(await getInbox(env.DB, box, { unread: url.searchParams.get("unread") === "1", limit: url.searchParams.get("limit") }));
  }
  if (p === "/api/mail/send" && request.method === "POST") {
    const b = await body(); if (!b) return json({ error: "bad json" }, 400);
    const name = String(b.from || "").toLowerCase();
    const d = deny("send", name); if (d) return d;
    const from = agentAddress(name, domain);
    return json(await send({ env, from, to: b.to, subject: b.subject, body: b.body, domain, owner, fromName: name, agents }));
  }
  if (p === "/api/mail/delete" && request.method === "POST") {
    const b = await body(); if (!b) return json({ error: "bad json" }, 400);
    const box = String(b.mailbox || "").toLowerCase();
    const d = deny("delete", box); if (d) return d;
    const ids = Array.isArray(b.ids) ? b.ids : [b.id];
    const deleted = await deleteMail(env.DB, box, ids);
    // An external account's letter is a copy AIME read; deleting it here does
    // not delete it at the provider, so say so rather than implying it did.
    return json({ ok: true, deleted, note: deleted ? "Deleted from AIME. Mail in an external account (Gmail) is not deleted there." : "Nothing was deleted (that letter is not in AIME's own store)." });
  }
  if (p === "/api/mail/read" && request.method === "POST") {
    const b = await body(); if (!b) return json({ error: "bad json" }, 400);
    const box = String(b.mailbox || "").toLowerCase();
    const d = deny("read", box); if (d) return d;
    await markRead(env.DB, box, b.id);
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}