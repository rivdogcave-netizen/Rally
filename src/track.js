// Ridgeline Rally — procedural stage generation, surface model and environment queries.
// Pure JS (no rendering dependencies) so it can be unit-tested in Node.

export const DS = 1.0;
export const HALF_WIDTH = 3.7;
export const BARRIER_DIST = 5.9;
export const CAR_HALF_WIDTH = 0.92;
export const MAX_LATERAL = BARRIER_DIST - CAR_HALF_WIDTH;
export const SHOULDER_DROP = 0.10;

export const STAGES = [
  {
    id: 'blackpine',
    number: '01',
    name: 'BLACKPINE GRAVEL',
    shortName: 'BLACKPINE',
    region: 'NORTH FOREST',
    biome: 'forest',
    surface: 'gravel',
    length: 2650,
    seed: 7411,
    startStraight: 92,
    weather: 'clear',
    difficulty: 1,
    crestCount: 2,
    bend: 1.0,
    target: { gold: 108, silver: 128, bronze: 154 },
    blurb: 'Fast, flowing forest gravel. Loose marbles on the racing line and soft mud in the hollows.',
    notes: 'Wide and quick. Watch the mud patches and keep it tidy over the two crests.',
  },
  {
    id: 'colpierre',
    number: '02',
    name: 'COL DE PIERRE',
    shortName: 'COL PIERRE',
    region: 'ALPINE TARMAC',
    biome: 'mountain',
    surface: 'tarmac',
    length: 3000,
    seed: 2119,
    startStraight: 88,
    weather: 'clear',
    difficulty: 2,
    crestCount: 2,
    bend: 1.12,
    target: { gold: 126, silver: 148, bronze: 176 },
    blurb: 'A climbing mountain ribbon of Tarmac with committed sweepers, a hairpin and a blind crest.',
    notes: 'High grip, high speed. Brake in a straight line and let the rear settle before power.',
  },
  {
    id: 'frostline',
    number: '03',
    name: 'FROSTLINE PASS',
    shortName: 'FROSTLINE',
    region: 'NORDIC SNOW',
    biome: 'snow',
    surface: 'snow',
    length: 2500,
    seed: 5303,
    startStraight: 96,
    weather: 'snow',
    difficulty: 2,
    crestCount: 2,
    bend: 0.94,
    target: { gold: 116, silver: 138, bronze: 166 },
    blurb: 'Snow-covered forest road. Long, lazy slides with snowbanks waiting to catch overconfidence.',
    notes: 'Smooth inputs. The snowbanks are soft but the grip is not — brake early.',
  },
  {
    id: 'coyote',
    number: '04',
    name: 'COYOTE MESA',
    shortName: 'COYOTE',
    region: 'RED DESERT',
    biome: 'desert',
    surface: 'dirt',
    length: 2800,
    seed: 8821,
    startStraight: 94,
    weather: 'clear',
    difficulty: 2,
    crestCount: 3,
    bend: 1.06,
    target: { gold: 118, silver: 140, bronze: 168 },
    blurb: 'Sun-baked desert dirt. Sandy berms, blind crests and a dusty mud crossing at the old creek.',
    notes: 'Dust hides the exit. Trust the pace notes and use the crests to carry speed.',
  },
];

export const WEATHER_OPTIONS = [
  { id: 'clear', name: 'CLEAR', icon: '☀', desc: 'Dry, predictable grip' },
  { id: 'rain', name: 'RAIN', icon: '☂', desc: 'Wet, slick tarmac' },
  { id: 'snow', name: 'SNOW', icon: '❄', desc: 'Loose, low-grip surface' },
];

