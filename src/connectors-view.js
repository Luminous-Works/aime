// The Connectors view for Mission Control, and the settings screen behind each
// card. Written as its own file and spliced into the console page's one long string
// (src/console.js), so that it can be checked and tested as ordinary code
// (test/connectors-view.test.mjs). CONNECTORS_SCRIPT is the page's own plain
// JavaScript. The server's side is src/mcp.js and src/connector-auth.js.

export const CONNECTORS_VIEW =
  '<section class="view" id="v-connectors">\n' +
  '  <div class="deskhead"><div><h2>Connectors</h2><div class="sub">Apps AIME can reach for you: a letter becomes a ticket, an issue, a saved page.</div></div><div class="metaline"><button class="btn ghost" type="button" id="connOwn">Add your own</button></div></div>\n' +
  '  <div id="connList" class="tiles"></div>\n' +
  '  <div class="note" id="connNote" style="margin-top:14px"></div>\n' +
  '</section>';

export const CONNECTORS_CSS = String.raw`
/* ---- connectors: the cards and their settings screen (src/connectors-view.js) ---- */
#connList{grid-template-columns:repeat(auto-fill,minmax(250px,1fr))}
#connList .conncard{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:18px;min-width:0}
#connList .conncard b{font:600 22px/1.2 var(--head);color:var(--text);overflow-wrap:anywhere}
#connList .conncard .about{color:var(--dim);flex:1;line-height:1.45}
#connList .conncard .btn{margin-top:6px}
.cstate{display:inline-flex;align-items:center;gap:8px;font:600 14px var(--mono);color:var(--dim)}
.cstate:before{content:"";width:10px;height:10px;border-radius:50%;border:2px solid currentColor;box-sizing:border-box}
.cstate.on{color:var(--green)}.cstate.on:before{background:currentColor}.cstate.warn{color:var(--gold)}
#connDlg{position:fixed;inset:0;z-index:96;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(6,6,24,.55)}
#connDlg.on{display:flex}
#connBox{box-sizing:border-box;width:min(620px,100%);max-height:min(800px,100%);overflow:auto;padding:26px 28px;border-radius:18px;border:1px solid var(--line2);background:var(--bg1);color:var(--text);box-shadow:0 30px 90px rgba(0,0,0,.5);font:17px/1.5 var(--body)}
#connBox:focus{outline:none}
#connBox .top{display:flex;align-items:flex-start;gap:14px}
#connBox h2{flex:1;margin:0;font:700 28px/1.2 var(--head);letter-spacing:.01em;text-transform:none;color:var(--text)}
#connBox h3{margin:24px 0 8px;font:700 18px var(--head);color:var(--text)}
#connBox p{margin:8px 0 0;color:var(--dim)}
#connBox .shut{all:unset;cursor:pointer;padding:4px 10px;border-radius:8px;font:20px var(--mono);color:var(--dim)}
#connBox .shut:hover,#connBox .shut:focus-visible{background:var(--greend);color:var(--text)}
#connBox label{display:block;margin:14px 0 6px;font:600 15px var(--mono);letter-spacing:0;text-transform:none;color:var(--text)}
#connBox input:not([type=checkbox]){box-sizing:border-box;width:100%;font:17px var(--mono);padding:11px 13px}
#connBox ol{margin:12px 0 0;padding-left:22px}#connBox li{margin:5px 0}
#connBox .act{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:18px}
#connBox .copy{display:flex;gap:10px}#connBox .copy input{flex:1;min-width:0}
#connBox details{margin-top:20px}#connBox summary{cursor:pointer;color:var(--dim);font:600 15px var(--mono)}
#connBox .say{margin-top:16px;padding:12px 14px;border:1px solid var(--line2);border-radius:10px}
#connBox .say:empty{display:none}#connBox .say.bad{border-color:var(--red)}#connBox .say.good{border-color:var(--green)}
#connBox .tools{border:1px solid var(--line);border-radius:12px;max-height:300px;overflow:auto}
#connBox .sw{display:flex;align-items:flex-start;gap:14px;margin:0;padding:11px 14px;border-bottom:1px solid var(--line);font:16px/1.4 var(--body);cursor:pointer}
#connBox .sw:last-child{border-bottom:0}
#connBox .sw span{flex:1;min-width:0;overflow-wrap:anywhere}
#connBox .sw b{display:block;font:600 16px var(--body)}
#connBox .sw small{display:block;font:14px/1.4 var(--body);color:var(--dim)}
#connBox .sw input{appearance:none;flex:none;box-sizing:border-box;width:46px;height:26px;margin:2px 0 0;padding:0;border-radius:13px;border:2px solid var(--dim);background:transparent;cursor:pointer;position:relative;transition:background .15s}
#connBox .sw input:before{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:var(--dim);transition:left .15s}
#connBox .sw input:checked{background:var(--green);border-color:var(--green)}
#connBox .sw input:checked:before{left:23px;background:#06150d}
#connBox .sw input:focus-visible{outline:2px solid var(--text);outline-offset:2px}
`;

