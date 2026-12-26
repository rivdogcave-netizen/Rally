// Ridgeline Rally — three chunky low-poly rally cars built from boxes.
import * as THREE from '../assets/vendor/three.module.min.js';
import { getCarSpec } from './cars.js';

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
function makeWheel(materials, width = 0.3) {
  const wheel = new THREE.Group();
  const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, width, 10);
  tireGeo.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(tireGeo, materials.tire));
  const hubGeo = new THREE.CylinderGeometry(0.17, 0.17, width + 0.02, 6);
  hubGeo.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(hubGeo, materials.hub));
  return wheel;
}

export function buildCar(carId) {
  const spec = getCarSpec(carId);
  const c = spec.colors;
  const materials = {
    body: mat(c.body),
    stripe: mat(c.stripe),
    roof: mat(c.roof ?? c.stripe),
    dark: mat(0x1b222a),
    glass: mat(0x18344c),
    tire: mat(0x14171b),
    hub: mat(c.rim ?? 0xd8cfbb),
    light: flatMat(0xfff2a6),
    tail: flatMat(0xff4636),
  };
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const style = spec.bodyStyle;
  const hatch = style === 'hatch';
  const sedan = style === 'sedan';
  const rearZ = hatch ? -1.55 : -1.95;

  // main shell + bumpers
  box(body, 1.84, 0.5, hatch ? 3.35 : 3.95, 0, 0.62, hatch ? 0.15 : 0, materials.body);
  box(body, 1.92, 0.24, 0.28, 0, 0.44, hatch ? 1.85 : 2.0, materials.dark);
  box(body, 1.92, 0.24, 0.28, 0, 0.44, rearZ - 0.05, materials.dark);
  // hood + cabin
  box(body, 1.72, 0.16, 1.3, 0, 0.92, 1.27, materials.body).rotation.x = -0.045;
  if (hatch) {
    box(body, 1.58, 0.5, 2.0, 0, 1.14, -0.28, materials.glass);
    box(body, 1.64, 0.15, 1.95, 0, 1.43, -0.3, materials.roof);
    box(body, 1.66, 0.12, 0.38, 0, 1.36, -1.42, materials.roof);
  } else {
    box(body, 1.54, 0.42, 1.78, 0, 1.12, -0.32, materials.glass);
    box(body, 1.6, 0.14, 1.54, 0, 1.38, -0.36, sedan ? materials.roof : materials.body);
  }
  // racing stripes
  for (const sx of [-0.24, 0.24]) {
    box(body, 0.16, 0.02, 1.18, sx, 1.02, 1.25, materials.stripe).rotation.x = -0.045;
    box(body, 0.16, 0.02, hatch ? 1.55 : 1.46, sx, hatch ? 1.51 : 1.455, hatch ? -0.3 : -0.36, materials.stripe);
  }
  // side number boards
  box(body, 0.03, 0.32, 0.56, 0.94, 0.78, 0.0, materials.stripe);
  box(body, 0.03, 0.32, 0.56, -0.94, 0.78, 0.0, materials.stripe);
  // flared arches
  for (const sx of [-1, 1]) {
    for (const wz of [1.26, -1.3]) {
      box(body, 0.1, 0.24, 0.92, sx * 0.98, 0.62, wz, materials.dark);
    }
  }
  if (hatch) {
    // roof spoiler + roof scoop
    box(body, 1.5, 0.08, 0.34, 0, 1.5, -1.42, materials.dark);
    box(body, 0.4, 0.12, 0.3, 0, 1.54, 0.15, materials.dark);
  } else {
    // rear wing
    const wingTall = sedan ? 1.36 : 1.18;
    box(body, 1.86, 0.08, sedan ? 0.5 : 0.44, 0, wingTall, hatch ? -1.5 : -1.86, materials.dark);
    for (const sx of [-0.62, 0.62]) {
      box(body, 0.08, wingTall - 0.98, 0.12, sx, (wingTall + 0.98) / 2, -1.8, materials.dark);
    }
    if (!sedan) box(body, 0.38, 0.1, 0.3, 0, 1.0, 0.95, materials.dark);
  }
  // lights
  box(body, 0.4, 0.16, 0.05, 0.56, 0.82, hatch ? 1.84 : 1.985, materials.light);
  box(body, 0.4, 0.16, 0.05, -0.56, 0.82, hatch ? 1.84 : 1.985, materials.light);
  box(body, 0.42, 0.14, 0.05, 0.58, 0.82, rearZ - 0.08, materials.tail);
  box(body, 0.42, 0.14, 0.05, -0.58, 0.82, rearZ - 0.08, materials.tail);
  if (sedan) {
    // extra rally lamps
    for (const sx of [-0.34, 0, 0.34]) box(body, 0.22, 0.2, 0.08, sx, 0.9, 2.02, materials.light);
  }

  // wheels (front pair sits in steering pivots)
  const wheels = [];
  const frontPivots = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.95, WHEEL_RADIUS, 1.26);
    const wheel = makeWheel(materials, sedan ? 0.34 : 0.3);
    pivot.add(wheel);
    root.add(pivot);
    frontPivots.push(pivot);
    wheels.push(wheel);
    const rear = makeWheel(materials, sedan ? 0.34 : 0.3);
    rear.position.set(sx * 0.95, WHEEL_RADIUS, -1.3);
    root.add(rear);
    wheels.push(rear);
  }
  return { root, body, wheels, frontPivots, wheelRadius: WHEEL_RADIUS, spec };
}
