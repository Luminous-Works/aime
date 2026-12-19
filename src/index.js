// AIME — Cloudflare Email Service wrapper. The decisions live in src/core.js;
// this file only wires them to Cloudflare (Email Service in, send_email out).
import { serveAlerts } from "./alerts.js";
import { serveCleanup } from "./cleanup.js";
import { paperArt } from "./paper-art.js";
import { DOCTORBIRD_WEBP } from "./art-doctorbird.js";
import { FLAGS_WOFF2 } from "./font-flags.js";
import { Agent, routeAgentEmail, routeAgentRequest } from "agents";
import {
  createCatchAllEmailResolver,
  isAutoReplyEmail,
} from "agents/email";
import PostalMime from "postal-mime";
import { guardEmail, composeReply, composeReplyWithTools, cannedReply, canonicalAddress, withTimeout } from "./core.js";
import { logMessage, logEvent, listAllow, personThread } from "./db.js";
import { checkAuth, serveApi, renderDashboard } from "./dashboard.js";
import { renderConsole } from "./console.js";
import { serveChat } from "./chat.js";
import { localPart, receive, serveMail, serveKeys, verifyAgentKey, putMail, isAgentAddress, AGENTS } from "./mailbox.js";
import { classifySender, getMember, recordJoin, markJoinReplied, joinReplyAllowed, joinReplyText, isServiceAddress, memberUsageAllowed, countPending } from "./members.js";
import { parseFacts, rememberFacts, listFacts, renderFacts, EXTRACT_PROMPT } from "./memory.js";
import { servePeople } from "./people.js";
import { adoptConnector, serveMcp, listServers, scopedTools, runTool, resultText } from "./mcp.js";
import { doneSigningIn, finishSignIn, forgetSecret } from "./connector-auth.js";
import { CONNECTORS, connector } from "./connectors-catalog.js";
import { TEMPLATES } from "./templates.js";
import { serveInboxes } from "./inboxes.js";
import { mailCall, serveMailboxes } from "./mailhub.js";
import { serveDesk, ensureDesk, sweepLabels } from "./desk.js";
import { renderManual } from "./manual.js";
import { serveVoice } from "./voice.js";
import { roster, rosterOf, modelConfig, serveSettings } from "./settings.js";
import { cookieOk, hosted, serveSignIn, toSignIn } from "./signin.js";
import { getOwner, ownerOf } from "./owner.js";
import { senderVerdict } from "./sender.js";
import { mayReply, ownerPasswordOk, fromAnotherSite } from "./plan.js";

// Which version of the page this AIME serves, so an open window knows when it is old.
let pageHash = "";
function pageId() {
  if (!pageHash) { let h = 0; for (const c of renderConsole("", "")) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; pageHash = (h >>> 0).toString(36); }
  return pageHash;
}

const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_BODY = 6000;
const BRAIN_TIMEOUT_MS = 25000; // a hung model endpoint must not hold a reply forever
const EXTRACT_TIMEOUT_MS = 15000;

// The model behind AIME_LLM_URL or Workers AI: one call, wrapped in a timeout.
async function askModel(env, messages, { maxTokens = 512, timeoutMs = BRAIN_TIMEOUT_MS } = {}) {
  return withTimeout(callBrain(env, messages, maxTokens), timeoutMs, "brain-timeout");
}

// Pull durable facts out of one exchange and store them. Best effort: never breaks a reply.
async function learnAbout(env, addr, subject, inbound, outbound) {
  try {
    const messages = [
      { role: "system", content: EXTRACT_PROMPT },
      { role: "user", content: `Subject: ${subject || "(none)"}\nThey wrote: ${String(inbound).slice(0, 3000)}\nAIME replied: ${String(outbound).slice(0, 1500)}` },
    ];
    const out = await askModel(env, messages, { maxTokens: 220, timeoutMs: EXTRACT_TIMEOUT_MS });
    const facts = parseFacts(out);
    if (facts.length) await rememberFacts(env.DB, addr, facts, "email");
  } catch (e) {
    console.error(`[aime] memory extraction failed: ${e && e.message}`);
  }
}