// ---------- deterministic random + noise ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------- curvature / elevation schedule ----------
function buildCurvatureEvents(profile, rng) {
  const L = profile.length;
  const events = [];
  const crestPositions = [];
  const wantedCrests = profile.crestCount || 2;
  let s = 0;
  let heading = 0;
  let sinceHairpin = 999;
  const startStraight = profile.startStraight || 90;
  events.push({ type: 'straight', len: startStraight, k: 0 });
  s += startStraight;
  const limit = 1.58;
  let guard = 0;

  const chooseSign = (preferCounter = true) => {
    if (Math.abs(heading) > 0.42 && preferCounter) return -Math.sign(heading);
    const towardCenter = heading > 0.12 ? -1 : heading < -0.12 ? 1 : rng() < 0.5 ? -1 : 1;
    return rng() < 0.68 ? towardCenter : -towardCenter;
  };

  while (s < L - 150 && guard++ < 80) {
    // Guarantee each crest sits on a proper straight with a clean landing zone.
    if (crestPositions.length < wantedCrests && s > 300 + crestPositions.length * 470 && s < L - 430) {
      const len = 100 + rng() * 18;
      events.push({ type: 'straight', len, k: 0 });
      crestPositions.push(s + len * 0.47);
      s += len;
      continue;
    }
    const roll = rng();
    sinceHairpin += 40;
    let type;
    if (sinceHairpin > 270 && roll < 0.11) type = 'hairpin';
    else if (roll < 0.23) type = 'straight';
    else if (roll < 0.49) type = 'sweep';
    else if (roll < 0.76) type = 'medium';
    else if (roll < 0.92) type = 'tight';
    else type = 'sbend';

    if (type === 'straight') {
      const len = 28 + rng() * 60;
      events.push({ type, len, k: 0 });
      s += len;
      continue;
    }
    if (type === 'hairpin') {
      const sign = heading >= 0 ? -1 : 1;
      const angle = (1.72 + rng() * 0.5) * profile.bend;
      const absK = 0.05 + rng() * 0.014;
      const len = clamp(angle / absK, 28, 62);
      if (Math.abs(heading + sign * absK * len) > 2.15 || s + len > L - 170) {
        const l = 34 + rng() * 30;
        events.push({ type: 'straight', len: l, k: 0 });
        s += l;
        continue;
      }
      events.push({ type, len, k: sign * absK });
      heading += sign * absK * len;
      s += len;
      sinceHairpin = 0;
      // always release the hairpin with a short straight
      const l2 = 22 + rng() * 28;
      events.push({ type: 'straight', len: l2, k: 0 });
      s += l2;
      continue;
    }
    if (type === 'sbend') {
      const sign = chooseSign();
      const lenEach = 27 + rng() * 22;
      const k1 = (0.011 + rng() * 0.014) * profile.bend;
      const k2 = k1 * (0.72 + rng() * 0.5);
      const delta1 = sign * k1 * lenEach;
      const delta2 = -sign * k2 * lenEach;
      if (Math.abs(heading + delta1) > limit || Math.abs(heading + delta1 + delta2) > limit) {
        events.push({ type: 'straight', len: 30, k: 0 });
        s += 30;
        continue;
      }
      events.push({ type: 'medium', len: lenEach, k: sign * k1 });
      events.push({ type: 'medium', len: lenEach, k: -sign * k2 });
      heading += delta1 + delta2;
      s += lenEach * 2;
      continue;
    }
    // single bend
    let absK, minLen, maxLen;
    if (type === 'sweep') {
      absK = 0.0048 + rng() * 0.0044;
      minLen = 52;
      maxLen = 98;
    } else if (type === 'medium') {
      absK = 0.011 + rng() * 0.009;
      minLen = 40;
      maxLen = 68;
    } else {
      absK = (0.025 + rng() * 0.016) * profile.bend;
      minLen = 26;
      maxLen = 42;
    }
    const sign = chooseSign();
    let len = minLen + rng() * (maxLen - minLen);
    const budget = (limit - heading * sign) / absK;
    if (budget < 20) {
      const l = 28 + rng() * 22;
      events.push({ type: 'straight', len: l, k: 0 });
      s += l;
      continue;
    }
    len = Math.min(len, budget);
    len = Math.min(len, L - 150 - s);
    if (len < 14) break;
    events.push({ type, len, k: sign * absK });
    heading += sign * absK * len;
    s += len;
    // short breathing room on quicker bends
    if (type !== 'sweep' && rng() < 0.55) {
      const gap = 14 + rng() * 24;
      events.push({ type: 'straight', len: gap, k: 0 });
      s += gap;
    }
  }
  // release final corner and run to the flying finish
  events.push({ type: 'straight', len: Math.max(30, L - s), k: 0 });
  return { events, crestPositions };
}

