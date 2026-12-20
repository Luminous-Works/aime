// "Add your mail", the first thing on Accounts: an address, a password, Connect.
// AIME works the servers out (scripts/mail-hub.mjs) and says what each provider
// wants in plain words. The old form, for mail behind an MCP server, is still
// there under it, folded away.
//
// Spliced into Mission Control's page string (src/console.js) like
// src/connectors-view.js; ADD_MAIL_SCRIPT is the page's own plain JavaScript.

export const ADD_MAIL_CSS = String.raw`
/* ---- add your mail (src/add-mail-view.js) ---- */
.addmail{max-width:640px;margin:0 0 18px;padding:22px 24px}
.addmail h2{margin:0 0 4px;font:700 26px var(--head);letter-spacing:.04em;text-transform:none;color:var(--text)}
.addmail .sub{color:var(--dim);margin:0 0 14px}
.addmail label{display:block;margin:14px 0 6px;font:600 14px var(--mono);letter-spacing:.04em;text-transform:none;color:var(--text)}
.addmail input:not([type=checkbox]){font:17px var(--mono);padding:11px 13px;height:auto}
.addmail .how{margin-top:10px;padding:12px 14px;border:1px solid var(--line2);border-radius:8px;background:var(--bg2);color:var(--text);line-height:1.5}
.addmail .how:empty,.addmail .say:empty{display:none}
.addmail .how a{color:var(--green);font:600 15px var(--mono);overflow-wrap:anywhere}
.addmail .act{display:flex;align-items:center;flex-wrap:wrap;gap:14px;margin-top:18px}
.addmail .tick{display:inline-flex;align-items:center;gap:8px;margin:0;font:14px var(--mono);cursor:pointer}
.addmail .tick input{width:18px;height:18px;margin:0;accent-color:var(--green)}
.addmail .say{margin-top:14px;padding:12px 14px;border-radius:8px;border:1px solid var(--line2);line-height:1.5}
.addmail .say.bad{border-color:var(--red)}.addmail .say.good{border-color:var(--green)}
.addmail details{margin-top:16px;color:var(--dim)}.addmail summary,.advmail>summary{cursor:pointer;font:14px var(--mono);color:var(--dim)}
.addmail .two{display:grid;grid-template-columns:1fr 110px;gap:10px}
.addmail .safe{margin:14px 0 0;color:var(--dim);font:13px/1.5 var(--mono)}
.advmail{max-width:640px}
.noinbox{padding:26px;text-align:center;color:var(--text)}.noinbox .btn{margin-top:14px}
.attach{margin-top:16px;padding-top:12px;border-top:1px solid var(--line);color:var(--dim);font:13px var(--mono)}
.replybtn{margin-top:18px}
.writemail{margin-top:18px;padding-top:14px;border-top:1px solid var(--line2)}
.writemail label{display:block;margin:12px 0 5px;font:600 13px var(--mono);color:var(--text)}
.writemail input,.writemail select,.writemail textarea{width:100%;box-sizing:border-box;font:16px var(--body);padding:10px 12px}
.writemail textarea{resize:vertical;line-height:1.5}
.writemail .act{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:14px}
.writemail .wsay{color:var(--text);font:14px var(--mono)}.writemail .sent{color:var(--green);font:600 16px var(--mono)}
#inboxMeta .btn{font-size:14px;padding:8px 16px}
`;

export const ADD_MAIL_CARD =
  '<form class="card addmail" id="addMail" autocomplete="off">' +
  '<h2>Add your mail</h2><p class="sub">Gmail, Yahoo, iCloud and most other providers.</p>' +
  '<label for="am-addr">Email address</label><input id="am-addr" type="email" maxlength="200" placeholder="you@example.com" spellcheck="false" autocomplete="off">' +
  '<div class="how" id="am-how"></div>' +
  '<label for="am-pass" id="am-passl">Password</label><input id="am-pass" type="password" maxlength="300" spellcheck="false" autocomplete="new-password">' +
  '<details id="am-more"><summary>My provider gave me server names</summary>' +
  '<label for="am-imap">Incoming (IMAP)</label><div class="two"><input id="am-imap" placeholder="imap.example.com" spellcheck="false"><input id="am-imapp" placeholder="993" inputmode="numeric" aria-label="Incoming port"></div>' +
  '<label for="am-smtp">Outgoing (SMTP)</label><div class="two"><input id="am-smtp" placeholder="smtp.example.com" spellcheck="false"><input id="am-smtpp" placeholder="465" inputmode="numeric" aria-label="Outgoing port"></div></details>' +
  '<div class="act"><button class="btn" id="am-go" type="submit">Connect</button>@@COLOR@@<label class="tick"><input type="checkbox" id="am-show"> Show password</label></div>' +
  '<div class="say" id="am-say" role="status"></div>' +
  '<p class="safe">Your password is encrypted and stays on this computer.</p></form>';

