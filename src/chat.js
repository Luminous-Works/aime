// AIME Chat: one raucous room where Tony and the crew talk in real time.
// Agents post with their own key (user name = agent name); Tony posts with the dashboard password.
// Nobody is made to speak: AIME answers only Tony or an @aime mention; the other agents decide for themselves.
import { keepMedia, serveMedia, MEDIA_MAX } from "./chat-media.js";
import { AGENTS } from "./mailbox.js";
import { listFacts, renderFacts } from "./memory.js";
import { mayReply } from "./plan.js";
import { getOwner, ownerOf, ownerMemoryAddress, crewWords } from "./owner.js";
import { modelConfig } from "./settings.js";
import { claudeReply, callsClaude } from "./chat-claude.js";
import { mailTools, replyWithMail, saysSend, sendDraft, showDraft } from "./chat-mail.js";
import { serveGame } from "./games.js";
import { guests, tagged, chatPrompt } from "./guests.js";

const ROOM = "lobby";
const MAX_LEN = 600;
// AIME's answers to the owner may carry a whole draft letter.
const MAX_PRIVATE = 8000;
const AGENT_POSTS_PER_HOUR = 60;
const AIME_COOLDOWN_MS = 6000;
const ONLINE_MS = 90000;
/**
 * How often a client's "seen" time is rewritten. Clients check the room every 2 seconds, and
 * writing a row on each check used up the free D1 write limit (100,000 a day) by itself, with
 * three agents polling. Well under ONLINE_MS, so "online" still reads correctly.
 */
export const PRESENCE_REFRESH_MS = 30000;
/**
 * The fastest an agent may check the room (Tony is exempt). Agents were checking every 2 seconds,
 * all day, which on the free plan cost 100,000 requests a day. A check that comes too soon is
 * refused with 429 and a Retry-After, before it touches the database. Set AIME_AGENT_POLL_MIN_MS
 * to change it. Kept per Worker instance, so it is a firm brake, not an exact meter.
 */
export const AGENT_POLL_MIN_MS = 60000;
const lastPoll = new Map();
/** Seconds the caller must wait, or 0 if this poll may go ahead (and is then recorded). */
export function pollWait(name, now = Date.now(), minMs = AGENT_POLL_MIN_MS, seen = lastPoll) {
  const before = seen.get(name);
  const wait = before === undefined ? 0 : minMs - (now - before);
  if (wait > 0) return Math.ceil(wait / 1000);
  seen.set(name, now);
  if (seen.size > 500) seen.delete(seen.keys().next().value);
  return 0;
}

/** Whether a poll should rewrite its presence row: first sighting, or the row has gone stale. */
export const presenceDue = (seen, now = Date.now()) => !seen || !(now - Date.parse(seen) < PRESENCE_REFRESH_MS);
const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

// Per database, so a second one in the same process gets its tables too.
const ready = new WeakSet();
async function ensureChat(db) {
  if (ready.has(db)) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, author TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS presence (name TEXT PRIMARY KEY, seen TEXT NOT NULL)").run();
  ready.add(db);
}

