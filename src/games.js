// The Game Room in AIME Chat: tic-tac-toe and checkers. The app keeps the board and
// checks every move. AIME plays by rules written here, on this computer, with no model
// call. Claude, Codex and the owner's own models are asked for one move at a time.
// One move per request: the open window asks for the next one, so nothing runs unseen.
import { claudeReply } from "./chat-claude.js";
import { guests, parseModel, saveModel, removeModel } from "./guests.js";
import { START, moves, apply, isJump, moveName, diagram, bestMove } from "./checkers.js";

export const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const EMPTY = ".........";
const QUIET_LIMIT = 80; // checkers: this many moves with no capture or man moved is a draw
export const winner = (b) => { for (const [a, c, d] of LINES) if (b[a] !== "." && b[a] === b[c] && b[a] === b[d]) return b[a]; return null; };
export const open = (b) => [...b].map((c, i) => (c === "." ? i : -1)).filter((i) => i >= 0);
export const toMove = (b) => (open(b).length % 2 ? "X" : "O"); // X starts
const put = (b, i, m) => b.slice(0, i) + m + b.slice(i + 1);

// AIME's tic-tac-toe: win, block, centre, corner. One move in five is careless.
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
  take: ["I'll be taking that.", "Yoink.", "Were you using that piece?", "Off the board you go."],
  king: ["Crown me. 👑", "Long live me."],
  win: ["And that's the game. I'll try to be humble. 🎉", "Mine! Rematch?"],
  draw: ["A draw. We're too good for each other.", "Nobody wins, nobody cries. Again?"],
};
const pick = (list) => list[Math.floor(Math.random() * list.length)];

async function ensure(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS games (id INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL, x TEXT NOT NULL, o TEXT NOT NULL, status TEXT NOT NULL)").run();
  for (const col of ["kind TEXT", "turn TEXT", "quiet INTEGER"]) { try { await db.prepare("ALTER TABLE games ADD COLUMN " + col).run(); } catch (e) {} }
}
async function latest(db) {
  const g = await db.prepare("SELECT id, board, x, o, status, kind, turn, quiet FROM games ORDER BY id DESC LIMIT 1").first();
  if (!g) return null;
  g.kind = g.kind || "ttt";
  if (g.kind === "ttt") g.turn = toMove(g.board).toLowerCase();
  g.legal = g.status !== "playing" ? [] : g.kind === "ttt" ? open(g.board) : moves(g.board, g.turn);
  return g;
}

// Writes the move only if the board is still the one it was chosen for.
async function place(db, g, move) {
  let board, status, turn = g.turn === "x" ? "o" : "x", quiet = 0;
  if (g.kind === "ttt") {
    board = put(g.board, move, g.turn.toUpperCase());
    status = winner(board) ? g.turn : open(board).length ? "playing" : "draw";
  } else {
    board = apply(g.board, move);
    const man = g.board[move[0]] === "b" || g.board[move[0]] === "w";
    quiet = man || isJump(move) ? 0 : (g.quiet || 0) + 1;
    status = !moves(board, turn).length ? g.turn : quiet >= QUIET_LIMIT ? "draw" : "playing";
  }
  const r = await db.prepare("UPDATE games SET board = ?, status = ?, turn = ?, quiet = ? WHERE id = ? AND board = ?").bind(board, status, turn, quiet, g.id, g.board).run();
  if (!r.meta.changes) return null;
  const took = g.kind === "checkers" && isJump(move);
  const crowned = g.kind === "checkers" && board[move[move.length - 1]] !== g.board[move[0]];
  return { status, took, crowned };
}

