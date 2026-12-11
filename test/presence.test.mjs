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
