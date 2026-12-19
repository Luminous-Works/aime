// The sidebar folds to a strip of icons and back (the button at its top, or Ctrl+B),
// and the page notices when AIME itself has been updated and loads the new one.
// Joined into the console page by src/console.js.

export const SIDE_BUTTON = '<button type="button" class="sidebtn" id="sideBtn" aria-expanded="true" title="Fold the sidebar (Ctrl+B)"><span class="chev" aria-hidden="true">«</span><span class="word">Hide sidebar</span></button>';

export const SIDE_CSS = String.raw`
/* ---- the sidebar, folded (src/sidebar-view.js) ---- */
.app{transition:grid-template-columns .18s ease,grid-template-rows .18s ease}
nav .sidebtn,nav .sidebtn:hover{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:10px;width:100%;padding:8px 14px;border-radius:10px;font:600 15px var(--body);color:var(--dim)}
nav .sidebtn:hover{background:var(--greend);color:var(--text)}nav .sidebtn:focus-visible{outline:3px solid var(--gold);outline-offset:-3px}
.sidebtn .chev{font-size:22px;line-height:1;transition:transform .18s}
nav .nic{display:none;font:normal 22px/1 var(--body)}
html[data-side=folded] .app{grid-template-columns:78px minmax(0,1fr)!important}
html[data-side=folded] nav{padding-left:8px!important;padding-right:8px!important;overflow-x:hidden}
html[data-side=folded] nav button{position:relative;justify-content:center!important;padding:11px 0!important;min-height:44px;box-sizing:border-box}
html[data-side=folded] nav .lbl,html[data-side=folded] nav .ngrp,html[data-side=folded] nav .word,html[data-side=folded] nav .mini,html[data-side=folded] nav .signout,html[data-side=folded] nav .gear span+span,html[data-side=folded] nav .who>div,html[data-side=folded] nav button[data-v]>span:not(.badge){display:none!important}
html[data-side=folded] nav .nic{display:block}html[data-side=folded] nav .sidebtn .chev{transform:rotate(180deg)}
html[data-side=folded] nav .badge{position:absolute;top:2px;right:4px;margin:0;font-size:12px;min-width:18px;padding:0 5px}html[data-side=folded] nav .badge.zero{display:none}
html[data-side=folded] nav .who{justify-content:center;padding-left:0;padding-right:0}html[data-side=folded] nav .gear{font-size:22px!important;text-align:center}
/* show on hover: the bars wait off the screen until the mouse touches their edge */
html[data-hover=on] .app{grid-template-columns:minmax(0,1fr)!important;grid-template-rows:minmax(0,1fr)!important}
html[data-hover=on] .app>main{grid-area:1/1/2/2!important}
html[data-hover=on] .app>header{position:fixed!important;left:0;right:0;top:0;z-index:60;transform:translateY(-115%);visibility:hidden}
html[data-hover=on] .app>nav{position:fixed!important;left:0;top:0;bottom:0;width:250px;overflow-y:auto;z-index:61;transform:translateX(-115%);visibility:hidden}
html[data-hover=on][data-side=folded] .app>nav{width:78px}
html[data-hover=on] .app>header,html[data-hover=on] .app>nav{transition:transform .18s ease,visibility .18s;backdrop-filter:blur(18px);box-shadow:0 8px 30px rgba(0,0,0,.35)}
html[data-hover=on].peek-top .app>header,html[data-hover=on].peek-side .app>nav,html[data-hover=on] .app>header:focus-within,html[data-hover=on] .app>nav:focus-within{transform:none;visibility:visible}
@media(prefers-reduced-motion:reduce){.app,.sidebtn .chev{transition:none}}
`;

export const SIDE_SCRIPT = String.raw`
/* ---- the sidebar, folded (src/sidebar-view.js) ---- */
var NAV_ICONS={chat:'💬',inbox:'✉',triage:'⚑',cleanup:'✦',brief:'☀',inboxes:'@',desk:'◫',people:'☺',comms:'⇄',connectors:'⚯',mission:'◉',keys:'⚿'};
Array.prototype.forEach.call(document.querySelectorAll('nav button[data-v]'),function(b){
  var i=document.createElement('i'),l=b.querySelector('.lbl'),name=l?l.textContent:b.dataset.v;
  i.className='nic';i.setAttribute('aria-hidden','true');i.textContent=NAV_ICONS[b.dataset.v]||name.charAt(0);b.appendChild(i);b.title=name;b.setAttribute('aria-label',name);
});
$('gearBtn').title='Settings';$('gearBtn').setAttribute('aria-label','Settings');
function applySide(v){
  var f=v==='folded',b=$('sideBtn');document.documentElement.setAttribute('data-side',f?'folded':'open');
  b.setAttribute('aria-expanded',String(!f));b.title=(f?'Show':'Fold')+' the sidebar (Ctrl+B)';b.setAttribute('aria-label',f?'Show the sidebar':'Hide the sidebar');store('aimeSide',f?'folded':'open');
}
function flipSide(){applySide(document.documentElement.getAttribute('data-side')==='folded'?'open':'folded')}
applySide(stored('aimeSide','open'));$('sideBtn').onclick=flipSide;
document.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='b'){e.preventDefault();flipSide()}});

/* ---- show the bars on mouse hover (Settings > Appearance) ---- */
var HOVER_EDGE=10;
function hoverOn(){return document.documentElement.getAttribute('data-hover')==='on'}
function applyHover(on){
  var d=document.documentElement;d.setAttribute('data-hover',on?'on':'off');d.classList.remove('peek-top','peek-side');store('aimeHover',on?'on':'off');
}
document.addEventListener('mousemove',function(e){
  if(!hoverOn()) return;
  var d=document.documentElement,nav=document.querySelector('.app>nav'),top=document.querySelector('.app>header');
  // Opens at the very edge, stays while the mouse is over the bar.
  d.classList.toggle('peek-side',e.clientX<=HOVER_EDGE||(d.classList.contains('peek-side')&&nav.contains(e.target)));
  d.classList.toggle('peek-top',e.clientY<=HOVER_EDGE||(d.classList.contains('peek-top')&&top.contains(e.target)));
});
document.addEventListener('mouseleave',function(){document.documentElement.classList.remove('peek-top','peek-side')});
(function(){
  var pane=$('pane-appearance');if(!pane) return;
  var row=document.createElement('label');row.style.cssText='display:flex;align-items:center;gap:10px;margin:18px 0 4px;cursor:pointer';
  row.innerHTML='<input type="checkbox" id="hoverBars" style="width:18px;height:18px;margin:0"> <span>Hide the side and top bars until the mouse touches their edge</span>';
  pane.appendChild(row);
  var box=$('hoverBars');box.checked=stored('aimeHover','off')==='on';box.onchange=function(){applyHover(box.checked)};
  applyHover(box.checked);
})();

/* ---- AIME was updated: load it ---- */
var PAGE_ID='',toldAt=0;
function pageCheck(id){
  if(!id) return;if(!PAGE_ID){PAGE_ID=id;return}if(id===PAGE_ID) return;
  var busy=CL.busy||document.querySelector('.writemail')||($('msg')&&$('msg').value.trim());
  if(document.hidden&&!busy){location.reload();return}
  if(Date.now()-toldAt>600000){toldAt=Date.now();toast('AIME has been updated','Click here to load the new version',function(){location.reload()})}
}
`;
