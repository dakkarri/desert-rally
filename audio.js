// Procedural sound effects: engine, wind, gravel and impacts. Generated in code,
// no audio files, silent until the first click or key press.
import { clamp } from './util.js';

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.sfxOn = true;
    this.sfxVol = 0.6;
    this._impactCooldown = 0;
  }

  init() {
    if (this.ctx) { this.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = this.sfxOn ? this.sfxVol : 0;
    this.sfxGain.connect(ctx.destination);

    // ---- engine ----
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 700;
    this.engFilter.Q.value = 3;
    this.engGain.connect(this.engFilter);
    this.engFilter.connect(this.sfxGain);

    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc1.frequency.value = 55;
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'square';
    this.osc2.frequency.value = 82;
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.5;
    this.osc1.connect(oscGain);
    this.osc2.connect(oscGain);
    oscGain.connect(this.engGain);
    this.osc1.start();
    this.osc2.start();

    // ---- noise sources (wind + gravel) ----
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    this.windSrc = ctx.createBufferSource();
    this.windSrc.buffer = buf;
    this.windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 900;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.sfxGain);
    this.windSrc.start();

    this.gravelSrc = ctx.createBufferSource();
    this.gravelSrc.buffer = buf;
    this.gravelSrc.loop = true;
    this.gravelFilter = ctx.createBiquadFilter();
    this.gravelFilter.type = 'bandpass';
    this.gravelFilter.frequency.value = 1500;
    this.gravelFilter.Q.value = 1.2;
    this.gravelGain = ctx.createGain();
    this.gravelGain.gain.value = 0;
    this.gravelSrc.connect(this.gravelFilter);
    this.gravelFilter.connect(this.gravelGain);
    this.gravelGain.connect(this.sfxGain);
    this.gravelSrc.start();

    this.ready = true;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  setSfx(on) {
    this.sfxOn = on;
    if (this.ready) this.sfxGain.gain.setTargetAtTime(on ? this.sfxVol : 0, this.ctx.currentTime, 0.1);
  }

  setSfxVol(v) {
    this.sfxVol = clamp(v, 0, 1);
    if (this.ready && this.sfxOn) this.sfxGain.gain.setTargetAtTime(this.sfxVol, this.ctx.currentTime, 0.08);
  }

  update(speedMs, nitro, offroad, dt) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    const s = clamp(Math.abs(speedMs) / 72, 0, 1.3);
    const rpm = 900 + s * 5200 + (nitro ? 900 : 0);
    const f = rpm / 60 * 2;
    this.osc1.frequency.setTargetAtTime(38 + f * 0.55, now, 0.06);
    this.osc2.frequency.setTargetAtTime((38 + f * 0.55) * 1.51, now, 0.06);
    this.engFilter.frequency.setTargetAtTime(320 + s * 2600 + (nitro ? 700 : 0), now, 0.08);
    this.engGain.gain.setTargetAtTime(0.055 + s * 0.14, now, 0.1);
    this.windGain.gain.setTargetAtTime(0.02 + s * s * 0.22, now, 0.15);
    this.windFilter.frequency.setTargetAtTime(500 + s * 1400, now, 0.2);
    this.gravelGain.gain.setTargetAtTime(offroad ? 0.05 + s * 0.16 : 0.0, now, 0.12);
    if (this._impactCooldown > 0) this._impactCooldown -= dt;
  }

  impact(strength = 1) {
    if (!this.ready || !this.sfxOn || this._impactCooldown > 0) return;
    this._impactCooldown = 0.35;
    const ctx = this.ctx, now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5 * strength, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    src.connect(bp); bp.connect(g); g.connect(this.sfxGain);
    src.start(now); src.stop(now + 0.4);

    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(90, now);
    thump.frequency.exponentialRampToValueAtTime(45, now + 0.2);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.35 * strength, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    thump.connect(tg); tg.connect(this.sfxGain);
    thump.start(now); thump.stop(now + 0.3);
  }
}
