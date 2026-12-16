// The glass look is only worth having if it can be read: white and the softer inks
// over a sheet of glass, over every colour of both skies. And the connectors' side
// that needs no network: what is refused, what is kept, what starts switched off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EVENING, NIGHT, GLASS_CSS, INK, SHEET } from "../src/glass-view.js";
import { CONNECTORS_CSS } from "../src/connectors-view.js";
import { CONNECTORS } from "../src/connectors-catalog.js";
import { beginSignIn, connectorToken, finishSignIn, safeUrl } from "../src/connector-auth.js";
import { mergeTools, scopedTools } from "../src/mcp.js";
import { createHub, hubToken, openInBrowser, serve } from "../scripts/mail-hub.mjs";
import { renderConsole } from "../src/console.js";

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));
const over = (top, a, under) => top.map((v, i) => v * a + under[i] * (1 - a));
const light = (c) => { const l = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test("every ink can be read on glass, over the brightest of either sky", () => {
  for (const s of [EVENING, NIGHT]) for (const back of [...s.sky.map((x) => x[1]), s.glow, ...s.hills]) {
    const sheet = over(SHEET.slice(0, 3), SHEET[3], rgb(back)), card = over([255, 255, 255], 0.07, sheet);
    for (const ink of ["text", "dim", "muted", "accent", "gold"]) assert.ok(contrast(rgb(INK[ink]), card) >= 4.5, `${ink} over ${back}: ${contrast(rgb(INK[ink]), card).toFixed(2)}`);
  }
});

test("the page carries both, once, and no other glass", () => {
  const html = renderConsole();
  assert.equal(html.split(GLASS_CSS).length, 2);
  assert.equal(html.split(CONNECTORS_CSS).length, 2);
  assert.ok(!/^html(\[data-theme=light\])?\[data-surface=glass\]/m.test(html));
});

test("a secret goes to https or to this computer, and nowhere else", async () => {
  assert.ok(safeUrl("https://mcp.notion.com/mcp") && safeUrl("http://127.0.0.1:8811/mcp"));
  for (const bad of ["http://mcp.notion.com", "javascript:alert(1)", "file:///etc/passwd", "http://127.0.0.1.evil.example", ""]) assert.equal(safeUrl(bad), null, bad);
  assert.match((await beginSignIn({}, { name: "x", url: "https://x.test" }, "https://aime.example")).error, /AIME Desktop/);
  assert.equal((await finishSignIn({}, new URL("http://127.0.0.1/oauth/callback?code=1&state=short"))).ok, false);
  for (const c of CONNECTORS) assert.ok(safeUrl(c.url) && ["browser", "token", "app", "closed"].includes(c.signin) && (c.signin !== "closed" || c.why));
});

test("a tool that can change things is off until someone turns it on", () => {
  const fresh = [{ name: "find", read: true }, { name: "drop", read: false }, { name: "unsaid" }];
  const first = mergeTools(fresh, [], true);
  assert.deepEqual(first.map((t) => t.on), [true, false, false]);
  assert.deepEqual(mergeTools(fresh, [{ name: "drop", on: true }, { name: "find", on: false }], true).map((t) => t.on), [false, true, false]);
  assert.deepEqual(mergeTools(fresh, [], false), fresh); // a server added the old way keeps working as it did
  assert.deepEqual(scopedTools([{ name: "s", enabled: true, agents: ["aime"], tools: first }], "owner").map((t) => t.tool), ["find"]);
  assert.deepEqual(scopedTools([{ name: "s", enabled: true, agents: ["aime"], tools: first }], "claude"), []);
});

test("tokens are kept encrypted, for one address only, and forgotten when asked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aime-conn-")), key = randomBytes(32);
  const server = serve(createHub({ data: dir, key }), hubToken("secret"));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const env = { AIME_ADMIN_TOKEN: "secret", AIME_MAILHUB: "http://127.0.0.1:" + server.address().port };
  const hub = createHub({ data: dir, key });
  await hub.handle("/secret/set", { name: "mcp:notion", value: { url: "https://a.test/mcp", access: "tok-123" } });
  assert.ok(!readFileSync(join(dir, "connectors.json"), "utf8").includes("tok-123"));
  assert.equal((await hub.handle("/secret/set", { name: "__proto__", value: 1 })).ok, false);
  assert.equal((await hub.handle("/secret/get", { name: "constructor" })).value, null);
  // Opened again from disk, then with the wrong key: a fresh sign-in, not an error.
  const again = createHub({ data: dir, key });
  assert.equal((await again.handle("/secret/get", { name: "mcp:notion" })).value.access, "tok-123");
  assert.equal((await createHub({ data: dir, key: randomBytes(32) }).handle("/secret/get", { name: "mcp:notion" })).value, null);
  await fetch(env.AIME_MAILHUB + "/secret/set", { method: "POST", headers: { authorization: "Bearer " + hubToken("secret") }, body: JSON.stringify({ name: "mcp:notion", value: { url: "https://a.test/mcp", access: "tok-123" } }) });
  assert.equal(await connectorToken(env, { name: "notion", url: "https://a.test/mcp" }), "tok-123");
  assert.equal(await connectorToken(env, { name: "notion", url: "https://elsewhere.test/mcp" }), "");
  server.close();
  rmSync(dir, { recursive: true });
});

test("the browser is opened on web pages only, as one argument and without a shell", async () => {
  const ran = [];
  const run = (cmd, args, o) => { ran.push([cmd, args, o.shell]); return { once(e, f) { if (e === "spawn") f(); }, unref() {} }; };
  assert.equal((await openInBrowser("https://a.test/x?a=1&b=calc", run, "win32")).ok, true);
  assert.deepEqual(ran, [["rundll32.exe", ["url.dll,FileProtocolHandler", "https://a.test/x?a=1&b=calc"], undefined]]);
  for (const bad of ["file:///C:/x.exe", "calc.exe", "http://a.test", "ms-settings:"]) assert.equal((await openInBrowser(bad, run, "win32")).ok, false);
  assert.equal(ran.length, 1);
});
