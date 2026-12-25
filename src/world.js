// Ridgeline Rally — low-poly stage worlds, pixel sky, props and roadside dressing.
import * as THREE from '../assets/vendor/three.module.min.js';
import {
  sampleAt,
  terrainVisualHeight,
  BARRIER_DIST,
  HALF_WIDTH,
  SHOULDER_DROP,
  valueNoise,
  mulberry32,
  hash2,
  STAGES,
} from './track.js';
import { getTextures } from './textures.js';

// ---------- palettes ----------
const BASE_LOOKS = {
  forest: {
    skyTop: '#2d72bd',
    skyHorizon: '#a9dbe8',
    skyBottom: '#7f9e8a',
    sunColor: '#fff1c8',
    sunIntensity: 2.15,
    hemiSky: '#dcefff',
    hemiGround: '#43503a',
    hemiIntensity: 1.22,
    fog: '#a8cbd0',
    fogNear: 46,
    fogFar: 158,
    roadTint: '#ffffff',
    dir: [-0.5, 0.82, 0.38],
  },
  mountain: {
    skyTop: '#2768c4',
    skyHorizon: '#c4e0f0',
    skyBottom: '#8697a2',
    sunColor: '#fff2d6',
    sunIntensity: 2.3,
    hemiSky: '#e4f1ff',
    hemiGround: '#5a6170',
    hemiIntensity: 1.2,
    fog: '#c2d9e6',
    fogNear: 52,
    fogFar: 185,
    roadTint: '#ffffff',
    dir: [-0.35, 0.85, 0.42],
  },
  snow: {
    skyTop: '#7f97b3',
    skyHorizon: '#d5e3ee',
    skyBottom: '#a9b8c4',
    sunColor: '#eef4ff',
    sunIntensity: 1.25,
    hemiSky: '#f2f8ff',
    hemiGround: '#7b8b9c',
    hemiIntensity: 1.62,
    fog: '#d2e0ea',
    fogNear: 26,
    fogFar: 118,
    roadTint: '#ffffff',
    dir: [-0.4, 0.8, 0.35],
  },
  desert: {
    skyTop: '#357fc7',
    skyHorizon: '#ffdca6',
    skyBottom: '#c6946e',
    sunColor: '#fff0c4',
    sunIntensity: 2.5,
    hemiSky: '#ffeacc',
    hemiGround: '#8f5c36',
    hemiIntensity: 1.18,
    fog: '#efc48e',
    fogNear: 56,
    fogFar: 198,
    roadTint: '#ffffff',
    dir: [-0.42, 0.82, 0.38],
  },
};

export function getLook(biome, weather) {
  const base = BASE_LOOKS[biome] || BASE_LOOKS.forest;
  const look = { ...base, dir: [...base.dir], weather };
  if (weather === 'rain') {
    look.skyTop = biome === 'desert' ? '#465664' : '#3f5266';
    look.skyHorizon = biome === 'desert' ? '#a8a79f' : '#9eb0be';
    look.skyBottom = '#77828a';
    look.sunColor = '#d8e4ef';
    look.sunIntensity = 1.1;
    look.hemiSky = '#c8d6e2';
    look.hemiGround = biome === 'desert' ? '#6e5a48' : '#414c4a';
    look.hemiIntensity = 1.42;
    look.fog = biome === 'desert' ? '#a7a399' : '#98abb9';
    look.fogNear = Math.max(22, base.fogNear * 0.62);
    look.fogFar = Math.max(92, base.fogFar * 0.72);
    look.roadTint = biome === 'snow' ? '#dfe8ef' : '#b9c6d2';
    look.roadWet = true;
  } else if (weather === 'snow') {
    look.skyTop = biome === 'snow' ? '#7d95b0' : '#8094a8';
    look.skyHorizon = biome === 'snow' ? '#d6e4ee' : '#d5dfe8';
    look.skyBottom = '#a7b5c0';
    look.sunColor = '#eef4ff';
    look.sunIntensity = biome === 'snow' ? 1.25 : 1.1;
    look.hemiSky = '#eef5ff';
    look.hemiGround = biome === 'snow' ? '#7a8a9b' : '#6b727c';
    look.hemiIntensity = biome === 'snow' ? 1.7 : 1.62;
    look.fog = biome === 'snow' ? '#d1dfe9' : '#d2dde6';
    look.fogNear = biome === 'snow' ? 25 : 24;
    look.fogFar = biome === 'snow' ? 114 : 104;
    look.roadTint = '#eef3f7';
    look.roadSnowy = true;
  }
  return look;
}

// ---------- tiny geometry builder with vertex colours ----------
const _c = new Map();
function col(hex) {
  if (!_c.has(hex)) _c.set(hex, new THREE.Color(hex));
  return _c.get(hex);
}
class VBuilder {
  constructor(seed = 1) {
    this.pos = [];
    this.col = [];
    this.seed = seed;
  }
  rand() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0;
    return ((this.seed >>> 8) & 0xffff) / 65535;
  }
  addGeom(geom, matrix, colorHex, jitter = 0.08) {
    const g = geom.index ? geom.toNonIndexed() : geom;
    if (matrix) g.applyMatrix4(matrix);
    const p = g.attributes.position.array;
    const c = typeof colorHex === 'string' ? col(colorHex) : colorHex;
    for (let t = 0; t < p.length / 9; t++) {
      const j = 1 - jitter * 0.5 + this.rand() * jitter;
      for (let k = 0; k < 9; k += 3) {
        this.pos.push(p[t * 9 + k], p[t * 9 + k + 1], p[t * 9 + k + 2]);
        this.col.push(c.r * j, c.g * j, c.b * j);
      }
    }
  }
  tri(a, b, c, colorHex, jitter = 0.08) {
    const color = typeof colorHex === 'string' ? col(colorHex) : colorHex;
    const j = 1 - jitter * 0.5 + this.rand() * jitter;
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.col.push(color.r * j, color.g * j, color.b * j);
    }
  }
  quad(a, b, c, d, colorHex, jitter = 0.08) {
    this.tri(a, b, c, colorHex, jitter);
    this.tri(a, c, d, colorHex, jitter);
  }
  box(w, h, d, x, y, z, colorHex, ry = 0, jitter = 0.08) {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().makeRotationY(ry);
    m.setPosition(x, y, z);
    this.addGeom(g, m, colorHex, jitter);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}

const mat4 = (x, y, z, ry, sx, sy, sz) => {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry || 0, 0));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy ?? sx, sz ?? sx));
  return m;
};

