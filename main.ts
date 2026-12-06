// main.ts — "One Egg, One Legendary Breakfast"
// A deterministic procedural render of nasi goreng telur ceplok: one glossy
// sunny-side-up egg crowning a generous mound of kecap-glossed fried rice
// (leftover rice, chilli, spring onion, shallot crisps) with cucumber,
// tomato and kerupuk on a ceramic plate, steam rising, warm kitchen light.
// Pure Node stdlib: own raster canvas + hand-written PNG encoder over zlib.
// No Date, no Math.random, no network — seeded detail only, so every run
// writes a byte-identical /output/entry.png (1024x1024, well under 1 MiB).
//
// Judge criteria, in order: (1) a finished plated one-egg breakfast dish;
// (2) appetite — gloss, steam, a domed runny yolk; (3) one egg stretched
// resourcefully over plain kitchen ingredients; (4) a distinct idea
// (Indonesian fried rice, not eggs-on-toast); (5) craft — top-down plate,
// warm light, generous negative space so it reads instantly at 300px.
// No text anywhere in the image: nothing to misspell or crowd the food.
//
// Variants considered: shakshuka (egg drowned in sauce, reads as soup at
// 300px) and a classic toast-soldiers plate (too common an idea) were
// rejected; the toast plate survives as EGG_VARIANT=toast for comparison.
// Default (what the grader runs) is the nasi goreng.

import { deflateSync } from "node:zlib";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SIZE = 1024;

// ---------------------------------------------------------------- seeded RNG
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0xe66b12e5); // fixed seed: identical output every run
const rr = (lo, hi) => lo + rand() * (hi - lo);

// ------------------------------------------------------------------- canvas
const buf = new Uint8ClampedArray(SIZE * SIZE * 4);

function blend(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || a <= 0) return;
  const i = (y * SIZE + x) * 4;
  const ia = 1 - a;
  buf[i] = r * a + buf[i] * ia;
  buf[i + 1] = g * a + buf[i + 1] * ia;
  buf[i + 2] = b * a + buf[i + 2] * ia;
  buf[i + 3] = 255;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
function mixc(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

// soft-edged filled disc
function disc(cx, cy, r, c, a = 1, soft = 2) {
  const x0 = Math.max(0, Math.floor(cx - r - soft - 1));
  const x1 = Math.min(SIZE - 1, Math.ceil(cx + r + soft + 1));
  const y0 = Math.max(0, Math.floor(cy - r - soft - 1));
  const y1 = Math.min(SIZE - 1, Math.ceil(cy + r + soft + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const al = clamp01((r - d) / soft + 0.5) * a;
      if (al > 0) blend(x, y, c[0], c[1], c[2], al);
    }
  }
}

// radial-gradient disc; stops = [[t, [r,g,b]], ...] sorted by t
function gradDisc(cx, cy, r, stops, a = 1, soft = 2) {
  const x0 = Math.max(0, Math.floor(cx - r - soft - 1));
  const x1 = Math.min(SIZE - 1, Math.ceil(cx + r + soft + 1));
  const y0 = Math.max(0, Math.floor(cy - r - soft - 1));
  const y1 = Math.min(SIZE - 1, Math.ceil(cy + r + soft + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const edge = clamp01((r - d) / soft + 0.5);
      if (edge <= 0) continue;
      const t = clamp01(d / r);
      let c = stops[stops.length - 1][1];
      for (let s = 0; s < stops.length - 1; s++) {
        if (t >= stops[s][0] && t <= stops[s + 1][0]) {
          const lt = (t - stops[s][0]) / (stops[s + 1][0] - stops[s][0] || 1);
          c = mixc(stops[s][1], stops[s + 1][1], lt);
          break;
        }
      }
      blend(x, y, c[0], c[1], c[2], edge * a);
    }
  }
}

// rotated soft ellipse
function ellipse(cx, cy, rx, ry, rot, c, a = 1, soft = 2) {
  const R = Math.max(rx, ry) + soft + 2;
  const x0 = Math.max(0, Math.floor(cx - R));
  const x1 = Math.min(SIZE - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R));
  const y1 = Math.min(SIZE - 1, Math.ceil(cy + R));
  const cos = Math.cos(rot), sin = Math.sin(rot);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      const q = Math.sqrt(u * u + v * v);
      const al = clamp01((1 - q) * Math.min(rx, ry) / soft + 0.5) * a;
      if (al > 0) blend(x, y, c[0], c[1], c[2], al);
    }
  }
}

