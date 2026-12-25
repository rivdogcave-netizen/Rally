// Ridgeline Rally — one simple gravel forest stage with corners and two jumps.
// Pure math, no rendering dependencies so it can be tested headlessly.

export const SAMPLE_STEP = 2;
export const ROAD_HALF = 5.6;
export const TRACK_LIMIT = 6.9;
export const JUMP_MIN_SPEED = 8.5;

const JUMP_HEIGHT = 2.0;
const JUMP_RAMP = 22;
const JUMP_LAND = 32;

// Stage layout: straights and turns walked from the start line. `jumpAt` places a
// crest jump that many metres into the segment.
const LAYOUT = [
  { len: 85 },
  { len: 65, turn: 35 },
  { len: 40 },
  { len: 75, turn: -70 },
  { len: 45 },
  { len: 60, turn: 75 },
  { len: 90, jumpAt: 28 },
  { len: 55, turn: -80 },
  { len: 45 },
  { len: 50, turn: 55 },
  { len: 65, turn: -95 },
  { len: 75 },
  { len: 55, turn: 65 },
  { len: 50, turn: -45 },
  { len: 100, jumpAt: 36 },
  { len: 60, turn: 80 },
  { len: 55, turn: -75 },
  { len: 70 },
  { len: 60, turn: 45 },
  { len: 110 },
];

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

function buildCenterline() {
  const FINE_STEP = 0.5;
  const fine = [{ s: 0, x: 0, z: 0, yaw: 0 }];
  const jumps = [];
  let x = 0;
  let z = 0;
  let yaw = 0;
  let dist = 0;
  let segStart = 0;
  for (const seg of LAYOUT) {
    const n = Math.max(1, Math.ceil(seg.len / FINE_STEP));
    const ds = seg.len / n;
    const turn = ((seg.turn || 0) * Math.PI) / 180;
    if (seg.jumpAt != null) jumps.push({ s: segStart + seg.jumpAt });
    for (let i = 0; i < n; i++) {
      yaw = wrapAngle(yaw + turn / n);
      x += Math.sin(yaw) * ds;
      z += Math.cos(yaw) * ds;
      dist += ds;
      fine.push({ s: dist, x, z, yaw });
    }
    segStart += seg.len;
  }
  return { fine, jumps, total: dist };
}

function makeProfile(jumps) {
  const rolling = (s) =>
    2.3 * Math.sin(s / 95) + 1.15 * Math.sin(s / 43 + 1.7) + 0.5 * Math.sin(s / 21 + 0.4);
  const base0 = rolling(0);
  return (s) => {
    let y = rolling(s) - base0;
    for (const j of jumps) {
      const d = s - j.s;
      if (d > -JUMP_RAMP && d <= 0) {
        y += JUMP_HEIGHT * smoothstep((d + JUMP_RAMP) / JUMP_RAMP);
      } else if (d > 0 && d < JUMP_LAND) {
        const t = d / JUMP_LAND;
        y += JUMP_HEIGHT * (1 - t) * (1 - t);
      }
    }
    return y;
  };
}

export function createStage() {
  const { fine, jumps, total } = buildCenterline();
  const count = Math.round(total / SAMPLE_STEP) + 1;
  const step = total / (count - 1);
  const samples = [];

  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = i === count - 1 ? total : i * step;
    while (j < fine.length - 2 && fine[j + 1].s < s) j++;
    const a = fine[j];
    const b = fine[j + 1];
    const t = (s - a.s) / Math.max(1e-6, b.s - a.s);
    const yaw = wrapAngle(a.yaw + wrapAngle(b.yaw - a.yaw) * t);
    samples.push({
      s,
      x: lerp(a.x, b.x, t),
      z: lerp(a.z, b.z, t),
      yaw,
      tx: Math.sin(yaw),
      tz: Math.cos(yaw),
      rx: Math.cos(yaw),
      rz: -Math.sin(yaw),
      y: 0,
      k: 0,
    });
  }

  const profile = makeProfile(jumps);
  for (const p of samples) p.y = profile(p.s);
  for (let i = 0; i < count; i++) {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(count - 1, i + 1)];
    pK(samples[i], wrapAngle(b.yaw - a.yaw) / Math.max(1e-6, b.s - a.s));
  }

  for (const jmp of jumps) {
    jmp.crestY = profile(jmp.s);
    jmp.yaw = sampleAt({ length: total, step, samples }, jmp.s).yaw;
  }

  const track = {
    name: 'BLACKPINE FOREST',
    length: total,
    step,
    samples,
    jumps,
    startS: 6,
    startLineS: 11,
    finishS: total - 22,
    finishLineS: total - 16,
    roadHalf: ROAD_HALF,
    limit: TRACK_LIMIT,
  };
  track.bounds = boundsOf(samples);
  return track;
}

function pK(sample, k) {
  sample.k = k;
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
  const a = track.samples[i];
  const b = track.samples[i + 1];
  const yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * t;
  return {
    s: sc,
    x: lerp(a.x, b.x, t),
    z: lerp(a.z, b.z, t),
    y: lerp(a.y, b.y, t),
    yaw,
    tx: Math.sin(yaw),
    tz: Math.cos(yaw),
    rx: Math.cos(yaw),
    rz: -Math.sin(yaw),
    k: lerp(a.k, b.k, t),
  };
}

// Ground height: road is flat across its width, the shoulder settles slightly.
export function groundYAt(track, s, d) {
  const base = sampleAt(track, s).y;
  const ad = Math.abs(d);
  if (ad <= ROAD_HALF) return base;
  return base - smoothstep((ad - ROAD_HALF) / 1.6) * 0.18;
}

// Find the nearest centerline point. `hint` is the previous sample index; the search
// window is small so this stays cheap on every physics step.
export function locate(track, x, z, hint = -1) {
  const n = track.samples.length;
  let best = 0;
  let bestD = Infinity;
  let lo = 0;
  let hi = n - 1;
  const h = hint | 0;
  if (hint >= 0 && h < n) {
    lo = Math.max(0, h - 18);
    hi = Math.min(n - 1, h + 22);
  }
  for (let i = lo; i <= hi; i++) {
    const p = track.samples[i];
    const dx = x - p.x;
    const dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD) {
      bestD = d2;
      best = i;
    }
  }
  // Recover quickly if the car jumped farther than the local window.
  if (hint >= 0 && ((best === lo && lo > 0) || (best === hi && hi < n - 1))) {
    lo = Math.max(0, best - 70);
    hi = Math.min(n - 1, best + 70);
    bestD = Infinity;
    for (let i = lo; i <= hi; i++) {
      const p = track.samples[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) {
        bestD = d2;
        best = i;
      }
    }
  }
  const p = track.samples[best];
  const dx = x - p.x;
  const dz = z - p.z;
  return {
    idx: best,
    s: clamp(p.s + dx * p.tx + dz * p.tz, 0, track.length),
    d: dx * p.rx + dz * p.rz,
  };
}
