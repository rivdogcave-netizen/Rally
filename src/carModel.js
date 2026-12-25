// Ridgeline Rally — chunky low-poly rally car (all procedural geometry, ~1.5k tris).
import * as THREE from '../assets/vendor/three.module.min.js';
import { RIDE_HEIGHT, WHEEL_RADIUS } from './physics.js';
import { numberTexture } from './textures.js';

const colorCache = new Map();
function col(hex) {
  if (!colorCache.has(hex)) colorCache.set(hex, new THREE.Color(hex));
  return colorCache.get(hex);
}

class Builder {
  constructor() {
    this.pos = [];
    this.col = [];
    this.rngState = 1337;
  }
  rand() {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) | 0;
    return ((this.rngState >>> 8) & 0xffff) / 65535;
  }
  pushTri(a, b, c, color, jitter = 0.05) {
    const j = 1 - jitter * 0.5 + this.rand() * jitter;
    const cs = colorCache.get(color) || col(color);
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.col.push(cs.r * j, cs.g * j, cs.b * j);
    }
  }
  quad(a, b, c, d, color, jitter = 0.05) {
    this.pushTri(a, b, c, color, jitter);
    this.pushTri(a, c, d, color, jitter);
  }
  add(geom, matrix, color, jitter = 0.05, perFace = true) {
    const g = geom.index ? geom.toNonIndexed() : geom;
    if (matrix) g.applyMatrix4(matrix);
    const p = g.attributes.position.array;
    const c = colorCache.get(color) || col(color);
    const triCount = p.length / 9;
    for (let t = 0; t < triCount; t++) {
      const j = 1 - jitter * 0.5 + this.rand() * jitter;
      for (let k = 0; k < 3; k++) {
        const i = t * 9 + k * 3;
        this.pos.push(p[i], p[i + 1], p[i + 2]);
        this.col.push(c.r * j, c.g * j, c.b * j);
      }
    }
  }
  box(w, h, d, x, y, z, color, rx = 0, ry = 0, rz = 0, jitter = 0.05) {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    );
    this.add(g, m, color, jitter);
  }
  cyl(rTop, rBot, h, seg, x, y, z, color, rx = 0, ry = 0, rz = 0, jitter = 0.05) {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    );
    this.add(g, m, color, jitter);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

function buildWheelGeometry(car, isFront) {
  const b = new Builder();
  const L = car.livery;
  const R = WHEEL_RADIUS;
  const width = 0.29;
  // Tyre: chunky 12-sided cylinder along X
  b.cyl(R, R, width, 12, 0, 0, 0, '#131519', 0, 0, Math.PI / 2, 0.08);
  // raised shoulder ring
  b.cyl(R * 0.94, R * 0.94, width + 0.03, 12, 0, 0, 0, '#1c1e23', 0, 0, Math.PI / 2, 0.05);
  // rim dish + hub
  b.cyl(R * 0.6, R * 0.6, width + 0.045, 10, 0, 0, 0, L.rim, 0, 0, Math.PI / 2, 0.07);
  b.cyl(R * 0.28, R * 0.28, width + 0.075, 8, 0, 0, 0, L.secondary, 0, 0, Math.PI / 2, 0.06);
  // brake disc hint
  b.cyl(R * 0.44, R * 0.44, width + 0.06, 8, 0, 0, 0, '#7e838a', 0, 0, Math.PI / 2, 0.05);
  b.cyl(R * 0.36, R * 0.36, width + 0.072, 8, 0, 0, 0, '#33373d', 0, 0, Math.PI / 2, 0.05);
  return b.build();
}

