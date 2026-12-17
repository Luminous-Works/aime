import { test } from "node:test";
import assert from "node:assert/strict";
import { scanSenders, trashMessages, restoreMessages } from "../lib/gmail.mjs";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
async function withFetch(fn, run) { const real = globalThis.fetch; globalThis.fetch = fn; try { return await run(); } finally { globalThis.fetch = real; } }

test("the inbox is gathered by sender, and what Google turned away is asked for again", async () => {
  let batches = 0;
  const r = await withFetch(async (u, init) => {
    u = String(u);
    if (u.includes("/labels/INBOX")) return json({ messagesTotal: 6400 });
    if (u.includes("/messages?")) { assert.match(u, /labelIds=INBOX/); return json({ messages: [{ id: "a" }, { id: "b" }, { id: "c" }], nextPageToken: "n2" }); }
    assert.ok(u.endsWith("/batch/gmail/v1"));
    batches++;
    const asked = [...init.body.matchAll(/messages\/(\w+)\?/g)].map((m) => m[1]);
    const part = (id) => id === "c" && batches === 1
      ? "HTTP/1.1 429 Too Many\r\nContent-Type: application/json\r\n\r\n" + JSON.stringify({ error: { code: 429 } })
      : "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n" + JSON.stringify({ id, internalDate: "1766000000000", payload: { headers: [{ name: "From", value: id === "b" ? "Dee <dee@x.co>" : '"Synth News" <News@synth.co>' }, { name: "Subject", value: "Sale {50%}" }, ...(id === "b" ? [] : [{ name: "List-Unsubscribe", value: "<mailto:u@synth.co>, <https://synth.co/u?x=1>" }, { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" }])] } });
    return new Response(asked.map((id) => "--batch_1\r\nContent-Type: application/http\r\n\r\n" + part(id) + "\r\n").join("") + "--batch_1--", { headers: { "content-type": "multipart/mixed; boundary=batch_1" } });
  }, () => scanSenders("t", {}, async () => {}));
  assert.equal(batches, 2); assert.equal(r.total, 6400); assert.equal(r.next, "n2"); assert.equal(r.seen, 3); assert.equal(r.missed, 0);
  const s = r.rows.find((x) => x.addr === "news@synth.co");
  assert.equal(s.count, 2); assert.equal(s.name, "Synth News"); assert.equal(s.out.post, "https://synth.co/u?x=1");
  assert.deepEqual(r.rows.find((x) => x.addr === "dee@x.co").out, {});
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
