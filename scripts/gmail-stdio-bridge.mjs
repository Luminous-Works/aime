// Gmail MCP over HTTP: a bridge from a stdio MCP server to a streaming endpoint.
//
// The Gmail MCP server only speaks stdio, and it must run in a container on the
// host network to reach Gmail (Google refuses IMAP logins from Docker's virtual
// networks: "Invalid credentials", while the same app password succeeds from
// the host). AIME speaks streamable HTTP, so this bridge is the middle:
//
//   AIME (streaming HTTP) -> this bridge -> docker exec aime-gmail-host -> Gmail
//
// Run:  node scripts/gmail-stdio-bridge.mjs [--port 8831] [--container aime-gmail-host]
// Then register the server in AIME as http://127.0.0.1:8831/mcp (no auth header).
//
// One container process per session, kept while the session lives: MCP sessions
// are stateful, and Gmail's account state has to survive between calls.

import http from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const PORT = Number(arg("port", "8831"));
const CONTAINER = arg("container", "aime-gmail-host");

// session id -> { child, pending: Map<id, {res, buffer}> }
const sessions = new Map();

// The connector can list, search and send but not read a message by id. The
// bridge adds readMessage, which runs scripts/gmail-read.mjs inside the same
// container (IMAP fetch + MIME decode), and merges it into tools/list.
const READ_TOOL = {
  name: "readMessage",
  description: "Read one Gmail message by id: subject, from, date and the text body.",
  inputSchema: {
    type: "object",
    properties: { id: { type: "string", description: "The message id from listMessages" } },
    required: ["id"],
  },
};
function runRead(id) {
  return new Promise((resolve) => {
    const child = spawn("docker", ["exec", CONTAINER, "node", "gmail-read.mjs", String(id)], { windowsHide: true });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => {
      let parsed = null;
      try {
        parsed = JSON.parse(out);
      } catch {}
      if (code === 0 && parsed) resolve(parsed);
      else resolve({ ok: false, error: parsed?.error || err.trim() || `gmail-read exited ${code}` });
    });
  });
}

function startContainerSession() {
  const child = spawn("docker", ["exec", "-i", CONTAINER, "node", "dist/index.js"], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const session = { child, pending: new Map(), buffer: "" };
  child.stdout.on("data", (chunk) => {
    session.buffer += chunk.toString();
    // MCP stdio frames are one JSON object per line.
    let nl;
    while ((nl = session.buffer.indexOf("\n")) >= 0) {
      const line = session.buffer.slice(0, nl).trim();
      session.buffer = session.buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id !== undefined && session.pending.has(msg.id)) {
        const { res } = session.pending.get(msg.id);
        session.pending.delete(msg.id);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(msg));
      }
    }
  });
  child.stderr.on("data", (d) => process.stderr.write(`[gmail] ${d}`));
  child.on("exit", () => {
    for (const { res } of session.pending.values()) {
      try {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "the Gmail server stopped" }, id: null }));
      } catch {}
    }
    session.pending.clear();
    for (const [id, s] of sessions) if (s === session) sessions.delete(id);
  });
  return session;
}

const server = http.createServer(async (req, res) => {
  if (req.method !== "POST" || !req.url.startsWith("/mcp")) {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  let msg;
  try {
    msg = JSON.parse(body);
  } catch {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "bad json" }, id: null }));
    return;
  }
  const sid = req.headers["mcp-session-id"] || "";
  let session = sid ? sessions.get(sid) : null;
  // An initialize always begins a fresh session: reusing the old container for
  // it would leave its process talking an earlier session's protocol state.
  const init = msg && msg.method === "initialize";
  let id = sid;
  if (!session || init) {
    session = startContainerSession();
    id = randomUUID();
    sessions.set(id, session);
  }
  // Every answer names its session, so the caller can keep using it.
  res.setHeader("mcp-session-id", id);
  // readMessage is this bridge's own: answer it here, not in the container.
  if (msg.method === "tools/call" && msg.params?.name === READ_TOOL.name) {
    const id = msg.params?.arguments?.id;
    const r = id ? await runRead(id) : { ok: false, error: "id required" };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(r, null, 2) }],
          isError: !r.ok,
        },
      })
    );
    return;
  }
  // A notification has no id and gets no body, per the MCP spec.
  if (msg.id === undefined) {
    session.child.stdin.write(JSON.stringify(msg) + "\n");
    res.writeHead(202).end();
    return;
  }
  if (msg.method === "tools/list") {
    // The container's list, plus readMessage.
    const wrapper = {
      writeHead: () => wrapper,
      end: (text) => {
        try {
          const answer = JSON.parse(text);
          const tools = answer?.result?.tools;
          if (Array.isArray(tools) && !tools.some((t) => t.name === READ_TOOL.name)) tools.push(READ_TOOL);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(answer));
        } catch {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(text);
        }
      },
    };
    session.pending.set(msg.id, { res: wrapper });
  } else {
    session.pending.set(msg.id, { res });
  }
  session.child.stdin.write(JSON.stringify(msg) + "\n");
  // The container answers in order; a request that never gets one must not
  // hold the connection open forever.
  setTimeout(() => {
    if (!session.pending.has(msg.id)) return;
    session.pending.delete(msg.id);
    try {
      res.writeHead(504, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "the Gmail server did not answer" }, id: msg.id }));
    } catch {}
  }, 30000);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Gmail MCP bridge on http://127.0.0.1:${PORT}/mcp (container: ${CONTAINER})`);
});

process.on("SIGINT", () => {
  for (const [, s] of sessions) s.child.kill();
  process.exit(0);
});
process.on("SIGTERM", () => {
  for (const [, s] of sessions) s.child.kill();
  process.exit(0);
});
