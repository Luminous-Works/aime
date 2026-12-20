// The crew-mail reader is spliced into Mission Control's one big page string
// (src/console.js), so these checks guard the page, not just the fragment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMS_VIEW, COMMS_SCRIPT } from "../src/comms-view.js";
import { renderConsole } from "../src/console.js";

test("the reader shows a letter whole: header, body, and a delete for one", () => {
  assert.match(COMMS_VIEW, /id="mread"/);
  assert.match(COMMS_VIEW, /id="delSel"/);
  assert.match(COMMS_SCRIPT, /function openLetter\(id\)/);
  assert.match(COMMS_SCRIPT, /m\.subject/);
  assert.match(COMMS_SCRIPT, /m\.peer/);
  assert.match(COMMS_SCRIPT, /m\.body/);
  assert.match(COMMS_SCRIPT, /id="delOne"|delOne/);
});

test("delete goes through the server route, one id or many", () => {
  assert.match(COMMS_SCRIPT, /function deleteLetters\(ids\)/);
  assert.match(COMMS_SCRIPT, /'\/api\/mail\/delete'/);
  assert.match(COMMS_SCRIPT, /ids: ids/);
  // Never deleted only on screen: the list is reloaded from the server after.
  assert.match(COMMS_SCRIPT, /loadComms\(\);/);
});

test("nothing in the fragment can end the page's script early", () => {
  const both = COMMS_VIEW + COMMS_SCRIPT;
  assert.ok(!both.includes("</script>"), "a literal </script> inside the page string would stop it");
  assert.ok(!both.includes("<script"), "a literal <script too");
  assert.doesNotThrow(() => new Function(COMMS_SCRIPT));
});

test("the rendered page carries the reader once, and its script still parses", () => {
  const html = renderConsole("SubQ", "0.1.0");
  assert.equal((html.match(/id="mread"/g) || []).length, 1);
  assert.equal((html.match(/function openLetter\(id\)/g) || []).length, 1);
  assert.equal((html.match(/id="v-comms"/g) || []).length, 1);
  // The page has exactly one script, and it is closed.
  assert.equal((html.match(/<script>/g) || []).length, 1);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  const src = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
  assert.doesNotThrow(() => new Function(src));
});
