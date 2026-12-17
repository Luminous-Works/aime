import { test } from "node:test";
import assert from "node:assert/strict";
import { scanSenders, trashMessages, restoreMessages } from "../lib/gmail.mjs";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
async function withFetch(fn, run) { const real = globalThis.fetch; globalThis.fetch = fn; try { return await run(); } finally { globalThis.fetch = real; } }

test("a few letters name the senders, and each sender's whole pile comes with them", async () => {
  let batches = 0; const lists = [];
  const f = async (u, init) => {
    u = String(u);
    if (u.includes("/messages?")) {
      const q = new URL(u).searchParams; assert.equal(q.get("labelIds"), "INBOX"); lists.push(q.get("q"));
      if (!q.get("q")) return json({ messages: [{ id: "a" }, { id: "b" }], nextPageToken: "n2" });
      return json({ messages: q.get("q") === "from:news@synth.co" ? [{ id: "a" }, { id: "x" }, { id: "y" }] : [{ id: "b" }] });
    }
    batches++;
    const asked = [...init.body.matchAll(/messages\/(\w+)\?/g)].map((m) => m[1]);
    const part = (id) => id === "b" && batches === 1 ? "HTTP/1.1 429 Too Many\r\n\r\n" + JSON.stringify({ error: { code: 429 } })
      : "HTTP/1.1 200 OK\r\n\r\n" + JSON.stringify({ id, internalDate: "1766000000000", payload: { headers: [{ name: "From", value: id === "b" ? "Dee <dee@x.co>" : '"Synth News" <News@synth.co>' }, { name: "Subject", value: "Sale {50%}" }, ...(id === "b" ? [] : [{ name: "List-Unsubscribe", value: "<mailto:u@synth.co>, <https://synth.co/u?x=1>" }, { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" }])] } });
    return new Response(asked.map((id) => "--batch_1\r\nContent-Type: application/http\r\n\r\n" + part(id) + "\r\n").join("") + "--batch_1--", { headers: { "content-type": "multipart/mixed; boundary=batch_1" } });
  };
  assert.deepEqual(await withFetch(f, () => scanSenders("t", {})), { ok: true, ids: ["a", "b"], next: "n2", cost: 5 });
  const r = await withFetch(f, () => scanSenders("t", { ids: ["a", "b"] }, async () => {}));
  assert.equal(batches, 2); assert.equal(r.cost, 50);
  const s = r.rows.find((x) => x.addr === "news@synth.co");
  assert.deepEqual(s.ids, ["a", "x", "y"]); assert.equal(s.count, 3); assert.equal(s.name, "Synth News"); assert.equal(s.out.post, "https://synth.co/u?x=1");
  assert.deepEqual(r.rows.find((x) => x.addr === "dee@x.co").ids, ["b"]);
});
test("when Google says slow down, so does the answer", async () => {
  const r = await withFetch(async () => new Response("{}", { status: 429 }), () => scanSenders("t", { ids: ["a"] }, async () => {}));
  assert.equal(r.ok, false); assert.equal(r.busy, true);
});
test("trash is a label, and putting back takes it off again", async () => {
  const sent = [];
  const f = async (u, init) => { assert.ok(String(u).endsWith("/messages/batchModify")); sent.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); };
  const t = await withFetch(f, () => trashMessages("t", { ids: ["a", "a", "b", "../x"] }));
  assert.equal(t.moved, 2); assert.deepEqual(sent[0], { ids: ["a", "b"], addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] });
  assert.equal((await withFetch(f, () => restoreMessages("t", { undo: t.undo }))).moved, 2);
  assert.deepEqual(sent[1].removeLabelIds, ["TRASH"]);
});
test("without the permission, Google's reason comes back", async () => {
  const r = await withFetch(async () => json({ error: { message: "Request had insufficient authentication scopes." } }, 403), () => trashMessages("t", { ids: ["a"] }));
  assert.match(r.error, /insufficient/);
});
