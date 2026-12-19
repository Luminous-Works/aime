// Letter templates: the list is data, so what matters is that it is well formed
// and usable - unique ids, a name and a purpose on each, a body with a subject
// line and fields the writer is meant to fill in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEMPLATES, template } from "../src/templates.js";

test("templates: ids are unique and every entry is complete", () => {
  const ids = TEMPLATES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, "two templates share an id");
  for (const t of TEMPLATES) {
    assert.match(t.id, /^[a-z0-9-]+$/, t.id);
    assert.ok(t.name && t.use, t.id + " needs a name and a use");
    assert.ok(t.body.length > 80, t.id + " body is too short to be a letter");
  }
});

test("templates: each is a letter with a subject and something to fill in", () => {
  for (const t of TEMPLATES) {
    assert.match(t.body, /^Subject: /m, t.id + " has no subject line");
    assert.match(t.body, /\[[^\]]+\]/, t.id + " has no [field] to fill in");
    // Not the raw template markers that belong to the page's own string.
    assert.ok(!t.body.includes("${"), t.id + " looks like it was pasted from code");
  }
});

test("templates: looked up by id, and an unknown id is null", () => {
  assert.equal(template("follow-up").name, "Follow-up");
  assert.equal(template("nope"), null);
  assert.equal(template(""), null);
  assert.equal(template(undefined), null);
});