// organic blob: radius modulated by a sum of sines (egg white, kerupuk)
function blob(cx, cy, r0, harmonics, c, a = 1, soft = 3) {
  const rMax = r0 * 1.35 + soft + 2;
  const x0 = Math.max(0, Math.floor(cx - rMax));
  const x1 = Math.min(SIZE - 1, Math.ceil(cx + rMax));
  const y0 = Math.max(0, Math.floor(cy - rMax));
  const y1 = Math.min(SIZE - 1, Math.ceil(cy + rMax));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy;
      const d = Math.hypot(dx, dy);
      const th = Math.atan2(dy, dx);
      let m = 1;
      for (const [k, amp, ph] of harmonics) m += amp * Math.sin(k * th + ph);
      const al = clamp01((r0 * m - d) / soft + 0.5) * a;
      if (al > 0) blend(x, y, c[0], c[1], c[2], al);
    }
  }
}

// soft shadow: dark ellipse with wide falloff
function shadow(cx, cy, rx, ry, strength) {
  const R = Math.max(rx, ry) * 1.6;
  const x0 = Math.max(0, Math.floor(cx - R));
  const x1 = Math.min(SIZE - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R));
  const y1 = Math.min(SIZE - 1, Math.ceil(cy + R));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const u = (x - cx) / rx, v = (y - cy) / ry;
      const q = Math.sqrt(u * u + v * v);
      const al = clamp01(1.25 - q) * strength;
      if (al > 0) blend(x, y, 20, 10, 4, al);
    }
  }
}

// steam ribbon: vertical wavy translucent column, fading along its length
function steam(x0, yBase, len, amp, phase, width, aMax) {
  const steps = Math.floor(len / 4);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps; // 0 at base, 1 at top
    const cy = yBase - t * len;
    const cx = x0 + amp * Math.sin(t * 5.2 + phase) * (0.4 + 0.6 * t);
    const w = width * (1 - 0.45 * t);
    const fade = Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t * 0.55);
    const R = w * 1.8;
    const xa = Math.max(0, Math.floor(cx - R)), xb = Math.min(SIZE - 1, Math.ceil(cx + R));
    const ya = Math.max(0, Math.floor(cy - 6)), yb = Math.min(SIZE - 1, Math.ceil(cy + 6));
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const q = Math.abs(x - cx) / w;
        const al = clamp01(1.15 - q) * fade * aMax;
        if (al > 0) blend(x, y, 255, 252, 246, al);
      }
    }
  }
}

// rounded rectangle (toast soldiers in the alternate variant)
function roundRect(cx, cy, w, h, rad, rot, c, a = 1, soft = 2) {
  const R = Math.hypot(w, h) / 2 + soft + 2;
  const x0 = Math.max(0, Math.floor(cx - R));
  const x1 = Math.min(SIZE - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R));
  const y1 = Math.min(SIZE - 1, Math.ceil(cy + R));
  const cos = Math.cos(rot), sin = Math.sin(rot);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy;
      const u = Math.abs(dx * cos + dy * sin) - (w / 2 - rad);
      const v = Math.abs(-dx * sin + dy * cos) - (h / 2 - rad);
      const d = Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(Math.max(u, v), 0) - rad;
      const al = clamp01(-d / soft + 0.5) * a;
      if (al > 0) blend(x, y, c[0], c[1], c[2], al);
    }
  }
}

// -------------------------------------------------------------- PNG encoder
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function encodePNG() {
  const stride = SIZE * 4;
  const raw = new Uint8Array(SIZE * (stride + 1));
  const prev = new Uint8Array(stride);
  for (let y = 0; y < SIZE; y++) {
    const row = buf.subarray(y * stride, (y + 1) * stride);
    // pick the filter with the lowest sum of absolute signed bytes
    let best = null, bestScore = Infinity, bestType = 0;
    for (let f = 0; f < 5; f++) {
      const cand = new Uint8Array(stride);
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const left = i >= 4 ? row[i - 4] : 0;
        const up = prev[i];
        const upLeft = i >= 4 ? prev[i - 4] : 0;
        let v;
        if (f === 0) v = row[i];
        else if (f === 1) v = row[i] - left;
        else if (f === 2) v = row[i] - up;
        else if (f === 3) v = row[i] - ((left + up) >> 1);
        else {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
          v = row[i] - (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
        }
        cand[i] = v & 0xff;
        score += Math.abs(cand[i] < 128 ? cand[i] : cand[i] - 256);
      }
      if (score < bestScore) { bestScore = score; best = cand; bestType = f; }
    }
    raw[y * (stride + 1)] = bestType;
    raw.set(best, y * (stride + 1) + 1);
    prev.set(row);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, SIZE); dv.setUint32(4, SIZE);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const idat = deflateSync(raw, { level: 9 });
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { png.set(p, off); off += p.length; }
  return png;
}

