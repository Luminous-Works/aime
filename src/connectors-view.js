// The Connectors view for Mission Control, written as its own file and spliced
// into the console page by console.js.
//
// Why it lives here: src/console.js is one long double-quoted string holding the
// whole page, and a hand edit inside that string is where every previous attempt
// broke it. This file is ordinary code - it can be checked, imported and tested
// on its own (see test/connectors-view.test.mjs) - and console.js only splices
// its text in, escaping it mechanically.
//
// CONNECTORS_SCRIPT is the page's own JavaScript (plain ES5-style, like the rest
// of the page script): it draws one card per connector from GET /api/mcp/catalog,
// marks the ones already registered (GET /api/mcp/servers) and adds one with
// POST /api/mcp/servers - the same route the Accounts form uses.
//
// CONNECTORS_VIEW is the <section> the nav entry switches to.

export const CONNECTORS_VIEW =
  '<section class="view" id="v-connectors">\n' +
  '  <h2>Connectors</h2>\n' +
  '  <p class="lead" style="max-width:70ch;color:var(--dim);font:15px var(--mono);margin:0 0 14px">Apps AIME can reach for you: a letter becomes a Slack message, a ticket, an issue, a saved page. Adding one registers its address; a connector that needs a token also needs its Worker secret set (MCP_AUTH_NAME) before it can sign in.</p>\n' +
  '  <div id="connList" class="tiles"></div>\n' +
  '  <div class="note" id="connNote" style="margin-top:14px"></div>\n' +
  '</section>';

export const CONNECTORS_SCRIPT = [
  "/* ---- connectors: the apps AIME can reach (src/connectors-catalog.js is the list) ---- */",
  "function loadConnectors() {",
  "  var el = document.getElementById('connList');",
  "  if (!el) return;",
  "  el.innerHTML = '<div class=\"card\">Reading the catalogue...</div>';",
  "  Promise.all([api('/api/mcp/catalog'), api('/api/mcp/servers')]).then(function (a) {",
  "    var catalog = a[0] || [], servers = a[1] || [];",
  "    var isOn = function (n) { return servers.some(function (s) { return s.name === n; }); };",
  "    el.innerHTML = catalog.map(function (c) {",
  "      var on = isOn(c.name);",
  "      return '<div class=\"card\" style=\"padding:16px 18px\"><div style=\"display:flex;justify-content:space-between;align-items:baseline;gap:10px\">'",
  "        + '<b style=\"font:600 22px var(--head)\">' + esc(c.title) + '</b>'",
  "        + '<span class=\"acctchip ' + (on ? 'rank normal' : (c.auth ? 'rank important' : 'rank normal')) + '\">' + (on ? 'Added' : (c.auth ? 'Needs a token' : 'Ready')) + '</span></div>'",
  "        + '<div style=\"color:var(--dim);margin:6px 0 10px\">' + esc(c.about) + '</div>'",
  "        + '<button class=\"btn ' + (on ? 'ghost' : '') + '\" data-c=\"' + esc(c.name) + '\"' + (on ? ' disabled' : '') + '>' + (on ? 'Added' : 'Add') + '</button></div>';",
  "    }).join('');",
  "    Array.prototype.forEach.call(el.querySelectorAll('button[data-c]'), function (b) {",
  "      b.onclick = function () {",
  "        var c = catalog.filter(function (x) { return x.name === b.dataset.c; })[0];",
  "        if (!c) return;",
  "        b.disabled = true;",
  "        api('/api/mcp/servers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: c.name, url: c.url, auth_header: c.auth ? 'Authorization' : '', agents: [] }) })",
  "          .then(function () { loadConnectors(); })",
  "          .catch(function () { b.disabled = false; document.getElementById('connNote').textContent = 'Could not add ' + c.title + '. Is the server address still right?'; });",
  "      };",
  "    });",
  "  }).catch(function () { el.innerHTML = '<div class=\"card\">Could not read the catalogue.</div>'; });",
  "}",
].join("\n") + "\n";
