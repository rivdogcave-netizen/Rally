// Headless physics, stage-generation and handling tests. Run: node tests/drive-test.mjs
import assert from 'node:assert/strict';
import { createStage, sampleAt, groundYAt, clamp, wrapAngle, ROAD_HALF } from '../src/track.js';
import { createVehicle, stepVehicle, MAX_SPEED } from '../src/physics.js';
import { CAR_SPECS, getCarSpec } from '../src/cars.js';

const DT = 1 / 120;
const CAR_IDS = ['rwd', 'fwd', 'awd'];

function autopilot(v, tr) {
  const lookAhead = 8 + v.speed * 0.34;
  const look = sampleAt(tr, Math.min(tr.length, v.s + lookAhead));
  const err = wrapAngle(Math.atan2(look.x - v.x, look.z - v.z) - v.yaw);
  // +steer turns toward screen-right (-yaw), so negate the heading error.
  const steer = clamp(-err * 2.6 + (v.d || 0) * 0.04, -1, 1);
  let maxK = 0;
  for (let a = 4; a < 52; a += 4) {
    const q = sampleAt(tr, Math.min(tr.length, v.s + a));
    maxK = Math.max(maxK, Math.abs(q.k));
  }
  const vSafe = maxK > 0.0005 ? Math.min(MAX_SPEED, Math.sqrt(8.2 / maxK)) : MAX_SPEED;
  let throttle = 0;
  let brake = 0;
  if (v.speed < vSafe * 0.95) throttle = 1;
  else if (v.speed > vSafe * 1.04) brake = clamp((v.speed - vSafe) * 0.3, 0, 1);
  else throttle = 0.3;
  if (Math.abs(err) > 0.5) throttle = 0.2;
  return { steer, throttle, brake };
}

// ---------- stage generator: random, varied, feature-rich and non-overlapping ----------
{
  const seeds = [1, 2, 3, 42, 12345, 2024, 7, 8, 9, 10, 77, 101];
  const names = new Set();
  const lengths = [];
  for (const seed of seeds) {
    const track = createStage(seed);
    const repeat = createStage(seed);
    assert.equal(repeat.length, track.length, 'seeded stages should be deterministic');
    assert.equal(repeat.name, track.name, 'seeded stage names should be deterministic');
    names.add(track.name);
    lengths.push(track.length);

    const s = track.stats;
    assert.ok(track.length >= 820 && track.length <= 1800, `stage ${seed} length out of range`);
    assert.ok(s.corners >= 10, `stage ${seed} should have plenty of corners`);
    assert.ok(s.hairpins >= 1, `stage ${seed} should have a hairpin`);
    assert.ok(s.banked >= 2, `stage ${seed} should have banked corners`);
    assert.ok(s.technical >= 2, `stage ${seed} should have narrow technical sections`);
    assert.ok(track.jumps.length >= 2 && track.jumps.length <= 3, `stage ${seed} jump count`);
    assert.ok(track.features.some((f) => f.type === 'crest'), `stage ${seed} should have crests`);
    assert.ok(track.features.some((f) => f.type === 'drop'), `stage ${seed} should have drops`);
    assert.equal(track.limit, undefined, 'stage should have no invisible outside barrier limit');

    // Start / finish markers and a finish line.
    assert.ok(track.startS < track.startLineS && track.startLineS < track.finishS);
    assert.ok(track.finishLineS < track.length && track.finishLineS > track.length - 40);

    // Road surface variety, camber/banking, narrow sections and rolling elevation.
    const surfaces = new Set(track.samples.map((p) => p.surface));
    assert.ok(surfaces.has('gravel'), 'gravel should be present');
    assert.ok(surfaces.has('dirt') || surfaces.has('rough'), 'dirt/rough surfaces should be present');
    const minHalf = Math.min(...track.samples.map((p) => p.half));
    const maxHalf = Math.max(...track.samples.map((p) => p.half));
    assert.ok(minHalf < ROAD_HALF - 0.5, 'narrow sections should be narrower than the standard road');
    assert.ok(maxHalf > ROAD_HALF - 0.2, 'wide sections should use full road width');
    assert.ok(track.samples.some((p) => Math.abs(p.bank) > 0.02), 'banked corners should tilt the road');
    const ys = track.samples.map((p) => p.y);
    assert.ok(Math.max(...ys) - Math.min(...ys) > 5, 'elevation should roll and drop across the stage');

    // Route must not fold back onto itself.
    let minSep = Infinity;
    for (let i = 0; i < track.samples.length; i += 2) {
      for (let j = i + 20; j < track.samples.length; j += 2) {
        const a = track.samples[i];
        const b = track.samples[j];
        const dist = Math.hypot(a.x - b.x, a.z - b.z);
        if (dist < minSep) minSep = dist;
      }
    }
    assert.ok(minSep > 15.5, `stage ${seed} shouldn't fold onto itself (min gap ${minSep.toFixed(1)}m)`);

    // Pacenotes: ordered, informative, ahead of the finish.
    const notes = track.pacenotes;
    assert.ok(notes.length >= 10, `stage ${seed} should have pacenotes`);
    for (let i = 1; i < notes.length; i++) {
      assert.ok(notes[i].s >= notes[i - 1].s, 'pacenotes should be ordered');
    }
    assert.equal(notes[notes.length - 1].kind, 'finish', 'last pacenote should be the finish');
    assert.ok(notes.some((n) => /hairpin/i.test(n.text)), 'pacenotes should call out hairpins');
    assert.ok(notes.some((n) => /jump/i.test(n.text)), 'pacenotes should call out jumps');
    assert.ok(notes.some((n) => /left/i.test(n.text)) && notes.some((n) => /right/i.test(n.text)),
      'pacenotes should call both directions');
    assert.ok(notes[0].s < 110, 'first pacenote should arrive before the first corner');
  }
  assert.ok(names.size >= 4, 'stage names should vary');
  const lenSpread = Math.max(...lengths) - Math.min(...lengths);
  assert.ok(lenSpread > 500, 'stage lengths should vary meaningfully');
  console.log(`stages: ${seeds.length} seeds, ${names.size} names, ${Math.min(...lengths).toFixed(0)}-${Math.max(...lengths).toFixed(0)} m`);
}

