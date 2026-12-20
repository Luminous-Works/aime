// Crew mail, as a reader: the list on the left, the chosen letter on the right
// with its header (from, to, subject, time) and its whole body - the way any
// mail client shows one. Written here and spliced into console.js, like the
// connectors view, so the page literal is never hand-edited.
//
// COMMS_VIEW is the section's markup; COMMS_SCRIPT is the page code:
//   loadComms()      the mailbox tabs and the list
//   openLetter(id)   one letter into the reader
//   delete sel.      one letter, or every checked one (bulk)

export const COMMS_VIEW =
  '<section class="view" id="v-comms">\n' +
  '  <div class="deskhead"><div><h2>Crew mail</h2><div class="sub">Every mailbox of the crew, and what each one said.</div></div><div class="metaline" id="commsMeta"></div></div>\n' +
  '  <div class="tabs" id="mtabs"></div>\n' +
  '  <div class="mbar"><button class="btn ghost" id="onlynew">Show new only</button><button class="btn ghost" id="markall">Mark all read</button><button class="btn red" id="delSel" disabled>Delete selected</button></div>\n' +
  '  <div class="grid2">\n' +
  '    <div class="mail" id="mlist"></div>\n' +
  '    <div class="read" id="mread"><div class="empty">Pick a letter to read it here.</div></div>\n' +
  '  </div>\n' +
  '  <div class="card" style="margin-top:18px">\n' +
  '    <h2>Write to the crew</h2>\n' +
  '    <label>To</label><select id="c-to"></select>\n' +
  '    <label>Subject</label><input id="c-sub" maxlength="200">\n' +
  '    <label>Message</label><textarea id="c-body" maxlength="6000"></textarea>\n' +
  '    <div style="margin-top:12px"><button class="btn" id="c-send">Send</button></div>\n' +
  '    <div class="note" id="c-note">Mail to an agent lands in that agent\'s own mailbox. Whether it answers is its own decision.</div>\n' +
  '  </div>\n' +
  '</section>';

