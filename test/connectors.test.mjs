import test from "node:test";
import assert from "node:assert/strict";
import { noteText, classifyNote, noteToFacts, vaultToFacts } from "../src/connectors.js";

const NOTE = [
  "---",
  "name: User role",
  "type: user",
  "---",
  "Tyrone A. Cunningham is the founder and sole inventor of Luminous.Works LLC.",
  "He operates from Kingston, JM.",
  "",
  "## Details",
  "- Prefers short replies, hates dependency bloat in every product.",
  "| a | table | row |",
  "```",
  "code that is not a fact",
  "```",
  "See [[Some Other Note|the other note]].",
].join("\n");

test("noteText strips frontmatter, code fences, tables stay, wiki links keep their label", () => {
  const t = noteText(NOTE);
  assert.ok(!t.includes("name: User role"));
  assert.ok(!t.includes("code that is not a fact"));
  assert.ok(t.includes("the other note"));
  assert.ok(t.includes("Tyrone A. Cunningham is the founder"));
});

test("classifyNote: User is profile, Feedback is guidance, Projects/References are notes", () => {
  assert.equal(classifyNote("Claude Memory/User/user_role.md", "").kind, "profile");
  assert.equal(classifyNote("Claude Memory/Feedback/feedback_x.md", "").kind, "guidance");
  assert.equal(classifyNote("anything.md", "feedback").kind, "guidance");
  assert.equal(classifyNote("anything.md", "user").kind, "profile");
  assert.equal(classifyNote("Claude Memory/Projects/project_plugin_map.md", "").kind, "note");
  assert.equal(classifyNote("Claude Memory/References/reference_app_paths.md", "").kind, "note");
  assert.equal(classifyNote("Welcome.md", "").kind, "note");
});

test("noteToFacts: one note becomes labelled sentences, fragments get a subject", () => {
  const facts = noteToFacts("Claude Memory/User/user_role.md", NOTE, "Ada");
  assert.ok(facts.length >= 2);
  assert.ok(facts.every((f) => f.startsWith("User role (profile): ")));
  assert.ok(facts.some((f) => f.includes("founder and sole inventor")));
  // A fragment without a subject is attached to the owner, never left bare.
  assert.ok(facts.some((f) => f.includes("Ada: Prefers short replies")));
  // Table rows and links-only lines are not facts.
  assert.ok(!facts.some((f) => f.includes("| a |")));
  assert.ok(!facts.every((f) => f.includes("http")));
});

test("noteToFacts: each fact fits the storage limit and a note yields at most six", () => {
  const lines = Array.from({ length: 20 }, (_, i) => "Sentence number " + i + " explains how the instrument's filter bank is wired to the modulator.");
  const facts = noteToFacts("Notes/x.md", lines.join(" "));
  assert.equal(facts.length, 6);
  assert.ok(facts.every((f) => f.length <= 160));
  // An over-long sentence is clamped, never dropped.
  const clamped = noteToFacts("Notes/x.md", "This one sentence keeps going far past the storage limit ".repeat(10) + ".");
  assert.equal(clamped.length, 1);
  assert.equal(clamped[0].length, 160);
});

test("noteToFacts: markdown emphasis is stripped and bare labels are dropped", () => {
  const md = "**Rule:** Never use the OS color picker in any Luminous product.\n**How to apply:**\n**Why:** It breaks the aesthetic.";
  const facts = noteToFacts("Claude Memory/Feedback/f.md", md);
  assert.ok(facts.some((f) => f.includes("Never use the OS color picker")));
  assert.ok(!facts.some((f) => f.includes("**")));
  assert.ok(!facts.some((f) => /How to apply:\s*$/.test(f)));
  assert.ok(facts.some((f) => f.includes("It breaks the aesthetic")));
});

test("noteToFacts: empty or nonsense notes are empty, never throw", () => {
  assert.deepEqual(noteToFacts("x.md", ""), []);
  assert.deepEqual(noteToFacts("x.md", "---\ntype: user\n---\n"), []);
  assert.deepEqual(noteToFacts("x.md", null), []);
});

test("vaultToFacts: skips non-markdown, tags profile vs note sources", () => {
  const out = vaultToFacts([
    { path: "Claude Memory/User/user_role.md", content: NOTE },
    { path: "Claude Memory/Projects/project_a.md", content: "The plugin map is the fastest way to find every instrument build." },
    { path: "image.png", content: "not a note" },
    { path: "Claude Memory/Feedback/f.md", content: "---\ntype: feedback\n---\nNever suggest going to bed; late nights are the best hours." },
  ]);
  assert.ok(out.some((f) => f.source === "profile"));
  assert.ok(out.some((f) => f.source === "guidance"));
  assert.ok(out.some((f) => f.source === "obsidian:Claude Memory/Projects/project_a.md"));
  assert.ok(!out.some((f) => f.fact.includes("not a note")));
});
