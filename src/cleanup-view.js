// The Clean up page (who fills an inbox, unsubscribe, throw the old mail away) and
// Delete in the Inbox. The server's side is src/cleanup.js. Joined into the console
// page by src/console.js; CLEANUP_SCRIPT is plain browser JavaScript and uses the
// page's own helpers (api, esc, amPost, openWeb, toast, whenText, inbAccts).

export const CLEANUP_NAV = '<button data-v="cleanup"><span class="lbl">Clean up</span><span>✦</span></button>';
export const CLEANUP_VIEW =
  '<section class="view" id="v-cleanup"><div class="deskhead"><div><h2>Clean up</h2><div class="sub">Who fills your inbox, and how to make them stop.</div></div></div>' +
  '<div class="cltop"><select id="clAcct" aria-label="Inbox"></select><button class="btn" type="button" id="clGo">Look through it</button><span class="clsay" id="clSay" role="status"></span></div>' +
  '<div class="clbar" id="clBar" hidden><i></i></div><div id="clBody"></div><div id="clDone"></div></section>';

export const CLEANUP_CSS = String.raw`
/* ---- clean up (src/cleanup-view.js) ---- */
.cltop{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-bottom:14px}.cltop select{width:auto;min-width:240px;margin:0}
.clwork{display:flex;flex-direction:column;gap:6px;padding:20px 22px}.clwork b{font:700 28px var(--head);color:var(--text)}.clwork span{color:var(--text);font-size:17px}.clwork span:empty{display:none}
.clsay{color:var(--text)}.clbar{height:16px;border-radius:6px;background:var(--greend);overflow:hidden;margin-bottom:16px}.clbar i{display:block;height:100%;width:0;background:var(--green);transition:width .3s}
.cltell{padding:18px 20px;margin:0 0 16px}.cltell label{display:block;margin:0 0 8px;font:700 20px var(--head);color:var(--text)}.cltell textarea{width:100%;box-sizing:border-box;min-height:74px;font:17px/1.45 var(--body);resize:vertical}
.cltell .act{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:12px}
.clfilter{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:10px}.clfilter input{flex:1 1 200px;margin:0}
.clfilter button{all:unset;cursor:pointer;padding:8px 16px;border-radius:20px;border:1px solid var(--line2);color:var(--text);font:600 16px var(--body)}.clfilter button.on{background:var(--greend);border-color:var(--green)}
.cllist{max-height:52vh;overflow:auto;padding:0}
.clrow{display:grid!important;grid-template-columns:auto minmax(0,1fr) auto;gap:14px;align-items:center;padding:12px 18px;margin:0;border-top:1px solid var(--line);cursor:pointer;letter-spacing:0;text-transform:none;font:17px/1.35 var(--body);color:var(--text)}.clrow:first-child{border-top:0}
.clrow:hover{background:var(--greend)}.clrow input,.tickall input,.m input.pickm{width:22px;height:22px;margin:0;accent-color:var(--green);cursor:pointer}
.clrow b{font:600 18px var(--body);overflow-wrap:anywhere}.clrow small{display:block;font:15px/1.35 var(--body);color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.clrow .n{text-align:right;font:700 20px var(--head)}.clrow .n small{font-weight:400}
.clact{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:14px 22px;align-items:center;margin-top:12px;padding:16px 20px;background:var(--bg1)}
html.skin-native[data-surface=glass] .clact{background:#2b2569}
.clact label,.tickall{display:inline-flex;gap:10px;align-items:center;margin:0;cursor:pointer;font:16px var(--body);letter-spacing:0;text-transform:none;color:var(--text)}.clact label input{width:22px;height:22px;margin:0;accent-color:var(--green)}
.clact .btn{margin-left:auto}
.cldone{padding:18px 20px;margin-top:16px}.cldone h3{margin:0 0 6px;font:700 22px var(--head);color:var(--text)}.cldone .pg{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}.cldone .pg span{flex:1 1 220px;overflow-wrap:anywhere}.cldone .btn{font-size:15px;padding:8px 16px}
#inboxBar{display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin:0 0 10px;min-height:42px}#inboxBar .btn{font-size:15px;padding:8px 18px}
.m.haspick{position:relative;padding-left:52px!important}.m input.pickm{position:absolute;left:16px;top:16px}
.delbtn{margin:18px 0 0 10px}
@media(max-width:760px){.clact .btn{margin-left:0;width:100%;text-align:center;box-sizing:border-box}}
`;

