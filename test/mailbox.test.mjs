import test from "node:test";
import assert from "node:assert/strict";
import { maySend, mayDeliver, LIMITS, authorize, newKey, hashKey } from "../src/mailbox.js";
const D = "agents.luminousworksllc.com", O = "owner@luminousworksllc.com";
const base = { from: "claude@" + D, to: "ox@" + D, subject: "hi", body: "hello", domain: D, owner: O };
test("agent to agent ok", () => assert.equal(maySend(base).ok, true));
test("agent to owner ok, external", () => { const r = maySend({ ...base, to: O }); assert.equal(r.ok, true); assert.equal(r.internal, false); });
test("stranger blocked", () => assert.equal(maySend({ ...base, to: "pi@example.edu" }).reason, "recipient-not-allowed"));
test("no lists", () => assert.equal(maySend({ ...base, to: "ox@" + D + ",pickle@" + D }).reason, "one-recipient-only"));
test("daily cap", () => assert.equal(maySend({ ...base, sentToday: LIMITS.perDay }).reason, "daily-limit"));
test("peer cap", () => assert.equal(maySend({ ...base, sentToPeerToday: LIMITS.perPeerPerDay }).reason, "peer-daily-limit"));
test("unknown sender mailbox", () => assert.equal(maySend({ ...base, from: "evil@" + D }).reason, "unknown-sender-mailbox"));
test("deliver: owner, agent, stranger", () => {
  assert.equal(mayDeliver({ from: O, domain: D, owner: O }).ok, true);
  assert.equal(mayDeliver({ from: "pickle@" + D, domain: D, owner: O }).ok, true);
  assert.equal(mayDeliver({ from: "x@y.com", domain: D, owner: O }).ok, false);
});

test("agent may write to AIME", () => { const r = maySend({ ...base, to: "aime@" + D }); assert.equal(r.ok, true); assert.equal(r.internal, false); });

test("agent key is scoped to its own mailbox", () => {
  const pickle = { role: "agent", name: "pickle" };
  assert.equal(authorize(pickle, "inbox", "pickle").ok, true);
  assert.equal(authorize(pickle, "send", "pickle").ok, true);
  assert.equal(authorize(pickle, "inbox", "ox").status, 403);
  assert.equal(authorize(pickle, "send", "ox").status, 403);
  assert.equal(authorize(pickle, "all", "").status, 403);
  assert.equal(authorize(pickle, "owner", "").status, 403);
  assert.equal(authorize(null, "inbox", "pickle").status, 401);
});
test("owner may do everything", () => {
  const o = { role: "owner" };
  for (const a of ["inbox", "send", "read", "all", "counts", "owner"]) assert.equal(authorize(o, a, "ox").ok, true);
});
test("keys are long, unambiguous, unique and hash stably", async () => {
  const a = newKey(), b = newKey();
  assert.match(a, /^aime-([2-9a-hjkmnp-z]{4}-){7}[2-9a-hjkmnp-z]{4}$/);
  assert.notEqual(a, b);
  assert.equal(await hashKey(a), await hashKey(" " + a + " "));
  assert.notEqual(await hashKey(a), await hashKey(b));
  assert.equal((await hashKey(a)).length, 64);
});