// ---------- full stage autopilot runs for all three cars ----------
{
  const stageTrack = createStage(2);
  for (const carId of CAR_IDS) {
    const v = createVehicle(stageTrack, carId);
    let t = 0;
    let walls = 0;
    let jumps = 0;
    let lands = 0;
    let maxBeta = 0;
    let maxAir = 0;
    let landSuspVel = 0;
    let minSusp = 0;
    let maxRoll = 0;
    let maxPitch = 0;
    while (!v.finished && t < 140) {
      const events = stepVehicle(v, autopilot(v, stageTrack), DT, stageTrack);
      for (const e of events) {
        if (e.type === 'wall' || e.type === 'barrier') walls++;
        if (e.type === 'jump') jumps++;
        if (e.type === 'land') {
          lands++;
          if (landSuspVel === 0) landSuspVel = v.suspVel;
        }
      }
      if (!v.grounded) maxAir = Math.max(maxAir, v.airTime);
      maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(v.vr, Math.max(1, Math.abs(v.vf)))));
      maxRoll = Math.max(maxRoll, Math.abs(v.roll));
      maxPitch = Math.max(maxPitch, Math.abs(v.pitch));
      if (lands > 0) minSusp = Math.min(minSusp, v.susp);
      assert.ok(Number.isFinite(v.x + v.z + v.y + v.yaw + v.vx + v.vz + v.vr), 'vehicle state must stay finite');
      t += DT;
    }
    const deg = (maxBeta * 180) / Math.PI;
    console.log(`autopilot ${carId}: finished=${v.finished} time=${t.toFixed(1)}s top=${v.topSpeedKmh.toFixed(0)}km/h jumps=${jumps}/${stageTrack.jumps.length} lands=${lands} air=${maxAir.toFixed(2)}s slide=${deg.toFixed(0)}deg dmg=${v.damage.toFixed(0)}`);
    assert.ok(v.finished, `${carId} autopilot should finish the stage`);
    assert.ok(t < 120, `${carId} stage should take under 120 seconds`);
    assert.equal(walls, 0, 'there should be no outside barriers');
    assert.equal(jumps, stageTrack.jumps.length, `${carId} should launch off every crest jump`);
    assert.equal(lands, stageTrack.jumps.length, `${carId} should land every jump`);
    assert.ok(maxAir > 0.5, 'jumps should have real floaty air time');
    assert.ok(deg > 5 && deg < 75, 'car should slide but stay controllable');
    assert.equal(v.damage, 0, 'clean autopilot run should not hit trees');
    assert.ok(landSuspVel < -0.8, 'landing should compress suspension');
    assert.ok(minSusp < -0.03, 'suspension should visibly bounce after landing');
    assert.ok(maxRoll > 0.04, 'cornering should produce body roll');
    assert.ok(maxPitch > 0.02, 'acceleration/braking should produce body pitch');
  }
}