export function buildCar(car) {
  const L = car.livery;
  const body = new Builder();
  const glass = new Builder();
  const glow = new Builder();
  const cabin = new Builder();
  const rimColor = L.rim;

  // ----- main tub -----
  body.box(1.62, 0.42, 3.9, 0, -0.08, 0, L.body, 0, 0, 0, 0.06);
  // lower black splitter/skirt band
  body.box(1.72, 0.11, 3.55, 0, -0.275, -0.02, L.secondary, 0, 0, 0, 0.04);
  // flared arches
  for (const sx of [-1, 1]) {
    for (const z of [1.22, -1.28]) {
      body.box(0.25, 0.29, 0.98, sx * 0.85, -0.035, z, L.body, 0, 0, 0, 0.06);
      body.box(0.27, 0.12, 0.99, sx * 0.85, -0.215, z, L.secondary, 0, 0, 0, 0.04);
    }
  }
  // side skirts
  for (const sx of [-1, 1]) {
    body.box(0.1, 0.1, 1.82, sx * 0.85, -0.26, -0.03, L.secondary, 0, 0, 0, 0.04);
  }
  // hood
  body.box(1.5, 0.11, 1.34, 0, 0.235, 1.29, L.body, 0, 0, 0, 0.06);
  // hood accent stripe
  body.box(0.3, 0.014, 1.36, 0, 0.296, 1.29, L.stripe, 0, 0, 0, 0.02);
  // hood vents
  for (const sx of [-0.42, 0.42]) {
    body.box(0.24, 0.022, 0.32, sx, 0.293, 1.5, L.secondary, 0, 0, 0, 0.02);
    body.box(0.045, 0.026, 0.3, sx - 0.06, 0.295, 1.5, '#0c0e11', 0, 0, 0, 0.0);
    body.box(0.045, 0.026, 0.3, sx + 0.06, 0.295, 1.5, '#0c0e11', 0, 0, 0, 0.0);
  }

  // ----- cabin (chopped frustum) -----
  const yB = 0.12;
  const yT = 0.8;
  const xb = 0.78;
  const xt = 0.65;
  const zFrontB = 0.68;
  const zRearB = -1.32;
  const zFrontT = 0.31;
  const zRearT = -0.9;
  const C = {
    flb: [-xb, yB, zFrontB], frb: [xb, yB, zFrontB],
    flt: [-xt, yT, zFrontT], frt: [xt, yT, zFrontT],
    rlb: [-xb, yB, zRearB], rrb: [xb, yB, zRearB],
    rlt: [-xt, yT, zRearT], rrt: [xt, yT, zRearT],
  };
  // roof
  body.quad(C.flt, C.frt, C.rrt, C.rlt, L.body, 0.04);
  // pillars / solid faces (windshield and rear glass painted dark so the glass overlay pops)
  body.quad(C.frb, C.flb, C.flt, C.frt, L.secondary, 0.04); // windshield base
  body.quad(C.rlb, C.rrb, C.rrt, C.rlt, L.secondary, 0.04); // rear base
  body.quad(C.flb, C.rlb, C.rlt, C.flt, L.body, 0.06); // left side
  body.quad(C.rrb, C.frb, C.frt, C.rrt, L.body, 0.06); // right side
  // roof stripe + roof scoop
  body.box(0.34, 0.02, 1.16, 0, yT + 0.005, -0.3, L.stripe, 0, 0, 0, 0.02);
  body.box(0.32, 0.12, 0.46, 0, yT + 0.065, -0.22, L.secondary, 0, 0, 0, 0.04);
  body.box(0.23, 0.05, 0.08, 0, yT + 0.085, 0.02, '#090b0d', 0, 0, 0, 0.0);
  // antenna
  body.box(0.025, 0.34, 0.025, -0.42, yT + 0.17, -0.72, L.secondary, 0, 0, 0, 0.0);

  // ----- glass overlays -----
  const e = 0.018;
  glass.quad([-xb + 0.12, yB + 0.06, zFrontB + e], [xb - 0.12, yB + 0.06, zFrontB + e], [xt - 0.1, yT - 0.055, zFrontT + e + 0.004], [-xt + 0.1, yT - 0.055, zFrontT + e + 0.004], '#9fc4dd', 0.05);
  glass.quad([xb - 0.12, yB + 0.08, zRearB - e], [-xb + 0.12, yB + 0.08, zRearB - e], [-xt + 0.1, yT - 0.06, zRearT - e - 0.004], [xt - 0.1, yT - 0.06, zRearT - e - 0.004], '#9fc4dd', 0.05);
  // side windows (two quads per side separated by a B pillar)
  for (const sx of [-1, 1]) {
    const xAt = (y) => sx * (xb + (xt - xb) * ((y - yB) / (yT - yB)) + 0.022);
    const y0 = yB + 0.1;
    const y1 = yT - 0.07;
    for (const [za, zb] of [[-0.74, 0.38], [-1.13, -0.86]]) {
      const bz0 = za;
      const bz1 = zb;
      // approximate the slanted front/rear edges in z as a function of height
      const zbF = (zz, y) => {
        if (zz > 0) return zz;
        return zz;
      };
      glass.quad(
        [xAt(y0), y0, bz0 + (sx > 0 ? -0.02 : -0.02)],
        [xAt(y0), y0, bz1 - 0.02],
        [xAt(y1), y1, bz1 - 0.02 + 0.06],
        [xAt(y1), y1, bz0 + 0.06],
        '#8fb6d2',
        0.05
      );
    }
  }

  // ----- front end -----
  body.box(1.76, 0.29, 0.3, 0, -0.175, 2.02, L.secondary, 0, 0, 0, 0.05);
  body.box(1.74, 0.07, 0.3, 0, -0.335, 2.04, '#0e1013', 0, 0, 0, 0.04);
  body.box(0.72, 0.14, 0.06, 0, 0.035, 2.15, '#0c0e11', 0, 0, 0, 0.02);
  // grille mesh lines
  for (let i = -2; i <= 2; i++) body.box(0.03, 0.12, 0.03, i * 0.12, 0.035, 2.185, L.secondary, 0, 0, 0, 0.0);
  body.box(0.14, 0.07, 0.035, 0, 0.04, 2.19, L.stripe, 0, 0, 0, 0.0);
  // headlights + rally lamp pod
  for (const sx of [-1, 1]) {
    glow.box(0.3, 0.13, 0.08, sx * 0.57, 0.075, 2.16, '#fff2c4', 0, 0, 0, 0.02);
    glow.box(0.08, 0.06, 0.085, sx * 0.77, 0.075, 2.155, '#ff8a2c', 0, 0, 0, 0.02);
  }
  // lamp pod brackets
  body.box(1.12, 0.05, 0.1, 0, 0.18, 2.12, L.secondary, 0, 0, 0, 0.03);
  for (const lx of [-0.42, -0.145, 0.145, 0.42]) {
    // housing axis along +Z
    body.cyl(0.12, 0.105, 0.13, 8, lx, 0.255, 2.14, L.secondary, Math.PI / 2, 0, 0, 0.04);
    glow.cyl(0.092, 0.092, 0.035, 8, lx, 0.255, 2.215, '#fff6d8', Math.PI / 2, 0, 0, 0.03);
  }
  // tow strap
  body.box(0.06, 0.03, 0.2, 0.45, -0.25, 2.2, '#ffc93c', 0, 0, 0, 0.0);

  // ----- rear end -----
  body.box(1.76, 0.26, 0.26, 0, -0.19, -2.0, L.secondary, 0, 0, 0, 0.05);
  for (const sx of [-1, 1]) {
    glow.box(0.3, 0.1, 0.07, sx * 0.6, 0.055, -2.07, '#ff3d2e', 0, 0, 0, 0.03);
    glow.box(0.07, 0.06, 0.075, sx * 0.8, 0.055, -2.065, '#ffb02e', 0, 0, 0, 0.03);
  }
  // rear wing
  for (const sx of [-0.56, 0.56]) {
    body.box(0.07, 0.42, 0.2, sx, 0.5, -1.9, L.secondary, 0, 0, 0, 0.04);
  }
  body.box(1.66, 0.065, 0.36, 0, 0.74, -1.95, L.secondary, -0.1, 0, 0, 0.05);
  body.box(1.66, 0.022, 0.1, 0, 0.778, -1.9, L.stripe, -0.1, 0, 0, 0.02);
  for (const sx of [-0.83, 0.83]) {
    body.box(0.045, 0.25, 0.42, sx, 0.72, -1.95, L.stripe, -0.06, 0, 0, 0.03);
  }
  // roof-number style rear window strip
  body.box(0.6, 0.035, 0.05, 0, 0.45, -2.09, L.stripe, 0, 0, 0, 0.02);
  // exhaust
  body.cyl(0.055, 0.06, 0.22, 8, -0.45, -0.31, -2.08, '#8a8f96', Math.PI / 2, 0, 0, 0.04);
  body.cyl(0.04, 0.04, 0.05, 8, -0.45, -0.31, -2.195, '#0e1012', Math.PI / 2, 0, 0, 0.0);

  // ----- mirrors, mudflaps, door stripes -----
  for (const sx of [-1, 1]) {
    body.box(0.18, 0.1, 0.1, sx * 0.94, 0.4, 0.42, L.body, 0, 0, 0, 0.05);
    body.box(0.05, 0.06, 0.06, sx * 0.82, 0.38, 0.42, L.secondary, 0, 0, 0, 0.03);
    body.box(0.02, 0.12, 2.25, sx * 0.817, -0.1, -0.1, L.secondary, 0, 0, 0, 0.03);
    body.box(0.022, 0.055, 1.35, sx * 0.822, 0.045, 0.15, L.stripe, 0, 0, 0, 0.02);
    // mudflaps
    for (const z of [1.22, -1.28]) {
      body.box(0.29, 0.19, 0.045, sx * 0.83, -0.445, z - Math.sign(z) * 0.46, '#15171b', 0, 0, 0, 0.04);
    }
  }

  // ----- cockpit (shown only in first-person) -----
  const dark = '#14171c';
  cabin.box(1.4, 0.13, 0.3, 0, 0.43, 0.55, dark, 0, 0, 0, 0.05);
  cabin.box(1.42, 0.04, 0.14, 0, 0.5, 0.65, '#0d0f12', 0, 0, 0, 0.03);
  cabin.box(0.34, 0.12, 0.1, -0.28, 0.53, 0.5, '#1d222a', 0, 0, 0, 0.03);
  // tiny illuminated dash
  glow.box(0.12, 0.035, 0.02, -0.34, 0.55, 0.545, '#ffbf3c', 0, 0, 0, 0.0);
  glow.box(0.07, 0.035, 0.02, -0.24, 0.55, 0.545, '#71f0ff', 0, 0, 0, 0.0);
  cabin.box(0.12, 0.05, 0.1, 0.35, 0.48, 0.53, '#2b313a', 0, 0, 0, 0.03);
  // A-pillars + roof header
  for (const sx of [-1, 1]) {
    cabin.box(0.07, 0.62, 0.075, sx * 0.7, 0.565, 0.505, dark, -0.66, 0, 0, 0.04);
  }
  cabin.box(1.3, 0.07, 0.13, 0, 0.81, 0.29, L.secondary, 0, 0, 0, 0.04);
  cabin.box(0.05, 0.6, 0.07, 0.74, 0.55, 0.48, L.secondary, -0.66, 0, 0.1, 0.04);
  // handbrake lever + gear stick
  cabin.box(0.07, 0.14, 0.07, 0.12, 0.52, 0.46, '#30353d', -0.3, 0, 0, 0.03);
  cabin.box(0.05, 0.1, 0.05, 0.12, 0.6, 0.42, '#d9d2c4', 0, 0, 0, 0.02);

  // ----- build meshes -----
  const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const glassMat = new THREE.MeshLambertMaterial({
    color: 0x1a344d,
    vertexColors: true,
    flatShading: true,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const darkMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const bodyMesh = new THREE.Mesh(body.build(), bodyMat);
  const glassMesh = new THREE.Mesh(glass.build(), glassMat);
  const glowMesh = new THREE.Mesh(glow.build(), glowMat);
  glassMesh.renderOrder = 2;
  bodyGroup.add(bodyMesh, glassMesh, glowMesh);

  // number roundels (separate basic material so they stay crisp)
  const numTex = numberTexture(car.number, L);
  const numMat = new THREE.MeshBasicMaterial({ map: numTex, transparent: true, alphaTest: 0.05 });
  const numGeo = new THREE.PlaneGeometry(0.46, 0.46);
  const numR = new THREE.Mesh(numGeo, numMat);
  numR.position.set(0.832, 0.0, 0.12);
  numR.rotation.y = Math.PI / 2;
  const numL = new THREE.Mesh(numGeo, numMat);
  numL.position.set(-0.832, 0.0, 0.12);
  numL.rotation.y = -Math.PI / 2;
  const numHood = new THREE.Mesh(numGeo, numMat);
  numHood.position.set(0, 0.305, 1.18);
  numHood.rotation.x = -Math.PI / 2;
  numHood.rotation.z = Math.PI;
  numHood.scale.setScalar(0.86);
  numHood.material = new THREE.MeshBasicMaterial({ map: numTex, transparent: true, alphaTest: 0.05, polygonOffset: true, polygonOffsetFactor: -2 });
  bodyGroup.add(numR, numL, numHood);

  // cockpit layer
  const cockpitGroup = new THREE.Group();
  const cockpitMesh = new THREE.Mesh(cabin.build(), darkMat);
  cockpitGroup.add(cockpitMesh);
  const cockpitGlow = new THREE.Mesh(glow.build(), glowMat);
  cockpitGroup.add(cockpitGlow);
  // steering wheel (separate so it can turn)
  const swBuilder = new Builder();
  const torus = new THREE.TorusGeometry(0.145, 0.025, 6, 14);
  const swMesh = new THREE.Mesh(torus, new THREE.MeshLambertMaterial({ color: 0x1c1f24, flatShading: true }));
  const swGroup = new THREE.Group();
  swGroup.add(swMesh);
  const hub = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 0.035), new THREE.MeshLambertMaterial({ color: col(car.livery.stripe), flatShading: true }));
  hub.position.z = 0.005;
  swGroup.add(hub);
  const spokeMat = new THREE.MeshLambertMaterial({ color: 0x2d323a, flatShading: true });
  for (const ry of [0, Math.PI / 2]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.028, 0.025), spokeMat);
    spoke.rotation.z = ry;
    swGroup.add(spoke);
  }
  swGroup.position.set(-0.28, 0.485, 0.36);
  swGroup.rotation.x = -0.32;
  cockpitGroup.add(swGroup);
  cockpitGroup.visible = false;
  bodyGroup.add(cockpitGroup);

  // wheels: pivot (steer) > mesh (spin)
  const wheelGeo = buildWheelGeometry(car, true);
  const wheelDefs = [
    { x: -0.83, z: 1.22, front: true, side: -1 },
    { x: 0.83, z: 1.22, front: true, side: 1 },
    { x: -0.83, z: -1.28, front: false, side: -1 },
    { x: 0.83, z: -1.28, front: false, side: 1 },
  ];
  const wheels = wheelDefs.map((wd) => {
    const pivot = new THREE.Group();
    pivot.position.set(wd.x, -RIDE_HEIGHT + WHEEL_RADIUS, wd.z);
    const mesh = new THREE.Mesh(wheelGeo, bodyMat);
    pivot.add(mesh);
    root.add(pivot);
    return { ...wd, pivot, mesh, spin: 0, y: -RIDE_HEIGHT + WHEEL_RADIUS };
  });

  // blob shadow
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x06080a, transparent: true, opacity: 0.38, depthWrite: false });
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 12), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 1;

  const visual = {
    car,
    root,
    bodyGroup,
    bodyMat,
    glassMat,
    cockpitGroup,
    swGroup,
    wheels,
    shadow,
    // spring states
    pitch: 0,
    pitchVel: 0,
    roll: 0,
    rollVel: 0,
    heave: 0,
    heaveVel: 0,
    wheelTravel: [0, 0, 0, 0],
    suspGain: 1,
    leanGain: 1,
  };
  return visual;
}

