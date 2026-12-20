// Flag emoji on Windows: the page brings a flag-only font, kept to flag characters, at the front of every font stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FLAGS_WOFF2 } from "../src/font-flags.js";
import { renderConsole } from "../src/console.js";

const html = renderConsole("SubQ", "0.1.0");

test("the flag font is a real woff2", () => {
  const b = Buffer.from(FLAGS_WOFF2, "base64");
  assert.equal(b.subarray(0, 4).toString(), "wOF2");
  assert.ok(b.length > 50_000 && b.length < 150_000);
});

test("the console declares it for flag characters only and puts it first", () => {
  assert.match(html, /@font-face\{font-family:Twemoji Country Flags;unicode-range:U\+1F1E6-1F1FF,[^;]*;src:url\(\/art\/flags\.woff2\)/);
  assert.match(html, /--body:Twemoji Country Flags,/);
  assert.match(html, /input,textarea\{font-family:Twemoji Country Flags,var\(--body\)\}/);
  assert.doesNotMatch(html, /Twemoji Country Flags,Twemoji/);
});