function buildElevation(profile, rng, length, crestPositions) {
  const N = Math.round(length / DS) + 1;
  const phase1 = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;
  const bias = (rng() - 0.5) * 0.035;
  const baseGrade = (s) =>
    bias +
    0.042 * Math.sin(s / 195 + phase1) +
    0.025 * Math.sin(s / 86 + phase2) +
    0.012 * Math.sin(s / 41 + phase1 * 1.7);

  const grade = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = i * DS;
    // keep start grid reasonably level
    const startEase = smoothstep(0, 45, s);
    grade[i] = baseGrade(s) * startEase;
  }
  const elev = new Float32Array(N);
  for (let i = 1; i < N; i++) {
    elev[i] = elev[i - 1] + grade[i] * DS;
  }
  // Real jump crests: a smooth raised hump added straight to the elevation profile.
  // Curvature at the summit is H*pi^2/(2h^2); once v^2 * curvature exceeds gravity
  // the car leaves the road and flies ballistically to the landing.
  const crests = [];
  for (const cs of crestPositions || []) {
    if (cs < 250 || cs > length - 280) continue;
    const H = 0.27 + rng() * 0.075;
    const h = 4.3 + rng() * 0.5;
    crests.push({ s: cs, H, h, A: (H * Math.PI * Math.PI) / (2 * h * h) });
    const i0 = Math.max(0, Math.floor((cs - h) / DS));
    const i1 = Math.min(N - 1, Math.ceil((cs + h) / DS));
    for (let i = i0; i <= i1; i++) {
      const x = Math.abs(i * DS - cs) / h;
      if (x < 1) elev[i] += H * 0.5 * (1 + Math.cos(Math.PI * x));
    }
  }
  crests.sort((a, b) => a.s - b.s);
  return { elev, crests, gradeAt: (i) => grade[Math.max(0, Math.min(N - 1, i))] };
}

function integrateTrack(profile, rng) {
  const L = profile.length;
  const N = Math.round(L / DS) + 1;
  const { events, crestPositions } = buildCurvatureEvents(profile, rng);
  const targetK = new Float32Array(N);
  let ei = 0;
  let acc = 0;
  const evEnds = [];
  for (const ev of events) {
    acc += ev.len;
    evEnds.push(acc);
  }
  for (let i = 0; i < N; i++) {
    const s = (i + 0.5) * DS;
    while (ei < evEnds.length - 1 && s > evEnds[ei]) ei++;
    targetK[i] = events[ei].k;
  }
  const { elev, crests } = buildElevation(profile, rng, L, crestPositions);
  const samples = new Array(N);
  let x = 0;
  let z = 0;
  let yaw = 0;
  let k = 0;
  const rate = 0.0058; // curvature change per metre — gives natural clothoid entries
  for (let i = 0; i < N; i++) {
    const target = targetK[i];
    const diff = target - k;
    k += clamp(diff, -rate * DS, rate * DS);
    const yawMid = yaw + k * DS * 0.5;
    if (i > 0) {
      x += Math.sin(yawMid) * DS;
      z += Math.cos(yawMid) * DS;
    }
    yaw += k * DS;
    const tx = Math.sin(yaw);
    const tz = Math.cos(yaw);
    samples[i] = {
      i,
      s: i * DS,
      x,
      y: elev[i],
      z,
      yaw,
      tx,
      tz,
      rx: tz,
      rz: -tx,
      k,
    };
  }
  return { samples, events, crests };
}

