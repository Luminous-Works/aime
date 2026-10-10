// AIME — Cloudflare Email Service wrapper. The decisions live in src/core.js;
// this file only wires them to Cloudflare (Email Service in, send_email out).
import { Agent, routeAgentEmail, routeAgentRequest } from "agents";
import {
  createCatchAllEmailResolver,
  isAutoReplyEmail,
} from "agents/email";
import PostalMime from "postal-mime";
import { guardEmail, remember, composeReply, cannedReply, canonicalAddress } from "./core.js";
import { logMessage, logEvent, listAllow } from "./db.js";
import { checkAuth, serveApi, renderDashboard } from "./dashboard.js";
import { renderConsole } from "./console.js";
import { serveChat } from "./chat.js";
import { localPart, receive, serveMail, serveKeys, verifyAgentKey, putMail, isAgentAddress, AGENTS } from "./mailbox.js";

export const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_BODY = 6000;

// Call whatever brain is configured. Prefer an external OpenAI-compatible endpoint
// (open reply/draft engines later), else Workers AI, else no brain (canned replies).
async function callBrain(env, messages) {
  if (env.AIME_LLM_URL) {
    if (!env.AIME_LLM_API_KEY) throw new Error("AIME_LLM_URL set but no AIME_LLM_API_KEY");
    const r = await fetch(String(env.AIME_LLM_URL), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.AIME_LLM_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.AIME_LLM_MODEL || "default",
        messages,
      }),
    });
    if (!r.ok) throw new Error(`llm http ${r.status}`);
    const j = await r.json();
    return j?.choices?.[0]?.message?.content ?? "";
  }
  if (env.AI) {
    const out = await env.AI.run(env.AIME_LLM_MODEL || DEFAULT_MODEL, { messages });
    if (typeof out === "string") return out;
    return (out && (out.response || (out.result && out.result.text))) || "";
  }
  throw new Error("no brain");
}

export class EmailAgent extends Agent {
  initialState = { thread: [], dropped: 0, lastAt: null };

  async onEmail(email) {
    const raw = await email.getRaw();
    const parsed = await PostalMime.parse(raw);
    let from = String(email.from || "");
    // Mail we sent ourselves via Email Sending carries a bounces@cf-bounce.<our domain> envelope;
    // for that one case, the real sender is the From header.
    if (/^bounces@cf-bounce\.agents\.luminousworksllc\.com$/i.test(from) && parsed.from && parsed.from.address) from = String(parsed.from.address);
    const subject = String(parsed.subject || "(no subject)");
    const body = (parsed.text || parsed.html || "").slice(0, MAX_BODY);

    // Loop guard: never answer a machines' auto-reply/auto-notify/out-of-office.
    if (isAutoReplyEmail(parsed.headers || [])) {
      console.log(`[aime] skipped auto-reply from ${from}`);
      return;
    }

    // Allowlist + size gate, before any model call. The stored allowlist (edited
    // from the dashboard) is folded in with the AIME_ALLOWED env CSV.
    let extra = [];
    try {
      extra = (await listAllow(this.env.DB)).map((r) => r.addr);
    } catch (e) {
      console.error(`[aime] allowlist read failed: ${e && e.message}`);
    }
    const g = guardEmail({
      from,
      subject,
      body,
      allowedCsv: this.env.AIME_ALLOWED || "",
      extra,
      maxBytes: MAX_BODY,
    });
    if (!g.allow) {
      const dropped = (this.state.dropped || 0) + 1;
      this.setState({ ...this.state, dropped });
      try {
        await logEvent(this.env.DB, { kind: "dropped", sender: from, reason: g.reason });
      } catch (e) {
        console.error(`[aime] event log failed: ${e && e.message}`);
      }
      console.log(`[aime] dropped <${from}>: ${g.reason}`);
      return;
    }

    // One thread per correspondent.
    const threadId = canonicalAddress(from);

    // Remember the inbound turn, bounded, and archive it for the dashboard.
    const thread1 = remember(this.state.thread, {
      role: "user",
      text: body,
      at: new Date().toISOString(),
    });
    this.setState({ ...this.state, thread: thread1, lastAt: new Date().toISOString() });
    try {
      await logMessage(this.env.DB, {
        thread: threadId,
        direction: "in",
        sender: from,
        subject,
        body,
      });
    } catch (e) {
      console.error(`[aime] message log failed: ${e && e.message}`);
    }

    // Compose the reply. A brain failure degrades to a canned, honest reply.
    let result;
    try {
      result = await composeReply({
        subject,
        body,
        thread: thread1,
        brain: (messages) => callBrain(this.env, messages),
      });
    } catch (e) {
      console.error(`[aime] brain error: ${e && e.message}`);
      result = { reply: cannedReply("brain"), subject: `re: ${subject}` };
    }

    // Remember the outbound turn too, so the next message has context.
    const thread2 = remember(thread1, {
      role: "assistant",
      text: result.reply,
      at: new Date().toISOString(),
    });
    this.setState({ ...this.state, thread: thread2, lastAt: new Date().toISOString() });

    // replyToEmail is structurally bound to the original sender: we never compose
    // to a sender-instructed address, only back to the person who wrote to us.
    const domain = this.env.AIME_DOMAIN || "agents.luminousworksllc.com";
    if (isAgentAddress(from, domain)) {
      // Another AI wrote to AIME: answer straight into their mailbox.
      await putMail(this.env.DB, { mailbox: localPart(from), direction: "in", peer: "aime@" + domain, subject: result.subject, body: result.reply });
    } else {
      await this.replyToEmail(email, {
        fromName: this.env.AIME_FROM_NAME || "AIME",
        subject: result.subject,
        body: result.reply,
        secret: this.env.EMAIL_SECRET,
      });
    }
    try {
      await logMessage(this.env.DB, {
        thread: threadId,
        direction: "out",
        sender: from,
        subject: result.subject,
        body: result.reply,
      });
    } catch (e) {
      console.error(`[aime] reply log failed: ${e && e.message}`);
    }
    console.log(`[aime] replied to <${from}>`);
  }
}

