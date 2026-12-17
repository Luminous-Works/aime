// The drawings on AIME's paper themes (src/papers-view.js): roses, a storm at sea,
// daffodils, tangerines, and Jamaica's doctor bird among hibiscus. Every one is
// drawn here from curves, as SVG, the same each time. Served at /art/<name>.svg.

const n1 = (v) => Math.round(v * 10) / 10;
const seeded = (s) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
const at = (x, y, a, r) => [n1(x + Math.cos(a) * r), n1(y + Math.sin(a) * r)];
const g = (x, y, turn, size, inner) => `<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1(turn)}) scale(${size})">${inner}</g>`;
const lin = (id, a, b, c) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${a}"/><stop offset=".6" stop-color="${b}"/><stop offset="1" stop-color="${c || b}"/></linearGradient>`;
const rad = (id, ...stops) => `<radialGradient id="${id}" cx=".38" cy=".34" r=".75">${stops.map((c, i) => `<stop offset="${n1(i / (stops.length - 1))}" stop-color="${c}"/>`).join("")}</radialGradient>`;
const page = (w, h, defs, body, fit = "xMaxYMax meet") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="${fit}"><defs>${defs}</defs>${body}</svg>`;

// A leaf along +x, 100 long: two halves in two greens, a rib and its veins.
function leaf([light, dark, rib], wide = 26, saw = false) {
  const edge = (s) => saw ? Array.from({ length: 7 }, (_, i) => { const t = (i + 1) / 8, x = t * 100, y = s * wide * Math.sin(Math.PI * Math.pow(t, 0.8)); return `L${n1(x - 3)} ${n1(y + s * 2.5)}L${n1(x)} ${n1(y)}`; }).join("") + "L100 0" : `C18 ${s * wide * 1.15} 66 ${s * wide * 1.1} 100 0`;
  let veins = "";
  for (let i = 1; i < 7; i++) { const x = i * 13; veins += `M${x} 0Q${x + 8} ${n1(-wide * 0.35)} ${x + 14} ${n1(-wide * 0.62 * Math.sin((x / 100) * Math.PI))}M${x} 0Q${x + 8} ${n1(wide * 0.35)} ${x + 14} ${n1(wide * 0.62 * Math.sin((x / 100) * Math.PI))}`; }
  return `<path d="M0 0${edge(-1)}Z" fill="${light}"/><path d="M0 0${edge(1)}Z" fill="${dark}"/><path d="M0 0Q50 -3 98 0" fill="none" stroke="${rib}" stroke-width="1.6"/><path d="${veins}" fill="none" stroke="${rib}" stroke-width=".7" opacity=".7"/>`;
}
// A stem from one place to another, with leaves given as [where 0-1, side, size].
function stem(x1, y1, cx, cy, x2, y2, col, w, leaves, kind) {
  let s = `<path d="M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;
  for (const [t, side, size] of leaves) {
    const u = 1 - t, x = u * u * x1 + 2 * u * t * cx + t * t * x2, y = u * u * y1 + 2 * u * t * cy + t * t * y2;
    const dir = Math.atan2(2 * u * (cy - y1) + 2 * t * (y2 - cy), 2 * u * (cx - x1) + 2 * t * (x2 - cx)) * 180 / Math.PI;
    s += g(x, y, dir + side * 52, size, kind);
  }
  return s;
}

