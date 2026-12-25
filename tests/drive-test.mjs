// Headless physics smoke tests. Run: node tests/drive-test.mjs
import { STAGES, generateStage, createEnvironment, sampleAt, MAX_LATERAL } from '../src/track.js';
import { CARS } from '../src/cars.js';
import { createVehicle, stepVehicle, resetVehicleToTrack, wrapAngle, tyreCurve } from '../src/physics.js';

const DT = 1 / 120;
const tune = { compound: 'soft', suspension: 'balanced', diff: 'limited' };

function driveStage(stageProfile, car, tuneOverride = {}, opts = {}) {
  const track = generateStage(stageProfile);
  const env = createEnvironment(track, { weather: opts.weather || stageProfile.weather, car, tune: { ...tune, ...tuneOverride }, settings: {} });
  const v = createVehicle(env, car);
  let t = 0;
  let steps = 0;
  let maxAir = 0;
  let airTotal = 0;
  let collisions = 0;
  let jumps = 0;
  let wasAir = false;
  let maxBeta = 0;
  let spinEvents = 0;
  const speedByS = [];
  const profile = stageProfile;
  let finishedAt = null;
  while (steps < 120 * 260 && !v.finished) {
    // --- pure pursuit steering ---
    const la = 9 + v.speed * 0.42;
    const look = sampleAt(track, Math.min(track.length, v.s + la));
    const tx = look.x - look.rx * 0; // aim for centre
    const tz = look.z - look.rz * 0;
    const desired = Math.atan2(tx - v.x, tz - v.z);
    const err = wrapAngle(desired - v.yaw);
    let steer = Math.max(-1, Math.min(1, err * 2.2 + v.yawRate * 0.12 - v.d * 0.035));
    // --- speed target from curvature lookahead ---
    let maxK = 0;
    let kAt = 0;
    for (let a = 6; a < 90; a += 3) {
      const q = sampleAt(track, Math.min(track.length, v.s + a));
      if (Math.abs(q.k) > maxK) {
        maxK = Math.abs(q.k);
        kAt = a;
      }
    }
    const aLat = stageProfile.surface === 'tarmac' ? 7.2 : stageProfile.surface === 'snow' ? 3.4 : stageProfile.surface === 'gravel' ? 5.0 : 4.5;
    let vTarget = 90;
    if (maxK > 0.001) vTarget = Math.min(vTarget, Math.sqrt(aLat / maxK));
    // slow down for hairpins a bit more
    if (maxK > 0.035) vTarget = Math.min(vTarget, 15);
    // brake distance planning: allow approach speed above target depending on distance
    const allowed = vTarget * (1 + 0.006 * kAt);
    let throttle = 0;
    let brake = 0;
    if (v.speed < allowed) throttle = 1;
    else if (v.speed > allowed + 1.5) brake = Math.min(1, (v.speed - allowed) * 0.35);
    if (maxK > 0.001 && v.speed > vTarget) brake = Math.max(brake, Math.min(1, (v.speed - vTarget) * 0.25));
    // keep some throttle for stability on loose
    const input = { steer, throttle, brake, handbrake: 0 };
    const events = stepVehicle(v, input, DT, env);
    for (const ev of events) {
      if (ev.type === 'collision') collisions++;
      if (ev.type === 'landing') jumps++;
    }
    if (!v.grounded) airTotal += DT;
    if (!v.grounded && !wasAir) jumps++;
    wasAir = !v.grounded;
    if (Math.abs(v.beta) > maxBeta) maxBeta = Math.abs(v.beta);
    if (v.speed > 0.5 && Math.abs(v.beta) > 0.9) spinEvents++;
    t += DT;
    steps++;
    if (steps % 60 === 0) speedByS.push([v.s, v.speedKmh, v.grounded]);
    if (opts.verbose && steps % 600 === 0) {
      console.log(`  t=${t.toFixed(1)} s=${v.s.toFixed(0)} v=${v.speedKmh.toFixed(0)} gear=${v.gearDisplay} d=${v.d.toFixed(2)} beta=${(v.beta * 57.3).toFixed(1)} dmg=${JSON.stringify(v.damage)}`);
    }
  }
  return {
    name: stageProfile.name,
    car: car.name,
    done: v.finished,
    time: t,
    s: v.s,
    collisions,
    jumps,
    airTotal,
    maxBetaDeg: (maxBeta * 180) / Math.PI,
    spinPct: (spinEvents / Math.max(1, steps)) * 100,
    topKmh: v.topSpeedKmh,
    damage: { ...v.damage },
    resets: v.resets || 0,
  };
}

// Tyre curve sanity
let peakA = 0, peakV = 0;
for (let a = 0; a < 1.2; a += 0.002) {
  const y = Math.abs(tyreCurve(a, 8.2));
  if (y > peakV) { peakV = y; peakA = a; }
}
console.log(`tyre curve peak: alpha=${(peakA * 57.3).toFixed(1)}deg value=${peakV.toFixed(3)} at 25deg=${tyreCurve(0.44, 8.2).toFixed(3)} at 45deg=${tyreCurve(0.78, 8.2).toFixed(3)}`);

for (const p of STAGES) {
  const r = driveStage(p, CARS[0]);
  console.log(JSON.stringify(r));
}
console.log('--- car comparison on Blackpine ---');
for (const car of CARS) {
  const r = driveStage(STAGES[0], car);
  console.log(JSON.stringify(r));
}
console.log('--- tuning comparison on Blackpine ---');
for (const [k, val] of [['compound', 'soft'], ['compound', 'snow'], ['suspension', 'soft'], ['suspension', 'stiff'], ['diff', 'open'], ['diff', 'locked']]) {
  const r = driveStage(STAGES[0], CARS[0], { [k]: val });
  console.log(k, val, 'time', r.time.toFixed(1), 'collisions', r.collisions, 'maxBeta', r.maxBetaDeg.toFixed(1), 'top', r.topKmh.toFixed(0));
}
console.log('--- weather comparison on Col de Pierre ---');
for (const w of ['clear', 'rain', 'snow']) {
  const r = driveStage(STAGES[1], CARS[0], {}, { weather: w });
  console.log(w, 'time', r.time.toFixed(1), 'collisions', r.collisions, 'maxBeta', r.maxBetaDeg.toFixed(1), 'top', r.topKmh.toFixed(0));
}
