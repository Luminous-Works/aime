// node render_pings.js — Claude's AIME chat-ping contest entries (16 Oct 2026). Pure synthesis, seeded, reproducible:
// no samples anywhere. 44.1 kHz, 16-bit, mono, -6 dBFS peak (level-matched with GLM's entries). Every file rings out
// before it ends (Tony's rule: no truncated decay): the last 50 ms sit below -60 dB.
//  claude-knock.wav — two soft knocks on a tuned wooden slit drum, a fourth apart (someone at the door)
//  claude-pan.wav   — a two-note steel pan "ding-ding"; pan notes are tuned so partials 1, 2, 3 land in tune
//  claude-gust.wav  — three wind-chime tubes in one quick breath of wind (free-free tube ratios 1 : 2.756 : 5.404)
'use strict';
const fs = require('fs'), path = require('path'), SR = 44100;
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function mode(y, t0, f, amp, T, beat) { const i0 = Math.round(t0 * SR), w = 2 * Math.PI * f / SR, w2 = 2 * Math.PI * (f + (beat || 0)) / SR, dec = Math.exp(-1 / (T * SR)); let g = amp;
  for (let i = i0; i < y.length && g > 1e-6; i++) { const q = i - i0; y[i] += g * (beat ? .5 * (Math.sin(w * q) + Math.sin(w2 * q)) : Math.sin(w * q)) * (1 - Math.exp(-q / (SR * .0008))); g *= dec; } }
function click(y, t0, R, amp, T, lp) { const i0 = Math.round(t0 * SR); let z = 0; for (let i = 0; i < SR * .01 && i0 + i < y.length; i++) { z += (R() * 2 - 1 - z) * lp; y[i0 + i] += amp * z * Math.exp(-i / (SR * T)); } }
function out(name, y) { let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v)); const g = Math.pow(10, -6 / 20) / pk, f = Math.round(.004 * SR);
  const b = Buffer.alloc(44 + y.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + y.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(y.length * 2, 40);
  for (let i = 0; i < y.length; i++) { let v = y[i] * g; const k = y.length - 1 - i; if (k < f) v *= k / f; b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2); }
  fs.writeFileSync(path.join(__dirname, name), b); console.log(name, (y.length / SR).toFixed(2) + ' s'); }
/* 1. THE KNOCK: a slit drum's tongue is a wooden bar: modes ~1 : 2.8 : 4.9, short (wood damps), a felt-mallet thump.
      Knock one on A4 (440), knock two a fourth up on D5 (587.3), 120 ms apart, the second a touch softer. */
{ const y = new Float32Array(Math.round(.72 * SR)), R = rng(11);
  for (const [t, f, a] of [[0, 440, 1], [.12, 587.33, .82]]) { mode(y, t, f, a, .055); mode(y, t, f * 2.8, a * .32, .018); mode(y, t, f * 4.9, a * .1, .008); click(y, t, R, a * .25, .0015, .35); }
  out('claude-knock.wav', y); }
/* 2. THE PAN: a steel pan note rings at its fundamental with partials tuned to 2x and 3x (the tuner hammers them in
      tune), a soft rubber stick, a slow beat from the note's two near-degenerate modes. G5 then C6, 140 ms apart. */
{ const y = new Float32Array(Math.round(1.9 * SR)), R = rng(23);
  for (const [t, f, a] of [[0, 783.99, .9], [.14, 1046.5, 1]]) { mode(y, t, f, a, .22, 1.2); mode(y, t, f * 2, a * .45, .12, 2); mode(y, t, f * 3, a * .18, .06); click(y, t, R, a * .12, .001, .5); }
  out('claude-pan.wav', y); }
/* 3. THE GUST: three tubes (E6, G6, B6: a soft minor triad) struck by the clapper in one breath, 45-70 ms apart,
      each with its inharmonic second partial; short rings (a notification, not a porch at dusk). */
{ const y = new Float32Array(Math.round(1.75 * SR)), R = rng(37); let t = 0;
  for (const [f, a] of [[1318.5, .8], [1568, 1], [1975.5, .7]]) { mode(y, t, f, a, .2, .8); mode(y, t, f * 2.756, a * .3, .07); mode(y, t, f * 5.404, a * .08, .025); click(y, t, R, a * .06, .0006, .6); t += .045 + R() * .025; }
  out('claude-gust.wav', y); }