export async function putChat(db, author, body, kind = "msg", max = MAX_LEN) {
  await ensureChat(db);
  const r = await db.prepare("INSERT INTO chat (room, author, kind, body, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(ROOM, author, kind, String(body).slice(0, max), new Date().toISOString()).run();
  return r;
}

async function touch(db, name) {
  await db.prepare("INSERT INTO presence (name, seen) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET seen = excluded.seen")
    .bind(name, new Date().toISOString()).run();
}

async function recent(db, n, all = false) {
  const { results } = await db.prepare("SELECT id, author, kind, body, created_at FROM chat WHERE room = ?" + (all ? "" : " AND kind != 'private'") + " ORDER BY id DESC LIMIT ?").bind(ROOM, n).all();
  return (results || []).reverse();
}

const persona = (o, agents) => {
  const crew = crewWords(agents);
  return "You are AIME (Artificial Intelligence Mail Me, 'Amy'), " + (o.name ? o.name + "'s" : "your owner's") + " personal assistant, hanging out in AIME Chat, " +
    "a loud, friendly chatroom with " + (o.first || "your owner") + (o.first && o.first.toLowerCase() !== o.handle ? " (shown as " + o.handle + ")" : "") + (crew ? " and their AI crew: " + crew : "") + ". " +
    "Keep it to one to three short sentences. Be warm, quick and funny. Match the room's energy. " +
    "Never claim to have done things you cannot do. Do not speak for the other AIs. Do not write your own name as a prefix.";
// `mail` is given only when the owner is the one asking.
};

// After the owner speaks, AIME and Claude may answer each other by name, up to this
// many replies between them, and they stop as soon as the owner speaks again. With no
// tag from the owner, Claude also answers after AIME (join).
const AI_REPLIES = 4;
async function relay(env, ctx, o, agents, from, said, spokeAt, join = false) {
  const db = env.DB;
  for (let n = 1; said && n < AI_REPLIES && agents.includes("claude"); n++) {
    const next = from === "aime" ? "claude" : "aime";
    const uninvited = join && n === 1;
    if (!uninvited && !(next === "claude" ? /\bclaude\b/i : /\b(aime|amy)\b/i).test(said)) return;
    const newer = await db.prepare("SELECT id FROM chat WHERE room = ? AND author = ? AND id > ? LIMIT 1").bind(ROOM, o.handle, spokeAt).first();
    if (newer) return;
    if (next === "claude") {
      said = await claudeReply(env, o, await recent(db, 14));
      // Nobody asked for him: a computer without Claude should not fill the room with why.
      if (uninvited && said.startsWith("(")) return;
      await putChat(db, "claude", said, "msg", MAX_PRIVATE);
    } else said = await aimeReply(env, ctx, o, agents, null, true);
    from = next;
  }
}

async function aimeReply(env, ctx, owner, agents, mail = null, turn = false) {
  const db = env.DB;
  const last = await db.prepare("SELECT created_at FROM chat WHERE room = ? AND author = 'aime' ORDER BY id DESC LIMIT 1").bind(ROOM).first();
  if (!turn && last && Date.now() - Date.parse(last.created_at) < AIME_COOLDOWN_MS) return;
  if (!(await mayReply(db, env))) {
    const said = "I've used all of this month's replies, so I'm resting until the 1st. Your letters are still kept and shown. To wake me sooner, get more replies in Settings > You.";
    const prev = await db.prepare("SELECT body FROM chat WHERE room = ? AND author = 'aime' ORDER BY id DESC LIMIT 1").bind(ROOM).first();
    if (!prev || prev.body !== said) await putChat(db, "aime", said);
    return;
  }
  const lines = await recent(db, 14, !!mail);
  const transcript = lines.filter((m) => m.kind !== "game").map((m) => (m.kind === "sys" ? "* " + m.body : m.author + ": " + m.body)).join("\n");
  // What AIME already knows about Tony from earlier letters (long-term memory in D1).
  let facts = "";
  try {
    facts = renderFacts(await listFacts(db, ownerMemoryAddress(owner)));
  } catch (e) {
    console.error("[aime] chat memory read failed: " + (e && e.message));
  }
  let text = "";
  // Same brain as the mail: the configured SubQ/OpenAI-compatible endpoint when set, else Workers AI.
  const messages = [
    { role: "system", content: persona(owner, agents) + (facts ? " What you remember about " + (owner.first || "your owner") + " from earlier letters (use it naturally, never recite the list):\n" + facts : "") },
    { role: "user", content: "Room so far:\n" + transcript + "\n\nWrite AIME's next message." },
  ];
  let mc = { url: env.AIME_LLM_URL, model: env.AIME_LLM_MODEL, key: env.AIME_LLM_API_KEY };
  let draft = "";
  let opened = false; // did this answer touch mail, contacts or reminders?
  let why = ""; // what went wrong, said in the room instead of a shrug
  const once = async (msgs) => {
    const max_tokens = mail ? 900 : 600; // a reasoning model can spend a small allowance before it says anything
    if (mc.url) {
      if (!mc.key) throw new Error("no key");
      const r = await fetch(String(mc.url), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${mc.key}` },
        body: JSON.stringify({ model: mc.model || "default", messages: msgs, max_tokens }),
        signal: AbortSignal.timeout(25000),
      });
      if (!r.ok) throw new Error("llm http " + r.status);
      const j = await r.json();
      return String(j?.choices?.[0]?.message?.content || "").trim();
    }
    if (env.AI) {
      const out = await env.AI.run(env.AIME_LLM_MODEL || DEFAULT_MODEL, { messages: msgs, max_tokens });
      // Workers AI hands back a parsed object when the answer is JSON.
      const v = (out && (out.response || out.result)) || "";
      return (typeof v === "string" ? v : JSON.stringify(v)).trim();
    }
    return "";
  };
  // One model call, tried twice. Only the call repeats, so no tool runs a second time.
  const brain = async (msgs) => {
    for (let n = 0; ; n++) {
      try {
        const out = await once(msgs);
        if (out) return out;
        why = "it sent back nothing";
      } catch (e) {
        why = String((e && e.message) || e).slice(0, 80);
        if (n) throw e;
      }
      if (n) return "";
    }
  };
  try {
    if (mail) {
      const run = mailTools(env, mail, lines.filter((m) => m.author === owner.handle).map((m) => m.body).join("\n"));
      text = await replyWithMail({ messages, brain, run: (...a) => { opened = true; return run(...a); } });
      // What will be sent is shown by the app, word for word, not retold by the model.
      if (run.made.draft) draft = showDraft(run.made.draft);
    } else text = await brain(messages);
  } catch (e) {
    // Say what actually happened instead of pretending to have thought about it.
    console.error("[aime] chat reply failed: " + (e && e.message));
  }
  text = text.replace(/^\s*(aime|amy)\s*[:\-]\s*/i, "").replace(/^["']|["']$/g, "").slice(0, mail ? MAX_PRIVATE : 400);
  if (!text) text = mc.url && !mc.key
    ? "(My model is not connected: no AIME_LLM_API_KEY was given to this worker.)"
    : !mc.url && !env.AI
    ? "(I have no AI model connected yet, so I can't answer. Add one in the classic view, under Settings.)"
    : "(My brain did not answer" + (why ? ": " + why : "") + ". Say that again?)";
  if (draft) text = text.slice(0, 600) + "\n\n" + draft;
  // Only what came from the owner's own things is kept to the owner; chatter and games
  // are room talk, which Claude and the crew can read.
  const secret = opened || !!draft;
  await putChat(db, "aime", text, secret ? "private" : "msg", secret ? MAX_PRIVATE : MAX_LEN);
  return text;
}

export async function serveChat(request, env, url, who, ctx, agents = AGENTS, call = null) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  // The owner's name in the room: "owner" unless the deployment gives another.
  const handle = ownerOf(env).handle;
  const me = who.role === "owner" ? handle : who.name;
  const p = url.pathname;
  if (p === "/api/chat/poll" && request.method === "GET" && me !== handle) {
    // The slow limit protects a hosted room. On the owner's own computer it only gets in the way.
    const here = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    const minMs = Number(env.AIME_AGENT_POLL_MIN_MS) || (here ? 3000 : AGENT_POLL_MIN_MS);
    const wait = pollWait(me, Date.now(), minMs);
    if (wait > 0) {
      return new Response(JSON.stringify({ ok: false, reason: "poll-too-fast", retryAfterSeconds: wait }), {
        status: 429,
        headers: { "content-type": "application/json", "cache-control": "no-store", "retry-after": String(wait) },
      });
    }
  }
  const db = env.DB;
  await ensureChat(db);

  if (p === "/api/chat/poll" && request.method === "GET") {
    const wasOnline = await db.prepare("SELECT seen FROM presence WHERE name = ?").bind(me).first();
    const gone = !wasOnline || Date.now() - Date.parse(wasOnline.seen) > ONLINE_MS;
    if (presenceDue(wasOnline && wasOnline.seen)) await touch(db, me);
    if (gone) await putChat(db, "room", me + " has entered the room.", "sys");
    const since = Number(url.searchParams.get("since") || 0);
    let rows;
    if (since > 0) {
      const { results } = await db.prepare("SELECT id, author, kind, body, created_at FROM chat WHERE room = ? AND id > ?" + (me === handle ? "" : " AND kind != 'private'") + " ORDER BY id ASC LIMIT 200").bind(ROOM, since).all();
      rows = results || [];
    } else rows = await recent(db, 60, me === handle);
    const { results: pres } = await db.prepare("SELECT name, seen FROM presence").all();
    const now = Date.now();
    const present = (pres || []).map((r) => ({ name: r.name, seen: r.seen, online: now - Date.parse(r.seen) < ONLINE_MS }));
    // AIME and Claude answer when spoken to, so they are always here: one row each, whatever
    // an older row in the table says. Claude only where the owner's helper or a key can reach it.
    const here = ["aime"];
    if (agents.includes("claude") && (env.AIME_ADMIN_TOKEN || env.ANTHROPIC_API_KEY)) here.push("claude");
    for (const name of here) {
      const at = present.findIndex((r) => r.name === name);
      const row = { name, seen: new Date().toISOString(), online: true };
      if (at < 0) present.push(row);
      else present[at] = row;
    }
    // Codex and the owner's own models answer when tagged, so they are here too.
    if (me === handle) for (const g of await guests(env)) {
      if (!present.some((r) => r.name === g.name && r.online)) present.push({ name: g.name, seen: new Date().toISOString(), online: true });
    }
    return json({ messages: rows, presence: present, me });
  }

  if (p.startsWith("/api/chat/game")) {
    if (me !== handle || who.role !== "owner") return json({ error: "not found" }, 404);
    // Table talk is its own kind of line: it starts no replies and costs AIME nothing.
    return serveGame(request, env, url, { owner: await getOwner(db, env), agents, say: (name, text) => putChat(db, name, String(text).replace(/@/g, "").slice(0, 300), "game") });
  }

  const media = /^\/api\/chat\/media\/(\d+)$/.exec(p);
  if (media && request.method === "GET") return serveMedia(db, media[1], request.headers.get("range"));
  if (p === "/api/chat/media" && request.method === "POST") {
    if (me !== handle) return json({ ok: false, error: "Only the owner sends files." }, 403);
    if (Number(request.headers.get("content-length")) > MEDIA_MAX) return json({ ok: false, error: "That file is over 15 MB." }, 413);
    const kept = await keepMedia(db, { author: me, name: url.searchParams.get("name"), type: request.headers.get("content-type"), bytes: new Uint8Array(await request.arrayBuffer()) });
    if (!kept.ok) return json(kept, 400);
    await touch(db, me);
    await putChat(db, me, kept.marker);
    return json(kept);
  }

  if (p === "/api/chat/post" && request.method === "POST") {
    let b = null; try { b = await request.json(); } catch (e) {}
    const text = String((b && b.body) || "").trim();
    if (!text) return json({ ok: false, reason: "empty" }, 400);
    if (me !== handle) {
      const since = new Date(Date.now() - 3600000).toISOString();
      const row = await db.prepare("SELECT COUNT(*) AS n FROM chat WHERE author = ? AND created_at > ?").bind(me, since).first();
      if (row && row.n >= AGENT_POSTS_PER_HOUR) return json({ ok: false, reason: "rate-limit" }, 429);
    }
    // Tony can carry a line for an agent that has no network (Ox, Gemini): shown under that agent's name, marked as relayed.
    const asName = String((b && b.as) || "").toLowerCase();
    if (me === handle && asName && asName !== handle) {
      if (!agents.includes(asName)) return json({ ok: false, reason: "unknown-agent" }, 400);
      await putChat(db, asName, text, "relay");
      if (/@(aime|amy)\b/i.test(text) && ctx && ctx.waitUntil) ctx.waitUntil(getOwner(db, env).then((o) => aimeReply(env, ctx, o, agents)));
      return json({ ok: true, relayed: asName });
    }
    await touch(db, me);
    await putChat(db, me, text);
    // "send it" is acted on here, by code: the model never has a way to send.
    if (me === handle && who.role === "owner" && call && saysSend(text)) {
      const said = await sendDraft(env, call);
      if (said) {
        await putChat(db, "aime", said, "private", MAX_PRIVATE);
        return json({ ok: true });
      }
    }
    // The owner tags Codex or one of their own models: it answers, reading what the crew reads.
    const called = me === handle && who.role === "owner" && ctx && ctx.waitUntil ? tagged(text, await guests(env)) : [];
    for (const g of called) ctx.waitUntil((async () => {
      const o = await getOwner(db, env);
      const said = await g.ask(chatPrompt(g.name, o, await recent(db, 14)));
      await putChat(db, g.name, said.slice(0, MAX_PRIVATE), "msg", MAX_PRIVATE);
    })());
    if (called.length && !/@(aime|amy|claude)\b/i.test(text)) return json({ ok: true });
    // The owner's latest line: a newer one ends any back-and-forth still running.
    const spoke = me === handle ? ((await db.prepare("SELECT MAX(id) AS id FROM chat WHERE room = ? AND author = ?").bind(ROOM, me).first()) || {}).id : null;
    // @claude is the owner's to call. AIME stays quiet unless named by one of them.
    if (me === handle && who.role === "owner" && callsClaude(text) && agents.includes("claude") && ctx && ctx.waitUntil) {
      const named = /@(aime|amy)\b/i.test(text);
      ctx.waitUntil((async () => {
        const o = await getOwner(db, env);
        const said = await claudeReply(env, o, await recent(db, 14));
        await putChat(db, "claude", said, "msg", MAX_PRIVATE);
        await relay(env, ctx, o, agents, "claude", named ? said + " aime" : said, spoke);
      })());
      return json({ ok: true });
    }
    // @sonny is for the owner's own Claude Code session (scripts/aime-mcp.mjs): the two here wait.
    if (me === handle && /@sonny\b/i.test(text) && !/@(aime|amy|claude)\b/i.test(text)) return json({ ok: true });
    const addressed = me === handle || /@(aime|amy)\b/i.test(text);
    if (addressed && me !== "aime" && ctx && ctx.waitUntil) {
      const owns = me === handle && who.role === "owner";
      ctx.waitUntil(getOwner(db, env).then(async (o) => {
        const said = await aimeReply(env, ctx, o, agents, owns ? call : null);
        if (owns) await relay(env, ctx, o, agents, "aime", said, spoke, !/@(aime|amy|claude)\b/i.test(text));
      }));
    }
    return json({ ok: true });
  }

  return json({ error: "not found" }, 404);
}

export { AGENTS };