// ---------- roses ----------
function rose(r, fills, line) {
  let s = "";
  [[7, 1], [6, 0.82], [5, 0.64], [5, 0.48], [4, 0.33], [3, 0.2]].forEach(([n, k], ring) => {
    const turn = r() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.22, d = 50 * k, w = 46 * k * (0.92 + r() * 0.2);
      s += `<g transform="rotate(${n1((a * 180) / Math.PI)})"><path d="M${n1(d * 0.1)} 0C${n1(d * 0.2)} ${n1(-w)} ${n1(d * 1.2)} ${n1(-w * 1.15)} ${n1(d * 1.75)} ${n1(-w * 0.42)}Q${n1(d * 1.98)} ${n1(-w * 0.08)} ${n1(d * 1.8)} ${n1(w * 0.3)}C${n1(d * 1.25)} ${n1(w * 1.15)} ${n1(d * 0.2)} ${n1(w)} ${n1(d * 0.1)} 0Z" fill="url(#${fills[(ring + i) % fills.length]})" stroke="${line}" stroke-width="${n1(0.9 - ring * 0.08)}" stroke-opacity=".55"/><path d="M${n1(d * 1.72)} ${n1(-w * 0.36)}Q${n1(d * 1.92)} ${n1(-w * 0.04)} ${n1(d * 1.74)} ${n1(w * 0.26)}" fill="none" stroke="#ffd9cf" stroke-opacity=".5" stroke-width="1.6" stroke-linecap="round"/></g>`;
    }
  });
  return s + `<path d="M-5 2C-6-7 6-9 8-1S-1 9-4 4 1-4 3 0" fill="none" stroke="${line}" stroke-width="1.8" stroke-linecap="round"/>`;
}
const bud = (line) => `<path d="M0 0C-16-10-15-38 0-52 15-38 16-10 0 0Z" fill="url(#r2)" stroke="${line}" stroke-width=".8"/><path d="M0 0C-4-16 0-36 10-42 15-26 10-8 0 0Z" fill="url(#r1)"/><path d="M0 2C-13 0-16-14-13-24-8-14-4-10 0-18 4-10 8-14 13-24 16-14 13 0 0 2Z" fill="#4e7a3a"/>`;
function roses(left) {
  const r = seeded(left ? 5 : 11), lf = leaf(["#6f9a52", "#4d7a3c", "#2f5427"], 30, true), col = "#547a3d";
  const defs = lin("r1", "#6d0a1b", "#b0182d", "#d23a43") + lin("r2", "#8a0f22", "#c62536", "#e4575a") + lin("r3", "#5c0716", "#9c1226", "#bd2436");
  const R = (x, y, s) => g(x, y, r() * 90, s, rose(r, ["r1", "r2", "r3"], "#4a0511"));
  const body = left
    ? stem(-10, 620, 60, 420, 120, 250, col, 5, [[0.2, 1, 0.9], [0.45, -1, 0.95], [0.7, 1, 0.8]], lf) + stem(40, 620, 190, 480, 250, 400, col, 4, [[0.4, -1, 0.8], [0.7, 1, 0.75]], lf) + g(122, 252, 8, 1.1, bud("#4a0511")) + R(250, 402, 0.72) + R(90, 520, 0.95)
    : stem(760, 900, 600, 560, 640, 190, col, 7, [[0.28, 1, 1.35], [0.5, -1, 1.4], [0.68, 1, 1.2], [0.85, -1, 1]], lf) + stem(720, 900, 420, 780, 170, 660, col, 6, [[0.3, -1, 1.3], [0.5, 1, 1.3], [0.7, -1, 1.2], [0.86, 1, 1]], lf) +
      stem(800, 820, 740, 480, 800, 330, col, 5, [[0.5, -1, 1.1]], lf) + stem(700, 860, 500, 640, 420, 480, col, 5, [[0.5, -1, 1.15], [0.75, 1, 1.05]], lf) +
      g(640, 192, 6, 1.7, bud("#4a0511")) + g(172, 662, -62, 1.5, bud("#4a0511")) + R(420, 476, 1.05) + R(800, 350, 1) + R(610, 500, 1.25) + R(400, 760, 1.2) + R(690, 735, 1.85);
  return left ? page(340, 620, defs, body, "xMinYMax meet") : page(880, 900, defs, body);
}

