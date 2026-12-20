import test from "node:test";
import assert from "node:assert/strict";
import { rpc, initRequest, parseRpc, parseServer, canUse, scopedTools, callMcp, listServerTools, resultText, MCP_PROTOCOL_VERSION } from "../src/mcp.js";

// ---------- JSON-RPC ----------

test("rpc builds a JSON-RPC 2.0 request and omits empty params", () => {
  assert.deepEqual(rpc(1, "tools/list", {}), { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  assert.deepEqual(rpc(2, "ping"), { jsonrpc: "2.0", id: 2, method: "ping" });
});

test("initRequest carries the protocol version and the client name", () => {
  const m = initRequest(7);
  assert.equal(m.id, 7);
  assert.equal(m.method, "initialize");
  assert.equal(m.params.protocolVersion, MCP_PROTOCOL_VERSION);
  assert.equal(m.params.clientInfo.name, "AIME");
});

test("parseRpc returns the result, the error, or a clean failure", () => {
  assert.deepEqual(parseRpc('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}', 1), { ok: true, result: { ok: true } });
  assert.deepEqual(parseRpc('{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"no such method"}}', 1), { ok: false, error: "no such method" });
  assert.deepEqual(parseRpc("not json", 1), { ok: false, error: "bad json" });
  assert.deepEqual(parseRpc("", 1), { ok: false, error: "bad json" });
  assert.deepEqual(parseRpc("null", 1), { ok: false, error: "empty response" });
});

test("parseRpc picks the matching id out of a batch", () => {
  const batch = JSON.stringify([{ jsonrpc: "2.0", id: 9, result: { other: true } }, { jsonrpc: "2.0", id: 4, result: { mine: true } }]);
  assert.deepEqual(parseRpc(batch, 4), { ok: true, result: { mine: true } });
});

// ---------- the registry ----------

test("parseServer cleans a row and derives the Worker secret name", () => {
  const r = parseServer({ name: "Stripe", url: "https://mcp.stripe.com", auth_header: "Authorization", agents: ["Claude", "claude", "ox"] });
  assert.ok(r.ok);
  assert.equal(r.server.name, "stripe");
  assert.equal(r.server.secret, "MCP_AUTH_STRIPE");
  assert.deepEqual(r.server.agents, ["claude", "ox"]);
  assert.equal(r.server.enabled, true);
});

test("parseServer turns dashes into underscores for the secret name", () => {
  const r = parseServer({ name: "my-gateway", url: "http://127.0.0.1:8811/mcp" });
  assert.ok(r.ok);
  assert.equal(r.server.secret, "MCP_AUTH_MY_GATEWAY");
});

test("parseServer rejects a bad name, a bad url and a bad header", () => {
  assert.equal(parseServer({ name: "1bad", url: "https://x" }).ok, false);
  assert.equal(parseServer({ name: "ok", url: "ftp://x" }).ok, false);
  assert.equal(parseServer({ name: "ok", url: "https://x", auth_header: "bad header!" }).ok, false);
});

test("canUse: the owner may use an enabled server; agents follow the allowlist", () => {
  const shared = { name: "stripe", enabled: true, agents: [] };
  const scoped = { name: "stripe", enabled: true, agents: ["claude"] };
  const off = { name: "stripe", enabled: false, agents: [] };
  assert.equal(canUse(shared, "owner").ok, true);
  assert.equal(canUse(shared, "ox").ok, true);
  assert.equal(canUse(scoped, "claude").ok, true);
  assert.deepEqual(canUse(scoped, "ox"), { ok: false, reason: "not-allowed" });
  assert.deepEqual(canUse(off, "claude"), { ok: false, reason: "disabled" });
  assert.deepEqual(canUse(null, "claude"), { ok: false, reason: "unknown-server" });
});

test("scopedTools: an agent sees only the tools of servers it may use", () => {
  const servers = [
    { name: "stripe", enabled: true, agents: ["claude"], tools: [{ name: "create_invoice" }, { name: "list_charges" }] },
    { name: "gmail", enabled: true, agents: [], tools: [{ name: "send" }] },
    { name: "calendar", enabled: true, agents: ["ox"], tools: [{ name: "create_event" }] },
  ];
  const claude = scopedTools(servers, "claude").map((t) => t.server + "." + t.tool);
  assert.deepEqual(claude, ["stripe.create_invoice", "stripe.list_charges", "gmail.send"]);
  const ox = scopedTools(servers, "ox").map((t) => t.server + "." + t.tool);
  assert.deepEqual(ox, ["gmail.send", "calendar.create_event"]);
});

// ---------- network (stubbed fetch, no real server) ----------

const withFetch = async (fn, run) => {
  const saved = globalThis.fetch;
  globalThis.fetch = fn;
  try { return await run(); } finally { globalThis.fetch = saved; }
};

test("callMcp sends the JSON-RPC body and the auth header, and parses the reply", async () => {
  let seen = null;
  const out = await withFetch(
    async (url, opts) => { seen = { url, opts }; return new Response('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}', { status: 200, headers: { "content-type": "application/json" } }); },
    () => callMcp({ name: "stripe", url: "https://mcp.example.test", auth_header: "Authorization" }, "tools/list", {}, "sk_test", { id: 1 }),
  );
  assert.deepEqual(out, { ok: true, result: { tools: [] } });
  assert.equal(seen.url, "https://mcp.example.test");
  assert.equal(seen.opts.headers.authorization, "Bearer sk_test");
  assert.deepEqual(JSON.parse(seen.opts.body), { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
});

test("callMcp: no header is sent when the server needs no auth", async () => {
  let headers = null;
  await withFetch(
    async (url, opts) => { headers = opts.headers; return new Response('{"jsonrpc":"2.0","id":1,"result":{}}', { status: 200 }); },
    () => callMcp({ name: "local", url: "http://127.0.0.1:9999", auth_header: "" }, "ping", {}, "", { id: 1 }),
  );
  assert.equal(headers.authorization, undefined);
});

test("callMcp reports an http error, a timeout and a network failure cleanly", async () => {
  assert.deepEqual(await withFetch(async () => new Response("nope", { status: 500 }), () => callMcp({ url: "https://x.test" }, "ping", {}, "", { id: 1 })), { ok: false, error: "http 500" });
  const slow = (url, opts) => new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  assert.deepEqual(await withFetch(slow, () => callMcp({ url: "https://x.test" }, "ping", {}, "", { id: 1, timeoutMs: 20 })), { ok: false, error: "timeout" });
  assert.deepEqual(await withFetch(async () => { throw new Error("dns"); }, () => callMcp({ url: "https://x.test" }, "ping", {}, "", { id: 1 })), { ok: false, error: "dns" });
});

test("callMcp reads a streamable-http SSE reply", async () => {
  const sse = 'event: message\ndata: {"jsonrpc":"2.0","id":5,"result":{"content":[{"type":"text","text":"hi"}]}}\n\n';
  const out = await withFetch(
    async () => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }),
    () => callMcp({ url: "https://x.test" }, "tools/call", { name: "t", arguments: {} }, "", { id: 5 }),
  );
  assert.deepEqual(out, { ok: true, result: { content: [{ type: "text", text: "hi" }] } });
});

test("listServerTools handshakes first, then lists, and clamps the rows", async () => {
  const calls = [];
  const out = await withFetch(
    async (url, opts) => {
      const m = JSON.parse(opts.body);
      calls.push(m.method);
      if (m.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: MCP_PROTOCOL_VERSION } }), { status: 200 });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "send", description: "x".repeat(900) }, { name: "" }] } }), { status: 200 });
    },
    () => listServerTools({ name: "gmail", url: "https://x.test" }, ""),
  );
  assert.deepEqual(calls, ["initialize", "tools/list"]);
  assert.equal(out.ok, true);
  assert.equal(out.tools.length, 1);
  assert.equal(out.tools[0].name, "send");
  assert.equal(out.tools[0].description.length, 400);
});

test("resultText flattens MCP content to plain text and falls back to structuredContent", () => {
  assert.equal(resultText({ content: [{ type: "text", text: "hello" }, { type: "image" }, { type: "text", text: "world" }] }), "hello\n[image]\nworld");
  assert.equal(resultText({ structuredContent: { n: 1 } }), '{"n":1}');
  assert.equal(resultText(null), "");
  assert.equal(resultText({ content: [{ type: "text", text: "x".repeat(9000) }] }).length, 4000);
});

test("callMcp also reads SSE from a server that sends no event-stream content type", async () => {
  const sse = 'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"serverInfo":{"name":"Docker AI MCP Gateway"}}}\n\n';
  const out = await withFetch(
    async () => new Response(sse, { status: 200 }),
    () => callMcp({ url: "http://127.0.0.1:1/mcp" }, "initialize", {}, "", { id: 2 }),
  );
  assert.deepEqual(out, { ok: true, result: { serverInfo: { name: "Docker AI MCP Gateway" } } });
});
