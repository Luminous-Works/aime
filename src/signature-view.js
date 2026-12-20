// Signatures in Mission Control: a card on Accounts to write them, and the
// sender's one filled into a new letter, where it can be edited before sending.
// Plain page script, added after the others in src/console.js.

export const SIGNATURE_SCRIPT = String.raw`
/* ---- a signature for each mailbox (src/signature-view.js) ---- */
var SIGS={};
function sigLoad(){return api('/api/inboxes/signatures').then(function(r){SIGS=(r&&r.signatures)||{};return SIGS}).catch(function(){return SIGS})}
function sigCard(){
  var view=document.getElementById('v-inboxes');
  if(!view) return;
  var card=document.getElementById('sigCard');
  if(!card){
    card=document.createElement('div');card.id='sigCard';card.className='card addmail';
    card.innerHTML='<h2>Signatures</h2><p class="sub">One for each mailbox. It appears under new letters and drafts, where you can change it.</p>'
      +'<label for="sig-from">Mailbox</label><select id="sig-from"></select><label for="sig-body">Signature</label><textarea id="sig-body" rows="5" maxlength="2000" style="width:100%;box-sizing:border-box;font:16px var(--body);padding:10px 12px"></textarea>'
      +'<div class="act"><button class="btn" type="button" id="sig-save">Save signature</button><span id="sig-say" role="status"></span></div>';
    var form=document.getElementById('addMail');
    if(form) form.parentNode.insertBefore(card,form.nextSibling); else view.appendChild(card);
    var sel=card.querySelector('#sig-from'),box=card.querySelector('#sig-body'),say=card.querySelector('#sig-say');
    sel.onchange=function(){box.value=SIGS[sel.value]||'';say.textContent=''};
    card.querySelector('#sig-save').onclick=function(){
      if(!sel.value) return;
      amPost('/api/inboxes/signatures',{name:sel.value,body:box.value}).then(function(r){
        if(!r||!r.ok){say.textContent='Not saved. '+((r&&r.error)||'');return}
        SIGS[r.account]=r.signature;box.value=r.signature;say.textContent='Saved.';
      }).catch(function(){say.textContent='Not saved. Is AIME still running?'});
    };
  }
  Promise.all([api('/api/inboxes'),sigLoad()]).then(function(x){
    var own=(x[0]||[]).filter(function(a){return a.kind!=='crew'}),sel=card.querySelector('#sig-from'),was=sel.value;
    card.style.display=own.length?'':'none';
    if(document.activeElement===card.querySelector('#sig-body')) return;
    sel.innerHTML=own.map(function(a){return '<option value="'+esc(a.name)+'">'+esc(a.address)+'</option>'}).join('');
    if(was) sel.value=was;
    card.querySelector('#sig-body').value=SIGS[sel.value]||'';
  }).catch(function(){});
}
var sigInboxes=loadInboxes;
loadInboxes=function(){sigInboxes.apply(this,arguments);sigCard()};
var sigWrite=writeMail;
writeMail=function(rd){
  sigWrite.apply(this,arguments);
  var f=rd.querySelector('.writemail');if(!f) return;
  var from=f.querySelector('.wf'),box=f.querySelector('.wb'),put='';
  function fill(){
    var sig=SIGS[from.value]?'\n\n'+SIGS[from.value]:'',text=box.value;
    if(put&&text.slice(-put.length)===put) text=text.slice(0,-put.length); else if(put) return;
    box.value=text+sig;put=sig;
    if(!text) box.setSelectionRange(0,0);
  }
  // A letter holding only the signature is empty: it is not sent, and Discard does not ask.
  f.written=function(){
    var text=box.value;
    if(put&&text.slice(-put.length)===put) text=text.slice(0,-put.length);
    return text.trim()===put.trim()?'':text.trim();
  };
  sigLoad().then(fill);
  from.addEventListener('change',fill);
};
sigLoad();
`;
