// Gmail OAuth server: the pieces that run without Google or Cloudflare.
//
//   node --test gmail-mcp/test/
//
// Covered: token sealing, the consent URL, Gmail REST calls against a mocked
// fetch, the MCP tools against a fake token source, and the Worker's routes with
// a fake Durable Object. Not covered: a real Google consent flow (needs the
// client id/secret) and the real Durable Object SQL (needs wrangler).
import { test } from "node:test";
import assert from "node:assert/strict";
import { seal, unseal, authUrl, SCOPES } from "../lib/oauth.mjs";
import { listMessages, readMessage, sendMessage } from "../lib/gmail.mjs";
import { registerGmailTools } from "../lib/server.mjs";
import worker from "../worker.mjs";

// ---- token sealing ----

test("seal/unseal round-trips a refresh token", async () => {
  const sealed = await seal("a-long-secret", "1//refresh-token");
  assert.match(sealed, /^enc:/);
  assert.ok(!sealed.includes("refresh-token"));
  assert.equal(await unseal("a-long-secret", sealed), "1//refresh-token");
});

test("unseal refuses the wrong key", async () => {
  const sealed = await seal("right", "token");
  await assert.rejects(() => unseal("wrong", sealed));
});

test("without TOKEN_KEY the token is stored plainly, and still readable", async () => {
  const sealed = await seal("", "token");
  assert.equal(sealed, "plain:token");
  assert.equal(await unseal("", sealed), "token");
});

// ---- the consent URL ----

test("authUrl carries the client, redirect, scopes, offline access and state", () => {
  const u = new URL(authUrl({ GOOGLE_CLIENT_ID: "cid", GOOGLE_REDIRECT_URI: "https://x/callback" }, "work"));
  assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(u.searchParams.get("client_id"), "cid");
  assert.equal(u.searchParams.get("redirect_uri"), "https://x/callback");
  assert.equal(u.searchParams.get("response_type"), "code");
  assert.equal(u.searchParams.get("access_type"), "offline");
  assert.equal(u.searchParams.get("prompt"), "consent");
  assert.equal(u.searchParams.get("state"), "work");
  assert.deepEqual(u.searchParams.get("scope").split(" "), SCOPES);
});

// ---- Gmail REST, with fetch mocked ----

function mockFetch(routes) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    for (const [match, reply] of routes) if (u.includes(match)) return reply(u, init);
    return new Response("{}", { status: 404 });
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

test("listMessages lists ids then fetches each header set", async () => {
  const f = mockFetch([
    ["/messages?", () => json({ messages: [{ id: "m1" }, { id: "m2" }] })],
    ["/messages/m1", () => json({ id: "m1", threadId: "t1", labelIds: ["UNREAD"], snippet: "hi", payload: { headers: [{ name: "From", value: "ada@example.com" }, { name: "Subject", value: "Hello" }, { name: "Date", value: "Mon, 1 Dec 2026" }] } })],
    ["/messages/m2", () => json({ id: "m2", threadId: "t2", labelIds: [], snippet: "yo", payload: { headers: [{ name: "From", value: "bob@example.com" }] } })],
  ]);
  try {
    const r = await listMessages("tok", { query: "is:unread", limit: 5 });
    assert.equal(r.ok, true);
    assert.equal(r.messages.length, 2);
    assert.equal(r.messages[0].from, "ada@example.com");
    assert.equal(r.messages[0].subject, "Hello");
    assert.equal(r.messages[0].unread, true);
    assert.equal(r.messages[1].subject, "(no subject)");
    assert.equal(f.calls[0].init.headers.authorization, "Bearer tok");
    assert.match(f.calls[0].url, /maxResults=5/);
    assert.match(f.calls[0].url, /q=is%3Aunread/);
  } finally { f.restore(); }
});

