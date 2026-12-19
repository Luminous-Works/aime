// AIME — admin dashboard. Served by the same Worker as the mail path.
// NOTE: this is admin UI, not DSP — plain HTML/CSS/JS on purpose, no framework,
// no build step. Large type and a saturated accent, for low vision and glare.
// Auth is HTTP Basic against AIME_ADMIN_TOKEN (fail closed). Put Cloudflare
// Access in front later for a real login wall.
import {
  stats,
  listThreads,
  getThread,
  recentEvents,
  listAllow,
  addAllow,
  removeAllow,
} from "./db.js";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

// Basic auth: password must equal AIME_ADMIN_TOKEN. Missing token => deny (fail closed).
export function checkAuth(request, env) {
  const token = env && env.AIME_ADMIN_TOKEN ? String(env.AIME_ADMIN_TOKEN).trim() : "";
  if (!token) return false;
  const h = request.headers.get("authorization") || "";
  const m = /^Basic\s+(.+)$/i.exec(h);
  if (!m) return false;
  let decoded = "";
  try {
    decoded = atob(m[1]);
  } catch {
    return false;
  }
  const pass = decoded.includes(":") ? decoded.slice(decoded.indexOf(":") + 1) : decoded;
  // Constant-ish compare; avoids trivial timing oracle.
  if (pass.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= pass.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

export async function serveApi(request, env, url) {
  const p = url.pathname;
  if (p === "/api/stats") return json(await stats(env.DB));
  if (p === "/api/threads") return json(await listThreads(env.DB));
  if (p === "/api/events") return json(await recentEvents(env.DB));
  if (p === "/api/allow") {
    if (request.method === "GET") return json(await listAllow(env.DB));
    if (request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      await addAllow(env.DB, body.addr);
      return json({ ok: true });
    }
    if (request.method === "DELETE") {
      const addr = url.searchParams.get("addr") || "";
      await removeAllow(env.DB, addr);
      return json({ ok: true });
    }
  }
  const mt = /^\/api\/thread\/(.+)$/.exec(p);
  if (mt) return json(await getThread(env.DB, decodeURIComponent(mt[1])));
  return json({ error: "not found" }, 404);
}

export function renderDashboard() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AIME — mail</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;600;700&family=JetBrains+Mono:wght@400;500;700&family=Crimson+Text:ital,wght@0,400;0,600;1,400&display=swap" rel="stylesheet">
<style>
  /* Same palette as Mission Control (src/console.js): deep blue-black, green, gold. */
  :root { --bg:#020609; --bg1:#060d14; --bg2:#0b1825; --panel:#060d14; --line:rgba(46,204,113,.16); --line2:rgba(46,204,113,.35); --tx:#e6eef7; --dim:#8fa8ba; --muted:#4a6577; --hi:#e8b84b; --green:#2ECC71; --bad:#ff4d3d; --ok:#2ECC71;
    --mono:Twemoji Country Flags,'JetBrains Mono','Courier New',monospace; --head:Twemoji Country Flags,'Rajdhani','Arial Narrow',sans-serif; --body:Twemoji Country Flags,'Crimson Text',Georgia,serif; }
  * { box-sizing:border-box; }
  /* Scrollbars in the console's palette, not the browser's default. */
  *{scrollbar-width:thin;scrollbar-color:var(--line2) transparent}
  ::-webkit-scrollbar{width:10px;height:10px}
  ::-webkit-scrollbar-track{background:transparent}
  ::-webkit-scrollbar-thumb{background:var(--line2);border-radius:6px;border:2px solid transparent;background-clip:padding-box}
  ::-webkit-scrollbar-thumb:hover{background:var(--green);background-clip:padding-box}
  ::-webkit-scrollbar-corner{background:transparent}
  body { margin:0; background:radial-gradient(1200px 600px at 70% -10%,#0b2a1c 0%,transparent 60%),var(--bg); color:var(--tx); font:18px/1.45 var(--body); }
  header { padding:14px 24px; border-bottom:1px solid var(--line2); background:linear-gradient(180deg,var(--bg2),var(--bg1)); display:flex; align-items:baseline; gap:16px; }
  h1 { font:700 26px var(--head); letter-spacing:.14em; margin:0; text-transform:uppercase; }
  h1 b { color:var(--green); text-shadow:0 0 14px rgba(46,204,113,.55); }
  .sub { color:var(--dim); font:500 13px var(--mono); letter-spacing:.12em; text-transform:uppercase; }
  main { padding:24px; display:grid; gap:24px; grid-template-columns:320px 1fr; align-items:start; }
  .cards { display:flex; gap:12px; flex-wrap:wrap; grid-column:1/-1; }
  .card { background:linear-gradient(180deg,var(--bg2),var(--bg1)); border:1px solid var(--line); border-radius:10px; padding:14px 18px; min-width:150px; position:relative; overflow:hidden; }
  .card:before { content:""; position:absolute; left:0; top:0; bottom:0; width:3px; background:var(--green); }
  .card .n { font:700 34px var(--head); color:var(--tx); font-variant-numeric:tabular-nums; }
  .card .k { color:var(--dim); font:500 13px var(--mono); text-transform:uppercase; letter-spacing:.14em; }
  .panel { background:var(--bg1); border:1px solid var(--line); border-radius:12px; overflow:hidden; }
  .panel h2 { margin:0; padding:12px 16px; font:700 14px var(--mono); letter-spacing:.2em; text-transform:uppercase; color:var(--dim); border-bottom:1px solid var(--line); }
  ul { list-style:none; margin:0; padding:0; max-height:60vh; overflow:auto; }
  li { padding:10px 16px; border-bottom:1px solid var(--line); cursor:pointer; }
  li:hover { background:rgba(46,204,113,.08); }
  li .from { font-weight:600; }
  li .when { color:var(--dim); font:12px var(--mono); }
  li .n { color:var(--hi); font:12px var(--mono); }
  .msgs { padding:16px; display:grid; gap:12px; }
  .msg { border-left:3px solid var(--line); padding:6px 12px; }
  .msg.in { border-color:var(--hi); }
  .msg.out { border-color:var(--green); }
  .msg .meta { color:var(--dim); font:12px var(--mono); margin-bottom:4px; }
  .msg pre { white-space:pre-wrap; word-break:break-word; margin:0; font:inherit; }
  .row { display:flex; gap:8px; padding:10px 16px; align-items:center; }
  input { background:var(--bg); color:var(--tx); border:1px solid var(--line); border-radius:8px; padding:8px 10px; font:inherit; flex:1; }
  button { background:var(--green); color:#04140b; border:0; border-radius:8px; padding:8px 14px; font:700 15px var(--head); letter-spacing:.08em; text-transform:uppercase; cursor:pointer; }
  button:hover { filter:brightness(1.1); }
  button.ghost { background:transparent; color:var(--bad); border:1px solid var(--line); padding:4px 8px; font:500 13px var(--mono); }
  .drop { color:var(--bad); }
  .empty { padding:16px; color:var(--dim); }
  .crew { grid-column:1/-1; }
  .tabs { display:flex; gap:8px; flex-wrap:wrap; padding:12px 16px; border-bottom:1px solid var(--line); }
  .tab { background:transparent; color:var(--tx); border:1px solid var(--line); border-radius:999px; padding:8px 16px; font:700 15px var(--head); letter-spacing:.08em; text-transform:uppercase; }
  .tab.on { background:rgba(46,204,113,.12); color:var(--green); border-color:var(--line2); }
  .tab .badge { background:var(--hi); color:#201500; border-radius:999px; padding:1px 8px; margin-left:8px; font:700 13px var(--mono); }
  .mail { padding:16px; display:grid; gap:12px; max-height:55vh; overflow:auto; }
  .mm { background:var(--bg); border:1px solid var(--line); border-left:5px solid var(--line); border-radius:8px; padding:10px 14px; }
  .mm.in { border-left-color:var(--hi); } .mm.out { border-left-color:var(--green); } .mm.new { background:rgba(232,184,75,.06); }
  .mm .meta { color:var(--dim); font:13px var(--mono); margin-bottom:4px; }
  .mm .subj { font:700 18px var(--head); letter-spacing:.04em; }
  .mm pre { display:none; white-space:pre-wrap; word-break:break-word; margin:6px 0 0; font:inherit; font-size:16px; }
  .mm.open pre { display:block; }
  .mm.open { cursor:default; }
  .mm .subj, .mm .meta { cursor:pointer; }
  .mm button.ghost { margin-top:8px; }
  .mm .tag { background:var(--hi); color:#201500; border-radius:6px; padding:0 6px; font:700 12px var(--mono); margin-left:6px; }
  .compose { display:grid; gap:8px; padding:14px 16px; border-top:1px solid var(--line); background:var(--bg2); }
  .compose .r1 { display:flex; gap:8px; flex-wrap:wrap; }
  select, textarea { background:var(--bg); color:var(--tx); border:1px solid var(--line); border-radius:8px; padding:8px 10px; font:inherit; }
  textarea { width:100%; min-height:90px; resize:vertical; }
  #sendNote { color:var(--green); font-size:14px; }
  .agents { grid-column:1/-1; }
  .acards { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:12px; padding:16px; }
  .ac { background:var(--bg); border:1px solid var(--line); border-radius:10px; padding:14px; display:grid; gap:8px; }
  .ac .nm { font:700 22px var(--head); letter-spacing:.06em; text-transform:uppercase; }
  .ac .st { color:var(--dim); font:14px var(--mono); }
  .ac .st.live { color:var(--green); }
  .ac .btns { display:flex; gap:8px; flex-wrap:wrap; }
  .keybox { margin:0 16px 16px; padding:14px; border:1px solid var(--hi); border-radius:10px; background:rgba(232,184,75,.07); display:none; gap:8px; }
  .keybox code { font:700 20px/1.4 var(--mono); color:var(--hi); word-break:break-all; user-select:all; }
  .pill { border-radius:999px; padding:1px 8px; font:700 12px var(--mono); margin-left:6px; }
  .pill.pending { background:var(--hi); color:#201500; }
  .pill.approved { background:var(--green); color:#04140b; }
  .pill.blocked { background:var(--bad); color:#fff; }
  .people { grid-column:1/-1; }
  .peoplegrid { display:grid; grid-template-columns:minmax(260px,1fr) minmax(0,1.6fr); align-items:start; }
  @media(max-width:900px){ .peoplegrid { grid-template-columns:1fr; } }
  .peoplegrid ul { max-height:none; }
  .mem { padding:12px 16px; display:none; border-left:1px solid var(--line); min-height:60px; }
  .mem h3 { margin:0 0 8px; font:700 13px var(--mono); letter-spacing:.14em; text-transform:uppercase; color:var(--dim); }
  .mem li { cursor:default; display:flex; gap:8px; align-items:baseline; }
  .mem li span.fact { flex:1; line-height:1.45; }
  .mem li span.when { white-space:nowrap; }
  button.sec { background:transparent; color:var(--tx); border:1px solid var(--line2); }
  /* Help: the "how to hook up your own models" reference. */
  .help { grid-column:1/-1; }
  .help .hrow { padding:12px 16px; border-bottom:1px solid var(--line); }
  .help .hrow:last-child { border-bottom:0; }
  .help b { font:700 17px var(--head); letter-spacing:.05em; text-transform:uppercase; color:var(--green); }
  .help p { margin:6px 0; color:var(--tx); }
  .help .muted { color:var(--dim); }
  .help code, .help pre { font-family:var(--mono); font-size:14px; }
  .help code { background:rgba(46,204,113,.09); border:1px solid var(--line); border-radius:5px; padding:0 5px; color:var(--hi); }
  .help pre { background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:10px 12px; overflow:auto; margin:8px 0; color:var(--tx); }
  /* Settings: the in-app setup screen (crew, model provider, voice). */
  .settings { grid-column:1/-1; }
  .setgrid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:0; }
  .sbox { padding:16px; display:grid; gap:8px; border-right:1px solid var(--line); align-content:start; }
  .sbox:last-child { border-right:0; }
  .sbox b { font:700 17px var(--head); letter-spacing:.05em; text-transform:uppercase; color:var(--green); }
  .sbox .muted { color:var(--dim); margin:0; }
  .srow { display:flex; gap:10px; align-items:center; }
  .snote { color:var(--green); font:13px var(--mono); }
</style></head>
<body>
<header><h1><b>AIME</b> · Mail Admin</h1><span class="sub" id="who"></span><span class="sub" style="margin-left:auto"><a href="/" style="color:var(--green);text-decoration:none">Mission Control →</a></span></header>
<main>
  <div class="cards" id="cards"></div>
  <section class="panel crew">
    <h2>Crew mail</h2>
    <div class="tabs" id="tabs"></div>
    <div class="row" style="padding:0 16px 10px"><button class="sec" id="onlyNew">Show unread only</button><button class="sec" id="markAll">Mark all read</button></div>
    <div class="mail" id="crewMail"></div>
    <div class="compose">
      <div class="r1">
        <select id="toWho"></select>
        <input id="subj" placeholder="subject" autocomplete="off">
      </div>
      <textarea id="body" placeholder="Write to the crew..."></textarea>
      <div class="row" style="padding:0"><button id="sendBtn">Send</button><span id="sendNote"></span></div>
    </div>
  </section>
  <section class="panel agents">
    <h2>Agents &amp; keys</h2>
    <div class="acards" id="acards"></div>
    <div class="keybox" id="keybox"></div>
  </section>
  <section class="panel people">
    <h2>People <span id="peopleN"></span></h2>
    <div class="peoplegrid">
      <ul id="people"></ul>
      <div class="mem" id="memBox"></div>
    </div>
  </section>
  <section class="panel">
    <h2>Allowlist</h2>
    <div class="row"><input id="newAddr" placeholder="name@example.com" autocomplete="off"><button id="addBtn">Add</button></div>
    <ul id="allow"></ul>
  </section>
  <section class="panel">
    <h2 id="rightTitle">Conversations</h2>
    <ul id="threads"></ul>
    <div class="msgs" id="thread"></div>
  </section>
  <section class="panel" style="grid-column:1/-1">
    <h2>Dropped / blocked</h2>
    <ul id="events"></ul>
  </section>
  <section class="panel settings">
    <h2>Settings</h2>
    <div class="setgrid">
      <div class="sbox">
        <b>Crew (agents on this server)</b>
        <p class="muted">Comma-separated mailbox names. Bring your own: <code>hermes, openclaw, shiela</code>.</p>
        <input id="setAgents" placeholder="claude, chatgpt, gemini" autocomplete="off">
        <div class="srow"><button class="sec" id="saveAgents">Save crew</button><span class="snote" id="agentsNote"></span></div>
      </div>
      <div class="sbox">
        <b>Model provider</b>
        <p class="muted">Any OpenAI-compatible endpoint: a hosted subscription, or a model on your own machine.</p>
        <select id="setProvider"></select>
        <input id="setUrl" placeholder="https://your-provider.example/v1/chat/completions" autocomplete="off">
        <input id="setModel" placeholder="model name exactly as the provider lists it" autocomplete="off">
        <input id="setKey" type="password" placeholder="API key (leave blank to keep the saved one)" autocomplete="off">
        <input id="setClaudeKey" type="password" placeholder="Anthropic API key, for @claude in chat (leave blank to keep the saved one)" autocomplete="off">
        <div class="srow"><button class="sec" id="saveModel">Save model</button><span class="snote" id="modelNote"></span></div>
      </div>
      <div class="sbox">
        <b>Voice</b>
        <p class="muted">ElevenLabs for the voiceover endpoint; chat speech uses the browser's voices.</p>
        <input id="setVoiceId" placeholder="voice id (optional)" autocomplete="off">
        <input id="setVoiceKey" type="password" placeholder="ElevenLabs API key (leave blank to keep the saved one)" autocomplete="off">
        <div class="srow"><button class="sec" id="saveVoice">Save voice</button><span class="snote" id="voiceNote"></span></div>
      </div>
    </div>
  </section>
  <section class="panel help">
    <h2>Help · bring your own models, subscriptions and voice</h2>
    <div class="hrow">
      <b>The brain that answers your mail</b>
      <p>AIME talks to any model server that speaks the OpenAI chat-completions API. That covers a hosted subscription (SubQ, OpenRouter, Together, Groq, Fireworks, DeepInfra, OpenAI itself, an Anthropic or Google gateway…) and a model running on your own machine (Ollama, LM Studio, llama.cpp, vLLM).</p>
      <p class="muted">You give the worker three settings, and nothing else changes:</p>
      <pre>AIME_LLM_URL      https://your-provider.example/v1/chat/completions
AIME_LLM_API_KEY  your key (a secret: wrangler secret put AIME_LLM_API_KEY)
AIME_LLM_MODEL    the model name exactly as the provider lists it</pre>
      <p class="muted">For local development put them in <code>.dev.vars</code>; for the deployed worker use <code>wrangler secret put</code> (key) and <code>[vars]</code> in <code>wrangler.toml</code> (URL and model). With no URL set, AIME falls back to Cloudflare Workers AI. The Crew card in Mission Control always shows which brain is answering.</p>
    </div>
    <div class="hrow">
      <b>A model on your own machine</b>
      <p>Ollama: <code>ollama serve</code>, then point AIME at <code>http://localhost:11434/v1/chat/completions</code> with model <code>llama3.1</code> (or whatever you pulled). LM Studio uses <code>http://localhost:1234/v1/chat/completions</code>. A local model on <code>localhost</code> only works when the worker runs on that same machine (like <code>wrangler dev --local</code>); a deployed worker in the cloud cannot reach your laptop, so use a hosted endpoint or a tunnel there.</p>
    </div>
    <div class="hrow">
      <b>Your memory</b>
      <p>AIME remembers people in its own database, and you can feed it more: POST a list of facts to <code>/api/memory</code>, or import an Obsidian vault with <code>node scripts/import-obsidian.mjs &lt;vault folder&gt;</code>. Profile facts outrank notes when the prompt is built, so what matters most is what AIME reads first.</p>
    </div>
    <div class="hrow">
      <b>Your voice</b>
      <p>MCP servers (Stripe, Gmail, Calendar, Atlassian…) are managed from the API: <code>POST /api/mcp/servers</code> with <code>{"name":"stripe","url":"https://…","auth_header":"Authorization","agents":["claude"]}</code> adds one; an empty <code>agents</code> list shares it with every agent. Each token lives in a Worker secret named <code>MCP_AUTH_&lt;NAME&gt;</code>, never in the database. <code>POST /api/mcp/sync</code> fetches the server's tools, and <code>POST /api/mcp/call</code> runs one; every call is logged.</p>
      <p>In AIME Chat, press the speaker button to hear AIME's replies read aloud (your browser's own voices, no key needed), or the one next to a message to hear that message. For a polished voiceover, set <code>ELEVENLABS_API_KEY</code> (optionally <code>AIME_VOICE_ID</code>) and use <code>/api/voice/speak</code> with <code>{ "text": "…" }</code>; the reply is an audio file. Never share a key in a message.</p>
    </div>
  </section>
</main>
<script>
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s??'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const when = (t) => { try { return new Date(t).toLocaleString(); } catch { return t; } };

async function api(path, opt) {
  const r = await fetch(path, opt);
  if (!r.ok) throw new Error(r.status + '');
  return r.json();
}

function drawCards(s) {
  $('#cards').innerHTML =
    card(s.received, 'received') + card(s.replied, 'replied') + card(s.dropped, 'dropped') + card(s.threads, 'threads');
  $('#who').textContent = 'inbox: aime';
}
const card = (n, k) => '<div class="card"><div class="n">' + (n|0) + '</div><div class="k">' + k + '</div></div>';

function drawThreads(ts) {
  const ul = $('#threads'); ul.innerHTML = '';
  $('#rightTitle').textContent = 'Conversations (' + ts.length + ')';
  if (!ts.length) { ul.innerHTML = '<li class="empty">No mail yet.</li>'; return; }
  ts.forEach(t => {
    const li = document.createElement('li');
    li.innerHTML = '<div class="from">' + esc(t.thread) + ' <span class="n">' + t.n + '</span></div>' +
                   '<div class="when">' + esc(t.subject || '') + ' — ' + when(t.last) + '</div>';
    li.onclick = () => openThread(t.thread);
    ul.appendChild(li);
  });
}

async function openThread(id) {
  const msgs = await api('/api/thread/' + encodeURIComponent(id));
  const box = $('#thread'); box.innerHTML = '';
  msgs.forEach(m => {
    const d = document.createElement('div');
    d.className = 'msg ' + (m.direction === 'out' ? 'out' : 'in');
    d.innerHTML = '<div class="meta">' + (m.direction === 'out' ? 'AIME → ' + esc(m.sender) : 'them ← ' + esc(m.sender)) +
                  ' · ' + when(m.created_at) + ' · ' + esc(m.subject || '') + '</div><pre>' + esc(m.body) + '</pre>';
    box.appendChild(d);
  });
}

function drawAllow(list) {
  const ul = $('#allow'); ul.innerHTML = '';
  if (!list.length) { ul.innerHTML = '<li class="empty">No extra addresses. Only AIME_ALLOWED applies.</li>'; return; }
  list.forEach(a => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="from">' + esc(a.addr) + '</span>';
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = 'remove';
    b.onclick = async (e) => { e.stopPropagation(); await api('/api/allow?addr=' + encodeURIComponent(a.addr), { method: 'DELETE' }); refresh(); };
    li.appendChild(b);
    ul.appendChild(li);
  });
}

function drawEvents(evs) {
  const ul = $('#events'); ul.innerHTML = '';
  if (!evs.length) { ul.innerHTML = '<li class="empty">Nothing dropped.</li>'; return; }
  evs.forEach(e => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="drop">' + esc(e.kind) + '</span> <span class="from">' + esc(e.sender) + '</span> ' +
                   '<span class="when">' + esc(e.reason) + ' · ' + when(e.created_at) + '</span>';
    ul.appendChild(li);
  });
}

let PEOPLE = [], MEMADDR = null;
function drawPeople(list) {
  PEOPLE = list;
  const ul = $('#people'); ul.innerHTML = '';
  $('#peopleN').textContent = list.length ? '(' + list.length + ')' : '';
  if (!list.length) { ul.innerHTML = '<li class="empty">Nobody has written in yet.</li>'; return; }
  list.forEach(m => {
    const li = document.createElement('li');
    li.innerHTML = '<div class="from">' + esc(m.name || m.addr) + '<span class="pill ' + esc(m.status) + '">' + esc(m.status) + '</span></div>' +
                   '<div class="when">' + esc(m.addr) + ' · since ' + when(m.created_at) + '</div>';
    li.onclick = () => openMemory(m.addr);
    if (m.status !== 'approved') {
      const ok = document.createElement('button'); ok.textContent = 'approve';
      ok.onclick = async (e) => { e.stopPropagation(); await api('/api/members/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ addr: m.addr, status: 'approved' }) }); refresh(); };
      li.appendChild(ok);
    }
    if (m.status !== 'blocked') {
      const no = document.createElement('button'); no.className = 'ghost'; no.textContent = 'block';
      no.onclick = async (e) => { e.stopPropagation(); await api('/api/members/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ addr: m.addr, status: 'blocked' }) }); refresh(); };
      li.appendChild(no);
    }
    ul.appendChild(li);
  });
}

async function openMemory(addr) {
  MEMADDR = addr;
  const box = $('#memBox');
  box.style.display = 'block';
  box.innerHTML = '<h3>Memory · ' + esc(addr) + '</h3><ul id="memList"><li class="empty">loading…</li></ul>';
  const facts = await api('/api/memory?addr=' + encodeURIComponent(addr));
  const ul = $('#memList'); ul.innerHTML = '';
  if (!facts.length) { ul.innerHTML = '<li class="empty">Nothing remembered yet. Facts are learned from each exchange.</li>'; return; }
  facts.forEach(f => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="fact">' + esc(f.fact) + '</span><span class="when">' + when(f.last_seen) + '</span>';
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = 'forget';
    b.onclick = async (e) => { e.stopPropagation(); await api('/api/memory?addr=' + encodeURIComponent(addr) + '&id=' + f.id, { method: 'DELETE' }); openMemory(addr); };
    li.appendChild(b);
    ul.appendChild(li);
  });
}

async function refresh() {
  try {
    const [s, ts, evs, allow, people] = await Promise.all([api('/api/stats'), api('/api/threads'), api('/api/events'), api('/api/allow'), api('/api/members')]);
    drawCards(s); drawThreads(ts); drawEvents(evs); drawAllow(allow); drawPeople(people);
    if (MEMADDR && $('#memBox').style.display === 'block') openMemory(MEMADDR);
  } catch (e) { $('#who').textContent = 'load failed (' + e.message + ')'; }
}

$('#addBtn').onclick = async () => {
  const v = $('#newAddr').value.trim();
  if (!v) return;
  await api('/api/allow', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ addr: v }) });
  $('#newAddr').value = ''; refresh();
};
$('#newAddr').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#addBtn').click(); });
// The crew roster is per customer: filled from /api/settings (see loadSettings).
let AG = ['claude','pickle','ox','glm','gemini'];
let CREW = [], COUNTS = {}, TAB = 'all';
function drawTabs() {
  const t = $('#tabs'); t.innerHTML = '';
  ['all'].concat(AG).forEach(k => {
    const b = document.createElement('button'); b.className = 'tab' + (k === TAB ? ' on' : '');
    const n = k === 'all' ? AG.reduce((s, a) => s + (COUNTS[a] || 0), 0) : (COUNTS[k] || 0);
    b.innerHTML = esc(k === 'all' ? 'Everyone' : (k === 'glm' ? 'GLM' : k.charAt(0).toUpperCase() + k.slice(1))) + (n ? '<span class="badge">' + n + '</span>' : '');
    b.onclick = () => { TAB = k; drawTabs(); drawCrew(); };
    t.appendChild(b);
  });
}
function drawCrew() {
  const box = $('#crewMail'); box.innerHTML = '';
  let rows = CREW.filter(m => TAB === 'all' || m.mailbox === TAB);
  if (ONLY_NEW) rows = rows.filter(m => m.direction === 'in' && !m.is_read);
  const nNew = CREW.filter(m => m.direction === 'in' && !m.is_read && (TAB === 'all' || m.mailbox === TAB)).length;
  if ($('#onlyNew')) $('#onlyNew').textContent = ONLY_NEW ? 'Show everything' : 'Show unread only (' + nNew + ')';
  if (!rows.length) { box.innerHTML = '<div class="empty">' + (ONLY_NEW ? 'Nothing unread. You are all caught up.' : 'No crew mail here yet.') + '</div>'; return; }
  rows.forEach(m => {
    const d = document.createElement('div');
    const fresh = m.direction === 'in' && !m.is_read;
    // Unread crew mail opens by default: a header you have to click is the last
    // thing you want with a hundred letters a day. Outbound and read mail stay closed.
    d.className = 'mm ' + (m.direction === 'out' ? 'out' : 'in') + (fresh ? ' new' : '') + (fresh ? ' open' : '');
    const route = m.direction === 'out' ? (m.mailbox + ' → ' + m.peer) : (m.peer + ' → ' + m.mailbox);
    d.innerHTML = '<div class="meta">' + esc(route) + ' · ' + when(m.created_at) + (fresh ? '<span class="tag">unread by ' + esc(m.mailbox) + '</span>' : '') + '</div>' +
                  '<div class="subj">' + esc(m.subject || '') + '</div><pre>' + esc(m.body) + '</pre>';
    d.querySelector('.subj').onclick = () => d.classList.toggle('open');
    d.querySelector('.meta').onclick = () => d.classList.toggle('open');
    if (fresh) {
      const rd = document.createElement('button'); rd.className = 'ghost'; rd.textContent = 'mark read';
      rd.onclick = async (e) => {
        e.stopPropagation();
        await api('/api/mail/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mailbox: m.mailbox, id: m.id }) });
        m.is_read = 1; drawCrew(); drawTabs();
      };
      d.appendChild(rd);
    }
    box.appendChild(d);
  });
}
let ONLY_NEW = false;
async function markAllRead() {
  const rows = CREW.filter(m => m.direction === 'in' && !m.is_read && (TAB === 'all' || m.mailbox === TAB));
  await Promise.all(rows.map(m => api('/api/mail/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mailbox: m.mailbox, id: m.id }) }).then(() => { m.is_read = 1; }).catch(() => {})));
  drawCrew(); drawTabs();
}
if ($('#onlyNew')) $('#onlyNew').onclick = () => { ONLY_NEW = !ONLY_NEW; drawCrew(); };
if ($('#markAll')) $('#markAll').onclick = markAllRead;
async function loadCrew() {
  const [all, counts] = await Promise.all([api('/api/mail/all?limit=300'), api('/api/mail/counts')]);
  // each agent-to-agent letter is stored twice (sent copy, received copy): show the received copy only
  CREW = all.filter(m => m.direction === 'in' || AG.indexOf(String(m.peer).split('@')[0]) < 0);
  COUNTS = counts; drawTabs(); drawCrew();
}
function fillTo() {
  const s = $('#toWho'); s.innerHTML = '<option value="all">Everyone</option>' + AG.map(a => '<option value="' + a + '">' + a + '</option>').join('');
}
$('#sendBtn').onclick = async () => {
  const to = $('#toWho').value, body = $('#body').value.trim(), subject = $('#subj').value.trim();
  if (!body) return;
  const r = await api('/api/mail/owner', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to, subject, body }) });
  $('#sendNote').textContent = r.ok ? 'Delivered to ' + r.delivered.join(', ') : 'Not sent: ' + r.reason;
  if (r.ok) { $('#body').value = ''; $('#subj').value = ''; loadCrew(); }
  setTimeout(() => { $('#sendNote').textContent = ''; }, 6000);
};
async function loadKeys() {
  const ks = await api('/api/keys'); const box = $('#acards'); box.innerHTML = '';
  ks.forEach(k => {
    const c = document.createElement('div'); c.className = 'ac';
    const used = k.last_used ? 'last used ' + when(k.last_used) : 'never used';
    c.innerHTML = '<div class="nm">' + esc(k.agent === 'glm' ? 'GLM' : k.agent.charAt(0).toUpperCase() + k.agent.slice(1)) + '</div>' +
      '<div class="st ' + (k.has_key ? 'live' : '') + '">' + (k.has_key ? 'key issued ' + when(k.created_at) + ' · ' + used : 'no key (relayed by Claude)') + '</div>';
    const row = document.createElement('div'); row.className = 'btns';
    const issue = document.createElement('button'); issue.textContent = k.has_key ? 'New key' : 'Issue key';
    issue.onclick = async () => {
      if (k.has_key && !confirm('Replace ' + k.agent + "'s key? The old one stops working.")) return;
      const r = await api('/api/keys/issue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: k.agent }) });
      if (r.ok) showKey(r.agent, r.key); loadKeys();
    };
    row.appendChild(issue);
    if (k.has_key) {
      const rv = document.createElement('button'); rv.className = 'ghost'; rv.textContent = 'Revoke';
      rv.onclick = async () => { await api('/api/keys/revoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: k.agent }) }); $('#keybox').style.display = 'none'; loadKeys(); };
      row.appendChild(rv);
    }
    c.appendChild(row); box.appendChild(c);
  });
}
function showKey(agent, key) {
  const kb = $('#keybox'); kb.style.display = 'grid';
  kb.innerHTML = '<div><b>' + esc(agent) + '</b> key. Copy it now; it cannot be shown again. User name: <b>' + esc(agent) + '</b>, password: the key.</div>' +
    '<code id="theKey">' + esc(key) + '</code><div class="btns"><button id="copyKey">Copy key</button><button class="sec" id="hideKey">Done</button></div>';
  $('#copyKey').onclick = async () => { try { await navigator.clipboard.writeText(key); $('#copyKey').textContent = 'Copied'; } catch (e) { $('#copyKey').textContent = 'Select the key and copy'; } };
  $('#hideKey').onclick = () => { kb.style.display = 'none'; kb.innerHTML = ''; };
}
/* ---- Settings: crew, model provider, voice ---- */
let PROVIDERS = [];
function fillProviders() {
  const s = $('#setProvider'); if (!s) return;
  s.innerHTML = '<option value="">(keep current / environment)</option>' + PROVIDERS.map(p => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('');
  s.onchange = () => {
    const p = PROVIDERS.find(x => x.id === s.value);
    if (p && p.url) $('#setUrl').value = p.url;
    if (p && p.model) $('#setModel').value = p.model;
  };
}
async function loadSettings() {
  const j = await api('/api/settings');
  PROVIDERS = j.providers || [];
  if (j.agents && j.agents.length) AG = j.agents;
  if ($('#setAgents')) $('#setAgents').value = AG.join(', ');
  if ($('#setUrl')) $('#setUrl').value = j.llm_url || '';
  if ($('#setModel')) $('#setModel').value = j.llm_model || '';
  if ($('#setVoiceId')) $('#setVoiceId').value = j.voice_id || '';
  if ($('#setKey')) $('#setKey').placeholder = j.llm_key_set ? 'API key saved (leave blank to keep it)' : 'API key';
  if ($('#setClaudeKey')) $('#setClaudeKey').placeholder = j.claude_key_set ? 'Claude key saved (leave blank to keep it)' : 'Anthropic API key, for @claude in chat';
  if ($('#setVoiceKey')) $('#setVoiceKey').placeholder = j.voice_key_set ? 'Voice key saved (leave blank to keep it)' : 'ElevenLabs API key';
  fillProviders();
  if (j.provider) $('#setProvider').value = j.provider;
  drawTabs(); drawCrew(); fillTo();
}
async function saveSettings(box, note, btn) {
  const b = {};
  if (box === 'agents') b.agents = $('#setAgents').value;
  if (box === 'model') { b.provider = $('#setProvider').value; b.llm_url = $('#setUrl').value.trim(); b.llm_model = $('#setModel').value.trim(); const k = $('#setKey').value.trim(); if (k) b.llm_key = k; const c = $('#setClaudeKey').value.trim(); if (c) b.claude_key = c; }
  if (box === 'voice') { b.voice_id = $('#setVoiceId').value.trim(); const k = $('#setVoiceKey').value.trim(); if (k) b.voice_key = k; }
  btn.disabled = true;
  try {
    const r = await api('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    $(note).textContent = r.ok ? 'Saved.' : ('Not saved: ' + (r.error || ''));
    if (r.ok) { $('#setKey') && ($('#setKey').value = ''); $('#setClaudeKey') && ($('#setClaudeKey').value = ''); $('#setVoiceKey') && ($('#setVoiceKey').value = ''); await loadSettings(); }
  } catch (e) { $(note).textContent = 'Not saved: ' + e.message; }
  btn.disabled = false;
  setTimeout(() => { $(note).textContent = ''; }, 6000);
}
if ($('#saveAgents')) $('#saveAgents').onclick = () => saveSettings('agents', '#agentsNote', $('#saveAgents'));
if ($('#saveModel')) $('#saveModel').onclick = () => saveSettings('model', '#modelNote', $('#saveModel'));
if ($('#saveVoice')) $('#saveVoice').onclick = () => saveSettings('voice', '#voiceNote', $('#saveVoice'));

loadKeys().catch(() => {});
// The roster comes first: the tabs and the mail are drawn from it, and running
// these in parallel drew the old hard-coded crew before the real one arrived.
loadSettings().catch(() => {}).then(() => { fillTo(); loadCrew().catch(() => {}); });
setInterval(() => loadCrew().catch(() => {}), 15000);
refresh();
setInterval(refresh, 15000);
</script>
</body></html>`;
}