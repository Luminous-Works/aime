import test from "node:test";
import assert from "node:assert/strict";
import { classifySender, isServiceAddress, joinReplyAllowed, memberUsageAllowed, joinReplyText, MEMBER_STATUS, JOIN_REPLY_MS, MEMBER_PER_DAY } from "../src/members.js";
const D = "agents.luminousworksllc.com", O = "owner@luminousworksllc.com";
const AG = ["claude", "pickle", "ox", "glm", "gemini"];

test("owner is recognized, canonicalized", () => {
  assert.equal(classifySender({ from: O, owner: O, domain: D, agents: AG }).mode, "owner");
  assert.equal(classifySender({ from: "Tony <OWNER@LuminousWorksLLC.com>", owner: O, domain: D, agents: AG }).mode, "owner");
});
test("agent mailboxes are recognized", () => {
  assert.equal(classifySender({ from: "pickle@" + D, owner: O, domain: D, agents: AG }).mode, "agent");
  assert.equal(classifySender({ from: "claude@" + D, owner: O, domain: D, agents: AG }).agent, "claude");
  assert.equal(classifySender({ from: "nobody@" + D, owner: O, domain: D, agents: AG }).mode, "stranger");
});
test("members: approved served, pending silent, blocked blocked", () => {
  const base = { from: "prof@uni.edu", owner: O, domain: D, agents: AG };
  assert.equal(classifySender({ ...base, member: { status: "approved" } }).mode, "member");
  assert.equal(classifySender({ ...base, member: { status: "pending" } }).mode, "pending");
  assert.equal(classifySender({ ...base, member: { status: "blocked" } }).mode, "blocked");
  assert.equal(classifySender({ ...base, member: null }).mode, "stranger");
});
test("no sender is a stranger, never an exception", () => {
  assert.equal(classifySender({ from: "", owner: O, domain: D, agents: AG }).mode, "stranger");
});
test("service addresses are never courted", () => {
  for (const a of ["mailer-daemon@x.com", "postmaster@y.org", "no-reply@z.io", "bounces@cf-bounce.agents.luminousworksllc.com"]) assert.equal(isServiceAddress(a), true, a);
  assert.equal(isServiceAddress("prof@uni.edu"), false);
});
test("one acknowledgement per address per day", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  assert.equal(joinReplyAllowed({ lastJoinReply: null, now }), true);
  assert.equal(joinReplyAllowed({ lastJoinReply: "2026-12-12T11:00:00Z", now }), false);
  assert.equal(joinReplyAllowed({ lastJoinReply: "2026-12-11T11:00:00Z", now }), true);
  assert.equal(joinReplyAllowed({ lastJoinReply: "not a date", now }), true);
  assert.equal(JOIN_REPLY_MS, 24 * 3600 * 1000);
});
test("member daily cap", () => {
  assert.equal(memberUsageAllowed({ receivedToday: 0 }), true);
  assert.equal(memberUsageAllowed({ receivedToday: MEMBER_PER_DAY - 1 }), true);
  assert.equal(memberUsageAllowed({ receivedToday: MEMBER_PER_DAY }), false);
});
test("join reply is polite, names the person, promises nothing", () => {
  const t = joinReplyText("Ada", { name: "Grace Hopper", first: "Grace", company: "" });
  assert.match(t, /Hi Ada,/);
  assert.match(t, /passed it to Grace/);
  assert.doesNotMatch(t, /API key|secret/i);
  assert.match(joinReplyText(""), /^Hello,/);
});
test("status list is closed", () => {
  assert.deepEqual(MEMBER_STATUS, ["pending", "approved", "blocked"]);
});
