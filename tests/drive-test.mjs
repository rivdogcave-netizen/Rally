// Headless physics smoke tests. Run: node tests/drive-test.mjs
import assert from 'node:assert/strict';
import { createStage, sampleAt, groundYAt, clamp, wrapAngle } from '../src/track.js';
import { createVehicle, stepVehicle, MAX_SPEED } from '../src/physics.js';

const DT = 1 / 120;
const track = createStage();

function autopilot(v, tr) {
  const lookAhead = 9 + v.speed * 0.4;
  const look = sampleAt(tr, Math.min(tr.length, v.s + lookAhead));
  const err = wrapAngle(Math.atan2(look.x - v.x, look.z - v.z) - v.yaw);
  const steer = clamp(err * 2.4 - (v.d || 0) * 0.03, -1, 1);
  let maxK = 0;
  for (let a = 5; a < 55; a += 5) {
    const q = sampleAt(tr, Math.min(tr.length, v.s + a));
    maxK = Math.max(maxK, Math.abs(q.k));
  }
  const vSafe = maxK > 0.0005 ? Math.min(MAX_SPEED, Math.sqrt(11.5 / maxK)) : MAX_SPEED;
  let throttle = 0;
  let brake = 0;
  if (v.speed < vSafe * 0.96) throttle = 1;
  else if (v.speed > vSafe * 1.04) brake = clamp((v.speed - vSafe) * 0.25, 0, 1);
  else throttle = 0.35;
  if (Math.abs(err) > 0.5) throttle = 0.2;
  return { steer, throttle, brake };
}

// --- stage layout sanity ---
let corners = 0;
let inCorner = false;
for (const p of track.samples) {
  const on = Math.abs(p.k) > 0.008;
  if (on && !inCorner) corners++;
  inCorner = on;
}
let minSep = Infinity;
for (let i = 0; i < track.samples.length; i += 2) {
  for (let j = i + 40; j < track.samples.length; j += 2) {
    const a = track.samples[i];
    const b = track.samples[j];
    minSep = Math.min(minSep, Math.hypot(a.x - b.x, a.z - b.z));
  }
}
assert.ok(track.length > 1000, 'stage should be at least 1 km');
assert.ok(corners >= 8, 'stage should have several corners');
assert.equal(track.jumps.length, 2, 'stage should have two jumps');
assert.ok(minSep > 40, 'stage should not fold onto itself');
console.log(`stage: ${track.name}, ${(track.length / 1000).toFixed(2)} km, ${corners} corners, ${track.jumps.length} jumps, min gap ${minSep.toFixed(0)} m`);

// --- full stage autopilot run ---
{
  const v = createVehicle(track);
  let t = 0;
  let walls = 0;
  let jumps = 0;
  let lands = 0;
  let maxBeta = 0;
  let maxAir = 0;
  let maxY = -Infinity;
  while (!v.finished && t < 120) {
    const events = stepVehicle(v, autopilot(v, track), DT, track);
    for (const e of events) {
      if (e.type === 'wall') walls++;
      if (e.type === 'jump') jumps++;
      if (e.type === 'land') lands++;
    }
    if (!v.grounded) maxAir = Math.max(maxAir, v.airTime);
    maxY = Math.max(maxY, v.y - groundYAt(track, v.s, v.d));
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(v.vr, Math.max(1, Math.abs(v.vf)))));
    assert.ok(Number.isFinite(v.x + v.z + v.y + v.yaw + v.vx + v.vz), 'vehicle state must stay finite');
    t += DT;
  }
  const deg = (maxBeta * 180) / Math.PI;
  console.log(`autopilot: finished=${v.finished} time=${t.toFixed(1)}s top=${v.topSpeedKmh.toFixed(0)}km/h walls=${walls} jumps=${jumps} lands=${lands} maxAir=${maxAir.toFixed(2)}s maxSlide=${deg.toFixed(1)}deg`);
  assert.ok(v.finished, 'autopilot should finish the stage');
  assert.ok(t < 70, 'stage should take under 70 seconds');
  assert.equal(walls, 0, 'autopilot should not need roadside walls');
  assert.equal(jumps, 2, 'both crest jumps should launch');
  assert.equal(lands, 2, 'both jumps should land');
  assert.ok(maxAir > 0.5, 'jumps should have real air time');
  assert.ok(deg > 3 && deg < 25, 'car should slide a little but stay controllable');
}

