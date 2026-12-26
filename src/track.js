// Ridgeline Rally — procedural forest rally stage generator.
// Builds a random, non-overlapping point-to-point route with sweeps, hairpins,
// narrow technical sections, banked corners, crests, drops and crest jumps.
// Pure math (no rendering dependencies) so it can be tested headlessly.

export const SAMPLE_STEP = 2;
export const ROAD_HALF = 5.2;
export const CROWN = 0.07;
export const JUMP_MIN_SPEED = 8.5;

const FINE_STEP = 0.5;
const MIN_CLEAR = 16.5; // centreline gap between separate parts of the route
const CLEAR_SKIP = 34; // ignore route points closer than this along the road
const STAGE_NAMES = [
  'BLACKPINE FOREST',
  'RAVENWOOD RUN',
  'MOSSY RIDGE',
  'CEDAR HOLLOW',
  'TIMBERLINE PASS',
  'ELDER CREEK',
  'WOLF PINE TRAIL',
  'FOXGLOVE GULCH',
];
const SURFACES = ['gravel', 'dirt', 'rough'];

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}
export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const between = (rng, lo, hi) => lo + rng() * (hi - lo);
const sign = (rng) => (rng() < 0.5 ? 1 : -1);

// ---------- route blocks ----------
function pickSurface(rng, kind) {
  const r = rng();
  if (kind === 'technical') return r < 0.5 ? 'dirt' : r < 0.82 ? 'rough' : 'gravel';
  if (kind === 'hairpin') return r < 0.35 ? 'dirt' : 'gravel';
  if (kind === 'banked') return r < 0.22 ? 'dirt' : 'gravel';
  return r < 0.62 ? 'gravel' : r < 0.88 ? 'dirt' : 'rough';
}
function arc(len, turn, props = {}) {
  return { len, turn, kind: 'corner', ...props };
}
function straight(len, props = {}) {
  return { len, turn: 0, kind: 'straight', ...props };
}

function makeBlock(rng, type, forceLong = false) {
  const sgn = sign(rng);
  if (type === 'straight') {
    const len = forceLong ? between(rng, 76, 106) : between(rng, 44, 92);
    return [straight(len, { half: between(rng, 5.0, 5.5), surface: pickSurface(rng, 'straight') })];
  }
  if (type === 'sweep') {
    const r = between(rng, 42, 88);
    const deg = between(rng, 28, 78);
    return [arc(r * ((deg * Math.PI) / 180), sgn * deg, {
      kind: 'sweep', half: between(rng, 4.9, 5.45), surface: pickSurface(rng, 'sweep'), severity: deg >= 62 ? 3 : deg >= 44 ? 4 : 5,
    })];
  }
  if (type === 'banked') {
    const r = between(rng, 36, 64);
    const deg = between(rng, 34, 72);
    const bankAngle = between(rng, 0.1, 0.17);
    return [arc(r * ((deg * Math.PI) / 180), sgn * deg, {
      kind: 'sweep', banked: true, bankAngle, half: between(rng, 5.0, 5.4),
      surface: pickSurface(rng, 'banked'), severity: deg >= 58 ? 3 : 4,
    })];
  }
  if (type === 'hairpin') {
    const r = between(rng, 9.5, 11.5);
    const deg = between(rng, 168, 192);
    return [
      straight(between(rng, 8, 16), { half: 4.9, surface: 'gravel' }),
      arc(r * ((deg * Math.PI) / 180), sgn * deg, {
        kind: 'hairpin', half: between(rng, 4.8, 5.1), surface: pickSurface(rng, 'hairpin'), severity: 1,
      }),
      straight(between(rng, 8, 16), { half: 4.9, surface: 'gravel' }),
    ];
  }
  if (type === 'kink') {
    const r1 = between(rng, 34, 58), d1 = between(rng, 24, 46);
    const r2 = between(rng, 34, 58), d2 = between(rng, 24, 48);
    return [
      arc(r1 * ((d1 * Math.PI) / 180), sgn * d1, { kind: 'sweep', half: 5.0, surface: pickSurface(rng, 'sweep'), severity: 5 }),
      straight(between(rng, 7, 15), { half: 5.0, surface: 'gravel' }),
      arc(r2 * ((d2 * Math.PI) / 180), -sgn * d2, { kind: 'sweep', half: 5.0, surface: 'gravel', severity: 5 }),
    ];
  }
  // narrow technical section: several short linked bends
  const parts = [];
  const bends = 2 + Math.floor(rng() * 3);
  const half = between(rng, 3.85, 4.35);
  const surf = pickSurface(rng, 'technical');
  for (let i = 0; i < bends; i++) {
    if (i > 0) parts.push(straight(between(rng, 6, 13), { half, surface: surf }));
    const r = between(rng, 20, 42);
    const deg = between(rng, 28, 68);
    parts.push(arc(r * ((deg * Math.PI) / 180), (i % 2 ? -sgn : sgn) * deg, {
      kind: 'corner', narrow: true, technical: true, half, surface: surf,
      severity: deg >= 58 ? 2 : deg >= 42 ? 3 : 4,
    }));
  }
  return parts;
}