// ---------- daffodils ----------
function daffodil(r, size) {
  let s = "";
  for (const ring of [0, 1]) for (let i = 0; i < 3; i++) {
    const a = ring * 60 + i * 120 + (r() - 0.5) * 10;
    s += `<g transform="rotate(${n1(a)})"><path d="M6 0C18-34 62-36 96-4 98 0 98 2 96 4 62 36 18 34 6 0Z" fill="url(#${ring ? "d1" : "d2"})" stroke="#b98a00" stroke-width=".8" stroke-opacity=".6"/><path d="M14 0Q50-5 88 0M18-6Q48-20 76-14M18 6Q48 20 76 14" fill="none" stroke="#c99a0a" stroke-width=".8" opacity=".55"/></g>`;
  }
  let cup = "";
  const N = 22;
  for (let i = 0; i <= N; i++) { const a = (i / N) * Math.PI * 2, [x, y] = at(0, 0, a, i % 2 ? 35 : 30); cup += (i ? "Q" + at(0, 0, a - Math.PI / N, 37).join(" ") + " " : "M") + x + " " + y; }
  s += `<path d="${cup}Z" fill="url(#d3)" stroke="#a85a00" stroke-width="1"/><circle r="20" fill="url(#d4)"/>`;
  for (let i = 0; i < 18; i++) { const a = (i / 18) * 6.283; s += `<path d="M${at(0, 0, a, 19).join(" ")}L${at(0, 0, a, 30).join(" ")}" stroke="#b96800" stroke-width=".8" opacity=".6"/>`; }
  for (let i = 0; i < 6; i++) s += `<circle cx="${at(0, 0, i, 7)[0]}" cy="${at(0, 0, i, 7)[1]}" r="2.6" fill="#ffe680" stroke="#9c5a00" stroke-width=".5"/>`;
  return `<g transform="scale(${size})">${s}</g>`;
}
function daffodils(left) {
  const r = seeded(left ? 3 : 8), green = "#6f9440", blade = (x, y, bend, h, w) => `<path d="M${x} ${y}C${x + bend * 0.2} ${y - h * 0.5} ${x + bend * 0.5} ${y - h * 0.8} ${x + bend} ${y - h}C${x + bend * 0.5 + w} ${y - h * 0.72} ${x + bend * 0.2 + w} ${y - h * 0.4} ${x + w} ${y}Z" fill="url(#bl)" stroke="#4e7028" stroke-width=".7"/>`;
  const defs = lin("d1", "#f2c21c", "#fbe06a", "#fff0a8") + lin("d2", "#e8b410", "#f7d548", "#fbe78c") + rad("d3", "#ffb52e", "#f59512", "#e07b00") + rad("d4", "#8f4a00", "#c96f00", "#ee8f0c") + `<linearGradient id="bl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8fb356"/><stop offset="1" stop-color="#5f8634"/></linearGradient>`;
  const F = (x, y, s, by, bend = 0) => `<path d="M${x + bend} ${by}Q${x + bend * 0.4} ${(y + by) / 2} ${x} ${y}" fill="none" stroke="${green}" stroke-width="${n1(7 * s)}" stroke-linecap="round"/>` + g(x, y, r() * 60 - 30, 1, daffodil(r, s));
  const body = left
    ? blade(20, 620, -10, 330, 18) + blade(110, 620, 60, 380, 20) + blade(190, 620, 90, 250, 18) + F(90, 330, 0.78, 620, 10) + F(210, 450, 0.7, 620, -20) + blade(60, 620, 30, 200, 18)
    : [[120, 60, 360], [250, -70, 470], [360, 90, 560], [480, -50, 640], [590, 80, 700], [720, -60, 620], [800, 70, 520], [660, 20, 420]].map(([x, b, h]) => blade(x, 900, b, h, 30)).join("") +
      F(640, 230, 1.15, 900, 40) + F(430, 400, 1.05, 900, 60) + F(800, 420, 1.1, 900, -60) + F(230, 600, 0.95, 900, 90) + F(590, 560, 1.4, 900, 20) + F(380, 740, 1.1, 900, 40) + F(770, 730, 1.25, 900, -20) + [[180, 40, 240], [520, -30, 260], [680, 40, 230], [300, -40, 200]].map(([x, b, h]) => blade(x, 900, b, h, 28)).join("");
  return left ? page(340, 620, defs, body, "xMinYMax meet") : page(900, 900, defs, body);
}

