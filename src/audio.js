// Ridgeline Rally — lightweight WebAudio engine synth, impact SFX and co-driver speech.
// Everything is generated at runtime from a few oscillators and one noise buffer.

export class RallyAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engine = null;
    this.enabled = true;
    this.voiceEnabled = true;
    this._noiseBuf = null;
    this._voice = null;
    this._canSpeak =
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined';
    if (this._canSpeak) {
      const pickVoice = () => {
        try {
          const voices = window.speechSynthesis.getVoices() || [];
          if (!voices.length) return;
          const en = voices.filter((v) => /^en([-_]|$)/i.test(v.lang || ''));
          this._voice =
            en.find((v) => /google uk english male|daniel|george|arthur|oliver/i.test(v.name)) ||
            en.find((v) => /en-gb|en_gb|google uk/i.test(`${v.lang} ${v.name}`)) ||
            en.find((v) => /natural|premium|enhanced/i.test(v.name)) ||
            en[0] ||
            voices[0];
        } catch {
          /* voices can be unavailable before a user gesture */
        }
      };
      pickVoice();
      try {
        window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
      } catch {
        /* older engines only expose onvoiceschanged */
      }
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.enabled ? 0.72 : 0;
        this.master.connect(this.ctx.destination);
      } catch {
        this.ctx = null;
        this.master = null;
        return;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.72 : 0, this.ctx.currentTime, 0.03);
    }
  }

  setVoiceEnabled(on) {
    this.voiceEnabled = !!on;
    if (!on) this.speakCancel();
  }

  _noise() {
    if (this._noiseBuf) return this._noiseBuf;
    const len = Math.floor(this.ctx.sampleRate * 1.0);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this._noiseBuf = buf;
    return buf;
  }

  startEngine() {
    this.unlock();
    if (!this.ctx) return;
    if (this.engine) {
      this.engine.active = true;
      return;
    }
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 600;
    filter.Q.value = 0.8;
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    const g1 = ctx.createGain();
    g1.gain.value = 0.55;
    const g2 = ctx.createGain();
    g2.gain.value = 0.3;
    osc1.connect(g1).connect(filter);
    osc2.connect(g2).connect(filter);
    filter.connect(out).connect(this.master);

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this._noise();
    noiseSrc.loop = true;
    const nFilter = ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.value = 900;
    nFilter.Q.value = 0.7;
    const nGain = ctx.createGain();
    nGain.gain.value = 0;
    noiseSrc.connect(nFilter).connect(nGain).connect(this.master);

    osc1.start();
    osc2.start();
    noiseSrc.start();
    this.engine = { out, filter, osc1, osc2, noiseSrc, nFilter, nGain, active: true };
  }

  updateEngine({ rpm = 950, redline = 7000, throttle = 0, speed = 0, surface = 'gravel', offroad = false, active = true }) {
    if (!this.ctx || !this.engine) return;
    const e = this.engine;
    const t = this.ctx.currentTime;
    const on = active && this.enabled;
    const rev = Math.min(1.2, rpm / Math.max(1, redline));
    e.out.gain.setTargetAtTime(on ? 0.032 + throttle * 0.055 + rev * 0.014 : 0, t, 0.05);
    const fire = Math.max(24, (rpm / 60) * 2);
    e.osc1.frequency.setTargetAtTime(fire, t, 0.035);
    e.osc2.frequency.setTargetAtTime(fire * 0.5, t, 0.035);
    e.filter.frequency.setTargetAtTime(300 + throttle * 950 + rev * 900, t, 0.05);
    const surf = surface === 'tarmac' ? 0.32 : surface === 'snow' ? 0.68 : surface === 'mud' ? 0.95 : 1.0;
    const ng = on ? Math.min(0.05, speed * 0.0012 * surf + (offroad ? 0.012 : 0)) : 0;
    e.nGain.gain.setTargetAtTime(ng, t, 0.08);
    e.nFilter.frequency.setTargetAtTime(480 + speed * 14 + (offroad ? 320 : 0), t, 0.08);
  }

  stopEngine() {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    this.engine.out.gain.setTargetAtTime(0, t, 0.04);
    this.engine.nGain.gain.setTargetAtTime(0, t, 0.04);
  }

  beep(freq = 660, dur = 0.12, type = 'square', vol = 0.09) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  click() {
    this.beep(720, 0.045, 'square', 0.045);
  }

  thud(intensity = 5) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const k = Math.max(0.25, Math.min(1, intensity / 10 + 0.25));
    const src = ctx.createBufferSource();
    src.buffer = this._noise();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(420 + k * 900, t);
    f.frequency.exponentialRampToValueAtTime(110, t + 0.24);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22 * k, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5, 0.34);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(96, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.2);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.16 * k, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(og).connect(this.master);
    o.start(t);
    o.stop(t + 0.26);
  }

  speak(text, { rate = 1.12, pitch = 0.92 } = {}) {
    if (!this.voiceEnabled || !this._canSpeak || !text) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      if (this._voice) u.voice = this._voice;
      u.lang = this._voice?.lang || 'en-GB';
      u.rate = rate;
      u.pitch = pitch;
      u.volume = 1;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch {
      /* speech is strictly a bonus */
    }
  }

  speakCancel() {
    if (!this._canSpeak) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
}
