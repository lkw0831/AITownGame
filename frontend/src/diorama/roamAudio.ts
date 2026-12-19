/**
 * Lightweight WebAudio locomotion foley for community roaming:
 * reuses Breakout's exact step_1/step_2 samples and bandpass tactical slide sweep.
 */
export class RoamLocomotionAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private step1: AudioBuffer | null = null;
  private step2: AudioBuffer | null = null;
  private preloadStarted = false;
  private stepParity = 0;
  private disposed = false;

  private ensureUnlocked(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = 0.78;
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.masterGain = master;

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    if (!this.preloadStarted) {
      this.preloadStarted = true;
      for (const idx of [1, 2] as const) {
        fetch(`/assets/audio/breakout/step_${idx}.mp3`)
          .then((res) => (res.ok ? res.arrayBuffer() : null))
          .then((ab) => (ab && !this.disposed ? ctx.decodeAudioData(ab) : null))
          .then((decoded) => {
            if (!decoded || this.disposed) return;
            if (idx === 1) this.step1 = decoded;
            else this.step2 = decoded;
          })
          .catch(() => {});
      }
    }
    return ctx;
  }

  playFootstep(sprinting: boolean, crouching: boolean): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.masterGain) return;
    this.stepParity = 1 - this.stepParity;
    const buf = this.stepParity === 0 ? this.step1 : this.step2;
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (sprinting ? 1.06 : crouching ? 0.88 : 0.94) + Math.random() * 0.08;
    const g = ctx.createGain();
    g.gain.value = sprinting ? 0.28 : crouching ? 0.11 : 0.16;
    src.connect(g);
    g.connect(this.masterGain);
    src.start(ctx.currentTime);
  }

  playSlide(): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.masterGain || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(820, t);
    bp.frequency.exponentialRampToValueAtTime(240, t + 0.34);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(t, Math.random() * 1.1, 0.38);
  }

  dispose(): void {
    this.disposed = true;
    const ctx = this.ctx;
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuf = null;
    this.step1 = null;
    this.step2 = null;
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }
}
