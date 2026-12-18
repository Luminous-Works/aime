// The glass look, and the mail rows every look shares. Spliced into Mission
// Control's page string (src/console.js) as the last of its styles.
//
// Glass needs something behind it, or it is only grey: here, an evening sky over
// hills, painted below. Every sheet is tinted dark enough that white text on it
// keeps at least 4.5:1 over the brightest part of that sky (test/glass.test.mjs).
// It belongs to the Native skin; the retro skins are opaque on purpose.

const G = "html.skin-native[data-surface=glass]";

const sky = (stops, stars) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice"><defs><linearGradient id="s" x1="0" y1="0" x2=".25" y2="1">' +
  stops.sky.map(([at, c]) => `<stop offset="${at}" stop-color="${c}"/>`).join("") +
  '</linearGradient><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="46"/></filter></defs><rect width="1600" height="900" fill="url(#s)"/>' +
  stars +
  `<g filter="url(#b)"><ellipse cx="1240" cy="610" rx="420" ry="80" fill="${stops.glow}" opacity=".75"/><ellipse cx="330" cy="300" rx="380" ry="44" fill="${stops.cloud}" opacity=".55"/><ellipse cx="1080" cy="210" rx="460" ry="40" fill="${stops.cloud}" opacity=".45"/><ellipse cx="620" cy="480" rx="520" ry="46" fill="${stops.cloud}" opacity=".4"/></g>` +
  `<path d="M0 700C130 640 210 690 330 630S560 560 690 640s210 10 330-50 230 0 330 50 170-20 250-50v310H0Z" fill="${stops.hills[0]}"/>` +
  `<path d="M0 770c150-60 260 10 420-40s240-70 400 0 300-40 460-10 220-30 320-40v220H0Z" fill="${stops.hills[1]}"/>` +
  `<path d="M0 840c220-50 380 0 620-20s420-40 620 0 260-10 360-20v100H0Z" fill="${stops.hills[2]}"/></svg>`;

export const EVENING = { sky: [[0, "#3f7fd6"], [0.4, "#6f79dc"], [0.68, "#b46fcb"], [1, "#ff8f7c"]], glow: "#ffb28a", cloud: "#b9c4ff", hills: ["#5a4aa3", "#3d3183", "#241c5c"] };
export const NIGHT = { sky: [[0, "#0b0f3d"], [0.45, "#2a2370"], [0.75, "#62338c"], [1, "#b5466f"]], glow: "#d0608a", cloud: "#4a49a8", hills: ["#2f2468", "#1e174c", "#120d33"] };
/** The tint of a sheet of glass over the sky: [r, g, b, opacity]. */
export const SHEET = [30, 25, 88, 0.69];
export const INK = { text: "#ffffff", dim: "#e4e6ff", muted: "#d9dbff", accent: "#7dffb8", gold: "#ffd75e", red: "#ff9aa8" };

const STARS = [[120, 90], [260, 180], [410, 60], [560, 140], [700, 70], [860, 170], [990, 50], [1130, 120], [1290, 80], [1420, 190], [1530, 60], [60, 260], [480, 260], [1210, 250]]
  .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1.6 : 2.4}" fill="#fff" opacity="${i % 2 ? 0.5 : 0.85}"/>`).join("");
const paint = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}") center bottom/cover no-repeat`;
const sheet = (a = SHEET[3]) => `rgba(${SHEET.slice(0, 3).join(",")},${a})`;
const FACE = '"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif';

