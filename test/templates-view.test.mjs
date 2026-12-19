// The templates picker is spliced into Mission Control's one big page string
// (src/console.js), so these checks guard the page, not just the fragment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEMPLATES_BUTTON, TEMPLATES_SCRIPT } from "../src/templates-view.js";
import { renderConsole } from "../src/console.js";

test("the button sits in the compose row and does nothing on its own", () => {
  assert.match(TEMPLATES_BUTTON, /id="tplbtn"/);
  assert.match(TEMPLATES_BUTTON, /class="wbtn"/);
});

test("the picker reads the server's list, fills the box, and sends nothing", () => {
  assert.match(TEMPLATES_SCRIPT, /\/api\/templates/);
  assert.match(TEMPLATES_SCRIPT, /msg\.value = t\.body/);
  // It must never post: the writer edits before anything is sent.
  assert.ok(!/api\('\/api\/chat\/post'/.test(TEMPLATES_SCRIPT));
  // Uses the page's helpers, never redefines them.
  assert.ok(!/function (esc|api)\(/.test(TEMPLATES_SCRIPT));
  assert.doesNotThrow(() => new Function(TEMPLATES_SCRIPT));
});

test("the rendered page has the button and the script, once each, and still parses", () => {
  const html = renderConsole("SubQ", "0.1.0");
  assert.equal((html.match(/id="tplbtn"/g) || []).length, 1);
  assert.equal((html.match(/function openTemplates\(\)/g) || []).length, 1);
  const src = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
  assert.doesNotThrow(() => new Function(src));
});
