// The Worker's route order in src/index.js: a route placed after another
// branch's unconditional return answers 404 forever. Found that way once:
// /api/inboxes and /api/desk did, because the templates route sat between them
// and the MCP branch's return - and the branch had no braces, so its return was
// the last thing the block did.
//
// The entry cannot be loaded in node (the agents package needs the Workers
// runtime), so this reads the source and checks its structure: every route in
// the /api block must be a top-level statement, and no unguarded top-level
// return may come before another one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export function unreachableRoutes(source) {
  const block = source.slice(
    source.indexOf('if (url.pathname.startsWith("/api/mail/"))'),
    source.indexOf('if (who.role !== "owner") return')
  );
  // split into top-level statements by brace depth
  let depth = 0;
  let current = "";
  const statements = [];
  for (const ch of block) {
    current += ch;
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "\n" && depth === 0) {
      statements.push(current);
      current = "";
    }
  }
  if (current.trim()) statements.push(current);

  let hidden = "";
  const problems = [];
  for (const stmt of statements) {
    const route = (stmt.match(/url\.pathname\.startsWith\("(\/api\/[a-z]+)/) || stmt.match(/url\.pathname === "(\/api\/[a-z/-]+)"/) || [])[1];
    if (route && hidden) problems.push(route + " sits after " + hidden);
    if (/^\s*return /.test(stmt)) hidden = route || "a bare return";
  }
  return problems;
}

test("every /api route in index.js is reachable: none sits after another branch's return", () => {
  const s = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.deepEqual(unreachableRoutes(s), []);
});

test("the checker itself catches a hidden route", () => {
  // the shape of the bug as it was: a branch whose return ends the block, then more routes
  const broken = [
    'if (url.pathname.startsWith("/api/mail/")) return serveMail();',
    'if (url.pathname.startsWith("/api/mcp/"))',
    '  if (url.pathname === "/api/mcp/catalog") return catalog();',
    'return serveMcp();',
    'if (url.pathname.startsWith("/api/inboxes")) return serveInboxes();',
    'if (who.role !== "owner") return',
  ].join("\n");
  assert.deepEqual(unreachableRoutes(broken), ["/api/inboxes sits after a bare return"]);
});
