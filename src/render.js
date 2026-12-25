// Ridgeline Rally — WebGL renderer orchestration: low-res pixel buffer, cameras, dust and weather.
import * as THREE from '../assets/vendor/three.module.min.js';
import { createStageWorld, disposeWorld, getLook } from './world.js';
import { buildCar, updateCarVisual, setCarSuspensionVisual } from './carModel.js';
import { RIDE_HEIGHT, WHEEL_RADIUS, wrapAngle } from './physics.js';
import { sampleAt } from './track.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (rate, dt) => 1 - Math.exp(-rate * dt);

const VERGE_COLORS = {
  forest: [0.42, 0.4, 0.24],
  mountain: [0.55, 0.53, 0.48],
  snow: [0.9, 0.94, 0.98],
  desert: [0.77, 0.62, 0.44],
};
const DUST_COLORS = {
  gravel: [0.62, 0.55, 0.45],
  dirt: [0.76, 0.6, 0.41],
  snow: [0.92, 0.95, 1.0],
  mud: [0.33, 0.25, 0.17],
  tarmac: [0.5, 0.52, 0.55],
};
const CHIP_COLORS = {
  gravel: [0.72, 0.67, 0.56],
  dirt: [0.82, 0.64, 0.42],
  snow: [0.98, 0.99, 1.0],
  mud: [0.35, 0.26, 0.17],
  tarmac: [0.35, 0.36, 0.38],
};

