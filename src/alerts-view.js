// The page's side of alerts and reminders (the server's is src/alerts.js): the sounds,
// the note that slides in, the reminder widget in the header, and Settings > Alerts.
// Joined into the console page by src/console.js. ALERTS_SCRIPT is plain browser
// JavaScript and uses the page's own helpers (api, esc, go, stored, store).

export const ALERTS_BUTTON = '<button class="rembtn" id="remBtn" type="button" aria-haspopup="dialog" aria-expanded="false"><span>Reminders</span><b id="remCount" hidden></b></button>';
export const ALERTS_TAB = '<button data-p="alerts">Alerts</button>';
export const ALERTS_PANE = '<div class="setpane" id="pane-alerts"><h3>Alerts</h3><p class="lead">A different sound for each thing. Pick one to hear it.</p><div id="alertRows"></div></div>';
export const REMINDERS_CARD = '<h2 class="briefh">Reminders</h2><div class="remcard card" id="briefRem"></div>';

export const ALERTS_CSS = String.raw`
/* ---- alerts and reminders (src/alerts-view.js) ---- */
html[data-theme=light]:not(.skin-native) .btn:not(.ghost):not(.red),html[data-theme=light][data-surface=opaque] .btn:not(.ghost):not(.red){color:#fff}
html.skin-macos[data-theme=light] .btn:not(.ghost):not(.red):not(.gold){background:#0066d6;border-color:#0066d6}
.rembtn{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;padding:6px 12px;border-radius:8px;border:1px solid var(--line2);font:600 15px var(--mono);color:var(--text)}
.rembtn:hover{background:var(--greend)}.rembtn:focus-visible,.remcard button:focus-visible,#alertToast button:focus-visible,#alertRows button:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
.rembtn b{min-width:22px;box-sizing:border-box;padding:1px 6px;border-radius:11px;text-align:center;font-size:14px;background:var(--greend);color:var(--text)}.rembtn b.due{background:#c0281c;color:#fff}
html[data-ribbon=folded] .rembtn{padding:1px 8px;font-size:12px}
#remPop{position:fixed;z-index:80;top:70px;right:16px;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 100px);overflow:auto;margin:0;background:var(--bg1)!important;color:var(--text);box-shadow:0 24px 70px rgba(0,0,0,.45)}
html.skin-native[data-surface=glass] #remPop,html.skin-native[data-surface=glass] #alertToast{background:#2b2569!important}
.remcard h4{margin:16px 0 4px;font:700 17px var(--head);color:var(--dim)}.remcard h4:first-child{margin-top:0}.remcard h4.due{color:var(--red)}
html.skin-native[data-surface=glass] .remcard h4.due{color:#ffb3a8}
.remrow{padding:10px 0;border-top:1px solid var(--line)}.remrow b{display:block;font:600 18px var(--body);overflow-wrap:anywhere}.remrow span{display:block;color:var(--dim);font-size:16px;overflow-wrap:anywhere}
.remrow .do{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.remrow .do .btn,.remrow .do select{font-size:14px;padding:6px 12px;width:auto;margin:0}
.remnew{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;padding-top:14px;border-top:1px solid var(--line)}.remnew input{flex:1 1 180px;min-width:0;margin:0}.remnew select{flex:0 1 150px;width:auto;margin:0}.remnew .btn{padding:8px 16px;font-size:15px}
.remsay{color:var(--dim);font-size:16px;min-height:1.2em}
.remempty{color:var(--dim)}
.remsel{width:auto!important;display:inline-block;margin:14px 0 0 10px!important;vertical-align:middle}
#alertToast{position:fixed;z-index:97;top:76px;right:16px;width:min(380px,calc(100vw - 32px));box-sizing:border-box;display:flex;gap:10px;align-items:flex-start;padding:14px 14px 14px 18px;border-radius:14px;border:1px solid var(--line2);border-left:5px solid var(--green);background:var(--bg1);color:var(--text);box-shadow:0 18px 50px rgba(0,0,0,.35);transition:transform .28s ease,opacity .28s ease}
#alertToast[hidden]{display:flex;transform:translateX(24px);opacity:0;pointer-events:none;visibility:hidden}
#alertToast .open{all:unset;cursor:pointer;flex:1;min-width:0}#alertToast b{display:block;font:700 18px var(--body)}#alertToast .open span{display:block;color:var(--dim);font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#alertToast .shut{all:unset;cursor:pointer;padding:2px 8px;color:var(--dim);font-size:16px}
@media(prefers-reduced-motion:reduce){#alertToast{transition:none}}
.alrow{display:grid;grid-template-columns:minmax(0,1fr) minmax(130px,180px) auto;gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}
.alrow b{display:block;font:600 17px var(--body);overflow-wrap:anywhere}.alrow span{display:block;color:var(--dim);font-size:15px}.alrow select,.alrow input{margin:0;width:100%}
.alrow .btn{padding:8px 12px;font-size:14px}.alrow input[type=checkbox]{width:22px;height:22px;justify-self:end;grid-column:2/4;accent-color:var(--green)}.alrow input[type=range]{grid-column:2/4;accent-color:var(--green)}
#alertRows h4{margin:20px 0 6px;font:700 18px var(--head);color:var(--text)}
@media(max-width:760px){.alrow{grid-template-columns:minmax(0,1fr) auto}.alrow>div{grid-column:1/-1}.alrow input[type=checkbox],.alrow input[type=range]{grid-column:1/-1;justify-self:start}}
`;