function gridKey(ix, iz) {
  return ix + ',' + iz;
}
function addRoutePoint(grid, p) {
  const ix = Math.floor(p.x / MIN_CLEAR), iz = Math.floor(p.z / MIN_CLEAR);
  const key = gridKey(ix, iz);
  let cell = grid.get(key);
  if (!cell) grid.set(key, (cell = []));
  cell.push(p);
}

function makeRoute(rng, target, req) {
  const grid = new Map();
  const fine = [];
  const segments = [];
  let x = 0, z = 0, yaw = 0, total = 0;
  const pushPoint = (px, pz, pyaw) => {
    const p = { s: total, x: px, z: pz, yaw: pyaw };
    total += FINE_STEP;
    fine.push(p);
    addRoutePoint(grid, p);
  };
  pushPoint(0, 0, 0);
  const appendParts = (parts) => {
    let cx = x, cz = z, cy = yaw, s = total;
    const pts = [];
    const infos = [];
    for (const part of parts) {
      const n = Math.max(1, Math.round(part.len / FINE_STEP));
      const ds = part.len / n;
      const dYaw = ((part.turn || 0) * Math.PI) / 180 / n;
      const s0 = s;
      for (let i = 0; i < n; i++) {
        cy = wrapAngle(cy + dYaw);
        cx += Math.sin(cy) * ds;
        cz += Math.cos(cy) * ds;
        s += ds;
        pts.push({ s, x: cx, z: cz, yaw: cy });
      }
      infos.push({ ...part, s0, s1: s });
    }
    return { pts, infos, len: s - total };
  };
  const clearanceOK = (block) => {
    const pts = block.pts;
    for (let i = 0; i < pts.length; i++) {
      const cp = pts[i];
      // candidate self-clearance for tight loops
      for (let j = 0; j < i - CLEAR_SKIP / FINE_STEP; j++) {
        if (i - j < CLEAR_SKIP / FINE_STEP) continue;
        const q = pts[j];
        if ((cp.x - q.x) ** 2 + (cp.z - q.z) ** 2 < MIN_CLEAR * MIN_CLEAR) return false;
      }
      const ix = Math.floor(cp.x / MIN_CLEAR), iz = Math.floor(cp.z / MIN_CLEAR);
      for (let gx = ix - 1; gx <= ix + 1; gx++) {
        for (let gz = iz - 1; gz <= iz + 1; gz++) {
          const cell = grid.get(gridKey(gx, gz));
          if (!cell) continue;
          for (const q of cell) {
            if (Math.abs(q.s - cp.s) <= CLEAR_SKIP) continue;
            if ((cp.x - q.x) ** 2 + (cp.z - q.z) ** 2 < MIN_CLEAR * MIN_CLEAR) return false;
          }
        }
      }
    }
    return true;
  };
  const tryAppend = (parts, optional = false) => {
    const block = appendParts(parts);
    if (!clearanceOK(block)) return false;
    for (const p of block.pts) {
      fine.push(p);
      addRoutePoint(grid, p);
    }
    for (const info of block.infos) {
      segments.push({
        s0: info.s0, s1: info.s1, turn: info.turn,
        dir: info.turn > 0 ? 'left' : info.turn < 0 ? 'right' : 'straight',
        kind: info.kind, severity: info.severity || (info.turn ? severityOf(info.turn) : 0),
        half: info.half || ROAD_HALF, narrow: !!info.narrow, technical: !!info.technical,
        banked: !!info.banked, bankAngle: info.bankAngle || 0,
        surface: info.surface || 'gravel',
      });
    }
    const last = block.pts[block.pts.length - 1];
    x = last.x; z = last.z; yaw = last.yaw; total = last.s;
    return true;
  };

  // start straight
  if (!tryAppend([straight(62, { half: 5.4, surface: 'gravel' })])) return null;

  const counts = { hairpin: 0, banked: 0, technical: 0, longStraight: 0 };
  const jumpStraights = target > 1350 ? 3 : 2;
  let guard = 0;
  while (total < target - 68 && guard++ < 46) {
    const remaining = target - total;
    const needs = [];
    if (counts.hairpin < req.hairpin) needs.push('hairpin');
    if (counts.banked < req.banked) needs.push('banked');
    if (counts.technical < req.technical) needs.push('technical');
    const needLong = counts.longStraight < jumpStraights;
    if (needLong) needs.push('straight');
    let type;
    if (remaining < 170 && needs.length) type = needs[0];
    else {
      const pool = ['straight', 'sweep', 'sweep', 'sweep', 'kink', 'kink'];
      for (const n of needs) pool.push(n, n, n);
      const roll = rng();
      if (roll < 0.1) pool.push('banked', 'banked');
      else if (roll < 0.22) pool.push('technical', 'technical');
      if (roll > 0.95) pool.push('hairpin');
      type = pick(rng, pool);
    }
    const forceLong = type === 'straight' && needLong && remaining > 120;
    let ok = false;
    let blockLen = 0;
    for (let attempt = 0; attempt < 9 && !ok; attempt++) {
      const parts = makeBlock(rng, type, forceLong);
      blockLen = parts.reduce((a, b) => a + b.len, 0);
      ok = tryAppend(parts);
    }
    if (!ok) return null;
    if (type === 'hairpin') counts.hairpin++;
    else if (type === 'banked') counts.banked++;
    else if (type === 'technical') counts.technical++;
    else if (type === 'straight' && blockLen >= 70) counts.longStraight++;
  }
  // finish straight
  let finishOK = false;
  for (let attempt = 0; attempt < 7 && !finishOK; attempt++) {
    finishOK = tryAppend([straight(between(rng, 78, 108), { half: 5.3, surface: 'gravel' })]);
  }
  if (!finishOK) return null;
  if (counts.hairpin < req.hairpin || counts.banked < req.banked || counts.technical < req.technical) return null;
  if (total < 760 || total > 2100) return null;
  return { fine, segments, total };
}

