// Ridgeline Rally — pixelated low-res renderer, forest stage scenery, car visuals,
// third-person camera and a tiny dust particle pool. No shadows, no post-processing.

import * as THREE from '../assets/vendor/three.module.min.js';
import { buildCar } from './car.js';
import {
  ROAD_HALF, clamp, smoothstep, sampleAt, groundYAt, locate, locateGlobal,
} from './track.js';
import { MAX_SPEED } from './physics.js';

const FOG_COLOR = 0xa8cfd8;
const PIXEL_MAX = 480;

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Three pixel-dirt surfaces: packed gravel, loose dirt and dark rutted/rocky mud.
function makeRoadTexture(kind) {
  const cfg = {
    gravel: {
      base: '#938263',
      pal: ['#9a8a6c', '#8e7d60', '#a59473', '#7e6e55', '#b3a17e', '#86755a', '#706149'],
      rut: '#7b6b53', edge: '#65563f', pebble: ['#c2b191', '#6a5b45'],
    },
    dirt: {
      base: '#7d6549',
      pal: ['#836a4c', '#755d43', '#8d7352', '#6d563d', '#927856', '#685038', '#5e4832'],
      rut: '#5a4531', edge: '#493829', pebble: ['#a88d69', '#4f3d2d'],
    },
    rough: {
      base: '#695846',
      pal: ['#6e5c49', '#5f5040', '#77644f', '#554736', '#7d6a53', '#4e4134', '#44382c'],
      rut: '#463a2e', edge: '#362c22', pebble: ['#93816a', '#3a3027'],
    },
  }[kind] || {};
  const r = makeRng(kind === 'dirt' ? 2222 : kind === 'rough' ? 3333 : 12345);
  const tex = canvasTexture(64, 64, (g) => {
    g.fillStyle = cfg.base;
    g.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        if (r() < 0.68) {
          g.fillStyle = cfg.pal[Math.floor(r() * cfg.pal.length)];
          g.fillRect(x * 2, y * 2, 2, 2);
        }
      }
    }
    // wheel ruts along the road (v is vertical)
    for (const [x0, w] of [[13, 7], [44, 7]]) {
      for (let y = 0; y < 64; y += 4) {
        const jx = Math.floor(r() * 3) - 1;
        g.fillStyle = cfg.rut;
        g.globalAlpha = 0.38 + r() * 0.25;
        g.fillRect(x0 + jx, y, w, 4);
      }
      g.globalAlpha = 1;
    }
    // worn darker edges
    for (let y = 0; y < 64; y += 2) {
      const wl = 2 + Math.floor(r() * 3), wr = 2 + Math.floor(r() * 3);
      g.fillStyle = cfg.edge;
      g.globalAlpha = 0.75;
      g.fillRect(0, y, wl, 2);
      g.fillRect(64 - wr, y, wr, 2);
    }
    g.globalAlpha = 1;
    // center scuff line + scattered pebbles/stones
    for (let y = 2; y < 64; y += 6) {
      g.fillStyle = cfg.edge;
      g.globalAlpha = 0.22;
      g.fillRect(31 + Math.floor(r() * 3) - 1, y, 2, 3);
    }
    for (let i = 0; i < 46; i++) {
      g.globalAlpha = 0.7 + r() * 0.3;
      g.fillStyle = cfg.pebble[r() < 0.5 ? 0 : 1];
      const sz = r() < 0.3 ? 4 : 2;
      g.fillRect(Math.floor(r() * (64 / 2)) * 2, Math.floor(r() * (64 / 2)) * 2, sz, sz);
    }
    g.globalAlpha = 1;
  });
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeCheckerTexture() {
  return canvasTexture(64, 16, (g) => {
    g.fillStyle = '#14171b';
    g.fillRect(0, 0, 64, 16);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 8; col++) {
        if ((row + col) % 2 === 0) {
          g.fillStyle = '#f3ecdb';
          g.fillRect(col * 8, row * 8, 8, 8);
        }
      }
    }
  });
}

