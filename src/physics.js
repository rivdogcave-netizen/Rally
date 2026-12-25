// Ridgeline Rally — simple arcade-leaning gravel physics.
// Easy to control on touch: quick but smoothed steering, forgiving slide assist,
// soft roadside limits, a jump trigger on crests, and no damage or realistic tyre model.

import {
  clamp, wrapAngle, groundYAt, locate, sampleAt,
  ROAD_HALF, JUMP_MIN_SPEED,
} from './track.js';

export const MAX_SPEED = 32; // m/s (~115 km/h)
export const MAX_SPEED_KMH = MAX_SPEED * 3.6;

const ACCEL = 11.0;
const BRAKE = 17.0;
const REVERSE_SPEED = 7.0;
const REVERSE_ACCEL = 6.0;
const GRAVITY = 16.0;
const TURN_RATE = 2.6;
const TURN_TAPER = 0.075;
const GRIP = 3.5;
const POWER_GRIP = 2.3;

function emptyVehicle() {
  return {
    x: 0, z: 0, y: 0, yaw: 0,
    vx: 0, vz: 0, vy: 0,
    steer: 0, yawRate: 0,
    grounded: true, airTime: 0,
    idx: 0, s: 0, d: 0, offroad: false,
    speed: 0, speedKmh: 0, vf: 0, vr: 0,
    topSpeedKmh: 0, finished: false,
    jumpCount: 0, landCount: 0,
  };
}

export function placeVehicle(v, track, s) {
  const sc = clamp(s, 0, track.length - 1);
  const p = sampleAt(track, sc);
  v.x = p.x;
  v.z = p.z;
  v.y = groundYAt(track, sc, 0);
  v.yaw = p.yaw;
  v.vx = 0; v.vz = 0; v.vy = 0;
  v.steer = 0; v.yawRate = 0;
  v.grounded = true; v.airTime = 0;
  v.idx = clamp(Math.round(sc / track.step), 0, track.samples.length - 1);
  v.s = sc; v.d = 0; v.offroad = false;
  v.speed = 0; v.speedKmh = 0; v.vf = 0; v.vr = 0;
  v.finished = false;
}

export function createVehicle(track) {
  const v = emptyVehicle();
  placeVehicle(v, track, track.startS);
  return v;
}

export function resetVehicle(v, track) {
  placeVehicle(v, track, track.startS);
  v.topSpeedKmh = 0;
  v.jumpCount = 0;
  v.landCount = 0;
}