// ---------- tangerines ----------
function fruit(r) {
  let pores = "";
  for (let i = 0; i < 46; i++) { const a = r() * 6.28, d = Math.sqrt(r()) * 70; pores += `<circle cx="${at(0, 0, a, d)[0]}" cy="${at(0, 0, a, d * 0.93)[1]}" r="${n1(0.8 + r())}" fill="#b94a00" opacity=".32"/>`; }
  return `<ellipse rx="80" ry="74" fill="url(#t1)" stroke="#a83f00" stroke-width="1.2"/>${pores}<ellipse cx="-28" cy="-30" rx="20" ry="12" fill="#ffe2b0" opacity=".55" transform="rotate(-35 -28 -30)"/><path d="M-11-60Q0-50 11-60M-7-66Q0-58 8-66" stroke="#b94a00" stroke-width="1.4" fill="none"/><path d="M0-62l-4-12 8-2z" fill="#5c7a35"/>`;
}
function slice() {
  let s = `<circle r="76" fill="#ef7d14" stroke="#a83f00"/><circle r="70" fill="#fff1d6"/>`;
  for (let i = 0; i < 10; i++) s += `<g transform="rotate(${i * 36})"><path d="M7 0C20-11 46-20 62-17 68-9 68 9 62 17 46 20 20 11 7 0Z" fill="url(#t2)"/><path d="M18 0Q40-5 60-6M22 4Q42 6 58 8" stroke="#ffd79a" stroke-width="1" opacity=".7" fill="none"/></g>`;
  return s + `<circle r="5" fill="#fff6e4"/>`;
}
const blossom = () => [0, 72, 144, 216, 288].map((a) => `<path transform="rotate(${a})" d="M3 0C10-15 30-17 40-4 42 0 42 2 40 5 30 17 10 15 3 0Z" fill="#fffaf0" stroke="#d9b98a" stroke-width=".9"/>`).join("") + `<circle r="7" fill="#f6b62c"/>` + [0, 1, 2, 3, 4, 5, 6].map((i) => `<circle cx="${at(0, 0, i * 0.9, 12)[0]}" cy="${at(0, 0, i * 0.9, 12)[1]}" r="2" fill="#f0a012"/>`).join("");
function tangerines(left) {
  const r = seeded(left ? 4 : 21), lf = leaf(["#7ba047", "#587f30", "#3b5a1d"], 22), col = "#7a5a34";
  const defs = rad("t1", "#ffb04a", "#f78a1d", "#dd6205") + lin("t2", "#ffb347", "#f98f1f", "#ef7a10");
  const T = (x, y, s) => g(x, y, r() * 40 - 20, s, fruit(r)), B = (x, y, s) => g(x, y, r() * 70, s, blossom());
  const body = left
    ? stem(0, 200, 130, 260, 190, 430, col, 5, [[0.3, 1, 0.9], [0.5, -1, 1], [0.75, 1, 0.9], [0.95, -1, 0.9]], lf) + stem(0, 330, 60, 400, 80, 500, col, 4, [[0.5, 1, 0.8], [0.8, -1, 0.8]], lf) + T(200, 500, 0.8) + T(84, 560, 0.9) + B(130, 300, 0.8)
    : stem(900, 120, 640, 220, 560, 480, col, 8, [[0.15, 1, 1.3], [0.3, -1, 1.5], [0.45, 1, 1.5], [0.62, -1, 1.4], [0.8, 1, 1.3], [0.95, -1, 1.2]], lf) + stem(900, 380, 760, 440, 740, 620, col, 6, [[0.2, -1, 1.2], [0.45, 1, 1.3], [0.7, -1, 1.2]], lf) + stem(620, 340, 420, 400, 330, 600, col, 6, [[0.3, 1, 1.3], [0.5, -1, 1.35], [0.75, 1, 1.2], [0.95, -1, 1]], lf) +
      T(755, 640, 1.15) + T(560, 560, 1.2) + T(335, 690, 1.05) + g(640, 800, 12, 1.2, slice()) + g(455, 815, -20, 0.95, slice()) + T(835, 835, 1.1) + g(250, 830, 0, 1, lf) + B(620, 330, 1.1) + B(430, 440, 1) + B(800, 400, 0.95) + B(720, 250, 0.8);
  return left ? page(340, 640, defs, body, "xMinYMax meet") : page(900, 900, defs, body);
}

