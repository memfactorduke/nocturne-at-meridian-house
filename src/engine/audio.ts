import type { CommsChannel, FloorId } from '../types/game';

/**
 * Procedural 1926 Art Deco Noir Web Audio synthesizer.
 * Zero external assets; safely no-ops in Node/Vitest or headless environments without AudioContext.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  // Ambient drone/bed nodes
  private ambienceGain: GainNode | null = null;
  private ambienceFilter: BiquadFilterNode | null = null;
  private ambienceOsc: OscillatorNode | null = null;
  private ambienceSubOsc: OscillatorNode | null = null;
  private ambienceNoiseSrc: AudioBufferSourceNode | null = null;
  private ambienceStarted = false;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, now, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // Autoplay policy may defer until next gesture
      });
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.72;
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx, 2.0);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private ready(): { ctx: AudioContext; out: GainNode } | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return null;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return { ctx, out: this.masterGain };
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
    filterFreq?: number
  ): void {
    const r = this.ready();
    if (!r) return;
    const { ctx, out } = r;
    const now = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    if (filterFreq) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq, now);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(out);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playNoiseBurst(
    duration: number,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    volume: number,
    delay = 0
  ): void {
    const r = this.ready();
    if (!r || !this.noiseBuffer) return;
    const { ctx, out } = r;
    const now = ctx.currentTime + delay;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(q, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.01, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    src.start(now, Math.random() * 0.8, duration + 0.03);
  }

  public playFootstep(crouching: boolean, creaky: boolean): void {
    const vol = crouching ? 0.045 : 0.11;
    const pitch = crouching ? 240 : 420;
    this.playNoiseBurst(0.065, 'bandpass', pitch + Math.random() * 90, 1.8, vol);
    this.playTone(crouching ? 75 : 115, 48, 0.06, 'triangle', vol * 0.7);

    if (creaky && !crouching) {
      // Distinct weathered wood plank groan
      this.playTone(290 + Math.random() * 45, 165, 0.28, 'sawtooth', 0.09, 0.015, 680);
      this.playTone(540 + Math.random() * 60, 390, 0.22, 'triangle', 0.06, 0.03, 950);
    }
  }

  public playCoinToss(): void {
    // Crisp upward brass flick
    this.playTone(1850, 2950, 0.09, 'sine', 0.1);
    this.playTone(3400, 4200, 0.07, 'triangle', 0.055, 0.01);
  }

  public playCoinLand(): void {
    // Multi-bounce metallic clink
    const bounces = [
      { delay: 0, freq: 3150, vol: 0.14 },
      { delay: 0.075, freq: 3420, vol: 0.095 },
      { delay: 0.135, freq: 3680, vol: 0.06 },
      { delay: 0.185, freq: 3890, vol: 0.035 },
    ];
    for (const b of bounces) {
      this.playTone(b.freq, b.freq * 0.96, 0.11, 'sine', b.vol, b.delay);
      this.playTone(b.freq * 1.48, b.freq * 1.43, 0.08, 'triangle', b.vol * 0.45, b.delay);
    }
  }

  public playSuspicion(stage: 'curious' | 'alarmed'): void {
    if (stage === 'curious') {
      // Subtle noir inquisitive double-note
      this.playTone(330, 370, 0.14, 'triangle', 0.12, 0, 900);
      this.playTone(440, 466, 0.18, 'triangle', 0.11, 0.1, 1100);
    } else {
      // Sharp brass alarm sting
      this.playTone(233, 220, 0.24, 'sawtooth', 0.15, 0, 1200);
      this.playTone(466, 440, 0.28, 'sawtooth', 0.13, 0.04, 1600);
      this.playTone(698, 659, 0.22, 'triangle', 0.1, 0.08);
    }
  }

  public playCommsPulse(channel: CommsChannel): void {
    switch (channel) {
      case 'voice':
        // Harbor whistle trill
        this.playTone(1480, 1760, 0.11, 'sine', 0.08);
        this.playTone(1760, 1520, 0.14, 'sine', 0.07, 0.11);
        break;
      case 'radio':
        // Shortwave Morse chirp + static burst
        this.playNoiseBurst(0.14, 'bandpass', 2400, 3.0, 0.07);
        this.playTone(1180, 1180, 0.05, 'square', 0.065, 0.01, 2200);
        this.playTone(1520, 1520, 0.07, 'square', 0.065, 0.08, 2200);
        break;
      case 'acoustic_link':
        // Harmonic brass clockwork chime
        this.playTone(880, 880, 0.26, 'sine', 0.1);
        this.playTone(1320, 1320, 0.22, 'sine', 0.07, 0.02);
        this.playTone(2640, 2600, 0.18, 'triangle', 0.04, 0.03);
        break;
      case 'command':
        // Authoritative brass horn command
        this.playTone(392, 523, 0.14, 'sawtooth', 0.12, 0, 1400);
        this.playTone(523, 587, 0.2, 'sawtooth', 0.12, 0.12, 1600);
        break;
    }
  }

  public playAetherToggle(on: boolean): void {
    if (on) {
      this.playTone(260, 780, 0.28, 'sine', 0.12);
      this.playTone(520, 1170, 0.32, 'triangle', 0.08, 0.03);
      this.playNoiseBurst(0.22, 'highpass', 2800, 1.2, 0.05);
    } else {
      this.playTone(720, 220, 0.22, 'sine', 0.1);
      this.playTone(480, 180, 0.2, 'triangle', 0.06, 0.02);
    }
  }

  public playPeek(on: boolean): void {
    if (on) {
      // Brass optical lens click + soft focus swell
      this.playNoiseBurst(0.04, 'bandpass', 1900, 2.5, 0.08);
      this.playTone(420, 630, 0.16, 'sine', 0.08, 0.02);
    } else {
      this.playNoiseBurst(0.035, 'bandpass', 1500, 2.5, 0.07);
      this.playTone(580, 360, 0.12, 'sine', 0.07, 0.01);
    }
  }

  public playPortalTraverse(): void {
    // Architectural descent/ascent resonance
    this.playTone(165, 247, 0.22, 'triangle', 0.13, 0, 750);
    this.playTone(247, 330, 0.24, 'sine', 0.1, 0.09);
    this.playNoiseBurst(0.14, 'lowpass', 600, 1.0, 0.08, 0.02);
  }

  public playClueFound(): void {
    // Classic Art Deco mystery arpeggio (D minor 9 shimmer)
    const notes = [293.66, 349.23, 440, 523.25, 659.25];
    notes.forEach((n, idx) => {
      this.playTone(n, n, 0.32, 'triangle', 0.09, idx * 0.065, 2200);
    });
  }

  public playMechanical(kind: 'valve' | 'breaker' | 'gong' | 'unlock'): void {
    switch (kind) {
      case 'valve':
        // Iron creak + steam hiss
        this.playTone(140, 95, 0.32, 'sawtooth', 0.12, 0, 500);
        this.playNoiseBurst(0.55, 'bandpass', 1600, 1.1, 0.14, 0.12);
        break;
      case 'breaker':
        // Heavy switch clunk + electrical power-down buzz
        this.playNoiseBurst(0.06, 'bandpass', 900, 2.0, 0.16);
        this.playTone(480, 85, 0.42, 'sawtooth', 0.12, 0.04, 1100);
        break;
      case 'gong':
        // Deep resonant belfry bell strike
        this.playTone(146.8, 144.0, 1.35, 'sine', 0.22);
        this.playTone(293.6, 290.0, 1.05, 'triangle', 0.14, 0.01);
        this.playTone(438.0, 430.0, 0.85, 'sine', 0.09, 0.015);
        this.playTone(692.0, 678.0, 0.5, 'sine', 0.05, 0.02);
        break;
      case 'unlock':
        // Crisp vault tumbler clicks + golden chime
        this.playNoiseBurst(0.04, 'bandpass', 2200, 3.0, 0.1);
        this.playNoiseBurst(0.04, 'bandpass', 2600, 3.0, 0.1, 0.07);
        this.playTone(587.33, 587.33, 0.34, 'sine', 0.12, 0.13);
        this.playTone(880, 880, 0.42, 'triangle', 0.1, 0.21);
        break;
    }
  }

  public playRotateCamera(): void {
    this.playNoiseBurst(0.045, 'bandpass', 1350, 2.2, 0.06);
    this.playTone(320, 410, 0.07, 'sine', 0.055);
  }

  public playCaught(): void {
    // Dramatic noir low brass chord hit
    this.playTone(110, 98, 0.75, 'sawtooth', 0.2, 0, 620);
    this.playTone(155.56, 146.8, 0.72, 'sawtooth', 0.16, 0.03, 760);
    this.playTone(207.65, 196.0, 0.65, 'triangle', 0.12, 0.05);
    this.playNoiseBurst(0.25, 'lowpass', 480, 1.0, 0.14);
  }

  public playVictory(): void {
    // Triumphant Art Deco brass fanfare (D major 9 resolution)
    const notes = [293.66, 369.99, 440, 587.33, 739.99, 880];
    notes.forEach((freq, idx) => {
      this.playTone(freq, freq, 0.55, 'triangle', 0.11, idx * 0.09, 2600);
      this.playTone(freq * 0.5, freq * 0.5, 0.65, 'sine', 0.08, idx * 0.09);
    });
  }

  public updateAmbience(floor: FloorId, aetherActive: boolean, playing: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;

    if (!this.ambienceStarted && playing && !this.muted && ctx.state === 'running') {
      this.startAmbienceNodes(ctx, this.masterGain);
    }

    if (!this.ambienceStarted || !this.ambienceGain || !this.ambienceFilter || !this.ambienceOsc) {
      return;
    }

    const now = ctx.currentTime;
    const targetGain = !playing || this.muted ? 0.0001 : aetherActive ? 0.055 : 0.038;

    // Distinct subtle floor acoustic profiles
    const floorProfiles: Record<FloorId, { freq: number; filter: number }> = {
      0: { freq: 58, filter: 240 }, // Cavern rumble & water hum
      1: { freq: 65, filter: 380 }, // Night wind & distant harbor
      2: { freq: 73, filter: 310 }, // Quiet timber hall
      3: { freq: 82, filter: 420 }, // Clockwork hum
      4: { freq: 92, filter: 520 }, // High coastal breeze
    };

    const profile = floorProfiles[floor];
    const targetFreq = aetherActive ? profile.freq * 1.5 : profile.freq;
    const targetFilter = aetherActive ? 980 : profile.filter;

    this.ambienceGain.gain.setTargetAtTime(targetGain, now, 0.25);
    this.ambienceOsc.frequency.setTargetAtTime(targetFreq, now, 0.35);
    if (this.ambienceSubOsc) {
      this.ambienceSubOsc.frequency.setTargetAtTime(targetFreq * 0.5, now, 0.35);
    }
    this.ambienceFilter.frequency.setTargetAtTime(targetFilter, now, 0.3);
  }

  private startAmbienceNodes(ctx: AudioContext, out: GainNode): void {
    try {
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;
      filter.Q.value = 1.2;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 65;

      const subOsc = ctx.createOscillator();
      subOsc.type = 'triangle';
      subOsc.frequency.value = 32.5;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.35;

      osc.connect(filter);
      subOsc.connect(subGain);
      subGain.connect(filter);

      if (this.noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        noise.loop = true;
        const noiseGain = ctx.createGain();
        noiseGain.gain.value = 0.14;
        noise.connect(noiseGain);
        noiseGain.connect(filter);
        noise.start();
        this.ambienceNoiseSrc = noise;
      }

      filter.connect(gain);
      gain.connect(out);

      osc.start();
      subOsc.start();

      this.ambienceGain = gain;
      this.ambienceFilter = filter;
      this.ambienceOsc = osc;
      this.ambienceSubOsc = subOsc;
      this.ambienceStarted = true;
    } catch {
      this.ambienceStarted = false;
    }
  }

  public dispose(): void {
    try {
      this.ambienceOsc?.stop();
      this.ambienceSubOsc?.stop();
      this.ambienceNoiseSrc?.stop();
      this.ctx?.close().catch(() => {});
    } catch {
      // ignore teardown errors
    }
    this.ctx = null;
    this.masterGain = null;
    this.ambienceStarted = false;
  }
}