export function setCarSuspensionVisual(visual, tune) {
  if (tune.suspension === 'soft') {
    visual.suspGain = 0.72;
    visual.leanGain = 1.38;
  } else if (tune.suspension === 'stiff') {
    visual.suspGain = 1.45;
    visual.leanGain = 0.62;
  } else {
    visual.suspGain = 1.0;
    visual.leanGain = 1.0;
  }
}

const REST_Y = -RIDE_HEIGHT + WHEEL_RADIUS;

export function updateCarVisual(visual, v, env, dt, cameraMode) {
  const { root, bodyGroup, wheels } = visual;
  root.position.set(v.x, v.y, v.z);
  root.rotation.y = v.yaw;

  const track = env.track;
  const smp = env.track.samples[Math.max(0, Math.min(track.samples.length - 1, Math.round(v.s)))] || track.samples[0];
  const fwdX = Math.sin(v.yaw);
  const fwdZ = Math.cos(v.yaw);
  const rgtX = fwdZ;
  const rgtZ = -fwdX;

  // sample ground height under every wheel
  const raw = [0, 0, 0, 0];
  let contactCount = 0;
  for (let i = 0; i < 4; i++) {
    const wd = wheels[i];
    const dx = rgtX * wd.x + fwdX * wd.z;
    const dz = rgtZ * wd.x + fwdZ * wd.z;
    const dsW = dx * smp.tx + dz * smp.tz;
    const ddW = dx * smp.rx + dz * smp.rz;
    const g = env.groundAt(v.s + dsW, v.d + ddW, true);
    let y = g + WHEEL_RADIUS - v.y;
    if (v.grounded && y > REST_Y - 0.12 && y < REST_Y + 0.2) {
      contactCount++;
      y = Math.max(REST_Y - 0.11, Math.min(REST_Y + 0.18, y));
      // suspension travel is the inverse of wheel height
      raw[i] = y;
      wd.y = y;
    } else {
      raw[i] = REST_Y - 0.1;
      wd.y = REST_Y - 0.11 - (wd.z > 0 ? 0.025 : -0.01);
    }
    wd.pivot.position.y += (wd.y - wd.pivot.position.y) * Math.min(1, dt * 28);
  }
  const allAir = (!v.grounded || contactCount === 0) && v.airFactor === 0;
  const frontAvg = (raw[0] + raw[1]) / 2 - REST_Y;
  const rearAvg = (raw[2] + raw[3]) / 2 - REST_Y;
  const leftAvg = (raw[0] + raw[2]) / 2 - REST_Y;
  const rightAvg = (raw[1] + raw[3]) / 2 - REST_Y;
  const compression = (raw[0] + raw[1] + raw[2] + raw[3]) / 4 - REST_Y;

  // base pose from the ground under the tyres
  let groundPitch = Math.atan2(frontAvg - rearAvg, 2.5);
  let groundRoll = Math.atan2(rightAvg - leftAvg, 1.66);
  if (allAir) {
    groundPitch = 0;
    groundRoll = 0;
  }
  // only apply part of the ground plane to the body, the rest is visual suspension
  const lean = visual.leanGain * (1 - 0.25 * (v.damage.suspension / 100));
  const pitchArm = 0.0026 * lean;
  const rollArm = 0.0038 * lean;
  const dynPitch = -Math.max(-0.058, Math.min(0.058, v.accLong * pitchArm));
  const dynRoll = Math.max(-0.085, Math.min(0.085, v.accLat * rollArm));
  let targetPitch = -groundPitch * visual.suspGain * 0.72 + dynPitch;
  let targetRoll = groundRoll * visual.suspGain * 0.72 + dynRoll;
  if (allAir) {
    targetPitch = Math.max(-0.09, Math.min(0.08, -v.vy * 0.012));
    targetRoll = 0;
  }
  // landing / collision kicks
  if (v.landingKick) {
    const k = Math.min(1.1, v.landingKick * 0.065);
    visual.heaveVel -= k * 1.5;
    visual.pitchVel += k * 0.45;
    v.landingKick = 0;
  }
  if (v.rollKick) {
    visual.rollVel += v.rollKick * 1.9;
    v.rollKick = 0;
  }
  targetPitch = Math.max(-0.14, Math.min(0.14, targetPitch));
  targetRoll = Math.max(-0.15, Math.min(0.15, targetRoll));
  // spring-damper for body inertia (so weight transfer visibly overshoots and settles)
  const kP = 95 * visual.suspGain;
  const dP = 13.5 * Math.sqrt(visual.suspGain);
  visual.pitchVel += ((targetPitch - visual.pitch) * kP - visual.pitchVel * dP) * dt;
  visual.pitch += visual.pitchVel * dt;
  const kR = 115 * visual.suspGain;
  const dR = 13.5 * Math.sqrt(visual.suspGain);
  visual.rollVel += ((targetRoll - visual.roll) * kR - visual.rollVel * dR) * dt;
  visual.roll += visual.rollVel * dt;
  // heave: body compresses over the wheels and rebounds
  const heaveTarget = allAir ? 0.035 : Math.max(-0.075, Math.min(0.075, compression * 0.38));
  const kH = 150 * visual.suspGain;
  const dH = 12.5 * Math.sqrt(visual.suspGain);
  visual.heaveVel += ((heaveTarget - visual.heave) * kH - visual.heaveVel * dH) * dt;
  visual.heave += visual.heaveVel * dt;
  visual.heave = Math.max(-0.14, Math.min(0.11, visual.heave));

  bodyGroup.position.y = visual.heave;
  bodyGroup.rotation.x = visual.pitch;
  bodyGroup.rotation.z = visual.roll;

  // wheels: spin, steer, handbrake lock
  const rolling = v.grounded && !allAir;
  for (let i = 0; i < 4; i++) {
    const wd = wheels[i];
    if (wd.front) wd.pivot.rotation.y = v.steerAngle; // positive steer angle points the wheels to the car's right
    const rearLocked = !wd.front && v.handbrake > 0.2;
    const driveSpin = v.wheelspin > 0.03 && env.car.drivetrainKey !== 'fwd' ? 16 * v.wheelspin : 0;
    if (rolling && !rearLocked) wd.spin += ((v.vz / WHEEL_RADIUS) + (rearLocked ? 0 : driveSpin)) * dt;
    wd.mesh.rotation.x = wd.spin;
  }

  // cockpit steering wheel
  if (visual.swGroup) visual.swGroup.rotation.z = -v.steer * 2.3;
  if (visual.cockpitGroup) visual.cockpitGroup.visible = cameraMode === 'hood';
  visual.glassMat.opacity = cameraMode === 'hood' ? 0.16 : 0.86;

  // blob shadow follows the road surface
  const gUnder = env.groundAt(v.s, v.d, false);
  const hAbove = Math.max(0, v.y - RIDE_HEIGHT - gUnder);
  visual.shadow.position.set(v.x, gUnder + 0.045, v.z);
  visual.shadow.rotation.z = v.yaw;
  const ss = 1 + hAbove * 0.12;
  visual.shadow.scale.set(1.08 * ss, 2.25 * ss, 1);
  visual.shadow.material.opacity = 0.38 * Math.max(0.18, 1 - hAbove * 0.28);
}