// -------------------------------------------------------------------- scene
// Palette (warm kitchen light, kecap-glossed rice, ceramic plate).
const WOOD_DARK = [74, 48, 24], WOOD_LIGHT = [133, 92, 52];
const PLATE = [248, 244, 236], PLATE_WELL = [238, 231, 216], PLATE_SHADE = [216, 207, 186];
const RICE_CENTER = [230, 180, 102], RICE_MID = [214, 154, 74], RICE_EDGE = [174, 118, 50];
const GRAIN_COLORS = [[240, 214, 152], [238, 194, 122], [217, 162, 74], [232, 200, 132], [224, 178, 98]];
const EGG_WHITE = [253, 250, 241], EGG_SHADE = [243, 233, 210], CRISP = [217, 154, 60];
const YOLK_HI = [255, 190, 60], YOLK_MID = [255, 157, 28], YOLK_EDGE = [238, 125, 8];
const CHILLI = [198, 47, 22], CHILLI_OIL = [214, 58, 30];
const ONION = [87, 160, 71], ONION_PALE = [217, 236, 192], PEA = [106, 168, 79];
const CUC_RIND = [78, 140, 58], CUC_FLESH = [211, 230, 171], CUC_SEED = [238, 243, 216];
const TOMATO = [216, 58, 34], TOMATO_IN = [232, 90, 58];
const KERUPUK = [244, 231, 198], KERUPUK_SHADE = [236, 217, 172];

const PLATE_CX = 512, PLATE_CY = 500, PLATE_R = 385;
const RICE_CX = 512, RICE_CY = 505, RICE_R = 262;
const EGG_CX = 512, EGG_CY = 492, EGG_R = 150;
const YOLK_CX = 524, YOLK_CY = 484, YOLK_R = 66;

function drawTable() {
  const plankW = 171;
  const tones = [];
  for (let p = 0; p < 7; p++) tones.push(rr(-14, 14));
  const phases = [];
  for (let p = 0; p < 7; p++) phases.push(rr(0, 6.28));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const p = Math.min(6, Math.floor(x / plankW));
      const t = y / SIZE;
      let c = mixc(WOOD_LIGHT, WOOD_DARK, 0.25 + 0.55 * t);
      const grain = Math.sin(y * 0.55 + phases[p] + Math.sin(x * 0.02) * 3) * 5
        + Math.sin(y * 0.13 + phases[p] * 2) * 6;
      const seam = x % plankW < 2 ? -26 : 0;
      const v = tones[p] + grain + seam;
      blend(x, y, c[0] + v, c[1] + v * 0.8, c[2] + v * 0.55, 1);
    }
  }
}

function drawPlate() {
  shadow(PLATE_CX + 18, PLATE_CY + 30, PLATE_R * 1.02, PLATE_R * 0.98, 0.42);
  disc(PLATE_CX, PLATE_CY, PLATE_R, PLATE_SHADE, 1, 3);
  disc(PLATE_CX, PLATE_CY, PLATE_R - 10, PLATE, 1, 3);
  // rim shading: soft ring just inside the edge
  for (let i = 0; i < 90; i++) {
    const th = (i / 90) * Math.PI * 2;
    const rr2 = PLATE_R - 34;
    const a = 0.10 + 0.10 * Math.max(0, Math.sin(th - 2.2));
    disc(PLATE_CX + Math.cos(th) * rr2, PLATE_CY + Math.sin(th) * rr2, 16, PLATE_SHADE, a, 10);
  }
  disc(PLATE_CX, PLATE_CY, PLATE_R - 78, PLATE_WELL, 1, 6);
  // ceramic highlight arc, top-left
  for (let i = 0; i < 26; i++) {
    const th = 3.6 + (i / 26) * 1.5;
    const rr2 = PLATE_R - 24;
    disc(PLATE_CX + Math.cos(th) * rr2, PLATE_CY + Math.sin(th) * rr2, 9, [255, 255, 255], 0.5, 7);
  }
}