test("readMessage extracts the text/plain body from a multipart message", async () => {
  const body = Buffer.from("the answer is 42", "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
  const f = mockFetch([
    ["/messages/x1", () => json({ id: "x1", payload: { headers: [{ name: "Subject", value: "Re" }], parts: [{ mimeType: "text/html", body: { data: "aGk" } }, { mimeType: "text/plain", body: { data: body } }] } })],
  ]);
  try {
    const r = await readMessage("tok", { id: "x1" });
    assert.equal(r.ok, true);
    assert.equal(r.message.body, "the answer is 42");
  } finally { f.restore(); }
});

test("sendMessage posts a base64url RFC822 message", async () => {
  const f = mockFetch([["/messages/send", () => json({ id: "sent1" })]]);
  try {
    const r = await sendMessage("tok", { to: "a@b.c", subject: "Hi", body: "line one" });
    assert.deepEqual(r, { ok: true, id: "sent1" });
    const sent = JSON.parse(f.calls[0].init.body);
    const raw = atob(sent.raw.replace(/-/g, "+").replace(/_/g, "/"));
    assert.match(raw, /To: a@b\.c/);
    assert.match(raw, /Subject: Hi/);
    assert.match(raw, /line one/);
  } finally { f.restore(); }
});

test("a Gmail error comes back as { ok:false, error } with Google's message", async () => {
  const f = mockFetch([["/messages?", () => json({ error: { message: "insufficientPermissions" } }, 403)]]);
  try {
    const r = await listMessages("tok", {});
    assert.deepEqual(r, { ok: false, error: "insufficientPermissions" });
  } finally { f.restore(); }
});

// ---- the MCP tools ----

// A stand-in for the SDK's McpServer: records tools by name.
function fakeServer() {
  const tools = {};
  return { tools, registerTool: (name, config, cb) => { tools[name] = { config, cb }; } };
}

test("the tools register and answer with the token source's data", async () => {
  const server = fakeServer();
  registerGmailTools(server, async (email) => (email ? { ok: true, access_token: "tok" } : { accounts: ["a@gmail.com", "b@gmail.com"] }));
  assert.deepEqual(Object.keys(server.tools).sort(), ["listAccounts", "listMessages", "readMessage", "restoreMessages", "scanSenders", "sendMessage", "trashMessages"]);

  const f = mockFetch([["/messages?", () => json({ messages: [] })]]);
  try {
    const out = await server.tools.listMessages.cb({ account: "a@gmail.com" });
    assert.equal(out.content[0].type, "text");
    assert.deepEqual(JSON.parse(out.content[0].text), []);
  } finally { f.restore(); }

  const accounts = await server.tools.listAccounts.cb({});
  assert.deepEqual(JSON.parse(accounts.content[0].text), ["a@gmail.com", "b@gmail.com"]);
});

test("a tool with no token for the account reports the error, not a crash", async () => {
  const server = fakeServer();
  registerGmailTools(server, async () => ({ ok: false, error: "no Gmail account connected for z@x" }));
  const out = await server.tools.listMessages.cb({ account: "z@x" });
  assert.deepEqual(JSON.parse(out.content[0].text), { ok: false, error: "no Gmail account connected for z@x" });
});

// ---- the Worker's routes ----

// A fake Durable Object: an in-memory token table with the same ops. Like the
// real stub it takes fetch(urlOrRequest, init), with the body in init.
function fakeEnv(extra = {}) {
  const rows = new Map();
  const obj = {
    async fetch(input, init = {}) {
      const u = new URL(typeof input === "string" ? input : input.url);
      const jsonBody = async () => JSON.parse(init.body ?? (typeof input === "string" ? "{}" : await input.text()));
      if (u.pathname === "/save") {
        const b = await jsonBody();
        rows.set(b.email.toLowerCase(), { email: b.email.toLowerCase(), scope: b.scope || "", connected_at: "2026-12-12T00:00:00Z" });
        return Response.json({ ok: true, email: b.email.toLowerCase() });
      }
      if (u.pathname === "/list") return Response.json([...rows.values()]);
      if (u.pathname === "/remove") { const b = await jsonBody(); rows.delete(String(b.email).toLowerCase()); return Response.json({ ok: true }); }
      if (u.pathname === "/token") {
        const email = u.searchParams.get("email");
        if (!rows.has(email)) return Response.json({ ok: false, error: "no Gmail account connected for " + email }, { status: 404 });
        return Response.json({ ok: true, access_token: "access-for-" + email });
      }
      return new Response("not found", { status: 404 });
    },
  };
  return { rows, GMAIL_TOKENS: { idFromName: (n) => n, get: () => obj }, MCP_BEARER: "sekrit", ...extra };
}

test("the Worker: /connect explains, /accounts lists, /start redirects to Google", async () => {
  const env = fakeEnv({ GOOGLE_CLIENT_ID: "cid", GOOGLE_REDIRECT_URI: "https://x/callback" });

  const connect = await worker.fetch(new Request("https://w/connect"), env);
  assert.equal(connect.status, 200);
  assert.match(await connect.text(), /Connect a Gmail account/);

  assert.equal((await worker.fetch(new Request("https://w/accounts"), env)).status, 404, "whose mail is here is nobody else's business");
  const accounts = await worker.fetch(new Request("https://w/accounts", { headers: { authorization: "Bearer sekrit" } }), env);
  assert.match(await accounts.text(), /No Gmail accounts connected yet/);

  const start = await worker.fetch(new Request("https://w/start?label=work"), env);
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get("location"));
  assert.equal(to.searchParams.get("state"), "work");
  assert.equal(to.searchParams.get("redirect_uri"), "https://x/callback");

  const missing = await worker.fetch(new Request("https://w/nope"), env);
  assert.equal(missing.status, 404);
});