// ---------- doctor bird: the streamertail, among hibiscus ----------
function hibiscus(r, fill, deep) {
  let s = "";
  for (let i = 0; i < 5; i++) {
    const a = i * 72 + (r() - 0.5) * 8;
    s += `<g transform="rotate(${n1(a)})"><path d="M4 0C18-30 40-60 70-58Q80-60 86-48 98-46 100-32 110-22 106-8 110 6 100 16 96 30 84 32 62 44 36 26 4 0Z" fill="url(#${fill})" stroke="${deep}" stroke-width=".9" stroke-opacity=".6"/><path d="M10-1Q50-18 80-42M10 0Q55-10 98-22M10 1Q55 2 100 2M10 2Q50 14 82 24" fill="none" stroke="${deep}" stroke-width="1" opacity=".38"/></g>`;
  }
  s += `<circle r="20" fill="${deep}" opacity=".75"/><path d="M0 0Q22-30 62-46" fill="none" stroke="#f8da00" stroke-width="5" stroke-linecap="round"/>`;
  for (let i = 0; i < 15; i++) { const t = 0.45 + (i / 15) * 0.55, x = 62 * t, y = -46 * t - 6 * Math.sin(t * 3); s += `<circle cx="${n1(x + (i % 2 ? 6 : -5))}" cy="${n1(y + (i % 3) * 4 - 4)}" r="2.6" fill="#f9a10f"/>`; }
  return s + [0, 1, 2, 3].map((i) => `<circle cx="${62 + i * 3}" cy="${-52 + i * 5}" r="2.8" fill="#ba1515"/>`).join("");
}
// Jamaica's doctor bird, the red-billed streamertail: emerald body, velvet-black cap and
// crest, a slender coral bill with a black tip, and two long black streamers that cross.
// Drawn facing -x; the page flips him to fly toward the flowers.
const bird = () =>
  // the streamers: tapered ribbons, not lines, each with a faint sheen along its edge
  `<path d="M58 34C140 70 230 92 330 118C380 131 420 150 452 176C410 158 372 146 330 136C232 112 140 88 52 46Z" fill="url(#bt)"/>` +
  `<path d="M54 40C126 110 196 160 286 196C334 214 376 238 404 268C368 244 330 228 286 212C196 178 122 124 46 50Z" fill="url(#bt)"/>` +
  `<path d="M70 40C160 76 250 98 330 120C376 132 414 150 446 172" fill="none" stroke="#3b6f62" stroke-width=".9" opacity=".55"/>` +
  `<path d="M60 48C130 112 200 160 286 200C330 218 368 238 398 262" fill="none" stroke="#3b6f62" stroke-width=".9" opacity=".5"/>` +
  // the tail's short feathers at the rump
  `<path d="M40 22C66 26 86 34 98 48 78 46 60 44 44 40Z" fill="#0e2a22"/>` +
  // far wing, soft with motion
  `<g filter="url(#bm)" opacity=".5" transform="translate(30 -12) scale(.78)"><path d="M0 0C30-50 84-92 150-110 128-70 92-34 44 8Z" fill="url(#bw)"/></g>` +
  // body: iridescent emerald, darker below
  `<path d="M-6-38C22-44 54-24 74 6 84 22 82 40 66 46 38 54 6 40-12 14-24-6-24-30-6-38Z" fill="url(#bb)"/>` +
  `<path d="M-14 0C-2 22 22 40 52 46 36 34 12 18-2-6Z" fill="#7ff0b8" opacity=".28"/>` +
  `<path d="M2-28C16-30 32-22 42-10" fill="none" stroke="#c6ffe2" stroke-width="1.4" opacity=".45" stroke-linecap="round"/>` +
  // near wing: dark bronze-green primaries, each feather its own edge
  `<g transform="translate(22 -14) scale(.74)"><path d="M0 0C24-60 82-118 172-150 160-104 120-56 60 8 40 12 10 10 0 0Z" fill="url(#bw)"/><path d="M14-2C46-54 96-104 160-138M26 4C60-40 104-84 156-118M38 8C70-26 104-60 146-96M48 10C76-14 104-40 132-70" fill="none" stroke="#a9c9a0" stroke-width="1" opacity=".35"/></g>` +
  // head: velvet-black cap and the crest plumes lying back over the nape
  `<path d="M6-44C-8-58-34-54-40-34-44-18-32-4-14-6 4-8 16-26 6-44Z" fill="url(#bh)"/>` +
  `<path d="M0-48C18-60 40-58 58-48 40-50 22-46 8-38Z" fill="#05110d"/><path d="M4-44C22-50 40-46 52-36 36-40 20-36 10-32Z" fill="#0b211a"/>` +
  `<path d="M-30-44C-22-52-10-54 0-50" fill="none" stroke="#2f6b57" stroke-width="1" opacity=".6"/>` +
  // bill: slender, gently curved, coral to a black tip
  `<path d="M-39-30C-62-34-88-31-118-22-88-27-62-24-38-22Z" fill="url(#bl)"/>` +
  // eye: small and dark, one point of light
  `<circle cx="-25" cy="-31" r="3.3" fill="#020504"/><circle cx="-26" cy="-32.2" r=".95" fill="#fff" opacity=".9"/>`;
