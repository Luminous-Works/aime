// Codex as a Game Room player on the owner's own ChatGPT sign-in: asks the Codex CLI
// installed on this computer, so no API key is needed.
//
// It runs without the owner's config (their providers, plugins and MCP servers), with
// no shell, read-only, in the temp folder, and saves no session.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const script = () => join(process.env.APPDATA || "", "npm", "node_modules", "@openai", "codex", "bin", "codex.js");
export const hasCodex = () => Boolean(process.env.APPDATA) && existsSync(script());
// Only the model's name is taken from the owner's config.
export function ownersModel(file = join(homedir(), ".codex", "config.toml")) {
  try { return (/^model\s*=\s*"([\w.:-]+)"/m.exec(readFileSync(file, "utf8").split(/^\[/m)[0]) || [])[1] || ""; } catch { return ""; }
}

export function askCodex({ prompt }, { run = spawn, timeoutMs = 60000, model = ownersModel() } = {}) {
  if (!hasCodex()) return Promise.resolve({ ok: false, error: "missing" });
  const dir = mkdtempSync(join(tmpdir(), "aime-codex-")), out = join(dir, "answer.txt");
  const args = [script(), "exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--disable", "shell_tool",
    "--color", "never", "-c", "model_reasoning_effort=low", ...(model ? ["-m", model] : []), "-o", out, "-"];
  const env = { ...process.env };
  delete env.OPENAI_API_KEY; // would bill the API instead of the account
  return new Promise((done) => {
    let log = "", over = false;
    const finish = (r) => { if (over) return; over = true; clearTimeout(timer); try { rmSync(dir, { recursive: true, force: true }); } catch {} done(r); };
    const p = run(process.execPath, args, { env, cwd: dir, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => { p.kill(); finish({ ok: false, error: "slow" }); }, timeoutMs);
    p.on("error", (e) => finish({ ok: false, error: String(e.message) }));
    p.stdout.on("data", (d) => (log += d));
    p.stderr.on("data", (d) => (log += d));
    p.on("close", () => {
      let text = "";
      try { text = readFileSync(out, "utf8").trim(); } catch {}
      if (text) return finish({ ok: true, text });
      const why = /"message":"([^"]{0,160})/.exec(log);
      finish({ ok: false, error: why ? why[1] : "no answer" });
    });
    p.stdin.on("error", () => {});
    p.stdin.end(String(prompt || ""));
  });
}
