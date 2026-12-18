// AIME - the desk: the AIME Desktop's own front page (Inbox, Triage, Daily Brief)
// and the little paper things around it - colour labels and an address book.
//
// Inbox is every mailbox AIME can see (the crew's D1 mailboxes and the synced
// accounts reached through their MCP server, see inboxes.js). Triage ranks what
// is in it. The Daily Brief is one screen of what needs Tony today.
//
// Everything is in D1: desk_labels, address_book, and a `label` column on
// inbox_accounts (the colour of each inbox).

import { listAccounts, loadInbox } from "./inboxes.js";
import { roster } from "./settings.js";

const LABEL_COLORS = ["green", "gold", "violet", "blue", "red", "teal"];
// Any colour is allowed, not just the six names: a hex like "#ff8800" or
// "#f80" is kept as given (lowercased), so labels are not limited to a
// palette. Named presets stay for readability in the UI.
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export function cleanColor(c, fallback = LABEL_COLORS[0]) {
  const v = String(c || "").trim();
  if (LABEL_COLORS.includes(v)) return v;
  if (HEX_COLOR.test(v)) return v.toLowerCase();
  return fallback;
}

export async function ensureDesk(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS address_book (addr TEXT PRIMARY KEY, name TEXT, org TEXT, notes TEXT, pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"
    )
    .run();
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS desk_labels (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'topic', created_at TEXT NOT NULL)"
    )
    .run();
  // What the scheduled sweep found: one row per label + message it matched, so
  // a repeated sweep updates rather than duplicates. `seen_at` is when it last
  // matched, which is what makes an old match fade.
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS desk_sweep (label TEXT NOT NULL, account TEXT NOT NULL, message_id TEXT NOT NULL, subject TEXT, sender TEXT, at TEXT, rank TEXT, seen_at TEXT NOT NULL, PRIMARY KEY (label, account, message_id))"
    )
    .run();
  // The colour of an inbox lives on its account row. Older databases do not
  // have the column yet; add it once.
  const cols = await db.prepare("PRAGMA table_info(inbox_accounts)").all();
  const has = ((cols && cols.results) || []).some((c) => c.name === "label");
  if (!has) {
    try {
      await db.prepare("ALTER TABLE inbox_accounts ADD COLUMN label TEXT NOT NULL DEFAULT ''").run();
    } catch (e) {
      // Already added by another request: fine.
    }
  }
}

// ---------- the rank of one message ----------

const IMPORTANT = /(urgent|asap|action required|invoice|payment|due|deadline|security|alert|verify|confirm|suspended|warning|final notice|failed|overdue|expir)/i;
const PLEASANT = /(welcome|congrat|thanks|thank you|fyi|newsletter|digest|invitation|accepted|unsubscribe)/i;

// How much a message wants Tony: a score and the words for it.
// - mail from someone in the address book (or pinned there) is the most wanted,
// - a reply in a thread he is on more than a cold one,
// - urgent words add, newsletters take away,
// - mail in the last day counts more than a month-old one.
export function rankMessage(m, { known = false, pinned = false, now = Date.now() } = {}) {
  const text = `${m.subject || ""} ${m.preview || m.snippet || m.body || ""}`;
  let score = 0;
  const why = []; // the reasons, in plain words, shown on the letter
  if (pinned) { score += 40; why.push("pinned in your address book"); }
  else if (known) { score += 25; why.push("in your address book"); }
  const hit = text.match(IMPORTANT);
  if (hit) { score += 20; why.push(`mentions "${hit[0].toLowerCase()}"`); }
  const soft = text.match(PLEASANT);
  if (soft) { score -= 10; why.push(soft[0].toLowerCase() === "newsletter" || soft[0].toLowerCase() === "digest" || soft[0].toLowerCase() === "unsubscribe" ? "looks like a newsletter" : `reads as routine ("${soft[0].toLowerCase()}")`); }
  if (m.unread) { score += 10; why.push("unread"); }
  if (/^(re|fwd|fw):/i.test(String(m.subject || ""))) { score += 8; why.push("a reply in a thread"); }
  const at = Date.parse(m.at || m.date || m.created_at || "");
  if (at) {
    const hours = (now - at) / 3600000;
    if (hours < 24) { score += 15; why.push("arrived today"); }
    else if (hours < 24 * 7) { score += 8; why.push("this week"); }
    else if (hours < 24 * 30) score += 3;
  }
  const rank = score >= 40 ? "urgent" : score >= 20 ? "important" : score >= 5 ? "normal" : score <= -5 ? "later" : "normal";
  return { score, rank, why };
}

// ---------- gathering mail ----------