// ---------- elevation + features + pacenotes ----------
function buildElevation(rng, total, segments) {
  const amp1 = between(rng, 2.0, 3.4);
  const amp2 = between(rng, 0.9, 1.8);
  const amp3 = between(rng, 0.3, 0.7);
  const L1 = between(rng, 88, 130), L2 = between(rng, 44, 68), L3 = between(rng, 21, 32);
  const p1 = rng() * 6.28, p2 = rng() * 6.28, p3 = rng() * 6.28;
  const base = (s) =>
    amp1 * (Math.sin(s / L1 + p1) - Math.sin(p1)) +
    amp2 * (Math.sin(s / L2 + p2) - Math.sin(p2)) +
    amp3 * (Math.sin(s / L3 + p3) - Math.sin(p3));

  // candidate positions on straights / gentle bends for crests and drops
  const eligible = [];
  const straightSegs = [];
  for (const seg of segments) {
    const len = seg.s1 - seg.s0;
    if (seg.kind === 'straight' && len >= 72 && seg.s0 > 58 && seg.s1 < total - 64) straightSegs.push(seg);
    if (seg.s0 < 70 || seg.s1 > total - 95) continue;
    if ((seg.kind === 'straight' && len > 46) || (Math.abs(seg.turn) <= 46 && seg.kind === 'sweep')) {
      for (let s = seg.s0 + Math.min(22, len * 0.3); s <= seg.s1 - Math.min(16, len * 0.25); s += 4) {
        if (s > 78 && s < total - 88) eligible.push(s);
      }
    }
  }
  const features = [];
  const farFrom = (s, gap) => features.every((f) => Math.abs(f.s - s) >= gap);
  const place = (feat, gap, tries = 80) => {
    for (let pass = 0; pass < 3; pass++) {
      const useGap = pass === 2 ? gap * 0.72 : gap;
      for (let i = 0; i < tries; i++) {
        let s;
        if (pass === 0 && eligible.length) s = eligible[Math.floor(rng() * eligible.length)];
        else {
          s = between(rng, 72, total - 88);
          const seg = segments.find((q) => s >= q.s0 && s < q.s1);
          if (!seg || Math.abs(seg.turn) > 115) continue;
        }
        if (s <= 68 || s >= total - 84 || !farFrom(s, useGap)) continue;
        const f = { ...feat, s };
        features.push(f);
        return f;
      }
    }
    return null;
  };
  const placeJump = (feat, gap) => {
    for (let pass = 0; pass < 3; pass++) {
      const useGap = pass === 2 ? gap * 0.78 : gap;
      for (let i = 0; i < 90 && straightSegs.length; i++) {
        const seg = straightSegs[Math.floor(rng() * straightSegs.length)];
        const lo = seg.s0 + feat.ramp + 2, hi = seg.s1 - feat.land - 2;
        if (hi <= lo) continue;
        const s = between(rng, lo, hi);
        if (s <= 70 || s >= total - 82 || !farFrom(s, useGap)) continue;
        const f = { ...feat, s };
        features.push(f);
        return f;
      }
    }
    return null;
  };

  const jumpTarget = total > 1350 ? 3 : 2;
  for (let i = 0; i < jumpTarget; i++) {
    placeJump({
      type: 'jump',
      height: between(rng, 1.8, 2.35),
      ramp: between(rng, 20, 25),
      land: between(rng, 28, 35),
    }, 80);
  }
  const crestTarget = total > 1250 ? 3 : 2;
  for (let i = 0; i < crestTarget; i++) place({ type: 'crest', spread: between(rng, 26, 42), height: between(rng, 2.0, 3.3) }, 48);
  const dropTarget = total > 1250 ? 3 : 2;
  for (let i = 0; i < dropTarget; i++) place({ type: 'drop', len: between(rng, 9, 15), drop: between(rng, 1.8, 3.4) }, 50);
  features.sort((a, b) => a.s - b.s);

  const profile = (s) => {
    let y = base(s);
    for (const f of features) {
      const d = s - f.s;
      if (f.type === 'jump') {
        if (d > -f.ramp && d <= 0) y += f.height * smoothstep((d + f.ramp) / f.ramp);
        else if (d > 0 && d < f.land) {
          const t = d / f.land;
          y += f.height * (1 - t) * (1 - t);
        }
      } else if (f.type === 'crest') {
        if (Math.abs(d) < f.spread) y += f.height * 0.5 * (1 + Math.cos((Math.PI * d) / f.spread));
      } else if (f.type === 'drop') {
        if (d > 0) y -= f.drop * smoothstep(d / f.len);
      }
    }
    return y;
  };
  return { profile, features };
}

