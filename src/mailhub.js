// AIME - the way to the mail helper (scripts/mail-hub.mjs), the small process
// beside AIME Desktop that holds people's own mailboxes and their passwords.
//
// An account it serves is a row in inbox_accounts with server "mailhub", so the
// Inbox, Triage and the Brief read it like any other. AIME never keeps the
// password: it passes through here once, on Connect, and is not logged.

import { getAccount, listAccounts, removeAccount, saveAccount } from "./inboxes.js";

export const HUB = "mailhub";
const HUB_URL = "http://127.0.0.1:7932";
const NOT_HERE = "Adding mail this way needs AIME Desktop. Open AIME from its icon, not in a browser, and try again.";

async function hubToken(admin) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("aime-mailhub:" + admin));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function askHub(env, path, body, timeoutMs = 30000) {
  if (!env || !env.AIME_ADMIN_TOKEN) return { ok: false, error: NOT_HERE };
  try {
    const r = await fetch((env.AIME_MAILHUB || HUB_URL) + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + (await hubToken(env.AIME_ADMIN_TOKEN)) },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return await r.json();
  } catch (e) {
    return { ok: false, error: e && e.name === "TimeoutError" ? "The mail server took too long. Try again." : NOT_HERE };
  }
}

// `call` for inboxes.js and desk.js: the helper's accounts go to the helper, in
// the shape an MCP tool answers in, and everything else goes where it did.
export async function mailCall(env, c, otherwise) {
  if (c.server !== HUB) return otherwise ? otherwise(c) : undefined;
  const r = await askHub(env, "/call", { tool: c.tool, args: c.args });
  if (!r || !r.ok) return { ok: false, error: (r && r.error) || "could not load" };
  return { ok: true, result: { content: [{ type: "text", text: JSON.stringify(r) }] } };
}

/** A short name for a new mailbox: "gmail", or the domain's own, numbered when taken. */
export function mailboxName(address, provider, accounts) {
  const own = accounts.find((a) => a.server === HUB && a.address === address);
  if (own) return own.name;
  const domain = address.split("@")[1] || "mail";
  const free = /^(gmail|googlemail|yahoo|ymail|rocketmail|aol|icloud|me|mac|fastmail|zoho|proton|protonmail|pm)\./.test(domain);
  const base = free ? provider : domain.split(".")[0];
  const taken = new Set(accounts.map((a) => a.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = base + "-" + n;
  return name;
}

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** /api/mailboxes: detect and connect (POST), forget (DELETE). The owner's only. */
export async function serveMailboxes(request, env, url, who, agents = []) {
  if (!who || who.role !== "owner") return json({ error: "owner only" }, 403);
  const p = url.pathname;
  if (p === "/api/mailboxes/detect" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    return json(await askHub(env, "/detect", { address: String(b.address || "") }, 10000));
  }
  if (p === "/api/mailboxes" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const r = await askHub(env, "/connect", { address: b.address, password: b.password, imap: b.imap, smtp: b.smtp }, 60000);
    if (!r.ok) return json(r);
    const name = mailboxName(r.address, r.provider, await listAccounts(env.DB, agents));
    const saved = await saveAccount(env.DB, {
      name, address: r.address, kind: "mail", server: HUB, label: String(b.label || ""),
      list_tool: "listMessages", read_tool: "readMessage", send_tool: "sendMessage", find_tool: "findMessage",
    }, agents);
    return json({ ...r, name, ok: saved.ok });
  }
  if (p.startsWith("/api/mailboxes/") && request.method === "DELETE") {
    const name = decodeURIComponent(p.slice("/api/mailboxes/".length));
    const a = await getAccount(env.DB, name, agents);
    if (a && a.server === HUB) {
      // The password goes first: a mailbox gone from the list with its password
      // still saved would be a promise broken quietly.
      const r = await askHub(env, "/forget", { address: a.address });
      if (!r.ok) return json(r);
    }
    return json(await removeAccount(env.DB, name));
  }
  return json({ error: "not found" }, 404);
}
