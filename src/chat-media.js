// Pictures and sound in AIME Chat. A file lives in this AIME's own database, in
// pieces (one row may only be so big), and is served only to people in the room.
// The line in the room is its marker, [[media <id> <image|audio> <name>]].

export const MEDIA_TYPES = { "image/png": "image", "image/jpeg": "image", "image/gif": "image", "image/webp": "image", "audio/mpeg": "audio", "audio/mp3": "audio", "audio/wav": "audio", "audio/x-wav": "audio", "audio/wave": "audio", "audio/ogg": "audio", "audio/webm": "audio", "audio/mp4": "audio", "audio/x-m4a": "audio", "audio/aac": "audio", "audio/flac": "audio", "audio/x-flac": "audio" };
export const MEDIA_MAX = 15 * 1024 * 1024;
const PIECE = 600000; // bytes; as base64 it stays under a row's limit

async function ensureMedia(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS chat_media (id INTEGER PRIMARY KEY AUTOINCREMENT, author TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS chat_media_parts (media INTEGER NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (media, n))").run();
}
const cleanName = (s) => String(s || "").replace(/[\[\]\r\n\t<>"]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "file";

/** Keep one file. Returns { ok, id, marker } or why not. */
export async function keepMedia(db, { author, name, type, bytes }) {
  const t = String(type || "").split(";")[0].trim().toLowerCase(), kind = Object.hasOwn(MEDIA_TYPES, t) ? MEDIA_TYPES[t] : "";
  if (!kind) return { ok: false, error: "Chat takes pictures (PNG, JPG, GIF, WebP) and sound (MP3, WAV, M4A, OGG, FLAC)." };
  if (!bytes.length) return { ok: false, error: "That file is empty." };
  if (bytes.length > MEDIA_MAX) return { ok: false, error: "That file is over 15 MB." };
  await ensureMedia(db);
  const n = cleanName(name), row = await db.prepare("INSERT INTO chat_media (author, name, type, size, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(author, n, t, bytes.length, new Date().toISOString()).first();
  for (let i = 0, at = 0; at < bytes.length; i++, at += PIECE) await db.prepare("INSERT INTO chat_media_parts (media, n, data) VALUES (?, ?, ?)").bind(row.id, i, Buffer.from(bytes.subarray(at, at + PIECE)).toString("base64")).run();
  return { ok: true, id: row.id, marker: `[[media ${row.id} ${kind} ${n}]]` };
}

export async function serveMedia(db, id, range = "") {
  await ensureMedia(db);
  const m = await db.prepare("SELECT type, size FROM chat_media WHERE id = ?").bind(Number(id)).first();
  if (!m) return new Response("not found", { status: 404 });
  const { results } = await db.prepare("SELECT data FROM chat_media_parts WHERE media = ? ORDER BY n").bind(Number(id)).all();
  const all = Buffer.concat(results.map((r) => Buffer.from(r.data, "base64")));
  const headers = { "content-type": m.type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "accept-ranges": "bytes" };
  // A player asks for a stretch, so that it can jump about in a song.
  const r = /^bytes=(\d+)-(\d*)$/.exec(range || "");
  if (r && Number(r[1]) < all.length) {
    const from = Number(r[1]), to = Math.min(r[2] ? Number(r[2]) : all.length - 1, all.length - 1);
    if (to >= from) return new Response(all.subarray(from, to + 1), { status: 206, headers: { ...headers, "content-range": `bytes ${from}-${to}/${all.length}` } });
  }
  return new Response(all, { headers });
}
