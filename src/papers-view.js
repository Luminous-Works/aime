// The paper themes: AIME as a good address book. Printed paper, a drawing growing
// out of the corner (src/paper-art.js), and inks that can be read: every one keeps
// at least 4.5:1 on its paper and on its cards (test/papers.test.mjs).
//
// A paper is the Native skin with html[data-paper]. Joined into the console page by
// src/console.js; PAPERS_SCRIPT is plain browser JavaScript.

export const PAPERS = {
  roses: { name: "Roses", dark: false, paper: "#f7eedb", sheet: "#fffaf0", text: "#33181a", dim: "#5b3f3c", muted: "#6b514c", accent: "#9c1528", btn: "#a8182c", ink: "#ffffff", gold: "#7d5200", red: "#a8182c", blue: "#6b3350", line: "110,40,40", field: "#fffdf8", band: "#9c1528" },
  gale: { name: "Gale", dark: true, paper: "#22303b", sheet: "#26343f", text: "#f4f8fa", dim: "#d3dee5", muted: "#bccad3", accent: "#b5d6ea", btn: "#b5d6ea", ink: "#13222d", gold: "#ecd39a", red: "#ffb3aa", blue: "#a9c9ea", line: "200,220,232", field: "#192530", band: "#8ba3b2" },
  daffodil: { name: "Daffodil", dark: false, paper: "#fcf5cf", sheet: "#fffef3", text: "#2e290f", dim: "#524a20", muted: "#61582a", accent: "#665000", btn: "#f6cc2c", ink: "#2e290f", gold: "#665000", red: "#a82a12", blue: "#3f6320", line: "130,105,10", field: "#fffffa", band: "#f2c21c" },
  tangerine: { name: "Tuscan Tangerine", dark: false, paper: "#fceedb", sheet: "#fffaf2", text: "#3a1c0a", dim: "#613d27", muted: "#6e4a33", accent: "#9c3900", btn: "#f5851f", ink: "#2a1101", gold: "#7d4f00", red: "#a82a12", blue: "#46651f", line: "150,80,20", field: "#fffdf9", band: "#f5851f" },
  doctorbird: { name: "Doctor Bird", dark: false, paper: "#fff8e4", sheet: "#fffdf6", text: "#211a14", dim: "#4c4338", muted: "#5b5145", accent: "#a81212", btn: "#ba1515", ink: "#ffffff", gold: "#7a4d00", red: "#a81212", blue: "#00688c", line: "120,60,10", field: "#ffffff", band: "linear-gradient(90deg,#ba1515 0 20%,#f9a10f 20% 40%,#f8da00 40% 60%,#70d321 60% 80%,#02a7dd 80%)" },
};
const FACE = '"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif', SERIF = '"Crimson Text",Georgia,"Times New Roman",serif';
const P = "html[data-paper]";
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16)).join(",");
/** How much of the drawing a card lets through, and the loose paper behind words. */
export const CARD = 0.94, PAGE = 0.12;
/** Glass: how much of a card is its own sheet. The rest lets the drawing and its blur through; kept high enough that every ink still reads (test/papers.test.mjs). */
export const GLASS = 0.84;
// A linen weave, faint, so the paper is paper and not a flat colour.
const weave = (line) => `repeating-linear-gradient(0deg,rgba(${line},.035) 0 1px,transparent 1px 4px),repeating-linear-gradient(90deg,rgba(${line},.03) 0 1px,transparent 1px 5px)`;

