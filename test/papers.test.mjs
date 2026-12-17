// A theme is only worth having if it can be read.
import test from "node:test";
import assert from "node:assert/strict";
import { PAPERS, CARD, GLASS, PAPERS_CSS } from "../src/papers-view.js";
import { paperArt } from "../src/paper-art.js";
import { renderConsole } from "../src/console.js";
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));
const over = (t, a, u) => t.map((v, i) => v * a + u[i] * (1 - a));
const light = (c) => { const l = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
test("every ink reads on its paper, on its cards even over the darkest of the drawing, and on its buttons", () => {
  for (const [id, t] of Object.entries(PAPERS)) {
    const under = t.dark ? [245, 250, 252] : [20, 20, 20];
    for (const k of ["text", "dim", "muted", "accent", "gold", "red", "blue"]) {
      assert.ok(contrast(rgb(t[k]), rgb(t.paper)) >= 4.5, `${id} ${k} on paper ${contrast(rgb(t[k]), rgb(t.paper)).toFixed(2)}`);
      assert.ok(contrast(rgb(t[k]), over(rgb(t.sheet), CARD, under)) >= 4.5, `${id} ${k} on card ${contrast(rgb(t[k]), over(rgb(t.sheet), CARD, under)).toFixed(2)}`);
    }
    for (const k of ["text", "dim", "muted"]) assert.ok(contrast(rgb(t[k]), over(rgb(t.sheet), GLASS, under)) >= 4.5, `${id} ${k} on a glass card ${contrast(rgb(t[k]), over(rgb(t.sheet), GLASS, under)).toFixed(2)}`);
    assert.ok(contrast(rgb(t.ink), rgb(t.btn)) >= 4.5, id + " button");
  }
});
test("each paper has its drawing, the same each time, and nothing else is served", () => {
  for (const id of Object.keys(PAPERS)) { const s = paperArt(id + ".svg"); assert.match(s, /^<svg [\s\S]*<\/svg>$/); assert.equal(s, paperArt(id + ".svg")); assert.ok(!/NaN|undefined|<script/i.test(s), id); }
  for (const bad of ["constructor.svg", "../x.svg", "roses.png", ""]) assert.equal(paperArt(bad), null);
});
test("the page offers them once and still parses", () => {
  const html = renderConsole("x", "0.1.0");
  assert.equal(html.split(PAPERS_CSS.trim()).length, 2);
  for (const id of Object.keys(PAPERS)) assert.equal(html.split(`data-skin="${id}"`).length, 2);
  assert.doesNotThrow(() => new Function(html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"))));
});
test("the sidebar folds, and every page in it has an icon of its own", async () => {
  const { SIDE_SCRIPT } = await import("../src/sidebar-view.js");
  const html = renderConsole("x", "0.1.0"), nav = html.slice(html.indexOf("<nav>"), html.indexOf("</nav>"));
  assert.equal(nav.split('id="sideBtn"').length, 2);
  for (const [, v] of nav.matchAll(/data-v="(\w+)"/g)) assert.ok(SIDE_SCRIPT.includes(v + ":'"), v);
});

test("Day, Night, Glass and Opaque never put the chosen theme away; the defaults have names", () => {
  const html = renderConsole("x", "0.1.0");
  assert.ok(!html.includes("paperOff();"), "a mode or material press must not drop the theme");
  assert.match(html, /Harbour Night/); assert.match(html, /Cane Morning/);
  assert.ok(!/>Native</.test(html));
  assert.match(html, /<button data-t=\\?"light\\?">Day<\/button>/);
});