// --- straight-line speed + steering grip comparisons ---
function makeStraightTrack(length = 2000) {
  const step = 2;
  const count = Math.floor(length / step) + 1;
  const samples = [];
  for (let i = 0; i < count; i++) {
    samples.push({ s: i * step, x: 0, z: i * step, y: 0, yaw: 0, tx: 0, tz: 1, rx: 1, rz: 0, k: 0 });
  }
  return {
    name: 'TEST STRAIGHT',
    length,
    step,
    samples,
    jumps: [],
    startS: 6,
    finishS: length - 10,
    limit: 100,
  };
}
const straightTrack = makeStraightTrack();

function syntheticRun(steer, throttle, brake, secs, startSpeed) {
  const v = createVehicle(straightTrack);
  v.vz = startSpeed;
  v.vx = 0;
  let maxBeta = 0;
  for (let i = 0; i < secs * 120; i++) {
    stepVehicle(v, { steer, throttle, brake }, DT, straightTrack);
    const beta = Math.abs(Math.atan2(v.vr, Math.max(1, Math.abs(v.vf))));
    if (beta > maxBeta) maxBeta = beta;
  }
  return { v, maxBetaDeg: (maxBeta * 180) / Math.PI };
}

{
  const straight = syntheticRun(0, 1, 0, 6, 0);
  console.log(`acceleration: 0-6s = ${straight.v.speedKmh.toFixed(1)} km/h`);
  assert.ok(straight.v.speedKmh > 80, 'car should accelerate quickly enough to be fun');
  assert.ok(straight.v.speedKmh <= MAX_SPEED * 3.6 + 0.1, 'car should respect top speed');
}
{
  const gripTurn = syntheticRun(1, 0, 0, 0.7, 20);
  const powerTurn = syntheticRun(1, 1, 0, 0.7, 20);
  console.log(`turning at 72 km/h: lift slide=${gripTurn.maxBetaDeg.toFixed(1)}deg, power slide=${powerTurn.maxBetaDeg.toFixed(1)}deg`);
  assert.ok(powerTurn.maxBetaDeg > gripTurn.maxBetaDeg, 'throttle should loosen the rear a little');
  assert.ok(powerTurn.maxBetaDeg < 30, 'slides should remain recoverable');
  assert.ok(powerTurn.v.yaw > 0.4, 'steering should rotate the car');
}
{
  const v = createVehicle(track);
  for (let i = 0; i < 120 * 3; i++) stepVehicle(v, { steer: 0, throttle: 0, brake: 1 }, DT, track);
  assert.ok(v.vf < -1, 'brake should reverse at a standstill');
  for (let i = 0; i < 120 * 2; i++) stepVehicle(v, { steer: 0, throttle: 1, brake: 0 }, DT, track);
  assert.ok(v.vf > 0, 'throttle should brake out of reverse');
  console.log('brake/reverse: ok');
}
{
  const v = createVehicle(track);
  for (let i = 0; i < 120 * 18; i++) stepVehicle(v, { steer: 0, throttle: 1, brake: 0 }, DT, track);
  assert.ok(Math.abs(v.d) <= track.limit + 0.05, 'soft road edge should keep the car on stage');
  console.log(`roadside walls: car held at d=${v.d.toFixed(1)}m, speed=${v.speedKmh.toFixed(0)}km/h`);
}
console.log('all tests passed');