test("the Worker: /mcp needs the bearer token", async () => {
  const env = fakeEnv();
  const no = await worker.fetch(new Request("https://w/mcp", { method: "POST", body: "{}" }), env);
  assert.equal(no.status, 401);
  const wrong = await worker.fetch(new Request("https://w/mcp", { method: "POST", body: "{}", headers: { authorization: "Bearer nope" } }), env);
  assert.equal(wrong.status, 401);
});

test("the Worker: /callback stores the account, /accounts/remove forgets it", async () => {
  const f = mockFetch([
    ["oauth2.googleapis.com/token", () => json({ refresh_token: "rt", access_token: "at", expires_in: 3600, scope: "s" })],
    ["oauth2/v3/userinfo", () => json({ email: "Tony@Gmail.com" })],
  ]);
  const env = fakeEnv({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs", GOOGLE_REDIRECT_URI: "https://x/callback" });
  try {
    const cb = await worker.fetch(new Request("https://w/callback?code=abc"), env);
    assert.equal(cb.status, 200);
    assert.match(await cb.text(), /Tony@Gmail\.com/);
    assert.equal(env.rows.has("tony@gmail.com"), true);

    const list = await worker.fetch(new Request("https://w/accounts", { headers: { authorization: "Bearer sekrit" } }), env);
    assert.match(await list.text(), /tony@gmail\.com/);

    const bad = await worker.fetch(new Request("https://w/accounts/remove", { method: "POST", body: JSON.stringify({ email: "tony@gmail.com" }) }), env);
    assert.equal(bad.status, 404); assert.equal(env.rows.size, 1);
    const rm = await worker.fetch(new Request("https://w/accounts/remove", { method: "POST", headers: { authorization: "Bearer sekrit" }, body: JSON.stringify({ email: "tony@gmail.com" }) }), env);
    assert.equal(rm.status, 200);
    assert.equal(env.rows.size, 0);
  } finally { f.restore(); }
});

test("the Worker: a Google error on /callback is shown, not stored", async () => {
  const env = fakeEnv();
  const cb = await worker.fetch(new Request("https://w/callback?error=access_denied"), env);
  assert.equal(cb.status, 400);
  assert.match(await cb.text(), /access_denied/);
  assert.equal(env.rows.size, 0);
});
