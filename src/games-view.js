// The Game Room: a button beside "Copy room" and a window docked at the right of the chat.
export const GAMES_SCRIPT = `
(function(){
var anchor=document.getElementById('cpybtn');if(!anchor)return;
var css=document.createElement('style');css.textContent=[
'#gr{position:fixed;right:20px;top:92px;bottom:20px;z-index:60;width:410px;max-width:calc(100vw - 40px);box-sizing:border-box;display:none;flex-direction:column;border:1px solid var(--line2);border-radius:16px;background:var(--bg1);color:var(--text);box-shadow:0 24px 70px rgba(0,0,0,.4);overflow:hidden}',
'#gr.on{display:flex}',
'#gr .bar{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line);font:700 17px var(--head);letter-spacing:.14em;text-transform:uppercase}',
'#gr .x{all:unset;cursor:pointer;width:28px;height:28px;border-radius:8px;text-align:center;font:700 18px/28px var(--head)}#gr .x:hover{background:var(--greend)}',
'#gr .body{flex:1;overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:12px}',
'#gr .tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border:1px solid var(--line);border-radius:10px}',
'#gr .tab{all:unset;cursor:pointer;text-align:center;padding:7px 0;border-radius:7px;font:700 13px var(--head);letter-spacing:.1em;text-transform:uppercase;opacity:.65}#gr .tab.on{opacity:1;background:var(--greend);box-shadow:inset 0 0 0 1px var(--line2)}',
'#gr .vs{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:stretch}#gr .vs>span{align-self:center;font:700 12px var(--head);opacity:.6}',
'#gr .seat{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;min-width:0}#gr .seat.turn{border-color:var(--green);background:var(--greend)}',
'#gr .seat select{all:unset;cursor:pointer;flex:1;min-width:0;font:700 15px var(--head)}#gr .seat option{color:#000;background:#fff}',
'#gr .mk{flex:none;font:700 18px var(--head);width:18px;text-align:center}#gr .mk.x{color:var(--green)}#gr .mk.o{color:var(--gold)}',
'#gr .mk.disc{width:14px;height:14px;border-radius:50%;font-size:0}#gr .mk.disc.x{background:var(--green)}#gr .mk.disc.o{background:var(--gold)}',
'#gr .st{text-align:center;font:600 14px var(--mono);min-height:20px}#gr .st.end{font:700 20px var(--head);letter-spacing:.08em;color:var(--green)}#gr .st.bad{color:var(--red);font-size:12px}',
'#gr .ttt{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:100%;max-width:320px;align-self:center}',
'#gr .ttt button{all:unset;aspect-ratio:1;display:flex;align-items:center;justify-content:center;border:1px solid var(--line2);border-radius:12px;font:700 54px var(--head)}#gr .ttt .X{color:var(--green)}#gr .ttt .O{color:var(--gold)}#gr .ttt .won{background:var(--hl);border-color:var(--gold)}',
'#gr .can{cursor:pointer;background:var(--greend)}',
'#gr .chk{display:grid;grid-template-columns:repeat(8,1fr);border:2px solid var(--line2);border-radius:8px;overflow:hidden;flex:none;width:100%}',
'#gr .chk button{all:unset;aspect-ratio:1;display:flex;align-items:center;justify-content:center;background:rgba(127,127,127,.07)}#gr .chk button.dk{background:rgba(127,127,127,.3)}',
'#gr .chk button.can{cursor:pointer;box-shadow:inset 0 0 0 2px var(--green)}#gr .chk button.sel{box-shadow:inset 0 0 0 3px var(--gold)}#gr .chk button.to{cursor:pointer;background:var(--greend);box-shadow:inset 0 0 0 2px var(--green)}',
'#gr .pc{width:74%;height:74%;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 16px var(--head);box-shadow:inset 0 -3px 0 rgba(0,0,0,.28),0 2px 4px rgba(0,0,0,.3)}#gr .pc.x{background:var(--green);color:var(--bg1)}#gr .pc.o{background:var(--gold);color:var(--bg1)}',
'#gr .go{all:unset;cursor:pointer;text-align:center;padding:11px 0;border-radius:10px;border:1px solid var(--line2);background:var(--greend);font:700 14px var(--head);letter-spacing:.14em;text-transform:uppercase}',
'#gr details{border-top:1px solid var(--line);padding-top:10px;font:13px var(--mono)}#gr summary{cursor:pointer;opacity:.75}#gr .form{display:flex;flex-direction:column;gap:6px;margin-top:10px}#gr .form input{font:13px var(--mono);padding:8px 10px;border-radius:8px;border:1px solid var(--line2);background:var(--bg);color:var(--text)}'
].join('');document.head.appendChild(css);
var btn=document.createElement('button');btn.className='wbtn';btn.id='gamebtn';btn.textContent='Games';btn.title='Open the Game Room';anchor.insertAdjacentElement('afterend',btn);
var box=document.createElement('div');box.id='gr';
box.innerHTML='<div class="bar"><span>🎲 Game Room</span><button class="x" id="gr-x" title="Close">×</button></div><div class="body"><div class="tabs"><button class="tab" id="gr-t-ttt">Tic-tac-toe</button><button class="tab" id="gr-t-checkers">Checkers</button></div><div class="vs"><label class="seat" id="gr-sx"><i class="mk x" id="gr-mx">X</i><select id="gr-px"></select></label><span>VS</span><label class="seat" id="gr-so"><i class="mk o" id="gr-mo">O</i><select id="gr-po"></select></label></div><div class="st" id="gr-st"></div><div id="gr-board" style="display:flex;justify-content:center"></div><button class="go" id="gr-new">New game</button><details id="gr-add"><summary>Add a model</summary><div class="form"><input id="gr-mn" placeholder="Name, e.g. qwen" autocomplete="off"><input id="gr-mu" placeholder="Address, e.g. https://…/v1" autocomplete="off"><input id="gr-mm" placeholder="Model id" autocomplete="off"><input id="gr-mk" type="password" placeholder="API key (none for a local model)" autocomplete="off"><button class="go" id="gr-madd">Add player</button><div id="gr-ms"></div></div></details></div>';
document.body.appendChild(box);
var $g=function(i){return document.getElementById(i)},names={you:'You',aime:'AIME',claude:'Claude',codex:'Codex'},seats='',game=null,kind='ttt',busy=false,failed='',path=[];
var LINES=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function send(p,body){return fetch('/api/chat/game'+p,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined}).then(function(r){return r.json()})}
function shown(){return game&&game.kind===kind?game:null}
function turn(){var g=shown();return g&&g.status==='playing'?g[g.turn]:''}
/* Checkers moves that start the way you have clicked so far. */
function matching(){var g=shown();return g?g.legal.filter(function(m){return path.every(function(s,i){return m[i]===s})}):[]}
function drawTtt(g){
  var won=[];if(g)LINES.forEach(function(l){var b=g.board;if(b[l[0]]!=='.'&&b[l[0]]===b[l[1]]&&b[l[0]]===b[l[2]])won=l});
  var h='<div class="ttt">';for(var i=0;i<9;i++){var c=g?g.board[i]:'.';h+='<button data-i="'+i+'" class="'+(c==='.'?(turn()==='you'&&!busy?'can':''):c)+(won.indexOf(i)<0?'':' won')+'">'+(c==='.'?'':c)+'</button>'}
  return h+'</div>';
}
function drawChk(g){
  var b=g?g.board:'',h='<div class="chk">',mine=turn()==='you'&&!busy,m=mine?matching():[];
  var from={},to={};m.forEach(function(p){if(path.length)to[p[path.length]]=1;else from[p[0]]=1});
  for(var i=0;i<64;i++){
    var r=Math.floor(i/8),dark=(r+i%8)%2,c=b?b[i]:(dark?(r<3?'w':r>4?'b':'.'):'.');
    var cl=(dark?'dk':'')+(from[i]?' can':'')+(to[i]?' to':'')+(path.length&&path[path.length-1]===i?' sel':'');
    h+='<button data-i="'+i+'" class="'+cl+'">'+(c==='.'?'':'<span class="pc '+(c.toLowerCase()==='b'?'x':'o')+'">'+(c===c.toUpperCase()?'★':'')+'</span>')+'</button>';
  }
  return h+'</div>';
}
function draw(){
  var g=shown(),st=$g('gr-st'),chk=kind==='checkers';
  $g('gr-t-ttt').className='tab'+(chk?'':' on');$g('gr-t-checkers').className='tab'+(chk?' on':'');
  $g('gr-mx').className='mk x'+(chk?' disc':'');$g('gr-mo').className='mk o'+(chk?' disc':'');
  $g('gr-sx').className='seat'+(g&&g.status==='playing'&&g.turn==='x'?' turn':'');$g('gr-so').className='seat'+(g&&g.status==='playing'&&g.turn==='o'?' turn':'');
  $g('gr-board').innerHTML=chk?drawChk(g):drawTtt(g);
  st.className='st'+(failed?' bad':g&&g.status!=='playing'?' end':'');
  st.textContent=failed?failed:!g?'Pick the players and press New game.':g.status==='draw'?'A draw':g.status!=='playing'?(g[g.status]==='you'?'You win! 🎉':names[g[g.status]]+' wins 🎉'):turn()==='you'?(chk&&g.legal.length&&Math.abs(g.legal[0][1]-g.legal[0][0])>9?'Your move. You must capture.':'Your move'):names[turn()]+' is thinking…';
}
function take(j){
  if(j.players&&j.players.join()!==seats){
    var x=$g('gr-px').value,y=$g('gr-po').value,o='';seats=j.players.join();
    j.players.forEach(function(p){names[p]=names[p]||p;o+='<option value="'+p+'">'+names[p]+'</option>'});
    $g('gr-px').innerHTML=o;$g('gr-po').innerHTML=o;$g('gr-px').value=j.players.indexOf(x)<0?'you':x;$g('gr-po').value=j.players.indexOf(y)<0?'aime':y;
    $g('gr-ms').innerHTML=(j.models||[]).map(function(n){return '<div>'+n+' · <a href="#" data-rm="'+n+'">remove</a></div>'}).join('');
  }
  if(j.game!==undefined){if(!game||!j.game||game.board!==j.game.board)path=[];game=j.game}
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
function open_(){send('').then(function(j){take(j);if(game&&game.status==='playing'){kind=game.kind;$g('gr-px').value=game.x;$g('gr-po').value=game.o}next()})}
btn.onclick=function(){box.classList.toggle('on');if(box.classList.contains('on')){failed='';open_()}};
$g('gr-x').onclick=function(){box.classList.remove('on')};
$g('gr-t-ttt').onclick=function(){kind='ttt';path=[];failed='';next()};
$g('gr-t-checkers').onclick=function(){kind='checkers';path=[];failed='';next()};
$g('gr-new').onclick=function(){failed='';path=[];send('/new',{kind:kind,x:$g('gr-px').value,o:$g('gr-po').value}).then(function(j){take(j);next()})};
$g('gr-board').onclick=function(e){
  var s=e.target.closest('button[data-i]');if(!s||busy||turn()!=='you')return;var i=Number(s.getAttribute('data-i'));
  if(kind==='ttt'){send('/move',{square:i}).then(function(j){take(j);next()});return}
  var go=matching().filter(function(m){return path.length&&m[path.length]===i});
  if(go.length){
    path.push(i);var done=go.filter(function(m){return m.length===path.length})[0];
    if(done){send('/move',{path:done}).then(function(j){take(j);next()});return}
  }else path=shown().legal.some(function(m){return m[0]===i})?[i]:[];
  draw();
};
$g('gr-madd').onclick=function(e){e.preventDefault();send('/model',{name:$g('gr-mn').value,url:$g('gr-mu').value,model:$g('gr-mm').value,key:$g('gr-mk').value}).then(function(j){take(j);if(j.ok){$g('gr-mn').value=$g('gr-mu').value=$g('gr-mm').value=$g('gr-mk').value='';$g('gr-add').open=false}draw()})};
$g('gr-ms').onclick=function(e){var n=e.target.getAttribute('data-rm');if(!n)return;e.preventDefault();send('/model/remove',{name:n}).then(function(j){take(j);draw()})};
})();
`;
