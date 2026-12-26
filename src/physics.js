// Ridgeline Rally — arcade rally physics: progressive steering, weight transfer,
// body roll, understeer/oversteer, handbrake, surface grip, floaty jumps,
// suspension bounce, tree collisions, damage and recoverable off-road slowdown.

import {
  clamp, wrapAngle, groundYAt, locate, sampleAt, ROAD_HALF, JUMP_MIN_SPEED,
} from './track.js';
import { getCarSpec, DEFAULT_CAR_ID } from './cars.js';

export const MAX_SPEED = 33; // m/s used for camera/audio scaling (~119 km/h)
export const MAX_SPEED_KMH = MAX_SPEED * 3.6;

const REVERSE_SPEED = 7.0;
const REVERSE_ACCEL = 6.0;
const GRAVITY_AIR = 13.5;
const SURF_G = { gravel: 1.0, dirt: 0.88, rough: 0.77, grass: 0.56 };

function emptyVehicle(spec) {
  return {
    x: 0, z: 0, y: 0, yaw: 0, vx: 0, vz: 0, vy: 0,
    steer: 0, yawRate: 0,
    grounded: true, airTime: 0,
    idx: 0, s: 0, d: 0, offroad: false, offDepth: 0, surface: 'gravel',
    speed: 0, speedKmh: 0, vf: 0, vr: 0,
    topSpeedKmh: 0, finished: false,
    jumpCount: 0, landCount: 0,
    damage: 0, hitCooldown: 0,
    pitch: 0, pitchVel: 0, roll: 0, rollVel: 0, susp: 0, suspVel: 0,
    carId: spec.id, spec,
    handbrake: false, sliding: false, understeer: 0, lastAccel: 0,
  };
}

export function placeVehicle(v, track, s) {
  const sc = clamp(s, 0, Math.max(0, track.length - 1));
  const p = sampleAt(track, sc);
  v.x = p.x; v.z = p.z; v.y = groundYAt(track, sc, 0);
  v.yaw = p.yaw;
  v.vx = 0; v.vz = 0; v.vy = 0;
  v.steer = 0; v.yawRate = 0;
  v.grounded = true; v.airTime = 0;
  v.idx = clamp(Math.round(sc / track.step), 0, track.samples.length - 1);
  v.s = sc; v.d = 0; v.offroad = false; v.offDepth = 0;
  v.speed = 0; v.speedKmh = 0; v.vf = 0; v.vr = 0;
  v.finished = false;
  v.hitCooldown = 0; v.handbrake = false; v.sliding = false; v.understeer = 0;
  v.pitch = 0; v.pitchVel = 0; v.roll = 0; v.rollVel = 0; v.susp = 0; v.suspVel = 0;
}

export function createVehicle(track, carId = DEFAULT_CAR_ID) {
  const spec = getCarSpec(carId);
  const v = emptyVehicle(spec);
  placeVehicle(v, track, track.startS);
  return v;
}

export function resetVehicle(v, track) {
  placeVehicle(v, track, track.startS);
  v.topSpeedKmh = 0;
  v.jumpCount = 0;
  v.landCount = 0;
  v.damage = 0;
}

function collideTrees(v, track, events) {
  if (!track.treeGrid || !track.trees) return;
  const cx = Math.floor(v.x / 8), cz = Math.floor(v.z / 8);
  let touched = false;
  for (let gx = cx - 1; gx <= cx + 1; gx++) {
    for (let gz = cz - 1; gz <= cz + 1; gz++) {
      const cell = track.treeGrid.get(gx + ',' + gz);
      if (!cell) continue;
      for (const ti of cell) {
        const t = track.trees[ti];
        let dx = v.x - t.x, dz = v.z - t.z;
        let dist = Math.hypot(dx, dz);
        const minDist = 1.18 + t.r;
        if (dist >= minDist) continue;
        if (dist < 1e-4) { dx = 1; dz = 0; dist = 1; }
        const nx = dx / dist, nz = dz / dist;
        const overlap = minDist - dist;
        v.x += nx * overlap;
        v.z += nz * overlap;
        const vn = v.vx * nx + v.vz * nz;
        if (vn < -0.4) {
          const impact = -vn;
          const tx = -nz, tz = nx;
          const vt = v.vx * tx + v.vz * tz;
          const bounce = impact * 0.36;
          const keep = clamp(0.52 - impact * 0.012, 0.26, 0.52);
          v.vx = nx * bounce + tx * vt * keep;
          v.vz = nz * bounce + tz * vt * keep;
          if (v.hitCooldown <= 0) {
            v.damage = clamp(v.damage + clamp(4 + impact * 1.9, 4, 26), 0, 100);
            v.hitCooldown = 0.35;
            events.push({ type: 'tree', impact, x: t.x, z: t.z });
            v.pitchVel -= 1.2;
            v.rollVel += (vt >= 0 ? 1 : -1) * 1.4;
            v.suspVel -= 1.0;
          }
          v.vf = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
          v.vr = v.vx * Math.cos(v.yaw) - v.vz * Math.sin(v.yaw);
        }
        v.grounded = v.grounded || v.y <= groundYAt(track, v.s, v.d) + 0.2;
        touched = true;
      }
    }
  }
  if (touched) v.speed = Math.hypot(v.vx, v.vz);
}