export const ALERTS_SCRIPT = String.raw`
/* ---- alerts and reminders (src/alerts-view.js) ---- */
var ALERTS=null,alertBufs={},alertSaveT=null,REM=[],pollN=0;
var SOUND_NAMES={'dewdrop':'Dewdrop','glow':'Glow','pearl':'Pearl','sunrise':'Sunrise','lantern':'Lantern','feather':'Feather','glm-telemetry':'Telemetry','glm-telemetry-deep':'Telemetry, deep','glm-glass-bell':'Glass bell','glm-wordmark':'Wordmark','glm-perseus':'Perseus tide','claude-knock':'Knock','claude-pan':'Steel pan','claude-gust':'Gust'};
var SOUND_GROUPS=[['Soft pings',['dewdrop','glow','pearl','sunrise','lantern','feather']],['By GLM',['glm-telemetry','glm-telemetry-deep','glm-glass-bell','glm-wordmark','glm-perseus']],['By Claude',['claude-knock','claude-pan','claude-gust']]];
// In the order they win: one look that finds five things makes one sound.
var ALERT_ROWS=[['answered','Your answer came','Somebody you were waiting on wrote back'],['reminder','A reminder','The time you chose has come'],['urgent','Mail that cannot wait','From people you pinned, or about money and deadlines'],['mail','New mail','Anything else in your own inboxes'],['letter','A letter to AIME','Somebody wrote to your AIME address'],['gate','Somebody at the gate','A new person is waiting for your yes'],['chat','AIME Chat','A new message in the room'],['join','Somebody comes in','An entrance in AIME Chat']];

function audio(){AC=AC||new (window.AudioContext||window.webkitAudioContext)();if(AC.state==='suspended')AC.resume().catch(function(){});return AC}
// A page may not make a sound before it has been touched once; the first touch opens it.
['pointerdown','keydown'].forEach(function(e){document.addEventListener(e,function(){try{audio()}catch(x){}},{once:true,capture:true})});
function playSound(name,volume){
  if(!name||name==='none') return Promise.resolve();
  var ready;
  try{ready=alertBufs[name]||(alertBufs[name]=fetch('/api/alerts/sound/'+name,{credentials:'same-origin'}).then(function(r){if(!r.ok)throw r.status;return r.arrayBuffer()}).then(function(b){return audio().decodeAudioData(b)}))}catch(e){return Promise.resolve()}
  return ready.then(function(buf){
    var ac=audio(),s=ac.createBufferSource(),g=ac.createGain(),v=(volume==null?(ALERTS?ALERTS.volume:70):volume)/100;
    g.gain.value=v*v; // the ear hears level in steps of ratio, so half way sounds half as loud
    s.buffer=buf;s.connect(g);g.connect(ac.destination);s.start();
  }).catch(function(){delete alertBufs[name]});
}
function alertPlay(type,own){if(!ALERTS||!ALERTS.on) return;playSound(own||ALERTS.sounds[type])}

/* what has been heard, per inbox, shared by every window of this browser */
function heard(){try{return JSON.parse(localStorage.getItem('aimeHeard')||'{}')}catch(e){return {}}}
// The ones in items not met before. A place seen for the first time is learned in silence.
function freshOf(h,place,ids){
  var old=h[place],out=old?ids.filter(function(id){return old.indexOf(id)<0}):[];
  h[place]=ids.concat((old||[]).filter(function(id){return ids.indexOf(id)<0})).slice(0,200);
  return out;
}
function soundFor(m){
  var a=ALERTS||{sounds:{},inboxes:{},people:{}};
  return a.people[m.addr]||(m.urgent?a.sounds.urgent:(m.crew?a.sounds.letter:(a.inboxes[String(m.account).toLowerCase()]||a.sounds.mail)));
}
function openMail(acct,id){inb=acct;inbSel=String(id);go('inbox');readPane(document.getElementById('inboxRead'),inb,inbSel)}
function nameOf(m){return m.name||String(m.from||m.addr||'Somebody').replace(/\s*<[^<>]*>\s*$/,'')}
function lookForNews(){
  var n=pollN++;
  if(!ALERTS) return;
  if(view!=='chat'||document.hidden) pollChat();
  // This server's own mailboxes every time, the person's mail every minute, the rest every five.
  api('/api/alerts/poll?depth='+(n%15===0?2:n%3===0?1:0)).then(function(r){
    pageCheck(r.page);
    var h=heard(),news=[],places={};
    (r.looked||[]).forEach(function(a){places[a]=[]});
    (r.mail||[]).forEach(function(m){(places[m.account]=places[m.account]||[]).push(m)});
    var told=freshOf(h,'~answered',(r.answered||[]).map(function(a){return String(a.id)}));
    var replied=(r.answered||[]).filter(function(a){return told.indexOf(String(a.id))>=0});
    Object.keys(places).forEach(function(p){
      var f=freshOf(h,'m:'+p,places[p].map(function(m){return m.id}));
      places[p].forEach(function(m){if(f.indexOf(m.id)>=0&&m.unread)news.push({rank:m.urgent?2:m.crew?4:3,sound:soundFor(m),title:nameOf(m),text:m.subject||'(no subject)',open:function(){openMail(m.account,m.id)},peer:m.addr})});
    });
    replied.forEach(function(a){
      news=news.filter(function(x){return String(a.peer).indexOf(x.peer)<0||!x.peer});
      news.push({rank:0,sound:ALERTS.sounds.answered,title:'Your answer came',text:a.peer+': '+a.subject,open:function(){inb=a.account||'';go('inbox')}});
    });
    var gate=freshOf(h,'gate',(r.gate||[]).map(function(g){return g.addr}));
    (r.gate||[]).forEach(function(g){if(gate.indexOf(g.addr)>=0)news.push({rank:5,sound:ALERTS.sounds.gate,title:'Somebody at the gate',text:(g.name?g.name+', ':'')+g.addr,open:function(){go('people')}})});
    var pb=$('peoplebadge'),q=(r.gate||[]).length;if(pb){pb.textContent=q;pb.className='badge'+(q?'':' zero')}
    REM=r.reminders||[];
    var now=REM.filter(isDue),key=function(x){return x.id+'@'+x.due_at},rings=freshOf(h,'~due',now.map(key));
    now.forEach(function(x){if(rings.indexOf(key(x))>=0)news.push({rank:1,sound:ALERTS.sounds.reminder,title:remTitle(x),text:x.subject,open:function(){remPop(true)}})});
    try{localStorage.setItem('aimeHeard',JSON.stringify(h))}catch(e){}
    drawReminders();
    if(news.length) tell(news);
  }).catch(function(){});
}
function tell(news){
  if(!ALERTS||!ALERTS.on) return;
  news.sort(function(a,b){return a.rank-b.rank});
  var n=news[0],more=news.length-1;
  playSound(n.sound);
  var t=toast(n.title,n.text+(more?' (and '+more+' more)':''),n.open);
  if(ALERTS.desktop&&document.hidden&&window.Notification&&Notification.permission==='granted'){
    try{var d=new Notification(n.title,{body:n.text+(more?' (and '+more+' more)':''),silent:true,tag:'aime'});d.onclick=function(){window.focus();d.close();t();n.open()}}catch(e){}
  }
}
var toastT=null;
function toast(title,text,open){
  var el=document.getElementById('alertToast');
  if(!el){el=document.createElement('div');el.id='alertToast';el.hidden=true;el.setAttribute('role','status');el.innerHTML='<button type="button" class="open"><b></b><span></span></button><button type="button" class="shut" aria-label="Dismiss">&#10005;</button>';document.body.appendChild(el);el.offsetWidth}
  var shut=function(){el.hidden=true;clearTimeout(toastT)};
  el.querySelector('b').textContent=title;el.querySelector('.open span').textContent=text||'';
  el.querySelector('.shut').onclick=shut;el.querySelector('.open').onclick=function(){shut();if(open)open()};
  el.hidden=false;clearTimeout(toastT);toastT=setTimeout(shut,9000);
  el.onmouseenter=function(){clearTimeout(toastT)};el.onmouseleave=function(){toastT=setTimeout(shut,4000)};
  return shut;
}

/* ---- reminders ---- */
function isDue(r){return Date.parse(r.due_at)<=Date.now()}
var WHEN=[['3h','In 3 hours'],['1d','Tomorrow'],['3d','In 3 days'],['7d','In a week'],['14d','In two weeks'],['pick','Pick a day and time...']];
function whenOptions(first,say){return '<option value="">'+first+'</option>'+WHEN.map(function(w){return '<option value="'+w[0]+'">'+(say?say+w[1].charAt(0).toLowerCase()+w[1].slice(1):w[1])+'</option>'}).join('')}
// Hours count from now; days land at the person's own reminder time: the last time they
// picked (9:00 until they pick one). "pick" asks for a day and a time, in 12-hour form.
function remTime(){try{var t=JSON.parse(localStorage.getItem('aimeRemTime')||'null');if(t&&t.h>=0&&t.h<24) return t}catch(e){}return {h:9,m:0}}
function dueAt(v){var d=new Date(),n=parseInt(v,10),t=remTime();if(/h$/.test(v)) return new Date(Date.now()+n*3600000).toISOString();d.setDate(d.getDate()+n);d.setHours(t.h,t.m,0,0);return d.toISOString()}
function selAt(sel){return sel.value==='pick'?(sel.dataset.at||''):(sel.value?dueAt(sel.value):'')}
function whenSel(sel,cb){
  if(sel.value!=='pick'){if(sel.value&&cb) cb(dueAt(sel.value));return}
  pickWhen(function(iso){if(!iso){sel.value='';return}sel.dataset.at=iso;var o=sel.querySelector('option[value=pick]');if(o) o.textContent=dueText(iso);if(cb) cb(iso)});
}
function pickWhen(cb){
  var t=remTime(),d=new Date();d.setDate(d.getDate()+1);
  var h12=t.h%12||12,ap=t.h<12?'AM':'PM',pad=function(n){return String(n).padStart(2,'0')};
  var w=document.createElement('div');w.className='glasscal on remPick';w.setAttribute('role','dialog');w.setAttribute('aria-label','Pick a day and time');
  var hs='',ms='';for(var i=1;i<=12;i++) hs+='<option'+(i===h12?' selected':'')+'>'+i+'</option>';for(var j=0;j<60;j+=5) ms+='<option value="'+j+'"'+(j===t.m-t.m%5?' selected':'')+'>'+pad(j)+'</option>';
  w.innerHTML='<div class="gd" style="margin:0 0 12px;font-size:18px">Remind me on</div><input type="date" class="pd" value="'+d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'">'
    +'<div class="pt"><select class="ph" aria-label="Hour">'+hs+'</select><b>:</b><select class="pm" aria-label="Minutes">'+ms+'</select><select class="pa" aria-label="AM or PM"><option'+(ap==='AM'?' selected':'')+'>AM</option><option'+(ap==='PM'?' selected':'')+'>PM</option></select></div>'
    +'<div class="pb"><button type="button" class="btn ghost" data-x="0">Cancel</button><button type="button" class="btn" data-x="1">Set reminder</button></div>';
  document.body.appendChild(w);
  w.style.top=Math.max(20,window.innerHeight/2-140)+'px';w.style.left=(window.innerWidth/2-170)+'px';
  w.addEventListener('pointerdown',function(e){e.stopPropagation()});
  var done=function(iso){w.remove();cb(iso)};
  w.addEventListener('click',function(e){var b=e.target.closest('button');if(!b) return;e.stopPropagation();
    if(b.dataset.x!=='1') return done('');
    var dv=w.querySelector('.pd').value.split('-'),hh=Number(w.querySelector('.ph').value)%12+(w.querySelector('.pa').value==='PM'?12:0),mm=Number(w.querySelector('.pm').value);
    if(dv.length<3) return w.querySelector('.pd').focus();
    var at=new Date(Number(dv[0]),Number(dv[1])-1,Number(dv[2]),hh,mm,0,0);
    if(at.getTime()<Date.now()){w.querySelector('.gd').textContent='That time has passed. Pick a later one.';return}
    try{localStorage.setItem('aimeRemTime',JSON.stringify({h:hh,m:mm}))}catch(x){}
    done(at.toISOString())});
  w.addEventListener('keydown',function(e){if(e.key==='Escape'){e.stopPropagation();done('')}});
  w.querySelector('.ph').focus();
}
function dueText(iso){var d=new Date(iso),n=new Date(),t=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});if(d.toDateString()===n.toDateString()) return 'today, '+t;n.setDate(n.getDate()+1);if(d.toDateString()===n.toDateString()) return 'tomorrow, '+t;return d.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'})+', '+t}
function remTitle(r){return r.kind==='waiting'?'No answer yet from '+r.peer:r.kind==='owe'?'You owe '+r.peer+' an answer':r.subject}
function remPost(id,b){return api('/api/reminders'+(id?'/'+id:''),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){loadReminders();return r})}
function loadReminders(){return api('/api/reminders').then(function(rows){REM=rows||[];drawReminders()}).catch(function(){})}
function drawReminders(){
  var due=REM.filter(isDue).length,c=document.getElementById('remCount');
  if(c){c.hidden=!REM.length;c.textContent=due||REM.length;c.className=due?'due':''}
  var b=document.getElementById('remBtn');if(b) b.setAttribute('aria-label','Reminders: '+REM.length+' set, '+due+' due');
  ['remPop','briefRem'].forEach(function(id){var el=document.getElementById(id);if(el&&!(el.contains(document.activeElement)&&/INPUT|SELECT/.test(document.activeElement.tagName))) paintReminders(el)});
}
function paintReminders(el){
  var groups=[['Now',REM.filter(isDue),'due'],['Waiting on them',REM.filter(function(r){return !isDue(r)&&r.kind==='waiting'}),''],['You owe an answer',REM.filter(function(r){return !isDue(r)&&r.kind==='owe'}),''],['Your notes',REM.filter(function(r){return !isDue(r)&&r.kind==='note'}),'']];
  var own=inbAccts.filter(function(a){return a.kind!=='crew'&&a.send_tool});
  el.innerHTML=(REM.length?groups.filter(function(g){return g[1].length}).map(function(g){
    return '<h4 class="'+g[2]+'">'+g[0]+'</h4>'+g[1].map(function(r){
      return '<div class="remrow" data-id="'+r.id+'"><b>'+esc(g[2]?remTitle(r):(r.peer||r.subject))+'</b>'+(r.peer&&r.subject?'<span>'+esc(r.subject)+'</span>':'')+'<span>'+(r.kind==='waiting'?'You wrote '+esc(whenText(r.created_at))+'. ':'')+(g[2]?'Was due ':'Reminds you ')+esc(dueText(r.due_at))+'.</span>'
        +'<div class="do">'+(r.peer&&own.length?'<button type="button" class="btn" data-do="write">'+(r.kind==='waiting'?'Write again':'Answer')+'</button>':'')+'<button type="button" class="btn ghost" data-do="done">Done</button><select aria-label="Remind me later">'+whenOptions('Later...')+'</select></div></div>';
    }).join('');
  }).join(''):'<div class="remempty">Nothing to chase. Set one when you send a message, from any letter you are reading, or here.</div>')
    +'<form class="remnew"><input maxlength="300" placeholder="Remind me to..." aria-label="Remind me to"><select aria-label="When">'+WHEN.map(function(w){return '<option value="'+w[0]+'"'+(w[0]==='1d'?' selected':'')+'>'+w[1]+'</option>'}).join('')+'</select><button class="btn" type="submit">Set</button></form><div class="remsay" role="status"></div>';
  Array.prototype.forEach.call(el.querySelectorAll('.remrow'),function(row){
    var r=REM.filter(function(x){return String(x.id)===row.dataset.id})[0],q=function(s){return row.querySelector(s)};
    q('[data-do=done]').onclick=function(){remPost(r.id,{done:true})};
    q('select').onchange=function(){if(this.value){var sl=this;sl.blur();whenSel(sl,function(at){remPost(r.id,{due_at:at})})}};
    var w=q('[data-do=write]');if(w) w.onclick=function(){remPop(false);var acct=inbAccount(r.account);inbSel='';go('inbox');var rd=document.getElementById('inboxRead');rd.innerHTML='';writeMail(rd,acct&&acct.kind!=='crew'?acct:own[0],r.peer,/^re:/i.test(r.subject)?r.subject:'Re: '+r.subject,'')};
  });
  var f=el.querySelector('form'),i=f.querySelector('input'),say=el.querySelector('.remsay');
  f.querySelector('select').onchange=function(){if(this.value==='pick') whenSel(this)};
  f.onsubmit=function(e){e.preventDefault();if(!i.value.trim()){i.focus();return}var at=selAt(f.querySelector('select'))||dueAt('1d'),text=i.value.trim();i.value='';i.blur();f.querySelector('button').focus();
    remPost(0,{kind:'note',subject:text,due_at:at}).catch(function(){say.textContent='Not set. Is AIME still running?'})};
}
function remPop(open){
  var el=document.getElementById('remPop'),b=document.getElementById('remBtn');
  if(!el){el=document.createElement('div');el.id='remPop';el.className='remcard card';el.hidden=true;el.tabIndex=-1;el.setAttribute('role','dialog');el.setAttribute('aria-label','Reminders');document.body.appendChild(el);
    document.addEventListener('pointerdown',function(e){if(!el.hidden&&!el.contains(e.target)&&!b.contains(e.target)) remPop(false)});
    document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!el.hidden){remPop(false);b.focus()}})}
  el.hidden=!(open==null?el.hidden:open);b.setAttribute('aria-expanded',String(!el.hidden));
  if(!el.hidden){paintReminders(el);el.focus();loadReminders()}
}
document.getElementById('remBtn').onclick=function(){remPop()};
// The "If nobody answers" menu on a new letter: picking a day and time opens the picker.
document.addEventListener('change',function(e){var t=e.target;if(t.classList&&t.classList.contains('wr')&&t.value==='pick') whenSel(t)});
// "Remind me" under a letter being read.
function remindButton(rd,a,m){
  if(!a||!m.from||addrOf(m.from).toLowerCase()===String(a.address).toLowerCase()) return;
  var s=document.createElement('select');s.className='remsel';s.setAttribute('aria-label','Remind me to answer');s.innerHTML=whenOptions('Remind me to answer...');
  s.onchange=function(){if(!s.value) return;whenSel(s,function(at){remPost(0,{kind:'owe',account:a.name,peer:addrOf(m.reply_to||m.from),subject:m.subject||'',message_id:m.messageId||'',due_at:at}).then(function(){s.options[0].textContent='Set: '+dueText(at);s.value=''}).catch(function(){s.options[0].textContent='Not set. Try again';s.value=''})})};
  rd.appendChild(s);
}

/* ---- Settings > Alerts ---- */
function soundSelect(value,first){
  return (first?'<option value="">'+first+'</option>':'')+SOUND_GROUPS.map(function(g){return '<optgroup label="'+g[0]+'">'+g[1].map(function(s){return '<option value="'+s+'"'+(s===value?' selected':'')+'>'+SOUND_NAMES[s]+'</option>'}).join('')+'</optgroup>'}).join('')+'<option value="none"'+(value==='none'?' selected':'')+'>Silent</option>';
}
function alertsSave(){clearTimeout(alertSaveT);alertSaveT=setTimeout(function(){
  api('/api/alerts',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(ALERTS)}).then(function(){alertsSay('Saved.')}).catch(function(){alertsSay('Not saved. Is AIME still running?')})},400)}
function alertsSay(t){var s=document.getElementById('alertSay');if(s) s.textContent=t}
function alertsLoad(){
  var el=document.getElementById('alertRows');if(!el) return;
  if(!ALERTS){el.innerHTML='<div class="note">Reading your choices...</div>';readAlerts().then(function(){if(ALERTS)alertsLoad();else el.innerHTML='<div class="note">Could not read them. Sign in as the owner.</div>'});return}
  var row=function(kind,key,name,about,value,first,x){return '<div class="alrow" data-kind="'+kind+'" data-key="'+esc(key)+'"><div><b>'+esc(name)+'</b>'+(about?'<span>'+esc(about)+'</span>':'')+'</div><select aria-label="Sound for '+esc(name)+'">'+soundSelect(value,first)+'</select><button type="button" class="btn ghost" data-x="'+(x?'drop':'play')+'" aria-label="'+(x?'Remove ':'Play ')+esc(name)+'">'+(x?'Remove':'&#9654;')+'</button></div>'};
  var boxes=inbAccts.filter(function(a){return a.kind!=='crew'}),people=Object.keys(ALERTS.people);
  el.innerHTML='<div class="alrow"><div><b>Alerts</b><span>The sound and the note in the corner</span></div><input type="checkbox" id="alOn" aria-label="Alerts"'+(ALERTS.on?' checked':'')+'></div>'
    +'<div class="alrow"><div><b>Volume</b></div><input type="range" id="alVol" min="0" max="100" step="5" aria-label="Volume" value="'+ALERTS.volume+'"></div>'
    +(window.Notification?'<div class="alrow"><div><b>On your desktop too</b><span>A system notification when this window is out of sight</span></div><input type="checkbox" id="alDesk" aria-label="On your desktop too"'+(ALERTS.desktop&&Notification.permission==='granted'?' checked':'')+'></div>':'')
    +'<h4>A sound for each thing</h4>'+ALERT_ROWS.map(function(t){return row('sounds',t[0],t[1],t[2],ALERTS.sounds[t[0]])}).join('')
    +(boxes.length>1?'<h4>An inbox with its own sound</h4>'+boxes.map(function(a){return row('inboxes',a.name.toLowerCase(),a.name,a.address,ALERTS.inboxes[a.name.toLowerCase()]||'','Like new mail')}).join(''):'')
    +'<h4>A person with their own sound</h4>'+people.map(function(p){return row('people',p,p,'',ALERTS.people[p],'',true)}).join('')
    +'<form class="alrow" id="alPerson"><input type="email" maxlength="200" placeholder="name@example.com" aria-label="Their email address" spellcheck="false"><select aria-label="Their sound">'+soundSelect('glow')+'</select><button class="btn" type="submit">Add</button></form>'
    +'<div class="note" id="alertSay" role="status" style="margin-top:10px"></div>';
  var $q=function(s){return el.querySelector(s)};
  $q('#alOn').onchange=function(){ALERTS.on=this.checked;alertsSave()};
  $q('#alVol').onchange=function(){ALERTS.volume=Number(this.value);playSound(ALERTS.sounds.mail);alertsSave()};
  if($q('#alDesk')) $q('#alDesk').onchange=function(){
    var box=this,set=function(p){ALERTS.desktop=p==='granted';box.checked=ALERTS.desktop;alertsSave();if(p==='denied')alertsSay('Your browser is blocking notifications for AIME. Allow them beside the address bar.')};
    if(!box.checked){ALERTS.desktop=false;alertsSave();return}
    if(Notification.permission==='default') Notification.requestPermission().then(set);else set(Notification.permission);
  };
  Array.prototype.forEach.call(el.querySelectorAll('.alrow[data-kind]'),function(r){
    var s=r.querySelector('select'),kind=r.dataset.kind,key=r.dataset.key;
    s.onchange=function(){if(s.value) ALERTS[kind][key]=s.value;else delete ALERTS[kind][key];playSound(s.value||ALERTS.sounds.mail);alertsSave()};
    r.querySelector('button').onclick=function(){if(this.dataset.x==='drop'){delete ALERTS[kind][key];alertsSave();alertsLoad()}else playSound(s.value||ALERTS.sounds.mail)};
  });
  $q('#alPerson').onsubmit=function(e){e.preventDefault();var a=this.querySelector('input').value.trim().toLowerCase(),s=this.querySelector('select').value;if(!a) return;ALERTS.people[a]=s;playSound(s);alertsSave();alertsLoad()};
  $q('#alPerson select').onchange=function(){playSound(this.value)};
}
function readAlerts(){return api('/api/alerts').then(function(a){ALERTS=a}).catch(function(){})}
readAlerts().then(function(){if(!ALERTS) return;loadReminders();lookForNews();setInterval(lookForNews,20000)});
`;
