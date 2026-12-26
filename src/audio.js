// Ridgeline Rally — tiny WebAudio engine hum and countdown beeps. Nothing else.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engine = null;
    this.voices = [];
    this.voiceWarned = false;
    this.loadVoices();
  }

  loadVoices() {
    try {
      const synth = window.speechSynthesis;
      if (!synth || !window.SpeechSynthesisUtterance) return;
      const grab = () => {
        const list = synth.getVoices ? synth.getVoices() : [];
        if (list && list.length) this.voices = list;
      };
      grab();
      if (!this.voices.length && !this.voiceWarned) {
        this.voiceWarned = true;
        synth.addEventListener && synth.addEventListener('voiceschanged', grab);
        synth.onvoiceschanged = grab;
      }
    } catch {
      this.voices = [];
    }
  }

  pickVoice() {
    if (!this.voices.length) this.loadVoices();
    const list = this.voices;
    if (!list.length) return null;
    const prefer = [
      /google uk english male/i, /microsoft ryan/i, /microsoft guy/i, /daniel/i, /alex/i,
      /google us english/i, /en-GB/i, /microsoft david/i, /fred/i, /karen/i, /moira/i, /tessa/i,
      /samantha/i, /female/i, /english/i,
    ];
    for (const re of prefer) {
      const v = list.find((x) => re.test(x.name || '') || re.test(x.lang || ''));
      if (v) return v;
    }
    return list.find((x) => /^en/i.test(x.lang || '')) || list[0];
  }

  // Energetic co-driver pacenote via SpeechSynthesis, with a cute beep fallback.
  callout(text) {
    const msg = String(text || '');
    if (!msg) return false;
    try {
      const synth = window.speechSynthesis;
      const Utter = window.SpeechSynthesisUtterance;
      if (synth && Utter) {
        if (!this.voices.length) this.loadVoices();
        const voice = this.pickVoice();
        if (synth.speaking || synth.pending) synth.cancel();
        const u = new Utter(msg);
        if (voice) { u.voice = voice; u.lang = voice.lang || 'en-GB'; }
        else u.lang = 'en-GB';
        u.rate = 1.18;
        u.pitch = 1.05;
        u.volume = 1.0;
        let failed = false;
        u.onerror = () => {
          if (!failed) {
            failed = true;
            this.pacenoteTone(msg);
          }
        };
        this.beep(1180, 0.035, 0.035, 'square');
        synth.speak(u);
        if (voice) return true;
        // no installed voice: speak() may silently no-op, so play the tone fallback too
        this.pacenoteTone(msg);
        return false;
      }
    } catch {
      /* fall through to tone fallback */
    }
    this.pacenoteTone(msg);
    return false;
  }

  stopVoice() {
    try {
      const synth = window.speechSynthesis;
      if (synth && (synth.speaking || synth.pending)) synth.cancel();
    } catch {
      /* optional */
    }
  }

  pacenoteTone(text) {
    const t = String(text || '').toLowerCase();
    const later = (freq, dur, vol, delay) => this.beep(freq, dur, vol, 'triangle', delay);
    if (t.includes('jump')) {
      later(520, 0.07, 0.09, 0);
      later(900, 0.13, 0.1, 0.075);
    } else if (t.includes('hairpin')) {
      later(780, 0.07, 0.09, 0);
      later(520, 0.07, 0.09, 0.07);
      later(340, 0.14, 0.09, 0.14);
    } else if (t.includes('drop')) {
      later(640, 0.06, 0.09, 0);
      later(430, 0.06, 0.09, 0.06);
      later(280, 0.14, 0.09, 0.12);
    } else if (t.includes('finish')) {
      later(700, 0.08, 0.09, 0);
      later(980, 0.16, 0.1, 0.085);
    } else {
      const right = t.includes('right');
      const pitch = right ? 680 : t.includes('left') ? 460 : 560;
      const n = t.includes('caution') ? 3 : 1;
      for (let i = 0; i < n; i++) later(pitch - i * 55, 0.065, 0.085, i * 0.07);
    }
  }

  unlock() {
    this.loadVoices();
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
