/** Procedural Web Audio synthesizer for B9 Waterfront Fishing (zero external assets). */
export class FishingAudio {
  private ctx: AudioContext | null = null;
  muted = false;
  private lastReelTick = 0;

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
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, hz: number, q: number, peak: number, type: BiquadFilterType = 'bandpass', delay = 0): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = type;
    flt.frequency.value = hz;
    flt.Q.value = q;
    const g = ctx.createGain();
    const t0 = ctx.currentTime + delay;
    g.gain.setValueAtTime(0.0008, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    src.connect(flt).connect(g).connect(ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  playCast(): void {
    this.noise(0.18, 1600, 1.4, 0.12, 'bandpass');
    this.tone(260, 620, 0.14, 0.06, 'sine');
  }

  playSplash(big = false): void {
    this.noise(big ? 0.34 : 0.18, big ? 820 : 1200, 0.9, big ? 0.2 : 0.11, 'lowpass');
    this.tone(big ? 220 : 380, big ? 95 : 165, big ? 0.18 : 0.1, big ? 0.12 : 0.08, 'sine');
  }

  playNibble(): void {
    this.tone(540, 410, 0.07, 0.06, 'sine');
  }

  playBite(): void {
    this.playSplash(false);
    this.tone(660, 880, 0.11, 0.14, 'triangle', 0.01);
    this.tone(880, 1175, 0.14, 0.14, 'triangle', 0.09);
  }

  playHookSet(perfect: boolean): void {
    this.noise(0.12, 2200, 1.8, 0.14, 'highpass');
    this.tone(perfect ? 784 : 523, perfect ? 1046 : 659, 0.14, 0.14, 'triangle');
    if (perfect) {
      this.tone(1046, 1318, 0.18, 0.13, 'sine', 0.08);
    }
  }

  playReelTick(tension: number): void {
    const now = performance.now();
    const interval = Math.max(55, 130 - tension * 65);
    if (now - this.lastReelTick < interval) return;
    this.lastReelTick = now;
    const hz = 700 + tension * 520;
    this.tone(hz, hz * 0.88, 0.028, 0.045 + tension * 0.03, 'triangle');
  }

  playCatch(rarityTier: number): void {
    if (rarityTier === 0) {
      // Comical descending trombone for junk catch (解放鞋!)
      this.tone(330, 294, 0.18, 0.12, 'sawtooth', 0);
      this.tone(294, 246, 0.18, 0.12, 'sawtooth', 0.19);
      this.tone(246, 185, 0.34, 0.13, 'sawtooth', 0.38);
      return;
    }
    // Warm Chinese pentatonic fanfare (C D E G A C)
    const notes =
      rarityTier >= 4
        ? [523.25, 587.33, 659.25, 783.99, 880, 1046.5]
        : rarityTier >= 3
          ? [523.25, 659.25, 783.99, 1046.5]
          : [523.25, 659.25, 783.99];
    notes.forEach((hz, i) => {
      this.tone(hz, hz, 0.22, 0.13, 'triangle', i * 0.075);
    });
  }

  playLineSnap(): void {
    this.tone(920, 140, 0.16, 0.16, 'sawtooth');
    this.noise(0.14, 2600, 1.5, 0.15, 'highpass');
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