// Call whatever brain is configured. Prefer an external OpenAI-compatible endpoint
// (open reply/draft engines later), else Workers AI, else no brain (canned replies).
async function callBrain(env, messages, maxTokens = 512) {
  // Settings (set in the app) win over the environment; either may name the endpoint.
  let mc = { url: env.AIME_LLM_URL, model: env.AIME_LLM_MODEL, key: env.AIME_LLM_API_KEY };
  try { mc = await modelConfig(env.DB, env); } catch (e) {}
  if (mc.url) {
    if (!mc.key) throw new Error("an LLM endpoint is set but no API key");
    const r = await fetch(String(mc.url), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${mc.key}`,
      },
      body: JSON.stringify({
        model: mc.model || "default",
        messages,
        max_tokens: maxTokens,
      }),
    });
    if (!r.ok) throw new Error(`llm http ${r.status}`);
    const raw = await r.text();
    let j = null;
    try { j = JSON.parse(raw); } catch (e) {}
    if (!j) return raw; // Hugging Face text-generation endpoints answer with plain text
    // Chat-completions shape, or the older text-generation shape some servers return.
    return j?.choices?.[0]?.message?.content ?? j?.choices?.[0]?.text ?? "";
  }
  if (env.AI) {
    const out = await env.AI.run(env.AIME_LLM_MODEL || DEFAULT_MODEL, { messages, max_tokens: maxTokens });
    if (typeof out === "string") return out;
    return (out && (out.response || (out.result && out.result.text))) || "";
  }
  throw new Error("no brain");
}

export class EmailAgent extends Agent {
  initialState = { dropped: 0, lastAt: null };

  async onEmail(email, env, ctx) {
    const raw = await email.getRaw();
    const parsed = await PostalMime.parse(raw);
    let from = String(email.from || "");
    const me = await getOwner(this.env.DB, this.env);
    // Mail we sent ourselves via Email Sending carries a bounces@cf-bounce.<our domain> envelope;
    // for that one case, the real sender is the From header.
    const ours = "bounces@cf-bounce." + (me.mailbox.split("@")[1] || me.domain);
    const proof = senderVerdict({ headers: parsed.headers, envelope: from, from: parsed.from && parsed.from.address, ours });
    if (from.toLowerCase() === ours && parsed.from && parsed.from.address) from = String(parsed.from.address);
    const subject = String(parsed.subject || "(no subject)");
    const body = (parsed.text || parsed.html || "").slice(0, MAX_BODY);

    // Loop guard: never answer a machines' auto-reply/auto-notify/out-of-office.
    if (isAutoReplyEmail(parsed.headers || [])) {
      console.log(`[aime] skipped auto-reply from ${from}`);
      return;
    }

    // A letter that cannot prove who sent it is nobody's: no answer, no
    // acknowledgement (it would land on whoever was impersonated), nothing learned.
    if (proof === "failed") {
      try { await logEvent(this.env.DB, { kind: "dropped", sender: from, reason: "unproven-sender" }); } catch (e) {}
      console.log(`[aime] dropped <${from}>: the sender could not be proven`);
      return;
    }

    // Who is this? Tony, an agent, an approved member, a stranger asking to join,
    // someone Tony blocked, or a stranger. Only Tony, agents and members are served.
    const domain = me.domain, owner = me.email;
    let crew = AGENTS;
    try { crew = await roster(this.env.DB, this.env); } catch (e) {}
    let member = null;
    try { member = await getMember(this.env.DB, from); } catch (e) { console.error(`[aime] member read failed: ${e && e.message}`); }
    const who = classifySender({ from, owner, domain, agents: crew, member });

    if (who.mode === "stranger" && !isServiceAddress(from)) {
      // A person we do not know: record the join request and send ONE acknowledgement.
      // Never run the brain for a stranger.
      try {
        const m = await recordJoin(this.env.DB, { addr: from, name: String(parsed.from?.name || "").slice(0, 120) });
        await logEvent(this.env.DB, { kind: "join-request", sender: from, reason: "pending" });
        if (m && joinReplyAllowed({ lastJoinReply: m.last_join_reply })) {
          await this.replyToEmail(email, {
            fromName: this.env.AIME_FROM_NAME || "AIME",
            subject: `re: ${subject}`,
            body: joinReplyText(parsed.from?.name, me),
            secret: this.env.EMAIL_SECRET,
          });
          await markJoinReplied(this.env.DB, from);
          console.log(`[aime] join request from <${from}> acknowledged`);
        }
      } catch (e) {
        console.error(`[aime] join handling failed: ${e && e.message}`);
      }
      return;
    }

    // Allowlist + size gate, before any model call. The stored allowlist (edited
    // from the dashboard) is folded in with the AIME_ALLOWED env CSV, plus every
    // approved member.
    let extra = [];
    try {
      extra = (await listAllow(this.env.DB)).map((r) => r.addr);
      if (who.mode === "member") extra.push(from);
    } catch (e) {
      console.error(`[aime] allowlist read failed: ${e && e.message}`);
    }
    const g = guardEmail({
      from,
      subject,
      body,
      // The owner may always write, whichever address they gave in Settings.
      allowedCsv: [this.env.AIME_ALLOWED || "", who.mode === "owner" ? from : ""].filter(Boolean).join(","),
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

    // The conversation so far with THIS person, from the archive. Never from the
    // agent's own state: every letter reaches the same agent, so a thread kept
    // there would put one person's words into another's reply.
    let before = [];
    try { before = await personThread(this.env.DB, threadId); } catch (e) { console.error(`[aime] thread read failed: ${e && e.message}`); }
    this.setState({ dropped: this.state.dropped || 0, lastAt: new Date().toISOString() });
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

    // Daily cap for approved outsiders: a member gets MEMBER_PER_DAY replies at most.
    if (who.mode === "member") {
      let used = 0;
      try {
        const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        const row = await this.env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE thread = ? AND direction = 'out' AND created_at >= ?").bind(threadId, dayAgo).first();
        used = row && row.n ? row.n : 0;
      } catch (e) {
        console.error(`[aime] member usage read failed: ${e && e.message}`);
      }
      if (!memberUsageAllowed({ receivedToday: used })) {
        try { await logEvent(this.env.DB, { kind: "dropped", sender: from, reason: "member-daily-cap" }); } catch (e) {}
        console.log(`[aime] member <${from}> over daily cap; not replying`);
        return;
      }
    }

    // The month's replies are used up: the letter is kept and shown, not answered.
    if (!(await mayReply(this.env.DB, this.env))) {
      try { await logEvent(this.env.DB, { kind: "dropped", sender: from, reason: "monthly-limit" }); } catch (e) {}
      console.log(`[aime] monthly reply limit reached; kept <${from}>'s letter without answering`);
      return;
    }

    // What we already know about this person from earlier letters (long-term memory).
    let facts = "";
    try {
      facts = renderFacts(await listFacts(this.env.DB, threadId));
    } catch (e) {
      console.error(`[aime] memory read failed: ${e && e.message}`);
    }
    const person = member && member.name ? `${member.name} <${from}>` : from;

    // The MCP tools the writer may reach. A mail sender is either Tony (owner) or
    // one of the crew agents, so the scope is theirs; a member or stranger gets none.
    let tools = [];
    try {
      const caller = who.mode === "owner" ? "owner" : who.mode === "agent" ? who.agent : "";
      // An app may act only on a letter whose sender was proven.
      if (caller && proof === "verified") tools = scopedTools(await listServers(this.env.DB), caller);
    } catch (e) {
      console.error(`[aime] mcp tools read failed: ${e && e.message}`);
    }
    const mcpCall = async (server, tool, args) => {
      const r = await runTool(this.env.DB, this.env, { agent: "aime", server, tool, args });
      if (!r.ok) throw new Error(r.error);
      return resultText(r.result);
    };

    // Compose the reply. A brain failure degrades to a canned, honest reply.
    let result;
    try {
      result = tools.length
        ? await composeReplyWithTools({
            subject,
            body,
            thread: before,
            facts,
            person,
            owner: me,
            agents: crew,
            tools,
            call: mcpCall,
            brain: (messages) => askModel(this.env, messages, { maxTokens: 512 }),
          })
        : await composeReply({
            subject,
            body,
            thread: before,
            facts,
            person,
            owner: me,
            agents: crew,
            brain: (messages) => askModel(this.env, messages, { maxTokens: 512 }),
          });
    } catch (e) {
      console.error(`[aime] brain error: ${e && e.message}`);
      result = { reply: cannedReply("brain"), subject: `re: ${subject}` };
    }

    // replyToEmail is structurally bound to the original sender: we never compose
    // to a sender-instructed address, only back to the person who wrote to us.
    if (isAgentAddress(from, domain, crew)) {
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
    // Learn durable facts about this person from the exchange. Best effort, after
    // the reply has gone out so it can never delay (or break) the answer.
    if (ctx) ctx.waitUntil(learnAbout(this.env, threadId, subject, body, result.reply));
    else await learnAbout(this.env, threadId, subject, body, result.reply);
    console.log(`[aime] replied to <${from}>`);
  }
}

// Who is calling? The dashboard password is the owner. Otherwise the user name is an agent's
// name and the password is that agent's own key (scoped to that agent's mailbox).
async function whoAmI(request, env, agents = AGENTS) {
  if (checkAuth(request, env) || (await cookieOk(request, env)) || (await ownerPasswordOk(request, env))) return { role: "owner" };
  // The AIME Desktop on this machine signs in by itself: it sends the token as
  // a bearer header (the window never has to ask for a password), and only a
  // request coming from this machine itself is accepted.
  const host = new URL(request.url).hostname;
  const fromThisMachine = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  if (bearer && fromThisMachine) {
    const token = env && env.AIME_ADMIN_TOKEN ? String(env.AIME_ADMIN_TOKEN).trim() : "";
    if (token && bearer[1] === token) return { role: "owner" };
  }
  const h = request.headers.get("authorization") || "";
  const m = /^Basic\s+(.+)$/i.exec(h);
  if (!m) return null;
  let dec = ""; try { dec = atob(m[1]); } catch (e) { return null; }
  const at = dec.indexOf(":"); if (at < 0) return null;
  const name = dec.slice(0, at).toLowerCase(), key = dec.slice(at + 1);
  if (!agents.includes(name)) return null;
  try { if (await verifyAgentKey(env.DB, name, key, agents)) return { role: "agent", name }; } catch (e) {}
  return null;
}
// One mailbox: aime@<your-domain> lands here; the local part is the inbox id.
export default {
  async email(message, env, ctx) {
    const { domain, email: owner } = await getOwner(env.DB, env);
    const box = localPart(message.to);
    // The crew roster is per customer (Settings or AIME_AGENTS), so read it first.
    let agents = AGENTS;
    try { agents = await roster(env.DB, env); } catch (e) {}
    if (agents.includes(box)) {
      // A personal agent mailbox: store it, never auto-reply. The agent reads it
      // (and decides whether to answer) on its own.
      let extra = [];
      try { extra = (await listAllow(env.DB)).map((r) => r.addr); } catch (e) {}
      const r = await receive({ env, message, domain, owner, extra, agents, parse: (raw) => PostalMime.parse(raw) });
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
    const signin = await serveSignIn(request, env, url);
    if (signin) return signin;
    // Coming back from an app's sign-in page, in the person's browser (src/connector-auth.js).
    // No sign-in of AIME's own: only someone who holds the secret `state` gets anywhere.
    if (url.pathname === "/oauth/callback" && request.method === "GET") {
      const r = await finishSignIn(env, url);
      if (!r.ok) return doneSigningIn(false, "Not connected", r.error);
      const a = await adoptConnector(env.DB, env, r.server);
      const title = (connector(r.server.name) || {}).title || r.server.name;
      if (!a.ok) { await forgetSecret(env, r.server.name); return doneSigningIn(false, "Not connected", a.error); }
      return doneSigningIn(true, title + " is connected", "You can close this tab and go back to AIME.");
    }
    // The Manual has nothing private in it, so it needs no sign-in: Help > Manual
    // can open it in the app's window even before you are connected.
    if (url.pathname === "/manual") {
      return new Response(renderManual(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
    // /shell is the page without the sign-in gate: nothing in it is private,
    // and a loader that cannot send a header (the starting page's no-cors
    // check) still gets it - the page sends the token for everything after.
    // Answered before any database read, so it is as fast as the server.
    if (url.pathname === "/shell") {
      const version = typeof __AIME_VERSION__ === "string" ? __AIME_VERSION__ : "0.1.1";
      return new Response(renderConsole("", version, ownerOf(env), rosterOf(env)), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }
    // The drawings behind the paper themes. Nothing private in them.
    if (url.pathname.startsWith("/art/") && request.method === "GET") {
      if (url.pathname === "/art/flags.woff2") {
        // Flag emoji for Windows, which draws them as letters (see font-flags.js).
        const bytes = Uint8Array.from(atob(FLAGS_WOFF2), (c) => c.charCodeAt(0));
        return new Response(bytes, { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=604800", "x-content-type-options": "nosniff" } });
      }
      if (url.pathname === "/art/doctorbird.webp") {
        // The doctor bird is a render, not a drawing: a WebP with a clear background, kept in the code as base64.
        const bytes = Uint8Array.from(atob(DOCTORBIRD_WEBP), (c) => c.charCodeAt(0));
        return new Response(bytes, { headers: { "content-type": "image/webp", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } });
      }
      const svg = paperArt(url.pathname.slice(5));
      return svg ? new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } }) : new Response("not found", { status: 404 });
    }
    if (url.pathname === "/" || url.pathname === "/admin" || url.pathname === "/classic") {
      // The same two ways in the API takes: a basic sign-in, or (from this
      // machine only) the desktop app's bearer token - so the app's window
      // never asks for a password it already knows. No database read before
      // this check: the page itself needs none, and a window that opens at
      // startup should get it as fast as the server can answer.
      let agents0 = AGENTS;
      const who = await whoAmI(request, env, agents0);
      if (!who && hosted(env)) return toSignIn();
      if (!who) {
        return new Response("AIME — sign in required", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="AIME", charset="UTF-8"' },
        });
      }
      // The crew card shows the brain that actually answers mail: the model set in
      // Settings (or AIME_LLM_URL), else Workers AI.
      let mc = { url: env.AIME_LLM_URL, model: env.AIME_LLM_MODEL };
      try { mc = await modelConfig(env.DB, env); } catch (e) {}
      const brain = mc.url ? (mc.model || "custom endpoint") : "Workers AI";
      // One source of truth for the version: package.json, injected at build time by wrangler.
      const version = typeof __AIME_VERSION__ === "string" ? __AIME_VERSION__ : "0.1.1";
      return new Response(url.pathname === "/classic" ? renderDashboard() : renderConsole(brain, version, { ...(await getOwner(env.DB, env)), hosted: hosted(env) }, await roster(env.DB, env)), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }
    if (url.pathname.startsWith("/api/")) {
      if (fromAnotherSite(request)) return new Response("wrong site", { status: 403 });
      let agents = AGENTS;
      try { agents = await roster(env.DB, env); } catch (e) {}
      const who = await whoAmI(request, env, agents);
      if (!who) return new Response("auth required", { status: 401 });
      if (url.pathname.startsWith("/api/mail/")) return serveMail(request, env, url, who, agents);
      if (url.pathname.startsWith("/api/chat/")) return serveChat(request, env, url, who, ctx, agents, (c) => mailCall(env, c, () => runTool(env.DB, env, { agent: "owner", server: c.server, tool: c.tool, args: c.args })));
      // MCP is scoped per agent, so it is served before the owner-only gate below:
      // an agent may list and call only the servers its scope allows.
      if (url.pathname.startsWith("/api/mcp/")) {
        // What Mission Control offers as one-click connectors (src/connectors-catalog.js).
        if (url.pathname === "/api/mcp/catalog" && request.method === "GET") {
          if (!who || who.role !== "owner") return new Response(JSON.stringify({ error: "owner only" }), { status: 403, headers: { "content-type": "application/json" } });
          return new Response(JSON.stringify(CONNECTORS), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
        }
        return serveMcp(request, env, url, who);
      }
      // The owner's own mail, added with an address and a password (src/mailhub.js).
      if (url.pathname === "/api/mailboxes" || url.pathname.startsWith("/api/mailboxes/")) return serveMailboxes(request, env, url, who, agents);
      // Inboxes: an agent sees only its own mailbox; accounts are owner-managed.
      if (url.pathname.startsWith("/api/inboxes")) {
        const me = who.role === "owner" ? "owner" : who.name || "";
        await ensureDesk(env.DB);
        return serveInboxes(request, env, url, who, agents, (c) => mailCall(env, c, () => runTool(env.DB, env, { agent: me, server: c.server, tool: c.tool, args: c.args })));
      }
      // The desk: Inbox/Triage/Daily Brief over every inbox, colour labels, address book.
 // The letter templates the console offers in compose (src/templates.js).
 if (url.pathname === "/api/templates" && request.method === "GET") {
   if (!who) return new Response(JSON.stringify({ error: "sign in" }), { status: 401, headers: { "content-type": "application/json" } });
   return new Response(JSON.stringify(TEMPLATES), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
 }
      if (url.pathname.startsWith("/api/desk")) {
        const me = who.role === "owner" ? "owner" : who.name || "";
        return serveDesk(request, env, url, who, agents, (c) => mailCall(env, c, () => runTool(env.DB, env, { agent: me, server: c.server, tool: c.tool, args: c.args })));
      }
      if (who.role !== "owner") return new Response("forbidden", { status: 403 });
      if (url.pathname.startsWith("/api/alerts") || url.pathname.startsWith("/api/reminders")) {
        await ensureDesk(env.DB);
        return serveAlerts(request, env, url, (c) => mailCall(env, c, () => runTool(env.DB, env, { agent: "owner", ownerAsked: true, server: c.server, tool: c.tool, args: c.args })), pageId());
      }
      if (url.pathname.startsWith("/api/cleanup/")) {
        return serveCleanup(request, env, url, (c) => mailCall(env, c, () => runTool(env.DB, env, { agent: "owner", ownerAsked: true, server: c.server, tool: c.tool, args: c.args })), (messages) => askModel(env, messages, { maxTokens: 700, timeoutMs: 45000 }), agents);
      }
      if (url.pathname.startsWith("/api/settings")) return serveSettings(request, env, url);
      if (url.pathname.startsWith("/api/keys")) return serveKeys(request, env, url, agents);
      if (url.pathname.startsWith("/api/members") || url.pathname.startsWith("/api/memory") || url.pathname.startsWith("/api/connectors")) return servePeople(request, env, url);
      if (url.pathname.startsWith("/api/voice")) return serveVoice(request, env, url);
      return serveApi(request, env, url);
    }
    return (
      (await routeAgentRequest(request, env, ctx)) ??
      new Response("AIME worker online.", { headers: { "content-type": "text/plain" } })
    );
  },
  // The sweep on a timer (wrangler.jsonc "triggers"): every label is searched
  // for across every inbox, in the background, with nobody asking.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sweepLabels(env, (c) => mailCall(env, c)).then((r) => console.log(`[aime] sweep done: ${JSON.stringify(r)}`)));
  },
};