import test from "node:test";
import assert from "node:assert/strict";
import { parseFacts, normalizeFact, renderFacts, MAX_FACTS_IN_PROMPT, FACT_MAX_LEN, EXTRACT_PROMPT } from "../src/memory.js";

test("parseFacts keeps only explicit fact lines", () => {
  const out = parseFacts([
    "fact: Ada Lovelace teaches at the University of London",
    "- works on analytical engines",
    "* prefers short replies",
    "She asked about pricing today",
    "1. a numbered fact is not a fact line",
    "no facts",
  ].join("\n"));
  assert.deepEqual(out, [
    "Ada Lovelace teaches at the University of London",
    "works on analytical engines",
    "prefers short replies",
  ]);
});
test("parseFacts dedupes after normalizing whitespace and case-preserves", () => {
  const out = parseFacts("fact: Ada teaches   at London\nfact: Ada teaches at London");
  assert.equal(out.length, 1);
  assert.equal(out[0], "Ada teaches at London");
});
test("parseFacts on empty or nonsense is empty, never throws", () => {
  assert.deepEqual(parseFacts(""), []);
  assert.deepEqual(parseFacts(null), []);
  assert.deepEqual(parseFacts("no facts"), []);
  assert.deepEqual(parseFacts("nothing durable here\njust prose"), []);
});
test("parseFacts clamps each fact", () => {
  const long = "x".repeat(500);
  const out = parseFacts("fact: " + long);
  assert.equal(out.length, 1);
  assert.equal(out[0].length, FACT_MAX_LEN);
});
test("normalizeFact collapses whitespace and trims", () => {
  assert.equal(normalizeFact("  a\t b\n c  "), "a b c");
  assert.equal(normalizeFact(null), "");
});
test("renderFacts: newest first, capped, skips empty rows", () => {
  const rows = Array.from({ length: MAX_FACTS_IN_PROMPT + 5 }, (_, i) => ({ fact: "f" + i }));
  rows.splice(2, 0, { fact: "" }, null);
  const text = renderFacts(rows);
  const lines = text.split("\n");
  assert.equal(lines.length, MAX_FACTS_IN_PROMPT);
  assert.equal(lines[0], "- f0");
  assert.ok(lines.every((l) => l.startsWith("- ") && l.length > 2));
});
test("renderFacts on nothing is the empty string", () => {
  assert.equal(renderFacts([]), "");
  assert.equal(renderFacts(null), "");
  assert.equal(renderFacts([{ fact: "" }, {}]), "");
});
test("renderFacts keeps profile facts ahead of learned ones when the cap is full", () => {
  const rows = Array.from({ length: MAX_FACTS_IN_PROMPT }, (_, i) => ({ fact: "f" + i, source: "email" }));
  rows.push({ fact: "Tony is a singer", source: "profile" });
  const lines = renderFacts(rows).split("\n");
  assert.equal(lines.length, MAX_FACTS_IN_PROMPT);
  assert.equal(lines[0], "- Tony is a singer");
  assert.equal(lines[1], "- f0");
});
test("renderFacts ranks profile, then guidance, then the rest, newest first within a tier", () => {
  const rows = [
    { fact: "mail fact", source: "email" },
    { fact: "never go to bed", source: "guidance" },
    { fact: "Tony is a singer", source: "profile" },
    { fact: "note fact", source: "obsidian:x.md" },
    { fact: "never suggest a break", source: "guidance" },
  ];
  assert.equal(renderFacts(rows), "- Tony is a singer\n- never go to bed\n- never suggest a break\n- mail fact\n- note fact");
});
test("the extraction prompt demands durable facts and nothing invented", () => {
  assert.match(EXTRACT_PROMPT, /WILL STILL MATTER WEEKS LATER/);
  assert.match(EXTRACT_PROMPT, /never invent/);
  assert.match(EXTRACT_PROMPT, /no facts/);
});
