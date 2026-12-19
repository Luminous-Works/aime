// AIME - who may talk to the assistant. Tony (owner) and the agent crew always may;
// an outsider becomes a "member" only when Tony approves them from the dashboard.
// A stranger gets exactly one polite acknowledgement, then silence until approved.
// Pure decisions live here; D1 access is in thin helpers at the bottom.
import { canonicalAddress } from "./core.js";

export const MEMBER_STATUS = ["pending", "approved", "blocked"];
// The decision behind an approval, for the audit log and the undo button.
export const MEMBER_DECISION = ["approved", "blocked"];
export const JOIN_REPLY_MS = 24 * 3600 * 1000; // one acknowledgement per address per day
export const MEMBER_PER_DAY = 30; // replies a member may receive per day
export const MAX_PENDING = 200; // join requests kept at once

// How should an inbound letter be treated? mode is one of:
// owner | agent | member | pending | blocked | stranger
export function classifySender({ from, owner, domain, agents = [], member = null }) {
  const f = canonicalAddress(from);
  if (!f) return { mode: "stranger", reason: "no-sender" };
  if (f === canonicalAddress(owner)) return { mode: "owner" };
  const at = f.indexOf("@");
  const local = at < 0 ? f : f.slice(0, at);
  const dom = at < 0 ? "" : f.slice(at + 1);
  if (dom === domain && agents.includes(local)) return { mode: "agent", agent: local };
  if (member) {
    if (member.status === "blocked") return { mode: "blocked" };
    if (member.status === "approved") return { mode: "member" };
    return { mode: "pending" };
  }
  return { mode: "stranger" };
}

// A bounce or a daemon is not a person: never court it with a join reply.
export function isServiceAddress(from) {
  const f = canonicalAddress(from);
  if (!f) return true;
  return /^(mailer-daemon|postmaster|no-?reply|bounces)@/i.test(f) || /bounce/i.test(f);
}

// One acknowledgement per address per day. An unreadable time is treated as "long ago".
export function joinReplyAllowed({ lastJoinReply, now = Date.now(), minMs = JOIN_REPLY_MS }) {
  if (!lastJoinReply) return true;
  const t = Date.parse(lastJoinReply);
  if (!Number.isFinite(t)) return true;
  return now - t >= minMs;
}

export function memberUsageAllowed({ receivedToday = 0, perDay = MEMBER_PER_DAY }) {
  return receivedToday < perDay;
}

// What a new person sees after writing to AIME for the first time.
export function joinReplyText(name, owner = {}) {
  const who = String(name || "").trim();
  const hi = who ? `Hi ${who},` : "Hello,";
  return [
    hi,
    "",
    "I'm AIME, the assistant that " + (owner.name ? "lives in " + owner.name + "'s mail" + (owner.company ? " at " + owner.company : "") : "looks after this mailbox") + ". Your note reached me.",
    "I don't reply to strangers automatically, so I've passed it to " + (owner.first || "my owner") + ". Once you're approved, write again and I'll be able to help properly.",
    "",
    "AIME",
  ].join("\n");
}

// ---------- D1 helpers (thin; every caller wraps them in try/catch) ----------
let ready = false;
export async function ensureMembers(db) {
  if (ready || !db) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS members (addr TEXT PRIMARY KEY, name TEXT, status TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'guest', note TEXT, created_at TEXT NOT NULL, approved_at TEXT, last_join_reply TEXT)").run();
  ready = true;
}
export async function getMember(db, addr) {
  await ensureMembers(db);
  const a = canonicalAddress(addr);
  if (!a) return null;
  return (await db.prepare("SELECT * FROM members WHERE addr = ?").bind(a).first()) || null;
}
// Record a stranger's first letter as a pending join request. An existing row is
// never downgraded: a blocked person stays blocked, an approved member stays approved.
export async function recordJoin(db, { addr, name = "" }) {
  await ensureMembers(db);
  const a = canonicalAddress(addr);
  if (!a) return null;
  await db.prepare("INSERT OR IGNORE INTO members (addr, name, status, role, created_at) VALUES (?, ?, 'pending', 'guest', ?)")
    .bind(a, String(name || "").slice(0, 120), new Date().toISOString()).run();
  return getMember(db, a);
}
export async function markJoinReplied(db, addr) {
  await ensureMembers(db);
  await db.prepare("UPDATE members SET last_join_reply = ? WHERE addr = ?").bind(new Date().toISOString(), canonicalAddress(addr)).run();
}
// Change a person's status and say what it was before, so an approval or a block
// can be undone exactly: the screen puts back the old status, not a guess.
export async function setMemberStatus(db, addr, status) {
  await ensureMembers(db);
  if (!MEMBER_STATUS.includes(status)) return { ok: false, reason: "bad-status" };
  const a = canonicalAddress(addr);
  if (!a) return { ok: false, reason: "bad-address" };
  const before = await getMember(db, a);
  if (!before) return { ok: false, reason: "not-found", addr: a };
  await db.prepare("UPDATE members SET status = ?, approved_at = ? WHERE addr = ?")
    .bind(status, status === "approved" ? new Date().toISOString() : null, a).run();
  return { ok: true, previous: before.status, member: await getMember(db, a) };
}
// The people waiting on Tony's word, oldest request first, plus how many there are.
export async function approvalQueue(db) {
  const all = await listMembers(db, "pending");
  return { count: all.length, people: all.slice().reverse() };
}
export async function listMembers(db, status = null) {
  await ensureMembers(db);
  const q = status
    ? db.prepare("SELECT * FROM members WHERE status = ? ORDER BY created_at DESC").bind(status)
    : db.prepare("SELECT * FROM members ORDER BY created_at DESC");
  const { results } = await q.all();
  return results || [];
}
export async function countPending(db) {
  await ensureMembers(db);
  const row = await db.prepare("SELECT COUNT(*) AS n FROM members WHERE status = 'pending'").first();
  return row && row.n ? row.n : 0;
}
