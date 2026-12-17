// The Gmail calls behind the MCP tools, on the REST API with plain fetch so the
// whole server stays dependency-light and testable without Google.
//
// Every call needs an access token; getToken(email) supplies one (the Durable
// Object refreshes it). Errors come back as { ok:false, error } with Google's
// own message, because "insufficientPermissions" tells a user to re-consent and
// "invalid_grant" tells them to reconnect, and they should see which one.

import { scanRows } from "./senders.mjs";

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
  const j = await r.json().catch(() => ({})); // batchModify answers with nothing at all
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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Many small reads in one request (Google's batch endpoint). Google turns some of
// a batch away when it comes too fast; those are asked for again, more slowly.
async function headersOf(token, ids, pause = wait, most = 5) {
  const got = new Map();
  let left = ids;
  for (let tries = 0; left.length && tries < most; tries++) {
    if (tries) await pause(600 * 2 ** tries);
    const groups = [];
    for (let i = 0; i < left.length; i += 50) groups.push(left.slice(i, i + 50));
    for (let i = 0; i < groups.length; i += 2) {
      const answers = await Promise.all(groups.slice(i, i + 2).map(async (g) => {
        const body = g.map((id) => "--aime\r\nContent-Type: application/http\r\n\r\nGET /gmail/v1/users/me/messages/" + encodeURIComponent(id) + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post\r\n\r\n").join("") + "--aime--";
        const r = await fetch("https://gmail.googleapis.com/batch/gmail/v1", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "multipart/mixed; boundary=aime" }, body });
        const mark = /boundary="?([^";]+)"?/.exec(r.headers.get("content-type") || "");
        return r.ok && mark ? (await r.text()).split("--" + mark[1]) : [];
      }));
      for (const part of answers.flat()) {
        const a = part.indexOf("{"), z = part.lastIndexOf("}");
        if (a < 0 || z < a) continue;
        try { const m = JSON.parse(part.slice(a, z + 1)); if (m.id) got.set(m.id, m); } catch { /* asked for again */ }
      }
    }
    left = left.filter((id) => !got.has(id));
  }
  return { got, missed: left.length };
}

const person = (from) => {
  const m = /^\s*"?([^"<]*?)"?\s*<([^<>]+)>\s*$/.exec(String(from || ""));
  return m ? { name: m[1].trim(), addr: m[2].trim() } : { name: "", addr: String(from || "").trim() };
};

// Google allows 6,000 units a minute for one person: reading who sent a message
// costs 20, but listing 500 messages costs 5. So nobody reads the whole inbox.
// With { cursor } this hands over the inbox's ids, 500 at a time (cheap). With
// { ids }, a few picked from those, it says who sent each, and then lists
// everything in the inbox from those same senders. The caller strikes those off
// and picks again, so a sender of a thousand letters costs the same as one of two.
export async function scanSenders(token, { cursor = "", ids = null } = {}, pause) {
  if (!Array.isArray(ids)) {
    const q = new URLSearchParams({ labelIds: "INBOX", maxResults: "500" });
    if (cursor) q.set("pageToken", String(cursor));
    const page = await call(token, "/messages?" + q);
    return page.ok ? { ok: true, ids: (page.data.messages || []).map((m) => m.id), next: page.data.nextPageToken || null, cost: 5 } : page;
  }
  const ask = idList(ids).slice(0, 25);
  const { got } = await headersOf(token, ask, pause, 2);
  if (ask.length && !got.size) return { ok: false, busy: true, error: "Google is asking AIME to slow down." };
  const rows = scanRows([...got.values()].map((m) => {
    const h = {};
    for (const x of (m.payload && m.payload.headers) || []) h[String(x.name).toLowerCase()] = x.value;
    return { id: m.id, ...person(h.from), subject: h.subject || "", at: Number(m.internalDate) ? new Date(Number(m.internalDate)).toISOString() : "", list: h["list-unsubscribe"] || "", post: h["list-unsubscribe-post"] || "" };
  }));
  let lists = 0;
  const everything = async (r) => {
    if (!/^[^\s@"(){}<>:]+@[^\s@"(){}<>:]+$/.test(r.addr)) return;
    const all = new Set(r.ids);
    for (let page = "", n = 0; n < 2; n++) {
      const q = new URLSearchParams({ labelIds: "INBOX", maxResults: "500", q: "from:" + r.addr });
      if (page) q.set("pageToken", page);
      const l = await call(token, "/messages?" + q);
      lists++;
      if (!l.ok) break; // what was read still counts; the rest is picked again
      for (const m of l.data.messages || []) all.add(m.id);
      page = l.data.nextPageToken;
      if (!page) break;
    }
    r.ids = [...all];
    r.count = r.ids.length;
  };
  for (let i = 0; i < rows.length; i += 5) await Promise.all(rows.slice(i, i + 5).map(everything));
  return { ok: true, rows, cost: ask.length * 20 + lists * 5 };
}

