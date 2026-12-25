// Ridgeline Rally — game controller: menus, input, co-driver notes, race flow and HUD.
import {
  STAGES, WEATHER_OPTIONS, generateStage, createEnvironment,
  COMPOUNDS, SUSPENSION_SETUPS, DIFFS, BASE_MU, WEATHER_GRIP,
} from './track.js';
import { CARS, DEFAULT_TUNE, DEFAULT_SETTINGS, getCar } from './cars.js';
import { createVehicle, stepVehicle, resetVehicleToTrack } from './physics.js';
import { RallyRenderer } from './render.js';
import { RallyAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const pad2 = (n) => String(n).padStart(2, '0');

const STORE_SETTINGS = 'ridgeline-rally:settings:v1';
const STORE_GARAGE = 'ridgeline-rally:garage:v1';
const STORE_BESTS = 'ridgeline-rally:bests:v1';

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage can be unavailable in private mode */
  }
}

// ---------- persisted preferences ----------
const savedSettings = loadJSON(STORE_SETTINGS, {}) || {};
const settings = { ...DEFAULT_SETTINGS, ...(typeof savedSettings === 'object' ? savedSettings : {}) };
if (!['auto', 'performance', 'quality'].includes(settings.quality)) settings.quality = 'auto';
if (!['chase', 'hood'].includes(settings.camera)) settings.camera = 'chase';
settings.tilt = !!settings.tilt;
settings.voice = !!settings.voice;
settings.sound = !!settings.sound;

const savedGarage = loadJSON(STORE_GARAGE, {}) || {};
const initialStage = STAGES.find((s) => s.id === savedGarage.stageId) || STAGES[0];
const initialTune = { ...DEFAULT_TUNE, ...(savedGarage.tune && typeof savedGarage.tune === 'object' ? savedGarage.tune : {}) };
if (!COMPOUNDS[initialTune.compound]) initialTune.compound = DEFAULT_TUNE.compound;
if (!SUSPENSION_SETUPS[initialTune.suspension]) initialTune.suspension = DEFAULT_TUNE.suspension;
if (!DIFFS[initialTune.diff]) initialTune.diff = DEFAULT_TUNE.diff;
const initialWeather = WEATHER_OPTIONS.some((w) => w.id === savedGarage.weather) ? savedGarage.weather : initialStage.weather;
const savedBests = loadJSON(STORE_BESTS, {});
const bests = savedBests && typeof savedBests === 'object' ? savedBests : {};

const state = {
  screen: 'loading',
  renderer: null,
  audio: new RallyAudio(),
  stageId: initialStage.id,
  carId: CARS.some((c) => c.id === savedGarage.carId) ? savedGarage.carId : CARS[0].id,
  weather: initialWeather,
  tune: initialTune,
  settings,
  bests,
  track: null,
  env: null,
  v: null,
  previewKey: '',
  previewTimer: 0,
  elapsed: 0,
  finalTime: 0,
  penalty: 0,
  countdownT: 0,
  goT: 0,
  cdLabel: '',
  finishT: 0,
  resumeScreen: 'race',
  notes: [],
  noteKey: -1,
  stuckT: 0,
  stuckWarned: false,
  cameraMode: settings.camera,
  modalOpen: false,
  touchUi: false,
  keys: new Set(),
  touch: { left: false, right: false, throttle: false, brake: false, handbrake: false },
  tilt: { zero: null, value: 0, listening: false },
  acc: 0,
  last: 0,
  raf: 0,
  results: null,
  hitToastAt: 0,
};

// ---------- DOM handles ----------
const canvas = $('game');
const loadingFill = $('loading-fill');
const loadingText = $('loading-text');
const menuScreen = $('menu-screen');
const stageList = $('stage-list');
const stageDetail = $('stage-detail');
const carList = $('car-list');
const carDetail = $('car-detail');
const footerInfo = $('footer-info');
const optionsModal = $('options-modal');

const hud = $('hud');
const hudTime = $('hud-time');
const hudDelta = $('hud-delta');
const hudPenalty = $('hud-penalty');
const hudProgressFill = $('hud-progress-fill');
const hudProgressCar = $('hud-progress-car');
const hudProgressCur = $('hud-progress-cur');
const hudRemaining = $('hud-remaining');
const hudSpeed = $('hud-speed');
const hudGear = $('hud-gear');
const rpmFill = $('rpm-fill');
const rpmLightsEl = $('rpm-lights');
const hudSurface = $('hud-surface');
const hudSurface2 = $('hud-surface2');
const dmgEngine = $('dmg-engine');
const dmgSuspension = $('dmg-suspension');
const dmgTyres = $('dmg-tyres');
const warnWrong = $('warning-wrongway');
const warnStuck = $('warning-stuck');
const hudRecover = $('hud-recover');
const noteCard = $('note-card');
const noteIcon = $('note-icon');
const noteGrade = $('note-grade');
const noteDir = $('note-dir');
const noteShape = $('note-shape');
const noteDist = $('note-dist');
const noteNext = $('note-next');
const noteBarFill = $('note-bar-fill');

const countdownEl = $('countdown');
const cdIntro = $('countdown-intro');
const cdText = $('countdown-text');
const pauseRecoverBtn = $('pause-recover');
const pauseTime = $('pause-time');
const pauseMeta = $('pause-meta');
const toasts = $('toasts');

const rpmLightEls = [];
for (let i = 0; i < 14; i++) {
  const el = document.createElement('i');
  rpmLightsEl.appendChild(el);
  rpmLightEls.push(el);
}