function severityOf(deg) {
  const a = Math.abs(deg);
  if (a >= 150) return 1;
  if (a >= 90) return 2;
  if (a >= 64) return 3;
  if (a >= 44) return 4;
  if (a >= 28) return 5;
  return 6;
}

function buildPacenotes(segments, features, total, finishLineS) {
  const notes = [];
  const referenced = new Set();
  // +yaw curves toward +X, which is a left-hand bend seen from the chase camera
  const dirWord = (turn) => (turn > 0 ? 'left' : 'right');
  for (const seg of segments) {
    const deg = Math.abs(seg.turn);
    if (deg < 24) continue;
    const d = dirWord(seg.turn);
    const followed = features.find((f) => f.s > seg.s1 - 18 && f.s < seg.s1 + 46 && (f.type === 'crest' || f.type === 'jump' || f.type === 'drop'));
    let into = '';
    if (followed) {
      referenced.add(followed);
      if (followed.type === 'drop') into = ' then drop';
      else if (followed.type === 'jump') into = ' into jump';
      else into = ' into crest';
    }
    let text;
    const hairpin = deg >= 150;
    const tight = seg.narrow || deg >= 92 || seg.severity <= 2;
    if (hairpin) {
      text = `Hairpin ${d}`;
      if (into) text += into;
    } else if (seg.narrow && tight && deg >= 42) {
      text = `Caution, tight ${d}${into ? '' : ''}`;
    } else if (tight) {
      text = `Caution, tight ${d}`;
    } else {
      const sev = seg.severity || severityOf(seg.turn);
      text = `${d === 'right' ? 'Right' : 'Left'} ${sev}${into}`;
    }
    notes.push({ s: seg.s0, text, kind: hairpin ? 'hairpin' : tight ? 'tight' : 'corner' });
  }
  for (const f of features) {
    if (referenced.has(f)) continue;
    if (f.type === 'jump') notes.push({ s: f.s, text: 'Jump', kind: 'jump' });
    else if (f.type === 'drop') notes.push({ s: f.s, text: 'Sharp drop', kind: 'drop' });
    else if (f.type === 'crest') notes.push({ s: f.s, text: 'Crest', kind: 'crest' });
  }
  notes.push({ s: finishLineS, text: 'Finish', kind: 'finish' });
  notes.sort((a, b) => a.s - b.s);
  const out = [];
  for (const n of notes) {
    const prev = out[out.length - 1];
    if (prev && n.s - prev.s < 21) {
      if (n.kind === 'corner' || n.kind === 'hairpin' || n.kind === 'tight') out[out.length - 1] = n;
      continue;
    }
    out.push(n);
  }
  return out;
}