function doctorbird(left) {
  const r = seeded(left ? 9 : 14), lf = leaf(["#5c9a3c", "#3b7426", "#22501a"], 32, true), col = "#46702e";
  const defs = lin("h1", "#8d0c0c", "#ba1515", "#dd3a2e") + lin("h2", "#c2412f", "#e8735a", "#f5a08a") + lin("h3", "#d97a86", "#f0a7ae", "#fbd5d6") + `<linearGradient id="bt" x1="0" y1="0" x2="1" y2=".4"><stop offset="0" stop-color="#0a1e18"/><stop offset=".5" stop-color="#050d0b"/><stop offset="1" stop-color="#11241f" stop-opacity=".85"/></linearGradient>` +
    `<radialGradient id="bb" cx=".3" cy=".3" r=".9"><stop offset="0" stop-color="#3ff0a6"/><stop offset=".45" stop-color="#0fae6e"/><stop offset="1" stop-color="#05573a"/></radialGradient>` +
    `<linearGradient id="bw" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#1d3b2c"/><stop offset=".6" stop-color="#355440"/><stop offset="1" stop-color="#4e6a52" stop-opacity=".9"/></linearGradient>` +
    `<radialGradient id="bh" cx=".4" cy=".3" r=".8"><stop offset="0" stop-color="#1c3a31"/><stop offset="1" stop-color="#020806"/></radialGradient>` +
    `<linearGradient id="bl" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#e2352a"/><stop offset=".8" stop-color="#d42a22"/><stop offset="1" stop-color="#1a0605"/></linearGradient>` +
    `<filter id="bm" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3"/></filter>`;
  const H = (x, y, s, f, d) => g(x, y, r() * 72, s, hibiscus(r, f, d)), RED = ["h1", "#5e0606"], ORA = ["h2", "#7c2216"], YEL = ["h3", "#9c3f4c"];
  const body = left
    ? stem(0, 640, 70, 480, 150, 330, col, 5, [[0.25, 1, 0.95], [0.5, -1, 1], [0.75, 1, 0.9]], lf) + stem(60, 640, 190, 560, 250, 480, col, 4, [[0.5, 1, 0.8], [0.6, -1, 0.85]], lf) + H(150, 330, 0.68, ...YEL) + H(236, 480, 0.6, ...ORA) + H(80, 540, 0.95, ...RED)
    : stem(900, 900, 800, 660, 800, 470, col, 7, [[0.3, 1, 1.3], [0.5, -1, 1.4], [0.75, 1, 1.2]], lf) + stem(840, 900, 600, 800, 420, 620, col, 7, [[0.3, -1, 1.4], [0.45, 1, 1.4], [0.65, -1, 1.3], [0.82, 1, 1.2]], lf) + stem(760, 900, 480, 860, 240, 800, col, 6, [[0.4, -1, 1.2], [0.6, 1, 1.1], [0.8, -1, 1.1]], lf) +
      H(800, 470, 1, ...YEL) + H(415, 615, 1.05, ...ORA) + H(240, 800, 0.85, ...RED) + H(620, 660, 1.35, ...RED) + H(480, 815, 0.95, ...YEL) + H(800, 760, 1.35, ...ORA) + `<g transform="translate(250 600) scale(-1.3 1.3) rotate(-10)">${bird()}</g>`;
  return left ? page(340, 640, defs, body, "xMinYMax meet") : page(900, 900, defs, body).replace('"0 0 900 900"', '"-360 0 1260 900"'); // room on the left for him to fly in
}

