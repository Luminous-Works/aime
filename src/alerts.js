// AIME - alerts and reminders: the server's side.
//
// Alerts: which sound belongs to which event, kept in D1 (settings key "alerts") so
// the desktop app and a browser agree, and one poll that says what is new. The page
// decides what it has already heard (src/alerts-view.js); nothing here is pushed.
//
// Reminders: "nobody has answered this yet" and "you owe them an answer". A waiting
// reminder closes itself when the answer lands; one you owe closes when you answer.

import { SOUNDS } from "./alert-sounds.js";
import { throwOutBlocked } from "./cleanup.js";
import { gather, addressOf } from "./desk.js";
import { getAccount, parseMessages } from "./inboxes.js";
import { approvalQueue } from "./members.js";
import { rawSetting, setSetting } from "./settings.js";
import { getOwner } from "./owner.js";

export const ALERT_TYPES = ["answered", "reminder", "urgent", "mail", "letter", "gate", "chat", "join"];
export const ALERT_DEFAULTS = {
  on: true, volume: 70, desktop: false,
  sounds: { answered: "sunrise", reminder: "lantern", urgent: "glow", mail: "dewdrop", letter: "pearl", gate: "claude-knock", chat: "glm-telemetry", join: "feather" },
  inboxes: {}, people: {},
};
const known = (s) => s === "none" || Object.hasOwn(SOUNDS, s);

/** Whatever was sent or stored, as a whole and valid set of choices. */
export function cleanAlerts(v) {
  const a = v && typeof v === "object" ? v : {};
  const map = (m) => Object.fromEntries(Object.entries(m && typeof m === "object" ? m : {}).map(([k, s]) => [k.trim().toLowerCase().slice(0, 200), s]).filter(([k, s]) => k && known(s)).slice(0, 100));
  const vol = Number(a.volume);
  return {
    on: a.on !== false,
    volume: Number.isFinite(vol) && a.volume !== null && a.volume !== undefined ? Math.max(0, Math.min(100, Math.round(vol))) : ALERT_DEFAULTS.volume,
    desktop: a.desktop === true,
    sounds: Object.fromEntries(ALERT_TYPES.map((t) => [t, a.sounds && known(a.sounds[t]) ? a.sounds[t] : ALERT_DEFAULTS.sounds[t]])),
    inboxes: map(a.inboxes), people: map(a.people),
  };
}
async function alertChoices(db) {
  let v = null;
  try { v = JSON.parse((await rawSetting(db, "alerts")) || "null"); } catch { /* unreadable: the defaults */ }
  return cleanAlerts(v);
}

// ---------- reminders ----------