const vars = ([id, t]) => {
  const me = `html[data-paper=${id}]`;
  return `${me}[data-material=glass]{--card:rgba(${rgb(t.sheet)},${GLASS})}
${me}{color-scheme:${t.dark ? "dark" : "light"}!important;--bg:${t.paper};--bg1:${t.sheet};--bg2:rgba(${t.line},.07);--line:rgba(${t.line},.2);--line2:rgba(${t.line},.42);--green:${t.accent};--greend:rgba(${t.line},.13);--gold:${t.gold};--goldd:rgba(${t.line},.1);--violet:${t.blue};--red:${t.red};--blue:${t.blue};--text:${t.text};--dim:${t.dim};--muted:${t.muted};--glow:transparent;--hl:rgba(${t.line},.14);--hlb:${t.text};--field:${t.field};--track:rgba(${t.line},.45);--trackb:transparent;--btn:${t.btn};--ink:${t.ink};--card:rgba(${rgb(t.sheet)},${CARD});--loose:rgba(${rgb(t.paper)},${PAGE});--pap:${t.paper};--mono:Twemoji Country Flags,${FACE};--body:Twemoji Country Flags,${FACE};--head:Twemoji Country Flags,${SERIF}}
${me} .desktopbg{background:${id === "doctorbird" ? `url(/art/doctorbird.webp) right 0 bottom 0/auto min(92vh,960px) no-repeat,${weave(t.line)},${t.paper}` : id === "gale" ? `url(/art/gale.svg) center bottom/cover no-repeat,${t.paper}` : `url(/art/${id}.svg) right -10px bottom -10px/auto min(86vh,900px) no-repeat,url(/art/${id}-left.svg) left 0 bottom 0/auto min(52vh,520px) no-repeat,${weave(t.line)},${t.paper}`}}
${me} header:after{content:"";position:absolute;left:0;right:0;bottom:0;height:4px;background:${t.band}}
.sw-${id}{background:${id === "doctorbird" ? `url(/art/doctorbird.webp) right bottom/auto 118% no-repeat,${t.paper}` : id === "gale" ? `url(/art/gale.svg) center/cover` : `url(/art/${id}.svg) right bottom/auto 128% no-repeat,${t.paper}`};border:1px solid rgba(${t.line},.4)}.sw-${id}:before{display:none}`;
};

