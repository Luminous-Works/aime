// The owner's other models (Codex, Qwen, GLM, a local one…): who they are and how to
// ask each one something. They sit in AIME Chat and in the Game Room.
import { askHub } from "./mailhub.js";

const RESERVED = ["you", "aime", "amy", "claude", "codex", "sonny", "room"];
const ensure = (db) => db.prepare("CREATE TABLE IF NOT EXISTS game_models (name TEXT PRIMARY KEY, url TEXT NOT NULL, model TEXT NOT NULL, key TEXT)").run();
const rows = async (db) => { await ensure(db); return (await db.prepare("SELECT name, url, model, key FROM game_models ORDER BY name").all()).results || []; };

// A key stays in this computer's database and is never sent back to the page.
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
export async function saveModel(db, m) {
  await ensure(db);
  await db.prepare("INSERT OR REPLACE INTO game_models (name, url, model, key) VALUES (?, ?, ?, ?)").bind(m.name, m.url, m.model, m.key).run();
}
export async function removeModel(db, name) {
  await ensure(db);
  await db.prepare("DELETE FROM game_models WHERE name = ?").bind(String(name || "")).run();
}

// Each answer is words, or words in brackets saying what went wrong.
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
async function askCodex(env, prompt) {
  const r = await askHub(env, "/codex", { prompt }, 65000);
  return r && r.ok && r.text ? r.text : "(Codex: " + ((r && r.error) || "no answer") + ")";
}

// Asking the helper whether Codex is installed is remembered for a minute: the room polls often.
const seen = new WeakMap();
async function hasCodex(env) {
  const was = seen.get(env.DB);
  if (was && Date.now() - was.at < 60000) return was.has;
  const has = Boolean((await askHub(env, "/codex/has", {}, 3000))?.has);
  seen.set(env.DB, { at: Date.now(), has });
  return has;
}

/** [{ name, label, added, ask(prompt) }] - Codex where it is installed, then the owner's own. */
export async function guests(env) {
  const list = (await hasCodex(env)) ? [{ name: "codex", label: "Codex", added: false, ask: (p) => askCodex(env, p) }] : [];
  return list.concat((await rows(env.DB)).map((m) => ({ name: m.name, label: m.name, added: true, ask: (p) => askModel(m, p) })));
}
export const tagged = (text, list) => list.filter((g) => new RegExp("@" + g.name + "\\b", "i").test(text));
export function chatPrompt(name, owner, lines) {
  const transcript = lines.filter((m) => m.kind !== "game").map((m) => (m.kind === "sys" ? "* " + m.body : m.author + ": " + m.body)).join("\n");
  return `You are ${name}, an AI model sitting in AIME Chat, a small chatroom with ${owner.first || "the owner"}, AIME (their mail assistant) and perhaps other models. Reply as yourself, warm and brief, with no name prefix. You only know what is in the room.\n\nRoom so far:\n${transcript}\n\nWrite ${name}'s next message.`;
}
