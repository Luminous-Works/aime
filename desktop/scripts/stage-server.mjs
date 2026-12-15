// Put AIME's server beside the app so the installer ships it:
//
//   node scripts/stage-server.mjs
//
// Copies the Worker's source and its production dependencies into
// desktop/aime-server/, which tauri.conf.json bundles as a resource. The app
// looks for <install>\aime-server first (src-tauri/src/lib.rs server_dir), so a
// customer's install runs the AIME that was shipped with it, not a project
// folder that happens to be nearby.
//
// Run it before `tauri build` whenever the server's source changed.
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..", "..");
// Inside src-tauri because Tauri resolves resource paths relative to the config
// file, and a pattern that matches nothing fails the build.
const out = join(project, "desktop", "src-tauri", "aime-server");

if (!existsSync(join(project, "wrangler.jsonc"))) {
  console.error("Not an AIME project folder: " + project);
  process.exit(1);
}
if (existsSync(join(out, "node_modules"))) rmSync(join(out, "node_modules"), { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Source and config.
// scripts/ too: the Gmail bridge and the mail reader are started from it.
for (const name of ["src", "scripts", "package.json", "package-lock.json", "wrangler.jsonc", "schema.sql"]) {
  const from = join(project, name);
  if (existsSync(from)) cpSync(from, join(out, name), { recursive: true });
}
// The production dependencies, installed here, plus wrangler: it is a dev
// dependency of the Worker but it is what RUNS the server, so the shipped app
// cannot start AIME without it.
execSync("npm install --omit=dev --no-audit --no-fund", { cwd: out, stdio: "inherit" });
execSync("npm install --no-save --no-audit --no-fund wrangler@^4.149.0", { cwd: out, stdio: "inherit" });

// What ships is what ran: record where it came from.
let rev = "";
try { rev = execSync("git rev-parse --short HEAD", { cwd: project }).toString().trim(); } catch (e) { /* not a checkout */ }
writeFileSync(
  join(out, "STAGED.txt"),
  "Staged from " + project + "\n" + (rev ? "at commit " + rev + "\n" : "") + "on " + new Date().toISOString() + "\n"
);
console.log("aime-server staged at " + out + (rev ? " (commit " + rev + ")" : ""));
