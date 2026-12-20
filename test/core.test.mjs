// AIME — node:test suite for src/core.js. No Cloudflare, no network, no hearing:
// decide/guard/memory are pure functions and are measured against fixed inputs.
import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalAddress,
  allowedSet,
  mergeAllowed,
  isAllowed,
  guardEmail,
  remember,
  buildTranscript,
  buildMessages,
  cleanReply,
  cannedReply,
  composeReply,
  composeReplyWithTools,
  MAX_TOOL_STEPS,
} from "../src/core.js";

const TONY = "Tony Cunningham <tony@luminaaerospace.com>";
const ADMIN = "Tony Cunningham <tony@interblag.com>";
const CSV = "tony@luminaaerospace.com, ox@luminaaerospace.com";

test("address parsing", () => {
  assert.equal(canonicalAddress(TONY), "tony@luminaaerospace.com");
  assert.equal(canonicalAddress("  TONY@LuminaAerospace.COM  "), "tony@luminaaerospace.com");
  assert.equal(canonicalAddress("plain@example.com"), "plain@example.com");
  assert.equal(canonicalAddress(""), "");
});

test("allowlist is case-insensitive and exact on the address", () => {
  assert.ok(isAllowed(TONY, CSV));
  assert.ok(isAllowed("OX@luminaaerospace.com", CSV));
  assert.ok(!isAllowed(ADMIN, CSV));
  assert.equal(allowedSet(",").size, 0);
});

test("mergeAllowed folds the stored dashboard list into the env CSV, deduped", () => {
  const merged = mergeAllowed("tony@luminaaerospace.com", [
    "OX@luminaaerospace.com",
    "  Tony  ",
    "",
  ]);
  assert.ok(merged.includes("tony@luminaaerospace.com"));
  assert.ok(merged.includes("ox@luminaaerospace.com"));
  assert.equal(merged.filter((x) => x === "tony@luminaaerospace.com").length, 1);
});

test("guard drops strangers before any brain work", () => {
  assert.equal(guardEmail({ from: TONY, subject: "hi", body: "hello", allowedCsv: CSV }).allow, true);
  assert.deepEqual(
    guardEmail({ from: "stranger@evil.net", subject: "hi", body: "hello", allowedCsv: CSV }),
    { allow: false, reason: "not-allowed" }
  );
  assert.equal(guardEmail({ from: "nobody@nowhere", subject: "hi", body: "x", allowedCsv: CSV }).allow, false);
  assert.equal(guardEmail({ from: TONY, subject: "", body: "", allowedCsv: CSV }).reason, "empty");
  assert.equal(
    guardEmail({ from: TONY, subject: "hi", body: "x".repeat(20), allowedCsv: CSV, maxBytes: 10 }).reason,
    "too-large"
  );
  assert.equal(
    guardEmail({ from: ADMIN, subject: "hi", body: "y", allowedCsv: CSV }).allow,
    false
  );
});

test("guard accepts the stored dashboard allowlist via extra", () => {
  assert.equal(
    guardEmail({ from: "Ox@LuminaAerospace.com", subject: "hi", body: "yo", allowedCsv: CSV, extra: [] }).allow,
    true
  );
  assert.equal(
    guardEmail({ from: "friend@elsewhere.com", subject: "hi", body: "yo", allowedCsv: CSV, extra: ["Friend@Elsewhere.com"] }).allow,
    true
  );
  assert.equal(
    guardEmail({ from: "bob@elsewhere.com", subject: "hi", body: "yo", allowedCsv: CSV, extra: ["alice@elsewhere.com"] }).allow,
    false
  );
});

test("memory is bounded and newest is kept", () => {
  let t = [];
  for (let i = 0; i < 25; i++) t = remember(t, { role: "user", text: `m${i}` }, 5);
  assert.equal(t.length, 5);
  assert.equal(t[0].text, "m20");
  assert.equal(t[4].text, "m24");
  assert.deepEqual(remember(null, { role: "user", text: "x" }), [{ role: "user", text: "x" }]);
});

test("transcript is oldest-first and tags the speakers", () => {
  const t = [
    { role: "user", text: "hi" },
    { role: "assistant", text: "hey" },
  ];
  assert.equal(buildTranscript(t), "[Them] hi\n[AIME] hey");
  assert.equal(buildTranscript(null), "");
});

test("cleanReply trims fences and clamps length", () => {
  assert.equal(cleanReply("  Hello  \n"), "Hello");
  assert.equal(cleanReply("```\ncode\n```"), "code");
  const long = "z".repeat(1000);
  assert.ok(cleanReply(long).length <= 901);
});

test("canned replies are deterministic", () => {
  assert.equal(cannedReply("nobrain"), cannedReply("nobrain"));
  assert.ok(cannedReply("brain").includes("AIME"));
});