// One account's messages through loadInbox's `call`, or a reason why not.
async function accountMessages(db, account, call, limit) {
  try {
    const r = await loadInbox(db, account, call, { limit });
    return r.ok ? { ok: true, messages: r.messages || [] } : { ok: false, error: r.error || "could not load" };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : "could not load" };
  }
}

function peopleIndex(rows) {
  const map = new Map();
  (rows || []).forEach((p) => map.set(String(p.addr).toLowerCase(), p));
  return map;
}

// Accounts that live in this AIME's own database answer in milliseconds; the
// rest go out over MCP (Gmail's IMAP round-trip is a second or more). The
// console paints the fast half at once and the slow half when it lands.
const isLocal = (a) => a.kind === "crew";

/** The bare address in "Name <address>", lowercased. */
export const addressOf = (s) => { const m = /<([^<>]+)>\s*$/.exec(String(s || "")); return (m ? m[1] : String(s || "")).trim().toLowerCase(); };

export async function gather(env, call, { limit = 20, accounts = null, fast = false, only = null } = {}) {
  const agentList = await roster(env.DB, env);
  const all = await listAccounts(env.DB, agentList);
  const chosen = (accounts ? all.filter((a) => accounts.includes(a.name)) : all).filter((a) => (!fast || isLocal(a)) && (!only || only(a)));
  const people = peopleIndex(((await env.DB.prepare("SELECT addr, name, org, pinned FROM address_book").all()).results) || []);
  const out = [];
  const errors = [];
  // Every account is asked at once, not one after another: the external ones
  // (Gmail's IMAP round-trip) are what made Triage and the Brief take seconds.
  const perAccount = await Promise.all(chosen.map((a) => accountMessages(env.DB, a, call, limit)));
  chosen.forEach((a, i) => {
    const r = perAccount[i];
    if (!r.ok) {
      errors.push({ account: a.name, error: r.error });
      return;
    }
    for (const m of r.messages) {
      const from = addressOf(m.from || m.peer);
      const known = people.get(from);
      const { score, rank, why } = rankMessage(m, { known: !!known, pinned: !!(known && known.pinned) });
      out.push({
        ...m,
        account: a.name,
        crew: isLocal(a),
        incoming: from !== String(a.address || "").toLowerCase(),
        accountLabel: a.label || "",
        rank,
        why,
        score,
        person: known ? { name: known.name, org: known.org } : null,
      });
    }
  });
  out.sort((x, y) => y.score - x.score);
  return { messages: out, errors, looked: chosen.filter((a, i) => perAccount[i].ok).map((a) => a.name) };
}

// ---------- the daily brief ----------

// Counts and the handful of things that want Tony first. No model call: it has
// to answer instantly and be true.
export async function brief(env, call) {
  const { messages, errors } = await gather(env, call, { limit: 20 });
  const byRank = { urgent: 0, important: 0, normal: 0, later: 0 };
  const unreadByAccount = {};
  for (const m of messages) {
    byRank[m.rank] = (byRank[m.rank] || 0) + 1;
    if (m.unread) unreadByAccount[m.account] = (unreadByAccount[m.account] || 0) + 1;
  }
  const top = messages.filter((m) => m.rank === "urgent" || m.rank === "important").slice(0, 8);
  return {
    ok: true,
    at: new Date().toISOString(),
    total: messages.length,
    unread: messages.filter((m) => m.unread).length,
    byRank,
    unreadByAccount,
    top,
    errors,
  };
}

// ---------- the scheduled sweep ----------