export function stepVehicle(v, input, dt, track) {
  const events = [];
  const throttle = clamp(input.throttle || 0, 0, 1);
  const brake = clamp(input.brake || 0, 0, 1);
  const steerTarget = clamp(input.steer || 0, -1, 1);
  const steerRate = Math.abs(steerTarget) > Math.abs(v.steer) ? 5.5 : 9.0;
  const maxDelta = steerRate * dt;
  v.steer += clamp(steerTarget - v.steer, -maxDelta, maxDelta);

  if (v.grounded) {
    let fx = Math.sin(v.yaw);
    let fz = Math.cos(v.yaw);
    let rx = Math.cos(v.yaw);
    let rz = -Math.sin(v.yaw);
    let vf = v.vx * fx + v.vz * fz;
    let vr = v.vx * rx + v.vz * rz;

    // Throttle (brakes out of reverse first)
    if (throttle > 0.02) {
      if (vf < -0.2) {
        vf = Math.min(0, vf + BRAKE * throttle * dt);
      } else {
        const ratio = clamp(vf / MAX_SPEED, 0, 1);
        vf += ACCEL * throttle * (1 - 0.82 * ratio * ratio) * dt;
      }
    }
    // Brake, then reverse when held at a standstill
    if (brake > 0.02) {
      if (vf > 0.3) vf = Math.max(0, vf - BRAKE * brake * dt);
      else if (throttle < 0.1) vf = Math.max(-REVERSE_SPEED, vf - REVERSE_ACCEL * brake * dt);
    }
    // Coasting drag
    if (throttle <= 0.02 && brake <= 0.02) {
      const drag = (1.2 + Math.abs(vf) * 0.05) * dt;
      if (Math.abs(vf) <= drag) vf = 0;
      else vf -= Math.sign(vf) * drag;
    }
    // Loose shoulder scrubs speed
    if (v.offroad) vf *= Math.exp(-0.9 * dt);
    // Soft speed limits
    if (vf > MAX_SPEED) vf = MAX_SPEED + (MAX_SPEED - vf) * Math.exp(-dt * 4);
    if (vf < -REVERSE_SPEED) vf = -REVERSE_SPEED + (-REVERSE_SPEED - vf) * Math.exp(-dt * 4);

    // Lateral grip; a little looser on power for easy gravel slides
    let grip = GRIP;
    if (throttle > 0.45 && Math.abs(v.steer) > 0.35 && Math.abs(vf) > 7) grip = POWER_GRIP;
    if (brake > 0.45) grip = 5.2;
    vr *= Math.exp(-grip * dt);

    const wvx = fx * vf + rx * vr;
    const wvz = fz * vf + rz * vr;

    // Steering: strong enough for low-speed corners, calmer at top speed
    const speedAbs = Math.abs(vf);
    const speedFactor = clamp(speedAbs / 4.5, 0, 1);
    const dir = vf >= -0.4 ? 1 : -1;
    const turn = TURN_RATE / (1 + speedAbs * TURN_TAPER);
    let yawRate = v.steer * turn * speedFactor * dir;
    // Gentle stability assist turns the nose back toward the direction of travel
    const beta = vf > 2 ? Math.atan2(vr, vf) : 0;
    yawRate += clamp(beta * 0.5, -0.7, 0.7) * clamp(speedAbs / 12, 0, 1);
    v.yawRate = yawRate;
    v.yaw = wrapAngle(v.yaw + yawRate * dt);

    // New heading leaves some lateral velocity behind — that is the slide.
    fx = Math.sin(v.yaw); fz = Math.cos(v.yaw);
    rx = Math.cos(v.yaw); rz = -Math.sin(v.yaw);
    const nvf = wvx * fx + wvz * fz;
    let nvr = wvx * rx + wvz * rz;
    const nbeta = Math.abs(nvf) > 2 ? Math.atan2(nvr, Math.abs(nvf)) : 0;
    let gripAfter = grip;
    if (Math.abs(nbeta) > 0.52) gripAfter += 4.2 * clamp((Math.abs(nbeta) - 0.52) / 0.45, 0, 1);
    nvr *= Math.exp(-gripAfter * dt);

    v.vx = fx * nvf + rx * nvr;
    v.vz = fz * nvf + rz * nvr;
    v.vf = nvf;
    v.vr = nvr;
    v.vy = 0;
    v.x += v.vx * dt;
    v.z += v.vz * dt;
  } else {
    v.airTime += dt;
    v.vy -= GRAVITY * dt;
    v.yaw = wrapAngle(v.yaw + v.steer * 0.35 * dt);
    const airDrag = Math.exp(-0.04 * dt);
    v.vx *= airDrag;
    v.vz *= airDrag;
    v.x += v.vx * dt;
    v.z += v.vz * dt;
    v.y += v.vy * dt;
  }

  // Track position + soft roadside walls (guide the car back, never trap it)
  let loc = locate(track, v.x, v.z, v.idx);
  if (Math.abs(loc.d) > track.limit) {
    const side = Math.sign(loc.d) || 1;
    const over = Math.abs(loc.d) - track.limit;
    const p = track.samples[loc.idx];
    v.x -= p.rx * side * over;
    v.z -= p.rz * side * over;
    const outward = (v.vx * p.rx + v.vz * p.rz) * side;
    if (outward > 0) {
      v.vx -= p.rx * side * outward * 1.15;
      v.vz -= p.rz * side * outward * 1.15;
      if (outward > 2.5) {
        const scrub = clamp(1 - outward * 0.075, 0.5, 0.9);
        v.vx *= scrub;
        v.vz *= scrub;
        events.push({ type: 'wall', impact: outward });
      }
    }
    loc = locate(track, v.x, v.z, loc.idx);
  }
  const prevS = v.s;
  v.idx = loc.idx;
  v.s = loc.s;
  v.d = loc.d;
  v.offroad = Math.abs(loc.d) > ROAD_HALF + 0.15;

  // Vertical motion: follow the ground, launch off crest jumps, land smoothly.
  const gy = groundYAt(track, loc.s, loc.d);
  if (v.grounded) {
    let launched = false;
    const p = track.samples[loc.idx];
    const along = v.vx * p.tx + v.vz * p.tz;
    for (const jump of track.jumps) {
      if (prevS < jump.s && loc.s >= jump.s && along > JUMP_MIN_SPEED) {
        v.grounded = false;
        v.airTime = 0;
        v.y = jump.crestY;
        v.vy = 4.3 + Math.min(along, MAX_SPEED) * 0.13;
        v.jumpCount++;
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
