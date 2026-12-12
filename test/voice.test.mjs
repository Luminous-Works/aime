import test from "node:test";
import assert from "node:assert/strict";
import { speechText, voiceId, speak, serveVoice } from "../src/voice.js";

test("speechText cleans and caps what is spoken", () => {
  assert.equal(speechText("  Hello\n\nthere  "), "Hello there");
  assert.equal(speechText(null), "");
  assert.equal(speechText("abcdef", 3), "abc");
});

test("voiceId prefers AIME_VOICE_ID and falls back to a default", () => {
  assert.equal(voiceId({ AIME_VOICE_ID: "abc123" }), "abc123");
  assert.equal(voiceId({}), voiceId({ AIME_VOICE_ID: "  " }));
  assert.match(voiceId({}), /^[A-Za-z0-9]+$/);
});

test("speak without a key says so instead of calling out", async () => {
  let called = false;
  const out = await speak({}, "hello", { fetchImpl: async () => { called = true; } });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "no-key");
  assert.equal(out.response.status, 503);
  assert.equal(called, false);
});

test("speak refuses empty text", async () => {
  const out = await speak({ ELEVENLABS_API_KEY: "k" }, "   ");
  assert.equal(out.ok, false);
  assert.equal(out.response.status, 400);
});

test("speak posts the text to ElevenLabs and streams audio back", async () => {
  let seen = null;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } });
  };
  const out = await speak({ ELEVENLABS_API_KEY: "k", AIME_VOICE_ID: "v1" }, "Hi Tony", { fetchImpl });
  assert.equal(out.ok, true);
  assert.equal(out.response.headers.get("content-type"), "audio/mpeg");
  assert.match(seen.url, /\/v1\/text-to-speech\/v1\?/);
  assert.equal(seen.init.headers["xi-api-key"], "k");
  assert.equal(JSON.parse(seen.init.body).text, "Hi Tony");
});

test("a provider error is reported without echoing its body", async () => {
  const fetchImpl = async () => new Response("secret detail: key k", { status: 401 });
  const out = await speak({ ELEVENLABS_API_KEY: "k" }, "hi", { fetchImpl });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "provider");
  const body = await out.response.text();
  assert.ok(!body.includes("secret detail"));
  assert.ok(!body.includes('"k"'));
});

test("GET /api/voice reports whether a voice is configured", async () => {
  const r = await serveVoice(new Request("http://x/api/voice"), { ELEVENLABS_API_KEY: "k" }, new URL("http://x/api/voice"));
  const j = await r.json();
  assert.equal(j.elevenlabs, true);
  const r2 = await serveVoice(new Request("http://x/api/voice"), {}, new URL("http://x/api/voice"));
  assert.equal((await r2.json()).elevenlabs, false);
});
