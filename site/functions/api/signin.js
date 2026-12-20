// GET /api/signin?address=ada  -> { url } of the AIME that answers at that address.
// No password here: each AIME checks its own owner's.
import { json, ensureCustomers, cleanHandle } from "../_lib/customers.js";

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: "Not connected yet. Try again in a minute." }, 503);
  const typed = cleanHandle(new URL(request.url).searchParams.get("address"));
  const [handle, domain] = typed.split("@");
  if (domain && domain !== "agents.luminousworksllc.com") return json({ error: "Use your AIME address, the one ending in @agents.luminousworksllc.com. It is in your welcome letter." }, 400);
  if (!handle) return json({ error: "Type your AIME address." }, 400);
  await ensureCustomers(env.DB);
  const c = await env.DB.prepare("SELECT url, ready_at, paid_plan FROM customers WHERE handle = ?").bind(handle).first();
  if (!c || !c.paid_plan) return json({ error: "There is no AIME at that address. Check the spelling in your welcome letter." }, 404);
  if (!c.ready_at || !/^https:\/\/[a-z0-9.-]+$/.test(c.url || "")) return json({ error: "Your AIME is still being set up. We will write to you the moment it is ready." }, 409);
  return json({ url: c.url + "/login" });
}
