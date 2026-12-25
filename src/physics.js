// Ridgeline Rally — vehicle dynamics.
// 70% realistic: load transfer, slip-angle tyre model (simplified Pacejka), combined slip,
// surface-dependent grip, drivetrain layout, auto gearbox, ballistic crests/landings.
// 30% arcade: smoothed steering, a gentle stability assist above ~11 degrees of body slip,
// and collisions that push the car back onto the road instead of ending the stage.

import { MAX_LATERAL, HALF_WIDTH, WEATHER_GRIP, sampleAt } from './track.js';

export const GRAVITY = 9.81;
export const RIDE_HEIGHT = 0.62;
export const WHEEL_RADIUS = 0.36;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
const approach = (cur, target, maxDelta) => cur + clamp(target - cur, -maxDelta, maxDelta);

// Piecewise torque curve, x = rpm / redline
const TORQUE_X = [0, 0.14, 0.32, 0.52, 0.72, 0.88, 1.0];
const TORQUE_Y = [0.62, 0.8, 0.93, 1.0, 0.98, 0.9, 0.76];
function torqueCurve(x) {
  x = clamp(x, 0, 1);
  for (let i = 1; i < TORQUE_X.length; i++) {
    if (x <= TORQUE_X[i]) {
      const t = (x - TORQUE_X[i - 1]) / (TORQUE_X[i] - TORQUE_X[i - 1]);
      return TORQUE_Y[i - 1] + (TORQUE_Y[i] - TORQUE_Y[i - 1]) * t;
    }
  }
  return TORQUE_Y[TORQUE_Y.length - 1];
}

// Simplified magic-formula lateral tyre curve. Returns normalised force in [-1, 1].
export function tyreCurve(alpha, B, C = 1.46, E = 0.26) {
  const x = B * alpha;
  const inner = x - E * (x - Math.atan(x));
  return Math.sin(C * Math.atan(inner));
}

const CRR = {
  tarmac: 0.014,
  gravel: 0.024,
  dirt: 0.028,
  snow: 0.03,
  mud: 0.05,
  verge: 0.044,
};

export function createVehicle(env, car) {
  const startS = 4.0;
  const smp = sampleAt(env.track, startS);
  const ground = env.groundAt(startS, 0, false);
  const v = {
    x: smp.x,
    z: smp.z,
    y: ground + RIDE_HEIGHT,
    yaw: smp.yaw,
    vx: 0,
    vz: 0,
    vy: 0,
    yawRate: 0,
    grounded: true,
    airTime: 0,
    steer: 0,
    throttle: 0,
    brake: 0,
    handbrake: 0,
    gear: 1,
    gearDisplay: 1,
    rpm: car.idle,
    shiftTimer: 0,
    isReverse: false,
    reverseHold: 0,
    idx: Math.round(startS),
    s: startS,
    d: 0,
    lastAx: 0,
    accLong: 0,
    accLat: 0,
    speed: 0,
    speedKmh: 0,
    speedForward: 0,
    slipAngleF: 0,
    slipAngleR: 0,
    beta: 0,
    wheelspin: 0,
    locked: 0,
    maxSteerAngle: 0.5,
    steerAngle: 0,
    surface: env.surfaceAt(startS, 0),
    surfaceName: 'GRAVEL',
    offroad: false,
    onMud: false,
    damage: { engine: 0, suspension: 0, tyres: 0 },
    events: [],
    // stats
    maxSpeedKmh: 0,
    topSpeedKmh: 0,
    distance: 0,
    offroadTime: 0,
    offroadEvents: 0,
    barrierHits: 0,
    landingKick: 0,
    rollKick: 0,
    throttleOut: 0,
    finished: false,
    wrongWay: false,
    airFactor: 0,
  };
  return v;
}