export const PAPERS_CSS = `
/* ---- paper themes (src/papers-view.js) ---- */
${Object.entries(PAPERS).map(vars).join("\n")}
.papers{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))!important;margin-bottom:18px}.papers .sw{height:84px!important}.papers button{font:600 16px var(--body)!important;color:var(--text)!important}
${P} body{background:var(--pap)}${P} body:before{display:none}
${P} .app{gap:12px;padding:12px;box-sizing:border-box}
${P} header{position:relative;overflow:hidden}
${P} header,${P} nav{background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:0 8px 26px rgba(40,20,0,.1);backdrop-filter:none;-webkit-backdrop-filter:none}
${P} nav{overflow:auto}${P} main{background:var(--loose);border:1px solid var(--line);border-radius:14px;padding:22px 24px;box-shadow:none}
${P} .card,${P} .mail,${P} .read,${P} .tile,${P} .briefband,${P} .acctcard,${P} .crew,${P} .wire,${P} main>.card,${P} #remPop,${P} #alertToast,${P} .clact{background:var(--card)!important;border:1px solid var(--line);border-radius:12px;box-shadow:0 3px 14px rgba(40,20,0,.07);backdrop-filter:none;-webkit-backdrop-filter:none}
${P} #remPop,${P} #alertToast{background:var(--bg1)!important;box-shadow:0 20px 60px rgba(40,20,0,.28)}${P} #alertToast{border-left:5px solid var(--btn)}
${P} #themeSeg button.off{opacity:.5;cursor:not-allowed}
${P} .tile:before{display:none}${P} .read{max-height:68vh}
${P} .logo{font:600 27px var(--head);letter-spacing:.01em;color:var(--text);text-shadow:none}${P} .logo i{color:var(--green)}
${P} .tag,${P} .live,${P} .clock{letter-spacing:.01em;text-transform:none;color:var(--dim)}
${P} nav button{letter-spacing:0;text-transform:none;font:600 17px var(--body);color:var(--dim);padding:10px 14px;border-radius:10px}
${P} nav button:hover{color:var(--text)}${P} nav button.on{color:var(--text);background:var(--greend);border-color:transparent;box-shadow:inset 4px 0 0 var(--btn)}
${P} .ngrp{letter-spacing:.01em;text-transform:none;font:600 15px var(--body);color:var(--muted)}
${P} .who .nm{font-size:15px}${P} .who .sub2,${P} .nfoot .mini{font-size:13px}${P} .nfoot .signout,${P} .nfoot .gear{font-size:15px;color:var(--dim)}
${P} h2,${P} .deskhead h2{font:600 31px/1.15 var(--head);letter-spacing:0;text-transform:none;color:var(--text);text-shadow:0 0 12px var(--pap),0 0 12px var(--pap)}${P} .card h2{font-size:25px;text-shadow:none}
${P} .deskhead .sub,${P} .lead,${P} .note{font:16px/1.5 var(--body)!important;color:var(--dim)!important}${P} .deskhead .sub,${P} .clsay{text-shadow:0 0 8px var(--pap),0 0 8px var(--pap)}
${P} .deskhead .metaline{font-size:15px;color:var(--dim)}${P} .deskhead{border-bottom-color:var(--line2)}
${P} label{letter-spacing:0;text-transform:none;font:600 15px var(--body);color:var(--text)}
${P} .tile .k,${P} .briefband .k,${P} th,${P} .sendergrp{letter-spacing:0;text-transform:none;font-size:15px;color:var(--dim)}${P} .sendergrp{background:var(--bg1)}
${P} .briefband .n,${P} .tile .n{font-family:var(--head);color:var(--text)!important}
${P} .btn:not(.ghost):not(.red):not(.gold){background:var(--btn)!important;border-color:var(--btn)!important;color:var(--ink)!important}
${P} .btn.gold{background:var(--btn);border-color:var(--btn);color:var(--ink)}
${P} .btn{letter-spacing:0;text-transform:none;font:700 16px var(--body);border-radius:9px}${P} .btn.ghost{background:var(--bg1);color:var(--text);border-color:var(--line2)}${P} .btn.red{color:var(--red);border-color:var(--red);background:var(--bg1)}
${P} .acct button:not(.factdel){font-size:15px;padding:6px 14px;color:var(--dim);background:var(--card)}${P} .acct button.on:not(.factdel){background:var(--btn)!important;border-color:var(--btn);color:var(--ink)}${P} .acct button.on .addr,${P} .acct button.on .nm{color:var(--ink)!important;background:none}${P} .acct .addr{font-size:14px;color:var(--muted)}
${P} .clfilter button{background:var(--card)}${P} .clfilter button.on{background:var(--btn);color:var(--ink);border-color:var(--btn)}
${P} .read h3{font:600 27px/1.25 var(--head);letter-spacing:0;color:var(--text)}${P} .read .meta{font-size:15px}${P} .read .body,${P} .read .lb,${P} .read .empty{font:17px/1.6 var(--body);color:var(--text)}
${P} .rank,${P} .cstate{letter-spacing:0;text-transform:none}
${P} input::placeholder,${P} textarea::placeholder{color:var(--muted);opacity:1}${P} select option,${P} select optgroup{background:var(--bg1);color:var(--text)}
${P} .setwin,${P} #connBox,${P} #cpick,${P} .menu,${P} .dlgwin{background:var(--bg1);color:var(--text);border-color:var(--line2)}${P} .setwin .side{background:var(--bg2)}
${P} .setwin h3,${P} .setwin .side .st{font-family:var(--head);font-size:26px;letter-spacing:0;text-transform:none}${P} .setwin .lead,${P} .setwin .side button,${P} .seg button,${P} .rrow .rk b{font-size:16px!important}${P} .rrow .rk span{font-size:15px;color:var(--dim)}
${P} .win.skin-native{background:none;border:0;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;color:var(--text)}
${P} .skin-native .tb,${P} .skin-native .menubar,${P} .skin-native .buddy h4,${P} .skin-native .buddy .you,${P} .skin-native .tray,${P} .skin-native .status{background:none;letter-spacing:0;text-transform:none;color:var(--text)}
${P} .skin-native .tb{font:600 27px var(--head)}${P} .skin-native .sunk,${P} .skin-native .log,${P} .skin-native .buddy{background:var(--card);border-color:var(--line)}${P} .skin-native .sunk .log,${P} .skin-native .sunk .buddy{background:none}
${P} .skin-native .log,${P} .skin-native .log .l{color:var(--text)}${P} .crew .nm,${P} .log .who,${P} .buddy .bd span,${P} td.nm{color:var(--green)!important;letter-spacing:0}
${P} .skin-native .log .l.sys,${P} .skin-native .log .l .ts,${P} .skin-native .buddy .grp,${P} .skin-native .status{color:var(--muted)}
${P} .buddy .bd{opacity:1;color:var(--dim)}${P} .buddy .bd:not(.on) *{opacity:1;color:var(--muted)!important}
${P} .skin-native .wbtn,${P} .skin-native select,${P} .skin-native input{background:var(--field);color:var(--text);border-color:var(--line2);letter-spacing:0;text-transform:none}${P} .skin-native .wbtn{font:600 15px var(--body)}
`;