export async function ensureReminders(db) {
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, account TEXT, peer TEXT, subject TEXT, message_id TEXT, created_at TEXT NOT NULL, due_at TEXT NOT NULL, looked_at TEXT, done_at TEXT, done_why TEXT)"
  ).run();
}
const when = (s) => { const t = Date.parse(s || ""); return Number.isFinite(t) ? new Date(t).toISOString() : ""; };
const addresses = (s) => String(s || "").split(",").map(addressOf).filter(Boolean);
/** A subject without its "Re:" and "Fwd:" - what stays the same along a thread. */
export const thread = (s) => String(s || "").replace(/^(\s*(re|fw|fwd|aw|sv)\s*(\[\d+\])?\s*:)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The letter that answers a waiting reminder: from one of them, later, in the same thread.
    An out-of-office says "Automatic reply: ..." and so does not count as an answer. */
export function answerTo(r, messages) {
  const who = addresses(r.peer), since = Date.parse(r.created_at), topic = thread(r.subject);
  return messages.find((m) => who.includes(addressOf(m.from)) && Date.parse(m.at || "") > since && thread(m.subject) === topic) || null;
}

export async function addReminder(db, b) {
  await ensureReminders(db);
  const kind = ["waiting", "owe", "note"].includes(b.kind) ? b.kind : "note";
  const due = when(b.due_at), peer = addresses(b.peer).join(", ").slice(0, 1000), subject = String(b.subject || "").trim().slice(0, 300);
  if (!due) return { ok: false, error: "When should AIME remind you?" };
  if (kind === "note" ? !subject : !peer) return { ok: false, error: kind === "note" ? "What should AIME remind you about?" : "Who is it about?" };
  // One reminder per person and thread: choosing again moves it.
  const open = kind === "note" ? [] : ((await db.prepare("SELECT id, subject FROM reminders WHERE done_at IS NULL AND kind = ? AND peer = ?").bind(kind, peer).all()).results || []);
  for (const o of open) if (thread(o.subject) === thread(subject)) await finish(db, o.id, "replaced");
  await db.prepare("INSERT INTO reminders (kind, account, peer, subject, message_id, created_at, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(kind, String(b.account || "").slice(0, 100), peer, subject, String(b.message_id || "").slice(0, 300), new Date().toISOString(), due).run();
  return { ok: true, due_at: due };
}
export async function openReminders(db) {
  await ensureReminders(db);
  return (await db.prepare("SELECT * FROM reminders WHERE done_at IS NULL ORDER BY due_at LIMIT 200").all()).results || [];
}
async function finish(db, id, why) {
  await db.prepare("UPDATE reminders SET done_at = ?, done_why = ? WHERE id = ? AND done_at IS NULL").bind(new Date().toISOString(), why, Number(id)).run();
}
/** A letter went out: what was owed to those people, in that thread, is answered. */
export async function letterSent(db, { account, to, subject, remind_at }) {
  const who = addresses(to);
  for (const r of await openReminders(db)) if (r.kind === "owe" && addresses(r.peer).some((p) => who.includes(p)) && thread(r.subject) === thread(subject)) await finish(db, r.id, "answered");
  return remind_at ? addReminder(db, { kind: "waiting", account, peer: to, subject, due_at: remind_at }) : null;
}

// Close the waiting ones whose answer is among these messages. One that has come due
// with no answer in sight gets a proper search of that mailbox first, at most hourly:
// the answer may be further down than the newest few.
async function settle(env, call, messages, now = Date.now()) {
  const open = await openReminders(env.DB);
  for (const r of open) {
    if (r.kind !== "waiting") continue;
    let hit = answerTo(r, messages);
    if (!hit && Date.parse(r.due_at) <= now && !(now - Date.parse(r.looked_at || "") < 3600000)) {
      const a = await getAccount(env.DB, r.account);
      if (a && a.enabled && a.server && a.find_tool) {
        for (const peer of addresses(r.peer)) {
          const f = await call({ server: a.server, tool: a.find_tool, args: { account: a.address, query: peer } }).catch(() => null);
          if (f && f.ok && (hit = answerTo(r, parseMessages(f.result)))) break;
        }
      }
      if (!hit) await env.DB.prepare("UPDATE reminders SET looked_at = ? WHERE id = ?").bind(new Date(now).toISOString(), r.id).run();
    }
    if (hit) { await finish(env.DB, r.id, "answered"); r.done_at = "now"; }
  }
  return open.filter((r) => !r.done_at);
}

// ---------- what is new ----------

// `depth` is how far to look: 0 only this server's own mailboxes, 1 the person's own
// mail too, 2 also the mailboxes behind an MCP server (each look there is logged).
export async function poll(env, call, depth = 0, gatherMail = gather) {
  const reach = (a) => a.kind === "crew" || (depth >= 1 && a.kind === "mail") || depth >= 2;
  const [{ messages: all, looked }, queue, owner] = await Promise.all([gatherMail(env, call, { limit: 15, only: reach }), approvalQueue(env.DB), getOwner(env.DB, env)]);
  const messages = await throwOutBlocked(env, call, all, addressOf);
  const open = await settle(env, call, messages);
  const mine = String(owner.email || "").toLowerCase();
  const { results: answered } = await env.DB.prepare("SELECT id, account, peer, subject FROM reminders WHERE done_why = 'answered' AND kind = 'waiting' AND done_at > ? ORDER BY done_at DESC LIMIT 20")
    .bind(new Date(Date.now() - 86400000).toISOString()).all();
  return {
    ok: true, looked: looked || [],
    mail: messages.filter((m) => m.incoming && !(m.crew && addressOf(m.from) === mine))
      .map((m) => ({ id: String(m.id), account: m.account, crew: !!m.crew, from: m.from, name: m.sender || "", addr: addressOf(m.from), subject: String(m.subject || "").slice(0, 200), at: m.at || "", unread: !!m.unread, urgent: m.rank === "urgent" })),
    gate: queue.people.map((p) => ({ addr: p.addr, name: p.name || "" })),
    answered: answered || [], reminders: open,
  };
}

// ---------- HTTP routes: /api/alerts and /api/reminders, for the owner ----------

export async function serveAlerts(request, env, url, call, page = "") {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const p = url.pathname, get = request.method === "GET", post = request.method === "POST";
  const body = () => request.json().catch(() => ({}));
  if (p === "/api/alerts" && get) return json({ ...(await alertChoices(env.DB)), known: Object.keys(SOUNDS) });
  if (p === "/api/alerts" && post) {
    const v = cleanAlerts(await body());
    await setSetting(env.DB, "alerts", JSON.stringify(v));
    return json({ ok: true, ...v });
  }
  if (p === "/api/alerts/poll" && get) return json({ ...(await poll(env, call, Number(url.searchParams.get("depth")) || 0)), page });
  const sound = /^\/api\/alerts\/sound\/([a-z-]+)$/.exec(p);
  if (sound && get) {
    if (!Object.hasOwn(SOUNDS, sound[1])) return json({ error: "no such sound" }, 404);
    return new Response(Uint8Array.from(atob(SOUNDS[sound[1]]), (c) => c.charCodeAt(0)), { headers: { "content-type": "audio/mpeg", "cache-control": "private, max-age=86400" } });
  }
  if (p === "/api/reminders" && get) return json(await openReminders(env.DB));
  if (p === "/api/reminders" && post) { const r = await addReminder(env.DB, await body()); return json(r, r.ok ? 200 : 400); }
  const one = /^\/api\/reminders\/(\d+)$/.exec(p);
  if (one && post) {
    const b = await body();
    await ensureReminders(env.DB);
    if (b.done) { await finish(env.DB, one[1], "done"); return json({ ok: true }); }
    const due = when(b.due_at);
    if (!due) return json({ ok: false, error: "When should AIME remind you?" }, 400);
    await env.DB.prepare("UPDATE reminders SET due_at = ?, looked_at = NULL WHERE id = ? AND done_at IS NULL").bind(due, Number(one[1])).run();
    return json({ ok: true, due_at: due });
  }
  return json({ error: "not found" }, 404);
}