// ---------- gale ----------
function gale(left) {
  if (left) return page(1, 1, "", "");
  const r = seeded(77), W = 1600, H = 900;
  const wave = (y, amp, len, fill, foam, shift) => {
    let d = `M-200 ${H}L-200 ${y}`, f = "";
    for (let x = -200 + shift - len; x < W + len; x += len) {
      const a = amp * (0.75 + r() * 0.5), p = [x + len * 0.62, y - a];
      d += `C${n1(x + len * 0.28)} ${n1(y)} ${n1(x + len * 0.42)} ${n1(y - a * 0.95)} ${n1(p[0])} ${n1(p[1])}C${n1(p[0] + len * 0.1)} ${n1(p[1] + a * 0.1)} ${n1(p[0] + len * 0.11)} ${n1(p[1] + a * 0.42)} ${n1(p[0] + len * 0.02)} ${n1(p[1] + a * 0.46)}C${n1(p[0] + len * 0.12)} ${n1(y - a * 0.12)} ${n1(x + len * 0.86)} ${n1(y)} ${n1(x + len)} ${n1(y)}`;
      f += `<path d="M${n1(x + len * 0.34)} ${n1(y - a * 0.42)}C${n1(x + len * 0.44)} ${n1(y - a * 0.9)} ${n1(x + len * 0.54)} ${n1(y - a * 1.02)} ${n1(p[0])} ${n1(p[1])}C${n1(p[0] + len * 0.1)} ${n1(p[1] + a * 0.1)} ${n1(p[0] + len * 0.11)} ${n1(p[1] + a * 0.42)} ${n1(p[0] + len * 0.02)} ${n1(p[1] + a * 0.46)}" fill="none" stroke="${foam}" stroke-width="${n1(amp / 22)}" stroke-linecap="round" opacity=".85"/>`;
      for (let i = 0; i < 4; i++) f += `<path d="M${n1(x + len * (0.3 + i * 0.07))} ${n1(y + 6 + i * 9)}Q${n1(x + len * (0.44 + i * 0.07))} ${n1(y - a * (0.42 - i * 0.1))} ${n1(x + len * (0.6 + i * 0.03))} ${n1(y - a * (0.62 - i * 0.15))}" fill="none" stroke="${foam}" stroke-width="1.2" opacity=".3"/>`;
      for (let i = 0; i < 9; i++) f += `<circle cx="${n1(p[0] + (r() - 0.3) * len * 0.22)}" cy="${n1(p[1] - r() * a * 0.28 + 4)}" r="${n1(0.8 + r() * amp / 40)}" fill="${foam}" opacity=".7"/>`;
    }
    return `<path d="${d}L${W + 300} ${H}Z" fill="${fill}"/>${f}`;
  };
  let rain = "";
  for (let i = 0; i < 120; i++) { const x = r() * 1800, y = r() * 620; rain += `M${n1(x)} ${n1(y)}l-${n1(10 + r() * 14)} ${n1(34 + r() * 40)}`; }
  let cloud = "";
  for (let i = 0; i < 26; i++) cloud += `<ellipse cx="${n1(r() * W)}" cy="${n1(r() * 300)}" rx="${n1(150 + r() * 260)}" ry="${n1(26 + r() * 50)}" fill="${["#4a5d6c", "#384957", "#61768699", "#2a3844"][i % 4]}" opacity=".5"/>`;
  const defs = `<linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b2630"/><stop offset=".42" stop-color="#3e515f"/><stop offset=".66" stop-color="#8699a3"/><stop offset="1" stop-color="#5d727f"/></linearGradient><filter id="b" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="26"/></filter>`;
  const ship = g(1180, 566, -9, 0.95, `<path d="M-74 0C-56 30 46 32 78-6 40 4-34 8-74 0Z" fill="#1a242c"/><path d="M-30 4V-112M22 2V-132M78-6L112-30" stroke="#1a242c" stroke-width="4" fill="none"/><path d="M-30-104C-64-84-66-44-58-22-46-28-38-28-30-26ZM-26-102C2-84 6-46 0-22-10-28-18-28-26-26ZM26-124C62-98 66-48 58-18 46-26 36-28 26-26ZM18-122C-8-96-6-50 2-22 8-26 14-28 18-28Z" fill="#dfe7ea" opacity=".92"/>`);
  return page(W, H, defs, `<rect width="${W}" height="${H}" fill="url(#k)"/><g filter="url(#b)">${cloud}</g><path d="${rain}" stroke="#c9d6dd" stroke-width="1.1" opacity=".22"/>` +
    wave(590, 40, 250, "#5b7483", "#dce6ea", 0) + ship + wave(660, 66, 340, "#425b6b", "#e4ecef", 120) + wave(750, 92, 460, "#2d4453", "#edf3f5", 40) + wave(860, 110, 600, "#1c303d", "#f4f8f9", 260), "xMidYMax slice");
}

const ART = { roses, gale, daffodil: daffodils, tangerine: tangerines, doctorbird };
/** The drawing for /art/<name>.svg or /art/<name>-left.svg, or null. */
export function paperArt(file) {
  const m = /^([a-z]+?)(-left)?\.svg$/.exec(file);
  return m && Object.hasOwn(ART, m[1]) ? ART[m[1]](Boolean(m[2])) : null;
}