export class RallyRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.06, 460);
    this.scene.add(this.camera);

    this.world = null;
    this.track = null;
    this.env = null;
    this.carVisual = null;
    this.v = null;
    this.cameraMode = 'chase';
    this.quality = 'auto';
    this.qualityScale = 1;
    this.density = 1;
    this.width = 0;
    this.height = 0;
    this.cssWidth = 1;
    this.cssHeight = 1;
    this.time = 0;

    // cameras
    this.chaseYaw = 0;
    this.camPos = new THREE.Vector3(0, 3, -6);
    this.camLook = new THREE.Vector3(0, 1, 4);
    this.camInit = false;
    this.camFov = 58;
    this.shake = 0;
    this.attractT = 0;
    this.viewShift = 0;
    this._lookTarget = new THREE.Vector3();
    this._desiredPos = new THREE.Vector3();
    this._tmpV = new THREE.Vector3();

    // dust / chip particle pool
    this.maxParticles = 140;
    this.particles = new Array(this.maxParticles).fill(null).map(() => ({ active: false }));
    this.particleCursor = 0;
    this.dustAcc = 0;
    this.chipAcc = 0;
    this.rearToggle = 0;
    this._initParticles();

    // fps adaptation
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this._fpsCooldown = 0;
    this._goodTime = 0;
    this.fps = 60;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  // ---------- resolution / quality ----------
  setQuality(q) {
    this.quality = q || 'auto';
    this.qualityScale = 1;
    this.resize();
  }

  setDensity(d) {
    this.density = d;
    if (this.env) {
      const env = this.env;
      this.buildStage(this.track, env, { cameraMode: this.cameraMode, keepCamera: this.v ? { x: this.v.x, y: this.v.y, z: this.v.z, yaw: this.v.yaw } : null });
    }
  }

  resize() {
    const cw = Math.max(320, window.innerWidth || 1280);
    const ch = Math.max(240, window.innerHeight || 720);
    this.cssWidth = cw;
    this.cssHeight = ch;
    const aspect = cw / ch;
    const caps = {
      performance: { h: 310, maxW: 540 },
      auto: { h: 400, maxW: 680 },
      quality: { h: 480, maxW: 840 },
    }[this.quality] || { h: 400, maxW: 680 };
    let h = Math.min(caps.h, caps.maxW / aspect);
    h = Math.max(240, Math.round(h * this.qualityScale));
    let w = Math.round(h * aspect);
    w = Math.max(140, w);
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  recordFrame(dt, active) {
    if (!active) return;
    this._fpsAcc += dt;
    this._fpsFrames++;
    if (this._fpsCooldown > 0) {
      this._fpsCooldown -= dt;
      return;
    }
    if (this._fpsAcc >= 1.6) {
      const fps = this._fpsFrames / this._fpsAcc;
      this.fps = fps;
      this._fpsAcc = 0;
      this._fpsFrames = 0;
      if (this.quality === 'auto') {
        if (fps < 27 && this.qualityScale > 0.64) {
          this.qualityScale = Math.max(0.64, this.qualityScale * 0.86);
          this._fpsCooldown = 2.2;
          this._goodTime = 0;
          this.resize();
        } else if (fps > 54 && this.qualityScale < 1) {
          this._goodTime += 1.6;
          if (this._goodTime > 4.5) {
            this.qualityScale = Math.min(1, this.qualityScale * 1.07);
            this._fpsCooldown = 2.0;
            this._goodTime = 0;
            this.resize();
          }
        } else {
          this._goodTime = 0;
        }
      }
    }
  }

  // ---------- particles ----------
  _initParticles() {
    const geo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(this.maxParticles * 3);
    this.pCol = new Float32Array(this.maxParticles * 3);
    this.pSize = new Float32Array(this.maxParticles);
    this.pAlpha = new Float32Array(this.maxParticles);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(this.pCol, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(this.pSize, 1));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.pAlpha, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 99999);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      vertexShader: `
        attribute vec3 pcolor;
        attribute float size;
        attribute float alpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = pcolor;
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * (420.0 / max(3.0, -mv.z)), 1.0, 46.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 q = abs(gl_PointCoord - 0.5);
          // chunky square pixel with clipped corners
          if (q.x > 0.5 || q.y > 0.5 || (q.x + q.y) > 0.94) discard;
          if (vAlpha < 0.012) discard;
          gl_FragColor = vec4(vColor, vAlpha);
        }
      `,
    });
    this.particlePoints = new THREE.Points(geo, mat);
    this.particlePoints.frustumCulled = false;
    this.particlePoints.renderOrder = 12;
    this.scene.add(this.particlePoints);
  }

  spawnParticle({ x, y, z, vx = 0, vy = 0, vz = 0, life = 1, size0 = 0.35, size1 = 1.2, color = [0.7, 0.65, 0.55], alpha = 0.7, grav = 0.2, drag = 1.2 }) {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % this.maxParticles;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = life; p.maxLife = life;
    p.size0 = size0; p.size1 = size1;
    p.r = color[0]; p.g = color[1]; p.b = color[2];
    p.alpha = alpha;
    p.grav = grav;
    p.drag = drag;
  }

  burstDust(x, y, z, color, count, power = 1) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 2.2 * power;
      this.spawnParticle({
        x: x + (Math.random() - 0.5) * 1.4,
        y: y + 0.1,
        z: z + (Math.random() - 0.5) * 1.4,
        vx: Math.cos(a) * r,
        vy: 0.8 + Math.random() * 2.0 * power,
        vz: Math.sin(a) * r,
        life: 0.7 + Math.random() * 0.7,
        size0: 0.35 + Math.random() * 0.2,
        size1: 1.2 + Math.random() * 0.9,
        color,
        alpha: 0.62 + Math.random() * 0.18,
        grav: 0.25,
        drag: 1.5,
      });
    }
  }

  burstChips(x, y, z, color, count, power = 1) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawnParticle({
        x: x + (Math.random() - 0.5) * 1.0,
        y: y + 0.15 + Math.random() * 0.3,
        z: z + (Math.random() - 0.5) * 1.0,
        vx: Math.cos(a) * (1.5 + Math.random() * 3) * power,
        vy: 2.2 + Math.random() * 3.2 * power,
        vz: Math.sin(a) * (1.5 + Math.random() * 3) * power,
        life: 0.45 + Math.random() * 0.5,
        size0: 0.16 + Math.random() * 0.12,
        size1: 0.12 + Math.random() * 0.08,
        color,
        alpha: 0.95,
        grav: -11,
        drag: 0.2,
      });
    }
  }

  _updateParticles(dt) {
    const pos = this.pPos;
    const col = this.pCol;
    const size = this.pSize;
    const alpha = this.pAlpha;
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) {
        alpha[i] = 0;
        size[i] = 0;
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        alpha[i] = 0;
        size[i] = 0;
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vz *= k;
      p.vy += p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = 1 - p.life / p.maxLife;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
      col[i * 3] = p.r;
      col[i * 3 + 1] = p.g;
      col[i * 3 + 2] = p.b;
      size[i] = lerp(p.size0, p.size1, t);
      alpha[i] = p.alpha * Math.min(1, t * 7) * (1 - t * t);
    }
    const geo = this.particlePoints.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.pcolor.needsUpdate = true;
    geo.attributes.size.needsUpdate = true;
    geo.attributes.alpha.needsUpdate = true;
  }

  _spawnDrivingEffects(dt, v, env) {
    if (!v || !v.grounded || v.speed < 1.5) {
      this.dustAcc = 0;
      this.chipAcc = 0;
      return;
    }
    const biome = env.profile.biome;
    const surface = v.surface;
    const weather = env.weather;
    const isVerge = surface === 'verge';
    const baseColor = isVerge ? VERGE_COLORS[biome] : DUST_COLORS[surface] || DUST_COLORS.gravel;
    let dustRate = 0;
    let chipRate = 0;
    if (surface === 'tarmac') {
      if (weather === 'rain' && v.speed > 6) {
        dustRate = clamp(v.speed / 14, 0, 1.5) * 12;
      }
      dustRate += v.wheelspin * 38 + v.locked * clamp(v.speed / 10, 0, 1.4) * 22 + (v.handbrake > 0.4 ? 14 : 0);
    } else {
      dustRate = clamp(v.speed / 25, 0, 1.4) * (surface === 'snow' ? 12 : 16);
      chipRate = surface === 'snow' ? 0 : clamp(v.speed / 22, 0, 1.3) * 10;
      dustRate += v.wheelspin * 42 + (v.handbrake > 0.35 ? 20 : 0) + v.locked * clamp(v.speed / 9, 0, 1.3) * 24;
    }
    if (isVerge) {
      dustRate += clamp(v.speed / 10, 0, 1.6) * 26;
      chipRate += clamp(v.speed / 10, 0, 1.6) * 20;
    }
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = fz;
    const rz = -fx;
    // world velocity for inheritance
    const vwx = rx * v.vx + fx * v.vz;
    const vwz = rz * v.vx + fz * v.vz;

    const spawnDust = (rearSide) => {
      const lx = rearSide * 0.83;
      const lz = -1.3 - Math.random() * 0.25;
      const x = v.x + rx * lx + fx * lz;
      const z = v.z + rz * lx + fz * lz;
      const y = v.y - RIDE_HEIGHT + 0.1;
      const col = baseColor;
      const jitter = 0.86 + Math.random() * 0.24;
      const alpha = surface === 'snow' || (surface === 'tarmac' && weather === 'rain') ? 0.55 : 0.6;
      this.spawnParticle({
        x: x + (Math.random() - 0.5) * 0.25,
        y,
        z: z + (Math.random() - 0.5) * 0.25,
        vx: vwx * 0.28 + (Math.random() - 0.5) * 1.2 - rx * rearSide * 0.4,
        vy: 0.5 + Math.random() * 1.1 + (v.wheelspin > 0.25 ? 0.5 : 0),
        vz: vwz * 0.28 + (Math.random() - 0.5) * 1.2 - fx * 0.5,
        life: 0.65 + Math.random() * 0.75,
        size0: 0.32 + Math.random() * 0.2,
        size1: 1.15 + Math.random() * 0.85 + clamp(v.speed / 60, 0, 0.5),
        color: [col[0] * jitter, col[1] * jitter, col[2] * jitter],
        alpha,
        grav: 0.24,
        drag: 1.4,
      });
    };
    this.dustAcc += dustRate * dt;
    let guard = 0;
    while (this.dustAcc >= 1 && guard++ < 6) {
      this.dustAcc -= 1;
      this.rearToggle = 1 - this.rearToggle;
      spawnDust(this.rearToggle ? 1 : -1);
    }
    if (chipRate > 0) {
      this.chipAcc += chipRate * dt;
      guard = 0;
      while (this.chipAcc >= 1 && guard++ < 4) {
        this.chipAcc -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        const lx = side * 0.83;
        const lz = -1.35;
        const chipCol = isVerge ? VERGE_COLORS[biome] : CHIP_COLORS[surface] || CHIP_COLORS.gravel;
        this.spawnParticle({
          x: v.x + rx * lx + fx * lz,
          y: v.y - RIDE_HEIGHT + 0.12,
          z: v.z + rz * lx + fz * lz,
          vx: -fx * (1.5 + Math.random() * 2.5) + vwx * 0.2 + (Math.random() - 0.5) * 2,
          vy: 1.6 + Math.random() * 2.4,
          vz: -fz * (1.5 + Math.random() * 2.5) + vwz * 0.2 + (Math.random() - 0.5) * 2,
          life: 0.4 + Math.random() * 0.45,
          size0: 0.15 + Math.random() * 0.11,
          size1: 0.12,
          color: chipCol,
          alpha: 0.95,
          grav: -11,
          drag: 0.15,
        });
      }
    }
  }

  handleEvents(events, v, env) {
    if (!events || !env) return;
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const biome = env.profile.biome;
    const surf = v.surface;
    const dust = surf === 'verge' ? VERGE_COLORS[biome] : DUST_COLORS[surf] || DUST_COLORS.gravel;
    for (const ev of events) {
      if (ev.type === 'landing' && ev.impact > 2.2) {
        const power = clamp(ev.impact / 7, 0.35, 1.5);
        this.burstDust(v.x, v.y - RIDE_HEIGHT + 0.1, v.z, dust, Math.round(5 + power * 9), power);
        if (ev.impact > 4) this.burstChips(v.x, v.y - RIDE_HEIGHT + 0.15, v.z, CHIP_COLORS[surf] || CHIP_COLORS.gravel, Math.round(4 + power * 8), power);
        this.shake = Math.max(this.shake, clamp(ev.impact * 0.075, 0.15, 0.85));
      } else if (ev.type === 'collision') {
        const power = clamp(ev.impact / 9, 0.3, 1.4);
        this.burstDust(v.x, v.y - RIDE_HEIGHT + 0.25, v.z, dust, Math.round(6 + power * 10), power);
        this.burstChips(v.x, v.y - RIDE_HEIGHT + 0.3, v.z, surf === 'snow' ? CHIP_COLORS.snow : CHIP_COLORS.gravel, Math.round(4 + power * 8), power);
        this.shake = Math.max(this.shake, clamp(ev.impact * 0.085, 0.2, 0.95));
      } else if (ev.type === 'takeoff') {
        this.shake = Math.max(this.shake, 0.1);
      }
    }
  }

  // ---------- weather particles ----------
  _buildWeatherFx(weather) {
    if (this.snowFx) {
      this.scene.remove(this.snowFx.points);
      this.snowFx.points.geometry.dispose();
      this.snowFx.points.material.dispose();
      this.snowFx = null;
    }
    if (this.rainFx) {
      this.scene.remove(this.rainFx.lines);
      this.rainFx.lines.geometry.dispose();
      this.rainFx.lines.material.dispose();
      this.rainFx = null;
    }
    if (weather === 'snow') {
      const count = 300;
      const pos = new Float32Array(count * 3);
      const flakes = [];
      for (let i = 0; i < count; i++) {
        flakes.push({
          x: (Math.random() - 0.5) * 42,
          y: Math.random() * 20,
          z: (Math.random() - 0.5) * 42,
          speed: 1.5 + Math.random() * 1.9,
          drift: 0.6 + Math.random() * 1.2,
          phase: Math.random() * 6.28,
        });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 99999);
      const mat = new THREE.PointsMaterial({ color: 0xf5f9ff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.92, depthWrite: false, fog: false });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      points.renderOrder = 20;
      this.scene.add(points);
      this.snowFx = { points, flakes, pos, count };
    } else if (weather === 'rain') {
      const count = 240;
      const pos = new Float32Array(count * 6);
      const drops = [];
      for (let i = 0; i < count; i++) {
        drops.push({
          x: (Math.random() - 0.5) * 36,
          y: Math.random() * 17,
          z: (Math.random() - 0.5) * 36,
          speed: 22 + Math.random() * 10,
          len: 0.75 + Math.random() * 0.65,
        });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 99999);
      const mat = new THREE.LineBasicMaterial({ color: 0xc4dcf2, transparent: true, opacity: 0.52, depthWrite: false, fog: false });
      const lines = new THREE.LineSegments(geo, mat);
      lines.frustumCulled = false;
      lines.renderOrder = 20;
      this.scene.add(lines);
      this.rainFx = { lines, drops, pos, count };
    }
  }

  _updateWeatherFx(dt, camPos) {
    const wind = 1.6;
    if (this.snowFx) {
      const { flakes, pos, count } = this.snowFx;
      const span = 42;
      for (let i = 0; i < count; i++) {
        const f = flakes[i];
        f.y -= f.speed * dt;
        f.x += (wind * 0.55 + Math.sin(this.time * 1.3 + f.phase) * f.drift) * dt;
        f.z += Math.cos(this.time * 0.9 + f.phase) * f.drift * 0.5 * dt;
        if (f.y < -4) f.y += 22;
        // wrap relative to camera
        let wx = f.x + camPos.x;
        let wz = f.z + camPos.z;
        // choose the wrap offset nearest to the camera
        f.x = ((f.x % span) + span * 1.5) % span - span / 2;
        f.z = ((f.z % span) + span * 1.5) % span - span / 2;
        pos[i * 3] = camPos.x + f.x;
        pos[i * 3 + 1] = camPos.y - 4 + f.y;
        pos[i * 3 + 2] = camPos.z + f.z;
      }
      this.snowFx.points.geometry.attributes.position.needsUpdate = true;
    }
    if (this.rainFx) {
      const { drops, pos, count } = this.rainFx;
      const span = 36;
      for (let i = 0; i < count; i++) {
        const d = drops[i];
        d.y -= d.speed * dt;
        d.x += wind * 1.2 * dt;
        if (d.y < -4) d.y += 19;
        d.x = ((d.x % span) + span * 1.5) % span - span / 2;
        d.z = ((d.z % span) + span * 1.5) % span - span / 2;
        const x = camPos.x + d.x;
        const y = camPos.y - 4 + d.y;
        const z = camPos.z + d.z;
        pos[i * 6] = x;
        pos[i * 6 + 1] = y;
        pos[i * 6 + 2] = z;
        pos[i * 6 + 3] = x + 0.1;
        pos[i * 6 + 4] = y - d.len;
        pos[i * 6 + 5] = z + 0.04;
      }
      this.rainFx.lines.geometry.attributes.position.needsUpdate = true;
    }
  }

  // ---------- stage / car management ----------
  buildStage(track, env, { cameraMode = 'chase', keepCamera = null } = {}) {
    this.track = track;
    this.env = env;
    if (this.world) {
      this.scene.remove(this.world.group);
      disposeWorld(this.world);
      this.world = null;
    }
    if (this.carVisual) {
      this.scene.remove(this.carVisual.root);
      this.scene.remove(this.carVisual.shadow);
      this.carVisual = null;
    }
    const look = getLook(env.profile.biome, env.weather);
    this.scene.fog = new THREE.Fog(new THREE.Color(look.fog), look.fogNear, look.fogFar);
    this.scene.background = new THREE.Color(look.fog);
    this.world = createStageWorld(track, env, { density: this.density });
    this.scene.add(this.world.group);
    this._buildWeatherFx(env.weather);
    this.swapCar(env.car, env.tune);
    this.cameraMode = cameraMode;
    if (keepCamera) {
      this.chaseYaw = keepCamera.yaw;
      this.camPos.set(keepCamera.x, keepCamera.y + 2.5, keepCamera.z - 6);
      this.camInit = false;
    } else {
      this.camInit = false;
    }
    // reset particles
    for (const p of this.particles) p.active = false;
  }

  swapCar(car, tune) {
    if (this.carVisual) {
      this.scene.remove(this.carVisual.root);
      this.scene.remove(this.carVisual.shadow);
      this.carVisual = null;
    }
    this.carVisual = buildCar(car);
    setCarSuspensionVisual(this.carVisual, tune || { suspension: 'balanced' });
    this.scene.add(this.carVisual.root);
    this.scene.add(this.carVisual.shadow);
    // first-person camera anchors
    this.hoodCam = new THREE.Object3D();
    this.hoodCam.position.set(-0.28, 0.6, -0.04);
    this.carVisual.bodyGroup.add(this.hoodCam);
    this.hoodLook = new THREE.Object3D();
    this.hoodLook.position.set(-0.28, 0.52, 12);
    this.carVisual.bodyGroup.add(this.hoodLook);
    this.camInit = false;
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    if (mode === 'chase') this.chaseYaw = this.v ? this.v.yaw : this.chaseYaw;
  }

  snapCamera(v) {
    if (!v) return;
    this.chaseYaw = v.yaw;
    this.camInit = false;
    this.shake = 0;
  }

  // ---------- cameras ----------
  _updateAttractCamera(dt) {
    const v = this.v;
    this.attractT += dt;
    const aspect = this.width / Math.max(1, this.height);
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const rx = fz;
    const rz = -fx;
    const p = this._tmpV.set(v.x, v.y - RIDE_HEIGHT + 0.15, v.z);
    const t = this.attractT;
    if (aspect < 0.85) {
      // portrait: centre the car in the upper part of the screen
      const sway = Math.sin(t * 0.22) * 0.28;
      this.camPos.set(p.x - fx * (4.6 + sway) - rx * (1.55 + sway * 0.4), p.y + 2.25, p.z - fz * (4.6 + sway) - rz * (1.55 + sway * 0.4));
      this._lookTarget.set(p.x + fx * 3.6 + rx * 0.2, p.y - 0.15, p.z + fz * 3.6 + rz * 0.2);
      this.viewShift = Math.round(this.height * 0.17);
      this.camera.fov = 64;
    } else {
      const sway = Math.sin(t * 0.24) * 0.32;
      // rear-left three-quarter hero framing: car sits right of centre, gate + road lead the eye
      this.camPos.set(p.x - fx * (4.1 + sway) - rx * 3.5, p.y + 1.75 + Math.sin(t * 0.31) * 0.08, p.z - fz * (4.1 + sway) - rz * 3.5);
      this._lookTarget.set(p.x + fx * 4.4 + rx * 1.15, p.y + 0.82, p.z + fz * 4.4 + rz * 1.15);
      this.viewShift = 0;
      this.camera.fov = aspect > 1.2 ? 46 : 54;
    }
    this.camera.position.copy(this.camPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this._lookTarget);
    this.viewShiftOffset = this.viewShift;
  }

  _updateChaseCamera(dt, v, snap = false) {
    const aspect = this.width / Math.max(1, this.height);
    const portrait = aspect < 0.82;
    const compact = aspect > 1.9;
    // camera heading lags the car's heading, letting slides read on screen
    if (snap || !this.camInit) {
      this.chaseYaw = v.yaw;
    } else {
      const targetYaw = v.yaw;
      const diff = wrapAngle(targetYaw - this.chaseYaw);
      this.chaseYaw += diff * smooth(4.4, dt);
      // gently align with travel direction when the car is sliding so we keep the road in frame
      if (v.speed > 5) {
        const velYaw = Math.atan2(Math.sin(v.yaw) * v.vz + Math.cos(v.yaw) * v.vx, Math.cos(v.yaw) * v.vz - Math.sin(v.yaw) * v.vx);
        const slipPull = wrapAngle(velYaw - this.chaseYaw);
        this.chaseYaw += slipPull * smooth(1.4, dt);
      }
    }
    const dist = (portrait ? 7.0 : compact ? 6.7 : 6.25) + clamp(v.speed * 0.03, 0, 1.0);
    const height = (portrait ? 3.0 : compact ? 2.45 : 2.42) + clamp(v.speed * 0.01, 0, 0.45);
    const fx = Math.sin(this.chaseYaw);
    const fz = Math.cos(this.chaseYaw);
    const dx = v.x - fx * dist;
    const dz = v.z - fz * dist;
    const dy = v.y + height;
    // don't let the camera sink into the verge or banks
    const locCam = this.env.locate(dx, dz, v.idx);
    const groundCam = this.env.groundAt(locCam.s, locCam.d, false);
    const targetY = Math.max(dy, groundCam + 0.95);
    const desired = this._desiredPos.set(dx, targetY, dz);
    if (snap || !this.camInit) {
      this.camPos.copy(desired);
      this.camLook.set(v.x, v.y + 0.75, v.z);
      this.camInit = true;
    } else {
      const k = smooth(7.5, dt);
      const kx = smooth(9, dt);
      this.camPos.x = lerp(this.camPos.x, desired.x, k);
      this.camPos.z = lerp(this.camPos.z, desired.z, k);
      this.camPos.y = lerp(this.camPos.y, Math.max(desired.y, groundCam + 0.95), kx);
    }
    const carFx = Math.sin(v.yaw);
    const carFz = Math.cos(v.yaw);
    const lookX = v.x + carFx * (2.4 + clamp(v.speed * 0.045, 0, 2.2));
    const lookY = v.y + 0.72;
    const lookZ = v.z + carFz * (2.4 + clamp(v.speed * 0.045, 0, 2.2));
    if (snap || this.camLook.lengthSq() === 0) this.camLook.set(lookX, lookY, lookZ);
    else {
      const kl = smooth(10, dt);
      this.camLook.x = lerp(this.camLook.x, lookX, kl);
      this.camLook.y = lerp(this.camLook.y, lookY, kl);
      this.camLook.z = lerp(this.camLook.z, lookZ, kl);
    }
    // shake offsets
    let shx = 0, shy = 0, shz = 0;
    const speedShake = clamp((v.speed - 22) / 45, 0, 1) * (v.offroad ? 0.5 : 0.12) + (v.offroad ? clamp(v.speed / 30, 0, 1) * 0.22 : 0);
    const amp = this.shake + speedShake;
    if (amp > 0.001) {
      const tt = this.time * 43;
      shx = Math.sin(tt * 1.3) * amp * 0.12;
      shy = Math.sin(tt * 1.7 + 1.1) * amp * 0.1;
      shz = Math.cos(tt * 1.1) * amp * 0.12;
    }
    const roll = clamp(-v.accLat * 0.0035, -0.035, 0.035);
    this.camera.position.set(this.camPos.x + shx, this.camPos.y + shy, this.camPos.z + shz);
    this.camera.up.set(Math.sin(roll), Math.cos(roll), 0);
    this.camera.lookAt(this.camLook.x + shx * 0.3, this.camLook.y + shy * 0.3, this.camLook.z + shz * 0.3);
    this.camera.up.set(0, 1, 0);
    const baseFov = portrait ? 76 : compact ? 60 : 57;
    const targetFov = baseFov + clamp(v.speed * 0.22, 0, 10);
    this.camFov = snap || !this._fovInit ? targetFov : lerp(this.camFov, targetFov, smooth(3, dt));
    this._fovInit = true;
    this.camera.fov = this.camFov;
    this._lookTarget.copy(this.camLook);
    this.viewShiftOffset = 0;
  }

  _updateHoodCamera(dt, v, snap = false) {
    const visual = this.carVisual;
    if (!visual || !this.hoodCam) return;
    visual.root.updateMatrixWorld(true);
    this.hoodCam.getWorldPosition(this.camPos);
    this.hoodLook.getWorldPosition(this._lookTarget);
    // subtle engine / road vibration
    const amp = this.shake + clamp((v.speed - 20) / 55, 0, 1) * (v.offroad ? 0.14 : 0.035) + clamp(v.rpm / 7200, 0, 1) * 0.018;
    const tt = this.time * 47;
    const sx = Math.sin(tt * 1.4) * amp * 0.045;
    const sy = Math.sin(tt * 1.9 + 0.7) * amp * 0.035;
    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    const q = new THREE.Quaternion();
    visual.bodyGroup.getWorldQuaternion(q);
    this.camera.up.set(0, 1, 0).applyQuaternion(q);
    this.camera.lookAt(this._lookTarget.x + sx * 0.4, this._lookTarget.y + sy * 0.4, this._lookTarget.z);
    this.camera.up.set(0, 1, 0);
    const targetFov = 72 + clamp(v.speed * 0.17, 0, 8);
    this.camFov = snap || !this._fovInit ? targetFov : lerp(this.camFov, targetFov, smooth(3, dt));
    this._fovInit = true;
    this.camera.fov = this.camFov;
    this.viewShiftOffset = 0;
  }

  _applyViewOffset() {
    const w = this.width, h = this.height;
    const shift = Math.round(this.viewShiftOffset || 0);
    if (shift > 0) {
      this.camera.setViewOffset(w, h + shift, 0, shift, w, h);
    } else if (this.camera.view && this.camera.view.enabled) {
      this.camera.clearViewOffset();
    }
  }

  // ---------- per-frame update ----------
  update(dt, { v, mode = 'menu', cameraMode = 'chase', paused = false, resetSnap = false } = {}) {
    const realDt = Math.min(0.1, dt);
    this.time += realDt;
    this.v = v;
    if (!this.world || !v || !this.env) {
      this.camera.aspect = this.width / Math.max(1, this.height);
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const visualDt = paused ? 0 : Math.min(0.05, dt);
    if (this.carVisual) {
      const visualMode = mode === 'race' || mode === 'countdown' || mode === 'finishing' || mode === 'results' || mode === 'paused' ? cameraMode : 'chase';
      updateCarVisual(this.carVisual, v, this.env, paused ? 0 : visualDt, visualMode);
    }
    // camera
    let snap = resetSnap || !this.camInit;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - realDt * (1.4 + this.shake * 1.8));
    if (mode === 'menu') {
      this._updateAttractCamera(realDt);
    } else if (mode === 'results' || mode === 'paused') {
      // hold the last gameplay framing, only re-snap if requested
      if (resetSnap) {
        if (cameraMode === 'hood') this._updateHoodCamera(realDt, v, true);
        else this._updateChaseCamera(realDt, v, true);
      }
    } else {
      if (cameraMode === 'hood') this._updateHoodCamera(realDt, v, snap);
      else this._updateChaseCamera(realDt, v, snap);
    }
    this._applyViewOffset();
    this.camera.updateProjectionMatrix();
    // sky follows camera
    if (this.world.sky) this.world.sky.position.copy(this.camera.position);
    // particles / weather
    if (mode === 'race' || mode === 'finishing' || mode === 'countdown') {
      if (!paused) this._spawnDrivingEffects(realDt, v, this.env);
    } else {
      this.dustAcc = 0;
      this.chipAcc = 0;
    }
    this._updateParticles(paused ? 0 : realDt);
    this._updateWeatherFx(realDt, this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  renderOnly() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    if (this.world) disposeWorld(this.world);
  }
}