const idList = (ids) => [...new Set((Array.isArray(ids) ? ids : []).map(String).filter((i) => /^[0-9a-zA-Z_-]{1,64}$/.test(i)))].slice(0, 1000);
async function relabel(token, ids, add, remove) {
  const list = idList(ids);
  if (!list.length) return { ok: true, moved: 0, undo: null };
  const r = await call(token, "/messages/batchModify", { method: "POST", body: JSON.stringify({ ids: list, addLabelIds: add, removeLabelIds: remove }) });
  return r.ok ? { ok: true, moved: list.length, undo: { ids: list } } : r;
}
/** To Gmail's Trash, which empties itself after 30 days. Never deleted outright. */
export const trashMessages = (token, { ids }) => relabel(token, ids, ["TRASH"], ["INBOX"]);
export const restoreMessages = (token, { undo }) => relabel(token, undo && undo.ids, ["INBOX"], ["TRASH"]);

// What a letter looks like: its HTML, the pictures inside it (put in place as data,
// so nothing is fetched to show them), photos sent along, and the other files' names.
const PICTURE = /^image\/(png|jpe?g|gif|webp)$/i;
const ROOM = 3500000; // of base64, for one letter

export async function readMessage(token, { id }) {
  const r = await call(token, "/messages/" + encodeURIComponent(id) + "?format=full");
  if (!r.ok) return r;
  const m = r.data, seen = { plain: "", html: "", files: [] };
  (function walk(p) {
    if (!p) return;
    const b = p.body || {};
    if (p.filename || b.attachmentId) seen.files.push({ name: p.filename || "", type: p.mimeType || "", size: b.size || 0, at: b.attachmentId || "", data: b.data || "", cid: (((p.headers || []).find((h) => /^content-id$/i.test(h.name)) || {}).value || "").replace(/^\s*<|>\s*$/g, "") });
    else if (p.mimeType === "text/plain" && b.data && !seen.plain) seen.plain = unb64url(b.data);
    else if (p.mimeType === "text/html" && b.data && !seen.html) seen.html = unb64url(b.data);
    for (const x of p.parts || []) walk(x);
  })(m.payload);
  let html = seen.html, left = ROOM;
  const pictures = [], attachments = [];
  for (const f of seen.files) {
    const inside = f.cid && html.includes("cid:" + f.cid);
    if (PICTURE.test(f.type) && f.size * 1.4 < left && (inside || pictures.length < 8)) {
      const got = f.data ? { ok: true, data: { data: f.data } } : await call(token, "/messages/" + encodeURIComponent(id) + "/attachments/" + encodeURIComponent(f.at));
      if (got.ok && got.data.data) {
        const url = "data:" + f.type.toLowerCase() + ";base64," + got.data.data.replace(/-/g, "+").replace(/_/g, "/");
        left -= url.length;
        if (inside) html = html.split("cid:" + f.cid).join(url); else pictures.push({ name: f.name, url });
        continue;
      }
    }
    if (f.name) attachments.push({ name: f.name, size: f.size });
  }
  // Opened is read, here and in Gmail. No matter if it may not be marked.
  if ((m.labelIds || []).includes("UNREAD")) await call(token, "/messages/" + encodeURIComponent(id) + "/modify", { method: "POST", body: JSON.stringify({ removeLabelIds: ["UNREAD"] }) }).catch(() => {});
  return { ok: true, message: { ...row(m), body: seen.plain || m.snippet || "", html: html.slice(0, 5000000), pictures, attachments } };
}

export async function sendMessage(token, { to, subject, body, threadId }) {
  const raw = ["To: " + to, "Subject: " + subject, "Content-Type: text/plain; charset=UTF-8", "", body].join("\r\n");
  const payload = { raw: b64url(raw) };
  if (threadId) payload.threadId = threadId;
  const r = await call(token, "/messages/send", { method: "POST", body: JSON.stringify(payload) });
  return r.ok ? { ok: true, id: r.data.id } : r;
}