// ---------- prop geometries ----------
function makePineGeometry(snowy) {
  const b = new VBuilder(snowy ? 31 : 17);
  const trunk = new THREE.CylinderGeometry(0.12, 0.2, 1.8, 5);
  b.addGeom(trunk, new THREE.Matrix4().makeTranslation(0, 0.9, 0), '#4a3424', 0.1);
  const greens = snowy ? ['#2a5950', '#31695c', '#397868', '#438477'] : ['#22563a', '#2a6644', '#31754d', '#398356'];
  const layers = [
    [1.42, 2.1, 2.22],
    [1.14, 1.9, 3.3],
    [0.86, 1.7, 4.28],
    [0.56, 1.45, 5.05],
  ];
  layers.forEach(([r, h, y], i) => {
    const g = new THREE.ConeGeometry(r, h, 6, 1);
    b.addGeom(g, mat4(0, y, 0, i * 0.52, 1, 1, 1), greens[i], 0.11);
    if (snowy) {
      const cap = new THREE.ConeGeometry(r * 0.8, h * 0.6, 6, 1);
      b.addGeom(cap, mat4(0, y + h * 0.24, 0, i * 0.52 + 0.2, 1, 1, 1), '#e8f1f9', 0.035);
    }
  });
  return b.build();
}

function makeBirchGeometry(tint = 0) {
  const b = new VBuilder(tint ? 53 : 29);
  const trunk = new THREE.CylinderGeometry(0.09, 0.16, 3.3, 5);
  b.addGeom(trunk, new THREE.Matrix4().makeTranslation(0, 1.65, 0), '#d9d4c5', 0.09);
  // dark birch bands
  b.addGeom(new THREE.CylinderGeometry(0.125, 0.14, 0.14, 5), new THREE.Matrix4().makeTranslation(0, 1.25, 0), '#33322f', 0.04);
  b.addGeom(new THREE.CylinderGeometry(0.1, 0.12, 0.12, 5), new THREE.Matrix4().makeTranslation(0, 2.2, 0), '#33322f', 0.04);
  const palette = tint ? ['#d9a534', '#e6bb46', '#c8892a'] : ['#d48e2e', '#e4b23f', '#a9a53a', '#cf7a2b'];
  const blobs = [
    [0, 4.05, 0, 1.12],
    [0.48, 3.7, 0.22, 0.8],
    [-0.5, 3.78, -0.18, 0.84],
    [0.1, 4.55, -0.25, 0.7],
  ];
  blobs.forEach(([x, y, z, s], i) => {
    const g = new THREE.IcosahedronGeometry(s, 0);
    b.addGeom(g, mat4(x, y, z, i * 1.3, 1, 0.86, 1), palette[i % palette.length], 0.14);
  });
  return b.build();
}

function makeBushGeometry(snowy) {
  const b = new VBuilder(snowy ? 71 : 37);
  const greens = snowy ? ['#5b7d76', '#6c8e84'] : ['#3f7038', '#4f8241', '#5f8f3d'];
  const blobs = [
    [0, 0.38, 0, 0.6],
    [0.48, 0.28, 0.12, 0.45],
    [-0.42, 0.3, -0.14, 0.48],
  ];
  blobs.forEach(([x, y, z, s], i) => {
    b.addGeom(new THREE.IcosahedronGeometry(s, 0), mat4(x, y, z, i * 0.8, 1, 0.78, 1), greens[i % greens.length], 0.15);
  });
  if (snowy) {
    b.addGeom(new THREE.IcosahedronGeometry(0.42, 0), mat4(0, 0.58, 0, 0.5, 1.1, 0.4, 1.1), '#e9f1f8', 0.03);
  }
  return b.build();
}

function makeCactusGeometry() {
  const b = new VBuilder(43);
  const g1 = '#4e7d46';
  const g2 = '#5b8d50';
  b.addGeom(new THREE.CylinderGeometry(0.2, 0.26, 3.3, 6), new THREE.Matrix4().makeTranslation(0, 1.65, 0), g1, 0.1);
  b.addGeom(new THREE.SphereGeometry(0.2, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.Matrix4().makeTranslation(0, 3.3, 0), g2, 0.08);
  // left arm
  b.addGeom(new THREE.CylinderGeometry(0.13, 0.13, 1.3, 5), mat4(-0.68, 2.15, 0, 0, 1, 1, 1), g1, 0.1);
  b.addGeom(new THREE.CylinderGeometry(0.13, 0.14, 0.66, 5), mat4(-0.41, 1.62, 0, 0, 1, 1, 1, 0, 0, 0), g2, 0.1);
  b.addGeom(new THREE.CylinderGeometry(0.13, 0.13, 0.66, 5), new THREE.Matrix4().compose(new THREE.Vector3(-0.41, 1.62, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Vector3(1, 1, 1)), g2, 0.1);
  // right arm
  b.addGeom(new THREE.CylinderGeometry(0.13, 0.13, 1.05, 5), mat4(0.64, 2.45, 0, 0, 1, 1, 1), g1, 0.1);
  b.addGeom(new THREE.CylinderGeometry(0.13, 0.13, 0.56, 5), new THREE.Matrix4().compose(new THREE.Vector3(0.39, 2.02, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Vector3(1, 1, 1)), g2, 0.1);
  return b.build();
}

function makeRockGeometry(snowy) {
  const b = new VBuilder(snowy ? 83 : 61);
  const g = new THREE.DodecahedronGeometry(1, 0);
  b.addGeom(g, mat4(0, 0.42, 0, 0.4, 1, 0.72, 0.9), snowy ? '#8d99a4' : '#8e8a80', 0.16);
  b.addGeom(g, mat4(0.6, 0.22, 0.25, 1.4, 0.48, 0.4, 0.54), snowy ? '#9ba7b2' : '#7e7b74', 0.16);
  if (snowy) {
    b.addGeom(new THREE.IcosahedronGeometry(0.82, 0), mat4(0, 0.82, 0, 0.9, 1, 0.34, 0.85), '#ecf3fa', 0.03);
  }
  return b.build();
}

function makeDryBushGeometry() {
  const b = new VBuilder(97);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const g = new THREE.ConeGeometry(0.07, 0.95 + (i % 3) * 0.12, 4);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(Math.sin(a) * 0.3, 0.4, Math.cos(a) * 0.3),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.cos(a) * 0.8, 0, -Math.sin(a) * 0.8)),
      new THREE.Vector3(1, 1, 1)
    );
    b.addGeom(g, m, i % 2 ? '#9a7445' : '#b08852', 0.12);
  }
  return b.build();
}