function validateTrack(samples, length) {
  const N = samples.length;
  const stride = 3;
  const minGap = 2 * (BARRIER_DIST + 4.0);
  const minGapSq = minGap * minGap;
  const sepIdx = Math.ceil(95 / DS);
  for (let i = 0; i < N; i += stride) {
    const a = samples[i];
    for (let j = i + sepIdx; j < N; j += stride) {
      const b = samples[j];
      const dx = a.x - b.x;
      const dz = a.z - b.z;
      if (dx * dx + dz * dz < minGapSq) return false;
    }
  }
  // also stop the finish area from sitting on top of the start
  return true;
}

function buildMudZones(profile, rng, length) {
  const zones = [];
  const n = 2 + (rng() < 0.4 ? 1 : 0);
  let s = 260 + rng() * 160;
  for (let i = 0; i < n && s < length - 240; i++) {
    const len = 34 + rng() * 34;
    zones.push({ a: s, b: s + len, depth: 0.72 + rng() * 0.28 });
    s += len + 380 + rng() * 380;
  }
  return zones;
}

function buildPaceNotes(samples, profile) {
  const N = samples.length;
  const L = profile.length;
  // smooth curvature over a 7m window
  const ks = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let sum = 0;
    let cnt = 0;
    for (let j = -3; j <= 3; j++) {
      const q = i + j;
      if (q >= 0 && q < N) {
        sum += samples[q].k;
        cnt++;
      }
    }
    ks[i] = sum / cnt;
  }
  const corners = [];
  let i = 10;
  const thresh = 0.0042;
  while (i < N - 10) {
    if (Math.abs(ks[i]) < thresh) {
      i++;
      continue;
    }
    const sign = Math.sign(ks[i]);
    const start = i;
    let lastAbove = i;
    let apexI = i;
    let apexAbs = 0;
    // grow the corner while it stays above threshold (allowing 8m of noise)
    let j = i;
    while (j < N - 10) {
      const abs = Math.abs(ks[j]);
      if (abs >= thresh && Math.sign(ks[j]) === sign) {
        lastAbove = j;
        if (abs > apexAbs) {
          apexAbs = abs;
          apexI = j;
        }
      } else if (j - lastAbove > 8) break;
      j++;
    }
    const end = lastAbove;
    const cornerLen = end - start;
    if (cornerLen >= 8 && apexAbs >= 0.0048) {
      const grade = apexAbs > 0.046 ? 1 : apexAbs > 0.032 ? 2 : apexAbs > 0.022 ? 3 : apexAbs > 0.0155 ? 4 : apexAbs > 0.0105 ? 5 : 6;
      const openLen = Math.max(2, Math.floor(cornerLen * 0.3));
      let first = 0;
      let last = 0;
      for (let q = 0; q < openLen; q++) {
        first += Math.abs(ks[start + q]);
        last += Math.abs(ks[end - q]);
      }
      let shape = '';
      if (grade <= 2) shape = 'DON\'T CUT';
      else if (last > first * 1.22) shape = 'TIGHTENS';
      else if (last < first * 0.78) shape = 'OPENS';
      const dir = sign > 0 ? 'RIGHT' : 'LEFT';
      corners.push({
        type: 'corner',
        s: start,
        apexS: apexI,
        endS: end,
        dir,
        sign,
        grade,
        shape,
        len: cornerLen,
        spoken: 0,
      });
    }
    i = end + 1;
  }
  // crests are already stored as elevation bumps; detect them from the grade profile
  const crests = [];
  for (let q = 4; q < N - 4; q++) {
    const g0 = samples[q].y - samples[q - 1].y;
    const g1 = samples[q + 1].y - samples[q].y;
    // a crest's grade falls sharply across the summit
    if (g0 > 0.025 && g1 < g0 - 0.008) {
      // confirm this is a peak in local slope over a 3m window
      const before = (samples[q].y - samples[q - 4].y) / 4;
      const after = (samples[q + 4].y - samples[q].y) / 4;
      if (before - after > 0.045) {
        if (!crests.some((c) => Math.abs(c - q) < 40)) crests.push(q);
      }
    }
  }
  const notes = [];
  for (const c of corners) notes.push(c);
  for (const c of crests) {
    notes.push({
      type: 'crest',
      s: c - 2,
      apexS: c,
      endS: c + 4,
      dir: '',
      grade: 0,
      shape: 'OVER CREST',
      len: 8,
      spoken: 0,
    });
  }
  notes.push({
    type: 'finish',
    s: L - 90,
    apexS: L - 20,
    endS: L,
    dir: '',
    grade: 0,
    shape: 'FLAT OUT',
    len: 70,
    spoken: 0,
  });
  notes.sort((a, b) => a.s - b.s);
  return notes;
}

