// IMAP MCP server: one inbox for any mail account that speaks IMAP/SMTP.
//
//   AIME --MCP over HTTP--> this process --IMAP/SMTP--> the mail server
//
// Why it exists: Gmail has its own connector, but Proton (through Proton
// Bridge), Fastmail, Zoho and self-hosted servers all speak plain IMAP, and
// AIME's inbox registry only needs an MCP server with list/read/send/find
// tools. This is that server, generic: point it at a host with the account
// and password, and AIME's `mcp` inbox kind works for any of them.
//
// Run:  node scripts/imap-mcp.mjs --port 7932 --account me@example.com \
//         --imap imap.example.com --smtp smtp.example.com
//       (a password from IMAP_PASSWORD, or the file --password-file)
// Then register in AIME as http://127.0.0.1:7932/mcp with an inbox whose
// address is the account.
//
// One connection per tool call: IMAP is stateful, but every call here is
// self-contained (open the box, do one thing, close), so no session has to
// outlive the request. Credentials come from the environment, never from the
// tool arguments, so a model can't read or change them.
//
// Tools (all take `account`, like Gmail's connector, so AIME addresses them
// the same way):
//   listMessages { account, limit }   newest messages in INBOX
//   readMessage  { account, id }      headers and the text body of one message
//   sendMessage  { account, to, subject, body }   plain-text send
//   findMessage  { account, query }   search (IMAP SEARCH TEXT by default)
//   listFolders  { account }          the mailboxes on the server

import http from "node:http";
import net from "node:net";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import tls from "node:tls";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const PORT = Number(arg("port", "7932"));
const HOST = arg("host", "127.0.0.1");
const ACCOUNT = arg("account", process.env.IMAP_ACCOUNT || "");
const IMAP_HOST = arg("imap", process.env.IMAP_HOST || "");
const IMAP_PORT = Number(arg("imap-port", process.env.IMAP_PORT || 993));
const SMTP_HOST = arg("smtp", process.env.SMTP_HOST || IMAP_HOST);
const SMTP_PORT = Number(arg("smtp-port", process.env.SMTP_PORT || 465));
const PASSWORD_FILE = arg("password-file", "");
const PASSWORD = process.env.IMAP_PASSWORD || (PASSWORD_FILE ? readFileSync(PASSWORD_FILE, "utf8").trim() : "");
// Proton Bridge uses a self-signed certificate on 127.0.0.1; other servers
// have a real one. --insecure allows it, and only makes sense on loopback.
const INSECURE = process.argv.includes("--insecure");
// --plain: IMAP/SMTP without TLS at all (only for a local test server; a real
// server always gets TLS).
const PLAIN = process.argv.includes("--plain");
const MAX_BODY = 1024 * 1024; // one message's raw text, past this it's cut

if (!ACCOUNT || !IMAP_HOST || !PASSWORD) {
  console.error("imap-mcp: needs --account, --imap (or IMAP_HOST) and a password (IMAP_PASSWORD or --password-file)");
  process.exit(1);
}

// ---------- a very small IMAP client ----------
//
// Enough of RFC 3501 for a mail client: a tagged command line in, a tagged
// answer (with untagged lines) out, literals ({n} followed by n bytes) read
// exactly. It is not a full library; it does not need to be.

