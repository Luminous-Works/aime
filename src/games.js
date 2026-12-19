// The Game Room in AIME Chat: tic-tac-toe for now. The app keeps the board and checks
// every move. AIME plays by the rules written here, on this computer, with no model call.
// Claude plays through claudeReply (the owner's Claude Code or key). Any other model the
// owner adds (Qwen, GLM, a local one) plays through its OpenAI-style address.
// One move per request: the open window asks for the next one, so nothing runs unseen.
import { claudeReply } from "./chat-claude.js";
import { askHub } from "./mailhub.js";

export const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const EMPTY = ".........";
export const winner = (b) => { for (const [a, c, d] of LINES) if (b[a] !== "." && b[a] === b[c] && b[a] === b[d]) return b[a]; return null; };
export const open = (b) => [...b].map((c, i) => (c === "." ? i : -1)).filter((i) => i >= 0);
export const toMove = (b) => (open(b).length % 2 ? "X" : "O"); // X starts
const put = (b, i, m) => b.slice(0, i) + m + b.slice(i + 1);

// AIME's own play: win, block, centre, corner. One move in five is careless, so she can be beaten.
export function aimeMove(b, rnd = Math.random) {
  const me = toMove(b), them = me === "X" ? "O" : "X", free = open(b);
  const any = (list) => list[Math.floor(rnd() * list.length)];
  if (rnd() < 0.2) return any(free);
  for (const mark of [me, them]) { const hit = free.find((i) => winner(put(b, i, mark)) === mark); if (hit !== undefined) return hit; }
  if (free.includes(4)) return 4;
  const corners = [0, 2, 6, 8].filter((i) => free.includes(i));
  return any(corners.length ? corners : free);
}
const AIME_SAYS = {
  move: ["Your turn.", "I saw that coming.", "Bold. Let's see.", "I'll just put this here.", "Thinking two moves ahead. Maybe.", "That square had my name on it."],
  win: ["Three in a row. I'll try to be humble.", "Mine! Rematch?", "And that's the game. 🎉"],
  draw: ["A draw. We're too good for each other.", "Nobody wins, nobody cries. Again?"],
};

async function ensure(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS games (id INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL, x TEXT NOT NULL, o TEXT NOT NULL, status TEXT NOT NULL)").run();
}
const latest = (db) => db.prepare("SELECT id, board, x, o, status FROM games ORDER BY id DESC LIMIT 1").first();

// Writes the move only if the board is still the one it was chosen for.
async function place(db, g, i) {
  const mark = toMove(g.board), board = put(g.board, i, mark);
  const status = winner(board) ? mark.toLowerCase() : open(board).length ? "playing" : "draw";
  const r = await db.prepare("UPDATE games SET board = ?, status = ? WHERE id = ? AND board = ?").bind(board, status, g.id, g.board).run();
  return r.meta.changes ? status : null;
}

// The owner's own models. A key stays in this computer's database and is never sent back.
const RESERVED = ["you", "aime", "claude", "codex", "room"];
export function parseModel(b, handle = "") {
  const name = String(b.name || "").trim().toLowerCase(), model = String(b.model || "").trim().slice(0, 100), key = String(b.key || "").trim().slice(0, 400);
  if (!/^[a-z][a-z0-9-]{1,15}$/.test(name) || RESERVED.includes(name) || name === handle) return { error: "Give it a short name of its own, letters and numbers." };
  let u; try { u = new URL(String(b.url || "").trim()); } catch { return { error: "That address isn't a web address." }; }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !local) return { error: "The address needs https, unless the model runs on this computer." };
  if (!model) return { error: "Which model? Type its id." };
  const url = u.href.replace(/\/+$/, "");
  return { name, model, key, url: url.endsWith("/chat/completions") ? url : url + "/chat/completions" };
}

