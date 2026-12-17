// The chat's emoji tray: tabbed categories, a Recent tab, and a page script that still parses.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { renderConsole } from "../src/console.js";

const html = renderConsole("SubQ", "0.1.0");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

test("every inline script in the console still parses", () => {
  assert.ok(scripts.length > 0);
  for (const s of scripts) new vm.Script(s);
});

test("the emoji tray has categories, a Recent tab and hundreds of emoji", () => {
  const js = scripts.join("\n");
  const m = js.match(/var EMOC=(\[[\s\S]*?\]\]\]);/);
  assert.ok(m, "EMOC is defined");
  const cats = vm.runInNewContext(m[1]);
  assert.equal(cats[0][0], "Recent");
  assert.ok(cats.length >= 8);
  const all = cats.flatMap((c) => c[2]);
  assert.ok(all.length >= 500, `only ${all.length} emoji`);
  assert.equal(new Set(all).size, all.length, "no emoji listed twice");
  assert.match(js, /emoRemember\(e\)/);
  assert.match(html, /\.tray \.etabs\{/);
});
