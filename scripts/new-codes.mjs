#!/usr/bin/env node
// Make redeem codes: each is one free month of AIME (full use) for one person.
//
//   node scripts/new-codes.mjs 3          make three codes and print them once
//   node scripts/new-codes.mjs 3 --days 60
//
// Only a hash of each code is stored, so the printed list is the only copy.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createHash } from "node:crypto";

const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
export const makeCode = () => { const b = randomBytes(12); const c = [...b].map((x) => A[x % A.length]).join(""); return "AIME-" + c.slice(0, 4) + "-" + c.slice(4, 8) + "-" + c.slice(8, 12); };
export const hashOf = (code) => createHash("sha256").update("aime-code:" + String(code).toUpperCase().replace(/[^A-Z0-9]/g, "")).digest("hex");

function main(args) {
  const n = Math.max(1, Math.min(200, Number(args[0]) || 1));
  const di = args.indexOf("--days");
  const days = di >= 0 ? Math.max(1, Math.min(365, Number(args[di + 1]) || 30)) : 30;
  const codes = Array.from({ length: n }, makeCode);
  const now = new Date().toISOString();
  const q = "CREATE TABLE IF NOT EXISTS redeem_codes (hash TEXT PRIMARY KEY, days INTEGER NOT NULL, made_at TEXT NOT NULL, used_by TEXT, used_at TEXT);" +
    codes.map((c) => `INSERT INTO redeem_codes (hash, days, made_at) VALUES ('${hashOf(c)}', ${days}, '${now}');`).join("");
  // A file, not --command: on Windows the shell would split the SQL at every space.
  const dir = mkdtempSync(join(tmpdir(), "aime-codes-"));
  const file = join(dir, "codes.sql");
  writeFileSync(file, q);
  let r;
  try { r = spawnSync("npx", ["wrangler", "d1", "execute", "aime", "--remote", "--yes", "--file", file], { encoding: "utf8", shell: process.platform === "win32" }); }
  finally { rmSync(dir, { recursive: true, force: true }); }
  if (r.status !== 0) { console.error((r.stdout || "") + (r.stderr || "")); process.exit(1); }
  console.log("\n" + n + " code" + (n > 1 ? "s" : "") + ", " + days + " days each. This list is the only copy:\n");
  for (const c of codes) console.log("  " + c);
  console.log("\nThey redeem at https://aime-site-bxe.pages.dev/redeem after signing up on the Join page.");
}
import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