// ---------- synthetic straight for handling / surface / off-road / tree tests ----------
function makeStraightTrack(length = 2000, surface = 'gravel') {
  const step = 2;
  const count = Math.floor(length / step) + 1;
  const samples = [];
  for (let i = 0; i < count; i++) {
    samples.push({
      s: i * step, x: 0, z: i * step, y: 0, yaw: 0, tx: 0, tz: 1, rx: 1, rz: 0, k: 0,
      half: 5.2, bank: 0, surface,
    });
  }
  return {
    name: 'TEST STRAIGHT', length, step, samples, jumps: [],
    features: [], pacenotes: [], trees: [], treeGrid: new Map(),
    startS: 6, finishS: length - 10,
  };
}

function syntheticRun(carId, input, secs, startSpeed = 0, tr = makeStraightTrack()) {
  const v = createVehicle(tr, carId);
  v.vz = startSpeed;
  v.vf = startSpeed;
  let maxBeta = 0;
  let maxRoll = 0;
  for (let i = 0; i < Math.round(secs * 120); i++) {
    stepVehicle(v, input, DT, tr);
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(v.vr, Math.max(1, Math.abs(v.vf)))));
    maxRoll = Math.max(maxRoll, Math.abs(v.roll));
  }
  return { v, maxBetaDeg: (maxBeta * 180) / Math.PI, maxRoll };
}

// Progressive steering + corrected right/left direction.
{
  const tr = makeStraightTrack();
  const v = createVehicle(tr, 'rwd');
  v.vz = 20; v.vf = 20;
  stepVehicle(v, { steer: 1, throttle: 0, brake: 0 }, DT, tr);
  assert.ok(v.steer > 0 && v.steer < 0.1, 'steering should build up progressively, not snap');
  for (let i = 0; i < 24; i++) stepVehicle(v, { steer: 1, throttle: 0, brake: 0 }, DT, tr);
  assert.ok(v.steer > 0.3 && v.steer < 0.95, 'steering should ramp over time');
  for (let i = 0; i < 180; i++) stepVehicle(v, { steer: 1, throttle: 0, brake: 0 }, DT, tr);
  assert.ok(v.steer > 0.9, 'full lock should be reachable');
  assert.ok(v.yaw < -0.3, 'positive steer (touch right) should yaw toward screen-right');
  assert.ok(v.x < 0, 'turning right should move the car toward screen-right (-X)');
  for (let i = 0; i < 30; i++) stepVehicle(v, { steer: 0, throttle: 0, brake: 0 }, DT, tr);
  assert.ok(v.steer < 0.1, 'steering should return toward center when released');
  console.log('progressive steering + left/right direction: ok');
}

