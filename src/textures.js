// Ridgeline Rally — tiny procedural pixel textures (16–32 px tiles) and bitmap lettering.
import * as THREE from '../assets/vendor/three.module.min.js';
import { mulberry32 } from './track.js';

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function canvasTexture(canvas, { repeat = false, transparent = false } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 1;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

const rgb = (r, g, b) => `rgb(${r | 0},${g | 0},${b | 0})`;

function noiseTile(size, seed, fn) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rng = mulberry32(seed);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 255] = fn(x, y, rng, size);
      const i = (y * size + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, r));
      img.data[i + 1] = Math.max(0, Math.min(255, g));
      img.data[i + 2] = Math.max(0, Math.min(255, b));
      img.data[i + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

const FONT = {
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['011', '100', '100', '100', '011'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  F: ['111', '100', '110', '100', '100'],
  G: ['011', '100', '101', '101', '011'],
  H: ['101', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'],
  J: ['001', '001', '001', '101', '010'],
  K: ['101', '101', '110', '101', '101'],
  L: ['100', '100', '100', '100', '111'],
  M: ['101', '111', '111', '101', '101'],
  N: ['101', '111', '111', '111', '101'],
  O: ['010', '101', '101', '101', '010'],
  P: ['110', '101', '110', '100', '100'],
  Q: ['010', '101', '101', '111', '011'],
  R: ['110', '101', '110', '101', '101'],
  S: ['011', '100', '010', '001', '110'],
  T: ['111', '010', '010', '010', '010'],
  U: ['101', '101', '101', '101', '111'],
  V: ['101', '101', '101', '101', '010'],
  W: ['101', '101', '111', '111', '101'],
  X: ['101', '101', '010', '101', '101'],
  Y: ['101', '101', '010', '010', '010'],
  Z: ['111', '001', '010', '100', '111'],
  0: ['111', '101', '101', '101', '111'],
  1: ['010', '110', '010', '010', '111'],
  2: ['110', '001', '010', '100', '111'],
  3: ['110', '001', '010', '001', '110'],
  4: ['101', '101', '111', '001', '001'],
  5: ['111', '100', '110', '001', '110'],
  6: ['011', '100', '110', '101', '010'],
  7: ['111', '001', '010', '010', '010'],
  8: ['010', '101', '010', '101', '010'],
  9: ['010', '101', '011', '001', '110'],
  ' ': ['000', '000', '000', '000', '000'],
  '/': ['001', '001', '010', '100', '100'],
  '-': ['000', '000', '111', '000', '000'],
  '.': ['000', '000', '000', '000', '010'],
  '!': ['010', '010', '010', '000', '010'],
  ':': ['000', '010', '000', '010', '000'],
  '+': ['000', '010', '111', '010', '000'],
  '&': ['010', '101', '010', '101', '011'],
  '>': ['100', '010', '001', '010', '100'],
  '<': ['001', '010', '100', '010', '001'],
  '#': ['101', '111', '101', '111', '101'],
};

export function drawPixelText(ctx, text, x, y, scale, color, spacing = 1) {
  ctx.fillStyle = color;
  let cx = x;
  for (const ch of String(text).toUpperCase()) {
    const glyph = FONT[ch] || FONT[' '];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 3; col++) {
        if (glyph[row][col] === '1') ctx.fillRect(cx + col * scale, y + row * scale, scale, scale);
      }
    }
    cx += (3 + spacing) * scale;
  }
  return cx;
}

function textTexture(text, { w = 112, h = 20, bg = '#12161c', fg = '#f5efdf', accent = null, border = null, scale = 2, padX = 6 } = {}) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  if (accent) {
    ctx.fillStyle = accent;
    for (let x = 0; x < w; x += 8) ctx.fillRect(x, 0, 4, 3);
    for (let x = 0; x < w; x += 8) ctx.fillRect(x + 4, h - 3, 4, 3);
  }
  if (border) {
    ctx.fillStyle = border;
    ctx.fillRect(0, 0, w, 1);
    ctx.fillRect(0, h - 1, w, 1);
    ctx.fillRect(0, 0, 1, h);
    ctx.fillRect(w - 1, 0, 1, h);
  }
  const textW = text.length * 4 * scale - scale;
  const tx = Math.max(padX, Math.floor((w - textW) / 2));
  const ty = Math.floor((h - 5 * scale) / 2);
  drawPixelText(ctx, text, tx, ty, scale, fg);
  return canvasTexture(c);
}

