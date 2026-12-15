import test from "node:test";
import assert from "node:assert/strict";
import { CONNECTORS_VIEW, CONNECTORS_SCRIPT } from "../src/connectors-view.js";
import { renderConsole } from "../src/console.js";

// The Connectors view is spliced into Mission Control's one big page string
// (src/console.js), so these checks guard the page, not just the fragment:
// a broken splice is the failure this feature keeps having.

test("CONNECTORS_VIEW is the section go('connectors') switches to", () => {
  assert.match(CONNECTORS_VIEW, /<section class="view" id="v-connectors">/);
  assert.match(CONNECTORS_VIEW, /id="connList"/);
  assert.match(CONNECTORS_VIEW, /id="connNote"/);
});

test("CONNECTORS_SCRIPT defines the loader and uses only page helpers", () => {
  assert.match(CONNECTORS_SCRIPT, /function loadConnectors\(\)/);
  assert.match(CONNECTORS_SCRIPT, /'\/api\/mcp\/catalog'/);
  assert.match(CONNECTORS_SCRIPT, /'\/api\/mcp\/servers'/);
  assert.match(CONNECTORS_SCRIPT, /POST/);
  // Helpers the page script defines (esc, api) - never redefined here.
  assert.ok(!/function (esc|api)\(/.test(CONNECTORS_SCRIPT));
  // Parses as plain JavaScript on its own.
  assert.doesNotThrow(() => new Function(CONNECTORS_SCRIPT));
});

test("the rendered page carries the nav entry, the view, the go() hook and a parsing script", () => {
  const html = renderConsole("SubQ", "0.1.0");
  assert.ok(html.includes('data-v="connectors"'));
  assert.ok(html.includes('<section class="view" id="v-connectors">'));
  assert.ok(html.includes("if(v==='connectors')loadConnectors();"));
  assert.ok(html.includes("function loadConnectors()"));
  // Exactly one of each: a double splice would be invisible on screen but wrong.
  assert.equal((html.match(/id="v-connectors"/g) || []).length, 1);
  assert.equal((html.match(/data-v="connectors"/g) || []).length, 1);
  // The page script still parses as one unit.
  const src = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</body>"));
  assert.doesNotThrow(() => new Function(src));
});