// Car identities: distinct specs plus drivetrain-specific behavior.
{
  assert.equal(CAR_SPECS.length, 3, 'there should be three selectable cars');
  const specs = CAR_IDS.map((id) => getCarSpec(id));
  assert.deepEqual(CAR_IDS.map((id) => getCarSpec(id).id), CAR_IDS);
  assert.equal(new Set(specs.map((s) => s.cls)).size, 3, 'RWD/FWD/AWD should all be present');
  assert.equal(new Set(specs.map((s) => s.bodyStyle)).size, 3, 'each car should have its own body style');

  const accel = {};
  const top = {};
  const power = {};
  const lift = {};
  const hb = {};
  for (const id of CAR_IDS) {
    const a = syntheticRun(id, { steer: 0, throttle: 1, brake: 0 }, 3);
    const longRun = syntheticRun(id, { steer: 0, throttle: 1, brake: 0 }, 15);
    accel[id] = a.v.speedKmh;
    top[id] = longRun.v.speedKmh;
    const p = syntheticRun(id, { steer: 1, throttle: 1, brake: 0 }, 0.8, 20);
    const l = syntheticRun(id, { steer: 1, throttle: 0, brake: 0 }, 0.8, 20);
    const h = syntheticRun(id, { steer: 1, throttle: 0, brake: 0, handbrake: 1 }, 0.6, 20);
    power[id] = p;
    lift[id] = l;
    hb[id] = h;
  }
  console.log(`cars 3s: RWD=${accel.rwd.toFixed(0)} FWD=${accel.fwd.toFixed(0)} AWD=${accel.awd.toFixed(0)} km/h; 15s: RWD=${top.rwd.toFixed(0)} FWD=${top.fwd.toFixed(0)} AWD=${top.awd.toFixed(0)} km/h`);
  console.log(`slides: RWD power=${power.rwd.maxBetaDeg.toFixed(0)}deg lift=${lift.rwd.maxBetaDeg.toFixed(0)}deg; FWD power=${power.fwd.maxBetaDeg.toFixed(0)}deg lift=${lift.fwd.maxBetaDeg.toFixed(0)}deg; AWD power=${power.awd.maxBetaDeg.toFixed(0)}deg`);
  assert.ok(accel.awd > accel.fwd && accel.fwd > accel.rwd, 'AWD launches hardest, RWD softest off the line');
  assert.ok(top.rwd > top.fwd && top.rwd > top.awd, 'RWD should have the highest top speed');
  assert.ok(power.rwd.maxBetaDeg > power.fwd.maxBetaDeg + 2 && power.rwd.maxBetaDeg > power.awd.maxBetaDeg + 2,
    'RWD should slide more on power than FWD/AWD');
  assert.ok(Math.abs(power.fwd.v.yaw) < Math.abs(lift.fwd.v.yaw), 'FWD should push wide under power (understeer)');
  assert.ok(Math.abs(power.awd.v.yaw) < Math.abs(lift.awd.v.yaw), 'AWD should understeer slightly on power');
  assert.ok(Math.abs(lift.rwd.maxBetaDeg) > Math.abs(power.rwd.maxBetaDeg), 'RWD lift-off should loosen the tail further');
  assert.ok(hb.rwd.maxBetaDeg > hb.fwd.maxBetaDeg && hb.rwd.maxBetaDeg > hb.awd.maxBetaDeg,
    'RWD handbrake should rotate most');
  assert.ok(power.rwd.maxRoll > 0.04, 'cars should roll in corners');
  assert.ok(hb.rwd.v.grounded, 'handbrake slide should stay controllable');
}

// Surfaces: loose dirt and rough ground reduce grip and speed.
{
  const out = {};
  for (const surface of ['gravel', 'dirt', 'rough']) {
    const tr = makeStraightTrack(2000, surface);
    const r = syntheticRun('awd', { steer: 1, throttle: 1, brake: 0 }, 1, 20, tr);
    out[surface] = { speed: r.v.speedKmh, slide: r.maxBetaDeg };
  }
  console.log(`surfaces: gravel=${out.gravel.speed.toFixed(0)}km/h/${out.gravel.slide.toFixed(0)}deg dirt=${out.dirt.speed.toFixed(0)}km/h/${out.dirt.slide.toFixed(0)}deg rough=${out.rough.speed.toFixed(0)}km/h/${out.rough.slide.toFixed(1)}deg`);
  assert.ok(out.gravel.speed > out.dirt.speed && out.dirt.speed > out.rough.speed, 'gravel > dirt > rough for drive speed');
  assert.ok(out.rough.slide > out.gravel.slide, 'rough surface should slide more than gravel');
}

// Brake / reverse / throttle out of reverse.
{
  const tr = makeStraightTrack();
  const v = createVehicle(tr, 'rwd');
  for (let i = 0; i < 120 * 3; i++) stepVehicle(v, { steer: 0, throttle: 0, brake: 1 }, DT, tr);
  assert.ok(v.vf < -1, 'brake should reverse at a standstill');
  for (let i = 0; i < 120 * 2; i++) stepVehicle(v, { steer: 0, throttle: 1, brake: 0 }, DT, tr);
  assert.ok(v.vf > 0, 'throttle should brake out of reverse');
  console.log('brake/reverse: ok');
}