export const COMMS_SCRIPT = [
  '/* ---- crew mail: a list you can check, and a reader that shows the whole letter ---- */',
  'var commsRows = [], commsOpen = 0, commsSel = {};',
  'function commsChecked() { return Object.keys(commsSel).filter(function (k) { return commsSel[k]; }); }',
  'function commsRefreshSel() {',
  '  var n = commsChecked().length;',
  '  var b = document.getElementById(\'delSel\');',
  '  if (b) { b.disabled = !n; b.textContent = n ? \'Delete selected (\' + n + \')\' : \'Delete selected\'; }',
  '}',
  '// A letter body as the reader shows it: escaped text with its own line breaks, and a',
  '// connector placeholder like "[image: image.png]" turned into a plain attachment',
  '// line. Nothing is embedded: the mail connectors deliver text only, so an image is',
  '// named, not pretended.',
  'function letterBody(text) {',
  '  return esc(text)',
  '    .split(/\\n/)',
  '    .map(function (line) {',
  '      var m = /^\\s*\\[(image|attachment):?\\s*([^\\]]*)\\]\\s*$/i.exec(line);',
  '      return m ? \'<div class="latt">\' + (m[1].toLowerCase() === \'image\' ? \'Image\' : \'Attachment\') + \': \' + esc(m[2] || \'unnamed\') + \' (not shown)</div>\' : line;',
  '    })',
  '    .join(\'\\n\');',
  '}',
  '// One letter, full: header lines, then the body with its own line breaks.',
  'function openLetter(id) {',
  '  var m = commsRows.filter(function (r) { return String(r.id) === String(id); })[0];',
  '  var rd = document.getElementById(\'mread\');',
  '  if (!m || !rd) return;',
  '  commsOpen = m.id;',
  '  rd.innerHTML = \'<div class="lh"><div class="ls">\' + esc(m.subject || \'(no subject)\') + \'</div>\'',
  '    + \'<div class="lm">\' + (m.direction === \'in\' ? \'From \' : \'To \') + esc(m.peer) + \' · \' + esc(m.mailbox) + \' · \' + ago(m.created_at) + \'</div></div>\'',
  '    + \'<div class="lb">\' + letterBody(String(m.body || \'\')) + \'</div>\'',
  '    + \'<div class="lfoot"><button class="btn red" id="delOne">Delete this letter</button></div>\';',
  '  document.getElementById(\'delOne\').onclick = function () { deleteLetters([m.id]); };',
  '  // Delete selected: the button that was never wired to anything.',
  '  var ds = document.getElementById(\'delSel\');',
  '  if (ds) ds.onclick = function () { deleteLetters(commsChecked()); };',
  '  Array.prototype.forEach.call(document.querySelectorAll(\'#mlist .m\'), function (el) { el.classList.toggle(\'on\', String(el.dataset.id) === String(m.id)); });',
  '}',
  '// The server route: one id or a list. It says plainly that a Gmail letter',
  '// deleted here is not deleted at Gmail.',
  'function deleteLetters(ids) {',
  '  if (!ids.length) return;',
  '  if (!confirm(\'Delete \' + (ids.length > 1 ? ids.length + \' letters\' : \'this letter\') + \' from AIME?\')) return;',
  '  api(\'/api/mail/delete\', { method: \'POST\', headers: { \'content-type\': \'application/json\' }, body: JSON.stringify({ mailbox: mbox, ids: ids }) })',
  '    .then(function (r) {',
  '      ids.forEach(function (id) { delete commsSel[id]; });',
  '      if (ids.indexOf(commsOpen) >= 0) { commsOpen = 0; document.getElementById(\'mread\').innerHTML = \'<div class="empty">Pick a letter to read it here.</div>\'; }',
  '      var note = document.getElementById(\'commsMeta\');',
  '      if (note && r && r.note) note.textContent = r.note;',
  '      loadComms();',
  '    })',
  '    .catch(function () { document.getElementById(\'commsMeta\').textContent = \'Could not delete that letter.\'; });',
  '}',
  'function loadComms() {',
  '  var to = document.getElementById(\'c-to\'); if (to && to.dataset.box !== mbox) { to.options.length = 0; AG.concat([\'all\']).forEach(function (n) { to.add(new Option(n === \'all\' ? \'everyone\' : n, n)); }); to.value = mbox; to.dataset.box = mbox; }',
  '  api(\'/api/mail/inbox?mailbox=\' + mbox + \'&limit=60\').then(function (rows) {',
  '    commsRows = rows || [];',
  '    var nNew = commsRows.filter(function (m) { return isNew(m, mbox); }).length;',
  '    document.getElementById(\'onlynew\').textContent = onlyNew ? \'Show everything\' : \'Show new only (\' + nNew + \')\';',
  '    document.getElementById(\'mtabs\').innerHTML = AG.map(function (n) {',
  '      var c = lastMail.filter(function (m) { return m.mailbox === n && isNew(m, n); }).length;',
  '      return \'<button class="tab\' + (n === mbox ? \' on\' : \'\') + \'\" data-n="\' + n + \'\">\' + n + (c ? \'<span class="badge">\' + c + \'</span>\' : \'\') + \'</button>\';',
  '    }).join(\'\');',
  '    Array.prototype.forEach.call(document.querySelectorAll(\'#mtabs .tab\'), function (b) { b.onclick = function () { mbox = b.dataset.n; commsOpen = 0; commsSel = {}; loadComms(); }; });',
  '    var shown = onlyNew ? commsRows.filter(function (m) { return isNew(m, mbox); }) : commsRows;',
  '    document.getElementById(\'mlist\').innerHTML = shown.length ? shown.map(function (m) {',
  '      var nw = isNew(m, mbox);',
  '      return \'<div class="m\' + (nw ? \' new\' : \'\') + (String(m.id) === String(commsOpen) ? \' on\' : \'\') + \'\" data-id="\' + m.id + \'\">\'',
  '        + \'<input type="checkbox" class="pick" data-id="\' + m.id + \'\" \' + (commsSel[m.id] ? \'checked\' : \'\') + \' aria-label="Select this letter">\'',
  '        + \'<div class="mb">\'',
  '        + \'<div class="h"><span class="from">\' + (m.direction === \'in\' ? \'\' : \'to \') + esc(m.peer) + \'</span>\'',
  '        + (nw ? \'<span class="pill new">NEW</span>\' : \'\') + (m.direction === \'in\' && !m.is_read ? \'<span class="pill agent">UNREAD</span>\' : \'\')',
  '        + \'<span class="when">\' + ago(m.created_at) + \'</span></div>\'',
  '        + \'<div class="subj">\' + esc(m.subject || \'(no subject)\') + \'</div>\'',
  '        + \'<div class="b">\' + esc(String(m.body || \'\').replace(/\\s+/g, \' \').trim().slice(0, 160)) + \'</div></div></div>\';',
  '    }).join(\'\') : \'<div class="m"><div class="mb"><div class="subj" style="color:var(--dim)">\' + (onlyNew ? \'Nothing new. You are all caught up.\' : \'Nothing here yet.\') + \'</div></div></div>\';',
  '    Array.prototype.forEach.call(document.querySelectorAll(\'#mlist .m[data-id]\'), function (el) {',
  '      el.onclick = function (e) {',
  '        if (e.target && e.target.classList.contains(\'pick\')) return;',
  '        if (el.classList.contains(\'new\')) {',
  '          el.classList.remove(\'new\');',
  '          var pl = el.querySelector(\'.pill.new\'); if (pl) pl.remove();',
  '          SEEN[mbox + \':\' + el.dataset.id] = 1; saveSeen(); loadMission();',
  '        }',
  '        openLetter(el.dataset.id);',
  '      };',
  '    });',
  '    Array.prototype.forEach.call(document.querySelectorAll(\'#mlist .pick\'), function (c) {',
  '      c.onclick = function (e) { e.stopPropagation(); commsSel[c.dataset.id] = c.checked; commsRefreshSel(); };',
  '    });',
  '    commsRefreshSel();',
  '    if (commsOpen) openLetter(commsOpen);',
  '  });',
  '}',
].join('\n') + '\n';
