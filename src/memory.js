// AIME - long-term memory. The Durable Object thread forgets after 20 turns; this
// file keeps what matters about each person in D1 instead: short facts, one row per
// fact, tagged with the address they belong to. Facts are extracted from each
// exchange by the brain, deduped, capped, and faded when they go stale.
import { canonicalAddress } from "./core.js";

export const MAX_FACTS_PER_PERSON = 40;
export const MAX_FACTS_IN_PROMPT = 12;
export const FACT_MAX_LEN = 160;
export const FACT_TTL_MS = 180 * 24 * 3600 * 1000; // half a year without a repeat

// Turn an exchange into candidate facts. Pure and dependency-free so the brain's
// output can be cleaned (and tested) before it ever reaches the database.
export function parseFacts(text) {
  const out = [];
  String(text || "")
    .split(/\n+/)
    .forEach((line) => {
      // Remember whether the line was a bullet before stripping it: bullet lines
      // are facts too, numbered lines are not.
      const raw = String(line).trim();
      const bullet = /^[-*•]\s+/.test(raw);
      const t = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim();
      if (!t) return;
      if (/^(no (new )?facts?|none|nothing)\.?$/i.test(t)) return;
      if (/^fact:/i.test(t)) {
        const v = t.replace(/^fact:\s*/i, "").trim();
        if (v) out.push(v.slice(0, FACT_MAX_LEN));
      } else if (bullet) {
        out.push(t.slice(0, FACT_MAX_LEN));
      }
    });
  return [...new Set(out.map(normalizeFact).filter(Boolean))];
}

export function normalizeFact(f) {
  return String(f || "").replace(/\s+/g, " ").trim().slice(0, FACT_MAX_LEN);
}

// Newest first, never more than MAX_FACTS_IN_PROMPT lines. Empty when there is nothing.
// Identity facts (source "profile", e.g. "Tony is a singer") are kept ahead of the rest:
// with the cap full, a learned detail must never push who the person is out of the prompt.
export function renderFacts(facts) {
  const all = (Array.isArray(facts) ? facts : []).filter((f) => f && f.fact);
  const profile = all.filter((f) => f.source === "profile");
  const rest = all.filter((f) => f.source !== "profile");
  const rows = profile.concat(rest).slice(0, MAX_FACTS_IN_PROMPT);
  if (!rows.length) return "";
  return rows.map((f) => "- " + f.fact).join("\n");
}

// The system prompt for fact extraction: terse, one fact per line, nothing invented.
export const EXTRACT_PROMPT =
  "You keep durable notes about the people who write to AIME. From the exchange below, list only facts that WILL STILL MATTER WEEKS LATER about the person or their work: their name, role, institution, projects, preferences, goals, people they mention. " +
  "Do not list anything transient (a question, a greeting, a mood, a one-off request) and never invent a fact. " +
  "One fact per line, each starting with 'fact: ', at most 5 lines. If there is nothing durable, write exactly: no facts.";

// ---------- D1 helpers ----------
let ready = false;
export async function ensureMemories(db) {
  if (ready || !db) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS memories (id INTEGER PRIMARY KEY AUTOINCREMENT, addr TEXT NOT NULL, fact TEXT NOT NULL, source TEXT, created_at TEXT NOT NULL, last_seen TEXT NOT NULL)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_memories_addr ON memories(addr, id)").run();
  ready = true;
}
export async function rememberFacts(db, addr, facts, source = "email") {
  await ensureMemories(db);
  const a = canonicalAddress(addr);
  const list = (Array.isArray(facts) ? facts : []).map(normalizeFact).filter(Boolean).slice(0, 5);
  if (!a || !list.length) return 0;
  const now = new Date().toISOString();
  let added = 0;
  for (const fact of list) {
    const row = await db.prepare("SELECT id FROM memories WHERE addr = ? AND fact = ?").bind(a, fact).first();
    if (row) {
      await db.prepare("UPDATE memories SET last_seen = ? WHERE id = ?").bind(now, row.id).run();
    } else {
      await db.prepare("INSERT INTO memories (addr, fact, source, created_at, last_seen) VALUES (?, ?, ?, ?, ?)").bind(a, fact, source, now, now).run();
      added++;
    }
  }
  // Cap: drop the oldest facts beyond the limit.
  await db.prepare("DELETE FROM memories WHERE addr = ? AND id NOT IN (SELECT id FROM memories WHERE addr = ? ORDER BY id DESC LIMIT ?)")
    .bind(a, a, MAX_FACTS_PER_PERSON).run();
  return added;
}
export async function listFacts(db, addr, limit = MAX_FACTS_PER_PERSON) {
  await ensureMemories(db);
  const a = canonicalAddress(addr);
  if (!a) return [];
  const { results } = await db.prepare("SELECT id, fact, source, created_at, last_seen FROM memories WHERE addr = ? ORDER BY id DESC LIMIT ?").bind(a, Math.min(Number(limit) || MAX_FACTS_PER_PERSON, 200)).all();
  return results || [];
}
export async function forgetFact(db, addr, id) {
  await ensureMemories(db);
  await db.prepare("DELETE FROM memories WHERE id = ? AND addr = ?").bind(Number(id), canonicalAddress(addr)).run();
}
export async function forgetAll(db, addr) {
  await ensureMemories(db);
  await db.prepare("DELETE FROM memories WHERE addr = ?").bind(canonicalAddress(addr)).run();
}
// Facts nobody has repeated in FACT_TTL_MS are forgotten.
export async function pruneFacts(db, now = Date.now()) {
  await ensureMemories(db);
  const cut = new Date(now - FACT_TTL_MS).toISOString();
  await db.prepare("DELETE FROM memories WHERE last_seen < ?").bind(cut).run();
}