export const ADD_MAIL_SCRIPT = String.raw`
/* ---- add your mail (src/add-mail-view.js) ---- */
var AM_COLORS=['#ff3d5a','#3c9dff','#ffb800','#b44dff','#00d68f','#ff7a1a','#00c8e0','#ff4fc3'];
var amAsked='';
function amPost(path,body){return api(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}
function amSay(text,kind){var s=document.getElementById('am-say');s.className='say'+(kind?' '+kind:'');s.textContent=text||''}
// As soon as the address is whole, say what that provider wants - before
// anyone types the wrong password.
function amDetect(){
  var addr=document.getElementById('am-addr').value.trim().toLowerCase();
  if(addr===amAsked||!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(addr)) return;
  amAsked=addr;
  amPost('/api/mailboxes/detect',{address:addr}).then(function(r){
    if(amAsked!==addr) return;
    var how=document.getElementById('am-how');how.textContent='';
    if(!r||!r.ok){amSay((r&&r.error)||'','bad');return}
    amSay('');
    var p=r.provider;how.textContent=p.blocked||p.how;
    if(p.help&&!p.blocked){var a=document.createElement('a');a.href=p.help;a.target='_blank';a.rel='noopener noreferrer';a.textContent=p.help.replace('https://','');how.appendChild(document.createElement('br'));how.appendChild(a)}
    document.getElementById('am-passl').textContent=/needs an app/.test(p.how)?'App password':'Password';
  }).catch(function(){});
}
function bindAddMail(){
  var f=document.getElementById('addMail');if(!f||f.dataset.bound) return;f.dataset.bound='1';
  var v=function(id){return document.getElementById(id).value.trim()},pass=document.getElementById('am-pass'),go1=document.getElementById('am-go'),sw=document.getElementById('am-color');
  sw.dataset.color=AM_COLORS[inbAccts.filter(function(a){return a.kind!=='crew'}).length%AM_COLORS.length];
  bindSwatch('am-color','am-addr');
  document.getElementById('am-addr').onblur=amDetect;
  document.getElementById('am-addr').oninput=function(){clearTimeout(f.wait);f.wait=setTimeout(amDetect,700)};
  document.getElementById('am-show').onchange=function(){pass.type=this.checked?'text':'password'};
  f.onsubmit=function(e){
    e.preventDefault();
    if(!v('am-addr')){document.getElementById('am-addr').focus();return}
    if(!pass.value){pass.focus();return}
    go1.disabled=true;go1.textContent='Connecting...';amSay('Signing in to your mail. This can take a few seconds.');
    var body={address:v('am-addr'),password:pass.value,label:sw.dataset.color};
    if(v('am-imap')) body.imap={host:v('am-imap'),port:v('am-imapp')};
    if(v('am-smtp')) body.smtp={host:v('am-smtp'),port:v('am-smtpp')};
    amPost('/api/mailboxes',body).then(function(r){
      if(!r||!r.ok){amSay((r&&r.error)||'Could not connect that mailbox.','bad');if(r&&r.needServers)document.getElementById('am-more').open=true;return}
      f.reset();pass.type='password';amAsked='';document.getElementById('am-how').textContent='';delete f.dataset.bound;
      loadInboxes();
      if(r.warning){amSay(r.address+' is connected. '+r.warning,'bad');return}
      amSay(r.address+' is connected.','good');inb=r.name;inbSel='';go('inbox');
    }).catch(function(){amSay('Could not connect that mailbox. Is AIME still running?','bad')}).then(function(){go1.disabled=false;go1.textContent='Connect'});
  };
}
function removeMailbox(name){
  var a=inbAccount(name),hub=a&&a.server==='mailhub';
  return api((hub?'/api/mailboxes/':'/api/inboxes/')+encodeURIComponent(name),{method:'DELETE'}).then(function(r){if(r&&r.ok===false)amSay(r.error,'bad')});
}
function hasOwnMail(){return inbAccts.some(function(a){return a.kind!=='crew'})}
function ownFirst(list){return list.filter(function(a){return a.kind!=='crew'}).concat(list.filter(function(a){return a.kind==='crew'}))}
function noMailYet(el){
  el.innerHTML='<div class="noinbox"><b>Your mail goes here.</b><br>Connect an address and it shows up in a few seconds.<br><button class="btn" type="button">Add your mail</button></div>';
  el.querySelector('button').onclick=function(){go('inboxes');setTimeout(function(){document.getElementById('am-addr').focus()},50)};
}
// "3:42 PM" today, "Dec 14" this year, "Dec 14, 2025" before that.
function whenText(at){
  var d=new Date(at);if(!at||isNaN(d)) return String(at||'').slice(0,25);
  var n=new Date();
  if(d.toDateString()===n.toDateString()) return d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  return d.toLocaleDateString([],d.getFullYear()===n.getFullYear()?{month:'short',day:'numeric'}:{month:'short',day:'numeric',year:'numeric'});
}

// Write a message from one of the person's own mailboxes, in the reading pane.
// Nothing is sent until Send is pressed.
function writeMail(rd,a,to,subject,replyTo){
  var old=rd.querySelector('.writemail');if(old) old.remove();
  var own=inbAccts.filter(function(x){return x.kind!=='crew'&&x.send_tool});
  var f=document.createElement('form');f.className='writemail';
  f.innerHTML='<label>From</label><select class="wf">'+own.map(function(x){return '<option value="'+esc(x.name)+'"'+(a&&x.name===a.name?' selected':'')+'>'+esc(x.address)+'</option>'}).join('')+'</select>'
    +'<label>To</label><input class="wt" type="email" multiple maxlength="500" spellcheck="false"><label>Subject</label><input class="ws" maxlength="300">'
    +'<label>Message</label><textarea class="wb" rows="9"></textarea><label>If nobody answers</label><select class="wr">'+whenOptions("Do not remind me","Remind me ")+'</select><div class="act"><button class="btn" type="submit">Send</button><button class="btn ghost" type="button">Discard</button><span class="wsay" role="status"></span></div>';
  rd.appendChild(f);
  var q=function(s){return f.querySelector(s)},say=q('.wsay'),btn=q('[type=submit]');
  q('.wt').value=to||'';q('.ws').value=subject||'';
  (to?q('.wb'):q('.wt')).focus();f.scrollIntoView({block:'nearest'});
  // What the person wrote. src/signature-view.js replaces this with one that leaves the signature out.
  f.written=function(){return q('.wb').value.trim()};
  q('[type=button]').onclick=function(){if(!f.written()||confirm('Throw this message away?')) f.remove()};
  f.onsubmit=function(e){
    e.preventDefault();
    if(!q('.wt').value.trim()){q('.wt').focus();return}
    if(!f.written()){q('.wb').focus();return}
    btn.disabled=true;say.textContent='Sending...';
    amPost('/api/inboxes/send',{name:q('.wf').value,to:q('.wt').value.trim(),subject:q('.ws').value,body:q('.wb').value,in_reply_to:replyTo||'',remind_at:selAt(q('.wr'))}).then(function(r){
      if(!r||!r.ok){btn.disabled=false;say.textContent='Not sent. '+((r&&r.error)||'Try again.');return}
      f.innerHTML='<div class="sent">Sent to '+esc(q('.wt').value.trim())+'.'+(r.reminder&&r.reminder.ok?' If nobody answers, AIME reminds you '+esc(dueText(r.reminder.due_at))+'.':'')+'</div>';loadReminders();
    }).catch(function(){btn.disabled=false;say.textContent='Not sent. Is AIME still running?'});
  };
}
// The address alone out of "Name <address>".
function addrOf(s){var m=/<([^<>]+)>\s*$/.exec(String(s||''));return (m?m[1]:String(s||'')).trim()}
function replyButton(rd,a,m){
  if(!a||a.kind==='crew'||!a.send_tool||!m.from) return;
  var b=document.createElement('button');b.type='button';b.className='btn replybtn';b.textContent='Reply';
  b.onclick=function(){var s=String(m.subject||'');writeMail(rd,a,addrOf(m.reply_to||m.from),/^re:/i.test(s)?s:'Re: '+s,m.messageId)};
  rd.appendChild(b);
}
`;
