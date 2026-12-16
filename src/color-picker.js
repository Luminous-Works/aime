// The colour picker: one small panel used wherever AIME asks for a colour - a
// label on the Desk, the colour of an inbox on Accounts. Drag the dot in the
// square (how strong, how bright), drag the bar (which colour), or type a hex;
// nothing changes until Save.
//
// Written as its own file and spliced into Mission Control's page string
// (src/console.js), like src/connectors-view.js. COLOR_SCRIPT is the page's own
// plain JavaScript, so it must hold no closing script tag.
//
// Colours are kept as hex. The six names older labels were saved with still
// read correctly (hexOf).

export const COLOR_CSS = String.raw`
/* ---- colour picker (src/color-picker.js) ---- */
.swatch{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 12px 0 6px;border:1px solid var(--line2);border-radius:8px;background:var(--bg);color:var(--text);font:13px var(--mono);white-space:nowrap}
.swatch i{width:24px;height:24px;border-radius:6px;border:1px solid rgba(255,255,255,.35)}
.swatch:hover,.swatch:focus-visible{border-color:var(--green)}
.lchip{all:unset;box-sizing:border-box;cursor:pointer;display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:4px 12px;border-radius:999px;font:600 13px var(--mono);letter-spacing:.02em;vertical-align:middle}
.lchip:hover{filter:brightness(1.12)}
.lchip:focus-visible{outline:2px solid var(--text);outline-offset:2px}
.labelfilter .lchip{margin:0 8px 8px 0}.labelfilter .lchip.on{outline:2px solid var(--text);outline-offset:2px}
.dot.pick{cursor:pointer;width:16px;height:16px;flex:none;border:1px solid rgba(255,255,255,.35);padding:0}
#cpick{position:fixed;z-index:9999;width:272px;box-sizing:border-box;padding:14px;border-radius:12px;border:1px solid var(--line2);background:var(--bg1);color:var(--text);box-shadow:0 24px 70px rgba(0,0,0,.55);font:13px var(--mono)}
#cpick .cpname{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;min-height:26px}
#cpick .cpsv{position:relative;height:160px;border-radius:8px;cursor:crosshair;touch-action:none}
#cpick .cphue{position:relative;height:18px;margin:14px 0;border-radius:9px;cursor:pointer;touch-action:none;background:linear-gradient(90deg,#f00,#ff0 16.66%,#0f0 33.33%,#0ff 50%,#00f 66.66%,#f0f 83.33%,#f00)}
#cpick .cpk{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;box-sizing:border-box;border:3px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #000,0 2px 6px rgba(0,0,0,.6);pointer-events:none}
#cpick .cphue .cpk{top:50%}
#cpick .cpsv:focus-visible,#cpick .cphue:focus-visible{outline:2px solid var(--text);outline-offset:3px}
#cpick .cprow{display:flex;gap:8px;align-items:center}
#cpick input{flex:1;min-width:0;width:auto;font:15px var(--mono);padding:8px 10px;text-transform:uppercase}
#cpick input.bad{border-color:var(--red)}
#cpick .btn{padding:9px 14px;font-size:13px}
#cpick .cpact{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
/* ---- the desk's add rows, and the connector cards ---- */
#v-desk .addrow{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
#v-desk .addrow input{flex:1 1 170px;width:auto;height:36px;box-sizing:border-box}
#v-desk .addrow #label-name,#v-desk .addrow #book-addr{flex-basis:220px}
#v-desk .addrow select{flex:0 0 auto;width:auto;height:36px;box-sizing:border-box}
#v-desk .addrow .btn{margin-left:auto;font-size:13px;padding:9px 18px}
#v-desk .check{display:flex;align-items:center;gap:10px;margin-top:14px;cursor:pointer}
#v-desk .check input{width:18px;height:18px;flex:none;margin:0;accent-color:var(--green)}
#v-desk .pqe{padding:10px 0}#v-desk .pq{padding:4px 0}
#connList{grid-template-columns:repeat(auto-fill,minmax(250px,1fr))}
#connList .conncard{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:16px 18px;min-width:0}
#connList .conncard b{font:600 22px/1.2 var(--head);overflow-wrap:anywhere}
#connList .conncard .acctchip{margin:0}
#connList .conncard .about{color:var(--dim);flex:1}
/* ---- one line per mailbox on Accounts: name, address, remove ---- */
#inbTabs{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;margin:0 0 18px}
#inbTabs .acctcard{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg1);min-width:0}
#inbTabs .acctcard .nm{font:600 17px var(--head);color:var(--text);white-space:nowrap}
#inbTabs .acctcard .addr{flex:1;min-width:0;max-width:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:13px var(--mono);color:var(--dim)}
.nfoot .mini{flex-wrap:nowrap}.nfoot .mini a{white-space:nowrap}
`;

