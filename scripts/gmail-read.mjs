// Read one Gmail message by id, from inside the Gmail connector's container.
//
//   node gmail-read.mjs <id>
//
// The connector has list, search and send tools but no read-by-id tool, so
// this does it directly: IMAP fetch of the message, then the readable part
// (text/plain, else text/html, else the raw body) decoded. Prints one JSON
// object: { ok, subject, from, date, body } or { ok: false, error }.
// It needs only node's own modules and the `imap` package already in the image.

import Imap from "imap";

const id = String(process.argv[2] || "");
const out = (o) => {
  process.stdout.write(JSON.stringify(o));
  process.exit(0);
};
if (!id) out({ ok: false, error: "no message id" });

function headerValue(headers, name) {
  const line = headers.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(name.toLowerCase() + ":"));
  return line ? line.slice(name.length + 1).trim() : "";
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

// A header block with folded lines joined: "content-type: text/plain;\r\n charset=x"
// is one header.
function headersOf(block) {
  return block.replace(/\r?\n[ \t]+/g, " ");
}

function header(headers, name) {
  const m = new RegExp("^" + name + ":\\s*(.*)$", "im").exec(headers);
  return m ? m[1].trim() : "";
}

// One MIME entity -> its best text: text/plain, else text/html, else the body.
function entity(raw) {
  const split = raw.search(/\r?\n\r?\n/);
  const headers = headersOf(split >= 0 ? raw.slice(0, split) : raw);
  const body = split >= 0 ? raw.slice(split).replace(/^\r?\n\r?\n/, "") : "";
  const ctype = header(headers, "content-type") || "text/plain";
  const encoding = header(headers, "content-transfer-encoding");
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

// Just enough HTML to read a mail: drop script/style, turn tags into spaces,
// keep links' text and line breaks.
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

// The readable part of a raw message.
function extract(raw) {
  const split = raw.search(/\r?\n\r?\n/);
  const headers = headersOf(split >= 0 ? raw.slice(0, split) : raw);
  const best = entity(raw);
  return {
    subject: decodeWord(header(headers, "subject")),
    from: decodeWord(header(headers, "from")),
    date: header(headers, "date"),
    body: (best.text || "(no text part)").slice(0, 20000),
  };
}

const imap = new Imap({
  user: process.env.EMAIL_ADDRESS,
  password: process.env.EMAIL_PASSWORD,
  host: process.env.IMAP_HOST || "imap.gmail.com",
  port: Number(process.env.IMAP_PORT || 993),
  tls: true,
  // Gmail's certificate is valid for imap.gmail.com; the default (no
  // servername) is refused as self-signed.
  tlsOptions: { servername: process.env.IMAP_HOST || "imap.gmail.com" },
});
imap.once("ready", () => {
  imap.openBox("INBOX", true, (err) => {
    if (err) {
      imap.end();
      return out({ ok: false, error: err.message });
    }
    let got = false;
    const f = imap.fetch(id, { bodies: "" });
    f.on("message", (m) => {
      m.on("body", (stream) => {
        let raw = "";
        stream.on("data", (d) => {
          raw += d.toString();
          if (raw.length > 2_000_000) stream.pause();
        });
        stream.on("end", () => {
          got = true;
          imap.end();
          out({ ok: true, ...extract(raw) });
        });
      });
    });
    f.on("error", (e) => {
      imap.end();
      out({ ok: false, error: e.message });
    });
    f.on("end", () => {
      if (!got) {
        imap.end();
        out({ ok: false, error: "no such message: " + id });
      }
    });
  });
});
imap.once("error", (e) => out({ ok: false, error: e.message }));
imap.connect();
