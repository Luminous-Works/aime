// Material: Glass or Opaque is what the panels are made of. It never changes a
// theme's colours, fonts, sizes or layout; those belong to the theme alone.
//
// The page marks it as html[data-surface=frost|opaque] for the classic themes and
// html[data-material=glass|opaque] for the picture themes. ("frost" and not
// "glass": the old glass look was a whole purple theme of its own, keyed on
// data-surface=glass; it no longer applies anywhere.)

const PANELS = ["header", "nav", ".card", ".mail", ".read", ".tile", ".briefband", ".acctcard", ".crew", ".wire", ".setwin", "#v-chat .win", "#remPop", "#alertToast", ".clact"];
const on = (root) => PANELS.map((p) => `${root} ${p}`).join(",");
const GLASS = 'html.skin-native[data-surface=frost],html[data-paper][data-material=glass]';
const SOLID = 'html.skin-native[data-surface=opaque],html[data-paper][data-material=opaque]';
const each = (roots) => roots.split(",").map(on).join(",");

export const MATERIAL_CSS = `
/* ---- material: glass or opaque (src/material-view.js) ---- */
/* Glass blurs what is behind it: a frosted, partly see-through sheet with a light rim and a soft shadow. */
${each(GLASS)}{background:color-mix(in srgb,var(--bg1) 56%,transparent)!important;backdrop-filter:blur(22px) saturate(1.6)!important;-webkit-backdrop-filter:blur(22px) saturate(1.6)!important;border:1px solid color-mix(in srgb,#fff 34%,transparent)!important;box-shadow:0 18px 50px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.35)!important}
html[data-theme=dark].skin-native[data-surface=frost] :is(${PANELS.join(",")}){background:color-mix(in srgb,var(--bg1) 42%,transparent)!important;border-color:rgba(255,255,255,.14)!important;box-shadow:0 18px 50px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.12)!important}
${GLASS.split(",").map((r) => `${r} :is(.card,.tile,.mail,.acctcard,.briefband) :is(.card,.tile,.mail,.acctcard)`).join(",")}{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important}
/* Inside a glass window, the inner panes are part of the same sheet. */
${GLASS.split(",").map((r) => `${r} .setwin :is(.side,.body),${r} #v-chat .win :is(.tb,.menubar,.chatbody,.status,.tray)`).join(",")}{background:transparent!important}
${GLASS.split(",").map((r) => `${r} #v-chat .win .sunk`).join(",")}{background:color-mix(in srgb,var(--bg) 35%,transparent)!important;backdrop-filter:blur(8px);border-color:color-mix(in srgb,var(--text) 14%,transparent)!important}
/* Something worth seeing through: the theme's own colours, washed large behind everything. */
html.skin-native[data-surface=frost] .desktopbg{display:block!important;background:radial-gradient(1100px 700px at 12% 10%,color-mix(in srgb,var(--green) 70%,transparent),transparent 62%),radial-gradient(900px 640px at 88% 18%,color-mix(in srgb,var(--blue,#5b7cff) 70%,transparent),transparent 60%),radial-gradient(900px 700px at 70% 95%,color-mix(in srgb,var(--gold) 45%,transparent),transparent 60%),var(--bg)!important}
html.skin-native[data-surface=frost] body{background:transparent}
/* Opaque: solid sheets, crisp edges, nothing showing through. */
${each(SOLID)}{background:var(--bg1)!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
html.skin-native[data-surface=opaque] .desktopbg{display:none}
`;