export const CLEANUP_SCRIPT = String.raw`
/* ---- clean up (src/cleanup-view.js) ---- */
var CL={rows:[],on:{},tab:'news',find:'',acct:'',run:0,undo:[],busy:false};
function clNum(n){return Number(n||0).toLocaleString()}
function clSay(t){document.getElementById('clSay').textContent=t||''}
function clBar(part){var b=document.getElementById('clBar');b.hidden=part==null;if(part!=null)b.firstChild.style.width=Math.min(100,Math.round(part*100))+'%'}
// What went wrong, and the one thing that fixes it when it is only a missing yes.
function clTrouble(r,el){
  el.textContent=(r&&r.error)||'AIME did not answer. Is it still running?';
  if(r&&r.signin){var b=document.createElement('button');b.type='button';b.className='btn';b.style.marginLeft='12px';b.textContent='Let AIME delete: sign in to Google';b.onclick=function(){openWeb(r.signin);el.textContent='Sign in to that inbox in your browser, then come back and try again.'};el.appendChild(b)}
}
function loadCleanup(){
  api('/api/inboxes').then(function(list){
    inbAccts=ownFirst(list||[]);
    var own=inbAccts.filter(function(a){return a.kind!=='crew'}),s=document.getElementById('clAcct'),was=s.value;
    s.innerHTML=own.map(function(a){return '<option value="'+esc(a.name)+'">'+esc(a.address)+'</option>'}).join('');
    if(was) s.value=was;
    s.hidden=document.getElementById('clGo').hidden=!own.length;
    if(!own.length){noMailYet(document.getElementById('clBody'))}
    else if(!CL.rows.length&&!CL.busy) document.getElementById('clBody').innerHTML='<div class="card note">AIME reads only who wrote and the subject. Nothing changes until you say so.</div>';
  }).catch(function(){clSay('Could not read your inboxes.')});
}
// "62%, about 2 minutes left", from how it has gone so far.
function clLeft(part,since){
  var s=(Date.now()-since)/1000,left=part>0.02&&s>4?s*(1-part)/part:0;
  return Math.floor(part*100)+'%'+(!left?'':left<50?', less than a minute left':left<90?', about a minute left':', about '+Math.round(left/60)+' minutes left');
}
// One question to the mail server. A busy one gets time, and the person is told.
function clAsk(body,alive,tries){
  return amPost('/api/cleanup/scan',body).catch(function(){return {ok:false,busy:true,error:'AIME did not answer. Is it still running?'}}).then(function(r){
    if(r&&r.ok) return r;
    if(!alive()||(r&&r.signin)||!(r&&(r.busy||/timeout|rate|quota|too long/i.test(r.error)))||(tries||0)>=6) throw r||{};
    var n=15;return new Promise(function(go){(function tick(){if(!alive()||!n) return go();clSay('The mail server asked AIME to wait. Going on in '+n+' seconds.');n--;setTimeout(tick,1000)})()}).then(function(){if(!alive()) throw {stopped:true};return clAsk(body,alive,(tries||0)+1)});
  });
}
document.getElementById('clGo').onclick=function(){
  var go=this;
  if(CL.busy==='scan'){CL.run++;go.textContent='Stopping...';return}
  if(CL.busy) return;
  var run=++CL.run,by={},t0=Date.now(),total=0,done=0,alive=function(){return run===CL.run};
  CL.acct=document.getElementById('clAcct').value;CL.rows=[];CL.on={};CL.busy='scan';CL.undo=[];go.textContent='Stop, show what you have';
  var body=document.getElementById('clBody');document.getElementById('clDone').innerHTML='';
  body.innerHTML='<div class="card clwork"><b id="clPct">Opening the inbox...</b><span id="clSoFar"></span><span id="clTop"></span></div>';clSay('');clBar(0);
  var pct=document.getElementById('clPct'),so=document.getElementById('clSoFar'),top=document.getElementById('clTop');
  var add=function(x,ids){var o=by[x.addr];if(!o){o=by[x.addr]=Object.assign({},x,{ids:[],count:0})}o.ids=o.ids.concat(ids);o.count=o.ids.length;if(!o.name)o.name=x.name;if(!o.out.web&&!o.out.mail)o.out=x.out;done+=ids.length};
  var list=function(){return Object.keys(by).map(function(k){return by[k]}).sort(function(a,b){return b.count-a.count})};
  var show=function(){var l=list();clBar(done/total);pct.textContent=clLeft(done/total,t0);so.textContent=clNum(done)+' of '+clNum(total)+' messages, '+clNum(l.length)+' senders';top.textContent=l.length?'Most so far: '+l.slice(0,5).map(function(r){return (r.name||r.addr)+' '+clNum(r.count)}).join(', '):'';clSay('')};
  var end=function(why){
    CL.busy=false;clBar(null);CL.rows=list();
    if(CL.rows.length){go.textContent='Look again';clPaint();if(why&&!why.stopped)clSay('It stopped at '+clNum(done)+' of '+clNum(total)+' messages. You can work with these, or look again later.');return}
    go.textContent='Try again';body.innerHTML='<div class="card note"></div>';clTrouble(why&&why.error?why:{error:why&&why.stopped?'Stopped.':'This inbox is empty.'},body.firstChild);
  };
  // Gmail: every id first, which is quick. Then a few at a time: who sent these, and
  // what else is from them? Strike all of that off, and pick again from what is left.
  var pick=function(left){
    if(!alive()) return end({stopped:true});
    var ids=Object.keys(left);if(!ids.length) return end();
    var n=Math.min(Object.keys(by).length<30?10:22,ids.length),ask=[],at=Date.now();
    while(ask.length<n){var k=ids.splice(Math.floor(Math.random()*ids.length),1)[0];ask.push(k)}
    clAsk({account:CL.acct,ids:ask},alive).then(function(r){
      (r.rows||[]).forEach(function(x){var mine=x.ids.filter(function(i){return left[i]});mine.forEach(function(i){delete left[i]});if(mine.length)add(x,mine)});
      // A letter asked about three times with no sender to show for it is set aside.
      ask.forEach(function(i){if(left[i]&&++left[i]>3){delete left[i];done++}});
      show();
      // Just under what Google allows a minute, so it never has to say stop.
      setTimeout(function(){pick(left)},Math.max(0,(r.cost||0)*11.5-(Date.now()-at)));
    }).catch(end);
  };
  var step=function(cursor,left){
    if(!alive()) return end({stopped:true});
    clAsk({account:CL.acct,cursor:cursor},alive).then(function(r){
      if(r.ids){
        r.ids.forEach(function(i){left[i]=1});total=Object.keys(left).length;pct.textContent='Counting: '+clNum(total)+' messages';
        if(r.next) return step(r.next,left);
        t0=Date.now();return pick(left);
      }
      total=r.total||total;(r.rows||[]).forEach(function(x){add(x,x.ids)});done+=Math.max(0,r.seen-(r.rows||[]).reduce(function(s,x){return s+x.ids.length},0));show();
      if(r.next) step(r.next,left);else end();
    }).catch(end);
  };
  step('',{});
};
function clNews(r){return !!(r.out&&(r.out.web||r.out.mail))}
function clShown(){var f=CL.find.toLowerCase();return CL.rows.filter(function(r){return (CL.tab==='all'||clNews(r))&&(!f||(r.name+' '+r.addr+' '+r.subjects.join(' ')).toLowerCase().indexOf(f)>=0)})}
function clPicked(){return CL.rows.filter(function(r){return CL.on[r.addr]})}
function clPaint(){
  var news=CL.rows.filter(clNews),mail=news.reduce(function(n,r){return n+r.count},0);
  document.getElementById('clBody').innerHTML='<form class="card cltell" id="clTell"><label for="clWords">Tell AIME what to drop and what to keep</label><textarea id="clWords" maxlength="1500" placeholder="Unsubscribe from everything about AI, music deals and music sales. Keep Universal Audio, Waves and Vicious Antelope."></textarea><div class="act"><button class="btn" type="submit">Let AIME choose</button><span class="clsay" id="clHeard" role="status">You see the list before anything happens.</span></div></form>'
    +'<div class="clfilter"><button type="button" data-t="news">Newsletters '+clNum(news.length)+'</button><button type="button" data-t="all">Everyone '+clNum(CL.rows.length)+'</button><button type="button" data-t="picked">Picked</button><input id="clFind" placeholder="Find a sender" aria-label="Find a sender" maxlength="100"></div>'
    +'<div class="card cllist" id="clList"></div>'
    +'<div class="card clact"><span id="clSum"></span><label><input type="checkbox" id="clOld" checked>Move their old mail to Trash</label><label><input type="checkbox" id="clBlock" checked>If they write again, straight to Trash</label><button class="btn" type="button" id="clRun">Unsubscribe</button></div>';
  clSay(clNum(mail)+' of these messages are from '+clNum(news.length)+' newsletters.');
  var $q=function(s){return document.getElementById(s)};
  Array.prototype.forEach.call(document.querySelectorAll('.clfilter button'),function(b){b.onclick=function(){CL.tab=b.dataset.t;clList()}});
  $q('clFind').value=CL.find;$q('clFind').oninput=function(){CL.find=this.value;clList()};
  $q('clRun').onclick=clRun;
  $q('clTell').onsubmit=function(e){
    e.preventDefault();var words=$q('clWords').value.trim(),b=this.querySelector('button'),say=$q('clHeard');
    if(!words){$q('clWords').focus();return}
    b.disabled=true;say.textContent='Reading '+clNum(news.length)+' senders...';
    amPost('/api/cleanup/choose',{instruction:words,senders:news.map(function(r){return {addr:r.addr,name:r.name,subject:r.subjects[0]||''}})}).then(function(r){
      b.disabled=false;if(!r||!r.ok){say.textContent=(r&&r.error)||'Try again.';return}
      CL.on={};r.drop.forEach(function(a){CL.on[a]=true});CL.tab='picked';CL.find='';$q('clFind').value='';clList();
      say.textContent='AIME picked '+clNum(r.drop.length)+' to drop and keeps '+clNum(news.length-r.drop.length)+'. Look it over, untick any you want to keep.';
    }).catch(function(){b.disabled=false;say.textContent='AIME did not answer. Try again.'});
  };
  clList();
}
function clList(){
  var el=document.getElementById('clList');if(!el) return;
  Array.prototype.forEach.call(document.querySelectorAll('.clfilter button'),function(b){b.classList.toggle('on',b.dataset.t===CL.tab);b.setAttribute('aria-pressed',b.dataset.t===CL.tab)});
  var f=CL.find.toLowerCase(),rows=CL.tab==='picked'?clPicked().filter(function(r){return !f||(r.name+' '+r.addr).toLowerCase().indexOf(f)>=0}):clShown();
  el.innerHTML=rows.slice(0,600).map(function(r){return '<label class="clrow"><input type="checkbox" data-a="'+esc(r.addr)+'"'+(CL.on[r.addr]?' checked':'')+'><span style="min-width:0"><b>'+esc(r.name||r.addr)+'</b><small>'+esc(r.addr)+'</small><small>'+esc(r.subjects[0]||'')+'</small></span><span class="n">'+clNum(r.count)+'<small>'+esc(whenText(r.latest))+'</small></span></label>'}).join('')||'<div class="note" style="padding:18px">'+(CL.tab==='picked'?'Nobody picked yet.':'Nobody here.')+'</div>';
  Array.prototype.forEach.call(el.querySelectorAll('input'),function(i){i.onchange=function(){if(i.checked)CL.on[i.dataset.a]=true;else delete CL.on[i.dataset.a];clSum()}});
  clSum();
}
function clSum(){
  var p=clPicked(),n=p.reduce(function(s,r){return s+r.count},0),b=document.getElementById('clRun');
  document.getElementById('clSum').textContent=p.length?clNum(p.length)+' senders, '+clNum(n)+' messages':'Tick the ones you are done with.';
  b.disabled=!p.length||!!CL.busy;b.textContent=p.length?'Unsubscribe from '+clNum(p.length):'Unsubscribe';
}
// Move these to Trash, a thousand at a time. Remembers the way back.
function clTrash(acct,ids,tick){
  var undo=[],moved=0,part=function(i){
    if(i>=ids.length) return Promise.resolve({ok:true,moved:moved,undo:undo});
    return amPost('/api/cleanup/trash',{account:acct,ids:ids.slice(i,i+1000)}).then(function(r){
      if(!r||!r.ok) return Object.assign({ok:false},r||{},{moved:moved,undo:undo});
      moved+=r.moved;if(r.undo)undo.push({account:acct,undo:r.undo});if(tick)tick(moved);return part(i+1000);
    });
  };
  return part(0);
}
function clPutBack(list){
  var n=0;return list.reduce(function(p,u){return p.then(function(){return amPost('/api/cleanup/restore',u).then(function(r){if(!r||!r.ok)throw new Error((r&&r.error)||'');n+=r.moved})})},Promise.resolve()).then(function(){return n});
}
function clRun(){
  var p=clPicked();if(!p.length||CL.busy) return;
  var acct=CL.acct,old=document.getElementById('clOld').checked,block=document.getElementById('clBlock').checked,done=document.getElementById('clDone');
  var ids=old?p.reduce(function(a,r){return a.concat(r.ids)},[]):[],tally={done:0,asked:0,page:[],none:0,fail:0};
  var t1=Date.now();CL.busy='run';clSum();done.innerHTML='';clBar(0);clSay('Starting...');
  // The old mail first: if AIME may not delete yet, better to hear it before anyone is unsubscribed.
  var first=ids.length?clTrash(acct,ids,function(n){clSay('Moved '+clNum(n)+' of '+clNum(ids.length)+' to Trash. '+clLeft(n/ids.length,t1));clBar(n/ids.length)}):Promise.resolve({ok:true,moved:0,undo:[]});
  first.then(function(t){
    if(!t.ok){CL.busy=false;clBar(null);clSum();clTrouble(t,document.getElementById('clSay'));return}
    CL.undo=t.undo;var t2=Date.now();
    var i=0,n=0,next=function(){
      var r=p[i++];if(!r) return Promise.resolve();
      return amPost('/api/cleanup/unsubscribe',{account:acct,addr:r.addr,name:r.name,out:r.out,block:block}).then(function(x){if(!x||!x.ok)tally.fail++;else if(x.how==='page')tally.page.push({name:r.name||r.addr,url:x.url});else tally[x.how]++},function(){tally.fail++}).then(function(){n++;clSay('Unsubscribed from '+n+' of '+p.length+'. '+clLeft(n/p.length,t2));clBar(n/p.length);return next()});
    };
    return Promise.all([next(),next(),next(),next()]).then(function(){
      CL.busy=false;clBar(null);
      if(old){var gone={};p.forEach(function(r){gone[r.addr]=1});CL.rows=CL.rows.filter(function(r){return !gone[r.addr]})}
      CL.on={};CL.tab='news';clPaint();clSay('');clReport(p.length,t,tally,block);
    });
  }).catch(function(){CL.busy=false;clBar(null);clSum();clSay('Something stopped it part way. Look again to see where things stand.')});
}
function clReport(n,t,y,block){
  var el=document.getElementById('clDone'),lines=[];
  if(t.moved) lines.push(clNum(t.moved)+' old messages are in Trash.');
  if(y.done) lines.push(clNum(y.done)+' unsubscribed.');
  if(y.asked) lines.push(clNum(y.asked)+' were sent the letter they ask for.');
  if(y.none) lines.push(clNum(y.none)+' offer no way to unsubscribe'+(block?', so AIME throws away what they send next.':'.'));
  if(y.fail) lines.push(clNum(y.fail)+' did not go through. Look again later and pick them once more.');
  if(block) lines.push('Some take up to ten days to stop. Until then AIME puts anything new from them in Trash while it is open.');
  el.innerHTML='<div class="card cldone"><h3>Done with '+clNum(n)+' senders</h3>'+lines.map(function(l){return '<div>'+l+'</div>'}).join('')+(CL.undo.length?'<div style="margin-top:12px"><button type="button" class="btn ghost" id="clBack">Put the old messages back</button></div>':'')
    +(y.page.length?'<h3 style="margin-top:18px">'+clNum(y.page.length)+' want you to press a button on their own page</h3>'+y.page.map(function(g,i){return '<div class="pg"><span>'+esc(g.name)+'</span><button type="button" class="btn ghost" data-i="'+i+'">Open their page</button></div>'}).join(''):'')+'</div>';
  Array.prototype.forEach.call(el.querySelectorAll('[data-i]'),function(b){b.onclick=function(){openWeb(y.page[b.dataset.i].url);b.textContent='Opened'}});
  var back=document.getElementById('clBack');if(back) back.onclick=function(){back.disabled=true;back.textContent='Putting them back...';clPutBack(CL.undo).then(function(m){back.textContent=clNum(m)+' messages are back in your inbox';CL.undo=[]}).catch(function(){back.textContent='Could not put them all back. They are in Trash.'})};
  el.scrollIntoView({block:'nearest',behavior:'smooth'});
}

/* ---- Delete, in the Inbox ---- */
var PICK={};
function pickKeys(){return Object.keys(PICK)}
function inboxTicks(el){
  var bar=document.getElementById('inboxBar');
  if(!bar){bar=document.createElement('div');bar.id='inboxBar';var g=document.querySelector('#v-inbox .grid2');g.parentNode.insertBefore(bar,g)}
  var rows=el.querySelectorAll('.m[data-id]'),here={};
  Array.prototype.forEach.call(rows,function(row){
    var k=row.dataset.acct+' '+row.dataset.id;here[k]=1;row.classList.add('haspick');
    var i=document.createElement('input');i.type='checkbox';i.className='pickm';i.checked=!!PICK[k];i.setAttribute('aria-label','Pick this message');
    i.onclick=function(e){e.stopPropagation()};i.onchange=function(){if(i.checked)PICK[k]=1;else delete PICK[k];draw()};
    row.insertBefore(i,row.firstChild);
  });
  pickKeys().forEach(function(k){if(!here[k])delete PICK[k]});
  function draw(){
    var n=pickKeys().length;
    bar.innerHTML=rows.length?'<label class="tickall"><input type="checkbox"'+(n&&n===rows.length?' checked':'')+'>All '+rows.length+' shown</label>'+(n?'<button type="button" class="btn" data-d="1">Delete '+n+'</button>':'')+'<button type="button" class="btn ghost" data-c="1">Clean up newsletters</button>':'';
    if(!rows.length) return;
    bar.querySelector('input').onchange=function(){var on=this.checked;PICK={};Array.prototype.forEach.call(rows,function(r){if(on)PICK[r.dataset.acct+' '+r.dataset.id]=1;var i=r.querySelector('.pickm');if(i)i.checked=on});draw()};
    var d=bar.querySelector('[data-d]');if(d) d.onclick=function(){d.disabled=true;delMail(pickKeys())};
    bar.querySelector('[data-c]').onclick=function(){go('cleanup')};
  }
  draw();
}
// keys are "inbox id". Crew letters live only here, so those are asked about first.
function delMail(keys){
  var by={};keys.forEach(function(k){var i=k.indexOf(' ');(by[k.slice(0,i)]=by[k.slice(0,i)]||[]).push(k.slice(i+1))});
  var crew=Object.keys(by).filter(function(a){var x=inbAccount(a);return x&&x.kind==='crew'}).reduce(function(n,a){return n+by[a].length},0);
  if(crew&&!confirm(crew+' of these are letters kept only in AIME. Deleting them cannot be undone. Delete?')){loadInboxView();return}
  var undo=[],moved=0,bad=null;
  return Object.keys(by).reduce(function(p,a){return p.then(function(){return clTrash(a,by[a]).then(function(r){moved+=r.moved;undo=undo.concat(r.undo||[]);if(!r.ok)bad=r})})},Promise.resolve()).catch(function(){bad={error:'AIME did not answer. Try again.'}}).then(function(){
    PICK={};
    if(!bad&&keys.some(function(k){return k.slice(k.indexOf(' ')+1)===String(inbSel)})){inbSel='';var rd=document.getElementById('inboxRead');if(rd)rd.innerHTML='<div class="empty">Pick a message to read it here.</div>'}
    loadInboxView();
    if(bad){var rp=document.getElementById('inboxRead');rp.innerHTML='<div class="empty"></div>';clTrouble(bad,rp.firstChild);return}
    toast(undo.length?'Moved '+moved+' to Trash':'Deleted '+moved,undo.length?'Click here to undo':'',undo.length?function(){clPutBack(undo).then(function(n){toast(n+(n===1?' is':' are')+' back in your inbox','');loadInboxView()}).catch(function(){toast('Could not put that back','It is in your Trash.')})}:null);
  });
}
function deleteButton(rd,acct,id){
  var b=document.createElement('button');b.type='button';b.className='btn ghost delbtn';b.textContent='Delete';
  b.onclick=function(){b.disabled=true;delMail([acct+' '+id])};rd.appendChild(b);
}
document.addEventListener('keydown',function(e){
  if(e.key!=='Delete'||view!=='inbox'||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)&&e.target.type!=='checkbox') return;
  var k=pickKeys();if(!k.length&&inbSel&&inb) k=[inb+' '+inbSel];if(k.length){e.preventDefault();delMail(k)}
});
`;
