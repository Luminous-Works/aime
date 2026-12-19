// Pack the alert sounds into src/alert-sounds.js, small enough to live in the Worker.
//   node scripts/make-sounds.mjs     (needs ffmpeg)
// The WAVs under docs/ are the originals; run this after changing or adding one.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const soft = ["dewdrop", "glow", "pearl", "sunrise", "lantern", "feather"].map((n) => [n, "soft-pings/" + n]);
const glm = ["telemetry", "telemetry-deep", "glass-bell", "wordmark", "perseus"].map((n) => ["glm-" + n, "ping-contest/glm/glm-" + n]);
const claude = ["knock", "pan", "gust"].map((n) => ["claude-" + n, "ping-contest/claude/claude-" + n]);
const out = [...soft, ...glm, ...claude].map(([id, f]) => {
  const mp3 = execFileSync("ffmpeg", ["-v", "error", "-i", join(root, "docs", f + ".wav"), "-ac", "1", "-b:a", "96k", "-map_metadata", "-1", "-f", "mp3", "-"], { maxBuffer: 1 << 24 });
  return `  ${JSON.stringify(id)}: "${mp3.toString("base64")}",`;
});
writeFileSync(join(root, "src", "alert-sounds.js"), `// Made by scripts/make-sounds.mjs from the WAVs in docs/. Do not edit by hand.\nexport const SOUNDS = {\n${out.join("\n")}\n};\n`);
console.log(out.length + " sounds, " + Math.round(out.join("").length / 1024) + " KB");
