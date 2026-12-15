// Serve the website folder (site/) for a look in a browser, with no build.
//
//   node scripts/serve-site.mjs [port]
//
// The API routes under site/functions need the Pages runtime and a D1
// database, so they are not run here: the pages that call them show their
// "not available right now" message instead. Used by .claude/launch.json.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const root = normalize(join(process.cwd(), "site"));
const port = Number(process.argv[2]) || 8789;
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

async function resolveFile(urlPath) {
  let p = decodeURIComponent(urlPath.split("?")[0]);
  if (p.endsWith("/")) p += "index.html";
  const full = normalize(join(root, p));
  // never serve outside site/
  if (!full.startsWith(root + sep) && full !== root) return null;
  try {
    const s = await stat(full);
    if (s.isDirectory()) return resolveFile(p + "/");
    return full;
  } catch (e) {
    return null;
  }
}

createServer(async (req, res) => {
  const file = await resolveFile(req.url || "/");
  if (!file) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found: " + req.url + "\n(the site's API routes need the Pages runtime; see site/README.md)");
    return;
  }
  const body = await readFile(file);
  res.writeHead(200, { "content-type": types[extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" });
  res.end(body);
}).listen(port, "127.0.0.1", () => console.log("AIME site on http://127.0.0.1:" + port));