export const GLASS_CSS = `
/* ---- mail rows: who and when, what about, a line of it (src/glass-view.js) ---- */
.mail .m.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 14px;align-items:center;padding:12px 16px 12px 22px;background:none;border-left:0;box-shadow:none}
.mail .m.row .h{display:contents}
.mail .m.row .from{grid-area:1/1;font:500 16px var(--body);color:var(--text)}
.mail .m.row .when{grid-area:1/2;justify-self:end;font:500 14px var(--body);color:var(--dim)}
.mail .m.row .subj{grid-area:2/1;margin:0;font:500 16px var(--body);color:var(--text)}
.mail .m.row .tags{grid-area:2/2;justify-self:end;display:flex;gap:6px}
.mail .m.row .tags>*{margin:0;max-width:130px;overflow:hidden;text-overflow:ellipsis;padding:2px 9px;font:600 13px var(--body);letter-spacing:.01em;text-transform:none}
.mail .m.row .b{display:block;grid-area:3/1/4/3;margin:0;font:15px var(--body);color:var(--dim)}
.mail .m.row .b:empty{display:none}
.mail .m.row.new .from,.mail .m.row.new .subj{font-weight:700}
.mail .m.row.new .from:before{content:"";display:inline-block;width:9px;height:9px;margin-right:9px;border-radius:50%;background:var(--green);vertical-align:2px}
.mail .m.row:hover{background:var(--greend)}
.mail .m.row.sel{background:var(--greend);box-shadow:inset 0 0 0 1px var(--line2)}
.mail .m.row.rank-normal:before,.mail .m.row.rank-later:before{background:none}
/* The retro skins' desktop colour is for behind a window, not behind words. */
html:not(.skin-native) main{background:var(--bg1)}
/* ---- glass ---- */
${G}{color-scheme:dark!important;--bg:#1b1650;--bg1:${sheet(0.72)};--bg2:${sheet(0.5)};--line:rgba(255,255,255,.16);--line2:rgba(255,255,255,.36);
  --green:${INK.accent};--greend:rgba(255,255,255,.15);--gold:${INK.gold};--goldd:rgba(255,215,94,.16);--violet:#c9b6ff;--red:${INK.red};--blue:#9ccbff;
  --text:${INK.text};--dim:${INK.dim};--muted:${INK.muted};--glow:transparent;--hl:rgba(255,215,94,.16);--hlb:#fff;--field:rgba(14,11,54,.55);--track:rgba(255,255,255,.4);--trackb:transparent;
  --mono:Twemoji Country Flags,${FACE};--head:Twemoji Country Flags,${FACE};--body:Twemoji Country Flags,${FACE}}
${G} body{background:#1b1650}
${G} body:before{display:none}
${G} .desktopbg{background:${paint(sky(NIGHT, STARS))}}
${G}[data-theme=light] .desktopbg{background:${paint(sky(EVENING, ""))}}
${G} .app{gap:12px;padding:12px;box-sizing:border-box}
${G} header,${G} nav,${G} main{background:${sheet()};border:1px solid rgba(255,255,255,.22);border-radius:18px;box-shadow:0 18px 50px rgba(10,6,50,.28),inset 0 1px 0 rgba(255,255,255,.14);backdrop-filter:blur(26px) saturate(1.5);-webkit-backdrop-filter:blur(26px) saturate(1.5)}
${G} nav{overflow:auto}
${G} main{padding:22px 24px}
${G} .card,${G} .mail,${G} .read,${G} .tile,${G} .briefband,${G} .acctcard,${G} .crew,${G} .wire,${G} main>.card{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.17);border-radius:14px;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}
${G} .tile:before{display:none}
${G} .read{max-height:68vh}
${G} .logo{letter-spacing:.02em;font-size:22px;color:#fff}
${G} .logo i{color:var(--green)}
${G} .tag,${G} .live,${G} .clock{letter-spacing:.01em;text-transform:none;color:var(--dim)}
${G} nav button{letter-spacing:0;text-transform:none;font:600 17px var(--body);color:var(--dim);padding:10px 14px;border-radius:12px}
${G} nav button:hover{color:#fff}
${G} nav button.on{color:#fff;border-color:transparent}
${G} .ngrp{letter-spacing:.01em;text-transform:none;font:600 14px var(--body);color:var(--muted)}
${G} .who .nm{font-size:15px}${G} .who .sub2,${G} .nfoot .mini{font-size:13px}
${G} .nfoot .signout,${G} .nfoot .gear{font-size:15px;color:var(--dim)}
${G} h2,${G} .deskhead h2{font:700 25px var(--head);letter-spacing:-.005em;text-transform:none;color:#fff}
${G} .card h2{font-size:20px}
${G} .deskhead .sub,${G} .lead,${G} .note{font:16px/1.5 var(--body)!important;color:var(--dim)!important}
${G} .deskhead .metaline{font-size:15px;color:var(--dim)}
${G} label{letter-spacing:0;text-transform:none;font:600 15px var(--body);color:var(--text)}
${G} .tile .k,${G} .briefband .k,${G} th,${G} .sendergrp{letter-spacing:0;text-transform:none;font-size:15px;color:var(--dim)}
${G} .sendergrp{background:#3a3380}
${G} .btn{letter-spacing:0;text-transform:none;font:700 16px var(--body);color:#06231a;border-radius:10px}
${G} .btn.ghost{color:#fff;border-color:var(--line2)}
${G} .btn.red{color:var(--red)}
${G} .acct button:not(.factdel){font-size:15px;padding:6px 14px;color:var(--dim)}${G} .acct button.on:not(.factdel){color:#06231a;background:var(--green);border-color:var(--green)}${G} .acct button.on .addr{color:#06231a}${G} .acct .addr{font-size:14px;color:var(--muted)}
${G} .read h3{font:700 23px/1.3 var(--head);letter-spacing:0}${G} .read .meta{font-size:15px}${G} .read .body,${G} .read .lb,${G} .read .empty{font:17px/1.6 var(--body);color:var(--text)}
${G} .rank,${G} .cstate{letter-spacing:0;text-transform:none}
${G} input::placeholder,${G} textarea::placeholder{color:var(--muted);opacity:1}
${G} select option{background:#2b2569;color:#fff}
${G} .setwin,${G} #connBox,${G} #cpick,${G} .menu,${G} .dlgwin{background:#2b2569;border-color:var(--line2)}
${G} .setwin .side{background:rgba(0,0,0,.18)}
${G} .setwin h3,${G} .setwin .side .st{letter-spacing:0;text-transform:none}
${G} .setwin .lead,${G} .setwin .side button,${G} .seg button,${G} .rrow .rk b{font-size:16px!important}${G} .rrow .rk span{font-size:15px;color:var(--dim)}
${G} .win.skin-native{background:none;border:0;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}
${G} .skin-native .tb,${G} .skin-native .menubar,${G} .skin-native .buddy h4,${G} .skin-native .buddy .you,${G} .skin-native .tray,${G} .skin-native .status{background:none;letter-spacing:0;text-transform:none}
${G} .skin-native .tb{color:#fff;font-size:20px}
${G} .crew .nm,${G} .log .who,${G} .buddy .bd span,${G} td.nm{color:#fff!important;letter-spacing:0}
${G} .skin-native .log .l.sys,${G} .skin-native .log .l .ts,${G} .skin-native .buddy .grp,${G} .skin-native .status{color:var(--muted)}
${G} .buddy .bd{opacity:1;color:var(--dim)}${G} .buddy .bd:not(.on) *{opacity:1;color:var(--muted)!important}
${G} .skin-native .wbtn{color:#fff;letter-spacing:0;text-transform:none;font:600 15px var(--body)}
@media(prefers-reduced-transparency:reduce){${G} header,${G} nav,${G} main{background:#2b2569;backdrop-filter:none;-webkit-backdrop-filter:none}}
`;
