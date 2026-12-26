// Ridgeline Rally — game controller: random stages, car select, countdown, race timer,
// HUD, co-driver pacenotes, touch input and finish/restart flow.
import { createStage } from './track.js';
import { createVehicle, placeVehicle, stepVehicle, MAX_SPEED } from './physics.js';
import { CAR_SPECS, getCarSpec } from './cars.js';
import { GameRenderer } from './render.js';
import { GameAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const BEST_KEY = 'ridgeline-rally:best:forest:v1';
const FIXED_STEP = 1 / 120;

function loadBest() {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const t = raw == null ? NaN : Number(raw);
    return Number.isFinite(t) && t > 0 ? t : null;
  } catch {
    return null;
  }
}
function saveBest(t) {
  try {
    localStorage.setItem(BEST_KEY, String(t));
  } catch {
    /* storage can be unavailable */
  }
}
function formatTime(t) {
  if (!isFinite(t) || t < 0) t = 0;
  const cs = Math.floor(t * 100 + 1e-6);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
function bestText() {
  return state.best == null ? '--:--.--' : formatTime(state.best);
}
function setText(el, text) {
  if (!el) return;
  if (el._txt !== text) {
    el._txt = text;
    el.textContent = text;
  }
}
function setStyle(el, prop, value) {
  if (!el) return;
  const cache = el._css || (el._css = {});
  if (cache[prop] !== value) {
    cache[prop] = value;
    el.style[prop] = value;
  }
}

const canvas = $('game');
const loadingFill = $('loading-fill');
const loadingText = $('loading-text');
const menuBest = $('menu-best');
const menuHint = $('menu-hint');
const menuStageName = $('menu-stage-name');
const menuBlurb = $('menu-blurb');
const menuMeta = $('menu-meta');
const carSelect = $('car-select');
const startBtn = $('start-btn');
const hudTime = $('hud-time');
const hudBest = $('hud-best');
const hudSpeed = $('hud-speed');
const hudStageName = $('hud-stage-name');
const hudProgressFill = $('hud-progress-fill');
const hudProgressDot = $('hud-progress-dot');
const hudDamageFill = $('hud-damage-fill');
const hudDamageText = $('hud-damage-text');
const hudOffroad = $('hud-offroad');
const hudCallout = $('hud-callout');
const countdown = $('countdown');
const countdownText = $('countdown-text');
const finishScreen = $('finish-screen');
const finishTime = $('finish-time');
const finishBest = $('finish-best');
const retryBtn = $('retry-btn');

const state = {
  screen: 'loading',
  track: null,
  renderer: null,
  v: null,
  audio: new GameAudio(),
  best: loadBest(),
  selectedCar: CAR_SPECS[0].id,
  elapsed: 0,
  finalTime: 0,
  newBest: false,
  countdownT: 0,
  cdLabel: '',
  goT: 0,
  finishDelay: 0,
  acc: 0,
  last: 0,
  raf: 0,
  keys: new Set(),
  touch: { left: false, right: false, gas: false, brake: false, handbrake: false },
  touchUi: false,
  noteIdx: 0,
  calloutT: 0,
  calloutGap: 0,
  lastCallout: '',
  noteLog: [],
  stageCount: 0,
};

function setScreen(screen) {
  state.screen = screen;
  document.body.dataset.screen = screen;
}

// ---------- menu + HUD ----------
function updateBestLabels() {
  setText(menuBest, bestText());
  setText(hudBest, bestText());
}

function updateMenuInfo() {
  const t = state.track;
  if (!t) return;
  const s = t.stats || {};
  setText(menuStageName, t.name);
  setText(hudStageName, t.name);
  const lengthType = t.length < 1000 ? 'Short, punchy' : t.length > 1450 ? 'Long and demanding' : 'Fast and flowing';
  const spec = getCarSpec(state.selectedCar);
  setText(menuBlurb,
    `${lengthType} gravel forest route: ${s.corners || 0} corners, ${s.hairpins || 0} hairpin${s.hairpins === 1 ? '' : 's'}, ` +
    `${s.banked || 0} banked bends, ${s.jumps || 0} crest jump${s.jumps === 1 ? '' : 's'} and rolling hills. ` +
    `Driving the ${spec.cls} ${spec.name}.`);
  if (menuMeta) {
    menuMeta.innerHTML =
      `<span>${(t.length / 1000).toFixed(2)} KM</span>` +
      '<span>GRAVEL / DIRT</span>' +
      `<span>${s.corners || 0} CORNERS</span>` +
      `<span>${s.hairpins || 0} HAIRPIN${s.hairpins === 1 ? '' : 'S'}</span>` +
      `<span>${s.jumps || 0} JUMP${s.jumps === 1 ? '' : 'S'}</span>`;
  }
}

function updateHud() {
  const v = state.v;
  if (!v || !state.track) return;
  const showFinal = state.screen === 'finishing' || state.screen === 'finished';
  setText(hudTime, formatTime(showFinal ? state.finalTime : state.elapsed));
  setText(hudSpeed, String(Math.round(v.speedKmh || 0)));
  const frac = clamp(v.s / state.track.finishS, 0, 1);
  const pct = `${(frac * 100).toFixed(1)}%`;
  setStyle(hudProgressFill, 'width', pct);
  setStyle(hudProgressDot, 'left', pct);
  const dmg = Math.round(clamp(v.damage || 0, 0, 100));
  setStyle(hudDamageFill, 'width', `${dmg}%`);
  setText(hudDamageText, `${dmg}%`);
  if (hudOffroad) hudOffroad.classList.toggle('show', !!v.offroad && state.screen === 'race');
}

function setLoading(frac, text) {
  if (loadingFill) loadingFill.style.width = `${Math.round(clamp(frac, 0, 1) * 100)}%`;
  if (text) setText(loadingText, text);
}

function updateTouchUi() {
  state.touchUi = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 900;
  document.body.classList.toggle('touch-ui', state.touchUi);
  setText(menuHint, state.touchUi
    ? 'ON-SCREEN CONTROLS TO DRIVE · TAP START FOR A NEW ROUTE'
    : 'ARROWS / WASD TO DRIVE · SPACE HANDBRAKE · ENTER TO START');
}

function selectCar(id) {
  const spec = getCarSpec(id);
  state.selectedCar = spec.id;
  if (carSelect) {
    for (const btn of carSelect.querySelectorAll('[data-car]')) {
      btn.setAttribute('aria-checked', btn.dataset.car === spec.id ? 'true' : 'false');
    }
  }
  if (state.renderer) state.renderer.setCar(spec.id);
  updateMenuInfo();
}

// ---------- input ----------
function readInput() {
  const k = state.keys;
  const t = state.touch;
  const left = k.has('ArrowLeft') || k.has('KeyA') || t.left;
  const right = k.has('ArrowRight') || k.has('KeyD') || t.right;
  const throttle = k.has('ArrowUp') || k.has('KeyW') || t.gas ? 1 : 0;
  const brake = k.has('ArrowDown') || k.has('KeyS') || t.brake ? 1 : 0;
  const handbrake = k.has('Space') || t.handbrake ? 1 : 0;
  return { steer: (right ? 1 : 0) - (left ? 1 : 0), throttle, brake, handbrake };
}

function clearInputs() {
  state.keys.clear();
  for (const key of Object.keys(state.touch)) state.touch[key] = false;
  document.querySelectorAll('.touch-btn.held').forEach((el) => el.classList.remove('held'));
}

function onKeyDown(e) {
  if (e.code === 'Enter') {
    if (state.screen === 'menu' || state.screen === 'finished') {
      e.preventDefault();
      startRun();
    }
    return;
  }
  if (e.code === 'KeyR' && (state.screen === 'race' || state.screen === 'countdown')) {
    e.preventDefault();
    beginCountdown();
    return;
  }
  const driveCodes = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'Space'];
  if (!driveCodes.includes(e.code)) return;
  e.preventDefault();
  state.audio.unlock();
  if (e.repeat) return;
  state.keys.add(e.code);
}

