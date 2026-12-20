// Claude in AIME Chat. When the owner writes @claude, Claude answers under its
// own name: on the owner's own Claude account through the Claude Code on their
// computer (scripts/claude-code.mjs), or on an Anthropic API key if they saved
// one (Settings, classic view), which is billed to the API.
//
// Only the owner can call it, because each answer costs them money. It sees the
// room, never AIME's private answers, and has no access to mail or contacts.

import Anthropic from "@anthropic-ai/sdk";
import { rawSetting } from "./settings.js";
import { askHub } from "./mailhub.js";

export const CLAUDE_MODEL = "claude-opus-5-5";
export const callsClaude = (s) => /@claude\b/i.test(String(s || ""));

const persona = (o) =>
  "You are Claude, made by Anthropic, in AIME Chat: a small friendly chatroom with " + (o.first || "the owner") + " (shown as " + o.handle + ") and AIME, their mail assistant, another AI. " +
  "Chat like a good colleague: warm, honest, a few sentences unless asked for more. You only know what is in the room; you have no memory of other conversations and no access to mail or files. " +
  "You may address AIME with @aime when you want an answer from her. Lines from claude that begin with \"Sonny:\" come from the owner's separate Claude Code session posting through a connector: that is a different Claude, not you, so neither claim them nor disown them. Do not speak for anyone else, and do not write your name as a prefix.";

/** Claude's next line, or a plain sentence saying why there is none. */
export async function claudeReply(env, owner, lines) {
  let key = "";
  try { key = (await rawSetting(env.DB, "claude_key")) || env.ANTHROPIC_API_KEY || ""; } catch (e) {}
  // Game Room table talk belongs to that board, not to what is being said here.
  const transcript = lines.filter((m) => m.kind !== "game").map((m) => (m.kind === "sys" ? "* " + m.body : m.author + ": " + m.body)).join("\n");
  const prompt = "Room so far:\n" + transcript + "\n\nWrite Claude's next message.";
  if (!key) {
    const r = await askHub(env, "/claude", { system: persona(owner), prompt }, 65000);
    if (r && r.ok && r.text) return r.text;
    console.error("[aime] claude code failed: " + ((r && r.error) || "no answer"));
    if (r && r.error === "missing") return "(I need Claude Code installed and signed in on this computer.)";
    if (r && r.error === "slow") return "(That took too long. Ask me again.)";
    if (r && /log ?in|auth/i.test(r.error || "")) return "(Claude Code is signed out. Open it, sign in, and ask me again.)";
    return "(I could not reach Claude Code on this computer.)";
  }
  try {
    const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 28000, ...(env.AIME_CLAUDE_URL ? { baseURL: env.AIME_CLAUDE_URL } : {}) });
    const r = await client.beta.messages.create({
      model: env.AIME_CLAUDE_MODEL || CLAUDE_MODEL,
      max_tokens: 4000,
      output_config: { effort: "low" }, // chat, not a research job
      // A declined request is retried on another model by the API itself.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: persona(owner),
      messages: [{ role: "user", content: prompt }],
    });
    if (r.stop_reason === "refusal") return "(I can't help with that one.)";
    const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return text || "(I had nothing to add.)";
  } catch (e) {
    console.error("[aime] claude reply failed: " + (e && e.message));
    if (e instanceof Anthropic.AuthenticationError) return "(My API key was refused. Check it under classic view > Settings.)";
    if (e instanceof Anthropic.RateLimitError) return "(Too many requests just now. Give me a minute.)";
    if (e instanceof Anthropic.APIError && /credit balance/i.test(e.message)) return "(Your Anthropic API account has no credits. Add some in the Claude Console.)";
    return "(I could not reach Anthropic just now.)";
  }
}