export function resetVehicleToTrack(v, env, { penalty = false, keepDamage = true } = {}) {
  // Put the car back on the road at its current (or slightly earlier) position.
  let s = clamp(v.s - 2, 6, env.track.length - 12);
  if (!v.finished) {
    // if the car is pointing backwards, restart from a few metres earlier where it can line up
    s = clamp(s, 6, env.track.length - 12);
  }
  const smp = sampleAt(env.track, s);
  const ground = env.groundAt(s, 0, false);
  v.x = smp.x;
  v.z = smp.z;
  v.y = ground + RIDE_HEIGHT;
  v.yaw = smp.yaw;
  v.vx = 0;
  v.vz = 0;
  v.vy = 0;
  v.yawRate = 0;
  v.grounded = true;
  v.airTime = 0;
  v.steer = 0;
  v.yawRate = 0;
  v.gear = 1;
  v.gearDisplay = 1;
  v.shiftTimer = 0;
  v.isReverse = false;
  v.reverseHold = 0;
  v.idx = Math.round(s);
  v.s = s;
  v.d = 0;
  v.lastAx = 0;
  v.accLong = 0;
  v.accLat = 0;
  v.speed = 0;
  v.speedKmh = 0;
  v.speedForward = 0;
  v.wheelspin = 0;
  v.locked = 0;
  v.wrongWay = false;
  v.offroad = false;
  if (!keepDamage) v.damage = { engine: 0, suspension: 0, tyres: 0 };
  v.resets = (v.resets || 0) + 1;
  v.lastPenalty = penalty;
}

function moveToward(cur, target, upRate, downRate, dt) {
  if (target > cur) return Math.min(target, cur + upRate * dt);
  return Math.max(target, cur - downRate * dt);
}