function onKeyUp(e) {
  state.keys.delete(e.code);
}

function bindTouchButton(btn) {
  const key = btn.dataset.touch;
  const press = (e) => {
    e.preventDefault();
    state.audio.unlock();
    state.touch[key] = true;
    btn.classList.add('held');
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      /* pointer capture is optional */
    }
  };
  const release = () => {
    state.touch[key] = false;
    btn.classList.remove('held');
  };
  btn.addEventListener('pointerdown', press);
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('lostpointercapture', release);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---------- co-driver pacenotes ----------
function resetPacenotes() {
  state.noteIdx = 0;
  state.calloutT = 0;
  state.calloutGap = 0;
  state.lastCallout = '';
  state.noteLog = [];
  if (hudCallout) hudCallout.classList.remove('show');
}

function showCallout(text) {
  setText(hudCallout, text);
  if (hudCallout) {
    hudCallout.classList.remove('show');
    void hudCallout.offsetWidth;
    hudCallout.classList.add('show');
  }
  state.calloutT = 2.4;
  state.calloutGap = 0.85;
  state.lastCallout = text;
  state.noteLog.push({ s: state.v ? state.v.s : 0, text });
}

function updatePacenotes(dt) {
  if (state.screen !== 'race') return;
  state.calloutGap -= dt;
  if (state.calloutT > 0) {
    state.calloutT -= dt;
    if (state.calloutT <= 0 && hudCallout) hudCallout.classList.remove('show');
  }
  const notes = state.track && state.track.pacenotes;
  const v = state.v;
  if (!notes || !v) return;
  while (state.noteIdx < notes.length && notes[state.noteIdx].s < v.s - 14) state.noteIdx++;
  if (state.calloutGap > 0 || state.noteIdx >= notes.length) return;
  const note = notes[state.noteIdx];
  const dist = note.s - v.s;
  const speed = Math.max(v.speed, 8);
  const look = clamp(speed * 2.7 + 14, 30, 78);
  if (dist <= look) {
    state.audio.callout(note.text);
    showCallout(note.text);
    state.noteIdx++;
  }
}