export function stepVehicle(v, input, dt, track) {
  const events = [];
  const spec = v.spec || getCarSpec(v.carId);
  const throttle = clamp(input.throttle || 0, 0, 1);
  const brake = clamp(input.brake || 0, 0, 1);
  const handbrake = input.handbrake ? 1 : 0;
  const steerTarget = clamp(input.steer || 0, -1, 1);
  v.handbrake = handbrake > 0.2;

  // progressive steering: builds up smoothly and returns a little quicker
  const steerRate = Math.abs(steerTarget) > Math.abs(v.steer) ? 3.4 : 6.4;
  const maxDelta = steerRate * dt;
  v.steer += clamp(steerTarget - v.steer, -maxDelta, maxDelta);
  if (v.hitCooldown > 0) v.hitCooldown = Math.max(0, v.hitCooldown - dt);

  const prevVf = v.vf || 0;
  let longAccel = 0;
  let latAccel = 0;

  // current surface / road position from previous step
  const curSample = track.samples[v.idx] || track.samples[0];
  const curHalf = curSample.half ?? ROAD_HALF;
  const offDepth = Math.max(0, Math.abs(v.d || 0) - curHalf);
  const offroad = offDepth > 0.22;
  const surfName = offroad ? 'grass' : (curSample.surface || 'gravel');
  let surfGrip = SURF_G[surfName] ?? 1;
  if (offroad && offDepth < 1.2) surfGrip = (SURF_G[curSample.surface || 'gravel'] ?? 1) * (1 - (offDepth / 1.2) * 0.32);
  v.offroad = offroad;
  v.offDepth = offDepth;
  v.surface = surfName;
  const dmgFactor = 1 - v.damage * 0.0014;

  if (v.grounded) {
    let fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    let rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
    let vf = v.vx * fx + v.vz * fz;
    let vr = v.vx * rx + v.vz * rz;
    const speedAbs = Math.abs(vf);
    const topSpeed = spec.topSpeed * dmgFactor * (offroad ? 0.82 : 1);

    // throttle / brake-out-of-reverse
    if (throttle > 0.02) {
      if (vf < -0.2) vf = Math.min(0, vf + spec.brake * throttle * dt);
      else {
        const ratio = clamp(vf / topSpeed, 0, 1);
        let accel = spec.accel * spec.launch * dmgFactor * (offroad ? 0.72 : 1);
        accel *= 1 - 0.84 * ratio * ratio;
        vf += accel * throttle * dt;
      }
    }
    // brakes + reverse
    if (brake > 0.02) {
      if (vf > 0.3) vf = Math.max(0, vf - spec.brake * brake * dt * (offroad ? 0.75 : 1));
      else if (throttle < 0.1) vf = Math.max(-REVERSE_SPEED, vf - REVERSE_ACCEL * brake * dt);
    }
    // handbrake: locks rear and scrubs speed
    if (handbrake > 0.2 && Math.abs(vf) > 0.15) {
      const dec = 6.5 * handbrake * dt;
      if (Math.abs(vf) <= dec) vf = 0;
      else vf -= Math.sign(vf) * dec;
    }
    // coasting + surface rolling drag
    if (throttle <= 0.02 && brake <= 0.02) {
      const drag = (0.9 + Math.abs(vf) * 0.045) * dt;
      if (Math.abs(vf) <= drag) vf = 0;
      else vf -= Math.sign(vf) * drag;
    }
    const surfDrag = curSample.surface === 'rough' ? 0.22 : curSample.surface === 'dirt' ? 0.1 : 0.0;
    if (surfDrag > 0) vf *= Math.exp(-surfDrag * dt);
    // off-road: gradual, recoverable slowdown instead of any wall/reset
    if (offroad) {
      const grassDrag = Math.min(1.65, 0.42 + offDepth * 0.17);
      vf *= Math.exp(-grassDrag * dt);
    }
    if (vf > topSpeed) vf = topSpeed + (topSpeed - vf) * Math.exp(-dt * 4);
    if (vf < -REVERSE_SPEED) vf = -REVERSE_SPEED + (-REVERSE_SPEED - vf) * Math.exp(-dt * 4);

    // steering geometry
    const speedFactor = clamp(speedAbs / 3.6, 0, 1);
    const dir = vf >= -0.4 ? 1 : -1;
    const turn = spec.steer / (1 + speedAbs * 0.055);
    // +yaw curves toward world +X, which is screen-left from the chase camera;
    // positive steer input means "turn right", so yaw is negated.
    let yawDesired = -v.steer * turn * speedFactor * dir;

    // FWD pushes wide under power; others stay pointier
    if (throttle > 0.35 && Math.abs(v.steer) > 0.2 && speedAbs > 6) {
      yawDesired *= 1 - spec.powerUndersteer * throttle * Math.abs(v.steer) * 0.2;
    }
    // lift-off oversteer: nose tucks, rear steps out
    const lifting = throttle < 0.08 && brake < 0.08;
    if (lifting && Math.abs(v.steer) > 0.22 && speedAbs > 7) {
      yawDesired *= 1 + spec.liftOversteer * 0.24 * Math.abs(v.steer) * clamp((speedAbs - 7) / 14, 0, 1);
    }
    // handbrake rotates the car hard
    if (handbrake > 0.2 && speedAbs > 3) {
      yawDesired *= spec.handbrakeYaw;
      yawDesired += -v.steer * dir * handbrake * 0.55 * clamp(speedAbs / 12, 0, 1);
    }

    // lateral grip limit -> slight understeer when pushing too hard
    const gripBase = spec.grip * (offroad ? SURF_G.grass : surfGrip);
    const gripLatAccel = gripBase * 8.4;
    const maxYaw = gripLatAccel / Math.max(speedAbs, 4.5);
    const yawLimit = maxYaw * (handbrake > 0.2 ? 1.55 : 1.04);
    let understeer = 0;
    let yawRate = yawDesired;
    if (Math.abs(yawRate) > yawLimit) {
      understeer = clamp((Math.abs(yawRate) - yawLimit) / Math.max(yawLimit, 0.01), 0, 1);
      yawRate = Math.sign(yawRate) * yawLimit * (1 - 0.08 * understeer);
    }
    // gentle stability assist pulls nose toward travel direction
    if (speedAbs > 2 && handbrake < 0.2) {
      const beta = Math.atan2(vr, Math.max(vf, 1));
      const assist = spec.stability * clamp(speedAbs / 14, 0, 1);
      yawRate += clamp(beta * 0.55, -0.7, 0.7) * assist * 1.4;
    }
    if (understeer > 0.05) vf *= Math.exp(-0.3 * understeer * dt);
    const wvx = fx * vf + rx * vr;
    const wvz = fz * vf + rz * vr;
    v.yawRate = yawRate;
    v.yaw = wrapAngle(v.yaw + yawRate * dt);

    // rotate heading and leave some lateral velocity behind = the slide
    fx = Math.sin(v.yaw); fz = Math.cos(v.yaw);
    rx = Math.cos(v.yaw); rz = -Math.sin(v.yaw);
    let nvf = wvx * fx + wvz * fz;
    let nvr = wvx * rx + wvz * rz;

    let grip = gripBase;
    if (handbrake > 0.2) grip *= spec.handbrakeGrip;
    else {
      if (throttle > 0.45 && Math.abs(v.steer) > 0.25 && speedAbs > 6) {
        grip *= 1 - spec.powerOversteer * 0.32 * throttle;
      }
      if (lifting && Math.abs(v.steer) > 0.22 && speedAbs > 8) {
        grip *= 1 - spec.liftOversteer * 0.26 * Math.abs(v.steer);
      }
      if (brake > 0.45) grip *= 1.1;
    }
    if (offroad) grip *= 0.86;
    let nbeta = Math.abs(nvf) > 2 ? Math.atan2(nvr, Math.abs(nvf)) : 0;
    let gripAfter = grip;
    const betaLimit = handbrake > 0.2 ? 0.62 : 0.46;
    if (Math.abs(nbeta) > betaLimit) {
      gripAfter += 4.8 * clamp((Math.abs(nbeta) - betaLimit) / 0.42, 0, 1);
    }
    nvr *= Math.exp(-gripAfter * dt);
    v.vx = fx * nvf + rx * nvr;
    v.vz = fz * nvf + rz * nvr;
    v.vy = 0;
    v.x += v.vx * dt;
    v.z += v.vz * dt;
    v.vf = nvf;
    v.vr = nvr;
    v.understeer = understeer;
    v.sliding = Math.abs(nvr) > 2.4;

    longAccel = clamp((nvf - prevVf) / Math.max(dt, 1e-4), -26, 16);
    latAccel = yawRate * nvf;
  } else {
    v.airTime += dt;
    v.vy -= GRAVITY_AIR * dt;
    v.yaw = wrapAngle(v.yaw + v.steer * 0.32 * dt);
    const airDrag = Math.exp(-0.035 * dt);
    v.vx *= airDrag; v.vz *= airDrag;
    v.x += v.vx * dt;
    v.z += v.vz * dt;
    v.y += v.vy * dt;
    v.sliding = false;
    v.understeer = 0;
  }

  // locate on route + tree collisions (there are no outside walls)
  const prevS = v.s;
  let loc = locate(track, v.x, v.z, v.idx);
  v.idx = loc.idx; v.s = loc.s; v.d = loc.d;
  collideTrees(v, track, events);
  loc = locate(track, v.x, v.z, v.idx);
  v.idx = loc.idx; v.s = loc.s; v.d = loc.d;
  const locSample = track.samples[loc.idx] || track.samples[0];
  const locHalf = locSample.half ?? ROAD_HALF;
  v.offDepth = Math.max(0, Math.abs(loc.d) - locHalf);
  v.offroad = v.offDepth > 0.22;
  v.surface = v.offroad ? 'grass' : (locSample.surface || 'gravel');

  // body attitude: weight transfer pitch, cornering roll, suspension spring
  const pitchTarget = v.grounded
    ? clamp(-longAccel * 0.0075, -0.085, 0.105)
    : clamp(-v.vy * 0.016, -0.11, 0.1);
  const rollTarget = v.grounded
    ? clamp(latAccel * 0.0072 + v.steer * clamp(Math.abs(v.vf) / spec.topSpeed, 0, 1) * 0.055, -0.19, 0.19)
    : 0;
  const K = 58, C = 8.5;
  v.pitchVel += ((pitchTarget - v.pitch) * K - v.pitchVel * C) * dt;
  v.pitch = clamp(v.pitch + v.pitchVel * dt, -0.16, 0.16);
  v.rollVel += ((rollTarget - v.roll) * K - v.rollVel * C) * dt;
  v.roll = clamp(v.roll + v.rollVel * dt, -0.24, 0.24);
  v.suspVel += (-v.susp * 92 - v.suspVel * 8.2) * dt;
  v.susp = clamp(v.susp + v.suspVel * dt, -0.24, 0.16);
  v.lastAccel = longAccel;

  // vertical: follow ground, launch off jumps, float, land with suspension bounce
  const gy = groundYAt(track, loc.s, loc.d);
  if (v.grounded) {
    let launched = false;
    const p = track.samples[loc.idx];
    const along = v.vx * p.tx + v.vz * p.tz;
    for (const jump of track.jumps || []) {
      if (prevS < jump.s && loc.s >= jump.s && along > JUMP_MIN_SPEED) {
        v.grounded = false;
        v.airTime = 0;
        v.y = Math.max(gy, jump.crestY);
        v.vy = 4.1 + Math.min(along, spec.topSpeed) * 0.135;
        v.jumpCount++;
        v.suspVel += 0.9;
        events.push({ type: 'jump' });
        launched = true;
        break;
      }
    }
    if (!launched) {
      v.y = gy;
      v.vy = 0;
    }
  } else if (v.y <= gy) {
    const impact = Math.max(0, -v.vy);
    v.y = gy;
    v.vy = 0;
    v.grounded = true;
    v.airTime = 0;
    v.landCount++;
    v.suspVel -= Math.min(3.2, 0.55 + impact * 0.34);
    v.pitchVel -= 0.5;
    if (impact > 3) {
      const scrub = clamp(1 - (impact - 3) * 0.012, 0.82, 1);
      v.vx *= scrub; v.vz *= scrub;
    }
    events.push({ type: 'land', impact });
  }

  v.speed = Math.hypot(v.vx, v.vz);
  v.speedKmh = v.speed * 3.6;
  if (v.speedKmh > v.topSpeedKmh) v.topSpeedKmh = v.speedKmh;
  if (!v.finished && v.s >= track.finishS) {
    v.finished = true;
    events.push({ type: 'finish' });
  }
  return events;
}