// ---------- global sampling helpers ----------
function nearestIndex(track, x, z) {
  const samples = track.samples;
  const n = samples.length;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < n; i += 4) {
    const p = samples[i];
    const d = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  const lo = Math.max(0, best - 4), hi = Math.min(n - 1, best + 4);
  for (let i = lo; i <= hi; i++) {
    const p = samples[i];
    const d = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export function locateGlobal(track, x, z) {
  const idx = nearestIndex(track, x, z);
  const p = track.samples[idx];
  const dx = x - p.x, dz = z - p.z;
  return {
    idx,
    s: clamp(p.s + dx * p.tx + dz * p.tz, 0, track.length),
    d: dx * p.rx + dz * p.rz,
  };
}

function buildDecor(track, rng) {
  const { samples, length } = track;
  const trees = [];
  const rocks = [];
  const bushes = [];
  const clearOfRoad = (x, z, margin) => {
    const loc = locateGlobal(track, x, z);
    const p = samples[loc.idx];
    const half = p.half || ROAD_HALF;
    return Math.abs(loc.d) >= half + margin && Math.hypot(x - p.x, z - p.z) >= half + margin * 0.75;
  };
  const heightAt = (x, z) => {
    const loc = locateGlobal(track, x, z);
    return groundYAt(track, loc.s, loc.d);
  };
  for (let s = 13; s < length - 8; s += 5.2) {
    for (const side of [-1, 1]) {
      const base = sampleAt(track, s);
      const half = base.half || ROAD_HALF;
      const bands = [
        [0.62, half + 2.7, half + 6.8],
        [0.52, half + 7.6, half + 16],
        [0.34, half + 18, half + 36],
      ];
      for (const [chance, d0, d1] of bands) {
        if (rng() >= chance) continue;
        const sj = clamp(s + (rng() - 0.5) * 4.4, 8, length - 4);
        const d = side * between(rng, d0, d1);
        const p = sampleAt(track, sj);
        const x = p.x + p.rx * d, z = p.z + p.rz * d;
        if (!clearOfRoad(x, z, 2.3)) continue;
        const sc = between(rng, 0.78, 1.62);
        trees.push({
          x, z, y: heightAt(x, z) - 0.12, sc, sy: between(rng, 0.9, 1.3),
          rot: rng() * Math.PI * 2, r: 0.38 * sc + 0.16,
          hue: 0.3 + (rng() - 0.5) * 0.055, sat: 0.36 + rng() * 0.16, lum: 0.23 + rng() * 0.1,
        });
      }
    }
  }
  for (let i = 0; i < 70; i++) {
    const s = between(rng, 14, length - 14);
    const p = sampleAt(track, s);
    const side = sign(rng);
    const d = side * between(rng, (p.half || ROAD_HALF) + 1.4, (p.half || ROAD_HALF) + 9.5);
    const x = p.x + p.rx * d, z = p.z + p.rz * d;
    if (!clearOfRoad(x, z, 1.1)) continue;
    rocks.push({ x, z, y: heightAt(x, z) + 0.08, sc: between(rng, 0.45, 1.15), rot: rng() * 6.28, g: between(rng, 0.4, 0.62) });
  }
  for (let i = 0; i < 110; i++) {
    const s = between(rng, 12, length - 12);
    const p = sampleAt(track, s);
    const side = sign(rng);
    const d = side * between(rng, (p.half || ROAD_HALF) + 1.2, (p.half || ROAD_HALF) + 7.5);
    const x = p.x + p.rx * d, z = p.z + p.rz * d;
    if (!clearOfRoad(x, z, 1.0)) continue;
    const sc = between(rng, 0.55, 1.35);
    bushes.push({
      x, z, y: heightAt(x, z) + 0.22 * sc, sc, sy: between(rng, 0.62, 0.9),
      rot: rng() * 6.28, hue: 0.28 + (rng() - 0.5) * 0.06, lum: between(rng, 0.2, 0.3),
    });
  }
  track.trees = trees;
  track.rocks = rocks;
  track.bushes = bushes;
  // spatial hash for fast physics tree queries
  const grid = new Map();
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i];
    const key = gridKey(Math.floor(t.x / 8), Math.floor(t.z / 8));
    let cell = grid.get(key);
    if (!cell) grid.set(key, (cell = []));
    cell.push(i);
  }
  track.treeGrid = grid;
}