// Who is calling? The dashboard password is the owner. Otherwise the user name is an agent's
// name and the password is that agent's own key (scoped to that agent's mailbox).
async function whoAmI(request, env) {
  if (checkAuth(request, env)) return { role: "owner" };
  const h = request.headers.get("authorization") || "";
  const m = /^Basic\s+(.+)$/i.exec(h);
  if (!m) return null;
  let dec = ""; try { dec = atob(m[1]); } catch (e) { return null; }
  const at = dec.indexOf(":"); if (at < 0) return null;
  const name = dec.slice(0, at).toLowerCase(), key = dec.slice(at + 1);
  if (!AGENTS.includes(name)) return null;
  try { if (await verifyAgentKey(env.DB, name, key)) return { role: "agent", name }; } catch (e) {}
  return null;
}
// One mailbox: aime@<your-domain> lands here; the local part is the inbox id.
export default {
  async email(message, env, ctx) {
    const domain = env.AIME_DOMAIN || "agents.luminousworksllc.com";
    const box = localPart(message.to);
    if (AGENTS.includes(box)) {
      // A personal agent mailbox: store it, never auto-reply. The agent reads it
      // (and decides whether to answer) on its own.
      let extra = [];
      try { extra = (await listAllow(env.DB)).map((r) => r.addr); } catch (e) {}
      const r = await receive({ env, message, domain, owner: env.AIME_OWNER || "owner@luminousworksllc.com", extra, parse: (raw) => PostalMime.parse(raw) });
      if (!r.stored) {
        try { await logEvent(env.DB, { kind: "dropped", sender: message.from, reason: box + ":" + r.reason }); } catch (e) {}
      }
      return;
    }
    // aime@ keeps its assistant persona.
    return routeAgentEmail(message, env, {
      resolver: createCatchAllEmailResolver("EmailAgent", "aime"),
    });
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname === "/" || url.pathname === "/admin" || url.pathname === "/classic") {
      if (!checkAuth(request, env)) {
        return new Response("AIME — sign in required", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="AIME", charset="UTF-8"' },
        });
      }
      return new Response(url.pathname === "/classic" ? renderDashboard() : renderConsole(), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }
    if (url.pathname.startsWith("/api/")) {
      const who = await whoAmI(request, env);
      if (!who) return new Response("auth required", { status: 401 });
      if (url.pathname.startsWith("/api/mail/")) return serveMail(request, env, url, who);
      if (url.pathname.startsWith("/api/chat/")) return serveChat(request, env, url, who, ctx);
      if (who.role !== "owner") return new Response("forbidden", { status: 403 });
      if (url.pathname.startsWith("/api/keys")) return serveKeys(request, env, url);
      return serveApi(request, env, url);
    }
    return (
      (await routeAgentRequest(request, env, ctx)) ??
      new Response("AIME worker online.", { headers: { "content-type": "text/plain" } })
    );
  },
};