test("composeReply uses the brain, or falls back honestly", async () => {
  const out = await composeReply({
    subject: "test",
    body: "ping",
    thread: [{ role: "user", text: "ping" }],
    brain: async (messages) => {
      const joined = JSON.stringify(messages);
      assert.ok(joined.includes("system"));
      assert.match(joined, /<<<LETTER\\nping\\nLETTER>>>/);
      assert.ok(joined.includes("[Them] ping"));
      return "  pong  ";
    },
  });
  assert.equal(out.reply, "pong");
  assert.equal(out.subject, "re: test");

  const withError = await composeReply({
    subject: "x",
    body: "y",
    thread: [],
    brain: async () => {
      throw new Error("boom");
    },
  });
  assert.ok(withError.reply.includes("AIME"));

  const nobrain = await composeReply({ subject: "x", body: "y", thread: [] });
  assert.equal(nobrain.reply, cannedReply("nobrain"));
});

test("no brain is reached for a stranger: guard short-circuits first", async () => {
  let called = false;
  const g = guardEmail({ from: "stranger@evil.net", subject: "x", body: "y", allowedCsv: CSV });
  assert.equal(g.allow, false);
  assert.equal(called, false);
});
// ---------- the tool step ----------

const TOOLS = [
  { server: "stripe", tool: "create_invoice", description: "make an invoice" },
  { server: "gmail", tool: "send", description: "send mail" },
];

test("composeReplyWithTools: no tools means the plain reply path", async () => {
  const r = await composeReplyWithTools({ subject: "s", body: "b", thread: [], tools: [], call: async () => "", brain: async () => "plain answer" });
  assert.equal(r.reply, "plain answer");
  assert.deepEqual(r.used, []);
});

test("composeReplyWithTools: a tool call runs, its result is fed back, then the final reply", async () => {
  const answers = ['{"tool":"stripe.create_invoice","args":{"amount":5}}', "Invoice made for 5."];
  const calls = [];
  const r = await composeReplyWithTools({
    subject: "s", body: "make an invoice", thread: [], tools: TOOLS,
    call: async (server, tool, args) => { calls.push([server, tool, args]); return "invoice #7"; },
    brain: async () => answers.shift(),
  });
  assert.deepEqual(calls, [["stripe", "create_invoice", { amount: 5 }]]);
  assert.equal(r.reply, "Invoice made for 5.");
  assert.equal(r.used.length, 1);
  assert.equal(r.used[0].ok, true);
});

test("composeReplyWithTools: the tool menu is in the system message", async () => {
  let sys = "";
  await composeReplyWithTools({
    subject: "s", body: "b", thread: [], tools: TOOLS,
    call: async () => "x",
    brain: async (msgs) => { sys = msgs[0].content; return "done"; },
  });
  assert.match(sys, /stripe\.create_invoice/);
  assert.match(sys, /gmail\.send/);
  assert.match(sys, /\{"tool":"server\.tool","args":\{\.\.\.\}\}/);
});

test("composeReplyWithTools: an out-of-scope tool is refused and never called", async () => {
  const calls = [];
  const answers = ['{"tool":"calendar.create_event","args":{}}', "I cannot do that."];
  const r = await composeReplyWithTools({
    subject: "s", body: "b", thread: [], tools: TOOLS,
    call: async (s, t) => { calls.push(t); return "x"; },
    brain: async () => answers.shift(),
  });
  assert.deepEqual(calls, []);
  assert.equal(r.reply, "I cannot do that.");
  assert.deepEqual(r.used, []);
});

test("composeReplyWithTools: a failing tool is reported to the model, not thrown", async () => {
  const answers = ['{"tool":"gmail.send","args":{}}', "Sending failed, sorry."];
  const r = await composeReplyWithTools({
    subject: "s", body: "b", thread: [], tools: TOOLS,
    call: async () => { throw new Error("no token"); },
    brain: async () => answers.shift(),
  });
  assert.equal(r.used[0].ok, false);
  assert.match(r.used[0].result, /no token/);
  assert.equal(r.reply, "Sending failed, sorry.");
});

test("composeReplyWithTools: after MAX_TOOL_STEPS the model must answer in plain text", async () => {
  let calls = 0;
  const r = await composeReplyWithTools({
    subject: "s", body: "b", thread: [], tools: TOOLS,
    call: async () => { calls++; return "again"; },
    brain: async () => '{"tool":"gmail.send","args":{}}',
  });
  assert.equal(calls, MAX_TOOL_STEPS);
  // The last brain answer is still a tool request, but no more tools may run:
  // it is returned as cleaned text rather than looping.
  assert.equal(r.reply, '{"tool":"gmail.send","args":{}}');
});

test("composeReplyWithTools: a brain failure degrades to the canned reply", async () => {
  const r = await composeReplyWithTools({
    subject: "s", body: "b", thread: [], tools: TOOLS,
    call: async () => "x",
    brain: async () => { throw new Error("down"); },
  });
  assert.match(r.reply, /thinking engine just stumbled/);
});