function makeMountainGeometry(kind, rng) {
  // faceted peaks / mesas with baked vertex colour strata
  const b = new VBuilder(Math.floor(rng() * 100000) + 7);
  const sides = kind === 'mesa' ? 7 : 7;
  const rings =
    kind === 'mesa'
      ? [
          { y: 0, r: 1.0 },
          { y: 0.35, r: 0.82 },
          { y: 0.72, r: 0.66 },
          { y: 1.0, r: 0.54 },
        ]
      : [
          { y: 0, r: 1.0 },
          { y: 0.34, r: 0.64 },
          { y: 0.66, r: 0.37 },
          { y: 0.88, r: 0.17 },
          { y: 1.0, r: 0.02 },
        ];
  const ringPts = rings.map((ring, ri) =>
    Array.from({ length: sides }, (_, i) => {
      const a = (i / sides) * Math.PI * 2 + (ri * 0.23) % 0.6;
      const wob = 0.86 + hash2(i + ri * 13, Math.floor(rng() * 100)) * 0.28;
      return [Math.cos(a) * ring.r * wob, ring.y * (0.92 + (i % 3) * 0.05), Math.sin(a) * ring.r * wob];
    })
  );
  const palettes = {
    forest: ['#3e5d4e', '#486a57', '#547663', '#3b584c', '#617c68'],
    mountain: ['#6f7480', '#7f838c', '#8d9097', '#666b77', '#979aa0'],
    snow: ['#8a9aab', '#9eacba', '#b3c0cc', '#7c8d9f', '#c2ccd6'],
    desert: ['#b46c43', '#c27b4d', '#d08c59', '#a45f3b', '#bd7549'],
  };
  const pal = palettes[kind === 'mesa' ? 'desert' : kind] || palettes.mountain;
  const snowCap = kind === 'mountain' || kind === 'snow';
  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const a = ringPts[ri][i];
      const bb = ringPts[ri][j];
      const c = ringPts[ri + 1][j];
      const d = ringPts[ri + 1][i];
      let color;
      if (snowCap && ri >= rings.length - 3) color = ri === rings.length - 2 ? '#eef4fa' : '#c9d7e4';
      else color = pal[Math.floor(hash2(i + ri * 7, Math.floor(rng() * 1000)) * pal.length)];
      // outward-facing winding (counter-clockwise viewed from outside)
      b.tri(a, c, bb, color, 0.1);
      b.tri(a, d, c, color, 0.1);
    }
  }
  // cap
  const top = ringPts[rings.length - 1];
  const capColor = kind === 'mesa' ? pal[1] : snowCap ? '#f2f7fc' : pal[3];
  if (kind === 'mesa') {
    for (let i = 1; i < sides - 1; i++) b.tri(top[0], top[i + 1], top[i], capColor, 0.08);
  }
  return b.build();
}

