/** Procedural Web Audio SFX synthesizer for B5 Streetball Court (zero external assets). */
export class StreetballAudio {
  private ctx: AudioContext | null = null;
  muted = false;

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private noiseBurst(dur: number, filterHz: number, q: number, gainPeak: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterHz;
    filter.Q.value = q;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
    src.stop(now + dur);
  }

  private tone(freq: number, endFreq: number, dur: number, gainPeak: number, type: OscillatorType, delay = 0): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = ctx.currentTime + delay;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    gain.gain.setValueAtTime(0.0008, t0);
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  playShoot(): void {
    this.noiseBurst(0.11, 1200, 1.2, 0.12, 'bandpass');
    this.tone(240, 420, 0.09, 0.08, 'triangle');
  }

  playSwish(onFire: boolean, moneyball: boolean): void {
    this.noiseBurst(0.24, 3400, 1.8, 0.2, 'highpass');
    const base = onFire ? 587.33 : 523.25;
    this.tone(base, base, 0.14, 0.13, 'triangle', 0.01);
    this.tone(base * 1.25, base * 1.25, 0.16, 0.13, 'triangle', 0.07);
    if (onFire || moneyball) {
      this.tone(base * 1.5, base * 1.5, 0.22, 0.15, 'sine', 0.13);
      this.tone(base * 2, base * 2, 0.26, 0.11, 'sine', 0.19);
    }
  }

  playScore(): void {
    this.noiseBurst(0.16, 2600, 1.4, 0.12, 'highpass');
    this.tone(440, 440, 0.11, 0.11, 'triangle', 0.01);
    this.tone(554.37, 554.37, 0.15, 0.12, 'triangle', 0.08);
  }

  playRimClank(strength = 1): void {
    const k = Math.max(0.3, Math.min(1.2, strength));
    this.tone(215, 148, 0.14, 0.16 * k, 'triangle');
    this.tone(610, 490, 0.09, 0.09 * k, 'square');
    this.noiseBurst(0.06, 1700, 2.5, 0.1 * k);
  }

  playBackboard(strength = 1): void {
    const k = Math.max(0.3, Math.min(1.2, strength));
    this.tone(135, 78, 0.1, 0.16 * k, 'sine');
    this.noiseBurst(0.05, 650, 1.0, 0.08 * k, 'lowpass');
  }

  playBounce(strength = 0.7): void {
    const k = Math.max(0.2, Math.min(1, strength));
    this.tone(115, 62, 0.09, 0.12 * k, 'sine');
  }

  playTick(finalSec: boolean): void {
    this.tone(finalSec ? 880 : 660, finalSec ? 880 : 660, 0.08, 0.1, 'sine');
  }

  playBuzzer(): void {
    this.tone(142, 138, 0.55, 0.15, 'sawtooth');
    this.tone(213, 208, 0.55, 0.1, 'square');
  }

  playCrowdCheer(): void {
    this.noiseBurst(0.55, 950, 0.7, 0.16, 'bandpass');
    this.tone(523.25, 523.25, 0.14, 0.1, 'triangle', 0.05);
    this.tone(659.25, 659.25, 0.16, 0.1, 'triangle', 0.14);
    this.tone(783.99, 783.99, 0.25, 0.12, 'triangle', 0.24);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