const stageCache = new Map();

export function getStage(id) {
  return STAGES.find((s) => s.id === id) || STAGES[0];
}

export function generateStage(stageArg) {
  const profile = typeof stageArg === 'string' ? getStage(stageArg) : stageArg;
  const cacheKey = `${profile.id}:${profile.length}:${profile.seed}`;
  if (stageCache.has(cacheKey)) return stageCache.get(cacheKey);

  let built = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const rng = mulberry32(profile.seed + attempt * 7919);
    const candidate = integrateTrack(profile, rng);
    if (validateTrack(candidate.samples, profile.length)) {
      built = { ...candidate, attempt, rng };
      break;
    }
  }
  if (!built) {
    // extremely unlikely fallback: reduce bend severity and retry
    const fallback = { ...profile, bend: 0.55, crestCount: 2 };
    for (let attempt = 0; attempt < 40; attempt++) {
      const rng = mulberry32(profile.seed + 104729 + attempt * 3571);
      const candidate = integrateTrack(fallback, rng);
      if (validateTrack(candidate.samples, profile.length)) {
        built = { ...candidate, attempt, rng };
        break;
      }
    }
  }
  if (!built) throw new Error(`Could not generate stage ${profile.id}`);

  const { samples, crests } = built;
  const L = profile.length;
  const N = samples.length;
  const mudRng = mulberry32(profile.seed + 991);
  const mudZones = buildMudZones(profile, mudRng, L);
  const paceNotes = buildPaceNotes(samples, profile);

  // location of speed traps / split markers (for results flavour)
  const track = {
    profile,
    samples,
    length: L,
    minY: Math.min(...samples.map((s) => s.y)),
    maxY: Math.max(...samples.map((s) => s.y)),
    crests,
    mudZones,
    paceNotes,
  };
  stageCache.set(cacheKey, track);
  return track;
}

// ---------- lookup helpers ----------
export function rawSampleAt(track, s) {
  const f = clamp(s / DS, 0, track.samples.length - 1.0001);
  const i = Math.floor(f);
  const t = f - i;
  return { i, t, a: track.samples[i], b: track.samples[i + 1] };
}

export function sampleAt(track, s) {
  const { a, b, t } = rawSampleAt(track, s);
  const yaw = a.yaw + (b.yaw - a.yaw) * t;
  const tx = Math.sin(yaw);
  const tz = Math.cos(yaw);
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    yaw,
    tx,
    tz,
    rx: tz,
    rz: -tx,
    k: a.k + (b.k - a.k) * t,
  };
}

