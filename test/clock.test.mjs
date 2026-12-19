// The clock popover and reminder times: a glass calendar on the header clock, temperature only
// when it is turned on, and reminders that land at the time the person picked, not a fixed 9 AM.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { renderConsole } from "../src/console.js";
import { ALERTS_SCRIPT } from "../src/alerts-view.js";

const html = renderConsole("SubQ", "0.1.0");

test("the console has the glass calendar and the temperature setting, off by default", () => {
  assert.match(html, /\.glasscal\{/);
  assert.match(html, /id="tempSeg"/);
  assert.match(html, /localStorage\.getItem\('aimeTemp'\)\|\|'off'/);
  for (const s of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(s[1]);
});

test("day reminders use the person's own time; 'pick' is offered in every menu", () => {
  const grab = (name) => ALERTS_SCRIPT.match(new RegExp("function " + name + "\\([\\s\\S]*?\\n(?=function|//)"))[0];
  const store = {};
  const ctx = { localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } };
  vm.runInNewContext(grab("remTime") + grab("dueAt") + "this.dueAt=dueAt;", ctx);
  let d = new Date(ctx.dueAt("1d"));
  assert.equal(d.getHours(), 9);
  store.aimeRemTime = JSON.stringify({ h: 4, m: 30 });
  d = new Date(ctx.dueAt("1d"));
  assert.equal(d.getHours(), 4); assert.equal(d.getMinutes(), 30);
  assert.match(ALERTS_SCRIPT, /\['pick','Pick a day and time\.\.\.'\]/);
  assert.match(ALERTS_SCRIPT, /<option>AM<\/option>|AM<\/option>/);
});
