// Ridgeline Rally — one chunky low-poly rally car built from a handful of boxes.
import * as THREE from '../assets/vendor/three.module.min.js';

const WHEEL_RADIUS = 0.38;

function mat(color) {
  return new THREE.MeshLambertMaterial({ color });
}
function flatMat(color) {
  return new THREE.MeshBasicMaterial({ color });
}
function box(parent, w, h, d, x, y, z, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function makeWheel(materials) {
  const wheel = new THREE.Group();
  const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.3, 10);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, materials.tire);
  wheel.add(tire);
  const hubGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.32, 6);
  hubGeo.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(hubGeo, materials.hub));
  return wheel;
}

export function buildCar() {
  const materials = {
    body: mat(0xd93b2f),
    cream: mat(0xf2e8d0),
    dark: mat(0x1b222a),
    glass: mat(0x18344c),
    tire: mat(0x14171b),
    hub: mat(0xd8cfbb),
    light: flatMat(0xfff2a6),
    tail: flatMat(0xff4636),
  };

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // main shell
  box(body, 1.84, 0.5, 3.95, 0, 0.62, 0, materials.body);
  box(body, 1.9, 0.24, 0.26, 0, 0.44, 2.0, materials.dark);
  box(body, 1.9, 0.24, 0.26, 0, 0.44, -2.0, materials.dark);
  // hood + cabin
  box(body, 1.72, 0.16, 1.3, 0, 0.92, 1.27, materials.body).rotation.x = -0.045;
  box(body, 1.54, 0.42, 1.78, 0, 1.12, -0.32, materials.glass);
  box(body, 1.6, 0.14, 1.54, 0, 1.38, -0.36, materials.body);
  // racing stripes
  box(body, 0.16, 0.02, 1.18, 0.24, 1.02, 1.25, materials.cream).rotation.x = -0.045;
  box(body, 0.16, 0.02, 1.18, -0.24, 1.02, 1.25, materials.cream).rotation.x = -0.045;
  box(body, 0.16, 0.02, 1.46, 0.24, 1.455, -0.36, materials.cream);
  box(body, 0.16, 0.02, 1.46, -0.24, 1.455, -0.36, materials.cream);
  // side number boards
  box(body, 0.03, 0.32, 0.56, 0.93, 0.78, -0.05, materials.cream);
  box(body, 0.03, 0.32, 0.56, -0.93, 0.78, -0.05, materials.cream);
  // rear wing
  box(body, 0.08, 0.32, 0.12, 0.62, 1.14, -1.8, materials.dark);
  box(body, 0.08, 0.32, 0.12, -0.62, 1.14, -1.8, materials.dark);
  box(body, 1.82, 0.08, 0.44, 0, 1.34, -1.86, materials.dark);
  // lights
  box(body, 0.4, 0.16, 0.05, 0.56, 0.82, 1.985, materials.light);
  box(body, 0.4, 0.16, 0.05, -0.56, 0.82, 1.985, materials.light);
  box(body, 0.42, 0.14, 0.05, 0.58, 0.82, -1.985, materials.tail);
  box(body, 0.42, 0.14, 0.05, -0.58, 0.82, -1.985, materials.tail);

  // wheels (front pair sits in steering pivots)
  const wheels = [];
  const frontPivots = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.95, WHEEL_RADIUS, 1.26);
    const wheel = makeWheel(materials);
    pivot.add(wheel);
    root.add(pivot);
    frontPivots.push(pivot);
    wheels.push(wheel);

    const rear = makeWheel(materials);
    rear.position.set(sx * 0.95, WHEEL_RADIUS, -1.3);
    root.add(rear);
    wheels.push(rear);
  }

  return { root, body, wheels, frontPivots, wheelRadius: WHEEL_RADIUS };
}
