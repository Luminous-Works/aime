// AIME - the owner's API for People (members) and Memory (facts). Served only to the
// dashboard password holder; agents and members never reach these routes.
import { listMembers, setMemberStatus, getMember, MEMBER_STATUS } from "./members.js";
import { listFacts, rememberFacts, forgetFact, forgetAll, pruneFacts } from "./memory.js";

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", charset: "utf-8", "cache-control": "no-store" } });

export async function servePeople(request, env, url) {
  const p = url.pathname;
  const body = async () => { try { return await request.json(); } catch (e) { return {}; } };

  if (p === "/api/members" && request.method === "GET") {
    const status = url.searchParams.get("status") || null;
    if (status && !MEMBER_STATUS.includes(status)) return json({ error: "bad status" }, 400);
    return json(await listMembers(env.DB, status));
  }
  if (p === "/api/members/status" && request.method === "POST") {
    const b = await body();
    return json(await setMemberStatus(env.DB, b.addr, b.status));
  }
  if (p === "/api/members/one" && request.method === "GET") {
    return json((await getMember(env.DB, url.searchParams.get("addr") || "")) || null);
  }
  if (p === "/api/memory" && request.method === "GET") {
    return json(await listFacts(env.DB, url.searchParams.get("addr") || ""));
  }
  // Add facts by hand (seeding from The Genesis Vault, or anything Tony wants AIME to keep).
  if (p === "/api/memory" && request.method === "POST") {
    const b = await body();
    const facts = Array.isArray(b.facts) ? b.facts : [b.fact];
    return json({ ok: true, added: await rememberFacts(env.DB, b.addr || "", facts, b.source || "manual") });
  }
  if (p === "/api/memory" && request.method === "DELETE") {
    const addr = url.searchParams.get("addr") || "";
    const id = url.searchParams.get("id");
    if (id) await forgetFact(env.DB, addr, id);
    else await forgetAll(env.DB, addr);
    return json({ ok: true });
  }
  if (p === "/api/memory/prune" && request.method === "POST") {
    await pruneFacts(env.DB);
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}
