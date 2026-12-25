// Ridgeline Rally — tiny WebAudio engine hum and countdown beeps. Nothing else.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engine = null;
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.55;
        this.master.connect(this.ctx.destination);

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 420;
        filter.Q.value = 1.2;

        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        filter.connect(gain);
        gain.connect(this.master);

        const oscA = this.ctx.createOscillator();
        oscA.type = 'sawtooth';
        oscA.frequency.value = 52;
        oscA.connect(filter);

        const oscBGain = this.ctx.createGain();
        oscBGain.gain.value = 0.35;
        const oscB = this.ctx.createOscillator();
        oscB.type = 'square';
        oscB.frequency.value = 26;
        oscB.connect(oscBGain);
        oscBGain.connect(filter);

        oscA.start();
        oscB.start();
        this.engine = { oscA, oscB, filter, gain };
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      this.ctx = null;
      this.engine = null;
    }
  }

  setEngine(speed01, throttle, active) {
    const e = this.engine;
    if (!this.ctx || !e) return;
    try {
      const now = this.ctx.currentTime;
      const s = Math.min(1, Math.max(0, speed01 || 0));
      const th = active ? Math.min(1, Math.max(0, throttle || 0)) : 0;
      // Fake 4 gears so the pitch rises and drops like a rally car
      const gears = 4;
      const g = Math.min(gears - 1, Math.floor(s * gears));
      const local = s >= 1 ? 1 : Math.min(1, s * gears - g);
      const rpm = 0.28 + local * 0.72;
      const freq = 52 + rpm * 92 + th * 8;
      e.oscA.frequency.setTargetAtTime(freq, now, 0.04);
      e.oscB.frequency.setTargetAtTime(freq * 0.5, now, 0.04);
      e.filter.frequency.setTargetAtTime(320 + rpm * 680 + th * 180, now, 0.06);
      const vol = active ? 0.04 + th * 0.045 + s * 0.02 : 0;
      e.gain.gain.setTargetAtTime(vol, now, 0.07);
    } catch {
      /* audio is optional */
    }
  }

  beep(freq, dur = 0.12, vol = 0.12, type = 'square', delay = 0) {
    if (!this.ctx || !this.master) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    } catch {
      /* audio is optional */
    }
  }

  finishJingle() {
    this.beep(660, 0.16, 0.11, 'square', 0);
    this.beep(880, 0.16, 0.11, 'square', 0.13);
    this.beep(1175, 0.34, 0.13, 'square', 0.26);
  }
}