// ---------- track spatial grid for clean prop placement ----------
function buildTrackGrid(track) {
  const cell = 12;
  const grid = new Map();
  track.samples.forEach((s, i) => {
    if (i % 2 !== 0) return;
    const key = `${Math.floor(s.x / cell)},${Math.floor(s.z / cell)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  });
  return {
    cell,
    farFromOtherRoad(x, z, s, minDist, localSpan = 55) {
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      const rad = Math.ceil(minDist / cell);
      const md2 = minDist * minDist;
      for (let ix = cx - rad; ix <= cx + rad; ix++) {
        for (let iz = cz - rad; iz <= cz + rad; iz++) {
          const arr = grid.get(`${ix},${iz}`);
          if (!arr) continue;
          for (const idx of arr) {
            const smp = track.samples[idx];
            if (Math.abs(smp.s - s) < localSpan) continue;
            const dx = smp.x - x;
            const dz = smp.z - z;
            if (dx * dx + dz * dz < md2) return false;
          }
        }
      }
      return true;
    },
  };
}

// ---------- mesh builders ----------
function buildRoadMesh(track, env, Tex, look) {
  const profile = track.profile;
  const N = track.samples.length;
  const across = [-1, -0.52, 0, 0.52, 1];
  const step = 2;
  const rows = [];
  for (let i = 0; i < N; i += step) rows.push(track.samples[i]);
  if (rows[rows.length - 1].i !== N - 1) rows.push(track.samples[N - 1]);
  const count = rows.length * across.length;
  const pos = new Float32Array(count * 3);
  const colArr = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const idx = [];
  const surface = profile.surface;
  const tint = col(look.roadTint);
  const mudZones = track.mudZones;
  const st = profile.surface === 'snow' ? 0 : 1;
  const stepsY = { gravel: 0.9, tarmac: 1.05, dirt: 0.95, snow: 0.98 };
  let p = 0;
  let c = 0;
  let u = 0;
  rows.forEach((smp, ri) => {
    for (let ci = 0; ci < across.length; ci++) {
      const f = across[ci];
      const lat = f * HALF_WIDTH;
      const crown = 0.025 * (1 - f * f) + 0.004;
      const shade = stepsY[surface] * (0.9 + 0.13 * valueNoise(smp.s * 0.11 + ci * 1.7, smp.s * 0.03 + 3.1));
      let r = tint.r * shade;
      let g = tint.g * shade;
      let bl = tint.b * shade;
      // wheel-rut shading (subtle darkening where tyres clean the line)
      const rut = Math.exp(-((Math.abs(f) - 0.52) ** 2) / 0.018);
      r *= 1 - 0.08 * rut;
      g *= 1 - 0.08 * rut;
      bl *= 1 - 0.08 * rut;
      // mud / slush patches darken the road
      for (const z of mudZones) {
        if (smp.s > z.a - 3 && smp.s < z.b + 3) {
          const edge = Math.min(1, (smp.s - (z.a - 3)) / 4, ((z.b + 3) - smp.s) / 4);
          const f2 = Math.max(0, Math.min(1, edge)) * (0.72 + 0.28 * valueNoise(smp.s * 0.33, ci * 2.1));
          const t = 0.68 * z.depth * f2;
          r = r * (1 - t) + 0.2 * t;
          g = g * (1 - t) + 0.14 * t;
          bl = bl * (1 - t) + 0.09 * t;
        }
      }
      pos[p++] = smp.x + smp.rx * lat;
      pos[p++] = smp.y + crown;
      pos[p++] = smp.z + smp.rz * lat;
      colArr[c++] = r;
      colArr[c++] = g;
      colArr[c++] = bl;
      uv[u++] = (f + 1) * 0.5;
      uv[u++] = smp.s / 4.2;
    }
    if (ri < rows.length - 1) {
      const base = ri * across.length;
      const next = (ri + 1) * across.length;
      for (let ci = 0; ci < across.length - 1; ci++) {
        const a = base + ci;
        const b = base + ci + 1;
        const c2 = next + ci;
        const d = next + ci + 1;
        // winding so the face is up (counter-clockwise from above)
        idx.push(a, c2, b, b, c2, d);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const tex = surface === 'snow' ? Tex.snow : surface === 'tarmac' ? Tex.tarmac : surface === 'dirt' ? Tex.dirt : Tex.gravel;
  const mat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

function buildShoulderMesh(track, env, Tex, look) {
  const surface = track.profile.surface;
  const N = track.samples.length;
  const step = 2;
  const latFrac = [0, 0.45, 1];
  const pos = [];
  const colArr = [];
  const uv = [];
  const idx = [];
  const tex = surface === 'tarmac' ? Tex.shoulderTarmac : surface === 'snow' ? Tex.shoulderSnow : surface === 'dirt' ? Tex.shoulderDirt : Tex.shoulderGravel;
  const tint = col(look.roadTint);
  let vBase = 0;
  const rows = [];
  for (let i = 0; i < N; i += step) rows.push(track.samples[i]);
  if (rows[rows.length - 1].i !== N - 1) rows.push(track.samples[N - 1]);
  for (const side of [-1, 1]) {
    for (const smp of rows) {
      for (let k = 0; k < latFrac.length; k++) {
        const f = latFrac[k];
        const ad = HALF_WIDTH + f * (BARRIER_DIST - HALF_WIDTH);
        const lat = side * ad;
        const y = smp.y - SHOULDER_DROP * f + (k > 0 ? 0.01 * Math.sin(smp.s * 1.1 + k) : 0);
        const sh = 0.88 + 0.18 * valueNoise(smp.s * 0.17 + k * 3.1, side * 2.1 + k);
        pos.push(smp.x + smp.rx * lat, y, smp.z + smp.rz * lat);
        colArr.push(tint.r * sh, tint.g * sh, tint.b * sh);
        uv.push(k * 0.7, smp.s / 3.8);
      }
    }
    const cols = latFrac.length;
    const rowCount = rows.length;
    for (let r = 0; r < rowCount - 1; r++) {
      for (let k = 0; k < cols - 1; k++) {
        const a = vBase + r * cols + k;
        const b = a + 1;
        const c2 = a + cols;
        const d = c2 + 1;
        if (side > 0) idx.push(a, c2, b, b, c2, d);
        else idx.push(a, b, c2, b, d, c2);
      }
    }
    vBase += rowCount * cols;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

function buildTerrainMesh(track, env, Tex, look) {
  const biome = track.profile.biome;
  const N = track.samples.length;
  const step = 3;
  const offsets = [BARRIER_DIST, 7.6, 10, 13.5, 18.5, 25, 34, 46, 62, 84];
  const rows = [];
  for (let i = 0; i < N; i += step) rows.push(track.samples[i]);
  if (rows[rows.length - 1].i !== N - 1) rows.push(track.samples[N - 1]);
  const cols = offsets.length;
  const pos = [];
  const colArr = [];
  const uv = [];
  const idx = [];
  const tex = biome === 'forest' ? Tex.groundForest : biome === 'mountain' ? Tex.groundMountain : biome === 'snow' ? Tex.groundSnow : Tex.groundDesert;
  const tint = col(look.roadTint);
  const baseTints = {
    forest: [0.86, 0.95, 0.82],
    mountain: [0.95, 1.0, 0.9],
    snow: [0.97, 0.99, 1.02],
    desert: [1.0, 0.96, 0.9],
  }[biome];
  let vBase = 0;
  for (const side of [-1, 1]) {
    rows.forEach((smp, ri) => {
      offsets.forEach((off, ci) => {
        const f = ci / (cols - 1);
        const lat = side * off;
        const x = smp.x + smp.rx * lat;
        const z = smp.z + smp.rz * lat;
        // sample the same terrain field the physics uses (without micro bumps)
        const s = smp.s;
        let y;
        if (ci === 0) {
          y = smp.y - SHOULDER_DROP - 0.01;
        } else {
          y = env.groundAt(s, lat, false);
          // small extra noise for chunky ridge lines
          y += 0.18 * Math.sin(s * 0.07 + off * 0.21 + side) * Math.min(1, (off - BARRIER_DIST) / 18);
        }
        pos.push(x, y, z);
        const n = valueNoise(s * 0.045 + side * 11.3, off * 0.075 + 2.7);
        const n2 = valueNoise(s * 0.19 + 1.7, off * 0.23 + side * 9.1);
        let shade = 0.78 + 0.34 * n + 0.1 * (n2 - 0.5);
        // blend from shoulder colour near the edge into terrain
        const edgeBlend = 0.86 + 0.1 * Math.min(1, f * 6);
        let r = tint.r * baseTints[0] * shade * edgeBlend;
        let g = tint.g * baseTints[1] * shade * edgeBlend;
        let bl = tint.b * baseTints[2] * shade * edgeBlend;
        // mountain: lighter rock faces on steeper, outer terrain
        if (biome === 'mountain' && f > 0.35) {
          const rockMix = Math.max(0, Math.min(1, (f - 0.35) * 1.8 + (n2 - 0.5) * 0.8));
          r = r * (1 - rockMix) + 0.58 * rockMix * shade;
          g = g * (1 - rockMix) + 0.61 * rockMix * shade;
          bl = bl * (1 - rockMix) + 0.64 * rockMix * shade;
        }
        if (biome === 'forest' && f > 0.4) {
          // darker tree-line floor in the distance
          r *= 0.74;
          g *= 0.82;
          bl *= 0.74;
        }
        colArr.push(r, g, bl);
        uv.push(lat / 5.5, s / 5.5);
      });
    });
    for (let r = 0; r < rows.length - 1; r++) {
      for (let ci = 0; ci < cols - 1; ci++) {
        const a = vBase + r * cols + ci;
        const b = a + 1;
        const c2 = a + cols;
        const d = c2 + 1;
        if (side > 0) idx.push(a, c2, b, b, c2, d);
        else idx.push(a, b, c2, b, d, c2);
      }
    }
    vBase += rows.length * cols;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

function buildBarriers(track, env, Tex, look) {
  const biome = track.profile.biome;
  const N = track.samples.length;
  const rows = [];
  for (let i = 0; i < N; i += 2) rows.push(track.samples[i]);
  if (rows[rows.length - 1].i !== N - 1) rows.push(track.samples[N - 1]);
  const group = new THREE.Group();

  if (biome === 'mountain') {
    // continuous W-beam guardrail on both sides
    const pos = [];
    const colArr = [];
    const idx = [];
    const prof = [
      [0.0, 0.24],
      [0.11, 0.4],
      [0.0, 0.64],
    ];
    let vBase = 0;
    const railShade = col('#d7dce2');
    for (const side of [-1, 1]) {
      rows.forEach((smp) => {
        const panel = Math.floor(smp.s / 6) % 2 === 0 ? 1.0 : 0.9;
        const yb = smp.y - SHOULDER_DROP;
        prof.forEach(([toward, h]) => {
          const lat = side * (BARRIER_DIST - toward);
          pos.push(smp.x + smp.rx * lat, yb + h, smp.z + smp.rz * lat);
          colArr.push(railShade.r * panel, railShade.g * panel, railShade.b * panel);
        });
      });
      for (let r = 0; r < rows.length - 1; r++) {
        for (let k = 0; k < prof.length - 1; k++) {
          const a = vBase + r * prof.length + k;
          const b = a + 1;
          const c2 = a + prof.length;
          const d = c2 + 1;
          idx.push(a, b, c2, b, d, c2);
          idx.push(a, c2, b, b, c2, d);
        }
      }
      vBase += rows.length * prof.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
    const rail = new THREE.Mesh(geo, mat);
    rail.frustumCulled = false;
    group.add(rail);
    // posts
    const postItems = [];
    for (let i = 0; i < N; i += 4) {
      const smp = track.samples[i];
      for (const side of [-1, 1]) {
        const lat = side * (BARRIER_DIST + 0.1);
        const y = smp.y - SHOULDER_DROP + 0.3;
        postItems.push({ x: smp.x + smp.rx * lat, y, z: smp.z + smp.rz * lat, ry: smp.yaw, sx: 1, sy: 1, sz: 1 });
      }
    }
    const postGeo = new THREE.BoxGeometry(0.11, 0.86, 0.14);
    const postMat = new THREE.MeshLambertMaterial({ color: 0x7f858b, flatShading: true });
    const posts = new THREE.InstancedMesh(postGeo, postMat, postItems.length);
    postItems.forEach((it, i) => posts.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(it.x, it.y, it.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, it.ry, 0)), new THREE.Vector3(1, 1, 1))));
    posts.instanceMatrix.needsUpdate = true;
    posts.frustumCulled = false;
    group.add(posts);
    return group;
  }

  // earth / timber / snow banks (forest, snow, desert)
  let profile;
  let mat;
  if (biome === 'snow') {
    profile = [
      [0.0, -0.02],
      [0.16, 0.2],
      [0.45, 0.42],
      [0.85, 0.4],
      [1.25, 0.12],
      [1.6, -0.02],
    ];
    mat = new THREE.MeshLambertMaterial({ map: Tex.groundSnow, vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  } else if (biome === 'forest') {
    profile = [
      [0.0, 0.0],
      [0.16, 0.16],
      [0.52, 0.27],
      [1.0, 0.14],
      [1.5, -0.02],
    ];
    mat = new THREE.MeshLambertMaterial({ map: Tex.shoulderGravel, vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  } else {
    profile = [
      [0.0, 0.0],
      [0.14, 0.18],
      [0.48, 0.27],
      [0.88, 0.14],
      [1.3, -0.02],
    ];
    mat = new THREE.MeshLambertMaterial({ map: Tex.shoulderDirt, vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  }
  const pos = [];
  const colArr = [];
  const uv = [];
  const idx = [];
  let vBase = 0;
  const bankTints = {
    snow: [1.02, 1.03, 1.05],
    forest: [0.86, 0.86, 0.52],
    desert: [1.0, 0.92, 0.76],
  }[biome];
  for (const side of [-1, 1]) {
    rows.forEach((smp) => {
      const yb = smp.y - SHOULDER_DROP;
      profile.forEach(([out, h], k) => {
        const lat = side * (BARRIER_DIST + out);
        const x = smp.x + smp.rx * lat;
        const z = smp.z + smp.rz * lat;
        const ph = biome === 'snow' ? h + 0.05 * Math.sin(smp.s * 0.43 + k + side) : h * (0.85 + 0.25 * valueNoise(smp.s * 0.25 + k, side * 3.1 + 1.7));
        pos.push(x, yb + ph, z);
        const sh = 0.9 + 0.14 * valueNoise(smp.s * 0.16 + k * 2.2, side * 5.1 + k);
        colArr.push(bankTints[0] * sh, bankTints[1] * sh, bankTints[2] * sh);
        uv.push(out / 1.6, smp.s / 3.2);
      });
    });
    for (let r = 0; r < rows.length - 1; r++) {
      for (let k = 0; k < profile.length - 1; k++) {
        const a = vBase + r * profile.length + k;
        const b = a + 1;
        const c2 = a + profile.length;
        const d = c2 + 1;
        idx.push(a, c2, b, b, c2, d);
        idx.push(a, b, c2, b, d, c2);
      }
    }
    vBase += rows.length * profile.length;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  group.add(mesh);
  return group;
}

function makeMarkerPostGeometry() {
  const b = new VBuilder(123);
  b.addGeom(new THREE.BoxGeometry(0.09, 1.25, 0.09), new THREE.Matrix4().makeTranslation(0, 0.62, 0), '#eef1f2', 0.04);
  b.addGeom(new THREE.BoxGeometry(0.105, 0.24, 0.105), new THREE.Matrix4().makeTranslation(0, 1.1, 0), '#e34832', 0.03);
  b.addGeom(new THREE.BoxGeometry(0.11, 0.08, 0.11), new THREE.Matrix4().makeTranslation(0, 0.68, 0), '#262b31', 0.03);
  return b.build();
}

function makeSnowPoleGeometry() {
  const b = new VBuilder(234);
  b.addGeom(new THREE.CylinderGeometry(0.035, 0.045, 1.8, 4), new THREE.Matrix4().makeTranslation(0, 0.9, 0), '#f1f5f8', 0.02);
  b.addGeom(new THREE.CylinderGeometry(0.038, 0.04, 0.32, 4), new THREE.Matrix4().makeTranslation(0, 1.62, 0), '#e0452f', 0.02);
  return b.build();
}

function makeFenceGeometry() {
  const b = new VBuilder(345);
  b.addGeom(new THREE.BoxGeometry(0.13, 1.1, 0.13), new THREE.Matrix4().makeTranslation(0, 0.55, 0), '#6f5234', 0.1);
  return b.build();
}

// ---------- main world builder ----------
export function createStageWorld(track, env, opts = {}) {
  const Tex = getTextures();
  const profile = track.profile;
  const biome = profile.biome;
  const look = getLook(biome, env.weather);
  const group = new THREE.Group();
  const density = opts.density ?? 1;

  // ----- sky dome -----
  const skyGeo = new THREE.SphereGeometry(300, 20, 12);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(look.skyTop) },
      horizonColor: { value: new THREE.Color(look.skyHorizon) },
      bottomColor: { value: new THREE.Color(look.skyBottom) },
      sunColor: { value: new THREE.Color(look.sunColor) },
      sunDir: { value: new THREE.Vector3(...look.dir).normalize() },
      overcast: { value: env.weather === 'clear' ? 0.0 : 0.7 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      uniform float overcast;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        // banded sky gradient for a crisp pixel backdrop
        float t = clamp(h / 0.62, 0.0, 1.0);
        float bands = 9.0;
        float tb = (floor(t * bands) + 0.5) / bands;
        vec3 col = mix(horizonColor, topColor, tb);
        col = mix(col, bottomColor, smoothstep(-0.02, -0.3, h));
        if (overcast > 0.01) {
          // soft banded cloud deck
          float band = sin(d.x * 9.0 + d.z * 4.0) * 0.5 + 0.5;
          float band2 = sin(d.z * 17.0 - d.x * 5.0 + 1.7) * 0.5 + 0.5;
          float cloud = smoothstep(0.52, 0.8, band * 0.6 + band2 * 0.5) * smoothstep(0.05, 0.3, h) * overcast;
          col = mix(col, vec3(0.82, 0.87, 0.92), cloud * 0.5);
        }
        float sd = max(dot(d, normalize(sunDir)), 0.0);
        float disc = smoothstep(0.9992, 0.9996, sd);
        float glow = pow(sd, 10.0) * 0.22 * (1.0 - overcast * 0.8);
        col += sunColor * disc * 1.5 * (1.0 - overcast * 0.9);
        col += sunColor * glow;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -20;
  group.add(sky);

  // ----- lights -----
  const hemi = new THREE.HemisphereLight(new THREE.Color(look.hemiSky), new THREE.Color(look.hemiGround), look.hemiIntensity);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(new THREE.Color(look.sunColor), look.sunIntensity);
  const sd = look.dir;
  sun.position.set(sd[0] * 100, sd[1] * 100, sd[2] * 100);
  sun.target.position.set(0, 0, 0);
  group.add(sun, sun.target);
  // cool fill light to keep shadowed rubber and bodywork readable
  const fill = new THREE.DirectionalLight(0x9fb8d6, look.weather === 'clear' ? 0.35 : 0.5);
  fill.position.set(-sd[0] * 80, 30, -sd[2] * 80);
  group.add(fill);

  // ----- terrain / road / shoulders / barriers -----
  group.add(buildTerrainMesh(track, env, Tex, look));
  group.add(buildRoadMesh(track, env, Tex, look));
  group.add(buildShoulderMesh(track, env, Tex, look));
  group.add(buildBarriers(track, env, Tex, look));

  // ----- instanced props -----
  const grid = buildTrackGrid(track);
  const rng = mulberry32(profile.seed + 7717);
  const instMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const instMatTint = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });

  function addInstances(geom, material, items, useColor = false) {
    if (!items.length) return null;
    const mesh = new THREE.InstancedMesh(geom, material, items.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    items.forEach((it, i) => {
      p.set(it.x, it.y, it.z);
      q.setFromEuler(new THREE.Euler(it.rx || 0, it.ry || 0, it.rz || 0));
      s.set(it.sx, it.sy ?? it.sx, it.sz ?? it.sx);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      if (useColor) mesh.setColorAt(i, it.color || new THREE.Color(1, 1, 1));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (useColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  }

  function scatter(count, minOff, maxOff, makeItem, attempts = null, clearance = 8.4) {
    const items = [];
    const maxAttempts = attempts || Math.ceil(count * 9);
    let tries = 0;
    while (items.length < count && tries < maxAttempts) {
      tries++;
      const s = 14 + rng() * (track.length - 28);
      const side = rng() < 0.5 ? -1 : 1;
      const off = minOff + Math.pow(rng(), 1.25) * (maxOff - minOff);
      const smp = sampleAt(track, s);
      const lat = side * off;
      const x = smp.x + smp.rx * lat;
      const z = smp.z + smp.rz * lat;
      if (!grid.farFromOtherRoad(x, z, s, clearance)) continue;
      const y = env.groundAt(s, lat, false);
      const item = makeItem(x, y, z, s, lat, side, smp);
      if (item) items.push(item);
    }
    return items;
  }

  const tintG = () => new THREE.Color().setRGB(0.82 + rng() * 0.28, 0.88 + rng() * 0.22, 0.8 + rng() * 0.25);
  const tintWhite = () => new THREE.Color().setRGB(0.88 + rng() * 0.16, 0.9 + rng() * 0.14, 0.92 + rng() * 0.14);

  if (biome === 'forest') {
    const pines = scatter(Math.round(470 * density), 8.6, 44, (x, y, z, s, lat, side) => ({
      x, y: y - 0.35, z, ry: rng() * Math.PI * 2, sx: 0.78 + rng() * 0.95, sy: 0.82 + rng() * 1.05, sz: 0.78 + rng() * 0.95, color: tintG(),
    }));
    addInstances(makePineGeometry(false), instMat, pines, true);
    const birches = scatter(Math.round(90 * density), 8.4, 30, (x, y, z) => ({
      x, y: y - 0.3, z, ry: rng() * Math.PI * 2, sx: 0.8 + rng() * 0.55, sy: 0.85 + rng() * 0.5, sz: 0.8 + rng() * 0.55, color: tintG(),
    }));
    addInstances(makeBirchGeometry(0), instMat, birches, true);
    const bushes = scatter(Math.round(210 * density), 6.7, 15, (x, y, z) => ({
      x, y: y - 0.06, z, ry: rng() * 6.28, sx: 0.7 + rng() * 0.9, sy: 0.65 + rng() * 0.8, sz: 0.7 + rng() * 0.9, color: new THREE.Color().setRGB(0.8 + rng() * 0.3, 0.88 + rng() * 0.2, 0.78 + rng() * 0.2),
    }), Math.round(210 * density) * 6, 6.5);
    addInstances(makeBushGeometry(false), instMat, bushes, true);
    const rocks = scatter(Math.round(75 * density), 6.8, 26, (x, y, z) => ({
      x, y: y - 0.12, z, ry: rng() * 6.28, sx: 0.4 + rng() * 0.95, sy: 0.35 + rng() * 0.7, sz: 0.4 + rng() * 0.95, color: new THREE.Color().setRGB(0.42 + rng() * 0.12, 0.42 + rng() * 0.1, 0.4 + rng() * 0.1),
    }), 1200, 6.6);
    addInstances(makeRockGeometry(false), instMatTint, rocks, true);
  } else if (biome === 'mountain') {
    const pines = scatter(Math.round(165 * density), 9.2, 34, (x, y, z) => ({
      x, y: y - 0.45, z, ry: rng() * 6.28, sx: 0.72 + rng() * 0.75, sy: 0.75 + rng() * 0.8, sz: 0.72 + rng() * 0.75, color: tintG(),
    }));
    addInstances(makePineGeometry(false), instMat, pines, true);
    const larches = scatter(Math.round(45 * density), 9, 28, (x, y, z) => ({
      x, y: y - 0.35, z, ry: rng() * 6.28, sx: 0.65 + rng() * 0.45, sy: 0.7 + rng() * 0.45, sz: 0.65 + rng() * 0.45, color: tintG(),
    }));
    addInstances(makeBirchGeometry(1), instMat, larches, true);
    const bushes = scatter(Math.round(120 * density), 6.8, 17, (x, y, z) => ({
      x, y: y - 0.07, z, ry: rng() * 6.28, sx: 0.55 + rng() * 0.7, sy: 0.5 + rng() * 0.55, sz: 0.55 + rng() * 0.7, color: tintG(),
    }), Math.round(120 * density) * 6, 6.5);
    addInstances(makeBushGeometry(false), instMat, bushes, true);
    const rocks = scatter(Math.round(95 * density), 6.8, 28, (x, y, z) => ({
      x, y: y - 0.15, z, ry: rng() * 6.28, sx: 0.5 + rng() * 1.25, sy: 0.4 + rng() * 0.8, sz: 0.5 + rng() * 1.25, color: new THREE.Color().setRGB(0.55 + rng() * 0.2, 0.55 + rng() * 0.19, 0.56 + rng() * 0.18),
    }), 1400, 6.6);
    addInstances(makeRockGeometry(false), instMatTint, rocks, true);
  } else if (biome === 'snow') {
    const pines = scatter(Math.round(430 * density), 8.8, 40, (x, y, z) => ({
      x, y: y - 0.4, z, ry: rng() * 6.28, sx: 0.76 + rng() * 0.85, sy: 0.8 + rng() * 0.95, sz: 0.76 + rng() * 0.85, color: tintWhite(),
    }));
    addInstances(makePineGeometry(true), instMat, pines, true);
    const bushes = scatter(Math.round(95 * density), 6.8, 15, (x, y, z) => ({
      x, y: y - 0.05, z, ry: rng() * 6.28, sx: 0.65 + rng() * 0.8, sy: 0.6 + rng() * 0.6, sz: 0.65 + rng() * 0.8, color: tintWhite(),
    }), Math.round(95 * density) * 6, 6.5);
    addInstances(makeBushGeometry(true), instMat, bushes, true);
    const rocks = scatter(Math.round(80 * density), 6.9, 24, (x, y, z) => ({
      x, y: y - 0.16, z, ry: rng() * 6.28, sx: 0.45 + rng() * 0.9, sy: 0.4 + rng() * 0.7, sz: 0.45 + rng() * 0.9, color: new THREE.Color().setRGB(0.86 + rng() * 0.14, 0.88 + rng() * 0.12, 0.9 + rng() * 0.1),
    }), 1200, 6.6);
    addInstances(makeRockGeometry(true), instMat, rocks, true);
  } else {
    const cacti = scatter(Math.round(135 * density), 8.6, 36, (x, y, z) => ({
      x, y: y - 0.1, z, ry: rng() * 6.28, sx: 0.72 + rng() * 0.68, sy: 0.8 + rng() * 0.75, sz: 0.72 + rng() * 0.68, color: new THREE.Color().setRGB(0.86 + rng() * 0.2, 0.9 + rng() * 0.16, 0.82 + rng() * 0.2),
    }));
    addInstances(makeCactusGeometry(), instMat, cacti, true);
    const dry = scatter(Math.round(155 * density), 6.7, 20, (x, y, z) => ({
      x, y: y - 0.04, z, ry: rng() * 6.28, sx: 0.7 + rng() * 0.85, sy: 0.65 + rng() * 0.8, sz: 0.7 + rng() * 0.85, color: new THREE.Color().setRGB(0.9 + rng() * 0.15, 0.86 + rng() * 0.15, 0.8 + rng() * 0.15),
    }), Math.round(155 * density) * 6, 6.5);
    addInstances(makeDryBushGeometry(), instMat, dry, true);
    const rocks = scatter(Math.round(110 * density), 6.8, 28, (x, y, z) => ({
      x, y: y - 0.16, z, ry: rng() * 6.28, sx: 0.45 + rng() * 1.2, sy: 0.35 + rng() * 0.8, sz: 0.45 + rng() * 1.2, color: new THREE.Color().setRGB(0.62 + rng() * 0.2, 0.42 + rng() * 0.15, 0.28 + rng() * 0.12),
    }), 1400, 6.6);
    addInstances(makeRockGeometry(false), instMat, rocks, true);
  }

  // marker poles along the barriers
  const markerGeo = biome === 'snow' ? makeSnowPoleGeometry() : biome === 'desert' ? makeFenceGeometry() : makeMarkerPostGeometry();
  const markerSpacing = biome === 'snow' ? 13 : biome === 'mountain' ? 20 : biome === 'desert' ? 22 : 20;
  const markers = [];
  const mrng = mulberry32(profile.seed + 313);
  for (let s = 10; s < track.length - 8; s += markerSpacing) {
    for (const side of [-1, 1]) {
      const smp = sampleAt(track, s + (side > 0 ? 0 : markerSpacing * 0.4));
      const off = biome === 'mountain' ? BARRIER_DIST + 0.18 : biome === 'snow' ? BARRIER_DIST + 0.72 : BARRIER_DIST + 0.36;
      const lat = side * off;
      const x = smp.x + smp.rx * lat;
      const z = smp.z + smp.rz * lat;
      const y = env.groundAt(s, lat, false) - 0.05;
      if (biome === 'snow') {
        const yb = smp.y - SHOULDER_DROP + 0.34;
        markers.push({ x, y: yb - 0.1, z, ry: smp.yaw, sx: 1, sy: 1, sz: 1 });
      } else {
        markers.push({ x, y: y - 0.04, z, ry: smp.yaw + (mrng() - 0.5) * 0.2, sx: 1, sy: 0.95 + mrng() * 0.15, sz: 1 });
      }
    }
  }
  addInstances(markerGeo, instMat, markers, false);

  // ----- mountains / mesas / far ridges -----
  const mountRng = mulberry32(profile.seed + 5501);
  const mountainKind = biome === 'desert' ? 'mesa' : biome;
  const mountainGeo = makeMountainGeometry(mountainKind, mountRng);
  const mountainItems = [];
  const spacing = biome === 'desert' ? 150 : 140;
  for (let s = 120; s < track.length - 60; s += spacing) {
    for (const side of [-1, 1]) {
      if (mountRng() < 0.14) continue;
      const off = 78 + mountRng() * 44;
      const smp = sampleAt(track, s + (mountRng() - 0.5) * 50);
      const x = smp.x + smp.rx * side * off;
      const z = smp.z + smp.rz * side * off;
      const baseR = (biome === 'desert' ? 26 : 27) + mountRng() * 20;
      if (!grid.farFromOtherRoad(x, z, -9999, baseR + 7)) continue;
      const yBase = env.groundAt(s, side * off, false) - 10;
      const h = biome === 'desert' ? 28 + mountRng() * 28 : biome === 'forest' ? 40 + mountRng() * 30 : 48 + mountRng() * 36;
      mountainItems.push({
        x, y: yBase, z, ry: mountRng() * 6.28,
        sx: baseR * (0.9 + mountRng() * 0.5), sy: h, sz: baseR * (0.8 + mountRng() * 0.45),
        color: new THREE.Color().setRGB(0.92 + mountRng() * 0.12, 0.92 + mountRng() * 0.1, 0.92 + mountRng() * 0.1),
      });
    }
  }
  addInstances(mountainGeo, instMat, mountainItems, true);

  // ----- start / finish gates -----
  function addGate(s, isFinish) {
    const smp = sampleAt(track, s);
    const baseY = smp.y;
    const b = new VBuilder(isFinish ? 501 : 502);
    const postColor = '#1a2027';
    const accent = '#ffc93c';
    for (const side of [-1, 1]) {
      const lat = side * 5.25;
      const px = smp.x + smp.rx * lat;
      const pz = smp.z + smp.rz * lat;
      b.addGeom(new THREE.BoxGeometry(0.34, 5.3, 0.34), new THREE.Matrix4().makeTranslation(px, baseY + 2.65 - 0.2, pz), postColor, 0.08);
      b.addGeom(new THREE.BoxGeometry(0.44, 0.34, 0.44), new THREE.Matrix4().makeTranslation(px, baseY + 0.05, pz), '#2c333c', 0.06);
      b.addGeom(new THREE.BoxGeometry(0.4, 0.26, 0.4), new THREE.Matrix4().makeTranslation(px, baseY + 1.2, pz), accent, 0.04);
      b.addGeom(new THREE.BoxGeometry(0.4, 0.26, 0.4), new THREE.Matrix4().makeTranslation(px, baseY + 4.1, pz), accent, 0.04);
    }
    // top truss
    b.addGeom(new THREE.BoxGeometry(10.85, 0.26, 0.42), new THREE.Matrix4().makeTranslation(smp.x, baseY + 4.95, smp.z), postColor, 0.06);
    // rotate truss with track yaw: rebuild in local frame instead
    const gate = new THREE.Group();
    gate.position.set(smp.x, baseY, smp.z);
    gate.rotation.y = smp.yaw;
    const local = new VBuilder(isFinish ? 511 : 512);
    for (const side of [-1, 1]) {
      local.addGeom(new THREE.BoxGeometry(0.34, 5.25, 0.34), new THREE.Matrix4().makeTranslation(side * 5.25, 2.55, 0), '#1b2129', 0.08);
      local.addGeom(new THREE.BoxGeometry(0.46, 0.3, 0.46), new THREE.Matrix4().makeTranslation(side * 5.25, 0.1, 0), '#2d343e', 0.06);
      local.addGeom(new THREE.BoxGeometry(0.42, 0.28, 0.42), new THREE.Matrix4().makeTranslation(side * 5.25, 1.15, 0), accent, 0.04);
      local.addGeom(new THREE.BoxGeometry(0.42, 0.28, 0.42), new THREE.Matrix4().makeTranslation(side * 5.25, 4.0, 0), accent, 0.04);
    }
    local.addGeom(new THREE.BoxGeometry(10.9, 0.22, 0.36), new THREE.Matrix4().makeTranslation(0, 5.1, 0), '#1b2129', 0.06);
    local.addGeom(new THREE.BoxGeometry(10.3, 0.14, 0.3), new THREE.Matrix4().makeTranslation(0, 4.3, 0), '#2a313a', 0.06);
    const truss = new THREE.Mesh(local.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    gate.add(truss);
    const bannerTex = isFinish ? Tex.bannerFinish : Tex.bannerStart;
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(8.6, 1.18),
      new THREE.MeshBasicMaterial({ map: bannerTex, side: THREE.DoubleSide, toneMapped: false })
    );
    banner.position.set(0, 4.7, 0);
    banner.rotation.y = Math.PI;
    gate.add(banner);
    group.add(gate);
  }
  const startGateS = 11;
  addGate(startGateS, false);
  addGate(track.length - 7.5, true);

  // grid markings at the start line (cheap quads)
  {
    const smp = sampleAt(track, 5.5);
    const g = new VBuilder(601);
    for (const lx of [-0.82, 0.82]) {
      g.addGeom(new THREE.BoxGeometry(0.28, 0.02, 2.4), new THREE.Matrix4().makeTranslation(smp.x + smp.rx * lx, smp.y + 0.045, smp.z + smp.rz * lx), '#e8e2d2', 0.02);
    }
    const line = new THREE.Mesh(g.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    // rotate the marks to align with the track
    line.position.set(smp.x, 0, smp.z);
    line.rotation.y = smp.yaw;
    // offset geometry back to origin (the builder baked world coords, simplest is leave unrotated)
    line.rotation.y = 0;
    line.position.set(0, 0, 0);
    group.add(line);
  }

  // ----- sponsor boards -----
  const boardTextures = [Tex.sponsorA, Tex.sponsorB, Tex.sponsorC, Tex.sponsorD, Tex.sponsorE];
  const postB = new VBuilder(701);
  const boardEvery = 205;
  let boardIndex = 0;
  for (let s = 150; s < track.length - 110; s += boardEvery) {
    const side = boardIndex % 2 === 0 ? 1 : -1;
    const smp = sampleAt(track, s);
    const off = side * 7.15;
    const x = smp.x + smp.rx * off;
    const z = smp.z + smp.rz * off;
    const y = env.groundAt(s, off, false);
    // face the track and oncoming traffic
    const dirX = -side * smp.rx - smp.tx * 0.75;
    const dirZ = -side * smp.rz - smp.tz * 0.75;
    const yaw = Math.atan2(dirX, dirZ);
    const tex = boardTextures[boardIndex % boardTextures.length];
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(3.1, 0.8),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false })
    );
    board.position.set(x, y + 1.35, z);
    board.rotation.y = yaw;
    group.add(board);
    // posts (in board local space)
    const sn = Math.sin(yaw);
    const cs = Math.cos(yaw);
    for (const lx of [-1.1, 1.1]) {
      const px = x + cs * lx;
      const pz = z - sn * lx;
      postB.addGeom(new THREE.BoxGeometry(0.12, 1.7, 0.12), new THREE.Matrix4().makeTranslation(px, y + 0.65, pz), '#4e3723', 0.08);
    }
    boardIndex++;
  }
  if (postB.pos.length) {
    const posts = new THREE.Mesh(postB.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    group.add(posts);
  }

  return {
    group,
    sky,
    skyMat,
    hemi,
    sun,
    fill,
    look,
    biome,
    weather: env.weather,
  };
}

export function disposeWorld(world) {
  if (!world) return;
  world.group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        // shared textures from the cache should not be disposed
        if (m.map && m.map.userData && m.map.userData.shared) return;
        m.dispose();
      });
    }
  });
}
