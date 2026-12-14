// Draws AIME Desktop's icon with no image library: an RGBA raster of the
// LUMINA.AEROSPACE lambda brand mark, white and centred, on a rounded tile of
// Deep Cavity Obsidian - then encoded as PNG by hand (zlib is in Node), and
// written as 32/128/256/512 px PNGs and a Windows .ico.
//
//   node scripts/make-icons.mjs
//
// Output: src-tauri/icons/{32x32.png,128x128.png,128x128@2x.png,icon.png,icon.ico}
// The lambda geometry is components/Lambda Logo/lambda.svg (viewBox 32x32),
// rasterised here at 4 sub-samples per pixel.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "icons");
const OBSIDIAN = [2, 6, 9];   // Deep Cavity Obsidian, the ground of the livery
// The ring is drawn at full saturation and made wider (see render): at 16px a
// 1px dark-on-dark tile is invisible on a light wallpaper.
const LAMBDA = [255, 255, 255]; // the mark is single-colour, currentColor-driven
// AIME green, the accent of the console: the tile is obsidian ringed with it,
// so the icon has a colour of its own and not just a white mark on black.
const AIME = [46, 204, 113];

// lambda.svg's silhouette as a path in a 32x32 box: rounded polygon through
// these points (M 7.05 27.5 ... apex 16.5 4.42 ... right foot 23 27.5 ...
// inner notch 16.5 17.2 ... 11.95 27.58), each corner rounded by ~1.45.
const LAMBDA_PTS = [[7.05, 27.5], [16.5, 4.42], [24.05, 26.42], [21.95, 27.58], [16.5, 17.2], [11.95, 27.58]];
const CORNER = 1.45;

function inPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Rounded corners: inside the polygon, or within CORNER of an edge segment
// between two adjacent corners (a cheap stand-in for the path's arc joins).
function inLambda(x, y) {
  if (inPolygon(x, y, LAMBDA_PTS)) return true;
  for (let i = 0; i < LAMBDA_PTS.length; i++) {
    const [ax, ay] = LAMBDA_PTS[i], [bx, by] = LAMBDA_PTS[(i + 1) % LAMBDA_PTS.length];
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    if ((x - (ax + t * dx)) ** 2 + (y - (ay + t * dy)) ** 2 <= CORNER * CORNER) return true;
  }
  return false;
}

const SS = 4; // sub-samples per axis
function render(size) {
  const px = Buffer.alloc(size * size * 4);
  const s = size / 32;
  const radius = 7 * s;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let tile = 0, mark = 0, edge = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const fx = x + (sx + 0.5) / SS, fy = y + (sy + 0.5) / SS;
      // rounded square: distance to the inner rectangle of the tile
      const qx = Math.abs(fx - size / 2) - (size / 2 - radius), qy = Math.abs(fy - size / 2) - (size / 2 - radius);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
      if (outside > 0) continue;
      tile++;
      // The green ring: the outer 18% of the corner radius.
      if (outside > -radius * 0.30) edge++;
      if (inLambda(fx / s, fy / s)) mark++;
    }
    const n = SS * SS;
    const a = Math.round((tile / n) * 255);
    const m = tile ? mark / tile : 0;
    const ring = tile ? edge / tile : 0;
    const i = (y * size + x) * 4;
    // Obsidian ground, the ring in AIME green, the lambda white over both.
    for (let c = 0; c < 3; c++) {
      const ground = OBSIDIAN[c] * (1 - ring) + AIME[c] * ring;
      px[i + c] = Math.round(ground * (1 - m) + LAMBDA[c] * m);
    }
    px[i + 3] = a;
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