async function askModel(m, content) {
  try {
    const r = await fetch(m.url, { method: "POST", headers: { "content-type": "application/json", ...(m.key ? { authorization: "Bearer " + m.key } : {}) }, body: JSON.stringify({ model: m.model, messages: [{ role: "user", content }] }), signal: AbortSignal.timeout(60000) });
    if (!r.ok) return "(" + m.name + " answered " + r.status + ". Check its address, model id and key.)";
    const j = await r.json();
    return String(j?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim() || "(" + m.name + " sent back nothing.)";
  } catch (e) {
    return "(I could not reach " + m.name + ".)";
  }
}

async function codexReply(env, prompt) {
  const r = await askHub(env, "/codex", { prompt }, 65000);
  return r && r.ok && r.text ? r.text : "(Codex: " + ((r && r.error) || "no answer") + ")";
}

async function modelMove(ask_, name, g) {
  const me = toMove(g.board), free = open(g.board).map((i) => i + 1);
  const rows = [0, 3, 6].map((r) => [0, 1, 2].map((c) => (g.board[r + c] === "." ? r + c + 1 : g.board[r + c])).join(" | ")).join("\n");
  const ask = `You are playing tic-tac-toe in the Game Room as ${me}. This is the real board; numbers are free squares:\n${rows}\nStart your answer with the number of your square, then one short line of table talk.`;
  for (let tries = 0; tries < 2; tries++) {
    const said = await ask_(ask);
    if (said.startsWith("(")) return { error: said.replace(/^\(|\)$/g, "") };
    const n = (said.match(/[1-9]/g) || []).map(Number).find((x) => free.includes(x));
    if (n) return { square: n - 1, talk: said.replace(new RegExp("^\\D*" + n + "\\W*"), "").trim() };
  }
  return { error: name + " did not name a free square." };
}

/** /api/chat/game…, for the owner. `say(author, text)` posts table talk to the room. */
export async function serveGame(request, env, url, { owner, agents, say }) {
  const db = env.DB, p = url.pathname;
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  await ensure(db);
  await db.prepare("CREATE TABLE IF NOT EXISTS game_models (name TEXT PRIMARY KEY, url TEXT NOT NULL, model TEXT NOT NULL, key TEXT)").run();
  const mine = async () => (await db.prepare("SELECT name, url, model, key FROM game_models ORDER BY name").all()).results || [];
  let added = await mine();
  // Codex gets a seat only where this computer's helper says it is installed.
  const codex = Boolean((await askHub(env, "/codex/has", {}, 3000))?.has);
  const roster = () => ["you", "aime", ...(agents.includes("claude") ? ["claude"] : []), ...(codex ? ["codex"] : []), ...added.map((m) => m.name)];
  const show = async (extra = {}) => json({ ok: true, game: await latest(db), players: roster(), models: added.map((m) => m.name), ...extra });
  if (request.method === "GET" && p === "/api/chat/game") return show();
  if (request.method !== "POST") return json({ error: "not found" }, 404);
  const b = await request.json().catch(() => ({}));
  if (p === "/api/chat/game/model") {
    const m = parseModel(b, owner.handle);
    if (m.error) return json({ ok: false, error: m.error }, 400);
    await db.prepare("INSERT OR REPLACE INTO game_models (name, url, model, key) VALUES (?, ?, ?, ?)").bind(m.name, m.url, m.model, m.key).run();
    added = await mine();
    return show();
  }
  if (p === "/api/chat/game/model/remove") {
    await db.prepare("DELETE FROM game_models WHERE name = ?").bind(String(b.name || "")).run();
    added = await mine();
    return show();
  }
  if (p === "/api/chat/game/new") {
    if (!roster().includes(b.x) || !roster().includes(b.o)) return json({ ok: false, error: "Pick who plays." }, 400);
    await db.prepare("INSERT INTO games (board, x, o, status) VALUES (?, ?, ?, 'playing')").bind(EMPTY, b.x, b.o).run();
    return show();
  }
  const g = await latest(db);
  if (!g || g.status !== "playing") return show();
  const who = toMove(g.board) === "X" ? g.x : g.o;
  if (p === "/api/chat/game/move") {
    const i = Number(b.square);
    if (who !== "you" || !open(g.board).includes(i)) return json({ ok: false, error: "That move isn't open." }, 400);
    await place(db, g, i);
    return show();
  }
  if (p === "/api/chat/game/step" && who !== "you") {
    if (who === "aime") {
      const status = await place(db, g, aimeMove(g.board));
      if (status) {
        const lines = AIME_SAYS[status === "playing" ? "move" : status === "draw" ? "draw" : "win"];
        await say("aime", lines[Math.floor(Math.random() * lines.length)]);
      }
      return show();
    }
    const theirs = added.find((x) => x.name === who);
    if (who !== "claude" && !(who === "codex" && codex) && !theirs) return show({ ok: false, error: who + " is no longer here." });
    const ask = theirs ? (c) => askModel(theirs, c) : who === "codex" ? (c) => codexReply(env, c) : (c) => claudeReply(env, owner, [{ author: "game", body: c, kind: "msg" }]);
    const m = await modelMove(ask, theirs ? who : who === "codex" ? "Codex" : "Claude", g);
    if (m.error) return show({ ok: false, error: m.error });
    if ((await place(db, g, m.square)) && m.talk) await say(who, m.talk);
    return show();
  }
  return show();
}