let cache = null;

export function getTextures() {
  if (cache) return cache;
  const T = {};

  // --- road surfaces ---
  T.gravel = canvasTexture(
    noiseTile(32, 101, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 34;
      let cr = 124 + v, cg = 113 + v * 0.95, cb = 98 + v * 0.85;
      if (r > 0.92) { cr += 36; cg += 34; cb += 28; }
      else if (r < 0.09) { cr -= 30; cg -= 28; cb -= 24; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.tarmac = canvasTexture(
    noiseTile(32, 202, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 20;
      let cr = 64 + v, cg = 68 + v, cb = 75 + v;
      if (r > 0.94) { cr += 28; cg += 28; cb += 30; }
      else if (r < 0.06) { cr -= 18; cg -= 18; cb -= 16; }
      if ((x === 7 && y % 5 !== 0) || (x === 22 && y % 6 > 1)) { cr -= 9; cg -= 9; cb -= 8; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.snow = canvasTexture(
    noiseTile(32, 303, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 15;
      let cr = 234 + v, cg = 241 + v, cb = 250 + v;
      // soft packed-snow wheel ruts
      const inRut = (x >= 7 && x <= 10) || (x >= 21 && x <= 24);
      if (inRut) { cr -= 20; cg -= 16; cb -= 9; }
      if (x === 16 && y % 4 === 0) { cr -= 22; cg -= 18; cb -= 12; }
      if (r > 0.95) { cr += 8; cg += 8; cb += 5; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.dirt = canvasTexture(
    noiseTile(32, 404, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 28;
      let cr = 156 + v, cg = 120 + v * 0.85, cb = 83 + v * 0.7;
      if ((x >= 8 && x <= 10) || (x >= 21 && x <= 23)) { cr -= 13; cg -= 11; cb -= 8; }
      if (r > 0.9) { cr += 24; cg += 22; cb += 18; }
      else if (r < 0.07) { cr -= 28; cg -= 24; cb -= 18; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.mud = canvasTexture(
    noiseTile(32, 505, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 20;
      let cr = 87 + v, cg = 68 + v * 0.8, cb = 50 + v * 0.6;
      if (r > 0.86) { cr += 38; cg += 36; cb += 33; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );

  // --- terrain ---
  T.groundForest = canvasTexture(
    noiseTile(32, 610, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 28;
      let cr = 56 + v * 0.7, cg = 86 + v, cb = 48 + v * 0.6;
      if (r > 0.9) { cr += 28; cg += 22; cb += 8; }
      else if (r < 0.1) { cr -= 14; cg -= 14; cb -= 8; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.groundMountain = canvasTexture(
    noiseTile(32, 620, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 30;
      let cr = 99 + v, cg = 107 + v, cb = 85 + v * 0.8;
      if (r > 0.9) { cr += 20; cg += 20; cb += 18; }
      else if (r < 0.12) { cr -= 24; cg -= 24; cb -= 18; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.groundSnow = canvasTexture(
    noiseTile(32, 630, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 16;
      let cr = 224 + v, cg = 234 + v, cb = 246 + v;
      if (r < 0.1) { cr -= 24; cg -= 18; cb -= 8; }
      if (r > 0.94) { cr += 10; cg += 8; cb += 4; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.groundDesert = canvasTexture(
    noiseTile(32, 640, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 24;
      let cr = 193 + v, cg = 148 + v * 0.85, cb = 94 + v * 0.65;
      if (r > 0.94) { cr += 18; cg += 20; cb += 20; }
      else if (r < 0.08) { cr -= 24; cg -= 20; cb -= 16; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  // shoulder / verge textures reuse the surface as a darker, looser edge
  T.shoulderGravel = canvasTexture(
    noiseTile(32, 111, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 34;
      let cr = 110 + v, cg = 98 + v, cb = 82 + v * 0.8;
      if (r > 0.86) { cr += 30; cg += 28; cb += 22; }
      else if (r < 0.1) { cr -= 26; cg -= 23; cb -= 18; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );
  T.shoulderTarmac = canvasTexture(
    noiseTile(32, 222, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 32;
      return [82 + v, 91 + v, 67 + v * 0.7];
    }),
    { repeat: true }
  );
  T.shoulderSnow = canvasTexture(
    noiseTile(32, 333, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 18;
      return [222 + v, 232 + v, 244 + v];
    }),
    { repeat: true }
  );
  T.shoulderDirt = canvasTexture(
    noiseTile(32, 444, (x, y, rng) => {
      const r = rng();
      const v = (r - 0.5) * 32;
      let cr = 150 + v, cg = 115 + v * 0.85, cb = 80 + v * 0.7;
      if (r > 0.88) { cr += 20; cg += 18; cb += 14; }
      return [cr, cg, cb];
    }),
    { repeat: true }
  );

  // --- props / shared ---
  T.rock = canvasTexture(
    noiseTile(16, 707, (x, y, rng) => {
      const v = (rng() - 0.5) * 34;
      return [112 + v, 110 + v, 106 + v];
    }),
    { repeat: false }
  );
  T.wood = canvasTexture(
    noiseTile(16, 808, (x, y, rng) => {
      const v = (rng() - 0.5) * 26;
      return [124 + v, 88 + v * 0.8, 55 + v * 0.6];
    }),
    { repeat: false }
  );
  T.plastic = canvasTexture(
    noiseTile(16, 909, (x, y, rng) => {
      const v = (rng() - 0.5) * 14;
      return [228 + v, 230 + v, 232 + v];
    }),
    { repeat: false }
  );

  // --- checkpoint / gate banners ---
  T.bannerStart = textTexture('RIDGELINE RALLY', { w: 128, h: 22, bg: '#10151b', fg: '#f5efdf', accent: '#ffc93c', border: '#ffc93c', scale: 2, padX: 4 });
  T.bannerFinish = (() => {
    const c = makeCanvas(128, 22);
    const ctx = c.getContext('2d');
    for (let y = 0; y < 22; y += 3) {
      for (let x = 0; x < 128; x += 6) {
        ctx.fillStyle = ((x / 6 + y / 3) | 0) % 2 === 0 ? '#f5efdf' : '#11151a';
        ctx.fillRect(x, y, 6, 3);
      }
    }
    ctx.fillStyle = 'rgba(12,15,20,.86)';
    ctx.fillRect(20, 3, 88, 16);
    drawPixelText(ctx, 'FINISH', 34, 6, 2, '#ffc93c');
    return canvasTexture(c);
  })();
  T.sponsorA = textTexture('TURBO COLA', { w: 96, h: 24, bg: '#b1261d', fg: '#fff1d0', border: '#ffc93c', scale: 2, accent: '#ffc93c' });
  T.sponsorB = textTexture('PIXEL PETROL', { w: 104, h: 24, bg: '#11262d', fg: '#7cf0d0', border: '#7cf0d0', scale: 2 });
  T.sponsorC = textTexture('GRAVEL KING', { w: 104, h: 24, bg: '#ffc93c', fg: '#14181d', border: '#14181d', scale: 2 });
  T.sponsorD = textTexture('APEX OIL', { w: 88, h: 24, bg: '#f2ecdc', fg: '#d3342a', border: '#1a1f26', scale: 2 });
  T.sponsorE = textTexture('DUST & CO', { w: 92, h: 24, bg: '#7a3b1d', fg: '#ffe8c2', border: '#ffe8c2', scale: 2 });

  cache = T;
  return T;
}

export function numberTexture(number, livery) {
  const c = makeCanvas(16, 16);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#f6f0e2';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = livery.secondary;
  ctx.fillRect(0, 0, 16, 1);
  ctx.fillRect(0, 15, 16, 1);
  ctx.fillRect(0, 0, 1, 16);
  ctx.fillRect(15, 0, 1, 16);
  const t = String(number).padStart(2, '0');
  drawPixelText(ctx, t, 3, 3, 2, livery.secondary);
  return canvasTexture(c);
}

export function makeBadgeTexture(text, fg = '#f6efdf', bg = '#12161c') {
  const w = Math.max(24, text.length * 8 + 8);
  const c = makeCanvas(w, 16);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, 16);
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, w, 1);
  ctx.fillRect(0, 15, w, 1);
  ctx.fillRect(0, 0, 1, 16);
  ctx.fillRect(w - 1, 0, 1, 16);
  drawPixelText(ctx, text, 4, 3, 2, fg);
  return canvasTexture(c);
}

export { rgb };