// ---------- countdown / race flow ----------
function setCountdownLabel(label, extra = '') {
  countdownText.textContent = label;
  countdownText.className = `countdown-text ${extra}`.trim();
  void countdownText.offsetWidth;
  countdownText.classList.add('pop');
}

function beginCountdown() {
  clearInputs();
  state.v = createVehicle(state.track, state.selectedCar);
  state.elapsed = 0;
  state.finalTime = 0;
  state.newBest = false;
  state.countdownT = 0;
  state.goT = 0;
  state.finishDelay = 0;
  state.acc = 0;
  state.cdLabel = '3';
  resetPacenotes();
  state.audio.stopVoice();
  if (state.renderer) {
    state.renderer.setCar(state.selectedCar);
    state.renderer.snapCamera();
  }
  countdown.classList.add('show');
  setCountdownLabel('3');
  setScreen('countdown');
  state.audio.unlock();
  state.audio.beep(440, 0.1, 0.11);
  updateBestLabels();
  updateHud();
}

function beginRace() {
  setScreen('race');
  state.elapsed = 0;
  state.goT = 0.8;
  state.acc = 0;
  state.cdLabel = 'GO';
  setCountdownLabel('GO!', 'go');
  state.audio.beep(880, 0.3, 0.13);
  updateHud();
}

function buildNewStage() {
  state.track = createStage();
  state.stageCount++;
  if (state.renderer) state.renderer.loadStage(state.track, state.selectedCar);
  updateMenuInfo();
}

function startRun() {
  if (state.screen !== 'menu' && state.screen !== 'finished') return;
  if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
  state.audio.unlock();
  // every new run gets a freshly generated route
  buildNewStage();
  beginCountdown();
}

function finishRace() {
  if (state.screen !== 'race') return;
  state.finalTime = state.elapsed;
  state.finishDelay = 0.85;
  setScreen('finishing');
  countdown.classList.remove('show');
  state.audio.stopVoice();
  state.audio.finishJingle();
  if (hudCallout) hudCallout.classList.remove('show');
  if (hudOffroad) hudOffroad.classList.remove('show');
  updateHud();
}

function showFinish() {
  const time = state.finalTime;
  if (time > 0 && (state.best == null || time < state.best)) {
    state.best = time;
    state.newBest = true;
    saveBest(time);
  } else {
    state.newBest = false;
  }
  setText(finishTime, formatTime(time));
  setText(finishBest, state.newBest ? 'NEW BEST!' : `BEST ${bestText()}`);
  updateBestLabels();
  setScreen('finished');
}

function handleEvents(events) {
  const v = state.v;
  if (state.renderer) state.renderer.onEvents(events, v);
  for (const ev of events) {
    if (ev.type === 'finish') finishRace();
    else if (ev.type === 'jump') state.audio.beep(190, 0.08, 0.05, 'triangle');
    else if (ev.type === 'tree') state.audio.beep(95, 0.16, 0.16, 'square');
  }
}

function updateCountdown(dt) {
  state.countdownT += dt;
  const labels = ['3', '2', '1'];
  const idx = Math.floor(state.countdownT / 0.6);
  if (idx < 3) {
    const label = labels[idx];
    if (label !== state.cdLabel) {
      state.cdLabel = label;
      setCountdownLabel(label);
      state.audio.beep(440, 0.1, 0.11);
    }
  } else {
    beginRace();
  }
}

function updateRace(dt, auto) {
  if (!state.v || !state.track) return;
  state.acc += dt;
  let steps = 0;
  while (state.acc >= FIXED_STEP && steps < 8) {
    state.acc -= FIXED_STEP;
    steps++;
    const input = auto || state.screen !== 'race'
      ? { steer: 0, throttle: 0, brake: 1, handbrake: 0 }
      : readInput();
    const events = stepVehicle(state.v, input, FIXED_STEP, state.track);
    if (events.length) handleEvents(events);
  }
  if (steps >= 8) state.acc = 0;
}