// Asks a model for its move by number (checkers) or square (tic-tac-toe).
async function modelMove(ask, label, g) {
  const me = g.turn === "x" ? "X" : "O";
  let text, choose;
  if (g.kind === "ttt") {
    const rows = [0, 3, 6].map((r) => [0, 1, 2].map((c) => (g.board[r + c] === "." ? r + c + 1 : g.board[r + c])).join(" | ")).join("\n");
    text = `You are playing tic-tac-toe in the Game Room as ${me}. This is the real board; numbers are free squares:\n${rows}\nStart your answer with the number of your square, then one short line of table talk.`;
    choose = (n) => (g.legal.includes(n - 1) ? n - 1 : undefined);
  } else {
    const list = g.legal.map((m, i) => `${i + 1}) ${moveName(m)}`).join("\n");
    text = `You are playing checkers in the Game Room as ${g.turn === "x" ? "dark (b, B for kings), moving up the board" : "light (w, W for kings), moving down the board"}. This is the real board:\n${diagram(g.board)}\nYour legal moves:\n${list}\nStart your answer with the number of the move you choose, then one short line of table talk.`;
    choose = (n) => g.legal[n - 1];
  }
  for (let tries = 0; tries < 2; tries++) {
    const said = await ask(text);
    if (said.startsWith("(")) return { error: said.replace(/^\(|\)$/g, "") };
    const m = /\d+/.exec(said), move = m ? choose(Number(m[0])) : undefined;
    if (move !== undefined) return { move, talk: said.slice(m.index + m[0].length).replace(/^\W+/, "").trim() };
  }
  return { error: label + " did not name a legal move." };
}

/** /api/chat/game…, for the owner. `say(author, text)` posts table talk to the room. */
export async function serveGame(request, env, url, { owner, agents, say }) {
  const db = env.DB, p = url.pathname;
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  await ensure(db);
  let others = await guests(env);
  const roster = () => ["you", "aime", ...(agents.includes("claude") ? ["claude"] : []), ...others.map((x) => x.name)];
  const show = async (extra = {}) => json({ ok: true, game: await latest(db), players: roster(), models: others.filter((x) => x.added).map((x) => x.name), ...extra });
  if (request.method === "GET" && p === "/api/chat/game") return show();
  if (request.method !== "POST") return json({ error: "not found" }, 404);
  const b = await request.json().catch(() => ({}));
  if (p === "/api/chat/game/model") {
    const m = parseModel(b, owner.handle);
    if (m.error) return json({ ok: false, error: m.error }, 400);
    await saveModel(db, m);
    others = await guests(env);
    return show();
  }
  if (p === "/api/chat/game/model/remove") {
    await removeModel(db, b.name);
    others = await guests(env);
    return show();
  }
  if (p === "/api/chat/game/new") {
    if (!roster().includes(b.x) || !roster().includes(b.o)) return json({ ok: false, error: "Pick who plays." }, 400);
    const kind = b.kind === "checkers" ? "checkers" : "ttt";
    await db.prepare("INSERT INTO games (board, x, o, status, kind, turn, quiet) VALUES (?, ?, ?, 'playing', ?, 'x', 0)").bind(kind === "ttt" ? EMPTY : START, b.x, b.o, kind).run();
    return show();
  }
  const g = await latest(db);
  if (!g || g.status !== "playing") return show();
  const who = g[g.turn];
  if (p === "/api/chat/game/move") {
    const move = g.kind === "ttt" ? g.legal.find((i) => i === Number(b.square)) : g.legal.find((m) => JSON.stringify(m) === JSON.stringify(b.path));
    if (who !== "you" || move === undefined) return json({ ok: false, error: "That move isn't open." }, 400);
    await place(db, g, move);
    return show();
  }
  if (p === "/api/chat/game/step" && who !== "you") {
    if (who === "aime") {
      const done = await place(db, g, g.kind === "ttt" ? aimeMove(g.board) : bestMove(g.board, g.turn));
      if (done) {
        // Checkers is long: she speaks up when something happens, not every move.
        const about = done.status === "draw" ? "draw" : done.status !== "playing" ? "win" : done.crowned ? "king" : done.took ? "take" : g.kind === "ttt" ? "move" : "";
        if (about) await say("aime", pick(AIME_SAYS[about]));
      }
      return show();
    }
    const guest = others.find((x) => x.name === who);
    if (who !== "claude" && !guest) return show({ ok: false, error: who + " is no longer here." });
    const ask = guest ? guest.ask : (c) => claudeReply(env, owner, [{ author: "game", body: c, kind: "msg" }]);
    const m = await modelMove(ask, guest ? guest.label : "Claude", g);
    if (m.error) return show({ ok: false, error: m.error });
    const done = await place(db, g, m.move);
    if (done && m.talk && (g.kind === "ttt" || done.took || done.crowned || done.status !== "playing")) await say(who, m.talk);
    return show();
  }
  return show();
}