export function createStage(seed) {
  const baseSeed = seed == null ? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) : (seed >>> 0);
  let route = null;
  let rng = null;
  const req = {
    hairpin: 1 + Math.floor(Math.random() * 99) % 2, // overwritten per rng below
  };
  for (let attempt = 0; attempt < 60 && !route; attempt++) {
    rng = makeRng((baseSeed + attempt * 2654435761) >>> 0);
    const r = rng();
    let target, need;
    if (r < 0.34) { target = between(rng, 840, 1000); need = { hairpin: 1, banked: 2, technical: 2 }; }
    else if (r < 0.72) { target = between(rng, 1120, 1380); need = { hairpin: rng() < 0.55 ? 2 : 1, banked: 2, technical: 2 }; }
    else { target = between(rng, 1460, 1700); need = { hairpin: 2, banked: 3, technical: 2 + (rng() < 0.4 ? 1 : 0) }; }
    route = makeRoute(rng, target, need);
  }
  if (!route) {
    // deterministic fallback (very unlikely) — retry with generous simple requirements
    rng = makeRng((baseSeed ^ 0x9e3779b9) >>> 0);
    route = makeRoute(rng, 1050, { hairpin: 1, banked: 2, technical: 2 });
  }
  const { fine, segments, total } = route;
  const { profile, features } = buildElevation(rng, total, segments);

  // resample onto the 2 m grid
  const count = Math.round(total / SAMPLE_STEP) + 1;
  const step = total / (count - 1);
  const samples = [];
  let fj = 0;
  for (let i = 0; i < count; i++) {
    const s = i === count - 1 ? total : i * step;
    while (fj < fine.length - 2 && fine[fj + 1].s < s) fj++;
    const a = fine[fj], b = fine[fj + 1];
    const t = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1);
    const yaw = wrapAngle(a.yaw + wrapAngle(b.yaw - a.yaw) * t);
    const seg = segments.find((q) => s >= q.s0 && s < q.s1) || segments[segments.length - 1];
    samples.push({
      s, x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), yaw,
      tx: Math.sin(yaw), tz: Math.cos(yaw), rx: Math.cos(yaw), rz: -Math.sin(yaw),
      y: 0, k: 0, half: seg.half, bank: 0, surface: seg.surface,
    });
  }
  // width smoothing across segment joins
  const rawHalf = samples.map((p) => p.half);
  for (let i = 0; i < samples.length; i++) {
    let sum = 0, w = 0;
    for (let j = Math.max(0, i - 5); j <= Math.min(samples.length - 1, i + 5); j++) {
      const ww = 6 - Math.abs(j - i);
      sum += rawHalf[j] * ww; w += ww;
    }
    samples[i].half = sum / w;
  }
  // banked corners: tilt down toward the inside, smoothed over approaches
  const rawBank = new Array(samples.length).fill(0);
  for (const p of samples) {
    const seg = segments.find((q) => p.s >= q.s0 && p.s < q.s1);
    if (seg && seg.banked) rawBank[samples.indexOf(p)] = -Math.sign(seg.turn) * (seg.bankAngle || 0.12);
  }
  for (let i = 0; i < samples.length; i++) {
    let sum = 0, w = 0;
    for (let j = Math.max(0, i - 10); j <= Math.min(samples.length - 1, i + 10); j++) {
      const ww = 11 - Math.abs(j - i);
      sum += rawBank[j] * ww; w += ww;
    }
    samples[i].bank = sum / w;
  }
  for (const p of samples) p.y = profile(p.s);
  for (let i = 0; i < samples.length; i++) {
    const a = samples[Math.max(0, i - 1)], b = samples[Math.min(samples.length - 1, i + 1)];
    samples[i].k = wrapAngle(b.yaw - a.yaw) / Math.max(1e-6, b.s - a.s);
  }

  const finishLineS = total - 17;
  const track = {
    name: pick(rng, STAGE_NAMES),
    seed: baseSeed,
    length: total,
    step,
    samples,
    segments,
    features,
    jumps: [],
    pacenotes: [],
    startS: 6,
    startLineS: 13,
    finishS: finishLineS - 0.6,
    finishLineS,
    roadHalf: ROAD_HALF,
  };
  track.bounds = boundsOf(samples);
  for (const f of features) {
    if (f.type !== 'jump') continue;
    const p = sampleAt(track, f.s);
    track.jumps.push({ s: f.s, crestY: profile(f.s), yaw: p.yaw, height: f.height });
  }
  track.jumps.sort((a, b) => a.s - b.s);
  track.pacenotes = buildPacenotes(segments, features, total, finishLineS);
  track.stats = {
    corners: segments.filter((s) => Math.abs(s.turn) >= 24).length,
    hairpins: segments.filter((s) => Math.abs(s.turn) >= 150).length,
    banked: segments.filter((s) => s.banked).length,
    technical: segments.filter((s) => s.technical).length,
    jumps: track.jumps.length,
    crests: features.filter((f) => f.type === 'crest').length,
    drops: features.filter((f) => f.type === 'drop').length,
  };
  buildDecor(track, makeRng((baseSeed ^ 0xa5a5a5a5) >>> 0));
  return track;
}