function tick(dt) {
  const scr = state.screen;
  if (scr === 'menu' || scr === 'loading') {
    state.audio.setEngine(0, 0, false);
    return;
  }
  if (scr === 'countdown') {
    updateCountdown(dt);
    const inp = readInput();
    state.audio.setEngine(inp.throttle * 0.22, inp.throttle, true);
    if (state.screen === 'countdown') updateHud();
    return;
  }
  if (scr === 'race') {
    state.elapsed += dt;
    if (state.goT > 0) {
      state.goT -= dt;
      if (state.goT <= 0) countdown.classList.remove('show');
    }
    updateRace(dt, false);
    if (state.screen === 'race') updatePacenotes(dt);
    const inp = readInput();
    state.audio.setEngine(state.v.speed / MAX_SPEED, inp.throttle, true);
    updateHud();
    return;
  }
  if (scr === 'finishing') {
    state.finishDelay -= dt;
    updateRace(dt, true);
    state.audio.setEngine(state.v.speed / MAX_SPEED, 0, true);
    if (state.screen === 'finishing') {
      updateHud();
      if (state.finishDelay <= 0) showFinish();
    }
    return;
  }
  if (scr === 'finished') {
    updateRace(dt, true);
    state.audio.setEngine(0, 0, false);
  }
}

function frame(now) {
  state.raf = requestAnimationFrame(frame);
  if (!state.last) state.last = now;
  let dt = (now - state.last) / 1000;
  state.last = now;
  if (!(dt > 0)) dt = 1 / 60;
  if (dt > 0.1) dt = 0.1;
  tick(dt);
  if (!state.renderer || !state.v || !state.track) return;
  const scr = state.screen;
  let mode = 'race';
  if (scr === 'menu' || scr === 'loading') mode = 'menu';
  else if (scr === 'countdown') mode = 'countdown';
  else if (scr === 'finishing' || scr === 'finished') mode = 'finishing';
  const inp = scr === 'race' ? readInput() : { throttle: 0, brake: scr === 'finishing' || scr === 'finished' ? 1 : 0 };
  state.renderer.update(dt, state.v, { mode, throttle: inp.throttle, brake: inp.brake });
  state.renderer.render();
}

// ---------- events + boot ----------
function bindEvents() {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearInputs);
  window.addEventListener('pointerdown', () => state.audio.unlock(), { passive: true });
  window.addEventListener('resize', () => {
    if (state.renderer) state.renderer.resize();
    updateTouchUi();
  });
  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      if (state.renderer) state.renderer.resize();
      updateTouchUi();
    }, 120);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInputs();
  });
  if (carSelect) {
    for (const btn of carSelect.querySelectorAll('[data-car]')) {
      btn.addEventListener('click', () => selectCar(btn.dataset.car));
    }
  }
  startBtn.addEventListener('click', startRun);
  retryBtn.addEventListener('click', startRun);
  finishScreen.addEventListener('click', startRun);
  for (const btn of document.querySelectorAll('[data-touch]')) bindTouchButton(btn);
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

async function boot() {
  setLoading(0.2, 'GENERATING STAGE…');
  try {
    await Promise.race([
      document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 700)),
    ]);
  } catch {
    /* fonts are optional */
  }
  await nextFrame();
  try {
    state.track = createStage();
    setLoading(0.55, 'PLANTING PINES…');
    await nextFrame();
    state.renderer = new GameRenderer(canvas, state.track, state.selectedCar);
    state.v = createVehicle(state.track, state.selectedCar);
    setLoading(0.88, 'CHECKING TYRES…');
    await nextFrame();
  } catch (err) {
    console.error(err);
    setText(loadingText, 'WEBGL NOT AVAILABLE — TRY ANOTHER BROWSER');
    return;
  }
  updateMenuInfo();
  updateBestLabels();
  updateTouchUi();
  setLoading(1, 'READY');
  state.last = performance.now();
  state.raf = requestAnimationFrame(frame);
  await nextFrame();
  await nextFrame();
  setScreen('menu');
}

bindEvents();
if (new URLSearchParams(location.search).has('debug')) {
  window.__rally = {
    state,
    cars: CAR_SPECS,
    selectCar,
    newStage(seed) {
      state.track = seed == null ? createStage() : createStage(seed);
      if (state.renderer) state.renderer.loadStage(state.track, state.selectedCar);
      state.v = createVehicle(state.track, state.selectedCar);
      updateMenuInfo();
      return state.track.seed;
    },
    teleport(s) {
      if (!state.v || !state.track || state.screen !== 'race') return false;
      placeVehicle(state.v, state.track, s);
      if (state.renderer) state.renderer.snapCamera();
      return true;
    },
  };
}
boot();
