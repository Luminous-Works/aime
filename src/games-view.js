// The Game Room panel: a button beside "Copy room" and a board floating over the chat.
export const GAMES_SCRIPT = `
(function(){
var anchor=document.getElementById('cpybtn');if(!anchor)return;
var css=document.createElement('style');css.textContent='#gr{position:fixed;right:24px;top:110px;max-height:calc(100vh - 220px);overflow:auto;z-index:60;width:270px;box-sizing:border-box;padding:14px;border:1px solid var(--line2);border-radius:12px;background:var(--bg1);color:var(--text);box-shadow:0 12px 40px rgba(0,0,0,.45);display:none}#gr.on{display:block}#gr h3{margin:0 0 10px;font:700 15px var(--head);letter-spacing:.1em;text-transform:uppercase;display:flex;justify-content:space-between}#gr .row{display:flex;gap:8px;align-items:center;margin-bottom:8px}#gr select{flex:1}#gr .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0}#gr .sq{all:unset;aspect-ratio:1;display:flex;align-items:center;justify-content:center;border:1px solid var(--line2);border-radius:8px;font:700 36px var(--head);cursor:default}#gr .sq.can{cursor:pointer;background:var(--greend)}#gr .sq.O{color:var(--gold)}#gr .sq.X{color:var(--green)}#gr .st{font:13px var(--mono);min-height:34px}';document.head.appendChild(css);
var btn=document.createElement('button');btn.className='wbtn';btn.id='gamebtn';btn.textContent='Games';btn.title='Open the Game Room';anchor.insertAdjacentElement('afterend',btn);
var box=document.createElement('div');box.id='gr';
box.innerHTML='<h3><span>Game Room</span><button class="wbtn" id="gr-x" title="Close">×</button></h3><div class="row"><span>X</span><select id="gr-px"></select><span>O</span><select id="gr-po"></select></div><div class="row"><button class="wbtn" id="gr-new" style="flex:1">New game</button></div><div class="grid" id="gr-grid"></div><div class="st" id="gr-st"></div><details id="gr-add"><summary style="cursor:pointer;font:13px var(--mono)">Add a model</summary><div style="display:flex;flex-direction:column;gap:6px;margin-top:8px"><input id="gr-mn" placeholder="Name, e.g. qwen" autocomplete="off"><input id="gr-mu" placeholder="Address, e.g. https://…/v1" autocomplete="off"><input id="gr-mm" placeholder="Model id" autocomplete="off"><input id="gr-mk" type="password" placeholder="API key (none for a local model)" autocomplete="off"><button class="wbtn" id="gr-madd">Add player</button><div id="gr-ms" style="font:13px var(--mono)"></div></div></details>';
document.body.appendChild(box);
var $g=function(i){return document.getElementById(i)},names={you:'You',aime:'AIME',claude:'Claude',codex:'Codex'},seats='',game=null,busy=false,failed='';
function send(path,body){return fetch('/api/chat/game'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined}).then(function(r){return r.json()})}
function turn(){return game&&game.status==='playing'?(game.board.split('.').length-1)%2?game.x:game.o:''}
function draw(){
  var g=game,h='';
  for(var i=0;i<9;i++){var c=g?g.board[i]:'.';h+='<button class="sq '+(c==='.'?(turn()==='you'&&!busy?'can':''):c)+'" data-i="'+i+'">'+(c==='.'?'':c)+'</button>'}
  $g('gr-grid').innerHTML=h;
  $g('gr-st').textContent=failed?failed+' Press New game, or close and reopen to try again.':!g?'Pick the players and press New game.':g.status==='draw'?'A draw.':g.status!=='playing'?names[g.status==='x'?g.x:g.o]+(g[g.status]==='you'?' win!':' wins!'):turn()==='you'?'Your move.':names[turn()]+' is thinking…';
}
function take(j){
  if(j.players&&j.players.join()!==seats){
    var x=$g('gr-px').value,y=$g('gr-po').value,o='';seats=j.players.join();
    j.players.forEach(function(p){names[p]=names[p]||p;o+='<option value="'+p+'">'+names[p]+'</option>'});
    $g('gr-px').innerHTML=o;$g('gr-po').innerHTML=o;$g('gr-px').value=j.players.indexOf(x)<0?'you':x;$g('gr-po').value=j.players.indexOf(y)<0?'aime':y;
    $g('gr-ms').innerHTML=(j.models||[]).map(function(n){return '<div>'+n+' <a href="#" data-rm="'+n+'">remove</a></div>'}).join('');
  }
  if(j.game!==undefined)game=j.game;
  failed=j.ok===false?(j.error||'Something went wrong.'):'';
}
/* The open window asks for each computer move, a moment apart so you can follow. */
function next(){
  draw();
  if(busy||failed||!box.classList.contains('on'))return;
  var t=turn();if(!t||t==='you')return;
  busy=true;
  setTimeout(function(){send('/step',{}).then(take,function(){failed='No answer from AIME.'}).then(function(){busy=false;next()})},700);
}
btn.onclick=function(){box.classList.toggle('on');if(box.classList.contains('on')){failed='';send('').then(function(j){take(j);next()})}};
$g('gr-x').onclick=function(){box.classList.remove('on')};
$g('gr-new').onclick=function(){failed='';send('/new',{x:$g('gr-px').value,o:$g('gr-po').value}).then(function(j){take(j);next()})};
$g('gr-madd').onclick=function(){send('/model',{name:$g('gr-mn').value,url:$g('gr-mu').value,model:$g('gr-mm').value,key:$g('gr-mk').value}).then(function(j){take(j);if(j.ok){$g('gr-mn').value=$g('gr-mu').value=$g('gr-mm').value=$g('gr-mk').value='';$g('gr-add').open=false}draw()})};
$g('gr-ms').onclick=function(e){var n=e.target.getAttribute('data-rm');if(!n)return;e.preventDefault();send('/model/remove',{name:n}).then(function(j){take(j);draw()})};
$g('gr-grid').onclick=function(e){var s=e.target.closest('.sq.can');if(!s||busy)return;send('/move',{square:Number(s.getAttribute('data-i'))}).then(function(j){take(j);next()})};
})();
`;