function boundsOf(samples) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of samples) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return { minX, maxX, minZ, maxZ };
}

export function sampleAt(track, s) {
  const n = track.samples.length;
  const sc = clamp(s, 0, track.length);
  const f = sc / track.step;
  const i = Math.min(n - 2, Math.max(0, Math.floor(f)));
  const t = clamp(f - i, 0, 1);
  const a = track.samples[i], b = track.samples[i + 1];
  const yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * t;
  const halfA = a.half ?? ROAD_HALF, halfB = b.half ?? ROAD_HALF;
  return {
    s: sc,
    x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), y: lerp(a.y, b.y, t), yaw,
    tx: Math.sin(yaw), tz: Math.cos(yaw), rx: Math.cos(yaw), rz: -Math.sin(yaw),
    k: lerp(a.k, b.k, t),
    half: lerp(halfA, halfB, t),
    bank: lerp(a.bank || 0, b.bank || 0, t),
    surface: t < 0.5 ? a.surface || 'gravel' : b.surface || 'gravel',
  };
}

// Shared ground height: crowned/banked road, shoulder drop, then rolling forest floor.
export function groundYAt(track, s, d) {
  const p = sampleAt(track, s);
  const half = p.half || ROAD_HALF;
  const ad = Math.abs(d);
  const bank = p.bank || 0;
  const noise = Math.sin(s * 0.06 + d * 0.13) * 0.55 + Math.sin(s * 0.027 - d * 0.19 + 1.7) * 0.45;
  if (ad <= half) {
    const q = d / half;
    return p.y + bank * d - CROWN * q * q;
  }
  const edge = p.y + bank * Math.sign(d) * half - CROWN;
  let y = edge - smoothstep((ad - half) / 1.7) * 0.2;
  const out = ad - half;
  if (out > 2.4) {
    const k = out - 2.4;
    y += smoothstep(k / 12) * (noise * 1.5 + k * 0.02);
  }
  return y;
}

// Find nearest centerline point. hint is the previous sample index; small search window.
export function locate(track, x, z, hint = -1) {
  const n = track.samples.length;
  let best = 0, bestD = Infinity;
  let lo = 0, hi = n - 1;
  const h = hint | 0;
  if (hint >= 0 && h < n) {
    lo = Math.max(0, h - 18);
    hi = Math.min(n - 1, h + 22);
  }
  for (let i = lo; i <= hi; i++) {
    const p = track.samples[i];
    const dx = x - p.x, dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD) { bestD = d2; best = i; }
  }
  if (hint >= 0 && ((best === lo && lo > 0) || (best === hi && hi < n - 1))) {
    lo = Math.max(0, best - 80);
    hi = Math.min(n - 1, best + 80);
    bestD = Infinity;
    for (let i = lo; i <= hi; i++) {
      const p = track.samples[i];
      const dx = x - p.x, dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) { bestD = d2; best = i; }
    }
  }
  const p = track.samples[best];
  const dx = x - p.x, dz = z - p.z;
  return {
    idx: best,
    s: clamp(p.s + dx * p.tx + dz * p.tz, 0, track.length),
    d: dx * p.rx + dz * p.rz,
  };
}
