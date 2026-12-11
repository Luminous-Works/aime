import { test } from "node:test";
import assert from "node:assert/strict";
import { presenceDue, PRESENCE_REFRESH_MS } from "../src/chat.js";

const at = (ms) => new Date(ms).toISOString();

test("a first sighting writes the presence row", () => {
  assert.equal(presenceDue(undefined, 1000), true);
  assert.equal(presenceDue(null, 1000), true);
});

test("a poll two seconds after the last write does not write again", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  assert.equal(presenceDue(at(now - 2000), now), false);
  assert.equal(presenceDue(at(now - (PRESENCE_REFRESH_MS - 1)), now), false);
});

test("a stale row is rewritten", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  assert.equal(presenceDue(at(now - PRESENCE_REFRESH_MS), now), true);
  assert.equal(presenceDue(at(now - 120000), now), true);
});

test("an unreadable time is rewritten rather than trusted", () => {
  assert.equal(presenceDue("not a date", 1000), true);
});

import { pollWait, AGENT_POLL_MIN_MS } from "../src/chat.js";

test("an agent's first poll goes ahead, a quick second one waits", () => {
  const seen = new Map();
  assert.equal(pollWait("ox", 0, 60000, seen), 0);
  assert.equal(pollWait("ox", 2000, 60000, seen), 58);
  assert.equal(pollWait("ox", 59999, 60000, seen), 1);
  assert.equal(pollWait("ox", 60000, 60000, seen), 0);
});

test("a refused poll does not push the next allowed time back", () => {
  const seen = new Map();
  pollWait("gemini", 0, 60000, seen);
  pollWait("gemini", 30000, 60000, seen);
  assert.equal(pollWait("gemini", 60000, 60000, seen), 0);
});

test("agents are counted separately, and the default is a minute", () => {
  const seen = new Map();
  assert.equal(pollWait("ox", 0, 60000, seen), 0);
  assert.equal(pollWait("claude", 1000, 60000, seen), 0);
  assert.equal(AGENT_POLL_MIN_MS, 60000);
});
