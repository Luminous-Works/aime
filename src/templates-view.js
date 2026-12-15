// The letter templates in Mission Control's compose row, written as its own
// file and spliced into the console page by console.js - the same way
// connectors-view.js is, because a hand edit inside console.js is where every
// broken edit came from.
//
// TEMPLATES_BUTTON is the button that sits beside ☺ and ★ Stickers;
// TEMPLATES_SCRIPT opens a small picker (GET /api/templates), and choosing one
// puts the letter into the message box for editing. Nothing is sent.

export const TEMPLATES_BUTTON = '<button class="wbtn" id="tplbtn" title="Start from a letter template">✉ Letters</button>';

export const TEMPLATES_SCRIPT = [
  "/* ---- letter templates: a shape for the letter, then edit it (src/templates.js is the list) ---- */",
  "var tplCache = null;",
  "function openTemplates() {",
  "  var draw = function (list) {",
  "    var old = document.getElementById('tplpick');",
  "    if (old) old.parentNode.removeChild(old);",
  "    var box = document.createElement('div');",
  "    box.id = 'tplpick';",
  "    box.className = 'card';",
  "    box.style.cssText = 'position:fixed;right:16px;bottom:70px;width:340px;max-height:60vh;overflow:auto;z-index:60;box-shadow:0 18px 50px rgba(0,0,0,.55)';",
  "    box.innerHTML = '<div style=\"display:flex;justify-content:space-between;align-items:baseline\"><b style=\"font:600 20px var(--head)\">Letters</b><button class=\"btn ghost\" id=\"tplx\" style=\"padding:2px 10px\">Close</button></div>'",
  "      + list.map(function (t) {",
  "        return '<div style=\"border-top:1px solid var(--line);padding:10px 0\"><b style=\"font:600 18px var(--head)\">' + esc(t.name) + '</b>'",
  "          + '<div style=\"color:var(--dim);font:14px var(--mono);margin:3px 0 7px\">' + esc(t.use) + '</div>'",
  "          + '<button class=\"btn\" data-t=\"' + esc(t.id) + '\" style=\"padding:5px 12px;font-size:13px\">Use it</button></div>';",
  "      }).join('');",
  "    document.body.appendChild(box);",
  "    document.getElementById('tplx').onclick = function () { box.parentNode.removeChild(box); };",
  "    Array.prototype.forEach.call(box.querySelectorAll('button[data-t]'), function (b) {",
  "      b.onclick = function () {",
  "        var t = list.filter(function (x) { return x.id === b.dataset.t; })[0];",
  "        if (!t) return;",
  "        var msg = document.getElementById('msg');",
  "        msg.value = t.body;",
  "        box.parentNode.removeChild(box);",
  "        msg.focus();",
  "      };",
  "    });",
  "  };",
  "  if (tplCache) { draw(tplCache); return; }",
  "  api('/api/templates').then(function (list) { tplCache = list || []; draw(tplCache); })",
  "    .catch(function () { document.getElementById('cstat').textContent = 'could not read the templates'; });",
  "}",
  "document.getElementById('tplbtn').onclick = openTemplates;",
].join("\n") + "\n";
