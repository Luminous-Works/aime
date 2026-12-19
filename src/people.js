// AIME - the owner's API for People (members) and Memory (facts). Served only to the
// dashboard password holder; agents and members never reach these routes.
import { listMembers, setMemberStatus, getMember, MEMBER_STATUS, approvalQueue } from "./members.js";
import { logEvent } from "./db.js";
import { listFacts, rememberFacts, forgetFact, forgetAll, pruneFacts, factTier, MAX_FACTS_PER_PERSON } from "./memory.js";
import { vaultToFacts } from "./connectors.js";
import { getOwner } from "./owner.js";

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", charset: "utf-8", "cache-control": "no-store" } });

export async function servePeople(request, env, url) {
  const p = url.pathname;
  const body = async () => { try { return await request.json(); } catch (e) { return {}; } };

  if (p === "/api/members" && request.method === "GET") {
    const status = url.searchParams.get("status") || null;
    if (status && !MEMBER_STATUS.includes(status)) return json({ error: "bad status" }, 400);
    return json(await listMembers(env.DB, status));
  }
  if (p === "/api/members/queue" && request.method === "GET") {
    return json(await approvalQueue(env.DB));
  }
  if (p === "/api/members/status" && request.method === "POST") {
    const b = await body();
    const r = await setMemberStatus(env.DB, b.addr, b.status);
    // Every approval or block is a decision about a person: leave it in the event log.
    // Undo puts the old status back but stays in the log as its own line.
    if (r.ok && r.previous !== b.status) {
      const undo = b.status === "pending" && r.previous !== "pending";
      try {
        await logEvent(env.DB, { kind: undo ? "undo" : b.status === "approved" ? "approved" : b.status === "blocked" ? "blocked" : "member", sender: b.addr, reason: (r.previous || "new") + " → " + b.status });
      } catch (e) {}
    }
    return json(r);
  }
  if (p === "/api/members/one" && request.method === "GET") {
    return json((await getMember(env.DB, url.searchParams.get("addr") || "")) || null);
  }
  if (p === "/api/memory" && request.method === "GET") {
    const limit = url.searchParams.get("limit");
    return json(await listFacts(env.DB, url.searchParams.get("addr") || "", limit ? Number(limit) : undefined));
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
  // Obsidian connector: the client sends the vault's notes [{path, content}], the worker
  // turns them into facts (see connectors.js) and remembers them under one address.
  if (p === "/api/connectors/obsidian" && request.method === "POST") {
    const b = await body();
    const files = Array.isArray(b.files) ? b.files : [];
    if (!files.length) return json({ error: "no files" }, 400);
    const addr = b.addr || "";
    const facts = vaultToFacts(files, (await getOwner(env.DB, env)).first || undefined);
    // A vault is much bigger than a mailbox's memory; keep enough for the whole brain,
    // since the prompt only ever shows the best 12 (memory.renderFacts).
    const cap = Math.max(MAX_FACTS_PER_PERSON, Number(b.cap) || 500);
    let added = 0;
    // rememberFacts takes five at a time; the highest tier goes in first (profile, then
    // guidance, then notes) so a capped memory keeps who Tony is over any project note.
    facts.sort((x, y) => factTier(x.source) - factTier(y.source));
    // rememberFacts stores one source per batch, so batch by source.
    for (let i = 0; i < facts.length; ) {
      const source = facts[i].source;
      const run = [];
      while (i < facts.length && facts[i].source === source && run.length < 5) run.push(facts[i++].fact);
      added += await rememberFacts(env.DB, addr, run, source, cap);
    }
    return json({ ok: true, notes: files.length, facts: facts.length, added });
  }
  if (p === "/api/memory/prune" && request.method === "POST") {
    await pruneFacts(env.DB);
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}