/** Kept working for anyone who already picked it, but not offered until its drawing is redone. */
const HIDDEN = new Set([]);
export const PAPERS_PICKER = '<label>Themes</label><div class="skingrid papers">' + Object.entries(PAPERS).filter(([id]) => !HIDDEN.has(id)).map(([id, t]) => `<button data-skin="${id}"><span class="sw sw-${id}"></span>${t.name}</button>`).join("") + '</div><label>Classics</label>';

// Runs before the page's own applyTheme and applySurface do, and has the last word
// on what they set: a paper brings its own light or dark.
export const PAPERS_SCRIPT = String.raw`
/* ---- themes (src/papers-view.js) ---- */
var PAPERS=${JSON.stringify(Object.fromEntries(Object.entries(PAPERS).map(([id, t]) => [id, t.dark ? "dark" : "light"])))},PAPER='';
var PAPER_NAMES=${JSON.stringify(Object.fromEntries(Object.entries(PAPERS).map(([id, t]) => [id, t.name])))};
function lookStored(){try{return localStorage.getItem('aimeSurface')||'glass'}catch(e){return 'glass'}}
function paperKeep(){
  var r=document.documentElement;
  if(!PAPER){r.removeAttribute('data-paper');r.removeAttribute('data-material');syncLook();return}
  r.setAttribute('data-paper',PAPER);r.setAttribute('data-surface','paper');r.setAttribute('data-material',lookStored());r.setAttribute('data-theme',PAPERS[PAPER]);r.style.colorScheme=PAPERS[PAPER];
  syncLook();
}
// Day, Night, Glass and Opaque are not themes: they never put the chosen theme away.
// A theme has one mood for now, so the other mood button says so instead of quietly
// swapping the theme for another.
function syncLook(){
  var r=document.documentElement,mood=r.getAttribute('data-theme')||'dark';
  Array.prototype.forEach.call(document.querySelectorAll('#themeSeg button'),function(b){
    var other=!!PAPER&&b.dataset.t!=='system'&&b.dataset.t!==PAPERS[PAPER];
    b.classList.toggle('off',other);b.setAttribute('aria-disabled',other?'true':'false');
    b.title=other?PAPER_NAMES[PAPER]+' has no '+(b.dataset.t==='dark'?'Night':'Day')+' yet':'';
    if(PAPER&&b.dataset.t!=='system')b.classList.toggle('on',b.dataset.t===PAPERS[PAPER]);
  });
  Array.prototype.forEach.call(document.querySelectorAll('#skinGrid button[data-look]'),function(b){
    b.classList.toggle('on',!PAPER&&document.documentElement.classList.contains('skin-native')&&b.dataset.look===mood);
  });
  var now=document.getElementById('themeNow');
  if(now&&PAPER)now.textContent=PAPER_NAMES[PAPER]+' · '+(PAPERS[PAPER]==='dark'?'Night':'Day');
}
function moodClick(t){
  if(PAPER&&t!=='system'&&t!==PAPERS[PAPER]){
    var n=document.getElementById('themeNow');
    if(n)n.textContent=PAPER_NAMES[PAPER]+' has no '+(t==='dark'?'Night':'Day')+' yet';
    setTimeout(syncLook,2600);return;
  }
  applyTheme(t);
}
`;