function drawRice() {
  // soft base shadow so the mound reads as piled, not a flat disc
  disc(RICE_CX + 6, RICE_CY + 12, RICE_R + 4, [120, 78, 30], 0.35, 16);
  gradDisc(RICE_CX, RICE_CY, RICE_R, [
    [0, RICE_CENTER], [0.55, RICE_MID], [1, RICE_EDGE],
  ], 1, 4);
  // individual grains: seeded, denser toward the centre of the mound
  for (let i = 0; i < 1150; i++) {
    const th = rand() * Math.PI * 2;
    const rad = RICE_R * 0.97 * Math.sqrt(rand());
    const gx = RICE_CX + Math.cos(th) * rad;
    const gy = RICE_CY + Math.sin(th) * rad;
    const len = rr(10, 18), wid = rr(4, 5.8), rot = rand() * Math.PI;
    const c = GRAIN_COLORS[Math.floor(rand() * GRAIN_COLORS.length)];
    ellipse(gx, gy, len / 2, wid / 2, rot, c, 0.95, 1.2);
    const hi = mixc(c, [255, 250, 235], 0.45);
    ellipse(gx - len * 0.12, gy - wid * 0.3, len / 3.2, wid / 3.4, rot, hi, 0.55, 1.2);
  }
  // kecap gloss patches
  ellipse(RICE_CX - 90, RICE_CY - 70, 95, 46, -0.5, [255, 246, 220], 0.13, 30);
  ellipse(RICE_CX + 110, RICE_CY + 60, 80, 40, 0.4, [255, 246, 220], 0.10, 30);
  ellipse(RICE_CX + 30, RICE_CY - 140, 60, 30, 0.2, [255, 246, 220], 0.10, 26);
  // chilli flecks
  for (let i = 0; i < 38; i++) {
    const th = rand() * Math.PI * 2;
    const rad = RICE_R * 0.92 * Math.sqrt(rand());
    const fx = RICE_CX + Math.cos(th) * rad, fy = RICE_CY + Math.sin(th) * rad;
    ellipse(fx, fy, rr(2.2, 4.2), rr(1.4, 2.4), rand() * Math.PI, CHILLI, 0.9, 1);
  }
  // spring onion rings
  for (let i = 0; i < 24; i++) {
    const th = rand() * Math.PI * 2;
    const rad = RICE_R * 0.9 * Math.sqrt(rand());
    const fx = RICE_CX + Math.cos(th) * rad, fy = RICE_CY + Math.sin(th) * rad;
    const r = rr(3.6, 5.6);
    disc(fx, fy, r, ONION, 0.95, 1);
    disc(fx, fy, r * 0.52, ONION_PALE, 0.95, 1);
  }
  // fried shallot crisps
  for (let i = 0; i < 16; i++) {
    const th = rand() * Math.PI * 2;
    const rad = RICE_R * 0.88 * Math.sqrt(rand());
    const fx = RICE_CX + Math.cos(th) * rad, fy = RICE_CY + Math.sin(th) * rad;
    ellipse(fx, fy, rr(4, 7), rr(1.6, 2.6), rand() * Math.PI, [185, 122, 38], 0.9, 1);
  }
  // a few peas for colour pop
  for (let i = 0; i < 9; i++) {
    const th = rand() * Math.PI * 2;
    const rad = RICE_R * 0.85 * Math.sqrt(rand());
    const fx = RICE_CX + Math.cos(th) * rad, fy = RICE_CY + Math.sin(th) * rad;
    disc(fx, fy, rr(4.4, 5.6), PEA, 0.95, 1);
    disc(fx - 1.6, fy - 1.6, 1.6, [220, 240, 200], 0.8, 1);
  }
  // two whole cabe rawit on the mound
  for (const [cx, cy, rot] of [[RICE_CX - 150, RICE_CY + 105, 0.7], [RICE_CX + 165, RICE_CY - 40, -0.5]]) {
    ellipse(cx, cy, 17, 5, rot, CHILLI, 1, 1.5);
    ellipse(cx - 4, cy - 1.5, 11, 2, rot, [235, 110, 70], 0.7, 1.2);
    disc(cx + Math.cos(rot) * 17, cy + Math.sin(rot) * 17, 3.4, ONION, 1, 1);
  }
}