// Does one message belong to a label? The label's name, word by word, has to
// appear in the sender, subject or preview: "Hackathons" matches a Devpost
// letter, "Music DSP" matches only a letter with both words. Pure, so it is
// tested without a database.
export function labelMatches(label, m) {
  const words = String(label || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return false;
  const hay = `${m.from || m.peer || ""} ${m.subject || ""} ${m.preview || m.snippet || m.body || ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

// Search every label across every inbox and remember what matched. Runs from
// the Worker's scheduled handler (wrangler.jsonc triggers.crons) with no user
// asking, and from POST /api/desk/sweep by hand. Returns counts per label.
export async function sweepLabels(env, call) {
  await ensureDesk(env.DB);
  const agentList = await roster(env.DB, env);
  const accounts = await listAccounts(env.DB, agentList);
  const { results } = await env.DB.prepare("SELECT name FROM desk_labels ORDER BY name").all();
  const labels = (results || []).map((r) => r.name);
  const now = new Date().toISOString();
  // Every account at once (one at a time was six Gmail listings in a row),
  // read once and reused for every label.
  const seen = new Map();
  const perAccount = await Promise.all(accounts.map((a) => accountMessages(env.DB, a, call, 30)));
  accounts.forEach((a, i) => {
    if (perAccount[i].ok) seen.set(a.name, perAccount[i].messages);
  });
  const found = {};
  for (const label of labels) {
    let n = 0;
    for (const [account, messages] of seen) {
      for (const m of messages) {
        if (!labelMatches(label, m)) continue;
        n += 1;
        const { rank } = rankMessage(m);
        await env.DB
          .prepare(
            "INSERT INTO desk_sweep (label, account, message_id, subject, sender, at, rank, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(label, account, message_id) DO UPDATE SET subject = excluded.subject, sender = excluded.sender, at = excluded.at, rank = excluded.rank, seen_at = excluded.seen_at"
          )
          .bind(label, account, String(m.id == null ? "" : m.id), String(m.subject || "").slice(0, 300), String(m.from || m.peer || "").slice(0, 300), String(m.at || m.date || ""), rank, now)
          .run();
      }
    }
    found[label] = n;
  }
  return { at: now, accounts: seen.size, labels: found };
}

// ---------- HTTP routes: /api/desk ----------

export async function serveDesk(request, env, url, who, agents = [], call) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const owner = who.role === "owner";
  const p = url.pathname;
  await ensureDesk(env.DB);

  if (p === "/api/desk/brief" && request.method === "GET") {
    if (!owner) return json({ error: "owner only" }, 403);
    return json(await brief(env, call));
  }
  if (p === "/api/desk/triage" && request.method === "GET") {
    if (!owner) return json({ error: "owner only" }, 403);
    return json(await gather(env, call, { limit: Number(url.searchParams.get("limit")) || 15, fast: url.searchParams.get("fast") === "1" }));
  }

  // The sweep: run it now, or read what the last one found.
  if (p === "/api/desk/sweep" && request.method === "POST") {
    if (!owner) return json({ error: "owner only" }, 403);
    return json(await sweepLabels(env, call));
  }
  if (p === "/api/desk/sweep" && request.method === "GET") {
    const label = url.searchParams.get("label") || "";
    const sql = label
      ? "SELECT label, account, message_id, subject, sender, at, rank, seen_at FROM desk_sweep WHERE label = ? ORDER BY seen_at DESC, at DESC LIMIT 200"
      : "SELECT label, account, message_id, subject, sender, at, rank, seen_at FROM desk_sweep ORDER BY seen_at DESC, at DESC LIMIT 200";
    const stmt = env.DB.prepare(sql);
    const { results } = await (label ? stmt.bind(label) : stmt).all();
    return json(results || []);
  }

  // Address book: the people AIME writes to and hears from.
  if (p === "/api/desk/book" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT addr, name, org, notes, pinned, updated_at FROM address_book ORDER BY pinned DESC, name, addr").all();
    return json(results || []);
  }
  if (p === "/api/desk/book" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const addr = String(b.addr || "").trim().toLowerCase();
    if (!addr) return json({ error: "addr required" }, 400);
    const now = new Date().toISOString();
    await env.DB
      .prepare(
        "INSERT INTO address_book (addr, name, org, notes, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(addr) DO UPDATE SET name = excluded.name, org = excluded.org, notes = excluded.notes, pinned = excluded.pinned, updated_at = excluded.updated_at"
      )
      .bind(addr, String(b.name || ""), String(b.org || ""), String(b.notes || ""), b.pinned ? 1 : 0, now, now)
      .run();
    return json({ ok: true });
  }
  if (p.startsWith("/api/desk/book/") && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM address_book WHERE addr = ?").bind(decodeURIComponent(p.slice("/api/desk/book/".length))).run();
    return json({ ok: true });
  }

  // Labels: name + colour, for mail topics, clients, industries, dates.
  if (p === "/api/desk/labels" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT id, name, color, kind, created_at FROM desk_labels ORDER BY kind, name").all();
    return json(results || []);
  }
  if (p === "/api/desk/labels" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const name = String(b.name || "").trim();
    if (!name) return json({ error: "name required" }, 400);
    const color = cleanColor(b.color);
    const kind = ["topic", "client", "industry", "date", "rank"].includes(String(b.kind)) ? String(b.kind) : "topic";
    await env.DB
      .prepare("INSERT INTO desk_labels (name, color, kind, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET color = excluded.color, kind = excluded.kind")
      .bind(name, color, kind, new Date().toISOString())
      .run();
    return json({ ok: true });
  }
  if (p.startsWith("/api/desk/labels/") && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM desk_labels WHERE id = ?").bind(Number(decodeURIComponent(p.slice("/api/desk/labels/".length)))).run();
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}