// Height of terrain relative to the road at barrier distance. Shared by mesh + physics.
export function terrainOffset(track, s, absd, side) {
  const biome = track.profile.biome;
  const d0 = absd - BARRIER_DIST;
  if (d0 <= 0) return 0;
  const n1 = valueNoise(s * 0.031 + side * 19.1, absd * 0.077 + 3.2) - 0.5;
  const n2 = valueNoise(s * 0.011 + side * 7.7, absd * 0.028) - 0.5;
  const n3 = valueNoise(s * 0.11 + 3.1, absd * 0.21 + side * 5.3) - 0.5;
  let slope;
  let amp;
  switch (biome) {
    case 'mountain':
      slope = side < 0 ? 0.34 : -0.24;
      amp = 5.5;
      break;
    case 'snow':
      slope = side < 0 ? 0.11 : 0.075;
      amp = 2.6;
      break;
    case 'desert':
      slope = side < 0 ? 0.05 : 0.035;
      amp = 2.2;
      break;
    default:
      slope = side < 0 ? 0.085 : 0.06;
      amp = 2.1;
  }
  let h = d0 * slope + (n1 * 1.4 + n2 * 2.2 + n3 * 0.55) * amp * smoothstep(0, 10, d0) * (0.45 + d0 * 0.028);
  if (biome === 'mountain') h += (n1 + 0.3) * Math.min(1, d0 / 22) * (side < 0 ? 9 : 3.5);
  if (biome === 'snow') h += (n2 + 0.25) * Math.min(1, d0 / 18) * 2.6;
  if (biome === 'desert') h += (n1 + 0.2) * Math.min(1, d0 / 26) * 2.2;
  return h;
}

export function terrainVisualHeight(track, s, d) {
  const smp = sampleAt(track, s);
  const absd = Math.abs(d);
  const side = d >= 0 ? 1 : -1;
  const edgeBase = smp.y - SHOULDER_DROP;
  if (absd >= BARRIER_DIST) {
    return edgeBase + terrainOffset(track, s, absd, side);
  }
  if (absd >= HALF_WIDTH) {
    const f = (absd - HALF_WIDTH) / (BARRIER_DIST - HALF_WIDTH);
    return smp.y - SHOULDER_DROP * f;
  }
  // road crown
  const crown = 0.025 * (1 - (absd / HALF_WIDTH) ** 2);
  return smp.y + crown;
}

// ---------- surfaces & grip ----------
export const BASE_MU = {
  gravel: 0.76,
  tarmac: 1.04,
  snow: 0.5,
  dirt: 0.66,
  mud: 0.4,
};

const VERGE_MU = {
  gravel: 0.5,
  tarmac: 0.58,
  snow: 0.3,
  dirt: 0.46,
};

const SURFACE_STIFF = {
  tarmac: 1.06,
  gravel: 0.86,
  dirt: 0.8,
  snow: 0.7,
  mud: 0.64,
};

export const WEATHER_GRIP = {
  clear: { gravel: 1, tarmac: 1, snow: 1, dirt: 1, mud: 1 },
  rain: { gravel: 0.9, tarmac: 0.79, snow: 0.86, dirt: 0.82, mud: 0.83 },
  snow: { gravel: 0.73, tarmac: 0.67, snow: 0.88, dirt: 0.7, mud: 0.78 },
};

export const COMPOUNDS = {
  soft: {
    id: 'soft',
    name: 'SOFT',
    desc: 'Maximum dry grip. The default punchy rally compound.',
    grip: { gravel: 1.05, tarmac: 1.06, snow: 0.94, dirt: 1.05, mud: 0.98 },
    weatherBonus: { clear: 1, rain: 0.97, snow: 0.97 },
  },
  hard: {
    id: 'hard',
    name: 'HARD',
    desc: 'Consistent, durable rubber. A touch less bite everywhere.',
    grip: { gravel: 1.0, tarmac: 1.0, snow: 0.93, dirt: 1.0, mud: 0.97 },
    weatherBonus: { clear: 1.01, rain: 0.94, snow: 0.94 },
  },
  wet: {
    id: 'wet',
    name: 'WET',
    desc: 'Cuts through rain and standing water. Strong in mud.',
    grip: { gravel: 0.98, tarmac: 1.03, snow: 0.95, dirt: 0.96, mud: 1.1 },
    weatherBonus: { clear: 0.97, rain: 1.09, snow: 0.99 },
  },
  snow: {
    id: 'snow',
    name: 'SNOW',
    desc: 'Studded winter rubber. Huge gains on snow and ice.',
    grip: { gravel: 0.93, tarmac: 0.9, snow: 1.18, dirt: 0.94, mud: 1.03 },
    weatherBonus: { clear: 0.98, rain: 0.95, snow: 1.07 },
  },
};

