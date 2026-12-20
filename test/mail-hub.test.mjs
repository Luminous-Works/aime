// The mail helper and "Add your mail", without a mail server: who an address
// belongs to, how passwords are kept, who may ask, and that the page carries it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHub, detect, hubToken, serve } from "../scripts/mail-hub.mjs";
import { askHub, mailCall, mailboxName, serveMailboxes } from "../src/mailhub.js";
import { ADD_MAIL_CSS, ADD_MAIL_SCRIPT } from "../src/add-mail-view.js";
import { renderConsole } from "../src/console.js";

const mx = (...hosts) => async () => hosts.map((exchange) => ({ exchange }));
const scratch = () => mkdtempSync(join(tmpdir(), "aime-hub-"));

test("an address finds its provider, by domain or by who takes its mail", async () => {
  assert.equal((await detect("a@gmail.com", mx())).id, "gmail");
  assert.equal((await detect("a@yahoo.co.uk", mx())).id, "yahoo");
  assert.equal((await detect("me@mybusiness.com", mx("ASPMX.L.GOOGLE.COM."))).id, "gmail");
  assert.equal((await detect("me@corp.com", mx("corp-com.mail.protection.outlook.com"))).id, "outlook");
  assert.equal((await detect("me@own.org", mx("mx.own.org"))).guess, "own.org");
  // Looks like Google, is not: the password must not be sent on the strength of it.
  assert.equal((await detect("me@own.org", mx("evilgoogle.com"))).id, "other");
});

test("Outlook and a malformed address are turned away before any password is sent", async () => {
  const dir = scratch();
  const hub = createHub({ data: dir, key: randomBytes(32), mxOf: mx() });
  assert.match((await hub.handle("/connect", { address: "a@hotmail.com", password: "x" })).error, /Microsoft/);
  assert.match((await hub.handle("/connect", { address: "nope", password: "x" })).error, /email address/);
  assert.match((await hub.handle("/call", { tool: "listMessages", args: { account: "a@b.com" } })).error, /not connected/);
  assert.match((await hub.handle("/connect", { address: "a@own.org", password: "x", imap: { host: "127.0.0.1", port: 9 } })).error, /did not answer/);
  rmSync(dir, { recursive: true });
});

test("a password that cannot be decrypted is asked for again, not guessed at", async () => {
  const dir = scratch();
  const secret = randomBytes(60).toString("base64");
  writeFileSync(join(dir, "accounts.json"), JSON.stringify([{ address: "a@b.com", provider: "other", imap: {}, smtp: {}, secret }]));
  const hub = createHub({ data: dir, key: randomBytes(32), mxOf: mx() });
  assert.match((await hub.handle("/call", { tool: "listMessages", args: { account: "a@b.com" } })).error, /Connect it again/);
  assert.match((await hub.handle("/call", { tool: "constructor", args: { account: "a@b.com" } })).error, /unknown tool/);
  await hub.handle("/forget", { address: "a@b.com" });
  assert.equal(readFileSync(join(dir, "accounts.json"), "utf8"), "[]");
  rmSync(dir, { recursive: true });
});

test("only AIME is answered, and AIME finds its way in", async () => {
  const dir = scratch();
  const server = serve(createHub({ data: dir, key: randomBytes(32), mxOf: mx() }), hubToken("secret"));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  assert.equal((await fetch(base + "/detect", { method: "POST", body: "{}" })).status, 401);
  const env = { AIME_ADMIN_TOKEN: "secret", AIME_MAILHUB: base };
  assert.equal((await askHub(env, "/detect", { address: "a@gmail.com" })).provider.title, "Gmail");
  assert.equal((await askHub({ ...env, AIME_ADMIN_TOKEN: "other" }, "/detect", {})).ok, false);
  // A failure comes back as a failure, so it is never listed as a message.
  assert.equal((await mailCall(env, { server: "mailhub", tool: "listMessages", args: { account: "a@b.com" } })).ok, false);
  assert.equal(await mailCall(env, { server: "gmail" }, () => "elsewhere"), "elsewhere");
  server.close();
  rmSync(dir, { recursive: true });
});

test("an agent cannot add, see or remove the owner's mailboxes here", async () => {
  const r = await serveMailboxes(new Request("http://x/api/mailboxes", { method: "POST", body: "{}" }), {}, new URL("http://x/api/mailboxes"), { role: "agent", name: "claude" });
  assert.equal(r.status, 403);
});

test("a new mailbox gets a short name of its own", () => {
  const crew = [{ name: "claude", address: "claude" }];
  assert.equal(mailboxName("a@gmail.com", "gmail", crew), "gmail");
  assert.equal(mailboxName("owner@luminousworksllc.com", "gmail", crew), "luminousworksllc");
  assert.equal(mailboxName("b@gmail.com", "gmail", [{ name: "gmail", address: "a@gmail.com", server: "mailhub" }]), "gmail-2");
  assert.equal(mailboxName("a@gmail.com", "gmail", [{ name: "gmail", address: "a@gmail.com", server: "mailhub" }]), "gmail");
  assert.equal(mailboxName("me@claude.com", "other", crew), "claude-2");
});

test("the page carries the form once, and its script parses", () => {
  const html = renderConsole("SubQ", "0.1.0");
  assert.equal(html.split('id="addMail"').length, 2);
  assert.equal(html.split(ADD_MAIL_SCRIPT.trim()).length, 2);
  assert.equal(html.split(ADD_MAIL_CSS.trim()).length, 2);
  assert.ok(!html.includes("@@COLOR@@"));
  // a letter with only a signature in it is empty: Discard does not ask, Send does not send
  assert.ok(html.includes("if(!f.written()||confirm(") && html.includes("if(!f.written()){") && html.includes("text.trim()===put.trim()?"));
  assert.doesNotThrow(() => new Function(html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"))));
});
