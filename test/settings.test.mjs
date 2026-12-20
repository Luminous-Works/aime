import test from "node:test";
import assert from "node:assert/strict";
import { parseAgents, roster, modelConfig, voiceConfig, publicSettings, saveSetting, serveSettings, PROVIDERS, DEFAULT_AGENTS, AGENT_NAME } from "../src/settings.js";

// A tiny in-memory stand-in for the D1 settings table.
function fakeDb() {
  const rows = new Map();
  const stmt = (sql) => {
    let binds = [];
    const s = {
      bind: (...a) => { binds = a; return s; },
      run: async () => {
        if (/^INSERT/.test(sql)) rows.set(binds[0], binds[1]);
        else if (/^DELETE/.test(sql)) rows.delete(binds[0]);
        return { success: true };
      },
      first: async () => (rows.has(binds[0]) ? { value: rows.get(binds[0]) } : null),
      all: async () => ({ results: [...rows].map(([key, value]) => ({ key, value })) }),
    };
    return s;
  };
  return { rows, prepare: stmt };
}

test("parseAgents keeps valid names, drops junk and duplicates", () => {
  const r = parseAgents("Hermes, openclaw, hermes, AIME, bad name!, x");
  assert.deepEqual(r.agents, ["hermes", "openclaw", "bad", "x"]);
  assert.ok(r.ignored.includes("aime"));
  assert.deepEqual(parseAgents("a.b, 9lives").agents, []);
  assert.deepEqual(parseAgents(["ok_agent", "ok-agent"]).agents, ["ok_agent", "ok-agent"]);
  assert.equal(parseAgents("").agents.length, 0);
  assert.ok(AGENT_NAME.test("hermes"));
});

test("roster: saved setting wins, then AIME_AGENTS, then the default five", async () => {
  const db = fakeDb();
  assert.deepEqual(await roster(db, {}), DEFAULT_AGENTS);
  assert.deepEqual(await roster(db, { AIME_AGENTS: "hermes,openclaw" }), ["hermes", "openclaw"]);
  await saveSetting(db, "agents", "shiela, dave");
  assert.deepEqual(await roster(db, { AIME_AGENTS: "hermes" }), ["shiela", "dave"]);
});

test("model and voice settings win over the environment", async () => {
  const db = fakeDb();
  const env = { AIME_LLM_URL: "https://env/chat", AIME_LLM_MODEL: "m-env", AIME_LLM_API_KEY: "k-env", AIME_VOICE_ID: "v-env", ELEVENLABS_API_KEY: "vk-env" };
  assert.equal((await modelConfig(db, env)).url, "https://env/chat");
  await saveSetting(db, "llm_url", "https://hf.endpoints/v1/chat/completions");
  await saveSetting(db, "llm_model", "my-42gb-model");
  await saveSetting(db, "llm_key", "k-saved");
  const mc = await modelConfig(db, env);
  assert.equal(mc.url, "https://hf.endpoints/v1/chat/completions");
  assert.equal(mc.model, "my-42gb-model");
  assert.equal(mc.key, "k-saved");
  await saveSetting(db, "voice_id", "v-saved");
  assert.equal((await voiceConfig(db, env)).id, "v-saved");
});

test("secrets are never returned by publicSettings", async () => {
  const db = fakeDb();
  await saveSetting(db, "llm_key", "super-secret");
  await saveSetting(db, "voice_key", "voice-secret");
  const pub = publicSettings(Object.fromEntries(db.rows), ["a"]);
  const text = JSON.stringify(pub);
  assert.ok(!text.includes("super-secret"));
  assert.ok(!text.includes("voice-secret"));
  assert.equal(pub.llm_key_set, true);
  assert.equal(pub.voice_key_set, true);
});

test("publicSettings returns the roster as a list, never the raw saved string", async () => {
  const db = fakeDb();
  await saveSetting(db, "agents", "hermes, openclaw");
  const raw = Object.fromEntries(db.rows);
  assert.equal(raw.agents, "hermes,openclaw");
  assert.deepEqual(publicSettings(raw, ["hermes", "openclaw"]).agents, ["hermes", "openclaw"]);
  // Without an effective roster passed in, the saved string is parsed.
  assert.deepEqual(publicSettings(raw).agents, ["hermes", "openclaw"]);
});

test("saveSetting validates", async () => {
  const db = fakeDb();
  assert.equal((await saveSetting(db, "nope", "x")).ok, false);
  assert.equal((await saveSetting(db, "provider", "nosuch")).ok, false);
  assert.equal((await saveSetting(db, "llm_url", "ftp://x")).ok, false);
  assert.equal((await saveSetting(db, "agents", "!!!")).ok, false);
  assert.equal((await saveSetting(db, "provider", "huggingface")).ok, true);
});

test("GET /api/settings lists providers and hides keys", async () => {
  const db = fakeDb();
  await saveSetting(db, "llm_key", "zzz");
  const r = await serveSettings(new Request("http://x/api/settings"), { DB: db }, new URL("http://x/api/settings"));
  const j = await r.json();
  assert.ok(j.providers.some((p) => p.id === "huggingface"));
  assert.equal(j.providers.length, PROVIDERS.length);
  assert.equal(j.llm_key_set, true);
  assert.ok(!JSON.stringify(j).includes("zzz"));
  assert.deepEqual(j.agents, DEFAULT_AGENTS);
});
