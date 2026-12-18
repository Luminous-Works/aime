// AIME desk: what counts as urgent, and how a label decides it matches a
// message. Both are pure, so they are tested without a database or a network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { labelMatches, rankMessage, cleanColor } from "../src/desk.js";

test("rankMessage: a known person's unread reply is urgent", () => {
  const m = {
    from: "alfie@atlassian.com",
    subject: "Re: the contract",
    preview: "Signed and returned",
    unread: true,
    at: new Date().toISOString(),
  };
  const r = rankMessage(m, { known: true });
  assert.equal(r.rank, "urgent");
  assert.ok(r.score >= 40);
});

test("rankMessage: a newsletter is not urgent, and reads later", () => {
  const m = {
    from: "news@shop.com",
    subject: "This week's digest",
    preview: "Unsubscribe any time",
    unread: false,
    at: new Date(Date.now() - 40 * 86400000).toISOString(),
  };
  const r = rankMessage(m);
  assert.equal(r.rank, "later");
});

test("rankMessage: a pinned person outranks a plain known one", () => {
  const m = { from: "a@x", subject: "hi", unread: false, at: new Date().toISOString() };
  const known = rankMessage(m, { known: true });
  const pinned = rankMessage(m, { known: true, pinned: true });
  assert.ok(pinned.score > known.score);
});

test("labelMatches: every word of the label has to appear, as written", () => {
  const m = { from: "Devpost <no-reply@devpost.com>", subject: "And the winner is...", preview: "Meta VR hackathon" };
  // "hackathon" is in the preview but "hackathons" (the label as typed) is not:
  // the match is a plain substring, not a stem.
  assert.equal(labelMatches("Hackathons", m), false);
  assert.equal(labelMatches("hackathon", m), true);
  assert.equal(labelMatches("Devpost", m), true);
  assert.equal(labelMatches("Music DSP", m), false);
  assert.equal(labelMatches("", m), false);
});

test("labelMatches: punctuation in the label is just a word break", () => {
  const m = { from: "aime@agents.x", subject: "Music & DSP weekly", preview: "" };
  assert.equal(labelMatches("Music & DSP", m), true);
});

test("cleanColor takes the presets, any hex, and falls back on nonsense", () => {
  assert.equal(cleanColor("gold"), "gold");
  assert.equal(cleanColor("#FF8800"), "#ff8800");
  assert.equal(cleanColor("#f80"), "#f80");
  assert.equal(cleanColor("chartreuse", "blue"), "blue");
  assert.equal(cleanColor("", "green"), "green");
});

test("rankMessage says why: every point it adds or takes away has a reason in words", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const r = rankMessage({ subject: "Re: invoice due", unread: true, at: "2026-12-18T10:00:00Z" }, { known: true, now });
  assert.equal(r.rank, "urgent");
  assert.deepEqual(r.why, ["in your address book", 'mentions "invoice"', "unread", "a reply in a thread", "arrived today"]);
  const n = rankMessage({ subject: "Weekly digest", at: "2026-11-01T10:00:00Z" }, { now });
  assert.ok(n.why.includes("looks like a newsletter"));
});
