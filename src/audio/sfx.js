/**
 * Synthesized Web Audio SFX for Blackjack+
 * Zero external asset dependencies; crisp tactile casino acoustics.
 */

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem('blackjack_plus_muted') === '1';
    } catch {
      this.muted = false;
    }
  }

  ensureContext() {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      localStorage.setItem('blackjack_plus_muted', this.muted ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    return this.muted;
  }

  playTone(freq, duration, type = 'sine', gainPeak = 0.08, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playNoise(duration = 0.07, gainPeak = 0.05, filterFreq = 1800, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.35));
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  card() {
    this.playNoise(0.065, 0.07, 2200);
    this.playTone(320, 0.05, 'triangle', 0.03);
  }

  chip() {
    this.playTone(1950, 0.06, 'sine', 0.05);
    this.playTone(2780, 0.05, 'sine', 0.035, 0.025);
  }

  check() {
    this.playTone(190, 0.06, 'triangle', 0.07);
    this.playTone(150, 0.05, 'triangle', 0.05, 0.06);
  }

  fold() {
    this.playNoise(0.09, 0.05, 1100);
    this.playTone(220, 0.12, 'sine', 0.04);
  }

  bust() {
    this.playTone(230, 0.14, 'sawtooth', 0.035);
    this.playTone(175, 0.18, 'sawtooth', 0.03, 0.09);
  }

  win() {
    this.playTone(523.25, 0.12, 'triangle', 0.07, 0);
    this.playTone(659.25, 0.12, 'triangle', 0.07, 0.09);
    this.playTone(783.99, 0.22, 'triangle', 0.08, 0.18);
  }

  lose() {
    this.playTone(349.23, 0.14, 'sine', 0.05, 0);
    this.playTone(293.66, 0.22, 'sine', 0.05, 0.12);
  }
}

export const sfx = new SoundEngine();