class Imap {
  constructor() {
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.tagN = 0;
    this.waiting = null; // { tag, lines, resolve, reject }
    this.greeting = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      // The server greets first ("* OK ..."): that line finishes the connect.
      this._onHello = { resolve, reject };
      const s = PLAIN
        ? net.connect({ host: IMAP_HOST, port: IMAP_PORT })
        : tls.connect({ host: IMAP_HOST, port: IMAP_PORT, servername: INSECURE ? undefined : IMAP_HOST, rejectUnauthorized: !INSECURE });
      this.socket = s;
      s.on("data", (d) => {
        this.buffer = Buffer.concat([this.buffer, d]);
        this._read();
      });
      s.on("error", (e) => {
        this._onHello?.reject(e);
        this.waiting?.reject(e);
        this.waiting = null;
      });
      s.on("close", () => {
        this.waiting?.reject(new Error("connection closed"));
        this.waiting = null;
      });
    });
  }

  // Split complete lines (and literals) out of the buffer.
  _read() {
    for (;;) {
      const nl = this.buffer.indexOf("\r\n");
      if (nl < 0) return;
      const line = this.buffer.slice(0, nl).toString();
      // A literal: the line ends with {n}; n more bytes follow, then the rest.
      // {n+} is a literal the server did not want continued by the client.
      const lit = /\{(\d+)\+?\}$/.exec(line);
      if (lit) {
        const n = Number(lit[1]);
        if (this.buffer.length < nl + 2 + n) return; // wait for the data
        const data = this.buffer.slice(nl + 2, nl + 2 + n).toString();
        this.buffer = this.buffer.slice(nl + 2 + n);
        this._line(line, data);
        continue;
      }
      this.buffer = this.buffer.slice(nl + 2);
      this._line(line, null);
    }
  }

  _line(line, literal) {
    if (this._onHello) {
      const hello = this._onHello;
      this._onHello = null;
      if (!/^\* OK/i.test(line)) hello.reject(new Error("IMAP refused: " + line));
      else hello.resolve();
      return;
    }
    const w = this.waiting;
    if (!w) return;
    w.lines.push({ line, literal });
    if (line.startsWith(w.tag + " ")) {
      this.waiting = null;
      const done = /^\S+ OK/i.test(line);
      const answer = { ok: done, lines: w.lines, text: line };
      if (done) w.resolve(answer);
      else w.reject(Object.assign(new Error(line), { answer }));
    }
  }

  // One command; resolves with every untagged line it produced.
  cmd(command) {
    const tag = "a" + ++this.tagN;
    return new Promise((resolve, reject) => {
      this.waiting = { tag, lines: [], resolve, reject };
      this.socket.write(tag + " " + command + "\r\n");
    });
  }

  async login() {
    await this.connect();
    await this.cmd(`LOGIN "${esc(ACCOUNT)}" "${esc(PASSWORD)}"`);
  }

  async end() {
    try {
      await this.cmd("LOGOUT");
    } catch {}
    this.socket?.end();
    this.socket?.destroy();
  }
}

const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');

// The untagged lines of an answer that start with `word` (e.g. "* 5 EXISTS").
function untagged(answer, re) {
  return answer.lines.filter((l) => re.test(l.line));
}

