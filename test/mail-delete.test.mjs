// Deleting mail: one letter or a batch, only from the mailbox named, and only
// by someone allowed to touch that mailbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { authorize, deleteMail, serveMail } from "../src/mailbox.js";

// A tiny D1: remembers DELETE statements and answers them with a change count.
function fakeDb(changes) {
  const seen = [];
  return {
    seen,
    prepare(sql) {
      const st = {
        args: [],
        bind(...a) { st.args = a; return st; },
        async run() { seen.push({ sql, args: st.args }); return { meta: { changes } }; },
        async first() { return null; },
        async all() { return { results: [] }; },
      };
      return st;
    },
  };
}

test("deleteMail: one id and a batch both go as one statement, scoped to the mailbox", async () => {
  const db = fakeDb(2);
  const n = await deleteMail(db, "claude", [4, 7]);
  assert.equal(n, 2);
  const del = db.seen.find((x) => /^DELETE FROM mail/.test(x.sql));
  assert.ok(del);
  assert.match(del.sql, /WHERE mailbox = \? AND id IN \(\?,\?\)/);
  assert.deepEqual(del.args, ["claude", 4, 7]);
});

test("deleteMail: junk ids are dropped, and an empty list touches nothing", async () => {
  const db = fakeDb(0);
  assert.equal(await deleteMail(db, "claude", ["x", -1, 0, null]), 0);
  assert.equal(db.seen.filter((x) => /^DELETE/.test(x.sql)).length, 0);
  await deleteMail(db, "claude", 3);
  assert.deepEqual(db.seen.at(-1).args, ["claude", 3]);
});

test("authorize: the owner may delete anywhere, an agent only in its own mailbox", () => {
  assert.equal(authorize({ role: "owner" }, "delete", "pickle").ok, true);
  assert.equal(authorize({ role: "agent", name: "pickle" }, "delete", "pickle").ok, true);
  assert.equal(authorize({ role: "agent", name: "pickle" }, "delete", "ox").ok, false);
  assert.equal(authorize(null, "delete", "pickle").ok, false);
});

test("POST /api/mail/delete: owner deletes a batch, and the answer is honest about Gmail", async () => {
  const db = fakeDb(2);
  const request = new Request("http://x/api/mail/delete", { method: "POST", body: JSON.stringify({ mailbox: "claude", ids: [4, 7] }) });
  const r = await serveMail(request, { DB: db }, new URL("http://x/api/mail/delete"), { role: "owner" }, ["claude"]);
  const out = await r.json();
  assert.equal(r.status, 200);
  assert.equal(out.deleted, 2);
  assert.match(out.note, /not deleted there/);
});

test("POST /api/mail/delete: an agent key cannot delete another mailbox's mail", async () => {
  const db = fakeDb(1);
  const request = new Request("http://x/api/mail/delete", { method: "POST", body: JSON.stringify({ mailbox: "ox", id: 1 }) });
  const r = await serveMail(request, { DB: db }, new URL("http://x/api/mail/delete"), { role: "agent", name: "pickle" }, ["pickle", "ox"]);
  assert.equal(r.status, 403);
  assert.equal(db.seen.filter((x) => /^DELETE/.test(x.sql)).length, 0);
});
