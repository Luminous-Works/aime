// AIME — admin dashboard. Served by the same Worker as the mail path.
// NOTE: this is admin UI, not DSP — plain HTML/CSS/JS on purpose, no framework,
// no build step. Large type and saturated accent (Tony is visually impaired).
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
<style>
  :root { --bg:#0b0b0e; --panel:#141419; --line:#2a2a33; --tx:#f2f2f7; --dim:#a7a7b4; --hi:#F6DF4F; --bad:#ff5d5d; --ok:#5dffa0; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--tx); font:16px/1.5 system-ui,Segoe UI,Roboto,sans-serif; }
  header { padding:18px 24px; border-bottom:2px solid var(--line); display:flex; align-items:baseline; gap:16px; }
  h1 { font-size:24px; margin:0; letter-spacing:.02em; }
  h1 b { color:var(--hi); }
  .sub { color:var(--dim); font-size:14px; }
  main { padding:24px; display:grid; gap:24px; grid-template-columns:320px 1fr; align-items:start; }
  .cards { display:flex; gap:12px; flex-wrap:wrap; grid-column:1/-1; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:14px 18px; min-width:150px; }
  .card .n { font-size:34px; font-weight:700; color:var(--hi); font-variant-numeric:tabular-nums; }
  .card .k { color:var(--dim); font-size:13px; text-transform:uppercase; letter-spacing:.06em; }
  .panel { background:var(--panel); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  .panel h2 { margin:0; padding:12px 16px; font-size:14px; text-transform:uppercase; letter-spacing:.08em; color:var(--dim); border-bottom:1px solid var(--line); }
  ul { list-style:none; margin:0; padding:0; max-height:60vh; overflow:auto; }
  li { padding:10px 16px; border-bottom:1px solid var(--line); cursor:pointer; }
  li:hover { background:#1c1c23; }
  li .from { font-weight:600; }
  li .when { color:var(--dim); font-size:12px; }
  li .n { color:var(--hi); font-size:12px; }
  .msgs { padding:16px; display:grid; gap:12px; }
  .msg { border-left:3px solid var(--line); padding:6px 12px; }
  .msg.in { border-color:var(--hi); }
  .msg.out { border-color:var(--ok); }
  .msg .meta { color:var(--dim); font-size:12px; margin-bottom:4px; }
  .msg pre { white-space:pre-wrap; word-break:break-word; margin:0; font:inherit; }
  .row { display:flex; gap:8px; padding:10px 16px; align-items:center; }
  input { background:#0b0b0e; color:var(--tx); border:1px solid var(--line); border-radius:8px; padding:8px 10px; font:inherit; flex:1; }
  button { background:var(--hi); color:#111; border:0; border-radius:8px; padding:8px 14px; font:inherit; font-weight:600; cursor:pointer; }
  button.ghost { background:transparent; color:var(--bad); border:1px solid var(--line); padding:4px 8px; }
  .drop { color:var(--bad); }
  .empty { padding:16px; color:var(--dim); }
  .crew { grid-column:1/-1; }
  .tabs { display:flex; gap:8px; flex-wrap:wrap; padding:12px 16px; border-bottom:1px solid var(--line); }
  .tab { background:transparent; color:var(--tx); border:2px solid var(--line); border-radius:999px; padding:8px 16px; font-size:16px; font-weight:700; }
  .tab.on { background:var(--hi); color:#111; border-color:var(--hi); }
  .tab .badge { background:var(--bad); color:#fff; border-radius:999px; padding:1px 8px; margin-left:8px; font-size:13px; }
  .mail { padding:16px; display:grid; gap:12px; max-height:55vh; overflow:auto; }
  .mm { background:#101015; border:1px solid var(--line); border-left:5px solid var(--line); border-radius:8px; padding:10px 14px; }
  .mm.in { border-left-color:var(--hi); } .mm.out { border-left-color:var(--ok); } .mm.new { background:#1b1a10; }
  .mm .meta { color:var(--dim); font-size:13px; margin-bottom:4px; }
  .mm .subj { font-weight:700; font-size:17px; }
  .mm pre { display:none; white-space:pre-wrap; word-break:break-word; margin:6px 0 0; font:inherit; font-size:16px; }
  .mm.open pre { display:block; }
  .mm.open { cursor:default; }
  .mm .subj, .mm .meta { cursor:pointer; }
  .mm button.ghost { margin-top:8px; }
  .mm .tag { background:var(--hi); color:#111; border-radius:6px; padding:0 6px; font-size:12px; font-weight:700; margin-left:6px; }
  .compose { display:grid; gap:8px; padding:14px 16px; border-top:1px solid var(--line); background:#0f0f14; }
  .compose .r1 { display:flex; gap:8px; flex-wrap:wrap; }
  select, textarea { background:#0b0b0e; color:var(--tx); border:1px solid var(--line); border-radius:8px; padding:8px 10px; font:inherit; }
  textarea { width:100%; min-height:90px; resize:vertical; }
  #sendNote { color:var(--ok); font-size:14px; }
  .agents { grid-column:1/-1; }
  .acards { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:12px; padding:16px; }
  .ac { background:#101015; border:1px solid var(--line); border-radius:10px; padding:14px; display:grid; gap:8px; }
  .ac .nm { font-size:20px; font-weight:800; }
  .ac .st { color:var(--dim); font-size:14px; }
  .ac .st.live { color:var(--ok); }
  .ac .btns { display:flex; gap:8px; flex-wrap:wrap; }
  .keybox { margin:0 16px 16px; padding:14px; border:2px solid var(--hi); border-radius:10px; background:#1b1a10; display:none; gap:8px; }
  .keybox code { font:700 20px/1.4 ui-monospace,Consolas,monospace; color:var(--hi); word-break:break-all; user-select:all; }
  .pill { border-radius:999px; padding:1px 8px; font-size:12px; font-weight:700; margin-left:6px; }
  .pill.pending { background:var(--hi); color:#111; }
  .pill.approved { background:var(--ok); color:#111; }
  .pill.blocked { background:var(--bad); color:#fff; }
  .people { grid-column:1/-1; }
  .peoplegrid { display:grid; grid-template-columns:minmax(260px,1fr) minmax(0,1.6fr); align-items:start; }
  @media(max-width:900px){ .peoplegrid { grid-template-columns:1fr; } }
  .peoplegrid ul { max-height:none; }
  .mem { padding:12px 16px; display:none; border-left:1px solid var(--line); min-height:60px; }
  .mem h3 { margin:0 0 8px; font-size:14px; color:var(--dim); text-transform:uppercase; letter-spacing:.06em; }
  .mem li { cursor:default; display:flex; gap:8px; align-items:baseline; }
  .mem li span.fact { flex:1; line-height:1.45; }
  .mem li span.when { white-space:nowrap; }
  button.sec { background:transparent; color:var(--tx); border:2px solid var(--line); }
</style></head>
<body>
<header><h1><b>AIME</b> mail</h1><span class="sub" id="who"></span></header>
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
      <textarea id="body" placeholder="Write to the crew as Tony..."></textarea>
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
const AG = ['claude','pickle','ox','glm','gemini'];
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
loadKeys().catch(() => {});
fillTo(); loadCrew().catch(() => {}); setInterval(() => loadCrew().catch(() => {}), 15000);
refresh();
setInterval(refresh, 15000);
</script>
</body></html>`;
}