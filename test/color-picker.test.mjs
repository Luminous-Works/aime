// The colour picker is spliced into Mission Control's page string, so these
// checks guard the page as well as the fragment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COLOR_CSS, COLOR_SCRIPT } from "../src/color-picker.js";
import { renderConsole } from "../src/console.js";

const page = new Function(COLOR_SCRIPT + "return { hexOf, inkOn, hsvToHex, hexToHsv, colorStyle };")();

test("the page carries this picker, as it is here, once", () => {
  const html = renderConsole("SubQ", "0.1.0");
  assert.equal(html.split(COLOR_SCRIPT.trim()).length, 2);
  assert.equal(html.split(COLOR_CSS.trim()).length, 2);
  assert.ok(!html.includes("<option>violet</option>"), "no list of named colours is left");
  assert.ok(!COLOR_SCRIPT.includes("</script>"));
  assert.doesNotThrow(() => new Function(html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"))));
});

test("every colour survives the trip through the picker", () => {
  for (const hex of ["#000000", "#ffffff", "#2ecc71", "#ff8800", "#8b5cf6", "#123456", "#ff0000", "#0000ff"]) {
    const { h, s, v } = page.hexToHsv(hex);
    assert.equal(page.hsvToHex(h, s, v), hex);
  }
});

test("old colour names still read, and nothing but a hex gets into a style", () => {
  assert.equal(page.hexOf("violet"), "#8b5cf6");
  assert.equal(page.hexOf("#F80"), "#ff8800");
  assert.equal(page.hexOf("ff8800"), "#ff8800");
  for (const bad of ["", null, "constructor", 'red;"><img>', "#12345"]) assert.equal(page.hexOf(bad), "");
  assert.ok(page.colorStyle('"><script').includes("#2ecc71"));
});

test("a label can be read on any colour", () => {
  assert.equal(page.inkOn("#ffff00"), "#000000");
  assert.equal(page.inkOn("#000080"), "#ffffff");
});
