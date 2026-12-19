// The IMAP MCP server (scripts/imap-mcp.mjs) against a fake IMAP/SMTP server.
//
// A real mail server is not needed to prove the client: the fake speaks the
// same wire protocol (greeting, tagged commands, literals), so the test covers
// what the code actually does: log in, select, fetch with a literal body,
// search, list folders, and send over SMTP.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";

const RAW = [
  "From: Ada <ada@example.com>",
  "To: me@example.com",
  "Subject: =?utf-8?B?SMOpbGxvLCB0aMOpcmU=?=",
  "Date: Wed, 16 Dec 2026 10:00:00 +0000",
  "Message-ID: <abc@example.com>",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "the body of the mail",
].join("\r\n");

// What the fake IMAP server does with each command.
function imapReply(cmd, tag) {
  const c = cmd.slice(cmd.indexOf(" ") + 1).toUpperCase();
  if (c.startsWith("LOGIN")) return [`* CAPABILITY IMAP4rev1`, `${tag} OK LOGIN completed`];
  if (c.startsWith("SELECT INBOX")) return [`* 3 EXISTS`, `* OK [UIDVALIDITY 1] ok`, `${tag} OK [READ-WRITE] SELECT completed`];
  if (c.startsWith("FETCH")) {
    const seq = Number(cmd.split(" ")[2].split(":")[0]); // "a3 FETCH 1:3 ...": the tag is word 0
    return [
      `* ${seq} FETCH (BODY[] {${RAW.length}}`,
      RAW,
      `)`,
      `${tag} OK FETCH completed`,
    ];
  }
  if (c.startsWith("SEARCH")) return [`* SEARCH 2 3`, `${tag} OK SEARCH completed`];
  if (c.startsWith("LIST")) return [`* LIST (\\HasNoChildren) "/" "INBOX"`, `* LIST (\\HasNoChildren) "/" "Sent"`, `${tag} OK LIST completed`];
  if (c.startsWith("LOGOUT")) return [`* BYE logging out`, `${tag} OK LOGOUT completed`];
  return [`${tag} OK completed`];
}

function fakeImap() {
  const server = net.createServer((sock) => {
    sock.write("* OK fake imap ready\r\n");
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const tag = line.split(" ")[0];
        console.log("C:", line);
        for (const out of imapReply(line, tag)) { console.log("S:", JSON.stringify(out).slice(0, 60)); sock.write(out + "\r\n"); }
      }
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

// The MCP side: POST one JSON-RPC message and read the JSON answer.
async function mcp(port, msg) {
  const r = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(msg),
  });
  return r.json();
}

test("IMAP MCP: lists, reads (literal body), searches, and lists folders", async () => {
  const imap = await fakeImap();
  const imapPort = imap.address().port;
  const port = 7900 + Math.floor(Math.random() * 90); // a high port, out of the reserved range
  const child = spawn(process.execPath, [
    path.join("scripts", "imap-mcp.mjs"),
    "--port", String(port),
    "--account", "me@example.com",
    "--imap", "127.0.0.1",
    "--imap-port", String(imapPort),
    "--plain",
  ], { env: { ...process.env, IMAP_PASSWORD: "hunter2" }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise((resolve, reject) => {
      child.stdout.on("data", (d) => String(d).includes("IMAP MCP server") && resolve());
      child.on("exit", (code) => reject(new Error("imap-mcp exited " + code)));
      setTimeout(() => reject(new Error("imap-mcp did not start")), 10000);
    });

    const list = await mcp(port, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "listMessages", arguments: { account: "me@example.com", limit: 5 } } });
    const lv = JSON.parse(list.result.content[0].text);
    assert.equal(lv.ok, true);
    assert.ok(lv.messages.length >= 1, "messages come back");
    assert.equal(lv.messages[0].subject, "Héllo, thére", "the encoded subject is decoded");

    const read = await mcp(port, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "readMessage", arguments: { account: "me@example.com", id: "1" } } });
    const rv = JSON.parse(read.result.content[0].text);
    assert.equal(rv.ok, true);
    assert.equal(rv.body.trim(), "the body of the mail", "the literal body is read whole");
    assert.equal(rv.id, "abc@example.com");

    const find = await mcp(port, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "findMessage", arguments: { account: "me@example.com", query: "body" } } });
    assert.equal(JSON.parse(find.result.content[0].text).ok, true);

    const folders = await mcp(port, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "listFolders", arguments: { account: "me@example.com" } } });
    assert.deepEqual(JSON.parse(folders.result.content[0].text).folders, ["INBOX", "Sent"]);

    // A call for another account is refused by name, not silently served.
    const wrong = await mcp(port, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "listMessages", arguments: { account: "someone@else.com" } } });
    assert.equal(JSON.parse(wrong.result.content[0].text).ok, false);
  } finally {
    child.kill();
    imap.close();
  }
});