export const COLOR_SCRIPT = String.raw`
/* ---- colour picker (src/color-picker.js) ---- */
var COLOR_HEX={green:'#2ecc71',gold:'#e8b84b',violet:'#8b5cf6',blue:'#3c78ff',red:'#ff4d3d',teal:'#20c4c4'};
// Any stored colour as #rrggbb. What comes out is always a hex, so it is safe in a style.
function hexOf(c){
  var v=String(c||'').trim().toLowerCase();
  if(Object.prototype.hasOwnProperty.call(COLOR_HEX,v)) return COLOR_HEX[v];
  if(v.charAt(0)!=='#') v='#'+v;
  if(/^#[0-9a-f]{3}$/.test(v)) v='#'+v[1]+v[1]+v[2]+v[2]+v[3]+v[3];
  return /^#[0-9a-f]{6}$/.test(v)?v:'';
}
// Black or white, whichever reads better on the colour (WCAG contrast).
function inkOn(hex){
  var l=[1,3,5].map(function(i){var x=parseInt(hex.substr(i,2),16)/255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4)});
  var y=.2126*l[0]+.7152*l[1]+.0722*l[2];
  return (y+.05)/.05>=1.05/(y+.05)?'#000000':'#ffffff';
}
function colorStyle(c){var h=hexOf(c)||COLOR_HEX.green;return ' style="background:'+h+';border-color:'+h+';color:'+inkOn(h)+'"'}
function dotStyle(c){return ' style="background:'+(hexOf(c)||COLOR_HEX.green)+'"'}
function hsvToHex(h,s,v){
  var f=function(n){var k=(n+h/60)%6;return Math.round(255*(v-v*s*Math.max(0,Math.min(k,4-k,1))))};
  return '#'+[f(5),f(3),f(1)].map(function(x){return (x<16?'0':'')+x.toString(16)}).join('');
}
function hexToHsv(hex){
  var r=parseInt(hex.substr(1,2),16)/255,g=parseInt(hex.substr(3,2),16)/255,b=parseInt(hex.substr(5,2),16)/255;
  var max=Math.max(r,g,b),d=max-Math.min(r,g,b),h=0;
  if(d) h=max===r?((g-b)/d)%6:(max===g?(b-r)/d+2:(r-g)/d+4);
  return {h:(h*60+360)%360,s:max?d/max:0,v:max};
}
// Open the picker beside anchor. save(hex) runs only on Save; Cancel, Escape and
// a click elsewhere leave everything as it was.
function pickColor(anchor,start,name,save){
  var old=document.getElementById('cpick');if(old&&old.shut) old.shut();
  var c=hexToHsv(hexOf(start)||COLOR_HEX.green);
  var box=document.createElement('div');box.id='cpick';
  box.setAttribute('role','dialog');box.setAttribute('aria-label','Choose a colour');
  box.innerHTML='<div class="cpname"><span>Colour</span><span class="lchip" style="cursor:default"></span></div>'
    +'<div class="cpsv" tabindex="0" role="slider" aria-label="Strength and brightness"><span class="cpk"></span></div>'
    +'<div class="cphue" tabindex="0" role="slider" aria-label="Colour" aria-valuemin="0" aria-valuemax="360"><span class="cpk"></span></div>'
    +'<div class="cprow"><label for="cphex" style="margin:0">Hex</label><input id="cphex" maxlength="7" spellcheck="false" autocomplete="off"></div>'
    +'<div class="cpact"><button type="button" class="btn ghost" data-x="no">Cancel</button><button type="button" class="btn" data-x="yes">Save</button></div>';
  document.body.appendChild(box);
  var q=function(s){return box.querySelector(s)},sv=q('.cpsv'),hue=q('.cphue'),hexIn=q('input'),chip=q('.lchip');
  chip.textContent=name||'Preview';chip.style.maxWidth='160px';
  var now=function(){return hsvToHex(c.h,c.s,c.v)};
  function draw(fromInput){
    var hex=now(),pure=hsvToHex(c.h,1,1);
    sv.style.background='linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,'+pure+')';
    var a=sv.firstChild,b=hue.firstChild;
    a.style.left=(c.s*100)+'%';a.style.top=((1-c.v)*100)+'%';a.style.background=hex;
    b.style.left=(c.h/360*100)+'%';b.style.background=pure;
    chip.style.background=hex;chip.style.color=inkOn(hex);
    sv.setAttribute('aria-valuetext',hex);hue.setAttribute('aria-valuenow',Math.round(c.h));
    if(!fromInput) hexIn.value=hex;
    hexIn.classList.remove('bad');
  }
  function drag(el,move){
    var at=function(e){var r=el.getBoundingClientRect();move(Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height)));draw()};
    el.onpointerdown=function(e){e.preventDefault();el.focus();el.setPointerCapture(e.pointerId);at(e);el.onpointermove=at};
    el.onpointerup=el.onpointercancel=function(){el.onpointermove=null};
  }
  drag(sv,function(x,y){c.s=x;c.v=1-y});
  drag(hue,function(x){c.h=x*360});
  var clamp=function(n){return Math.max(0,Math.min(1,n))};
  sv.onkeydown=function(e){var d=e.shiftKey?.1:.02;
    if(e.key==='ArrowLeft')c.s=clamp(c.s-d);else if(e.key==='ArrowRight')c.s=clamp(c.s+d);else if(e.key==='ArrowUp')c.v=clamp(c.v+d);else if(e.key==='ArrowDown')c.v=clamp(c.v-d);else return;
    e.preventDefault();draw()};
  hue.onkeydown=function(e){var d=e.shiftKey?20:3;
    if(e.key==='ArrowLeft'||e.key==='ArrowDown')c.h=Math.max(0,c.h-d);else if(e.key==='ArrowRight'||e.key==='ArrowUp')c.h=Math.min(360,c.h+d);else return;
    e.preventDefault();draw()};
  hexIn.oninput=function(){var h=hexOf(hexIn.value);if(h&&hexIn.value.trim()){c=hexToHsv(h);draw(true)}else hexIn.classList.add('bad')};
  function shut(){document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',keys,true);window.removeEventListener('resize',shut);if(box.parentNode)box.parentNode.removeChild(box);if(anchor.isConnected&&anchor.focus)anchor.focus()}
  function done(){if(hexIn.classList.contains('bad')){hexIn.focus();return}var hex=now();shut();save(hex)}
  function outside(e){if(!box.contains(e.target)) shut()}
  function keys(e){if(e.key==='Escape'){e.preventDefault();e.stopPropagation();shut()}else if(e.key==='Enter'&&box.contains(e.target)&&e.target.tagName!=='BUTTON'){e.preventDefault();done()}}
  box.shut=shut;
  q('[data-x=no]').onclick=shut;q('[data-x=yes]').onclick=done;
  document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',keys,true);window.addEventListener('resize',shut);
  draw();
  var r=anchor.getBoundingClientRect(),w=box.offsetWidth,h=box.offsetHeight;
  box.style.left=Math.max(8,Math.min(r.left,window.innerWidth-w-8))+'px';
  box.style.top=Math.max(8,(r.bottom+8+h<=window.innerHeight?r.bottom+8:r.top-h-8))+'px';
  sv.focus();
}
// A button that shows a colour and opens the picker. Its colour is data-color.
function setSwatch(b,hex){b.dataset.color=hex;b.querySelector('i').style.background=hex;b.querySelector('span').textContent=hex}
function bindSwatch(id,nameId){
  var b=document.getElementById(id);if(!b) return;
  setSwatch(b,hexOf(b.dataset.color)||COLOR_HEX.green);
  b.onclick=function(){var n=nameId&&document.getElementById(nameId);pickColor(b,b.dataset.color,n&&n.value.trim(),function(hex){setSwatch(b,hex)})};
}
`;

// The button itself, as it sits in a form.
export const colorButton = (id) =>
  `<button type="button" class="swatch" id="${id}" data-color="#2ecc71" title="Choose a colour"><i></i><span>#2ecc71</span></button>`;