// ---------- tiny DOM / format helpers ----------
function setText(el, text) {
  if (!el) return;
  if (el._txt !== text) {
    el._txt = text;
    el.textContent = text;
  }
}
function setClass(el, name, on) {
  if (!el) return;
  if (el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on);
}
function setStyle(el, prop, value) {
  if (!el) return;
  const cache = el._css || (el._css = {});
  if (cache[prop] !== value) {
    cache[prop] = value;
    el.style[prop] = value;
  }
}
function forceLayout(el) {
  void el.offsetWidth;
}
function formatTime(t) {
  if (!isFinite(t) || t < 0) t = 0;
  const cs = Math.floor(t * 100 + 1e-6);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${m}:${pad2(s)}.${pad2(cs % 100)}`;
}
function formatShort(t) {
  if (!isFinite(t)) return '--';
  const cs = Math.floor(t * 100 + 1e-6);
  return `${Math.floor(cs / 6000)}:${pad2(Math.floor((cs % 6000) / 100))}`;
}
function formatDelta(d) {
  const sign = d < 0 ? '-' : '+';
  const a = Math.abs(d);
  if (a >= 60) {
    const m = Math.floor(a / 60);
    const r = a - m * 60;
    return `${sign}${m}:${r < 10 ? '0' : ''}${r.toFixed(2)}`;
  }
  return `${sign}${a.toFixed(2)}`;
}
function showToast(text, tone = '', duration = 1600) {
  if (!toasts) return;
  const el = document.createElement('div');
  el.className = `toast${tone ? ' ' + tone : ''}`;
  el.textContent = text;
  toasts.appendChild(el);
  while (toasts.children.length > 3) toasts.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 280);
  }, duration);
}
function setScreen(screen) {
  state.screen = screen;
  document.body.dataset.screen = screen;
}
function setLoading(frac, text) {
  if (loadingFill) loadingFill.style.width = `${Math.round(clamp(frac, 0, 1) * 100)}%`;
  if (text) setText(loadingText, text);
}
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
// ---------- menu rendering ----------
function currentStage() {
  return STAGES.find((s) => s.id === state.stageId) || STAGES[0];
}
function currentCar() {
  return getCar(state.carId);
}
function bestFor(stageId, weather) {
  return state.bests[`${stageId}:${weather}`] || null;
}
function selectionKey() {
  return [state.stageId, state.carId, state.weather, state.tune.compound, state.tune.suspension, state.tune.diff].join('|');
}
function saveGarage() {
  saveJSON(STORE_GARAGE, { stageId: state.stageId, carId: state.carId, weather: state.weather, tune: { ...state.tune } });
}
function saveSettings() {
  saveJSON(STORE_SETTINGS, {
    tilt: state.settings.tilt, voice: state.settings.voice, sound: state.settings.sound,
    quality: state.settings.quality, camera: state.settings.camera,
  });
}

function estimateGrip() {
  const stage = currentStage();
  const car = currentCar();
  const surf = stage.surface;
  const comp = COMPOUNDS[state.tune.compound] || COMPOUNDS.soft;
  const wg = WEATHER_GRIP[state.weather]?.[surf] ?? 1;
  let mu = (BASE_MU[surf] ?? 0.8) * wg * (comp.grip[surf] ?? 1) * (comp.weatherBonus[state.weather] ?? 1);
  if (state.tune.suspension === 'soft') mu *= surf === 'tarmac' ? 0.985 : 1.035;
  else if (state.tune.suspension === 'stiff') mu *= surf === 'tarmac' ? 1.03 : 0.975;
  return mu * car.grip;
}

const TUNE_GROUPS = [
  { key: 'compound', label: 'TYRE COMPOUND', options: Object.values(COMPOUNDS) },
  { key: 'suspension', label: 'SUSPENSION', options: Object.values(SUSPENSION_SETUPS) },
  { key: 'diff', label: 'DIFFERENTIAL', options: Object.values(DIFFS) },
];

function renderStageList() {
  stageList.innerHTML = STAGES.map((s) => {
    const b = bestFor(s.id, state.weather);
    const sel = s.id === state.stageId;
    return `<button type="button" class="stage-card${sel ? ' selected' : ''}" data-stage="${s.id}" role="option" aria-selected="${sel}">
      <span class="stage-num">${s.number}</span>
      <span class="stage-card-main"><span class="stage-card-name">${s.shortName}</span><span class="stage-card-region">${s.region} · ${s.surface.toUpperCase()}</span></span>
      <span class="stage-card-side"><span class="stage-len">${(s.length / 1000).toFixed(2)} KM</span>${b ? `<span class="stage-best">PB ${formatTime(b.time)}</span>` : ''}</span>
    </button>`;
  }).join('');
}

function renderStageDetail() {
  const stage = currentStage();
  const w = WEATHER_OPTIONS.find((o) => o.id === state.weather) || WEATHER_OPTIONS[0];
  const best = bestFor(stage.id, state.weather);
  const diffLabel = stage.difficulty <= 1 ? 'EASY' : stage.difficulty === 2 ? 'MEDIUM' : 'HARD';
  stageDetail.innerHTML = `
    <div class="detail-title-row"><h3>${stage.name}</h3><span class="tag tag-${stage.surface}">${stage.surface.toUpperCase()}</span></div>
    <p class="detail-blurb">${stage.blurb}</p>
    <div class="meta-grid">
      <div class="meta"><span>LENGTH</span><b>${(stage.length / 1000).toFixed(2)} KM</b></div>
      <div class="meta"><span>DIFFICULTY</span><b>${diffLabel}</b></div>
      <div class="meta"><span>CRESTS</span><b>${stage.crestCount}</b></div>
      <div class="meta"><span>GOLD TIME</span><b>${formatShort(stage.target.gold)}</b></div>
    </div>
    <div>
      <div class="field-label">CONDITIONS <span>${w.desc}</span></div>
      <div class="weather-options">${WEATHER_OPTIONS.map((o) => `<button type="button" class="weather-btn${o.id === state.weather ? ' selected' : ''}" data-weather="${o.id}" aria-pressed="${o.id === state.weather}"><span class="w-icon w-${o.id}"></span>${o.name}</button>`).join('')}</div>
    </div>
    <div class="notes-box"><span class="notes-label">RECCE NOTES</span><p>${stage.notes}</p></div>
    <div class="best-line">${best ? `PERSONAL BEST <b>${formatTime(best.time)}</b> · ${getCar(best.carId).name}` : 'NO TIME SET — SET THE PACE'}</div>
  `;
}

function renderCarList() {
  carList.innerHTML = CARS.map((c) => {
    const sel = c.id === state.carId;
    return `<button type="button" class="car-card${sel ? ' selected' : ''}" data-car="${c.id}" role="option" aria-selected="${sel}">
      <span class="car-swatch" style="--c1:${c.livery.body};--c2:${c.livery.accent};--c3:${c.livery.secondary}"><span class="car-num">${c.number}</span></span>
      <span class="car-card-copy"><span class="car-card-name">${c.name}</span><span class="car-card-tag">${c.drivetrain} · ${c.tagline.toUpperCase()}</span></span>
    </button>`;
  }).join('');
}

function renderCarDetail() {
  const car = currentCar();
  const stats = Object.entries(car.stats).map(([name, value]) =>
    `<div class="stat"><span class="stat-name">${name}</span><div class="stat-bar"><i style="width:${clamp(value, 0, 100)}%"></i></div><span class="stat-val">${value}</span></div>`
  ).join('');
  carDetail.innerHTML = `
    <div class="car-detail-head"><div><h3>${car.name}</h3><p class="car-tagline">#${car.number} · ${car.tagline.toUpperCase()}</p></div><span class="badge-drive badge-${car.drivetrainKey}">${car.drivetrain}</span></div>
    <p class="detail-blurb">${car.blurb}</p>
    <div class="stats">${stats}</div>
    <div class="specs"><div><span>POWER</span><b>${car.powerHp} HP</b></div><div><span>TORQUE</span><b>${car.torque} NM</b></div><div><span>MASS</span><b>${car.mass} KG</b></div><div><span>REDLINE</span><b>${car.redline} RPM</b></div></div>
    <div class="tip-box"><span>DRIVER TIP</span><p>${car.handlingTip}</p></div>
  `;
}

function renderTune() {
  for (const group of TUNE_GROUPS) {
    const current = group.options.find((o) => o.id === state.tune[group.key]) || group.options[0];
    const box = $('tune-options-' + group.key);
    box.innerHTML = group.options.map((o) =>
      `<button type="button" class="seg-btn${o.id === current.id ? ' selected' : ''}" data-tune-group="${group.key}" data-tune-value="${o.id}" aria-pressed="${o.id === current.id}">${o.name}</button>`
    ).join('');
    setText($('tune-desc-' + group.key), current.desc);
    setText($('tune-current-' + group.key), current.name);
  }
}

function renderGrip() {
  const stage = currentStage();
  const mu = estimateGrip();
  const pct = clamp(mu / 1.15, 0.05, 1) * 100;
  const label = mu >= 0.95 ? 'HIGH' : mu >= 0.7 ? 'MEDIUM' : mu >= 0.5 ? 'SLIPPERY' : 'ICE-LIKE';
  const cls = mu >= 0.95 ? '' : mu >= 0.7 ? 'med' : 'low';
  const labelEl = $('grip-label');
  setText(labelEl, label);
  labelEl.className = cls;
  const fill = $('grip-fill');
  fill.className = cls;
  setStyle(fill, 'width', `${pct.toFixed(0)}%`);
  setText($('grip-value'), `${mu.toFixed(2)} μ`);
  setText($('grip-detail'), `${stage.surface.toUpperCase()} · ${state.tune.compound.toUpperCase()} · ${state.tune.suspension.toUpperCase()}`);
  setText($('tune-car-tip'), currentCar().handlingTip);
}

function renderMenu() {
  const stage = currentStage();
  const car = currentCar();
  renderStageList();
  renderStageDetail();
  renderCarList();
  renderCarDetail();
  renderTune();
  renderGrip();
  setText(footerInfo, `STAGE ${stage.number} ${stage.shortName} · ${state.weather.toUpperCase()} · ${car.name} · ${state.tune.compound.toUpperCase()} TYRES`);
}

function schedulePreview() {
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(() => {
    if (state.screen === 'menu') {
      try {
        ensureWorld();
      } catch (err) {
        console.error(err);
        showToast('STAGE PREVIEW FAILED', 'warn', 2200);
      }
    }
  }, 90);
}

function onSelectionChanged() {
  saveGarage();
  renderMenu();
  schedulePreview();
}

function onMenuClick(e) {
  const stageBtn = e.target.closest('[data-stage]');
  if (stageBtn) {
    const id = stageBtn.dataset.stage;
    if (id !== state.stageId) {
      state.stageId = id;
      state.weather = currentStage().weather;
      state.audio.unlock();
      state.audio.click();
      onSelectionChanged();
    }
    return;
  }
  const weatherBtn = e.target.closest('[data-weather]');
  if (weatherBtn) {
    const w = weatherBtn.dataset.weather;
    if (w !== state.weather && WEATHER_OPTIONS.some((o) => o.id === w)) {
      state.weather = w;
      state.audio.unlock();
      state.audio.click();
      onSelectionChanged();
    }
    return;
  }
  const carBtn = e.target.closest('[data-car]');
  if (carBtn) {
    const id = carBtn.dataset.car;
    if (id !== state.carId && CARS.some((c) => c.id === id)) {
      state.carId = id;
      state.audio.unlock();
      state.audio.click();
      onSelectionChanged();
    }
    return;
  }
  const tuneBtn = e.target.closest('[data-tune-group]');
  if (tuneBtn) {
    const group = tuneBtn.dataset.tuneGroup;
    const value = tuneBtn.dataset.tuneValue;
    if (state.tune[group] !== value) {
      state.tune[group] = value;
      state.audio.unlock();
      state.audio.click();
      onSelectionChanged();
    }
  }
}
// ---------- world & race flow ----------
function ensureWorld() {
  const key = selectionKey();
  if (state.previewKey === key && state.track && state.env && state.v) return false;
  const stage = currentStage();
  const car = currentCar();
  const track = generateStage(stage);
  const env = createEnvironment(track, {
    weather: state.weather, car, tune: { ...state.tune }, settings: { ...state.settings },
  });
  state.track = track;
  state.env = env;
  state.v = createVehicle(env, car);
  state.renderer.buildStage(track, env, { cameraMode: 'chase' });
  state.previewKey = key;
  return true;
}

function resetRendererState(camMode = state.cameraMode) {
  const r = state.renderer;
  if (!r) return;
  for (const p of r.particles) p.active = false;
  if (r._updateParticles) r._updateParticles(0);
  r.shake = 0;
  r.camInit = false;
  r._fovInit = false;
  r.attractT = 0;
  r.dustAcc = 0;
  r.chipAcc = 0;
  r.viewShiftOffset = 0;
  if (r.camera && r.camera.view && r.camera.view.enabled) r.camera.clearViewOffset();
  r.cameraMode = camMode;
  if (state.v) {
    r.chaseYaw = state.v.yaw;
    r.chaseYaw = state.v.yaw;
    r.camPos.set(state.v.x - Math.sin(state.v.yaw) * 6.5, state.v.y + 2.4, state.v.z - Math.cos(state.v.yaw) * 6.5);
    r.camLook.set(state.v.x + Math.sin(state.v.yaw) * 2.5, state.v.y + 0.72, state.v.z + Math.cos(state.v.yaw) * 2.5);
  }
}

function snapCameraToCar() {
  const r = state.renderer;
  if (!r || !state.v) return;
  r.shake = 0;
  r.camInit = false;
  r._fovInit = false;
  r.chaseYaw = state.v.yaw;
  r.camLook.set(state.v.x, state.v.y + 0.75, state.v.z);
}

function populateHudStatic() {
  const stage = currentStage();
  setText($('hud-stage-num'), `STAGE ${stage.number}`);
  setText($('hud-stage-name'), stage.name);
  setText($('hud-progress-total'), `${(stage.length / 1000).toFixed(2)} KM`);
  setText($('hud-gold'), formatShort(stage.target.gold));
  setText($('hud-silver'), formatShort(stage.target.silver));
  setText($('hud-bronze'), formatShort(stage.target.bronze));
  setText($('hud-weather'), state.weather.toUpperCase());
  setText($('warning-stuck-text'), state.touchUi ? 'TAP ↺ TO RECOVER' : 'PRESS R TO RECOVER');
  hudTime._txt = undefined;
  hudDelta._txt = undefined;
  hudSpeed._txt = undefined;
  hudGear._txt = undefined;
  hudSurface._txt = undefined;
  hudSurface2._txt = undefined;
}

function prepareRace() {
  const stage = currentStage();
  const car = currentCar();
  state.v = createVehicle(state.env, car);
  state.notes = state.track.paceNotes.map((n) => ({ ...n, spoken: false }));
  state.elapsed = 0;
  state.finalTime = 0;
  state.penalty = 0;
  state.countdownT = 0;
  state.goT = 0;
  state.cdLabel = '';
  state.finishT = 0;
  state.stuckT = 0;
  state.stuckWarned = false;
  state.noteKey = -1;
  state.acc = 0;
  state.results = null;
  state.tilt.zero = null;
  state.tilt.value = 0;
  state.v.rpm = car.idle;
  state.last = performance.now();
  resetRendererState(state.cameraMode);

  populateHudStatic();
  setText($('cd-stage-num'), `STAGE ${stage.number}`);
  setText($('cd-stage-name'), stage.name);
  setText($('cd-stage-meta'), `${(stage.length / 1000).toFixed(2)} KM · ${stage.surface.toUpperCase()} · ${state.weather.toUpperCase()}`);
  cdIntro.classList.add('show');
  cdText.textContent = '';
  cdText.className = 'countdown-text';
  countdownEl.classList.add('active');
  setScreen('countdown');
  state.audio.unlock();
  state.audio.speakCancel();
  state.audio.startEngine();
  updateHud();
}

async function withLoading(text, fn) {
  setLoading(0.32, text);
  setScreen('loading');
  await nextFrame();
  await nextFrame();
  try {
    fn();
    setLoading(1, 'READY');
  } catch (err) {
    console.error(err);
    showToast('STAGE BUILD FAILED', 'warn', 2400);
    setScreen('menu');
    renderMenu();
  }
}

async function startFromMenu() {
  if (state.screen !== 'menu' || state.modalOpen) return;
  state.audio.unlock();
  state.audio.click();
  clearTimeout(state.previewTimer);
  if (state.previewKey === selectionKey() && state.track && state.env && state.v) {
    prepareRace();
    return;
  }
  await withLoading('BUILDING STAGE…', () => {
    ensureWorld();
    prepareRace();
  });
}

const CD_INTRO = 1.15;
const CD_STEP = 0.66;
function updateCountdown(dt) {
  state.countdownT += dt;
  const t = state.countdownT;
  if (t < CD_INTRO) {
    if (!cdIntro.classList.contains('show')) cdIntro.classList.add('show');
    if (cdText.textContent) {
      cdText.textContent = '';
      cdText.className = 'countdown-text';
    }
  } else {
    cdIntro.classList.remove('show');
    const n = 3 - Math.floor((t - CD_INTRO) / CD_STEP);
    if (n >= 1) {
      const label = String(n);
      if (state.cdLabel !== label) {
        state.cdLabel = label;
        cdText.textContent = label;
        cdText.className = 'countdown-text';
        forceLayout(cdText);
        cdText.classList.add('pop');
        state.audio.beep(480, 0.13, 'square', 0.11);
      }
    } else {
      beginRace();
      return;
    }
  }
  // free-revving on the line: physics is paused but the engine, steering and HUD stay alive
  const inp = readInput();
  const v = state.v;
  const car = state.env.car;
  const idleRpm = car.idle + (inp.brake ? 900 : 0);
  const targetRpm = inp.throttle ? car.redline * (0.84 + 0.04 * Math.sin(t * 34)) : idleRpm;
  v.rpm += (targetRpm - v.rpm) * Math.min(1, dt * 9);
  v.throttle = inp.throttle;
  v.brake = inp.brake;
  v.handbrake = inp.handbrake;
  v.steer = inp.steer;
  v.steerAngle = inp.steer * car.baseSteer * 0.5;
  v.speed = 0;
  v.speedKmh = 0;
  v.slipAngleF = 0;
  v.slipAngleR = 0;
  v.beta = 0;
  v.accLat = 0;
  v.accLong = 0;
  v.yawRate = 0;
  v.wrongWay = false;
}

function beginRace() {
  setScreen('race');
  state.elapsed = 0;
  state.goT = 0.9;
  state.acc = 0;
  cdText.textContent = 'GO!';
  cdText.className = 'countdown-text go';
  forceLayout(cdText);
  cdText.classList.add('pop');
  state.audio.beep(880, 0.36, 'square', 0.13);
}

const FIXED_STEP = 1 / 120;
function updateRace(dt) {
  if (state.screen !== 'race' && state.screen !== 'finishing') return;
  state.acc += dt;
  let steps = 0;
  while (state.acc >= FIXED_STEP && steps < 14 && (state.screen === 'race' || state.screen === 'finishing')) {
    state.acc -= FIXED_STEP;
    steps++;
    stepGame(FIXED_STEP);
  }
  if (steps >= 14) state.acc = 0;
  if (state.screen === 'finishing') {
    state.finishT -= dt;
    if (state.finishT <= 0) showResults();
  }
}

function stepGame(dt) {
  const v = state.v;
  const env = state.env;
  let input;
  if (state.screen === 'finishing') {
    input = { steer: 0, throttle: 0, brake: 0.45, handbrake: 0 };
  } else {
    input = readInput();
    state.elapsed += dt;
  }
  const events = stepVehicle(v, input, dt, env);
  if (events.length) handleEvents(events);
  if (state.screen === 'race') {
    if (v.speed < 1.2 && !v.finished) {
      state.stuckT += dt;
      if (state.stuckT > 4.2 && !state.stuckWarned) {
        state.stuckWarned = true;
        showToast(state.touchUi ? 'STUCK? TAP ↺ TO RECOVER' : 'STUCK? PRESS R TO RECOVER', '', 2200);
      }
    } else {
      state.stuckT = 0;
    }
  }
}

function handleEvents(events) {
  const v = state.v;
  const env = state.env;
  state.renderer.handleEvents(events, v, env);
  for (const ev of events) {
    if (ev.type === 'collision') {
      state.audio.thud(Math.min(10, Math.max(2, ev.impact)));
      const now = performance.now();
      if (ev.impact > 4 && now - state.hitToastAt > 1600) {
        state.hitToastAt = now;
        showToast('BARRIER HIT', 'warn', 900);
      }
    } else if (ev.type === 'landing') {
      if (ev.impact > 2) state.audio.thud(Math.min(8, ev.impact * 0.8));
    } else if (ev.type === 'takeoff') {
      state.audio.beep(170, 0.07, 'sine', 0.045);
    } else if (ev.type === 'shift') {
      state.audio.beep(ev.dir > 0 ? 230 : 170, 0.035, 'square', 0.02);
    } else if (ev.type === 'reverse') {
      showToast('REVERSE GEAR', '', 800);
    } else if (ev.type === 'finish' && state.screen === 'race') {
      finishRace();
    }
  }
}

function finishRace() {
  if (state.screen !== 'race') return;
  state.finalTime = state.elapsed;
  state.finishT = 1.25;
  setScreen('finishing');
  state.audio.speakCancel();
  state.audio.beep(1040, 0.5, 'square', 0.12);
  setText(hudTime, formatTime(state.finalTime));
}

function computeResults() {
  const stage = currentStage();
  const v = state.v;
  const time = state.finalTime;
  const t = stage.target;
  const medal = time <= t.gold ? 'GOLD' : time <= t.silver ? 'SILVER' : time <= t.bronze ? 'BRONZE' : 'FINISHED';
  const key = `${stage.id}:${state.weather}`;
  const prev = state.bests[key] || null;
  const isRecord = !prev || time < prev.time;
  if (isRecord) {
    state.bests[key] = { time, carId: state.carId, weather: state.weather, tune: { ...state.tune }, date: Date.now() };
    saveJSON(STORE_BESTS, state.bests);
  }
  const idx = STAGES.findIndex((s) => s.id === stage.id);
  return {
    stage, time, medal, prev, isRecord, nextStage: STAGES[idx + 1] || null,
    topSpeed: Math.round(v.topSpeedKmh || 0),
    avgSpeed: Math.round((stage.length / Math.max(1, time)) * 3.6),
    hits: v.barrierHits || 0,
    resets: v.resets || 0,
    offroad: v.offroadEvents || 0,
    damage: { ...v.damage },
  };
}

function renderResults(res) {
  const stage = res.stage;
  const t = stage.target;
  const time = res.time;
  setText($('res-kicker'), `STAGE ${stage.number} · ${stage.region} · ${state.weather.toUpperCase()} · ${res.nextStage ? '' : 'FINAL ROUND'}`);
  setText($('res-stage'), stage.name);
  setText($('res-time'), formatTime(time));

  const medalEl = $('res-medal');
  medalEl.textContent = res.medal;
  medalEl.className = `medal ${res.medal === 'FINISHED' ? 'finisher' : res.medal.toLowerCase()}`;

  const rec = $('res-record');
  rec.textContent = res.isRecord ? (res.prev ? 'NEW RECORD' : 'FIRST TIME SET') : 'PERSONAL BEST STANDS';
  rec.className = `res-record${res.isRecord ? '' : ' plain'}`;
  setText($('res-prev'), res.prev ? `PREVIOUS BEST ${formatTime(res.prev.time)} · ${getCar(res.prev.carId).name}` : 'NO PREVIOUS TIME');

  let note;
  if (time <= t.gold) note = `${(t.gold - time).toFixed(2)}s inside the gold target — that is title-winning pace.`;
  else if (time <= t.silver) note = `${(time - t.gold).toFixed(2)}s off gold. Silver pace; tidy the slides to find the rest.`;
  else if (time <= t.bronze) note = `${(time - t.silver).toFixed(2)}s off silver. Bronze banked; carry more speed through the sweepers.`;
  else note = `${(time - t.bronze).toFixed(2)}s outside bronze. Smooth is fast — try a restart.`;
  setText($('res-medal-note'), note);

  $('res-stats').innerHTML = [
    ['TOP SPEED', `${res.topSpeed} KM/H`],
    ['AVERAGE SPEED', `${res.avgSpeed} KM/H`],
    ['BARRIER HITS', String(res.hits)],
    ['RECOVERIES', `${res.resets}${res.resets ? ` (+${res.resets * 5}s)` : ''}`],
  ].map(([k, v]) => `<div class="res-stat"><span>${k}</span><b>${v}</b></div>`).join('');

  $('res-targets').innerHTML = `<div class="res-sub">MEDAL TARGETS</div>` + [
    ['gold', 'GOLD', t.gold], ['silver', 'SILVER', t.silver], ['bronze', 'BRONZE', t.bronze],
  ].map(([cls, name, target]) => {
    const diff = time - target;
    return `<div class="target-row${diff <= 0 ? ' hit' : ''}"><i class="${cls}"></i><span>${name}</span><b>${formatShort(target)}</b><span class="t-delta">${formatDelta(diff)}</span></div>`;
  }).join('');

  const dmg = res.damage || {};
  $('res-damage').innerHTML = `<div class="res-sub">CAR CONDITION</div>` + [
    ['engine', 'ENG'], ['suspension', 'SUS'], ['tyres', 'TYR'],
  ].map(([k, label]) => {
    const val = clamp(dmg[k] || 0, 0, 100);
    const cls = val > 50 ? 'crit' : val > 20 ? 'warn' : '';
    return `<div class="res-dmg-row"><span>${label}</span><div class="dmg-bar"><i class="${cls}" style="width:${val.toFixed(0)}%"></i></div><b>${val.toFixed(0)}%</b></div>`;
  }).join('');

  const nextBtn = $('res-next');
  nextBtn.hidden = !res.nextStage;
  nextBtn.textContent = res.nextStage ? 'NEXT STAGE' : 'NEXT STAGE';
  nextBtn.title = res.nextStage ? res.nextStage.name : '';
}

function showResults() {
  state.results = computeResults();
  state.finishT = 0;
  setScreen('results');
  state.audio.stopEngine();
  state.audio.speakCancel();
  renderResults(state.results);
}

function quitToMenu() {
  closeOptions();
  state.audio.stopEngine();
  state.audio.speakCancel();
  state.audio.click();
  closeCountdownOverlay();
  if (state.env) state.v = createVehicle(state.env, currentCar());
  resetRendererState('chase');
  state.results = null;
  setScreen('menu');
  renderMenu();
  schedulePreview();
}

function retryStage() {
  closeOptions();
  state.audio.stopEngine();
  state.audio.speakCancel();
  state.audio.click();
  closeCountdownOverlay();
  if (!state.env || state.previewKey !== selectionKey()) {
    withLoading('REBUILDING STAGE…', () => {
      ensureWorld();
      prepareRace();
    });
    return;
  }
  prepareRace();
}

function nextStage() {
  if (!state.results || !state.results.nextStage) return;
  goToStage(state.results.nextStage.id);
}

async function goToStage(id) {
  const stage = STAGES.find((s) => s.id === id);
  if (!stage) return;
  closeOptions();
  state.audio.stopEngine();
  state.audio.speakCancel();
  state.audio.click();
  closeCountdownOverlay();
  state.stageId = stage.id;
  state.weather = stage.weather;
  saveGarage();
  renderMenu();
  await withLoading('LOADING STAGE…', () => {
    ensureWorld();
    prepareRace();
  });
}

function closeCountdownOverlay() {
  countdownEl.classList.remove('active');
  cdIntro.classList.remove('show');
  cdText.classList.remove('pop');
  cdText.textContent = '';
}

function updatePauseInfo() {
  setText(pauseTime, formatTime(state.elapsed));
  const stage = currentStage();
  const v = state.v;
  const km = v ? (v.s / 1000).toFixed(2) : '0.00';
  const surf = v?.surfaceName || stage.surface.toUpperCase();
  setText(pauseMeta, `STAGE ${stage.number} · ${km} KM\n${surf} · ${state.cameraMode.toUpperCase()} CAM`);
  pauseRecoverBtn.disabled = state.resumeScreen !== 'race';
}

function pauseGame() {
  if (state.screen !== 'race' && state.screen !== 'countdown') return;
  state.resumeScreen = state.screen;
  state.acc = 0;
  clearInputs();
  setScreen('paused');
  updatePauseInfo();
  state.audio.stopEngine();
  state.audio.speakCancel();
  state.audio.click();
}

function resumeGame() {
  if (state.screen !== 'paused') return;
  closeOptions();
  setScreen(state.resumeScreen || 'race');
  state.last = performance.now();
  state.audio.unlock();
  state.audio.click();
}

function recoverCar() {
  if (state.screen !== 'race') return;
  resetVehicleToTrack(state.v, state.env, { penalty: true, keepDamage: true });
  state.elapsed += 5;
  state.penalty += 5;
  state.stuckT = 0;
  state.stuckWarned = false;
  snapCameraToCar();
  showToast('CAR RECOVERED · +5.0s PENALTY', 'warn', 1900);
  state.audio.beep(240, 0.14, 'square', 0.07);
}

function pauseRecover() {
  if (state.resumeScreen !== 'race') return;
  resumeGame();
  recoverCar();
}

function toggleCamera() {
  if (state.screen === 'finishing') return;
  setCameraMode(state.cameraMode === 'chase' ? 'hood' : 'chase', true);
}

function setCameraMode(mode, fromUser = false) {
  state.cameraMode = mode;
  state.settings.camera = mode;
  saveSettings();
  const r = state.renderer;
  if (r) {
    r.setCameraMode(mode);
    r.camInit = false;
    r._fovInit = false;
    if (state.v) r.chaseYaw = state.v.yaw;
  }
  syncSettingsUI();
  if (fromUser) {
    state.audio.unlock();
    state.audio.click();
  }
}

function syncSettingsUI() {
  document.querySelectorAll('[data-setting]').forEach((btn) => {
    const on = state.settings[btn.dataset.setting] === btn.dataset.value;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  document.querySelectorAll('[data-toggle]').forEach((btn) => {
    const on = !!state.settings[btn.dataset.toggle];
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    const st = btn.querySelector('.toggle-state');
    if (st) setText(st, on ? 'ON' : 'OFF');
  });
}

function openOptions() {
  state.modalOpen = true;
  optionsModal.classList.add('open');
  clearInputs();
  syncSettingsUI();
  state.audio.unlock();
  state.audio.click();
}

function closeOptions() {
  if (!optionsModal.classList.contains('open')) {
    state.modalOpen = false;
    return;
  }
  state.modalOpen = false;
  optionsModal.classList.remove('open');
}

let recordsArmed = false;
let recordsTimer = 0;
function clearRecords() {
  const btn = $('clear-records-btn');
  if (!recordsArmed) {
    recordsArmed = true;
    btn.textContent = 'TAP AGAIN TO CLEAR';
    clearTimeout(recordsTimer);
    recordsTimer = setTimeout(() => {
      recordsArmed = false;
      btn.textContent = 'CLEAR BEST TIMES';
    }, 3000);
    return;
  }
  recordsArmed = false;
  clearTimeout(recordsTimer);
  for (const k of Object.keys(state.bests)) delete state.bests[k];
  saveJSON(STORE_BESTS, state.bests);
  btn.textContent = 'BEST TIMES CLEARED';
  showToast('BEST TIMES CLEARED', 'good', 1500);
  setTimeout(() => {
    btn.textContent = 'CLEAR BEST TIMES';
  }, 1500);
  if (state.screen === 'menu') renderMenu();
}

function readTiltRaw(ev) {
  const gamma = typeof ev.gamma === 'number' ? ev.gamma : 0;
  const beta = typeof ev.beta === 'number' ? ev.beta : 0;
  const angle = screen.orientation && typeof screen.orientation.angle === 'number'
    ? screen.orientation.angle
    : (typeof window.orientation === 'number' ? window.orientation : 0);
  if (angle === 90) return beta;
  if (angle === 270 || angle === -90) return -beta;
  if (angle === 180) return -gamma;
  return gamma;
}

function onDeviceOrientation(ev) {
  const raw = clamp(readTiltRaw(ev), -90, 90);
  if (state.tilt.zero === null) {
    state.tilt.zero = raw;
    return;
  }
  const dz = raw - state.tilt.zero;
  const dead = 4.5;
  const mag = Math.abs(dz) <= dead ? 0 : (Math.abs(dz) - dead) / (26 - dead);
  state.tilt.value = clamp(Math.sign(dz) * mag, -1, 1);
}

async function setTiltEnabled(on) {
  if (on) {
    if (typeof window.DeviceOrientationEvent === 'undefined') {
      showToast('TILT NOT SUPPORTED ON THIS DEVICE', 'warn', 2000);
      state.settings.tilt = false;
      return;
    }
    if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const res = await window.DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') throw new Error('denied');
      } catch {
        showToast('MOTION PERMISSION DENIED', 'warn', 2000);
        state.settings.tilt = false;
        return;
      }
    }
    if (!state.tilt.listening) {
      window.addEventListener('deviceorientation', onDeviceOrientation);
      state.tilt.listening = true;
    }
    state.tilt.zero = null;
    state.tilt.value = 0;
    state.settings.tilt = true;
    showToast('TILT STEERING ON — HOLD PHONE FLAT TO CALIBRATE', 'good', 2200);
  } else {
    if (state.tilt.listening) {
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      state.tilt.listening = false;
    }
    state.tilt.zero = null;
    state.tilt.value = 0;
    state.settings.tilt = false;
  }
}

async function onOptionsClick(e) {
  if (e.target.closest('[data-close-options]')) {
    state.audio.click();
    closeOptions();
    return;
  }
  const setBtn = e.target.closest('[data-setting]');
  if (setBtn) {
    const key = setBtn.dataset.setting;
    const val = setBtn.dataset.value;
    state.audio.unlock();
    state.audio.click();
    if (key === 'quality') {
      state.settings.quality = val;
      saveSettings();
      if (state.renderer) state.renderer.setQuality(val);
    } else if (key === 'camera') {
      setCameraMode(val, false);
    }
    syncSettingsUI();
    return;
  }
  const toggle = e.target.closest('[data-toggle]');
  if (toggle) {
    const key = toggle.dataset.toggle;
    state.audio.unlock();
    state.audio.click();
    if (key === 'sound') {
      state.settings.sound = !state.settings.sound;
      state.audio.setEnabled(state.settings.sound);
    } else if (key === 'voice') {
      state.settings.voice = !state.settings.voice;
      state.audio.setVoiceEnabled(state.settings.voice);
    } else if (key === 'tilt') {
      await setTiltEnabled(!state.settings.tilt);
    }
    saveSettings();
    syncSettingsUI();
    return;
  }
  if (e.target.closest('#clear-records-btn')) clearRecords();
}
// ---------- HUD + co-driver notes ----------
function updateDamageBar(el, value) {
  const val = clamp(value || 0, 0, 100);
  setStyle(el, 'width', `${val.toFixed(0)}%`);
  setClass(el, 'warn', val > 20 && val <= 50);
  setClass(el, 'crit', val > 50);
}

let rpmLitPrev = -1;
let rpmFlashPrev = false;

function updateHud() {
  const v = state.v;
  const env = state.env;
  if (!v || !env || !state.track) return;
  const profile = state.track.profile;
  const car = env.car;

  setText(hudTime, formatTime(state.elapsed));
  const finishS = Math.max(1, state.track.length - 7);
  const frac = clamp(v.s / finishS, 0, 1);
  const expected = profile.target.gold * frac;
  const delta = state.elapsed > 0.05 ? state.elapsed - expected : 0;
  setText(hudDelta, formatDelta(delta));
  setClass(hudDelta, 'ahead', delta < -0.25);
  setClass(hudDelta, 'behind', delta > 0.25);
  setText(hudPenalty, state.penalty > 0 ? `+${state.penalty.toFixed(0)}s PEN` : '');

  setStyle(hudProgressFill, 'width', `${(frac * 100).toFixed(1)}%`);
  setStyle(hudProgressCar, 'left', `${(frac * 100).toFixed(1)}%`);
  setText(hudProgressCur, `${(v.s / 1000).toFixed(2)} KM`);
  const rem = Math.max(0, finishS - v.s);
  setText(hudRemaining, rem >= 1000 ? `${(rem / 1000).toFixed(2)} KM TO GO` : `${Math.max(0, Math.round(rem))} M TO GO`);

  setText(hudSpeed, String(Math.round(v.speedKmh || 0)));
  setText(hudGear, v.isReverse ? 'R' : String(v.gearDisplay || 1));
  const rev = clamp(v.rpm / car.redline, 0, 1.04);
  setStyle(rpmFill, 'width', `${(clamp(rev, 0, 1) * 100).toFixed(1)}%`);
  const lit = Math.round(clamp(rev, 0, 1) * rpmLightEls.length);
  const flash = rev > 0.95;
  if (lit !== rpmLitPrev) {
    for (let i = 0; i < rpmLightEls.length; i++) rpmLightEls[i].classList.toggle('on', i < lit);
    rpmLitPrev = lit;
  }
  if (flash !== rpmFlashPrev) {
    rpmLightsEl.classList.toggle('flash', flash);
    rpmFlashPrev = flash;
  }

  const off = !!(v.offroad || v.onMud);
  const surfLabel = v.surfaceName || String(v.surface || 'gravel').toUpperCase();
  setText(hudSurface, surfLabel);
  setClass(hudSurface, 'warn', off);
  setClass(hudSurface, 'tag-offroad', off);
  setText(hudSurface2, surfLabel);
  setClass(hudSurface2, 'warn', off);

  updateDamageBar(dmgEngine, v.damage.engine);
  updateDamageBar(dmgSuspension, v.damage.suspension);
  updateDamageBar(dmgTyres, v.damage.tyres);

  const racing = state.screen === 'race';
  setClass(warnWrong, 'show', racing && !!v.wrongWay);
  setClass(warnStuck, 'show', racing && state.stuckWarned && !v.wrongWay);
  hudRecover.disabled = !racing;

  updatePaceNote(racing);
}

const NOTE_ICONS = {
  right: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M13 52 C 18 28, 34 17, 50 19" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="square"/><path d="M38 7 L54 19 L39 32" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="square" stroke-linejoin="miter"/></svg>',
  left: '<svg viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(64,0) scale(-1,1)"><path d="M13 52 C 18 28, 34 17, 50 19" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="square"/><path d="M38 7 L54 19 L39 32" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="square" stroke-linejoin="miter"/></g></svg>',
  crest: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M5 50 Q 32 8 59 50" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="miter"/><path d="M5 57 H59" fill="none" stroke="currentColor" stroke-width="5"/></svg>',
  finish: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M14 56 V8" fill="none" stroke="currentColor" stroke-width="6"/><path d="M14 10 H54 V34 H14 Z" fill="currentColor"/><path d="M24 10 V34 M34 10 V34 M44 10 V34" stroke="#0b0e12" stroke-width="4" opacity=".45"/><path d="M22 26 L30 18 M30 26 L38 18" stroke="#0b0e12" stroke-width="4" opacity=".55"/></svg>',
};

function noteLabel(n) {
  if (n.type === 'corner') return `${n.grade} ${n.dir}${n.shape ? ' ' + n.shape : ''}`;
  if (n.type === 'crest') return 'OVER CREST';
  return 'FLAT OUT';
}
function noteSpeech(n) {
  if (n.type === 'corner') return `${n.grade} ${n.dir.toLowerCase()}${n.shape ? ', ' + n.shape.toLowerCase() : ''}`;
  if (n.type === 'crest') return 'over crest';
  return 'flat out to the finish';
}

function renderNoteCard(n, next) {
  noteCard.dataset.type = n.type;
  noteCard.dataset.grade = n.type === 'corner' ? String(n.grade) : '';
  if (n.type === 'corner') {
    noteIcon.innerHTML = NOTE_ICONS[n.dir === 'LEFT' ? 'left' : 'right'];
    setText(noteGrade, String(n.grade));
    setText(noteDir, n.dir);
    setText(noteShape, n.shape || (n.grade >= 5 ? 'FLAT' : ''));
  } else if (n.type === 'crest') {
    noteIcon.innerHTML = NOTE_ICONS.crest;
    setText(noteGrade, '!');
    setText(noteDir, 'OVER');
    setText(noteShape, 'CREST');
  } else {
    noteIcon.innerHTML = NOTE_ICONS.finish;
    setText(noteGrade, '✓');
    setText(noteDir, 'FLAT OUT');
    setText(noteShape, 'TO FINISH');
  }
  setText(noteNext, next ? `THEN ${noteLabel(next)}` : '');
  setClass(noteNext, 'empty', !next);
}

function updatePaceNote(allowVoice) {
  const notes = state.notes;
  const v = state.v;
  if (!notes || !notes.length || !v) return;
  let idx = notes.findIndex((n) => n.apexS > v.s - 3);
  if (idx === -1) idx = notes.length - 1;
  const n = notes[idx];
  const next = notes[idx + 1] || null;
  const dist = Math.max(0, n.apexS - v.s);

  if (allowVoice && !n.spoken) {
    const trigger = n.type === 'finish' ? 115 : clamp(66 + v.speed * 2.4, 82, 165);
    if (dist <= trigger) {
      n.spoken = true;
      state.audio.speak(noteSpeech(n));
    }
  }
  if (state.noteKey !== idx) {
    state.noteKey = idx;
    renderNoteCard(n, next);
  }
  setText(noteDist, `${Math.round(dist)} M`);
  const span = n.type === 'finish' ? 110 : n.type === 'crest' ? 100 : 150;
  const bar = clamp(1 - dist / span, 0, 1);
  setStyle(noteBarFill, 'width', `${(bar * 100).toFixed(0)}%`);
  setClass(noteCard, 'imminent', dist <= 60 && dist > 20);
  setClass(noteCard, 'now', dist <= 20);
}
// ---------- input ----------
const DRIVE_CODES = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'Space', 'KeyR', 'KeyC', 'Escape', 'KeyP',
]);

function readInput() {
  const k = state.keys;
  const t = state.touch;
  let steer = 0;
  if (k.has('ArrowLeft') || k.has('KeyA') || t.left) steer -= 1;
  if (k.has('ArrowRight') || k.has('KeyD') || t.right) steer += 1;
  if (state.settings.tilt && state.tilt.listening && Math.abs(state.tilt.value) > 0.02) {
    steer = clamp(steer + state.tilt.value, -1, 1);
  }
  return {
    steer: clamp(steer, -1, 1),
    throttle: (k.has('ArrowUp') || k.has('KeyW') || t.throttle) ? 1 : 0,
    brake: (k.has('ArrowDown') || k.has('KeyS') || t.brake) ? 1 : 0,
    handbrake: (k.has('Space') || t.handbrake) ? 1 : 0,
  };
}

function clearInputs() {
  state.keys.clear();
  for (const key of Object.keys(state.touch)) state.touch[key] = false;
  document.querySelectorAll('.touch-btn.held').forEach((el) => el.classList.remove('held'));
  state.tilt.value = 0;
}

function isDrivingScreen() {
  return state.screen === 'race' || state.screen === 'countdown' || state.screen === 'finishing';
}

function onKeyDown(e) {
  if (state.modalOpen) {
    if (e.code === 'Escape') {
      e.preventDefault();
      closeOptions();
    }
    return;
  }
  if (e.code === 'Enter' && state.screen === 'menu') {
    const ae = document.activeElement;
    if (!ae || ae === document.body || ae.tagName !== 'BUTTON') {
      e.preventDefault();
      startFromMenu();
    }
    return;
  }
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (e.repeat) return;
    if (state.screen === 'paused') {
      e.preventDefault();
      resumeGame();
    } else if (state.screen === 'race' || state.screen === 'countdown') {
      e.preventDefault();
      pauseGame();
    }
    return;
  }
  if (isDrivingScreen()) {
    if (DRIVE_CODES.has(e.code)) {
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'KeyR') {
        if (state.screen === 'race') recoverCar();
        return;
      }
      if (e.code === 'KeyC') {
        toggleCamera();
        return;
      }
      state.keys.add(e.code);
    }
    state.audio.unlock();
  } else if (state.screen === 'menu') {
    state.audio.unlock();
  }
}

function onKeyUp(e) {
  state.keys.delete(e.code);
}

function updateTouchUi() {
  state.touchUi = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 900;
  document.body.classList.toggle('touch-ui', state.touchUi);
  const hint = $('warning-stuck-text');
  if (hint) setText(hint, state.touchUi ? 'TAP ↺ TO RECOVER' : 'PRESS R TO RECOVER');
}

// ---------- frame loop ----------
function tick(dt) {
  const scr = state.screen;
  if (scr === 'menu') {
    const v = state.v;
    if (v && state.env) {
      v.speed = 0;
      v.speedKmh = 0;
      v.throttle = 0;
      v.brake = 0;
      v.handbrake = 0;
      v.steer = 0;
      v.steerAngle = 0;
      v.rpm = state.env.car.idle;
      v.accLat = 0;
      v.accLong = 0;
      v.wrongWay = false;
    }
  } else if (scr === 'countdown') {
    updateCountdown(dt);
  } else if (scr === 'race' || scr === 'finishing') {
    updateRace(dt);
  }

  if (state.goT > 0 && state.screen === 'race') {
    state.goT -= dt;
    if (state.goT <= 0) {
      countdownEl.classList.remove('active');
      cdText.classList.remove('pop');
    }
  }

  const active = state.screen === 'countdown' || state.screen === 'race' || state.screen === 'finishing';
  if (active && state.v && state.env) {
    state.audio.updateEngine({
      rpm: state.v.rpm, redline: state.env.car.redline, throttle: state.v.throttle,
      speed: state.v.speed, surface: state.v.surface, offroad: state.v.offroad, active: true,
    });
  } else {
    state.audio.stopEngine();
  }
}

function draw(dt) {
  const r = state.renderer;
  if (!r || !state.v || !state.track) return;
  const scr = state.screen;
  let mode = 'race';
  let paused = false;
  switch (scr) {
    case 'menu': mode = 'menu'; break;
    case 'countdown': mode = 'countdown'; break;
    case 'finishing': mode = 'finishing'; break;
    case 'results': mode = 'results'; break;
    case 'paused': mode = 'paused'; paused = true; break;
    case 'loading': return;
    default: mode = 'race';
  }
  r.update(dt, { v: state.v, mode, cameraMode: state.cameraMode, paused });
  r.recordFrame(dt, scr === 'race' || scr === 'finishing');
  if (scr === 'race' || scr === 'finishing' || scr === 'countdown' || scr === 'paused') updateHud();
}

function frame(now) {
  state.raf = requestAnimationFrame(frame);
  if (!state.last) state.last = now;
  let dt = (now - state.last) / 1000;
  state.last = now;
  if (!(dt > 0)) dt = 1 / 60;
  if (dt > 0.25) dt = 0.25;
  tick(dt);
  draw(dt);
}

// ---------- event wiring ----------
function bindEvents() {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearInputs);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInputs();
      if (state.screen === 'race' || state.screen === 'countdown') pauseGame();
      else if (state.screen !== 'loading') state.audio.stopEngine();
    }
  });
  window.addEventListener('resize', updateTouchUi);
  window.addEventListener('orientationchange', () => {
    state.tilt.zero = null;
    setTimeout(updateTouchUi, 120);
  });
  window.addEventListener('pointerdown', () => state.audio.unlock(), { passive: true });

  $('menu-options-btn').addEventListener('click', openOptions);
  $('start-btn').addEventListener('click', startFromMenu);
  menuScreen.addEventListener('click', onMenuClick);
  optionsModal.addEventListener('click', onOptionsClick);

  $('hud-pause').addEventListener('click', pauseGame);
  $('hud-camera').addEventListener('click', toggleCamera);
  $('hud-recover').addEventListener('click', recoverCar);

  $('pause-resume').addEventListener('click', resumeGame);
  $('pause-recover').addEventListener('click', pauseRecover);
  $('pause-restart').addEventListener('click', retryStage);
  $('pause-options').addEventListener('click', openOptions);
  $('pause-quit').addEventListener('click', quitToMenu);

  $('res-next').addEventListener('click', nextStage);
  $('res-retry').addEventListener('click', retryStage);
  $('res-menu').addEventListener('click', quitToMenu);

  for (const btn of document.querySelectorAll('[data-touch]')) {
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

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    showToast('GRAPHICS CONTEXT LOST — RELOAD TO CONTINUE', 'warn', 4000);
  });
}

// ---------- boot ----------
async function boot() {
  state.audio.setEnabled(settings.sound);
  state.audio.setVoiceEnabled(settings.voice);
  updateTouchUi();
  syncSettingsUI();
  setLoading(0.2, 'WARMING TYRES…');

  try {
    state.renderer = new RallyRenderer(canvas);
  } catch (err) {
    console.error(err);
    setLoading(0, 'WEBGL NOT AVAILABLE');
    setText(loadingText, 'WEBGL NOT AVAILABLE — TRY ANOTHER BROWSER');
    return;
  }
  state.renderer.setQuality(settings.quality);
  state.renderer.setCameraMode('chase');

  try {
    await Promise.race([
      document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 900)),
    ]);
  } catch {
    /* fonts are optional */
  }
  setLoading(0.55, 'CARVING STAGE…');
  await nextFrame();
  await nextFrame();

  try {
    ensureWorld();
  } catch (err) {
    console.error(err);
    setLoading(0, 'STAGE BUILD FAILED');
    return;
  }
  setLoading(0.9, 'FINAL CHECK…');
  await nextFrame();
  renderMenu();
  syncSettingsUI();
  setLoading(1, 'READY');
  state.last = performance.now();
  setScreen('menu');
  cancelAnimationFrame(state.raf);
  state.raf = requestAnimationFrame(frame);
}

// Opt-in test hook (`?debug=1`): lets smoke tests inspect state and jump along the stage.
if (new URLSearchParams(location.search).has('debug')) {
  window.__rally = {
    state,
    teleport(s) {
      const v = state.v;
      const env = state.env;
      if (!v || !env || state.screen !== 'race') return false;
      v.s = clamp(s + 2, 8, env.track.length - 10);
      resetVehicleToTrack(v, env, { keepDamage: true });
      v.resets = 0;
      snapCameraToCar();
      return true;
    },
  };
}

bindEvents();
boot();




