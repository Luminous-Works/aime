// The hosted brain for AIME Desktop: an OpenAI-style chat endpoint a paying customer's
// own app calls, so sorting and "Let AIME choose" work with nothing to set up.
//
//   POST /api/brain   Bearer <their site key>   { messages, max_tokens }
//        -> { choices: [{ message: { role, content } }], usage_left }
//
// It answers only for a customer with a paid plan, keeps a monthly count, and stores
// no message text: only how many calls were made.
import { json, ensureCustomers, ACTIVE_SQL } from "../_lib/customers.js";

export const BRAIN_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const BRAIN_PER_MONTH = 3000;
const MAX_BODY = 200000;

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.AI) return json({ error: "The brain is not connected yet." }, 503);
  const key = (/^Bearer\s+([0-9a-f]{64})$/.exec(request.headers.get("authorization") || "") || [])[1];
  if (!key) return json({ error: "Missing key." }, 401);
  await ensureCustomers(env.DB);
  const c = await env.DB.prepare("SELECT id FROM customers WHERE site_key = ? AND " + ACTIVE_SQL).bind(key, new Date().toISOString()).first();
  if (!c) return json({ error: "That key is not an active AIME plan." }, 401);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "Too much at once." }, 413);
  let body;
  try { body = JSON.parse(raw); } catch (e) { return json({ error: "Not JSON." }, 400); }
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && ["system", "user", "assistant"].includes(m.role) && typeof m.content === "string")
    .slice(-40);
  if (!messages.length) return json({ error: "No messages." }, 400);
  const maxTokens = Math.min(Math.max(Number(body.max_tokens) || 400, 1), 1500);

  await env.DB.prepare("CREATE TABLE IF NOT EXISTS brain_use (customer TEXT NOT NULL, month TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (customer, month))").run();
  const month = new Date().toISOString().slice(0, 7);
  // Count first, so a burst cannot slip past the cap.
  await env.DB.prepare("INSERT INTO brain_use (customer, month, n) VALUES (?, ?, 1) ON CONFLICT(customer, month) DO UPDATE SET n = n + 1").bind(c.id, month).run();
  const used = (await env.DB.prepare("SELECT n FROM brain_use WHERE customer = ? AND month = ?").bind(c.id, month).first()).n;
  if (used > BRAIN_PER_MONTH) return json({ error: "You have used this month's " + BRAIN_PER_MONTH.toLocaleString("en-US") + " thinking turns. They come back on the 1st." }, 429);

  let out;
  try { out = await env.AI.run(BRAIN_MODEL, { messages, max_tokens: maxTokens }); }
  catch (e) { return json({ error: "The brain could not answer just now." }, 502); }
  const text = String((out && (out.response || out.result || "")) || "").trim();
  return json({ choices: [{ message: { role: "assistant", content: text } }], usage_left: Math.max(0, BRAIN_PER_MONTH - used) });
}