function makeBannerTexture(label) {
  return canvasTexture(160, 32, (g) => {
    g.fillStyle = '#12171d';
    g.fillRect(0, 0, 160, 32);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 20; col++) {
        if ((row + col) % 2 === 0) {
          g.fillStyle = '#f3ecdb';
          g.fillRect(col * 8, row * 6, 8, 6);
          g.fillRect(col * 8, 26 - row * 6, 8, 6);
        }
      }
    }
    g.fillStyle = '#ffc93c';
    g.font = '700 13px "Press Start 2P", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, 80, 17);
  });
}

function makeSkyTexture() {
  const tex = canvasTexture(4, 64, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, '#2f7cc0');
    grad.addColorStop(0.45, '#78bcdf');
    grad.addColorStop(0.68, '#c9e6e8');
    grad.addColorStop(1, '#c9e6e8');
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 64);
  });
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function mergeGeos(geos) {
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let count = 0;
  for (const g of parts) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3);
  const norm = new Float32Array(count * 3);
  let offset = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, offset * 3);
    norm.set(g.attributes.normal.array, offset * 3);
    offset += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  return out;
}

export class GameRenderer {
  constructor(canvas, track, carId = 'rwd') {
    this.canvas = canvas;
    this.time = 0;
    this.camInit = false;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.shake = 0;
    this.wheelSpin = 0;
    this.dustTimer = 0;
    this.scene = null;
    this.car = null;
    this.carId = carId;
    this._dummy = new THREE.Object3D();

    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = false;
    this.renderer.setClearColor(FOG_COLOR);
    this.camera = new THREE.PerspectiveCamera(57, 1, 0.1, 420);

    this.loadStage(track, carId);
    this.resize();
  }