export const SUSPENSION_SETUPS = {
  soft: { id: 'soft', name: 'SOFT', desc: 'More roll and dive, but soaks up rough ground. Extra mechanical grip on loose surfaces.' },
  balanced: { id: 'balanced', name: 'BALANCED', desc: 'The rally sweet spot. Predictable weight transfer on every surface.' },
  stiff: { id: 'stiff', name: 'STIFF', desc: 'Flat, sharp body control. Best on smooth tarmac, nervous on gravel.' },
};

export const DIFFS = {
  open: { id: 'open', name: 'OPEN', desc: 'Free torque split. Smooth turn-in, least traction under power.', traction: 0.92, stability: 1.05, powerYaw: 0.9, frontShare: 0.4 },
  limited: { id: 'limited', name: 'LIMITED SLIP', desc: 'Balanced lock. Progressive slides with reliable drive.', traction: 1.0, stability: 1.0, powerYaw: 1.0, frontShare: 0.45 },
  locked: { id: 'locked', name: 'LOCKED', desc: 'Maximum drive and sharper power slides. Demands tidy inputs.', traction: 1.07, stability: 0.94, powerYaw: 1.12, frontShare: 0.5 },
};

export function createEnvironment(track, { weather, car, tune, settings }) {
  const profile = track.profile;
  const surface = profile.surface;
  const looseOf = { gravel: 'loose', dirt: 'loose', snow: 'loose', mud: 'loose', tarmac: 'tight' };
  const roughness = { gravel: 1, dirt: 1.15, snow: 0.7, tarmac: 0.3, mud: 0.85, verge: 1 };
  const compound = COMPOUNDS[tune.compound] || COMPOUNDS.soft;
  const susp = SUSPENSION_SETUPS[tune.suspension] || SUSPENSION_SETUPS.balanced;
  const diff = DIFFS[tune.diff] || DIFFS.limited;

  const stiffnessGrip = (surf) => {
    if (tune.suspension === 'soft') return surf === 'tarmac' ? 0.985 : 1.035;
    if (tune.suspension === 'stiff') return surf === 'tarmac' ? 1.03 : 0.975;
    return 1.0;
  };

  function inMud(s) {
    for (const z of track.mudZones) if (s >= z.a && s <= z.b) return z;
    return null;
  }

  function surfaceAt(s, d) {
    const absd = Math.abs(d);
    if (absd > HALF_WIDTH + 0.15) return 'verge';
    if (inMud(s)) return 'mud';
    return surface;
  }

  function gripInfo(s, d, v) {
    const absd = Math.abs(d);
    let surf = surface;
    let offroad = false;
    let onMud = false;
    if (absd > HALF_WIDTH + 0.15) {
      surf = 'verge';
      offroad = true;
    } else if (inMud(s)) {
      surf = 'mud';
      onMud = true;
    }
    let mu;
    if (surf === 'verge') {
      mu = VERGE_MU[surface] * (WEATHER_GRIP[weather]?.[surface] ?? 1);
      mu *= compound.grip[surface] * compound.weatherBonus[weather] * stiffnessGrip(surface);
    } else {
      mu = BASE_MU[surf] * (WEATHER_GRIP[weather]?.[surf] ?? 1);
      mu *= compound.grip[surf] *compound.weatherBonus[weather] * stiffnessGrip(surf);
      if (onMud && surface !== 'mud') {
        // puddles are deep and slow
        const zone = inMud(s);
        const depth = zone ? zone.depth : 0.8;
        mu *= 0.92 - 0.22 * depth;
      }
    }
    if (car) mu *= car.grip;
    // damage: tyres and bent suspension cost grip
    if (v && v.damage) {
      mu *= 1 - 0.22 * (v.damage.tyres / 100);
      mu *= 1 - 0.09 * (v.damage.suspension / 100);
    }
    const baseSurf = surf === 'verge' ? surface : surf;
    const stiff = SURFACE_STIFF[baseSurf] ?? 0.85;
    const loose = looseOf[baseSurf] ?? 'loose';
    return {
      mu,
      surface: surf,
      display: surf === 'verge' ? 'OFF-ROAD' : surf.toUpperCase(),
      offroad,
      onMud,
      loose,
      stiff,
      rough: roughness[baseSurf] ?? 1,
    };
  }

  function groundAt(s, d, bumps = true) {
    const sc = clamp(s, 0, track.length);
    const smp = sampleAt(track, sc);
    const absd = Math.abs(d);
    const side = d >= 0 ? 1 : -1;
    let h;
    if (absd <= HALF_WIDTH) {
      h = smp.y + 0.025 * (1 - (absd / HALF_WIDTH) ** 2);
      if (bumps) {
        const rough = roughness[inMud(sc) ? 'mud' : surface] ?? 1;
        // Cheap layered micro-bumps: the visual wheel travel carries the suspension feel.
        h += rough * 0.007 * (Math.sin(sc * 1.7 + d * 0.7) * 0.6 + Math.sin(sc * 3.7 + 1.3) * 0.28 + Math.sin(sc * 6.1 + d * 1.3) * 0.15);
      }
    } else if (absd <= BARRIER_DIST) {
      const f = (absd - HALF_WIDTH) / (BARRIER_DIST - HALF_WIDTH);
      h = smp.y - SHOULDER_DROP * f;
      if (bumps) {
        h += 0.04 * Math.sin(sc * 1.35 + side) * f + 0.018 * Math.sin(sc * 5.7 + absd) * f;
      }
    } else {
      const edgeBase = smp.y - SHOULDER_DROP;
      h = edgeBase + terrainOffset(track, sc, absd, side);
    }
    return h;
  }

  // locate x/z on the ribbon near a known index
  function locate(x, z, hintIdx) {
    const samples = track.samples;
    const N = samples.length;
    let best = -1;
    let bestD = Infinity;
    const lo = Math.max(0, (hintIdx | 0) - 14);
    const hi = Math.min(N - 1, (hintIdx | 0) + 14);
    for (let i = lo; i <= hi; i++) {
      const smp = samples[i];
      const dx = x - smp.x;
      const dz = z - smp.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) {
        bestD = d2;
        best = i;
      }
    }
    // fallback: if we somehow jumped far, search coarse
    if (bestD > 400) {
      bestD = Infinity;
      for (let i = 0; i < N; i += 8) {
        const smp = samples[i];
        const dx = x - smp.x;
        const dz = z - smp.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD) {
          bestD = d2;
          best = i;
        }
      }
      for (let i = Math.max(0, best - 10); i <= Math.min(N - 1, best + 10); i++) {
        const smp = samples[i];
        const dx = x - smp.x;
        const dz = z - smp.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD) {
          bestD = d2;
          best = i;
        }
      }
    }
    const smp = samples[best];
    const dx = x - smp.x;
    const dz = z - smp.z;
    const longOff = dx * smp.tx + dz * smp.tz;
    const lat = dx * smp.rx + dz * smp.rz;
    return { s: clamp(smp.s + longOff, 0, track.length), d: lat, idx: best };
  }

  function pointAt(s, d) {
    const smp = sampleAt(track, s);
    return { x: smp.x + smp.rx * d, z: smp.z + smp.rz * d, y: groundAt(s, d, false), yaw: smp.yaw };
  }

  return {
    track,
    profile,
    weather,
    car,
    tune,
    compound,
    susp,
    diff,
    surfaceAt,
    gripInfo,
    groundAt,
    locate,
    pointAt,
    inMud,
    surface,
    halfWidth: HALF_WIDTH,
    barrierDist: BARRIER_DIST,
    maxLateral: MAX_LATERAL,
  };
}
