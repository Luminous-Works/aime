// Claude in AIME Chat on the owner's own Claude account: asks the Claude Code
// installed and signed in on this computer, so no API key or API credit is needed.
//
// It gets no tools, none of the owner's settings, memory or MCP servers, and it
// saves no session: it can only answer with words.
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

export const ARGS = ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--effort", "low", "--output-format", "text"];

export function askClaudeCode({ system, prompt }, { run = spawn, timeoutMs = 60000 } = {}) {
  const env = { ...process.env };
  // An API key left in the environment would bill the API instead of the account.
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.CLAUDECODE;
  return new Promise((done) => {
    let out = "", err = "", over = false;
    const finish = (r) => { if (!over) { over = true; clearTimeout(timer); done(r); } };
    let p;
    try {
      p = run("claude", [...ARGS, "--system-prompt", String(system || "")], { env, cwd: tmpdir(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (e) {
      return done({ ok: false, error: "missing" });
    }
    const timer = setTimeout(() => { p.kill(); finish({ ok: false, error: "slow" }); }, timeoutMs);
    p.on("error", (e) => finish({ ok: false, error: e.code === "ENOENT" ? "missing" : String(e.message) }));
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => finish(code === 0 && out.trim() ? { ok: true, text: out.trim() } : { ok: false, error: (out + err).trim().slice(0, 300) || "exit " + code }));
    p.stdin.on("error", () => {});
    p.stdin.end(String(prompt || ""));
  });
}
