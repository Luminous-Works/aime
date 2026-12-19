import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { serveChat } from "../src/chat.js";
import { aimeMove, winner } from "../src/games.js";

function d1() {
  const db = new DatabaseSync(":memory:");
  const wrap = (sql, args = []) => ({
    bind: (...a) => wrap(sql, a),
    run: async () => ({ meta: db.prepare(sql).run(...args) }),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  });
  return { prepare: (sql) => wrap(sql), raw: db };
}

test("AIME takes a win, else blocks, with no model", () => {
  assert.equal(aimeMove("XX.OO....", () => 0.9), 2);
  assert.equal(aimeMove("XX..O....", () => 0.9), 2);
  assert.equal(winner("XXXOO...."), "X");
});

test("the Game Room keeps the board, is the owner's alone, and plays AIME against herself to an end", async () => {
  const env = { DB: d1() };
  const hit = async (path, body, who = { role: "owner" }) => {
    const u = new URL("http://localhost/api/chat/game" + path);
    const r = await serveChat(new Request(u, body ? { method: "POST", body: JSON.stringify(body) } : {}), env, u, who, { waitUntil() {} }, ["claude"]);
    return { status: r.status, ...(await r.json()) };
  };
  assert.equal((await hit("", null, { role: "agent", name: "claude" })).status, 404);
  await hit("/new", { x: "you", o: "aime" });
  assert.equal((await hit("/move", { square: 4 })).game.board, "....X....");
  assert.equal((await hit("/move", { square: 0 })).status, 400); // not your turn
  await hit("/new", { x: "aime", o: "aime" });
  let g;
  for (let i = 0; i < 9; i++) g = (await hit("/step", {})).game;
  assert.notEqual(g.status, "playing");
  assert.ok(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat WHERE author = 'aime' AND kind = 'game'").get().n >= 5);
});

test("a model the owner adds gets a seat, moves through its own address, and its key never comes back", async () => {
  const env = { DB: d1() }, asked = [];
  const server = http.createServer((q, r) => { let s = ""; q.on("data", (d) => (s += d)); q.on("end", () => { asked.push({ url: q.url, auth: q.headers.authorization, body: JSON.parse(s) }); r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ choices: [{ message: { content: "<think>7?</think>5 - centre is mine" } }] })); }); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const hit = async (path, body) => { const u = new URL("http://localhost/api/chat/game" + path); return (await serveChat(new Request(u, { method: "POST", body: JSON.stringify(body) }), env, u, { role: "owner" }, { waitUntil() {} }, [])).json(); };
  assert.equal((await hit("/model", { name: "aime", url: "https://x.example/v1", model: "m" })).ok, false);
  assert.equal((await hit("/model", { name: "qwen", url: "http://far.example/v1", model: "m" })).ok, false);
  const added = await hit("/model", { name: "Qwen", url: `http://127.0.0.1:${server.address().port}/v1/`, model: "qwen3", key: "test-key" });
  assert.ok(added.players.includes("qwen") && !JSON.stringify(added).includes("test-key"));
  await hit("/new", { x: "qwen", o: "you" });
  const g = (await hit("/step", {})).game;
  server.close();
  assert.equal(g.board, "....X....");
  assert.deepEqual([asked[0].url, asked[0].auth, asked[0].body.model], ["/v1/chat/completions", "Bearer test-key", "qwen3"]);
});

test("only the model's name is read from the owner's Codex settings", async () => {
  const { ownersModel } = await import("../scripts/codex.mjs");
  const f = join(mkdtempSync(join(tmpdir(), "aime-test-")), "config.toml");
  writeFileSync(f, 'model = "gpt-x.1"\n[other]\nmodel = "nope"\n');
  assert.equal(ownersModel(f), "gpt-x.1");
});

test("checkers in the Game Room, and an added model answers in the chat when tagged", async () => {
  const env = { DB: d1() }, work = [];
  const server = http.createServer((q, r) => { q.on("data", () => {}); q.on("end", () => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ choices: [{ message: { content: "1 - let's go" } }] })); }); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const hit = async (path, body) => { const u = new URL("http://localhost/api/chat/" + path); return (await serveChat(new Request(u, body ? { method: "POST", body: JSON.stringify(body) } : {}), env, u, { role: "owner" }, { waitUntil: (p) => work.push(p) }, [])).json(); };
  await hit("game/model", { name: "qwen", url: `http://127.0.0.1:${server.address().port}/v1`, model: "q" });
  const made = (await hit("game/new", { kind: "checkers", x: "qwen", o: "you" })).game;
  assert.equal(made.kind, "checkers");
  const moved = (await hit("game/step", {})).game;
  assert.equal(moved.turn, "o");
  assert.notEqual(moved.board, made.board);
  assert.equal((await hit("game/move", { path: moved.legal[0] })).game.turn, "x");
  await hit("post", { body: "@qwen say hi" });
  await Promise.all(work);
  server.close();
  const rows = env.DB.raw.prepare("SELECT author, body FROM chat WHERE kind = 'msg' ORDER BY id").all();
  assert.deepEqual(rows.map((r) => r.author).slice(-2), [rows[rows.length - 2].author, "qwen"]);
  assert.ok(!rows.some((r) => r.author === "aime"));
  assert.ok((await hit("poll?since=0")).presence.some((p) => p.name === "qwen" && p.online));
});
