// Draws AIME Desktop's icon with no image library: an RGBA raster of an
// envelope on the AIME dark background with a green "A", encoded as PNG by hand
// (zlib is in Node), then written as 32/128/256 px PNGs and a Windows .ico.
//
//   node scripts/make-icons.mjs
//
// Output: src-tauri/icons/{32x32.png,128x128.png,128x128@2x.png,icon.png,icon.ico}
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "icons");
const BG = [2, 6, 9, 255];        // --bg
const GREEN = [46, 204, 113, 255]; // --green
const INK = [232, 244, 237, 255];  // letter paper

// A 5x7 glyph for "A", the mark's only letter.
const A = ["01110", "10001", "10001", "11111", "10001", "10001", "10001"];

function render(size) {
  const px = Buffer.alloc(size * size * 4);
  const put = (x, y, c) => { const i = (y * size + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = c[3]; };
  const s = size / 32; // everything below is laid out on a 32-unit grid
  const inRound = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || y < y0 || x >= x1 || y >= y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / s, v = y / s; // 32-unit coordinates
    if (!inRound(u, v, 0, 0, 32, 32, 7)) { put(x, y, [0, 0, 0, 0]); continue; }
    put(x, y, BG);
    // Envelope: 8..24 wide, 9..23 tall.
    const inEnv = inRound(u, v, 8, 9, 24, 23, 1.2);
    const flap = v >= 9 && v <= 16 && Math.abs(u - 16) <= (v - 9) * 0.86 + 0.8;
    if (inEnv && !flap) put(x, y, INK);
    // The green "A" on the paper part of the envelope, below the flap.
    const gx = 13.6, gy = 16.4, gw = 4.8 / 5, gh = 6.2 / 7; // glyph cell size
    const col = Math.floor((u - gx) / gw), row = Math.floor((v - gy) / gh);
    if (col >= 0 && col < 5 && row >= 0 && row < 7 && A[row][col] === "1" && inEnv) put(x, y, GREEN);
  }
  return px;
}

function png(size) {
  const px = render(size);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// Windows .ico holding one or more PNG images (PNG-in-ICO is supported since Vista).
function ico(sizes) {
  const images = sizes.map((n) => png(n));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = head.length;
  sizes.forEach((n, i) => {
    const e = 6 + 16 * i;
    head[e] = n >= 256 ? 0 : n; head[e + 1] = n >= 256 ? 0 : n; // 0 means 256
    head[e + 2] = 0; head[e + 3] = 0;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(images[i].length, e + 8); head.writeUInt32LE(off, e + 12);
    off += images[i].length;
  });
  return Buffer.concat([head, ...images]);
}

mkdirSync(OUT, { recursive: true });
const files = {
  "32x32.png": png(32), "128x128.png": png(128), "128x128@2x.png": png(256),
  "icon.png": png(512), "icon.ico": ico([16, 32, 48, 256]),
};
for (const [name, data] of Object.entries(files)) {
  writeFileSync(join(OUT, name), data);
  console.log(name, data.length, "bytes");
}
