// AIME - agent mailboxes. A closed, controlled mail network: each agent gets a
// personal address on the subdomain; mail can only flow between those addresses
// and the owner. Pure decisions live here (testable in plain Node); D1 + sending
// are injected so nothing here touches Cloudflare directly.
import { canonicalAddress } from "./core.js";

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
export async function receive({ env, message, domain, owner, extra, parse }) {
  const to = canonicalAddress(message.to);
  const box = localPart(to);
  const from = canonicalAddress(message.from);
  const g = mayDeliver({ from, domain, owner, extra });
  if (!g.ok) return { stored: false, reason: g.reason };
  const raw = await new Response(message.raw).arrayBuffer();
  const parsed = await parse(raw);
  const headers = parsed.headers || [];
  const auto = headers.some((h) => /^(auto-submitted|x-auto-response-suppress|precedence)$/i.test(h.key) && !/^no$/i.test(String(h.value).trim()));
  if (auto) return { stored: false, reason: "auto-reply" };
  const body = String(parsed.text || parsed.html || "").slice(0, LIMITS.maxBody);
  await putMail(env.DB, { mailbox: box, direction: "in", peer: from, subject: parsed.subject || "(no subject)", body });
  return { stored: true, box };
}

// Outbound: validated, rate-limited, logged. Internal mail is delivered straight
// into the recipient's mailbox; mail to the owner goes out through Email Sending.
export async function send({ env, from, to, subject, body, domain, owner, fromName }) {
  const sentToday = await countSent(env.DB, localPart(from));
  const sentToPeerToday = await countSent(env.DB, localPart(from), to);
  const v = maySend({ from, to, subject, body, domain, owner, sentToday, sentToPeerToday });
  if (!v.ok) return { ok: false, reason: v.reason };
  const subj = String(subject || "(no subject)");
  if (v.internal) {
    await putMail(env.DB, { mailbox: localPart(to), direction: "in", peer: from, subject: subj, body });
  } else {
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
export async function unreadCounts(db) {
  await ensureMail(db);
  const { results } = await db.prepare("SELECT mailbox, COUNT(*) AS n FROM mail WHERE direction = 'in' AND is_read = 0 GROUP BY mailbox").all();
  const out = {}; AGENTS.forEach((a) => { out[a] = 0; }); (results || []).forEach((r) => { out[r.mailbox] = r.n; });
  return out;
}
// The owner writing to the crew from the dashboard: no daily cap, still one place only (their mailbox).
export async function ownerSend(db, { to, subject, body, owner }) {
  const text = String(body || "").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > LIMITS.maxBody) return { ok: false, reason: "too-large" };
  const names = String(to).toLowerCase() === "all" ? AGENTS : [String(to).toLowerCase()];
  if (!names.every((n) => AGENTS.includes(n))) return { ok: false, reason: "unknown-mailbox" };
  for (const n of names) await putMail(db, { mailbox: n, direction: "in", peer: owner, subject: String(subject || "(no subject)").slice(0, 200), body: text });
  return { ok: true, delivered: names };
}
export async function serveMail(request, env, url) {
  const domain = env.AIME_DOMAIN || "agents.luminousworksllc.com";
  const owner = env.AIME_OWNER || "owner@luminousworksllc.com";
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  const p = url.pathname;
  if (p === "/api/mail/all" && request.method === "GET") return json(await getAll(env.DB, { limit: url.searchParams.get("limit") }));
  if (p === "/api/mail/counts" && request.method === "GET") return json(await unreadCounts(env.DB));
  if (p === "/api/mail/owner" && request.method === "POST") {
    let b; try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
    return json(await ownerSend(env.DB, { to: b.to, subject: b.subject, body: b.body, owner }));
  }  if (p === "/api/mail/mailboxes") return json(AGENTS.map((a) => agentAddress(a, domain)));
  if (p === "/api/mail/inbox" && request.method === "GET") {
    const box = String(url.searchParams.get("mailbox") || "").toLowerCase();
    if (!AGENTS.includes(box)) return json({ error: "unknown mailbox" }, 400);
    return json(await getInbox(env.DB, box, { unread: url.searchParams.get("unread") === "1", limit: url.searchParams.get("limit") }));
  }
  if (p === "/api/mail/send" && request.method === "POST") {
    let b; try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
    const from = agentAddress(String(b.from || "").toLowerCase(), domain);
    return json(await send({ env, from, to: b.to, subject: b.subject, body: b.body, domain, owner, fromName: String(b.from || "") }));
  }
  if (p === "/api/mail/read" && request.method === "POST") {
    let b; try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
    await markRead(env.DB, String(b.mailbox || "").toLowerCase(), b.id);
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}

