// AIME's voice: text to speech for chat and voiceovers.
//
// Two ways to hear her:
//  1. The browser's own speech synthesis (no key, no server, works offline). The
//     console calls that directly; nothing here is needed for it.
//  2. This endpoint, POST /api/voice/speak {text}, which turns text into an audio
//     file with ElevenLabs. It needs ELEVENLABS_API_KEY (a secret) and, optionally,
//     AIME_VOICE_ID. Without a key it says so plainly instead of pretending.
//
// The key is read from the environment only, never stored or echoed.

import { voiceConfig } from "./settings.js";

const ELEVEN_API = "https://api.elevenlabs.io/v1/text-to-speech";
const MAX_TEXT = 5000;
// A clear, warm default that every ElevenLabs account has.
const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";

const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** The voice id to speak with: AIME_VOICE_ID when set, else a default. */
export const voiceId = (env) => String((env && env.AIME_VOICE_ID) || "").trim() || DEFAULT_VOICE;

/** The text to speak, cleaned up: trimmed, length-capped, empty if nothing to say. */
export function speechText(raw, max = MAX_TEXT) {
  return String(raw == null ? "" : raw).replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Ask ElevenLabs for AIME's voice. Returns { ok, response } where response is the
 * audio Response, or { ok:false, reason, response } with a JSON explanation.
 */
export async function speak(env, text, { fetchImpl = fetch, voice = null } = {}) {
  const say = speechText(text);
  if (!say) return { ok: false, reason: "empty", response: json({ ok: false, reason: "empty" }, 400) };
  // Settings saved in the app win over the environment (see src/settings.js).
  const v = voice || { id: "", key: (env && env.ELEVENLABS_API_KEY) || "" };
  const key = String(v.key || "").trim();
  if (!key) return { ok: false, reason: "no-key", response: json({ ok: false, reason: "no-key", hint: "Set a voice key in Settings (or ELEVENLABS_API_KEY) to give AIME an ElevenLabs voice." }, 503) };
  const id = encodeURIComponent(String(v.id || "").trim() || DEFAULT_VOICE);
  let r;
  try {
    r = await fetchImpl(`${ELEVEN_API}/${id}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text: say, model_id: "eleven_multilingual_v2" }),
    });
  } catch (e) {
    return { ok: false, reason: "unreachable", response: json({ ok: false, reason: "unreachable", error: String(e && e.message) }, 502) };
  }
  if (!r.ok) {
    // Never pass the provider's body through blindly: it can echo request details.
    return { ok: false, reason: "provider", status: r.status, response: json({ ok: false, reason: "provider", status: r.status }, 502) };
  }
  return { ok: true, response: new Response(r.body, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } }) };
}

/** Route /api/voice/*. Only the owner reaches this (index.js gates it). */
export async function serveVoice(request, env, url) {
  if (url.pathname === "/api/voice/speak" && request.method === "POST") {
    let b = null;
    try { b = await request.json(); } catch (e) {}
    const text = speechText(b && (b.text || b.body));
    let v = null;
    try { v = await voiceConfig(env.DB, env); } catch (e) {}
    const out = await speak(env, text, { voice: v });
    return out.response;
  }
  if (url.pathname === "/api/voice" && request.method === "GET") {
    let v = { id: "", key: (env && env.ELEVENLABS_API_KEY) || "" };
    try { v = await voiceConfig(env.DB, env); } catch (e) {}
    return json({ ok: true, elevenlabs: Boolean(v.key), voice: v.id || DEFAULT_VOICE });
  }
  return json({ error: "not found" }, 404);
}
