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
// `npm run build` runs it first, so an installer always carries today's server.
// The whole folder ships (tauri.conf.json names the folder, not its files), which
// is why it is made from nothing each time and checked at the end: whatever is
// in it lands on every customer's computer.
import { copyFileSync, cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { customerConfig, OURS } from "./customer-config.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..", "..");
// Inside src-tauri because Tauri resolves resource paths relative to the config
// file, and a pattern that matches nothing fails the build.
const out = join(project, "desktop", "src-tauri", "aime-server");

if (!existsSync(join(project, "wrangler.jsonc"))) {
  console.error("Not an AIME project folder: " + project);
  process.exit(1);
}
// What must never ship: this machine's keys, and the mail in its database.
const PRIVATE = [".dev.vars", ".env", ".wrangler"];
if (PRIVATE.some((name) => existsSync(join(out, name)))) {
  // Somebody ran AIME out of this folder, so it may hold real mail: kept, aside.
  const aside = out + "-kept-" + Date.now();
  renameSync(out, aside);
  console.warn("The old aime-server held private data. It was moved to " + aside);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Source and config.
// scripts/ too: the Gmail bridge and the mail reader are started from it.
for (const name of ["src", "scripts", "package.json", "package-lock.json", "schema.sql"]) {
  const from = join(project, name);
  if (existsSync(from)) cpSync(from, join(out, name), { recursive: true });
}
// The customer's own settings file: an AIME that belongs to nobody yet. The
// owner's name and address are typed in Settings > You; nothing of ours ships,
// least of all an address of ours that their AIME would obey.
writeFileSync(join(out, "wrangler.jsonc"), JSON.stringify(customerConfig(), null, 2) + "\n");
// The production dependencies, installed here, plus wrangler: it is a dev
// dependency of the Worker but it is what RUNS the server, so the shipped app
// cannot start AIME without it.
execSync("npm install --omit=dev --no-audit --no-fund", { cwd: out, stdio: "inherit" });
execSync("npm install --no-save --no-audit --no-fund wrangler@^4.149.0", { cwd: out, stdio: "inherit" });

// Node itself, so a customer needs nothing installed first. It is the one
// running this script, and the app looks for it here before anywhere else.
if (process.platform === "win32") copyFileSync(process.execPath, join(out, "node.exe"));

// What ships is what ran: record where it came from.
let rev = "";
try { rev = execSync("git rev-parse --short HEAD", { cwd: project }).toString().trim(); } catch (e) { /* not a checkout */ }
writeFileSync(
  join(out, "STAGED.txt"),
  "Staged from " + project + "\n" + (rev ? "at commit " + rev + "\n" : "") + "on " + new Date().toISOString() + "\n"
);
for (const name of PRIVATE) {
  if (existsSync(join(out, name))) {
    console.error("STOP: " + name + " is in the folder that ships to customers.");
    process.exit(1);
  }
}
for (const mark of OURS) {
  if (readFileSync(join(out, "wrangler.jsonc"), "utf8").toLowerCase().includes(mark)) {
    console.error("STOP: our own \"" + mark + "\" is in the settings that ship to customers.");
    process.exit(1);
  }
}
for (const need of ["src/index.js", "wrangler.jsonc", "node_modules/wrangler/bin/wrangler.js"]) {
  if (!existsSync(join(out, need))) {
    console.error("STOP: the staged server has no " + need + ", so it could not start.");
    process.exit(1);
  }
}
console.log("aime-server staged at " + out + (rev ? " (commit " + rev + ")" : ""));
