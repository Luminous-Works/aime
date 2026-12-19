// The Connectors view for Mission Control (src/console.js, the page's script).
//
// Written as its own file, checked here, and then spliced into the page: the
// console is one long template and a hand edit inside it is where mistakes hide.
//
// It shows the catalogue the server offers (GET /api/mcp/catalog) as cards,
// marks the ones already registered (GET /api/mcp/servers), and adds one with
// POST /api/mcp/servers - the same route the Accounts form uses.

function loadConnectors() {
  var el = document.getElementById('connList');
  if (!el) return;
  el.innerHTML = '<div class="card">Reading the catalogue...</div>';
  Promise.all([api('/api/mcp/catalog'), api('/api/mcp/servers')]).then(function (a) {
    var catalog = a[0] || [], servers = a[1] || [];
    var isOn = function (n) { return servers.some(function (s) { return s.name === n; }); };
    el.innerHTML = catalog.map(function (c) {
      var on = isOn(c.name);
      return '<div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">'
        + '<b style="font:600 22px var(--head)">' + esc(c.title) + '</b>'
        + '<span class="acctchip">' + (on ? 'Added' : (c.auth ? 'Needs a token' : 'Ready')) + '</span></div>'
        + '<div style="color:var(--dim);margin:6px 0 10px">' + esc(c.about) + '</div>'
        + '<button class="btn ' + (on ? 'ghost' : '') + '" data-c="' + esc(c.name) + '"' + (on ? ' disabled' : '') + '>' + (on ? 'Added' : 'Add') + '</button></div>';
    }).join('');
    Array.prototype.forEach.call(el.querySelectorAll('button[data-c]'), function (b) {
      b.onclick = function () {
        var c = catalog.filter(function (x) { return x.name === b.dataset.c; })[0];
        if (!c) return;
        b.disabled = true;
        api('/api/mcp/servers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: c.name, url: c.url, auth_header: c.auth ? 'Authorization' : '', agents: [] }) })
          .then(function () { loadConnectors(); })
          .catch(function () { b.disabled = false; document.getElementById('connNote').textContent = 'Could not add ' + c.title + '. Is the server address still right?'; });
      };
    });
  }).catch(function () { el.innerHTML = '<div class="card">Could not read the catalogue.</div>'; });
}

module.exports = { loadConnectors };
