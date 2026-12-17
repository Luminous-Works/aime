// Settings > AIME brain: sign in with the account made on the AIME website and the app
// turns on the hosted brain by itself. No key is ever shown or typed. Joined in by
// src/console.js. The password goes to the AIME site once and is not kept here.
export const BRAIN_TAB = '<button data-p="brain">AIME brain</button>';
export const BRAIN_PANE = '<div class="setpane" id="pane-brain"><h3>AIME brain</h3>' +
  '<p class="lead">This is what lets AIME sort your mail and suggest replies. It comes with your $10 plan.</p>' +
  '<div class="rows"><div class="rrow"><div class="rk"><b>Status</b><span id="brNote">Checking...</span></div><div class="rv" id="brNow"></div></div></div>' +
  '<div id="brForm"><label>Email you used on the AIME website</label><input id="brEmail" type="email" autocomplete="username" spellcheck="false">' +
  '<label style="margin-top:10px">Password</label><input id="brPass" type="password" autocomplete="current-password">' +
  '<div style="margin-top:14px"><button class="wbtn" id="brGo">Turn on the brain</button> <span id="brMsg" class="note"></span></div></div></div>';
export const BRAIN_SCRIPT = `
(function(){
var SITE='https://aime-site-bxe.pages.dev';
function msg(t,bad){var m=document.getElementById('brMsg');if(m){m.textContent=t;m.style.color=bad?'#d9534f':''}}
function status(){
  api('/api/settings').then(function(j){
    var on=!!(j&&j.llm_url&&j.llm_key_set);
    var n=document.getElementById('brNow'),t=document.getElementById('brNote');
    if(n)n.textContent=on?'On':'Off';
    if(t)t.textContent=on?'AIME is thinking with its brain. You can sign in again to refresh it.':'Not turned on yet. Sign in below and it takes a few seconds.';
  }).catch(function(){});
}
var go=document.getElementById('brGo');
if(go)go.onclick=function(){
  var email=document.getElementById('brEmail').value.trim(),pw=document.getElementById('brPass').value;
  if(!email||!pw){msg('Type your email and password.',true);return}
  go.disabled=true;msg('Signing in...');
  fetch(SITE+'/api/desktop-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:email,password:pw})})
   .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})})
   .then(function(o){
     if(!o.ok||!o.j.key)throw new Error(o.j.error||'That did not work.');
     return api('/api/settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({provider:'aime',llm_url:SITE+'/api/brain',llm_model:'aime-brain',llm_key:o.j.key})});
   })
   .then(function(r){if(!r||!r.ok)throw new Error((r&&r.error)||'Not saved.');document.getElementById('brPass').value='';msg('The brain is on.');status()})
   .catch(function(e){msg(e.message||'That did not work.',true)})
   .then(function(){go.disabled=false});
};
var tab=document.querySelector('[data-p="brain"]');if(tab)tab.addEventListener('click',status);
})();
`;
