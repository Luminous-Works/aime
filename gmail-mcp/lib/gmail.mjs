// The Gmail calls behind the MCP tools, on the REST API with plain fetch so the
// whole server stays dependency-light and testable without Google.
//
// Every call needs an access token; getToken(email) supplies one (the Durable
// Object refreshes it). Errors come back as { ok:false, error } with Google's
// own message, because "insufficientPermissions" tells a user to re-consent and
// "invalid_grant" tells them to reconnect, and they should see which one.

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

const b64url = (s) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64url = (s) => {
  const bin = atob(String(s || "").replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

async function call(token, path, init = {}) {
  const r = await fetch(API + path, { ...init, headers: { authorization: "Bearer " + token, "content-type": "application/json", ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && (j.error.message || j.error.status)) || "http " + r.status;
    return { ok: false, error: String(m) };
  }
  return { ok: true, data: j };
}

// One message, trimmed to what an inbox list needs: who, subject, when, a snippet.
function row(m) {
  const h = {};
  for (const x of (m.payload && m.payload.headers) || []) h[String(x.name).toLowerCase()] = x.value;
  return { id: m.id, threadId: m.threadId, from: h.from || "", to: h.to || "", subject: h.subject || "(no subject)", at: h.date || "", preview: m.snippet || "", unread: (m.labelIds || []).includes("UNREAD") };
}

export async function listMessages(token, { query = "", limit = 10 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 10, 1), 50);
  const q = new URLSearchParams({ maxResults: String(n) });
  if (query) q.set("q", query);
  const ids = await call(token, "/messages?" + q.toString());
  if (!ids.ok) return ids;
  // The id list, then every message at once: one round trip each in sequence
  // took ~200ms per message (list 25 = 5s). Google asks for modest
  // concurrency; 5 at a time keeps a full page near a second.
  const ids2 = (ids.data.messages || []).slice(0, n);
  const out = [];
  for (let i = 0; i < ids2.length; i += 5) {
    const batch = await Promise.all(
      ids2.slice(i, i + 5).map((m) =>
        call(token, "/messages/" + m.id + "?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date").then((one) => (one.ok ? row(one.data) : null))
      )
    );
    for (const r of batch) if (r) out.push(r);
  }
  return { ok: true, messages: out };
}

export async function readMessage(token, { id }) {
  const r = await call(token, "/messages/" + encodeURIComponent(id) + "?format=full");
  if (!r.ok) return r;
  const m = r.data;
  const bodyOf = (p) => {
    if (!p) return "";
    if (p.mimeType === "text/plain" && p.body && p.body.data) return unb64url(p.body.data);
    for (const part of p.parts || []) {
      const t = bodyOf(part);
      if (t) return t;
    }
    return "";
  };
  return { ok: true, message: { ...row(m), body: bodyOf(m.payload) || m.snippet || "" } };
}

export async function sendMessage(token, { to, subject, body, threadId }) {
  const raw = ["To: " + to, "Subject: " + subject, "Content-Type: text/plain; charset=UTF-8", "", body].join("\r\n");
  const payload = { raw: b64url(raw) };
  if (threadId) payload.threadId = threadId;
  const r = await call(token, "/messages/send", { method: "POST", body: JSON.stringify(payload) });
  return r.ok ? { ok: true, id: r.data.id } : r;
}
