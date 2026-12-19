// AIME - customer settings, stored in D1 so they can be changed from the app
// (no redeploy, no wrangler): which agents live on this server, which model
// answers, and which voice speaks. Environment variables stay the deployment-level
// defaults; a setting saved here wins when it is set.
//
// Secrets (API keys) can be typed here too. They are stored in the customer's own
// D1 database and are NEVER returned by the API (only "is one set"). For a
// production deployment, wrangler secret put is still the safer place for a key.

import { ownerOf } from "./owner.js";
import { usage, refreshBought, moreUrl } from "./plan.js";

const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// A mailbox name: safe as an email local part and as a UI label.
export const AGENT_NAME = /^[a-z][a-z0-9_-]{0,23}$/;
export const DEFAULT_AGENTS = ["claude", "pickle", "ox", "glm", "gemini"];
export const MAX_AGENTS = 16;
// Keys that are write-only over the API.
export const SECRET_KEYS = ["llm_key", "voice_key", "claude_key"];
export const SETTING_KEYS = ["agents", "provider", "llm_url", "llm_model", "llm_key", "claude_key", "voice_id", "voice_key", "owner_name", "owner_email", "owner_company"];

// Model providers a customer can pick from in Settings. "custom" takes any URL.
export const PROVIDERS = [
  { id: "aime", name: "AIME brain (included with your plan)", url: "https://aime-site-bxe.pages.dev/api/brain", model: "aime-brain" },
  { id: "subq", name: "SubQ", url: "https://api.subq.ai/v1/chat/completions", model: "subq-savant-1.4" },
  { id: "huggingface", name: "Hugging Face Inference Endpoint", url: "https://<your-endpoint>.endpoints.huggingface.cloud/v1/chat/completions", model: "<model name>" },
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions", model: "anthropic/claude-sonnet-4" },
  { id: "groq", name: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", model: "llama-3.3-70b-versatile" },
  { id: "together", name: "Together", url: "https://api.together.xyz/v1/chat/completions", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo" },
  { id: "deepinfra", name: "DeepInfra", url: "https://api.deepinfra.com/v1/openai/chat/completions", model: "meta-llama/Llama-3.3-70B-Instruct" },
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" },
  { id: "ollama", name: "Ollama (local)", url: "http://localhost:11434/v1/chat/completions", model: "llama3.1" },
  { id: "lmstudio", name: "LM Studio (local)", url: "http://localhost:1234/v1/chat/completions", model: "local-model" },
  { id: "custom", name: "Custom (any OpenAI-compatible endpoint)", url: "", model: "" },
];

/** Clean an agent list: lowercase, valid names only, de-duplicated, capped. */
export function parseAgents(input) {
  const raw = Array.isArray(input) ? input : String(input == null ? "" : input).split(/[\s,]+/);
  const agents = [];
  const ignored = [];
  for (const x of raw) {
    const n = String(x).trim().toLowerCase();
    if (!n) continue;
    if (!AGENT_NAME.test(n) || agents.includes(n)) { if (!agents.includes(n) && n !== "aime") ignored.push(n); continue; }
    if (n === "aime") { ignored.push(n); continue; } // the assistant's own mailbox is not a crew agent
    if (agents.length < MAX_AGENTS) agents.push(n);
    else ignored.push(n);
  }
  return { agents, ignored };
}

// Per database, so a second one in the same process gets its table too.
const ready = new WeakSet();
export async function ensureSettings(db) {
  if (!db || ready.has(db)) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
  ready.add(db);
}

export async function rawSettings(db) {
  await ensureSettings(db);
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const out = {};
  (results || []).forEach((r) => { out[r.key] = r.value; });
  return out;
}

export async function rawSetting(db, key) {
  await ensureSettings(db);
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}

export async function setSetting(db, key, value) {
  await ensureSettings(db);
  const v = String(value == null ? "" : value);
  if (!v) { await db.prepare("DELETE FROM settings WHERE key = ?").bind(key).run(); return { ok: true, cleared: true }; }
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(key, v, new Date().toISOString()).run();
  return { ok: true };
}

/** The crew on this server: saved setting, else AIME_AGENTS, else the original five. */
export async function roster(db, env = {}) {
  let saved = null;
  try { saved = await rawSetting(db, "agents"); } catch (e) {}
  if (saved) { const p = parseAgents(saved).agents; if (p.length) return p; }
  return rosterOf(env);
}

/** The crew the deployment set, with no database read. */
export function rosterOf(env = {}) {
  const fromEnv = parseAgents(env && env.AIME_AGENTS).agents;
  return fromEnv.length ? fromEnv : DEFAULT_AGENTS.slice();
}

/** The model that answers: saved setting first, then the environment, then Workers AI. */
export async function modelConfig(db, env = {}) {
  let s = {};
  try { s = await rawSettings(db); } catch (e) {}
  return {
    provider: s.provider || "",
    url: s.llm_url || (env && env.AIME_LLM_URL) || "",
    model: s.llm_model || (env && env.AIME_LLM_MODEL) || "",
    key: s.llm_key || (env && env.AIME_LLM_API_KEY) || "",
  };
}

/** The voice for /api/voice/speak: saved setting first, then the environment. */
export async function voiceConfig(db, env = {}) {
  let s = {};
  try { s = await rawSettings(db); } catch (e) {}
  return {
    id: s.voice_id || (env && env.AIME_VOICE_ID) || "",
    key: s.voice_key || (env && env.ELEVENLABS_API_KEY) || "",
  };
}

/** What the Settings page may see: everything except the secrets themselves. */
export function publicSettings(s, agents) {
  const out = {};
  SETTING_KEYS.filter((k) => !SECRET_KEYS.includes(k)).forEach((k) => { if (s[k] != null) out[k] = s[k]; });
  // "agents" is the effective roster as a list, not the raw saved string.
  out.agents = Array.isArray(agents) ? agents.slice() : parseAgents(agents == null ? s.agents : agents).agents;
  SECRET_KEYS.forEach((k) => { out[k + "_set"] = Boolean(s[k]); });
  return out;
}

/** Validate and save one setting. Returns {ok, ...} or {ok:false, error}. */
export async function saveSetting(db, key, value) {
  if (!SETTING_KEYS.includes(key)) return { ok: false, error: "unknown setting" };
  if (key === "agents") {
    // Empty clears the saved roster: the server falls back to AIME_AGENTS or the default.
    if (!String(value == null ? "" : value).trim()) { await setSetting(db, "agents", ""); return { ok: true, agents: null, cleared: true }; }
    const { agents, ignored } = parseAgents(value);
    if (!agents.length) return { ok: false, error: "no valid agent names" };
    await setSetting(db, "agents", agents.join(","));
    return { ok: true, agents, ignored };
  }
  if (key === "provider" && String(value)) {
    if (!PROVIDERS.some((p) => p.id === String(value))) return { ok: false, error: "unknown provider" };
  }
  if (key === "owner_email" && value && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(String(value).trim())) return { ok: false, error: "that does not look like an email address" };
  if (/^owner_/.test(key)) return setSetting(db, key, String(value == null ? "" : value).replace(/[\x00-\x1f<>]+/g, " ").trim().slice(0, key === "owner_email" ? 200 : 80));
  if (key === "llm_url" && value && !/^https?:\/\//i.test(String(value))) return { ok: false, error: "url must start with http:// or https://" };
  return setSetting(db, key, value);
}

/** Route /api/settings. Owner only (index.js gates it). */
export async function serveSettings(request, env, url) {
  const p = url.pathname;
  const db = env.DB;
  if (p === "/api/settings" && request.method === "GET") {
    const [s, agents] = [await rawSettings(db), await roster(db, env)];
    const o = ownerOf(env, s);
    await refreshBought(db, env);
    return json({ ...publicSettings(s, agents), address: o.mailbox, usage: { ...(await usage(db, env)), more: moreUrl(env) }, providers: PROVIDERS });
  }
  if (p === "/api/settings" && request.method === "POST") {
    let b = {};
    try { b = await request.json(); } catch (e) { return json({ ok: false, error: "bad json" }, 400); }
    const entries = Object.entries(b || {}).filter(([k]) => SETTING_KEYS.includes(k));
    if (!entries.length) return json({ ok: false, error: "nothing to save" }, 400);
    const results = {};
    for (const [k, v] of entries) results[k] = await saveSetting(db, k, v);
    const bad = Object.entries(results).find(([, r]) => !r.ok);
    if (bad) return json({ ok: false, error: bad[1].error, results }, 400);
    return json({ ok: true, results });
  }
  return json({ error: "not found" }, 404);
}