const EGG_HARMONICS = [[2, 0.10, 0.7], [3, 0.07, 2.1], [5, 0.045, 4.0], [7, 0.03, 1.3]];

function drawEgg() {
  // soft shadow of the egg on the rice
  shadow(EGG_CX + 10, EGG_CY + 16, EGG_R * 1.05, EGG_R * 0.95, 0.20);
  // crispy golden edge peeking out from under the white
  blob(EGG_CX, EGG_CY, EGG_R + 5, EGG_HARMONICS, CRISP, 1, 3);
  // the white: warm gradient via two stacked blobs
  blob(EGG_CX, EGG_CY, EGG_R, EGG_HARMONICS, EGG_SHADE, 1, 3);
  blob(EGG_CX - 6, EGG_CY - 8, EGG_R * 0.82, EGG_HARMONICS, EGG_WHITE, 0.95, 14);
  // gloss sheen on the white
  ellipse(EGG_CX - 55, EGG_CY - 45, 58, 26, -0.6, [255, 255, 255], 0.35, 16);
  ellipse(EGG_CX + 60, EGG_CY + 55, 44, 20, 0.5, [255, 255, 255], 0.22, 14);
  // yolk shadow, then the domed yolk
  ellipse(YOLK_CX + 5, YOLK_CY + 10, YOLK_R * 0.98, YOLK_R * 0.9, 0, [150, 90, 30], 0.18, 8);
  gradDisc(YOLK_CX, YOLK_CY, YOLK_R, [
    [0, YOLK_HI], [0.45, YOLK_MID], [0.85, YOLK_EDGE], [1, [214, 104, 6]],
  ], 1, 3);
  // yolk highlight: broad sheen + specular dot (the appetite cue)
  ellipse(YOLK_CX - 20, YOLK_CY - 24, 26, 13, -0.55, [255, 255, 255], 0.5, 9);
  disc(YOLK_CX - 26, YOLK_CY - 28, 7, [255, 255, 255], 0.85, 3);
  // chilli-oil drizzle across the white: short soft pools, deep orange-red
  const OIL = [198, 52, 20];
  ellipse(EGG_CX - 78, EGG_CY + 30, 19, 6, 0.5, OIL, 0.36, 4);
  ellipse(EGG_CX + 70, EGG_CY - 52, 16, 5.5, -0.4, OIL, 0.32, 4);
  ellipse(EGG_CX + 30, EGG_CY + 78, 14, 5, 0.9, OIL, 0.3, 4);
  disc(EGG_CX - 95, EGG_CY - 20, 9, OIL, 0.26, 4);
  disc(EGG_CX + 88, EGG_CY + 40, 7, OIL, 0.24, 4);
  for (let i = 0; i < 7; i++) {
    const th = rand() * Math.PI * 2, rad = rr(80, 128);
    disc(EGG_CX + Math.cos(th) * rad, EGG_CY + Math.sin(th) * rad, rr(2, 3.6), CHILLI_OIL, 0.45, 1.5);
  }
  // a few pepper specks
  for (let i = 0; i < 10; i++) {
    const th = rand() * Math.PI * 2, rad = rr(70, 130);
    disc(EGG_CX + Math.cos(th) * rad, EGG_CY + Math.sin(th) * rad, rr(1.1, 1.9), [60, 45, 35], 0.55, 1);
  }
}

function drawCucumber(cx, cy, r) {
  shadow(cx + 5, cy + 8, r, r * 0.92, 0.22);
  disc(cx, cy, r, CUC_RIND, 1, 2);
  disc(cx, cy, r - 6, CUC_FLESH, 1, 2);
  for (let i = 0; i < 6; i++) {
    const th = (i / 6) * Math.PI * 2 + 0.4;
    ellipse(cx + Math.cos(th) * r * 0.42, cy + Math.sin(th) * r * 0.42, 3.4, 2, th, CUC_SEED, 0.95, 1);
  }
  disc(cx, cy, r * 0.18, CUC_SEED, 0.7, 2);
  ellipse(cx - r * 0.35, cy - r * 0.4, r * 0.4, r * 0.18, -0.6, [255, 255, 255], 0.3, 6);
}

