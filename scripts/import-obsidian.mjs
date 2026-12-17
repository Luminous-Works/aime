#!/usr/bin/env node
// Import an Obsidian vault into AIME's long-term memory through the Obsidian connector.
// Usage:
//   node scripts/import-obsidian.mjs <vault-folder> [--base http://127.0.0.1:8787] --addr you@example.com
// Auth: owner password from AIME_PASSWORD, or --user/--password (default owner / localdev for wrangler dev).
// Only .md files are sent, skipping .obsidian/ and any dot folder. Re-running is safe: facts are deduped.
const [vault, ...rest] = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = rest.indexOf("--" + name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
};
if (!vault) {
  console.error("usage: node scripts/import-obsidian.mjs <vault-folder> [--base URL] [--addr EMAIL] [--user NAME] [--password PW]");
  process.exit(1);
}
const base = opt("base", "http://127.0.0.1:8787").replace(/\/$/, "");
const addr = opt("addr", process.env.AIME_OWNER || "");
if (!addr) { console.error("Say whose notes these are: --addr you@example.com"); process.exit(1); }
const user = opt("user", "owner");
const password = opt("password", process.env.AIME_PASSWORD || "localdev");
const auth = "Basic " + Buffer.from(user + ":" + password).toString("base64");

const { readdir, readFile } = await import("node:fs/promises");
const { join } = await import("node:path");

async function walk(dir, root = dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p, root)));
    else if (/\.md$/i.test(e.name)) {
      const content = await readFile(p, "utf8");
      out.push({ path: p.slice(root.length + 1).replace(/\\/g, "/"), content });
    }
  }
  return out;
}

const files = await walk(vault);
console.log("notes found:", files.length);
const r = await fetch(base + "/api/connectors/obsidian", {
  method: "POST",
  headers: { authorization: auth, "content-type": "application/json" },
  body: JSON.stringify({ addr, files }),
});
console.log(r.status, await r.text());
const back = await fetch(base + "/api/memory?addr=" + encodeURIComponent(addr), { headers: { authorization: auth } });
const rows = await back.json();
console.log("memory now holds:", rows.length, "facts for", addr);
rows.slice(0, 10).forEach((x) => console.log("  [" + (x.source || "?") + "] " + x.fact));