export const CONNECTORS_SCRIPT = String.raw`/* ---- connectors (src/connectors-view.js; the list is src/connectors-catalog.js) ---- */
var connCat = [], connSrv = [], connWait = 0;
function connPost(path, body) { return api('/api/mcp/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); }
function connReg(name) { return connSrv.filter(function (s) { return s.name === name; })[0]; }
function connIsOn(s) { return Boolean(s && s.synced_at && (s.token_set || !s.auth_header)); }
// In the person's own browser, where they are signed in already.
function openWeb(u) { connPost('open', { url: u }).then(function (r) { if (!r || !r.ok) window.open(u, '_blank', 'noopener'); }).catch(function () { window.open(u, '_blank', 'noopener'); }); }
function connRead() {
  return Promise.all([api('/api/mcp/catalog'), api('/api/mcp/servers')]).then(function (a) {
    connCat = a[0] || []; connSrv = a[1] || [];
  });
}
function loadConnectors() {
  var el = document.getElementById('connList');
  if (!el) return;
  if (!el.firstChild) el.innerHTML = '<div class="card">Reading the catalogue...</div>';
  return connRead().then(function () {
    var own = connSrv.filter(function (s) { return !connCat.some(function (c) { return c.name === s.name; }); })
      .map(function (s) { return { name: s.name, title: s.name, about: s.url, url: s.url, signin: 'own' }; });
    el.innerHTML = connCat.concat(own).map(function (c) {
      var s = connReg(c.name), on = connIsOn(s), shut = c.signin === 'closed';
      var n = on ? (s.tools || []).filter(function (t) { return t.on !== false; }).length : 0;
      var state = shut ? ['', 'Not open to AIME yet'] : on ? ['on', 'Connected, ' + n + ' of ' + s.tools.length + ' tools on'] : s ? ['warn', 'Not signed in'] : ['', 'Not connected'];
      return '<div class="card conncard"><b>' + esc(c.title) + '</b><span class="cstate ' + state[0] + '">' + state[1] + '</span>'
        + '<div class="about">' + esc(shut ? c.why : c.about) + '</div>'
        + (shut ? '' : '<button type="button" class="btn ' + (on ? 'ghost' : '') + '" data-c="' + esc(c.name) + '" aria-label="' + (on ? 'Settings for ' : 'Connect ') + esc(c.title) + '">' + (on ? 'Settings' : 'Connect') + '</button>') + '</div>';
    }).join('');
    Array.prototype.forEach.call(el.querySelectorAll('button[data-c]'), function (b) {
      b.onclick = function () { connOpen(connCat.concat(own).filter(function (c) { return c.name === b.dataset.c; })[0]); };
    });
    var add = document.getElementById('connOwn');
    if (add) add.onclick = function () { connOpen({ name: '', title: 'Add your own', about: 'Any app with an MCP server: give its address, then sign in.', signin: 'own', fresh: true }); };
  }).catch(function () { el.innerHTML = '<div class="card">Could not read the connectors. Sign in as the owner.</div>'; });
}
function connClose() { connWait++; var d = document.getElementById('connDlg'); if (d) d.classList.remove('on'); }
function connOpen(c) {
  var d = document.getElementById('connDlg');
  if (!d) {
    d = document.createElement('div'); d.id = 'connDlg';
    d.innerHTML = '<div id="connBox" role="dialog" aria-modal="true" aria-labelledby="connTitle" tabindex="-1"></div>';
    document.body.appendChild(d);
    d.addEventListener('pointerdown', function (e) { if (e.target === d) connClose(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && d.classList.contains('on')) { e.stopPropagation(); connClose(); } }, true);
  }
  connWait++;
  d.classList.add('on');
  connDraw(c);
  document.getElementById('connBox').focus();
}
function connSay(text, kind) { var s = document.querySelector('#connBox .say'); if (s) { s.className = 'say' + (kind ? ' ' + kind : ''); s.textContent = text || ''; } }
function connDraw(c, word) {
  var box = document.getElementById('connBox'), s = connReg(c.name), on = connIsOn(s), q = function (x) { return box.querySelector(x); };
  var h = '<div class="top"><h2 id="connTitle">' + esc(c.title) + '</h2><button type="button" class="shut" aria-label="Close">&#10005;</button></div>'
    + '<p>' + esc(c.about) + '</p>';
  if (on) {
    var row = function (t, i) { return '<label class="sw"><span><b>' + esc(t.name) + '</b><small>' + esc((t.description || '').slice(0, 160)) + '</small></span><input type="checkbox" data-i="' + i + '"' + (t.on !== false ? ' checked' : '') + '></label>'; };
    var reads = '', acts = '';
    (s.tools || []).forEach(function (t, i) { if (t.read === true) reads += row(t, i); else acts += row(t, i); });
    h += '<div class="say" role="status"></div>'
      + (reads ? '<h3>Only looks things up</h3><div class="tools">' + reads + '</div>' : '')
      + (acts ? '<h3>Can change things</h3><p>Off until you turn it on. AIME may use these by itself when it answers a letter.</p><div class="tools" style="margin-top:10px">' + acts + '</div>' : '')
      + '<h3>Who may use it</h3><div class="tools"><label class="sw"><span><b>Share with the crew</b><small>Off, it is for AIME alone.</small></span><input type="checkbox" id="connCrew"' + ((s.agents || []).length ? '' : ' checked') + '></label></div>'
      + '<div class="act"><button type="button" class="btn ghost" id="connAgain">Check for new tools</button><button type="button" class="btn red" id="connOff">Disconnect</button></div>';
  } else {
    var app = c.signin === 'app', tok = c.signin === 'token', own = c.signin === 'own';
    if (own && c.fresh) h += '<label for="connName">Name</label><input id="connName" maxlength="32" placeholder="founders-ai" spellcheck="false"><label for="connUrl">Address</label><input id="connUrl" maxlength="500" placeholder="https://example.com/mcp" spellcheck="false">';
    if (c.steps) h += '<ol>' + c.steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol><div class="act"><button type="button" class="btn ghost" id="connHelp">Open that page</button></div>';
    var ids = '<label for="connRe">Redirect URL</label><div class="copy"><input id="connRe" readonly value="' + esc(location.origin + '/oauth/callback') + '"><button type="button" class="btn ghost" id="connCopy">Copy</button></div>'
      + '<label for="connId">Client ID</label><input id="connId" maxlength="300" spellcheck="false" autocomplete="off"><label for="connSec">Client secret</label><input id="connSec" type="password" maxlength="300" autocomplete="new-password">';
    var tokenBox = '<label for="connTok">Token</label><input id="connTok" type="password" maxlength="4000" spellcheck="false" autocomplete="new-password">';
    var signBtn = '<button type="button" class="btn" id="connSign">Sign in' + (c.fresh ? '' : ' to ' + esc(c.title.replace(/ \(.*/, ''))) + '</button>', tokBtn = '<button type="button" class="btn' + (tok ? '' : ' ghost') + '" id="connKey">' + (tok ? 'Connect' : 'Connect with this') + '</button>';
    if (tok) h += tokenBox + '<div class="act">' + tokBtn + '</div>';
    else h += (app ? ids : '<p>Your browser opens. Say yes to AIME there, then come back here.</p>') + '<div class="act">' + signBtn + '</div>';
    h += '<div class="say" role="status"></div>';
    if (!tok && !app) h += '<details id="connMore"><summary>It gave me a token, or a client ID</summary>' + tokenBox + '<div class="act">' + tokBtn + '</div>' + ids + '</details>';
    h += '<p style="margin-top:20px">What you sign in with is encrypted and stays on this computer.</p>';
    if (s) h += '<div class="act"><button type="button" class="btn red" id="connOff">Remove</button></div>';
  }
  var had = box.contains(document.activeElement);
  box.innerHTML = h;
  if (had) box.focus();
  if (word) connSay(word, 'good');
  q('.shut').onclick = connClose;
  var val = function (x) { var e = q(x); return e ? e.value.trim() : ''; };
  var what = function () { return c.fresh ? { name: val('#connName').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, ''), url: val('#connUrl') } : { name: c.name, url: c.url }; };
  var click = function (x, f) { var b = q(x); if (b) b.onclick = function () { f(b); }; };
  var done = function (name) {
    return loadConnectors().then(function () {
      if (c.fresh) c = { name: name, title: name, about: what().url, url: what().url, signin: 'own' };
      connDraw(c, 'Connected. Choose what AIME may do.');
    });
  };
  var fail = function (b) { return function () { if (b) b.disabled = false; connSay('AIME did not answer. Is it still running?', 'bad'); }; };
  click('#connHelp', function () { openWeb(c.help); });
  click('#connCopy', function (b) { var i = q('#connRe'); i.select(); try { navigator.clipboard.writeText(i.value); } catch (e) { document.execCommand('copy'); } b.textContent = 'Copied'; });
  click('#connSign', function (b) {
    var w = what();
    if (c.signin === 'app' && !val('#connId')) { q('#connId').focus(); connSay('The client ID is missing.', 'bad'); return; }
    var before = (connReg(w.name) || {}).synced_at || '', mine = ++connWait;
    b.disabled = true; connSay('Finding the sign-in page...');
    connPost('signin', { name: w.name, url: w.url, client_id: val('#connId'), client_secret: val('#connSec') }).then(function (r) {
      b.disabled = false;
      if (mine !== connWait) return;
      if (!r.ok) { connSay(r.error, 'bad'); var m = q('#connMore'); if (r.needClient && m) m.open = true; return; }
      if (!r.opened) window.open(r.url, '_blank', 'noopener');
      connSay('Waiting for you in the browser. Say yes to AIME there.');
      // Until it is done, this screen is closed, or ten minutes are up.
      var until = Date.now() + 600000;
      (function look() {
        if (mine !== connWait) return;
        if (Date.now() > until) { connSay('That sign-in has expired. Press Sign in to start again.', 'bad'); return; }
        connRead().then(function () { var n = connReg(w.name); if (mine === connWait && connIsOn(n) && n.synced_at !== before) { connWait++; done(w.name); } else setTimeout(look, 2000); }).catch(function () { setTimeout(look, 4000); });
      })();
    }).catch(fail(b));
  });
  click('#connKey', function (b) {
    var w = what(), t = val('#connTok');
    if (!t && c.signin === 'token') { q('#connTok').focus(); connSay('The token is missing.', 'bad'); return; }
    b.disabled = true; connSay('Trying it...');
    connPost('token', { name: w.name, url: w.url, token: t }).then(function (r) { b.disabled = false; if (!r.ok) { connSay(r.error, 'bad'); return; } done(r.name); }).catch(fail(b));
  });
  click('#connOff', function (b) {
    if (!confirm('Disconnect ' + c.title + '? AIME forgets how to sign in to it.')) return;
    b.disabled = true;
    connPost('disconnect', { name: c.name }).then(function (r) { if (!r.ok) { b.disabled = false; connSay(r.error, 'bad'); return; } connClose(); loadConnectors(); }).catch(fail(b));
  });
  click('#connAgain', function (b) {
    b.disabled = true; connSay('Asking ' + c.title + '...');
    connPost('sync', { name: c.name }).then(function () { return loadConnectors(); }).then(function () { connDraw(c, 'Up to date.'); }).catch(function () { b.disabled = false; connSay('Could not reach it. If this keeps up, disconnect and sign in again.', 'bad'); });
  });
  if (on) Array.prototype.forEach.call(box.querySelectorAll('.sw input'), function (i) {
    i.onchange = function () {
      var b = { name: c.name }, t = s.tools[i.dataset.i];
      if (t) { b.tools = {}; b.tools[t.name] = i.checked; } else b.crew = i.checked;
      connPost('switch', b).then(function (r) { if (!r.ok) throw 0; connSay(''); if (t) t.on = i.checked; loadConnectors(); }).catch(function () { i.checked = !i.checked; connSay('That was not saved. Try again.', 'bad'); });
    };
  });
}
`;