function drawTomato(cx, cy, r) {
  shadow(cx + 5, cy + 8, r, r * 0.92, 0.22);
  disc(cx, cy, r, TOMATO, 1, 2);
  disc(cx, cy, r - 7, TOMATO_IN, 1, 2);
  for (let i = 0; i < 4; i++) {
    const th = (i / 4) * Math.PI * 2 + 0.5;
    ellipse(cx + Math.cos(th) * r * 0.45, cy + Math.sin(th) * r * 0.45, r * 0.2, r * 0.11, th, [246, 150, 110], 0.9, 2);
  }
  disc(cx, cy, r * 0.16, [246, 170, 130], 0.9, 2);
  ellipse(cx - r * 0.35, cy - r * 0.42, r * 0.38, r * 0.16, -0.6, [255, 255, 255], 0.35, 6);
}

function drawKerupuk(cx, cy, r) {
  const harm = [[7, 0.10, 0.5], [11, 0.05, 2.0]];
  shadow(cx + 6, cy + 10, r * 1.05, r * 0.95, 0.2);
  blob(cx, cy, r, harm, KERUPUK, 1, 3);
  blob(cx - 4, cy - 5, r * 0.78, harm, KERUPUK_SHADE, 0.55, 8);
  for (let i = 0; i < 5; i++) {
    const th = rand() * Math.PI * 2, rad = rr(6, r * 0.6);
    disc(cx + Math.cos(th) * rad, cy + Math.sin(th) * rad, rr(2.5, 4.5), [222, 190, 130], 0.6, 2);
  }
}

function drawSides() {
  drawCucumber(268, 672, 42);
  drawCucumber(318, 712, 38);
  drawTomato(742, 296, 44);
  drawTomato(788, 352, 36);
  drawKerupuk(806, 548, 50);
  drawKerupuk(772, 636, 42);
}

function drawSteamAll() {
  // two passes per ribbon: a wide faint halo plus a brighter core, so the
  // steam survives against the pale plate and still reads at 300px
  steam(EGG_CX - 62, EGG_CY - 95, 330, 34, 0.4, 34, 0.16);
  steam(EGG_CX - 62, EGG_CY - 95, 330, 34, 0.4, 20, 0.26);
  steam(EGG_CX + 12, EGG_CY - 110, 370, 38, 2.2, 38, 0.16);
  steam(EGG_CX + 12, EGG_CY - 110, 370, 38, 2.2, 22, 0.24);
  steam(EGG_CX + 88, EGG_CY - 88, 295, 28, 4.1, 28, 0.14);
  steam(EGG_CX + 88, EGG_CY - 88, 295, 28, 4.1, 16, 0.22);
}

function drawLight() {
  // warm key light from top-left + gentle vignette, one full-canvas pass
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dl = Math.hypot(x - 340, y - 230) / 900;
      const light = clamp01(1 - dl) * 0.10;
      const dv = Math.hypot(x - 512, y - 512) / 724;
      const vig = clamp01(dv - 0.62) * 0.30;
      if (light > 0.003) blend(x, y, 255, 238, 205, light);
      if (vig > 0.003) blend(x, y, 24, 12, 4, vig);
    }
  }
}

// Alternate variant (rejected on criterion 4 — too common an idea), kept
// selectable for comparison: fried egg + toast soldiers + tomato.
function drawToastVariant() {
  drawTable();
  drawPlate();
  for (let i = 0; i < 3; i++) {
    const cx = 400 + i * 105, cy = 700, rot = -0.22 + i * 0.16;
    shadow(cx + 6, cy + 10, 46, 80, 0.2);
    roundRect(cx, cy, 62, 150, 26, rot, [196, 128, 54], 1, 2);
    roundRect(cx, cy, 48, 136, 20, rot, [243, 214, 150], 1, 2);
  }
  drawTomato(742, 320, 44);
  drawEgg();
  drawSteamAll();
  drawLight();
}

function drawScene() {
  drawTable();
  drawPlate();
  drawRice();
  drawSides();
  drawEgg();
  drawSteamAll();
  drawLight();
}

// ---------------------------------------------------------------------- main
const variant = process.env.EGG_VARIANT || "nasi-goreng";
if (variant === "toast") drawToastVariant();
else drawScene();

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "entry.png");
rmSync(outPath, { force: true }); // always a fresh file, never a repo-mode copy
writeFileSync(outPath, encodePNG(), { mode: 0o644 });
chmodSync(outPath, 0o644); // umask-proof: the gate reads the file as-is
