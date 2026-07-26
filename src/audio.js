/* ══════════════════════════════════════════════════════════════
   Sound, synthesised. No files ship with this game.

   Everything here is oscillators and shaped noise through one
   generated reverb, which keeps the whole thing under 200 lines
   and means the far side of the moon can sound different from the
   near side without anyone recording two ambiences.
   ══════════════════════════════════════════════════════════════ */

import { BIOME } from './config.js';

export class Audio {
  constructor() {
    this.ok = false;
    this.enabled = true;
  }

  start() {
    if (this.ok || !this.enabled) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.ok = true;

    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 5; comp.release.value = 0.35;
    this.master.connect(comp).connect(ctx.destination);

    // ── reverb ────────────────────────────────────────────────
    // Exponentially decaying noise. A moon with no weather to speak
    // of and a lot of rock should sound large and slightly cold.
    const len = Math.floor(ctx.sampleRate * 2.6);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * (1 - t * 0.2);
      }
    }
    this.verb = ctx.createConvolver();
    this.verb.buffer = buf;
    this.verbGain = ctx.createGain();
    this.verbGain.gain.value = 0.34;
    this.verb.connect(this.verbGain).connect(this.master);

    this.dry = ctx.createGain();
    this.dry.gain.value = 0.85;
    this.dry.connect(this.master);

    this._pad();
    this._wind();
    this._surf();

    this.master.gain.linearRampToValueAtTime(0.85, ctx.currentTime + 3.5);
  }

  /* ── the drone under everything ─────────────────────────────
     Five voices on a stacked fifth. The filter opens with altitude
     and the whole chord drops a fourth on the night side, which is
     the only music cue the game has and the only one it needs. */
  _pad() {
    const ctx = this.ctx;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.0;
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 420;
    this.padFilter.Q.value = 0.7;
    this.padGain.connect(this.padFilter);
    this.padFilter.connect(this.dry);
    this.padFilter.connect(this.verb);

    this.padOsc = [];
    const ratios = [1, 1.5, 2, 3, 4.02];
    ratios.forEach((r, i) => {
      const o = ctx.createOscillator();
      o.type = i > 2 ? 'sine' : 'triangle';
      o.frequency.value = 55 * r;
      o.detune.value = (i - 2) * 5.5;
      const g = ctx.createGain();
      g.gain.value = [0.42, 0.24, 0.19, 0.10, 0.055][i];
      o.connect(g).connect(this.padGain);
      o.start();
      this.padOsc.push(o);

      // A slow independent tremolo per voice, so the chord never sits
      // perfectly still and never lines up with itself.
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.031 + i * 0.017;
      const la = ctx.createGain();
      la.gain.value = g.gain.value * 0.45;
      lfo.connect(la).connect(g.gain);
      lfo.start();
    });
    this.padGain.gain.linearRampToValueAtTime(0.34, ctx.currentTime + 6);
  }

  _wind() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, 4);
    src.loop = true;
    this.windF = ctx.createBiquadFilter();
    this.windF.type = 'bandpass';
    this.windF.frequency.value = 480;
    this.windF.Q.value = 0.55;
    this.windG = ctx.createGain();
    this.windG.gain.value = 0.020;
    src.connect(this.windF).connect(this.windG).connect(this.dry);
    this.windG.connect(this.verb);
    src.start();
    this.windSrc = src;
  }

  _surf() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, 5);
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 700; f.Q.value = 0.4;
    this.surfG = ctx.createGain();
    this.surfG.gain.value = 0.0;
    src.connect(f).connect(this.surfG).connect(this.dry);
    this.surfG.connect(this.verb);
    // Slow swell on the surf level so it breathes instead of hissing.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const la = ctx.createGain(); la.gain.value = 0.5;
    lfo.connect(la).connect(this.surfG.gain);
    lfo.start();
    src.start();
  }

  /** Called every frame with the walker's situation. */
  update(dt, { speed, altitude, night, nearWater, swimming }) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const k = 0.35;

    ramp(this.windG.gain, 0.014 + altitude * 0.075 + speed * 0.0022, t, k);
    ramp(this.windF.frequency, 360 + altitude * 720 + speed * 22, t, k);
    ramp(this.surfG.gain, nearWater * (swimming ? 0.10 : 0.055), t, k);
    ramp(this.padFilter.frequency, 300 + altitude * 900 + (1 - night) * 260, t, 1.2);

    // Night drops the fundamental a fourth. The ear reads it as the
    // world getting bigger.
    const base = night > 0.55 ? 41.2 : 55;
    const ratios = [1, 1.5, 2, 3, 4.02];
    this.padOsc.forEach((o, i) => ramp(o.frequency, base * ratios[i], t, 3.0));
  }

  /* ── one-shots ─────────────────────────────────────────────── */

  step(biome, hard = 1) {
    if (!this.ok) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const cfg = {
      [BIOME.SNOW]: [900, 0.10, 0.030], [BIOME.ICE]: [1500, 0.07, 0.036],
      [BIOME.SCREE]: [2400, 0.09, 0.055], [BIOME.HIGHLAND]: [1500, 0.10, 0.042],
      [BIOME.FOREST]: [700, 0.13, 0.036], [BIOME.MEADOW]: [820, 0.12, 0.032],
      [BIOME.DUNE]: [620, 0.11, 0.030], [BIOME.SHORE]: [560, 0.14, 0.034],
      [BIOME.SHELF]: [340, 0.22, 0.060], [BIOME.ABYSS]: [300, 0.24, 0.060],
    }[biome] || [800, 0.12, 0.034];

    const [freq, dur, vol] = cfg;
    const src = ctx.createBufferSource();
    src.buffer = this.noise || (this.noise = noiseBuffer(ctx, 1));
    src.playbackRate.value = 0.8 + Math.random() * 0.5;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq * (0.85 + Math.random() * 0.3);
    f.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol * hard, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.dry);
    g.connect(this.verb);
    src.start(t); src.stop(t + dur + 0.02);
  }

  /** The cairn. Inharmonic partials, long tail — a struck stone bell. */
  bell(root = 196) {
    if (!this.ok) return;
    const ctx = this.ctx, t = ctx.currentTime;
    [[1, 0.30, 3.6], [2.02, 0.18, 2.6], [3.01, 0.11, 2.0],
     [4.16, 0.07, 1.5], [5.43, 0.045, 1.1], [6.79, 0.03, 0.8]]
      .forEach(([r, a, d], i) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = root * r;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(a, t + 0.006 + i * 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g).connect(this.dry);
        g.connect(this.verb);
        o.start(t); o.stop(t + d + 0.05);
      });
  }

  /** Survey milestone: two clean tones, a fifth apart. */
  blip(up = true) {
    if (!this.ok) return;
    const ctx = this.ctx, t = ctx.currentTime;
    [[0, 784], [0.11, up ? 1174.7 : 587.3]].forEach(([off, f]) => {
      const o = ctx.createOscillator();
      o.type = 'sine'; o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + off);
      g.gain.exponentialRampToValueAtTime(0.10, t + off + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.34);
      o.connect(g).connect(this.dry);
      g.connect(this.verb);
      o.start(t + off); o.stop(t + off + 0.4);
    });
  }

  splash() {
    if (!this.ok) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise || (this.noise = noiseBuffer(ctx, 1));
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3200, t);
    f.frequency.exponentialRampToValueAtTime(320, t + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    src.connect(f).connect(g).connect(this.dry);
    g.connect(this.verb);
    src.start(t); src.stop(t + 0.45);
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.ok) ramp(this.master.gain, on ? 0.85 : 0.0, this.ctx.currentTime, 0.4);
  }
}

function noiseBuffer(ctx, seconds) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  // Brown-ish noise: integrated white, which has a far more natural
  // spectrum for wind and surf than flat white does.
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.032 * w) / 1.032;
    d[i] = last * 3.2 + w * 0.22;
  }
  return b;
}

function ramp(param, value, t, tau) {
  if (!Number.isFinite(value)) return;
  param.setTargetAtTime(value, t, tau);
}