  disposeScene() {
    if (!this.scene) return;
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m.map) m.map.dispose();
          m.dispose();
        }
      }
    });
    this.scene = null;
    this.car = null;
  }

  // Build (or rebuild) the whole world for a freshly generated stage.
  loadStage(track, carId = this.carId) {
    this.disposeScene();
    this.track = track;
    this.carId = carId;
    this.time = 0;
    this.shake = 0;
    this.dustTimer = 0;
    const scene = new THREE.Scene();
    this.scene = scene;
    scene.fog = new THREE.Fog(FOG_COLOR, 42, 150);
    scene.add(new THREE.HemisphereLight(0xd6ecff, 0x4a5638, 1.35));
    const sun = new THREE.DirectionalLight(0xfff1cf, 2.0);
    sun.position.set(40, 90, 25);
    scene.add(sun);
    const skyMat = new THREE.MeshBasicMaterial({
      map: makeSkyTexture(), side: THREE.BackSide, fog: false, depthWrite: false, depthTest: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(300, 12, 8), skyMat);
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    this.buildTrackMeshes();
    this.buildScenery();
    this.buildDustPool();
    this.installCar(carId);
    this.buildShadow();
    this.snapCamera();
  }

  installCar(carId) {
    if (this.car) {
      this.scene.remove(this.car.root);
      this.car.root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    }
    this.carId = carId;
    this.car = buildCar(carId);
    this.scene.add(this.car.root);
  }

  setCar(carId) {
    if (carId === this.carId || !this.scene) return;
    this.installCar(carId);
  }

  buildShadow() {
    const shadowGeo = new THREE.CircleGeometry(1, 12);
    this.shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false });
    this.shadowGroup = new THREE.Group();
    const mesh = new THREE.Mesh(shadowGeo, this.shadowMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.set(0.95, 1.85, 1);
    this.shadowGroup.add(mesh);
    this.scene.add(this.shadowGroup);
  }

  buildDustPool() {
    this.dust = [];
    this.dustCount = 44;
    const dustMat = new THREE.MeshBasicMaterial({ color: 0xcdbb9c, transparent: true, opacity: 0.55, depthWrite: false });
    this.dustMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), dustMat, this.dustCount);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dustMesh.frustumCulled = false;
    this.scene.add(this.dustMesh);
    for (let i = 0; i < this.dustCount; i++) {
      this.dust.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0.3 });
      this._dummy.position.set(0, -50, 0);
      this._dummy.scale.setScalar(0.0001);
      this._dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  resize() {
    const w = Math.max(1, window.innerWidth || 1);
    const h = Math.max(1, window.innerHeight || 1);
    const scale = Math.min(1, PIXEL_MAX / Math.max(w, h));
    const rw = Math.max(1, Math.round(w * scale));
    const rh = Math.max(1, Math.round(h * scale));
    this.renderer.setSize(rw, rh, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------- track surface + terrain ----------
  buildTrackMeshes() {
    const track = this.track;
    const samples = track.samples;
    const n = samples.length;

    // Road ribbon split into runs by surface, with 7 lateral verts so camber/banking shows.
    const fracs = [-1, -0.72, -0.35, 0, 0.35, 0.72, 1];
    const cols = fracs.length;
    const texBy = {
      gravel: makeRoadTexture('gravel'),
      dirt: makeRoadTexture('dirt'),
      rough: makeRoadTexture('rough'),
    };
    const roadMatBy = {};
    for (const k of Object.keys(texBy)) roadMatBy[k] = new THREE.MeshLambertMaterial({ map: texBy[k] });

    let start = 0;
    while (start < n - 1) {
      const surf = samples[start].surface || 'gravel';
      let end = start + 1;
      while (end < n - 1 && (samples[end].surface || 'gravel') === surf) end++;
      const rows = end - start + 1;
      const pos = new Float32Array(rows * cols * 3);
      const uv = new Float32Array(rows * cols * 2);
      const idx = [];
      for (let r = 0; r < rows; r++) {
        const p = samples[start + r];
        const half = p.half || ROAD_HALF;
        for (let c = 0; c < cols; c++) {
          const d = fracs[c] * half;
          const x = p.x + p.rx * d, z = p.z + p.rz * d;
          const y = groundYAt(track, p.s, d) + 0.03;
          const vi = r * cols + c;
          pos[vi * 3] = x; pos[vi * 3 + 1] = y; pos[vi * 3 + 2] = z;
          uv[vi * 2] = (fracs[c] + 1) / 2;
          uv[vi * 2 + 1] = p.s / (surf === 'dirt' ? 4.2 : 5.0);
        }
      }
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = r * cols + c, b = (r + 1) * cols + c, cc = a + 1, d = b + 1;
          idx.push(a, b, d, a, d, cc);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      this.scene.add(new THREE.Mesh(geo, roadMatBy[surf] || roadMatBy.gravel));
      start = end;
    }

    // worn, loose edges hugging both sides of the road
    const edgeMat = new THREE.MeshLambertMaterial({
      color: 0x4b3d2d, transparent: true, opacity: 0.42, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, side: THREE.DoubleSide,
    });
    for (const side of [-1, 1]) {
      const pos = new Float32Array(n * 2 * 3);
      const idx = [];
      for (let i = 0; i < n; i++) {
        const p = samples[i];
        const half = p.half || ROAD_HALF;
        const dIn = side * (half - 0.95), dOut = side * (half + 0.28);
        const ax = p.x + p.rx * dIn, az = p.z + p.rz * dIn;
        const bx = p.x + p.rx * dOut, bz = p.z + p.rz * dOut;
        pos.set([ax, groundYAt(track, p.s, dIn) + 0.045, az, bx, groundYAt(track, p.s, dOut) + 0.02, bz], i * 6);
        if (i < n - 1) {
          const a = i * 2, b = a + 2;
          if (side < 0) idx.push(a, b, b + 1, a, b + 1, a + 1);
          else idx.push(a, b + 1, b, a, a + 1, b + 1);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, edgeMat);
      mesh.renderOrder = 1;
      this.scene.add(mesh);
    }

    // start + finish line decals
    const decal = (s0, s1, material, order = 2) => {
      const segs = Math.max(1, Math.ceil((s1 - s0) / 1.5));
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= segs; i++) {
        const s = s0 + ((s1 - s0) * i) / segs;
        const p = sampleAt(track, s);
        const half = p.half || ROAD_HALF;
        const yL = groundYAt(track, s, -half) + 0.06;
        const yR = groundYAt(track, s, half) + 0.06;
        pos.push(p.x - p.rx * half, yL, p.z - p.rz * half, p.x + p.rx * half, yR, p.z + p.rz * half);
        uv.push(0, i / segs, 1, i / segs);
        if (i < segs) {
          const a = i * 2;
          idx.push(a, a + 2, a + 3, a, a + 3, a + 1);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      mesh.renderOrder = order;
      this.scene.add(mesh);
    };
    decal(track.startLineS - 0.45, track.startLineS + 0.45,
      new THREE.MeshBasicMaterial({ color: 0xf2ead8, polygonOffset: true, polygonOffsetFactor: -1, depthWrite: false }), 2);
    decal(track.finishLineS - 1.4, track.finishLineS + 1.4,
      new THREE.MeshBasicMaterial({ map: makeCheckerTexture(), polygonOffset: true, polygonOffsetFactor: -1, depthWrite: false }), 2);

    // start + finish gantries
    this.buildGantry(track.startLineS, 'START');
    this.buildGantry(track.finishLineS, 'FINISH');
    this.buildTerrain();
  }

  buildTerrain() {
    const track = this.track;
    const samples = track.samples;
    const n = samples.length;
    const offsets = [-72, -52, -36, -25, -17, -11, -7.8, -5.8, -3.6, 0, 3.6, 5.8, 7.8, 11, 17, 25, 36, 52, 72];
    const cols = offsets.length;
    const rows = [];
    for (let i = 0; i < n; i += 2) rows.push(i);
    if (rows[rows.length - 1] !== n - 1) rows.push(n - 1);
    const nr = rows.length;

    // shared world-space height field: nearest road owns the ground here
    const vx = new Float32Array(nr * cols);
    const vy = new Float32Array(nr * cols);
    const vz = new Float32Array(nr * cols);
    const vlocD = new Float32Array(nr * cols);
    const vHalf = new Float32Array(nr * cols);
    const vLocS = new Float32Array(nr * cols);
    for (let r = 0; r < nr; r++) {
      const p = samples[rows[r]];
      for (let c = 0; c < cols; c++) {
        const d = offsets[c];
        const x = p.x + p.rx * d, z = p.z + p.rz * d;
        const loc = locateGlobal(track, x, z);
        const q = samples[loc.idx];
        const half = q.half || ROAD_HALF;
        const ad = Math.abs(loc.d);
        let y = groundYAt(track, loc.s, loc.d) - (ad <= half + 0.2 ? 0.13 : 0.035);
        const vi = r * cols + c;
        vx[vi] = x; vy[vi] = y; vz[vi] = z;
        vlocD[vi] = ad; vHalf[vi] = half; vLocS[vi] = loc.s;
      }
    }

    const triCountMax = (nr - 1) * (cols - 1) * 2 + 64;
    const tPos = [], tCol = [];
    const rng = makeRng(777 + (track.seed || 0));
    const dirt = [0x6f5d45, 0x79674d, 0x65553f, 0x7e6b50];
    const mid = [0x53623b, 0x5c6d41, 0x485835, 0x617347];
    const forest = [0x3d5734, 0x36502f, 0x456036, 0x3a5532];
    const col = new THREE.Color();
    const colorFor = (ad, half) => {
      const pal = ad <= half + 2.4 ? dirt : ad <= half + 12 ? mid : forest;
      col.setHex(pal[Math.floor(rng() * pal.length)]);
      const j = 0.9 + rng() * 0.2;
      col.multiplyScalar(j);
      return col;
    };
    const pushTri = (a, b, c, color) => {
      tPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      for (let v = 0; v < 3; v++) tCol.push(color.r, color.g, color.b);
    };
    for (let r = 0; r < nr - 1; r++) {
      const sMid = (samples[rows[r]].s + samples[rows[r + 1]].s) * 0.5;
      for (let c = 0; c < cols - 1; c++) {
        const i00 = r * cols + c, i01 = i00 + 1, i10 = (r + 1) * cols + c, i11 = i10 + 1;
        const cx = (vx[i00] + vx[i01] + vx[i10] + vx[i11]) * 0.25;
        const cz = (vz[i00] + vz[i01] + vz[i10] + vz[i11]) * 0.25;
        const nloc = locateGlobal(track, cx, cz);
        // partition overlapping corridors at the nearest-road bisector
        if (Math.abs(nloc.s - sMid) > 19) continue;
        const ad = (vlocD[i00] + vlocD[i11]) * 0.5;
        const half = (vHalf[i00] + vHalf[i11]) * 0.5;
        const p00 = [vx[i00], vy[i00], vz[i00]];
        const p01 = [vx[i01], vy[i01], vz[i01]];
        const p10 = [vx[i10], vy[i10], vz[i10]];
        const p11 = [vx[i11], vy[i11], vz[i11]];
        const c1 = colorFor(ad, half).clone();
        const c2 = colorFor(ad, half).clone();
        pushTri(p00, p10, p11, c1);
        pushTri(p00, p11, p01, c2);
      }
    }
    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
    terrainGeo.computeVertexNormals();
    this.scene.add(new THREE.Mesh(terrainGeo, new THREE.MeshLambertMaterial({ vertexColors: true })));
    void triCountMax;
  }

  buildGantry(s, label) {
    const track = this.track;
    const p = sampleAt(track, s);
    const half = (p.half || ROAD_HALF) + 0.95;
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = p.yaw;
    const dark = new THREE.MeshLambertMaterial({ color: 0x232a31 });
    const cream = new THREE.MeshLambertMaterial({ color: 0xf0e6d0 });
    const amber = new THREE.MeshLambertMaterial({ color: 0xffc93c });
    const postGeo = new THREE.BoxGeometry(0.32, 4.4, 0.32);
    const baseGeo = new THREE.BoxGeometry(0.62, 0.5, 0.62);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, cream);
      post.position.set(side * half, 2.2, 0);
      group.add(post);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.7, 0.4), amber);
      cap.position.set(side * half, 5.25, 0);
      group.add(cap);
      const base = new THREE.Mesh(baseGeo, dark);
      base.position.set(side * half, 0.25, 0);
      group.add(base);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.34, 0.22, 0.28), dark);
    beam.position.set(0, 6.18, 0);
    group.add(beam);
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(half * 2 - 0.2, 1.28),
      new THREE.MeshBasicMaterial({ map: makeBannerTexture(label), side: THREE.DoubleSide }),
    );
    banner.position.set(0, 5.42, 0);
    banner.rotation.y = Math.PI;
    group.add(banner);
    this.scene.add(group);
  }

  // ---------- low-poly forest ----------
  buildScenery() {
    const track = this.track;
    const trees = track.trees || [];
    const rockData = track.rocks || [];
    const bushData = track.bushes || [];
    const dummy = this._dummy;
    const color = new THREE.Color();

    const cone = (radius, height, y) => {
      const g = new THREE.ConeGeometry(radius, height, 6, 1, true);
      g.translate(0, y, 0);
      return g;
    };
    const foliageGeo = mergeGeos([cone(1.78, 2.6, 2.55), cone(1.36, 2.2, 3.95), cone(0.92, 1.85, 5.25)]);
    foliageGeo.computeVertexNormals();
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.27, 1.8, 5);
    trunkGeo.translate(0, 0.9, 0);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5c4431 });
    const foliageMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, trees.length));
    const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, Math.max(1, trees.length));
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.sc, t.sc * t.sy, t.sc);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);
      foliageMesh.setMatrixAt(i, dummy.matrix);
      color.setHSL(t.hue, t.sat, t.lum);
      foliageMesh.setColorAt(i, color);
    }
    trunkMesh.count = trees.length;
    foliageMesh.count = trees.length;
    trunkMesh.frustumCulled = false;
    foliageMesh.frustumCulled = false;
    if (foliageMesh.instanceColor) foliageMesh.instanceColor.needsUpdate = true;
    this.scene.add(trunkMesh, foliageMesh);

    const rockMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const rockMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.6, 0), rockMat, Math.max(1, rockData.length));
    for (let i = 0; i < rockData.length; i++) {
      const o = rockData[i];
      dummy.position.set(o.x, o.y, o.z);
      dummy.rotation.set(o.rot * 0.4, o.rot, 0);
      dummy.scale.set(o.sc, o.sc * 0.7, o.sc);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
      color.setRGB(o.g, o.g * 0.96, o.g * 0.88);
      rockMesh.setColorAt(i, color);
    }
    rockMesh.count = rockData.length;
    rockMesh.frustumCulled = false;
    this.scene.add(rockMesh);

    const bushMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const bushMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.62, 0), bushMat, Math.max(1, bushData.length));
    for (let i = 0; i < bushData.length; i++) {
      const o = bushData[i];
      dummy.position.set(o.x, o.y, o.z);
      dummy.rotation.set(0, o.rot, 0);
      dummy.scale.set(o.sc, o.sc * o.sy, o.sc);
      dummy.updateMatrix();
      bushMesh.setMatrixAt(i, dummy.matrix);
      color.setHSL(o.hue, 0.36, o.lum);
      bushMesh.setColorAt(i, color);
    }
    bushMesh.count = bushData.length;
    bushMesh.frustumCulled = false;
    this.scene.add(bushMesh);
  }

  // ---------- particles ----------
  spawnDust(x, y, z, vx, vz, size) {
    for (let i = 0; i < this.dustCount; i++) {
      const d = this.dust[i];
      if (d.life > 0) continue;
      d.max = 0.55 + Math.random() * 0.35;
      d.life = d.max;
      d.x = x + (Math.random() - 0.5) * 0.5;
      d.y = y + 0.1;
      d.z = z + (Math.random() - 0.5) * 0.5;
      d.vx = vx * 0.18 + (Math.random() - 0.5) * 1.6;
      d.vy = 0.7 + Math.random() * 1.2;
      d.vz = vz * 0.18 + (Math.random() - 0.5) * 1.6;
      d.size = size + Math.random() * 0.18;
      return;
    }
  }

  burstDust(x, y, z, count, size = 0.32) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawnDust(x + Math.cos(a) * 0.6, y, z + Math.sin(a) * 0.6, Math.cos(a) * 4, Math.sin(a) * 4, size);
    }
  }

  updateDust(dt) {
    const dummy = this._dummy;
    for (let i = 0; i < this.dustCount; i++) {
      const d = this.dust[i];
      if (d.life > 0) {
        d.life -= dt;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        d.vy -= 1.4 * dt;
        const f = Math.max(0, d.life / d.max);
        const s = d.size * (1.5 - f * 0.7) * Math.min(1, f * 2.2);
        dummy.position.set(d.x, Math.max(d.y, -10), d.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(Math.max(0.0001, s));
      } else {
        dummy.position.set(0, -50, 0);
        dummy.scale.setScalar(0.0001);
      }
      dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, dummy.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
  }

  onEvents(events, v) {
    for (const ev of events) {
      if (ev.type === 'land') {
        this.shake = Math.min(0.3, this.shake + (ev.impact || 0) * 0.012);
        this.burstDust(v.x, v.y, v.z, 8, 0.34);
      } else if (ev.type === 'tree') {
        this.shake = Math.min(0.34, this.shake + (ev.impact || 0) * 0.018 + 0.05);
        this.burstDust(v.x, v.y, v.z, 10, 0.34);
        // leafy green debris burst
        this.spawnDust(v.x, v.y + 1.6, v.z, -v.vx, -v.vz, 0.3);
      }
    }
  }

  snapCamera() {
    this.camInit = false;
  }

  // ---------- per-frame visuals + camera ----------
  update(dt, v, info) {
    this.time += dt;
    const mode = info.mode;
    const track = this.track;
    const car = this.car;
    car.root.position.set(v.x, v.y, v.z);
    car.root.rotation.y = v.yaw;
    this.wheelSpin -= ((v.vf || 0) / car.wheelRadius) * dt;
    for (const w of car.wheels) w.rotation.x = this.wheelSpin;
    for (const p of car.frontPivots) p.rotation.y = -(v.steer || 0) * 0.42;

    // physics-driven body attitude: weight transfer, roll and suspension bounce
    car.body.rotation.z += ((v.roll || 0) - car.body.rotation.z) * Math.min(1, dt * 16);
    car.body.rotation.x += ((v.pitch || 0) - car.body.rotation.x) * Math.min(1, dt * 16);
    const suspY = clamp((v.susp || 0) * 0.5, -0.14, 0.08);
    car.body.position.y += (suspY - car.body.position.y) * Math.min(1, dt * 22);

    // blob shadow on the ground below the car
    const gy = v.grounded ? v.y : groundYAt(track, v.s, v.d);
    const air = Math.max(0, v.y - gy);
    this.shadowGroup.position.set(v.x, gy + 0.035, v.z);
    this.shadowGroup.rotation.y = v.yaw;
    this.shadowMat.opacity = clamp(0.32 - air * 0.035, 0.1, 0.32);
    const shScale = 1 + air * 0.05;
    this.shadowGroup.scale.set(shScale, 1, shScale);

    // dust while driving / sliding / off-road
    if (mode === 'race' || mode === 'finishing') {
      this.dustTimer -= dt;
      const sliding = Math.abs(v.vr || 0) > 2.6 || (v.offroad && v.speed > 3);
      const wantDust = v.grounded && v.speed > 4 && (info.throttle > 0.2 || sliding);
      if (wantDust && this.dustTimer <= 0) {
        this.dustTimer = sliding ? 0.035 : 0.06;
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
        const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
        const side = Math.random() < 0.5 ? -1 : 1;
        this.spawnDust(
          v.x - fx * 1.35 + rx * side * 0.75, gy + 0.05, v.z - fz * 1.35 + rz * side * 0.75,
          -v.vx, -v.vz, (sliding ? 0.36 : 0.24) + (v.offroad ? 0.08 : 0),
        );
      }
    } else {
      this.dustTimer = 0;
    }
    this.updateDust(dt);

    // camera
    const cam = this.camera;
    if (mode === 'menu') {
      const angle = 2.45 + Math.sin(this.time * 0.22) * 0.38;
      const rad = 8.2;
      this.camPos.set(v.x + Math.sin(angle) * rad, v.y + 2.85, v.z + Math.cos(angle) * rad);
      this.camLook.set(v.x, v.y + 0.95, v.z);
      cam.position.copy(this.camPos);
      cam.lookAt(this.camLook);
      cam.fov = 50;
      cam.updateProjectionMatrix();
      this.camInit = false;
    } else {
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
      const sp = Math.min(v.speed, MAX_SPEED);
      const dist = 7.2 + sp * 0.055;
      const height = 3.0 + sp * 0.022;
      const dx = v.x - fx * dist, dy = v.y + height, dz = v.z - fz * dist;
      const lx = v.x + fx * 5.2, ly = v.y + 1.25, lz = v.z + fz * 5.2;
      if (!this.camInit) {
        this.camPos.set(dx, dy, dz);
        this.camLook.set(lx, ly, lz);
        this.camInit = true;
      } else {
        const kp = 1 - Math.exp(-dt * 6.5);
        const kl = 1 - Math.exp(-dt * 9);
        this.camPos.x += (dx - this.camPos.x) * kp;
        this.camPos.y += (dy - this.camPos.y) * kp;
        this.camPos.z += (dz - this.camPos.z) * kp;
        this.camLook.x += (lx - this.camLook.x) * kl;
        this.camLook.y += (ly - this.camLook.y) * kl;
        this.camLook.z += (lz - this.camLook.z) * kl;
      }
      const cloc = locate(track, this.camPos.x, this.camPos.z, v.idx);
      const cgy = groundYAt(track, cloc.s, clamp(cloc.d, -40, 40));
      if (this.camPos.y < cgy + 1.25) this.camPos.y = cgy + 1.25;
      let sx = 0, sy = 0;
      if (this.shake > 0.001) {
        this.shake *= Math.exp(-dt * 9);
        sx = (Math.random() * 2 - 1) * this.shake;
        sy = (Math.random() * 2 - 1) * this.shake;
      } else {
        this.shake = 0;
      }
      cam.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
      cam.lookAt(this.camLook.x, this.camLook.y + sy * 0.5, this.camLook.z);
      const fovTarget = 57 + clamp((v.speed - 10) / 22, 0, 1) * 5;
      if (Math.abs(cam.fov - fovTarget) > 0.02) {
        cam.fov += (fovTarget - cam.fov) * Math.min(1, dt * 4);
        cam.updateProjectionMatrix();
      }
    }
    this.sky.position.copy(cam.position);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