export function stepVehicle(v, input, dt, env) {
  const car = env.car;
  const diff = env.diff;
  const track = env.track;
  const L = car.a + car.b;
  const m = car.mass;
  const R = car.wheelRadius;
  const Iz = m * 1.55;
  const g = GRAVITY;
  const events = (v.events = []);

  // ----- smoothed inputs -----
  const inSteer = clamp(input.steer || 0, -1, 1);
  const inThrottle = clamp(input.throttle || 0, 0, 1);
  const inBrake = clamp(input.brake || 0, 0, 1);
  const inHandbrake = clamp(input.handbrake || 0, 0, 1);
  v.throttle = moveToward(v.throttle, inThrottle, 9, 12, dt);
  v.brake = moveToward(v.brake, inBrake, 12, 16, dt);
  v.handbrake = moveToward(v.handbrake, inHandbrake, 16, 20, dt);
  const returning = Math.abs(inSteer) < Math.abs(v.steer) || inSteer * v.steer < 0;
  v.steer = moveToward(v.steer, inSteer, returning ? 5.4 : 3.1, returning ? 5.4 : 3.1, dt);

  // ----- track alignment / surface info at the start of the step -----
  const startSmp = sampleAt(track, v.s);
  const speedAbs = Math.hypot(v.vx, v.vz);
  const absVz = Math.abs(v.vz);

  // suspension damage makes the car pull to one side
  const suspPull = 0.1 * (v.damage.suspension / 100);
  const driverSteer = clamp(v.steer - suspPull, -1.15, 1.15);
  const maxSteer = car.baseSteer * (0.16 + 0.84 / (1 + Math.pow(speedAbs / 13.5, 1.55)));
  v.maxSteerAngle = maxSteer;
  const delta = driverSteer * maxSteer;

  const gf = env.gripInfo(v.s + car.a, v.d, v);
  const gr = env.gripInfo(v.s - car.b, v.d, v);
  const gc = env.gripInfo(v.s, v.d, v);
  const muF = gf.mu * car.frontMu;
  const muR = gr.mu * car.rearMu;

  // ----- reverse / forward drive logic -----
  if (v.isReverse) {
    if (v.throttle > 0.18) {
      v.isReverse = false;
      v.reverseHold = 0;
    }
  } else if (v.brake > 0.55 && v.vz < 0.45) {
    v.reverseHold += dt;
    if (v.reverseHold > 0.38) {
      v.isReverse = true;
      v.gear = 1;
      events.push({ type: 'reverse' });
    }
  } else {
    v.reverseHold = 0;
  }

  let driveForce = 0;
  let rpm = car.idle;
  let gearDisplay = v.gear;
  let shiftCut = false;

  if (v.isReverse) {
    gearDisplay = 'R';
    rpm = clamp(car.idle + (absVz / R) * 2.6 * car.finalDrive * 9.55 * 0.5, car.idle, car.redline * 0.6);
    // brake pedal becomes reverse throttle
    if (v.brake > 0.02 && v.vz > -8.5) {
      driveForce = -v.brake * 3400 * (1 - 0.3 * (v.damage.engine / 100));
    }
    v.shiftTimer = Math.max(0, v.shiftTimer - dt);
  } else {
    if (v.shiftTimer > 0) {
      v.shiftTimer -= dt;
      shiftCut = true;
    }
    let wheelRpm = (absVz / R) * car.gears[v.gear - 1] * car.finalDrive * 9.5493;
    rpm = clamp(wheelRpm, car.idle, car.redline);
    // launch revs
    if (absVz < 5 && v.throttle > 0.1) {
      const launchRpm = car.idle + v.throttle * (3400 - car.idle) * (1 - 0.55 * Math.min(1, absVz / 5));
      rpm = Math.max(rpm, launchRpm);
    }
    if (v.gear < car.gears.length && rpm > 6420 && v.shiftTimer <= 0) {
      v.gear += 1;
      v.shiftTimer = 0.2;
      shiftCut = true;
      events.push({ type: 'shift', dir: 1, gear: v.gear });
    } else if (v.gear > 1 && rpm < 2550 && v.shiftTimer <= 0 && absVz > 1) {
      v.gear -= 1;
      v.shiftTimer = 0.1;
      shiftCut = true;
      events.push({ type: 'shift', dir: -1, gear: v.gear });
    }
    gearDisplay = v.gear;
    if (!shiftCut) {
      const powerLoss = 1 - 0.36 * (v.damage.engine / 100);
      let tq = car.torque * torqueCurve(rpm / car.redline) * powerLoss;
      // soft rev limiter
      if (rpm > car.redline - 90) tq *= 0.12;
      driveForce = (tq * car.gears[v.gear - 1] * car.finalDrive * 0.9) / R * v.throttle;
    }
  }

  // ----- load transfer (uses previous step's filtered longitudinal acceleration) -----
  const axRef = clamp(v.lastAx, -14, 14);
  const Fzf = Math.max(m * g * 0.12, (m * g * car.b) / L - (m * axRef * car.cgHeight) / L);
  const Fzr = Math.max(m * g * 0.12, (m * g * car.a) / L + (m * axRef * car.cgHeight) / L);

  // ----- drivetrain torque split + traction limit -----
  let frontShare;
  if (car.drivetrainKey === 'fwd') frontShare = 1;
  else if (car.drivetrainKey === 'rwd') frontShare = 0;
  else frontShare = diff.frontShare;

  // handbrake locks the rear axle: no drive can reach it, and rear grip collapses
  if (v.handbrake > 0.04) {
    if (frontShare < 1) {
      // transfer what's possible to the front on FWD-based AWD? keep it simple: rear drive is cut
    }
  }
  let demandF = driveForce * frontShare;
  let demandR = v.handbrake > 0.04 ? 0 : driveForce * (1 - frontShare);

  const traction = 0.93 * diff.traction;
  const driveMuR = v.handbrake > 0.04 ? muR * (1 - 0.58 * Math.max(v.handbrake, 0.5)) : muR;
  const capDriveF = muF * Fzf * traction;
  const capDriveR = driveMuR * Fzr * traction;

  let wheelspin = 0;
  const applyCap = (demand, cap) => {
    if (Math.abs(demand) <= cap) return demand;
    wheelspin = Math.max(wheelspin, (Math.abs(demand) - cap) / Math.max(cap, 1));
    return Math.sign(demand) * cap;
  };
  let appliedF = applyCap(demandF, capDriveF);
  let appliedR = applyCap(demandR, capDriveR);

  // ----- brakes, handbrake, engine braking, rolling resistance -----
  let brakeF = 0;
  let brakeR = 0;
  let handbrakeForce = 0;
  if (!v.isReverse) {
    const bTot = v.brake * car.brakeForce;
    brakeF = bTot * car.brakeBias;
    brakeR = bTot * (1 - car.brakeBias);
  }
  if (v.handbrake > 0.04) {
    handbrakeForce = v.handbrake * 7600;
  }

  const surfKey = gc.surface === 'verge' ? 'verge' : gc.surface;
  const crr = CRR[surfKey] ?? 0.025;
  const movingDir = absVz > 0.25 ? Math.sign(v.vz) : 0;
  const rollF = movingDir * crr * Fzf * (gc.offroad ? 1.35 : 1);
  const rollR = movingDir * crr * Fzr * (gc.offroad ? 1.35 : 1);

  let engBrakeTotal = 0;
  if (!shiftCut && !v.isReverse && v.throttle < 0.12 && absVz > 1.5) {
    engBrakeTotal = car.engineBrake * (0.35 + 0.8 * (rpm / car.redline)) * (1 - v.throttle) * (1 - 0.2 * (v.damage.engine / 100));
  }
  const engBrakeF = engBrakeTotal * frontShare;
  const engBrakeR = engBrakeTotal * (1 - frontShare);

  // longitudinal force at each axle (forward positive)
  let longF = appliedF - brakeF - rollF - engBrakeF;
  let longR = appliedR - brakeR - rollR - engBrakeR - handbrakeForce;

  // grip-limited longitudinal force (keeps braking realistic and lets wheels lock)
  const lockMuR = v.handbrake > 0.04 ? muR : driveMuR;
  const capLongF = muF * Fzf * 0.97;
  const capLongR = lockMuR * Fzr * 0.97;
  let lockF = 0;
  let lockR = 0;
  if (longF > capLongF) {
    wheelspin = Math.max(wheelspin, (longF - capLongF) / Math.max(capLongF, 1));
    longF = capLongF;
  } else if (longF < -capLongF) {
    lockF = (-capLongF - longF) / Math.max(capLongF, 1);
    longF = -capLongF;
  }
  if (longR > capLongR) {
    wheelspin = Math.max(wheelspin, (longR - capLongR) / Math.max(capLongR, 1));
    longR = capLongR;
  } else if (longR < -capLongR) {
    lockR = (-capLongR - longR) / Math.max(capLongR, 1);
    longR = -capLongR;
  }
  // handbrake always counts as a locked rear wheel
  if (v.handbrake > 0.1) lockR = Math.max(lockR, 0.55 * v.handbrake);
  const locked = clamp(Math.max(lockF, lockR), 0, 1);

  // ----- lateral tyre forces -----
  const vref = Math.max(absVz, 1.2);
  const dirSign = v.vz >= 0 ? 1 : -1;
  const alphaF = clamp(Math.atan2(v.vx + v.yawRate * car.a, vref) - delta * dirSign, -1.35, 1.35);
  const alphaR = clamp(Math.atan2(v.vx - v.yawRate * car.b, vref), -1.35, 1.35);
  const BF = 9.6 * gf.stiff;
  const BR = 9.6 * gr.stiff;
  let Fyf = -muF * Fzf * tyreCurve(alphaF, BF);
  let Fyr = -muR * Fzr * tyreCurve(alphaR, BR);
  // handbrake: rear tyres slide
  if (v.handbrake > 0.04) {
    Fyr *= 1 - 0.62 * Math.max(v.handbrake, 0.35);
  }

  // combined slip: longitudinal demand eats into lateral capacity
  const uF = Math.min(0.97, Math.abs(longF) / Math.max(capLongF, 1));
  const uR = Math.min(0.97, Math.abs(longR) / Math.max(capLongR, 1));
  const combineF = Math.sqrt(Math.max(0.07, 1 - 0.88 * uF * uF));
  const combineR = Math.sqrt(Math.max(0.07, 1 - 0.88 * uR * uR));
  Fyf *= combineF;
  Fyr *= combineR;

  // ----- body forces -----
  const cosD = Math.cos(delta);
  const sinD = Math.sin(delta);
  let FxBody = longF * sinD + Fyf * cosD + Fyr;
  let FzBody = longF * cosD - Fyf * sinD + longR;
  // aero drag in body frame
  const drag = car.dragK * speedAbs;
  FxBody -= drag * v.vx;
  FzBody -= drag * v.vz;

  // ----- rigid body accelerations -----
  let axBody = FxBody / m - v.yawRate * v.vz;
  let azBody = FzBody / m + v.yawRate * v.vx;
  let rDot = (car.a * Fyf * cosD - car.b * Fyr) / Iz;

  // differential / traction feel: locking the diff lets power tighten the line
  if (!v.isReverse) {
    rDot += driverSteer * v.throttle * Math.min(1, absVz / 8) * 0.55 * diff.powerYaw * (car.drivetrainKey === 'fwd' ? 0.35 : 1);
  }

  // ----- stability assist (the 30% arcade forgiveness) -----
  const beta = Math.atan2(v.vx, Math.max(absVz, 1.5));
  let airFactor = 1;
  if (!v.grounded) {
    // no tyre forces in the air: coast ballistically, keep rotation
    airFactor = 0;
    axBody = 0;
    azBody = 0;
    FxBody = 0;
    FzBody = 0;
    Fyf = 0;
    Fyr = 0;
    rDot = 0;
  }
  if (airFactor > 0) {
    const threshold = 0.2;
    const excess = beta - clamp(beta, -threshold, threshold);
    const assistStrength = 27 * diff.stability * (1 - 0.82 * v.handbrake) * Math.min(1, speedAbs / 10);
    rDot += excess * assistStrength;
    // mild yaw damping at very high slip so a mistake rarely becomes a full spin
    if (Math.abs(beta) > 0.55) {
      rDot -= v.yawRate * 0.9 * diff.stability * (1 - 0.8 * v.handbrake);
    }
  }

  // ----- integrate velocities -----
  v.vx += axBody * dt;
  v.vz += azBody * dt;
  v.yawRate += rDot * dt;

  // low-speed kinematic blend: keeps parking-lot manoeuvres and spin recovery sane
  const spdNow = Math.hypot(v.vx, v.vz);
  if (spdNow < 2.6) {
    const low = clamp(1 - spdNow / 2.6, 0, 1);
    const kinR = (v.vz / L) * Math.tan(delta);
    const k = 1 - Math.exp(-14 * low * dt);
    v.yawRate += (kinR - v.yawRate) * k;
    v.vx *= 1 - Math.min(1, 10 * low * dt);
    // stop crawling when nearly stationary on light inputs
    if (spdNow < 0.22 && v.throttle < 0.05 && !v.isReverse) {
      v.vx = 0;
      v.vz = 0;
      v.yawRate = 0;
      v.vy = v.grounded ? 0 : v.vy;
    }
  }
  // clamp pathological speeds/rotations
  v.yawRate = clamp(v.yawRate, -4.5, 4.5);

  // filtered accelerations for weight transfer + body roll/pitch
  const filt = Math.min(1, dt * 9);
  v.accLong += (clamp(FzBody / m, -15, 15) - v.accLong) * filt;
  v.accLat += (clamp(FxBody / m, -18, 18) - v.accLat) * filt;
  v.lastAx += (clamp(FzBody / m, -14, 14) - v.lastAx) * Math.min(1, dt * 14);

  // ----- integrate pose -----
  const fwdX = Math.sin(v.yaw);
  const fwdZ = Math.cos(v.yaw);
  const rgtX = fwdZ;
  const rgtZ = -fwdX;
  let vWx = rgtX * v.vx + fwdX * v.vz;
  let vWz = rgtZ * v.vx + fwdZ * v.vz;
  v.x += vWx * dt;
  v.z += vWz * dt;
  v.yaw = wrapAngle(v.yaw + v.yawRate * dt);

  // ----- stay on the ribbon / soft barriers -----
  let loc = env.locate(v.x, v.z, v.idx);
  let s = loc.s;
  let d = loc.d;
  if (Math.abs(d) > MAX_LATERAL) {
    const sign = Math.sign(d);
    const smp = sampleAt(track, s);
    const { x, z } = { x: smp.x + smp.rx * sign * MAX_LATERAL, z: smp.z + smp.rz * sign * MAX_LATERAL };
    // world velocity (recompute from the current local velocities)
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = fz;
    const rz = -fx;
    const vwx = rx * v.vx + fx * v.vz;
    const vwz = rz * v.vx + fz * v.vz;
    const vLat = vwx * smp.rx + vwz * smp.rz;
    const vLongTrack = vwx * smp.tx + vwz * smp.tz;
    if (vLat * sign > 0) {
      const impact = Math.abs(vLat);
      const newLat = -vLat * 0.12;
      const scrub = 1 - clamp((impact - 1) * 0.04, 0, 0.4);
      const nvwx = smp.tx * vLongTrack * scrub + smp.rx * newLat;
      const nvwz = smp.tz * vLongTrack * scrub + smp.rz * newLat;
      v.vx = nvwx * rx + nvwz * rz;
      v.vz = nvwx * fx + nvwz * fz;
      v.yawRate *= 0.55;
      if (impact > 1.4) {
        const diffYaw = wrapAngle(smp.yaw - v.yaw);
        if (Math.abs(diffYaw) < 1.25) v.yaw = wrapAngle(v.yaw + diffYaw * clamp(impact * 0.014, 0, 0.2));
        // forgiving damage: only meaningful hits cost anything
        const susDmg = clamp((impact - 2.2) * 0.62, 0, 7);
        const tyreDmg = clamp((impact - 4) * 0.16, 0, 1.6);
        v.damage.suspension = Math.min(100, v.damage.suspension + susDmg);
        v.damage.tyres = Math.min(100, v.damage.tyres + tyreDmg);
        v.rollKick += clamp(impact * 0.025, 0, 0.16) * sign;
        v.barrierHits++;
        events.push({ type: 'collision', impact, side: sign });
      }
    }
    v.x = x;
    v.z = z;
    loc = env.locate(v.x, v.z, loc.idx);
    s = loc.s;
    d = sign * MAX_LATERAL;
  }
  s = clamp(s, 0, track.length);
  v.idx = loc.idx;
  v.s = s;
  v.d = d;

  // ----- vertical motion: crest launches, ballistic airtime, landings -----
  const groundNew = env.groundAt(s, d, false);
  const targetY = groundNew + RIDE_HEIGHT;
  if (v.grounded) {
    const predY = v.y + v.vy * dt - 0.5 * g * dt * dt;
    if (predY > targetY + 0.0045 && v.vy > 0.55 && speedAbs > 16.5) {
      v.grounded = false;
      v.y = predY;
      v.vy -= g * dt;
      v.airTime += dt;
      events.push({ type: 'takeoff' });
    } else {
      const oldY = v.y;
      v.y = targetY;
      v.vy = clamp((v.y - oldY) / dt, -26, 16);
      v.airTime = 0;
    }
  } else {
    v.vy -= g * dt;
    v.y += v.vy * dt;
    v.airTime += dt;
    if (v.y <= targetY) {
      const impact = Math.max(0, -v.vy);
      v.y = targetY;
      v.vy = 0;
      v.grounded = true;
      v.airTime = 0;
      events.push({ type: 'landing', impact });
      if (impact > 4.5) {
        v.landingKick = Math.max(v.landingKick || 0, impact);
        if (impact > 5.2) {
          v.damage.suspension = Math.min(100, v.damage.suspension + (impact - 5.2) * 1.3);
          v.damage.tyres = Math.min(100, v.damage.tyres + (impact - 5.2) * 0.42);
          const scrub = 1 - clamp((impact - 5.2) * 0.012, 0, 0.12);
          v.vz *= scrub;
          v.vx *= scrub;
        }
      }
    }
  }

  // rough off-road running slowly wears the car (and slows it further)
  const offNow = Math.abs(d) > HALF_WIDTH + 0.3;
  if (offNow && spdNow > 10 && v.grounded) {
    const q = clamp((spdNow - 10) / 25, 0, 1);
    v.damage.tyres = Math.min(100, v.damage.tyres + q * 1.6 * dt);
    v.damage.suspension = Math.min(100, v.damage.suspension + q * 0.85 * dt);
  }

  // ----- bookkeeping / HUD telemetry -----
  v.speed = Math.hypot(v.vx, v.vz);
  v.speedForward = v.vz;
  v.speedKmh = v.speed * 3.6;
  if (v.speedKmh > v.topSpeedKmh) v.topSpeedKmh = v.speedKmh;
  v.maxSpeedKmh = v.topSpeedKmh;
  v.rpm += (rpm - v.rpm) * Math.min(1, dt * 18);
  v.gearDisplay = gearDisplay;
  v.slipAngleF = alphaF;
  v.slipAngleR = alphaR;
  v.beta = beta;
  v.steerAngle = delta;
  v.wheelspin = clamp(wheelspin, 0, 1.5);
  v.locked = locked;
  v.surface = gc.surface;
  v.surfaceName = gc.display;
  v.offroad = gc.offroad;
  v.onMud = gc.onMud;
  v.airFactor = airFactor;
  if (offNow) {
    v.offroadTime += dt;
    if (!v.wasOffroad) v.offroadEvents++;
  }
  v.wasOffroad = offNow;
  // wrong-way detector (only while pointing against the stage direction and moving)
  const trackDot = Math.sin(v.yaw) * startSmp.tx + Math.cos(v.yaw) * startSmp.tz;
  v.wrongWay = v.speed > 3 && trackDot < -0.35 && !v.finished;
  v.finished = v.finished || s >= track.length - 7;
  if (v.finished) events.push({ type: 'finish' });
  return events;
}

// Utility for tests / HUD: surface grip table lookup
export function lookupWeatherGrip(weather, surface) {
  return WEATHER_GRIP[weather]?.[surface] ?? 1;
}