// FETCH answers come back as "* 12 FETCH (... literal ...)": one entry per
// message, with the literal holding the body when BODY[] was asked for.
function fetchEntries(answer) {
  // Every FETCH is one entry: the line up to "(" plus whatever follows, with
  // its literal in place. Lines after it (the rest of a multiline FETCH, up to
  // the closing ")") belong to it too.
  const out = [];
  for (const l of answer.lines) {
    const m = /^\* (\d+) FETCH \(/.exec(l.line);
    // A tagged line ends the response: nothing after it belongs to a message.
    if (/^\S+ (OK|NO|BAD)\b/i.test(l.line)) break;
    if (m) {
      // The literal after a BODY[...] item IS the message: the prefix
      // ("a3 FETCH (BODY[] {n}") is protocol, not mail.
      out.push({ seq: Number(m[1]), raw: l.literal !== null ? l.literal : l.line.replace(/^\* \d+ FETCH \(/, "") });
      continue;
    }
    if (!out.length) continue;
    const last = out[out.length - 1];
    if (l.literal !== null) last.raw += l.literal;
    else if (l.line !== ")") last.raw += l.line + "\r\n";
  }
  return out;
}

// ---------- MIME: just enough to read a mail ----------

function headerOf(raw, name) {
  const head = raw.split(/\r?\n\r?\n/)[0] || "";
  const joined = head.replace(/\r?\n[ \t]+/g, " ");
  const m = new RegExp("^" + name + ":\\s*(.*)$", "im").exec(joined);
  return m ? m[1].trim() : "";
}

function decodeWord(s) {
  return String(s || "").replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (whole, _cs, enc, text) => {
    try {
      return enc.toUpperCase() === "B"
        ? Buffer.from(text, "base64").toString("utf8")
        : Buffer.from(text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
    } catch {
      return whole;
    }
  });
}

function decodePart(body, encoding) {
  const e = String(encoding || "").toLowerCase();
  if (e === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  if (e === "quoted-printable") {
    return Buffer.from(body.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
  }
  return body;
}

function htmlToText(html) {
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// One MIME entity -> its best text: text/plain, else text/html, else the body.
function entity(raw) {
  const split = raw.search(/\r?\n\r?\n/);
  const headers = split >= 0 ? raw.slice(0, split).replace(/\r?\n[ \t]+/g, " ") : raw;
  const body = split >= 0 ? raw.slice(split).replace(/^\r?\n\r?\n/, "") : "";
  const ctype = headerOf(headers + "\r\n\r\n", "content-type") || "text/plain";
  const encoding = headerOf(headers + "\r\n\r\n", "content-transfer-encoding");
  const boundary = (/boundary="?([^";]+)"?/i.exec(ctype) || [])[1];
  if (/^multipart/i.test(ctype) && boundary) {
    const parts = body.split(new RegExp("--" + boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    let plain = "", html = "";
    for (const part of parts) {
      if (!part.trim() || /^--/.test(part.trim())) continue;
      const e = entity(part);
      if (e.type === "text/plain" && !plain) plain = e.text;
      else if (e.type === "text/html" && !html) html = e.text;
    }
    return plain.trim() ? { type: "text/plain", text: plain } : { type: "text/html", text: html };
  }
  const decoded = decodePart(body, encoding);
  const type = /^text\/html/i.test(ctype) ? "text/html" : "text/plain";
  return { type, text: type === "text/html" ? htmlToText(decoded) : decoded };
}

function extract(raw) {
  const best = entity(raw);
  return {
    id: headerOf(raw, "message-id").replace(/[<>]/g, "") || "",
    subject: decodeWord(headerOf(raw, "subject")),
    from: decodeWord(headerOf(raw, "from")),
    to: decodeWord(headerOf(raw, "to")),
    date: headerOf(raw, "date"),
    at: headerOf(raw, "date"),
    preview: (best.text || "").replace(/\s+/g, " ").trim().slice(0, 160),
    body: (best.text || "(no text part)").slice(0, 20000),
  };
}

// ---------- the tools ----------

async function withImap(fn) {
  const imap = new Imap();
  try {
    await imap.login();
    return await fn(imap);
  } finally {
    await imap.end();
  }
}

// Every tool takes `account`; there is one account per server, so a call for
// another address is a mistake worth saying out loud.
function checkAccount(a) {
  if (a && ACCOUNT && String(a).toLowerCase() !== ACCOUNT.toLowerCase()) {
    return `this server serves ${ACCOUNT}, not ${a}`;
  }
  return "";
}

const tools = {
  listMessages: {
    description: "List recent messages from the inbox",
    inputSchema: { type: "object", properties: { account: { type: "string" }, limit: { type: "number", description: "How many (default 10, max 50)" } } },
    async run({ account, limit }) {
      const bad = checkAccount(account);
      if (bad) return { ok: false, error: bad };
      const n = Math.min(Number(limit) || 10, 50);
      return withImap(async (imap) => {
        const box = await imap.cmd("SELECT INBOX");
        // The count is an untagged line ("* 3 EXISTS"), not the tagged answer.
        const exists = Number((/(\d+) EXISTS/.exec(box.lines.map((l) => l.line).find((l) => /EXISTS/.test(l)) || "") || [])[1] || 0);
        if (!exists) return { ok: true, messages: [] };
        const from = Math.max(1, exists - n + 1);
        // Headers only: cheap, and enough for the list.
        const r = await imap.cmd(`FETCH ${from}:${exists} (UID BODY.PEEK[HEADER.FIELDS (SUBJECT FROM DATE TO MESSAGE-ID)])`);
        const messages = fetchEntries(r).map((e) => {
          const m = extract(e.raw);
          return { id: String(e.seq), seq: e.seq, subject: m.subject, from: m.from, to: m.to, date: m.date, at: m.at, preview: "" };
        });
        return { ok: true, messages: messages.reverse() };
      });
    },
  },
  readMessage: {
    description: "Read one message by id: subject, from, date and the text body",
    inputSchema: { type: "object", properties: { account: { type: "string" }, id: { type: "string" } }, required: ["id"] },
    async run({ account, id }) {
      const bad = checkAccount(account);
      if (bad) return { ok: false, error: bad };
      const seq = Number(String(id).trim());
      if (!seq) return { ok: false, error: "id must be a message number from listMessages" };
      return withImap(async (imap) => {
        await imap.cmd("SELECT INBOX");
        const r = await imap.cmd(`FETCH ${seq} (BODY.PEEK[])`);
        const e = fetchEntries(r)[0];
        if (!e) return { ok: false, error: "no such message: " + id };
        return { ok: true, ...extract(e.raw) };
      });
    },
  },
  findMessage: {
    description: "Search messages containing specific words or phrases",
    inputSchema: { type: "object", properties: { account: { type: "string" }, query: { type: "string" } }, required: ["query"] },
    async run({ account, query }) {
      const bad = checkAccount(account);
      if (bad) return { ok: false, error: bad };
      const q = String(query || "").trim();
      if (!q) return { ok: false, error: "query required" };
      return withImap(async (imap) => {
        await imap.cmd("SELECT INBOX");
        const r = await imap.cmd(`SEARCH TEXT "${esc(q)}"`);
        const ids = (r.lines.map((l) => l.line).find((l) => /^\* SEARCH/.test(l)) || "").replace(/^\* SEARCH/, "").trim().split(/\s+/).filter(Boolean).map(Number);
        if (!ids.length) return { ok: true, messages: [] };
        const want = ids.slice(-20).join(",");
        const f = await imap.cmd(`FETCH ${want} (BODY.PEEK[HEADER.FIELDS (SUBJECT FROM DATE TO MESSAGE-ID)])`);
        const messages = fetchEntries(f).map((e, i) => {
          const m = extract(e.raw);
          return { id: String(e.seq), seq: e.seq, subject: m.subject, from: m.from, date: m.date, at: m.at };
        });
        return { ok: true, messages: messages.reverse() };
      });
    },
  },
  sendMessage: {
    description: "Send a plain-text email message",
    inputSchema: { type: "object", properties: { account: { type: "string" }, to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "body"] },
    async run({ account, to, subject, body }) {
      const bad = checkAccount(account);
      if (bad) return { ok: false, error: bad };
      if (!to) return { ok: false, error: "to required" };
      // SMTP, one short conversation: EHLO, AUTH LOGIN, MAIL, RCPT, DATA.
      const raw = [
        `From: ${ACCOUNT}`,
        `To: ${to}`,
        `Subject: ${subject || ""}`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${randomUUID()}@${ACCOUNT.split("@")[1] || "aime"}>`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "",
        String(body || "").replace(/\r?\n/g, "\r\n").replace(/^\./gm, ".."),
        "",
      ].join("\r\n");
      return await new Promise((resolve) => {
        const s = PLAIN
          ? net.connect({ host: SMTP_HOST, port: SMTP_PORT })
          : tls.connect({ host: SMTP_HOST, port: SMTP_PORT, servername: INSECURE ? undefined : SMTP_HOST, rejectUnauthorized: !INSECURE });
        let buf = "";
        let step = 0;
        const steps = [
          () => s.write(`EHLO aime\r\n`),
          () => s.write(`AUTH LOGIN\r\n`),
          () => s.write(Buffer.from(ACCOUNT).toString("base64") + "\r\n"),
          () => s.write(Buffer.from(PASSWORD).toString("base64") + "\r\n"),
          () => s.write(`MAIL FROM:<${ACCOUNT}>\r\n`),
          () => s.write(`RCPT TO:<${to}>\r\n`),
          () => s.write(`DATA\r\n`),
          () => s.write(raw + "\r\n.\r\n"),
          () => s.write("QUIT\r\n"),
        ];
        s.on("connect", () => {});
        s.on("data", (d) => {
          buf += d.toString();
          // One reply may span lines ("250-..."); act on each complete code.
          for (;;) {
            const m = /^(\d{3})[ -](.*)\r\n/.exec(buf);
            if (!m) return;
            buf = buf.slice(m[0].length);
            const code = Number(m[1]);
            if (code >= 400) {
              s.destroy();
              return resolve({ ok: false, error: `smtp ${code}: ${m[2]}` });
            }
            if (m[0][3] === "-") continue; // more lines of the same reply
            if (step >= steps.length) {
              s.end();
              return resolve({ ok: true, sent: true });
            }
            steps[step++]();
          }
        });
        s.on("error", (e) => resolve({ ok: false, error: e.message }));
      });
    },
  },
  listFolders: {
    description: "List the mailboxes (folders) on the server",
    inputSchema: { type: "object", properties: { account: { type: "string" } } },
    async run({ account }) {
      const bad = checkAccount(account);
      if (bad) return { ok: false, error: bad };
      return withImap(async (imap) => {
        const r = await imap.cmd('LIST "" "*"');
        const folders = r.lines
          .filter((l) => /^\* LIST/.test(l.line))
          .map((l) => (/^\* LIST \([^)]*\) "\S*" (.+)$/.exec(l.line) || [])[1])
          .filter(Boolean)
          .map((f) => f.replace(/^"|"$/g, ""));
        return { ok: true, folders };
      });
    },
  },
};

// ---------- MCP over HTTP ----------

const json = (res, o, status = 200, extra = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...extra });
  res.end(JSON.stringify(o));
};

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
    return json(res, { jsonrpc: "2.0", error: { code: -32700, message: "bad json" }, id: null }, 400);
  }
  res.setHeader("mcp-session-id", req.headers["mcp-session-id"] || randomUUID());
  if (msg.id === undefined) {
    res.writeHead(202).end();
    return;
  }
  if (msg.method === "initialize") {
    return json(res, {
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: msg.params?.protocolVersion || "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "imap", version: "0.1.0" } },
    });
  }
  if (msg.method === "tools/list") {
    const list = Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema }));
    return json(res, { jsonrpc: "2.0", id: msg.id, result: { tools: list } });
  }
  if (msg.method === "tools/call") {
    const name = msg.params?.name;
    const t = tools[name];
    if (!t) return json(res, { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "unknown tool: " + name }], isError: true } });
    try {
      const r = await t.run(msg.params?.arguments || {});
      return json(res, {
        jsonrpc: "2.0",
        id: msg.id,
        result: { content: [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r) }], isError: r && r.ok === false },
      });
    } catch (e) {
      return json(res, { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: String(e?.message || e) }], isError: true } });
    }
  }
  return json(res, { jsonrpc: "2.0", error: { code: -32601, message: "method not found: " + msg.method }, id: msg.id });
});

server.listen(PORT, HOST, () => {
  console.log(`IMAP MCP server on http://${HOST}:${PORT}/mcp (${ACCOUNT} @ ${IMAP_HOST})`);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
