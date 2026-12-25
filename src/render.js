// Ridgeline Rally — pixelated low-res renderer, forest stage scenery, car visuals,
// third-person camera and a tiny dust particle pool. No shadows, no post-processing.

import * as THREE from '../assets/vendor/three.module.min.js';
import { buildCar } from './car.js';
import { ROAD_HALF, clamp, smoothstep, sampleAt, groundYAt, locate } from './track.js';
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

function makeGravelTexture() {
  const palette = ['#9a8a6c', '#8e7d60', '#a59473', '#7e6e55', '#b3a17e', '#86755a', '#706149'];
  const r = makeRng(12345);
  const tex = canvasTexture(32, 32, (g) => {
    g.fillStyle = '#938263';
    g.fillRect(0, 0, 32, 32);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (r() < 0.62) {
          g.fillStyle = palette[Math.floor(r() * palette.length)];
          g.fillRect(x * 2, y * 2, 2, 2);
        }
      }
    }
    for (let i = 0; i < 18; i++) {
      g.fillStyle = r() < 0.5 ? '#c2b191' : '#6a5b45';
      g.fillRect(Math.floor(r() * 16) * 2, Math.floor(r() * 16) * 2, 2, 2);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeCheckerTexture() {
  const tex = canvasTexture(64, 16, (g) => {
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
  return tex;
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

function makeChevronTexture() {
  return canvasTexture(64, 64, (g) => {
    g.clearRect(0, 0, 64, 64);
    g.fillStyle = '#ffd24a';
    const cols = [2, 18, 34, 50];
    const rows = [3, 23, 43];
    for (const y0 of rows) {
      for (const x0 of cols) {
        g.beginPath();
        g.moveTo(x0, y0 + 8);
        g.lineTo(x0 + 6, y0);
        g.lineTo(x0 + 12, y0 + 8);
        g.lineTo(x0 + 12, y0 + 13);
        g.lineTo(x0 + 6, y0 + 5);
        g.lineTo(x0, y0 + 13);
        g.closePath();
        g.fill();
      }
    }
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

function terrainNoise(s, d) {
  return Math.sin(s * 0.06 + d * 0.13) * 0.55 + Math.sin(s * 0.027 - d * 0.19 + 1.7) * 0.45;
}

function terrainHeightAt(track, s, d) {
  const center = sampleAt(track, s).y;
  const ad = Math.abs(d);
  if (ad <= ROAD_HALF) return center - 0.06;
  let y = center - 0.06 - smoothstep((ad - ROAD_HALF) / 1.0) * 0.12;
  y -= smoothstep((ad - 6.6) / 2.4) * 0.08;
  if (ad > 8.2) {
    y += smoothstep((ad - 8.2) / 14) * (terrainNoise(s, Math.sign(d) * ad) * 1.7 + (ad - 8.2) * 0.025);
  }
  return y;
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
  constructor(canvas, track) {
    this.canvas = canvas;
    this.track = track;
    this.time = 0;
    this.camInit = false;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.shake = 0;
    this.wheelSpin = 0;
    this.dustTimer = 0;
    this.lastScreen = '';

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = false;
    this.renderer.setClearColor(FOG_COLOR);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(FOG_COLOR, 42, 150);

    this.camera = new THREE.PerspectiveCamera(57, 1, 0.1, 420);

    const hemi = new THREE.HemisphereLight(0xd6ecff, 0x4a5638, 1.35);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff1cf, 2.0);
    sun.position.set(40, 90, 25);
    this.scene.add(sun);

    // sky dome
    const skyMat = new THREE.MeshBasicMaterial({
      map: makeSkyTexture(), side: THREE.BackSide, fog: false, depthWrite: false, depthTest: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(300, 12, 8), skyMat);
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    this.buildTrackMeshes();
    this.buildScenery();

    // car
    this.car = buildCar();
    this.scene.add(this.car.root);

    // fake soft blob shadow (much cheaper than real shadows)
    const shadowGeo = new THREE.CircleGeometry(1, 12);
    this.shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false,
    });
    this.shadowGroup = new THREE.Group();
    const shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.scale.set(0.95, 1.85, 1);
    this.shadowGroup.add(shadowMesh);
    this.scene.add(this.shadowGroup);

    // dust pool
    this.dust = [];
    this.dustCount = 44;
    const dustMat = new THREE.MeshBasicMaterial({
      color: 0xcdbb9c, transparent: true, opacity: 0.55, depthWrite: false,
    });
    this.dustMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), dustMat, this.dustCount);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dustMesh.frustumCulled = false;
    this.scene.add(this.dustMesh);
    this._dummy = new THREE.Object3D();
    for (let i = 0; i < this.dustCount; i++) {
      this.dust.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0.3 });
      this._dummy.position.set(0, -50, 0);
      this._dummy.scale.setScalar(0);
      this._dummy.updateMatrix();
      this.dustMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;

    this.resize();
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

    // gravel road ribbon
    const roadPos = new Float32Array(n * 2 * 3);
    const roadUv = new Float32Array(n * 2 * 2);
    const roadIdx = [];
    for (let i = 0; i < n; i++) {
      const p = samples[i];
      const lx = p.x - p.rx * ROAD_HALF;
      const lz = p.z - p.rz * ROAD_HALF;
      const rx = p.x + p.rx * ROAD_HALF;
      const rz = p.z + p.rz * ROAD_HALF;
      roadPos.set([lx, p.y, lz, rx, p.y, rz], i * 6);
      const v = p.s / 5.5;
      roadUv.set([0, v, 2.3, v], i * 4);
      if (i < n - 1) {
        const a = i * 2;
        const b = a + 2;
        roadIdx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();
    const roadMat = new THREE.MeshLambertMaterial({ map: makeGravelTexture() });
    this.scene.add(new THREE.Mesh(roadGeo, roadMat));

    // forest floor terrain strips either side of the road (flat-shaded triangles)
    const offsets = [-85, -55, -34, -20, -12, -8.2, -6.6, -5.6, 5.6, 6.6, 8.2, 12, 20, 34, 55, 85];
    const cols = offsets.length;
    const rows = [];
    for (let i = 0; i < n; i += 2) rows.push(i);
    if (rows[rows.length - 1] !== n - 1) rows.push(n - 1);
    const triCount = (rows.length - 1) * (cols - 1) * 2;
    const tPos = new Float32Array(triCount * 9);
    const tCol = new Float32Array(triCount * 9);
    const r = makeRng(777);
    const dirt = [0x6f5d45, 0x79674d, 0x65553f, 0x7e6b50];
    const mid = [0x53623b, 0x5c6d41, 0x485835, 0x617347];
    const forest = [0x3d5734, 0x36502f, 0x456036, 0x3a5532];
    const tmpColor = new THREE.Color();
    let k = 0;

    const corner = (idx, d) => {
      const p = samples[idx];
      return [p.x + p.rx * d, terrainHeightAt(track, p.s, d), p.z + p.rz * d];
    };
    const colorFor = (d0, d1) => {
      const ad = Math.max(Math.abs(d0), Math.abs(d1));
      const pal = ad <= 8.4 ? dirt : ad <= 16 ? mid : forest;
      tmpColor.setHex(pal[Math.floor(r() * pal.length)]);
      const j = 0.9 + r() * 0.2;
      tmpColor.multiplyScalar(j);
      return tmpColor;
    };
    const pushTri = (a, b, c, color) => {
      tPos.set(a, k * 9);
      tPos.set(b, k * 9 + 3);
      tPos.set(c, k * 9 + 6);
      for (let v = 0; v < 3; v++) tCol.set([color.r, color.g, color.b], k * 9 + v * 3);
      k++;
    };

    for (let ri = 0; ri < rows.length - 1; ri++) {
      const i0 = rows[ri];
      const i1 = rows[ri + 1];
      for (let ci = 0; ci < cols - 1; ci++) {
        const d0 = offsets[ci];
        const d1 = offsets[ci + 1];
        const p00 = corner(i0, d0);
        const p01 = corner(i0, d1);
        const p10 = corner(i1, d0);
        const p11 = corner(i1, d1);
        const c1 = colorFor(d0, d1).clone();
        const c2 = colorFor(d0, d1).clone();
        pushTri(p00, p10, p11, c1);
        pushTri(p00, p11, p01, c2);
      }
    }
    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
    terrainGeo.computeVertexNormals();
    const terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.scene.add(new THREE.Mesh(terrainGeo, terrainMat));

    // road decals
    const decal = (s0, s1, d0, d1, yOff, material, order = 1) => {
      const segs = Math.max(1, Math.ceil((s1 - s0) / 2));
      const pos = [];
      const uv = [];
      const idx = [];
      for (let i = 0; i <= segs; i++) {
        const s = s0 + ((s1 - s0) * i) / segs;
        const p = sampleAt(track, s);
        const x0 = p.x + p.rx * d0, z0 = p.z + p.rz * d0;
        const x1 = p.x + p.rx * d1, z1 = p.z + p.rz * d1;
        pos.push(x0, p.y + yOff, z0, x1, p.y + yOff, z1);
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
      return mesh;
    };

    // start line
    decal(track.startLineS - 0.45, track.startLineS + 0.45, -ROAD_HALF, ROAD_HALF, 0.025,
      new THREE.MeshBasicMaterial({ color: 0xf2ead8, polygonOffset: true, polygonOffsetFactor: -1 }), 2);
    // finish checker
    decal(track.finishLineS - 1.4, track.finishLineS + 1.4, -ROAD_HALF, ROAD_HALF, 0.03,
      new THREE.MeshBasicMaterial({ map: makeCheckerTexture(), polygonOffset: true, polygonOffsetFactor: -1 }), 2);
    // jump chevrons
    const chevronMat = new THREE.MeshBasicMaterial({
      map: makeChevronTexture(), transparent: true, alphaTest: 0.15, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1,
    });
    for (const j of track.jumps) {
      decal(j.s - 21, j.s - 7, -ROAD_HALF * 0.84, ROAD_HALF * 0.84, 0.035, chevronMat, 2);
    }

    // start + finish gantries
    this.buildGantry(track.startLineS, 'START');
    this.buildGantry(track.finishLineS, 'FINISH');
  }

  buildGantry(s, label) {
    const track = this.track;
    const p = sampleAt(track, s);
    const group = new THREE.Group();
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = p.yaw;
    const dark = new THREE.MeshLambertMaterial({ color: 0x232a31 });
    const cream = new THREE.MeshLambertMaterial({ color: 0xf0e6d0 });
    const amber = new THREE.MeshLambertMaterial({ color: 0xffc93c });
    const half = ROAD_HALF + 0.95;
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
    const length = track.length;
    const r = makeRng(4242);

    // pine trees (instanced: one draw for trunks, one for foliage)
    const trees = [];
    for (let s = 20; s < length - 6; s += 6) {
      for (const side of [-1, 1]) {
        const bands = [
          [0.72, 10, 18],
          [0.42, 18, 32],
          [0.18, 32, 52],
        ];
        for (const [chance, d0, d1] of bands) {
          if (r() >= chance) continue;
          const sj = s + (r() - 0.5) * 4.6;
          const d = side * (d0 + r() * (d1 - d0));
          const p = sampleAt(track, sj);
          trees.push({
            x: p.x + p.rx * d,
            y: terrainHeightAt(track, sj, d) - 0.12,
            z: p.z + p.rz * d,
            sc: 0.8 + r() * 0.75,
            sy: 0.9 + r() * 0.35,
            rot: r() * Math.PI * 2,
            hue: 0.3 + (r() - 0.5) * 0.055,
            sat: 0.36 + r() * 0.16,
            lum: 0.23 + r() * 0.1,
          });
        }
      }
    }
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
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    const foliageMesh = new THREE.InstancedMesh(foliageGeo, foliageMat, trees.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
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
    trunkMesh.frustumCulled = false;
    foliageMesh.frustumCulled = false;
    if (foliageMesh.instanceColor) foliageMesh.instanceColor.needsUpdate = true;
    this.scene.add(trunkMesh, foliageMesh);

    // rocks
    const rocks = [];
    for (let i = 0; i < 46; i++) {
      const s = 16 + r() * (length - 30);
      const side = r() < 0.5 ? -1 : 1;
      const d = side * (7.9 + r() * 7.5);
      const p = sampleAt(track, s);
      rocks.push({
        x: p.x + p.rx * d,
        y: terrainHeightAt(track, s, d) + 0.12,
        z: p.z + p.rz * d,
        sc: 0.5 + r() * 0.9,
        rot: r() * Math.PI * 2,
        g: 0.42 + r() * 0.18,
      });
    }
    const rockMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const rockMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.6, 0), rockMat, rocks.length);
    for (let i = 0; i < rocks.length; i++) {
      const o = rocks[i];
      dummy.position.set(o.x, o.y, o.z);
      dummy.rotation.set(o.rot * 0.4, o.rot, 0);
      dummy.scale.set(o.sc, o.sc * 0.7, o.sc);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
      color.setRGB(o.g, o.g * 0.96, o.g * 0.88);
      rockMesh.setColorAt(i, color);
    }
    rockMesh.frustumCulled = false;
    this.scene.add(rockMesh);

    // roadside bushes
    const bushes = [];
    for (let i = 0; i < 78; i++) {
      const s = 13 + r() * (length - 26);
      const side = r() < 0.5 ? -1 : 1;
      const d = side * (7.5 + r() * 5.8);
      const p = sampleAt(track, s);
      const sc = 0.65 + r() * 0.85;
      bushes.push({
        x: p.x + p.rx * d,
        y: terrainHeightAt(track, s, d) + 0.24 * sc,
        z: p.z + p.rz * d,
        sc,
        sy: 0.65 + r() * 0.25,
        rot: r() * Math.PI * 2,
        hue: 0.28 + (r() - 0.5) * 0.06,
        lum: 0.2 + r() * 0.09,
      });
    }
    const bushMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const bushMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.62, 0), bushMat, bushes.length);
    for (let i = 0; i < bushes.length; i++) {
      const o = bushes[i];
      dummy.position.set(o.x, o.y, o.z);
      dummy.rotation.set(0, o.rot, 0);
      dummy.scale.set(o.sc, o.sc * o.sy, o.sc);
      dummy.updateMatrix();
      bushMesh.setMatrixAt(i, dummy.matrix);
      color.setHSL(o.hue, 0.36, o.lum);
      bushMesh.setColorAt(i, color);
    }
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
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.z += d.vz * dt;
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
      } else if (ev.type === 'wall') {
        this.shake = Math.min(0.24, this.shake + (ev.impact || 0) * 0.008);
        this.burstDust(v.x, v.y, v.z, 4, 0.28);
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

    // car
    const car = this.car;
    car.root.position.set(v.x, v.y, v.z);
    car.root.rotation.y = v.yaw;
    this.wheelSpin -= ((v.vf || 0) / car.wheelRadius) * dt;
    for (const w of car.wheels) w.rotation.x = this.wheelSpin;
    const steerAngle = v.steer * 0.42;
    for (const p of car.frontPivots) p.rotation.y = steerAngle;

    const speedNorm = clamp(v.speed / MAX_SPEED, 0, 1);
    const rollTarget = clamp(v.steer * speedNorm * 0.11 + (v.vr || 0) * 0.005, -0.15, 0.15);
    let pitchTarget = (info.brake * 0.65 - info.throttle * 0.4) * 0.055;
    if (!v.grounded) pitchTarget = clamp(-v.vy * 0.012, -0.09, 0.09);
    const kb = Math.min(1, dt * 8);
    car.body.rotation.z += (rollTarget - car.body.rotation.z) * kb;
    car.body.rotation.x += (pitchTarget - car.body.rotation.x) * kb;

    // blob shadow on the ground below the car
    const gy = v.grounded ? v.y : groundYAt(track, v.s, v.d);
    const air = Math.max(0, v.y - gy);
    this.shadowGroup.position.set(v.x, gy + 0.035, v.z);
    this.shadowGroup.rotation.y = v.yaw;
    this.shadowMat.opacity = clamp(0.32 - air * 0.035, 0.1, 0.32);
    const shScale = 1 + air * 0.05;
    this.shadowGroup.scale.set(shScale, 1, shScale);

    // dust while driving / sliding on gravel
    if (mode === 'race' || mode === 'finishing') {
      this.dustTimer -= dt;
      const sliding = Math.abs(v.vr || 0) > 2.6;
      const wantDust = v.grounded && v.speed > 4 && (info.throttle > 0.2 || sliding);
      if (wantDust && this.dustTimer <= 0) {
        this.dustTimer = sliding ? 0.035 : 0.06;
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
        const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
        const side = Math.random() < 0.5 ? -1 : 1;
        this.spawnDust(
          v.x - fx * 1.35 + rx * side * 0.75,
          gy + 0.05,
          v.z - fz * 1.35 + rz * side * 0.75,
          -v.vx, -v.vz,
          sliding ? 0.34 : 0.24,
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
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      const sp = Math.min(v.speed, MAX_SPEED);
      const dist = 7.2 + sp * 0.055;
      const height = 3.0 + sp * 0.022;
      const dx = v.x - fx * dist;
      const dy = v.y + height;
      const dz = v.z - fz * dist;
      const lx = v.x + fx * 5.2;
      const ly = v.y + 1.25;
      const lz = v.z + fz * 5.2;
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
      // don't let the camera dip into the terrain
      const cloc = locate(track, this.camPos.x, this.camPos.z, v.idx);
      const cgy = groundYAt(track, cloc.s, clamp(cloc.d, -40, 40));
      const minY = cgy + 1.25;
      if (this.camPos.y < minY) this.camPos.y = minY;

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