// Off-road: no invisible barrier/reset; gradual slowdown; no damage from grass.
{
  const tr = makeStraightTrack();
  const v = createVehicle(tr, 'rwd');
  v.yaw = 0.5;
  v.vx = Math.sin(v.yaw) * 22;
  v.vz = Math.cos(v.yaw) * 22;
  v.vf = 22;
  let maxD = 0;
  let walls = 0;
  let treed = 0;
  for (let i = 0; i < 120 * 6; i++) {
    const events = stepVehicle(v, { steer: 0, throttle: 1, brake: 0 }, DT, tr);
    for (const e of events) {
      if (e.type === 'wall' || e.type === 'barrier') walls++;
      if (e.type === 'tree') treed++;
    }
    maxD = Math.max(maxD, Math.abs(v.d));
    assert.ok(Number.isFinite(v.x + v.z + v.s + v.d), 'off-road state must stay finite');
  }
  console.log(`off-road: max offset=${maxD.toFixed(1)}m speed=${v.speedKmh.toFixed(0)}km/h walls=${walls} damage=${v.damage}`);
  assert.ok(maxD > 12, 'car should be able to drive far off the road');
  assert.ok(v.s > 30, 'car should keep progressing far off-road without resetting');
  assert.equal(walls, 0, 'there should be no outside barriers');
  assert.equal(treed, 0, 'empty test field has no trees');
  assert.equal(v.damage, 0, 'off-road terrain itself should not damage the car');
  assert.ok(v.offroad, 'car should be flagged off-road');
  assert.ok(v.speed > 0.5 && v.speed < 12, 'far off-road speed should be gently capped, not stopped');
}

// Tree impact: strong bounce, slowdown and damage.
{
  const tr = makeStraightTrack();
  const tree = { x: 0, z: 70, y: 0, r: 0.6, sc: 1 };
  tr.trees = [tree];
  tr.treeGrid = new Map();
  tr.treeGrid.set('0,' + Math.floor(70 / 8), [0]);
  const v = createVehicle(tr, 'rwd');
  v.z = 50; v.s = 50; v.idx = 25;
  v.vz = 20; v.vf = 20;
  let hit = null;
  for (let i = 0; i < 120 * 2 && !hit; i++) {
    const events = stepVehicle(v, { steer: 0, throttle: 0, brake: 0 }, DT, tr);
    hit = events.find((e) => e.type === 'tree') || null;
  }
  assert.ok(hit, 'car should collide with a tree in its path');
  console.log(`tree hit: impact=${hit.impact.toFixed(1)}m/s speed=${v.speedKmh.toFixed(0)}km/h damage=${v.damage.toFixed(0)} bounceVz=${v.vz.toFixed(1)}`);
  assert.ok(hit.impact > 10, 'impact should register meaningful speed');
  assert.ok(v.damage >= 10, 'tree hit should damage the car');
  assert.ok(v.vz < -0.5, 'tree hit should bounce the car back');
  assert.ok(v.speed < 8, 'tree hit should scrub most speed');
  assert.ok(v.hitCooldown > 0, 'hit cooldown should prevent multi-hit stacking');
  const before = v.damage;
  for (let i = 0; i < 120; i++) stepVehicle(v, { steer: 0, throttle: 0, brake: 0 }, DT, tr);
  assert.ok(Number.isFinite(v.x + v.z + v.speed), 'car should recover after tree hit');
  assert.ok(v.z < 69, 'bounce should push the car clear of the tree');
  assert.ok(v.damage === before, 'no extra damage once clear of tree');
  assert.ok(v.hitCooldown === 0, 'hit cooldown should expire');
}

// Damaged cars lose a little top speed.
{
  const tr = makeStraightTrack();
  const clean = syntheticRun('awd', { steer: 0, throttle: 1, brake: 0 }, 8);
  const damaged = createVehicle(tr, 'awd');
  damaged.damage = 80;
  for (let i = 0; i < 120 * 8; i++) stepVehicle(damaged, { steer: 0, throttle: 1, brake: 0 }, DT, tr);
  assert.ok(damaged.speedKmh < clean.v.speedKmh, 'damage should reduce performance');
  console.log(`damage effect: clean=${clean.v.speedKmh.toFixed(1)}km/h damaged=${damaged.speedKmh.toFixed(1)}km/h`);
}

console.log('all tests passed');
