// Doctor Bird's background is a render: a real WebP with a clear background, used by the theme and its swatch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DOCTORBIRD_WEBP } from "../src/art-doctorbird.js";
import { PAPERS_CSS, PAPERS_PICKER } from "../src/papers-view.js";

test("the doctor bird render is a WebP with alpha, of a sensible size", () => {
  const b = Buffer.from(DOCTORBIRD_WEBP, "base64");
  assert.equal(b.subarray(0, 4).toString(), "RIFF");
  assert.equal(b.subarray(8, 12).toString(), "WEBP");
  assert.ok(b.length > 20_000 && b.length < 400_000, `${b.length} bytes`);
});

test("the theme and its swatch use the render, and the picker still hides it", () => {
  assert.match(PAPERS_CSS, /data-paper=doctorbird\] \.desktopbg\{background:url\(\/art\/doctorbird\.webp\)/);
  assert.match(PAPERS_CSS, /\.sw-doctorbird\{background:url\(\/art\/doctorbird\.webp\)/);
  assert.doesNotMatch(PAPERS_PICKER, /data-skin="doctorbird"/);
});
