import type { RhythmTrackSpec } from './rhythmCharts.js';

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Sample-accurate Web Audio multi-track procedural music sequencer for Chengdu Beat.
 * Uses AudioContext.currentTime as the single clock source so notes & music stay 100% locked.
 */
export class RhythmAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private timer: number | null = null;
  private track: RhythmTrackSpec | null = null;
  private songStartCtxTime = 0;
  private nextStepIdx = 0;
  private running = false;
  muted = false;

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);
      // Reusable 0.4s white noise buffer for drums
      const len = Math.floor(this.ctx.sampleRate * 0.4);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.72, this.ctx.currentTime, 0.02);
    }
  }

  startSong(track: RhythmTrackSpec): void {
    const ctx = this.ensure();
    this.stopSong();
    if (!ctx) return;
    this.track = track;
    this.songStartCtxTime = ctx.currentTime + 0.12;
    this.nextStepIdx = -8; // 1-bar countdown clicks (-8..-1 -> beats 0..3)
    this.running = true;
    this.scheduleAhead();
    this.timer = window.setInterval(() => this.scheduleAhead(), 35);
  }

  stopSong(): void {
    this.running = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Returns elapsed song time in seconds aligned with buildChart() (0 = countdown start). */
  getSongTimeSec(): number {
    if (!this.ctx || !this.running) return 0;
    return this.ctx.currentTime - this.songStartCtxTime;
  }

  private scheduleAhead(): void {
    if (!this.running || !this.ctx || !this.track) return;
    const t = this.track;
    const beatSec = 60 / t.bpm;
    const stepSec = beatSec / 2;
    const leadInSec = beatSec * 4;
    const totalSteps = t.bars * 8;
    const horizon = this.ctx.currentTime + 0.16;

    while (this.nextStepIdx < totalSteps) {
      const when = this.songStartCtxTime + leadInSec + this.nextStepIdx * stepSec;
      if (when > horizon) break;
      if (this.nextStepIdx < 0) {
        // 4 subtle count-in woodblock clicks
        if ((this.nextStepIdx + 8) % 2 === 0) {
          this.playCountClick(when, this.nextStepIdx === -2);
        }
      } else {
        this.scheduleMusicStep(t, this.nextStepIdx, when, stepSec);
      }
      this.nextStepIdx += 1;
    }
  }

  private scheduleMusicStep(t: RhythmTrackSpec, step: number, when: number, stepSec: number): void {
    const bar = Math.floor(step / 8);
    const stepInBar = step % 8;
    const sectionB = Math.floor(bar / 4) % 2 === 1;
    const bassMidi = t.bassProgression[bar % t.bassProgression.length];
    const chord = t.chordIntervals[bar % t.chordIntervals.length];

    // 1. Drums (groove tailored to theme)
    if (t.theme === 'plaza') {
      // Four-on-the-floor disco/dance kick + crisp clap + offbeat hi-hat
      if (stepInBar % 2 === 0) this.playKick(when, 0.32);
      if (stepInBar === 2 || stepInBar === 6) this.playSnare(when, 0.18);
      if (stepInBar % 2 === 1) this.playHat(when, 0.08);
    } else {
      // Warm folk / acoustic kit groove
      if (stepInBar === 0 || stepInBar === 5) this.playKick(when, 0.24);
      if (stepInBar === 2 || stepInBar === 6) this.playSnare(when, 0.11);
      if (stepInBar % 2 === 0 || sectionB) this.playHat(when, 0.045);
    }

    // 2. Warm Chord Pad at bar start
    if (stepInBar === 0) {
      for (const iv of chord) {
        this.playPadNote(midiToHz(bassMidi + iv), when, stepSec * 7.6, t.theme === 'concert' ? 0.055 : 0.042);
      }
    }

    // 3. Rhythmic Bassline
    if (t.theme === 'plaza') {
      const octaveBump = stepInBar % 2 === 1 ? 12 : 0;
      this.playBass(midiToHz(bassMidi + octaveBump), when, stepSec * 0.85, 0.16);
    } else if (stepInBar === 0 || stepInBar === 3 || stepInBar === 4 || stepInBar === 6) {
      const fifth = stepInBar === 4 ? 7 : 0;
      this.playBass(midiToHz(bassMidi + fifth), when, stepSec * 1.4, 0.14);
    }

    // 4. Melody Lead Voice
    const motif = sectionB ? t.melodyB : t.melodyA;
    const midi = motif[step % motif.length];
    if (midi > 0) {
      const nextRest = motif[(step + 1) % motif.length] === 0;
      const dur = nextRest ? stepSec * 1.85 : stepSec * 0.92;
      this.playLead(t.leadVoice, midiToHz(midi), when, dur);
    }
  }

  private playCountClick(when: number, high: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(high ? 1180 : 880, when);
    g.gain.setValueAtTime(0.001, when);
    g.gain.linearRampToValueAtTime(0.14, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, when + 0.06);
    osc.connect(g).connect(this.masterGain);
    osc.start(when);
    osc.stop(when + 0.07);
  }

  private playKick(when: number, peak: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, when);
    osc.frequency.exponentialRampToValueAtTime(42, when + 0.11);
    g.gain.setValueAtTime(peak, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.18);
    osc.connect(g).connect(this.masterGain);
    osc.start(when);
    osc.stop(when + 0.2);
  }

  private playSnare(when: number, peak: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = 1850;
    flt.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.12);
    src.connect(flt).connect(g).connect(this.masterGain);
    src.start(when);
    src.stop(when + 0.13);
  }

  private playHat(when: number, peak: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'highpass';
    flt.frequency.value = 6500;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.045);
    src.connect(flt).connect(g).connect(this.masterGain);
    src.start(when);
    src.stop(when + 0.05);
  }

  private playBass(hz: number, when: number, dur: number, peak: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(hz, when);
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(420, when);
    flt.frequency.exponentialRampToValueAtTime(170, when + dur);
    g.gain.setValueAtTime(0.001, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    osc.connect(flt).connect(g).connect(this.masterGain);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  }

  private playPadNote(hz: number, when: number, dur: number, peak: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hz, when);
    flt.type = 'lowpass';
    flt.frequency.value = 1100;
    g.gain.setValueAtTime(0.001, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    osc.connect(flt).connect(g).connect(this.masterGain);
    osc.start(when);
    osc.stop(when + dur + 0.04);
  }

  private playLead(voice: RhythmTrackSpec['leadVoice'], hz: number, when: number, dur: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    if (voice === 'guitar') {
      osc.type = 'triangle';
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(2800, when);
      flt.frequency.exponentialRampToValueAtTime(750, when + dur);
      g.gain.setValueAtTime(0.001, when);
      g.gain.linearRampToValueAtTime(0.18, when + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, when + dur * 1.15);
    } else if (voice === 'piano') {
      osc.type = 'sine';
      flt.type = 'lowpass';
      flt.frequency.value = 2600;
      g.gain.setValueAtTime(0.001, when);
      g.gain.linearRampToValueAtTime(0.2, when + 0.006);
      g.gain.exponentialRampToValueAtTime(0.001, when + dur * 1.25);
    } else if (voice === 'suona' || voice === 'brass') {
      osc.type = 'sawtooth';
      flt.type = 'bandpass';
      flt.frequency.value = voice === 'suona' ? 2100 : 1400;
      flt.Q.value = 1.2;
      g.gain.setValueAtTime(0.001, when);
      g.gain.linearRampToValueAtTime(0.14, when + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    } else {
      osc.type = voice === 'folk_rock' ? 'triangle' : 'sawtooth';
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(2400, when);
      flt.frequency.exponentialRampToValueAtTime(950, when + dur);
      g.gain.setValueAtTime(0.001, when);
      g.gain.linearRampToValueAtTime(0.14, when + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    }

    osc.frequency.setValueAtTime(hz, when);
    osc.connect(flt).connect(g).connect(this.masterGain);
    osc.start(when);
    osc.stop(when + dur + 0.08);
  }

  playHitSfx(grade: 'perfect' | 'great' | 'good' | 'miss'): void {
    const ctx = this.ensure();
    if (!ctx || !this.masterGain || this.muted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    if (grade === 'miss') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.09);
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    } else {
      osc.type = 'sine';
      const f = grade === 'perfect' ? 1320 : grade === 'great' ? 1046 : 784;
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    }
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  dispose(): void {
    this.stopSong();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
