// =============================================================================
// 蓉城卡丁车（Chengdu Kart）纯 Web Audio API 零外部文件轻量音效合成器
// =============================================================================

export class KartAudioSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // 引擎连续振荡器
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // 漂移胎噪连续通道
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private disposed = false;

  get isMuted(): boolean {
    return this.muted;
  }

  /** 在首次用户交互（点击开始飙车/按键）时延迟创建并恢复 AudioContext */
  unlock(): void {
    if (this.disposed) return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      try {
        const ctx = new AudioCtor();
        this.ctx = ctx;

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : 0.34;
        master.connect(ctx.destination);
        this.masterGain = master;

        // 1. 引擎双振荡器（sawtooth + 低八度 triangle）-> 低通滤波
        const engFilter = ctx.createBiquadFilter();
        engFilter.type = 'lowpass';
        engFilter.frequency.value = 340;
        engFilter.Q.value = 2.2;

        const engGain = ctx.createGain();
        engGain.gain.value = 0.0001;
        engFilter.connect(engGain);
        engGain.connect(master);

        const osc1 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc1.frequency.value = 56;
        const osc1Mix = ctx.createGain();
        osc1Mix.gain.value = 0.36;
        osc1.connect(osc1Mix);
        osc1Mix.connect(engFilter);

        const osc2 = ctx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.value = 112;
        const osc2Mix = ctx.createGain();
        osc2Mix.gain.value = 0.22;
        osc2.connect(osc2Mix);
        osc2Mix.connect(engFilter);

        osc1.start();
        osc2.start();

        this.engineOsc1 = osc1;
        this.engineOsc2 = osc2;
        this.engineFilter = engFilter;
        this.engineGain = engGain;

        // 2. 循环白噪声 Buffer（供胎噪与喷气共用）
        const sampleRate = ctx.sampleRate;
        const buf = ctx.createBuffer(1, sampleRate * 2, sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = buf;

        const screechSrc = ctx.createBufferSource();
        screechSrc.buffer = buf;
        screechSrc.loop = true;

        const screechFilter = ctx.createBiquadFilter();
        screechFilter.type = 'bandpass';
        screechFilter.frequency.value = 1120;
        screechFilter.Q.value = 3.8;

        const screechGain = ctx.createGain();
        screechGain.gain.value = 0.0001;

        screechSrc.connect(screechFilter);
        screechFilter.connect(screechGain);
        screechGain.connect(master);
        screechSrc.start();

        this.screechFilter = screechFilter;
        this.screechGain = screechGain;
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.34, this.ctx.currentTime, 0.03);
    }
  }

  /** 每帧平滑调制引擎转速声与漂移胎噪 */
  updateContinuous(params: {
    active: boolean;
    speedRatio: number; // 0..1.4
    driftingOnGround: boolean;
    nitroActive: boolean;
  }): void {
    if (!this.ctx || !this.engineOsc1 || !this.engineOsc2 || !this.engineFilter || !this.engineGain) return;
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const r = Math.max(0, Math.min(1.45, params.speedRatio));
    const baseFreq = 52 + r * 118 + (params.nitroActive ? 22 : 0);
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 2, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(
      260 + r * 620 + (params.nitroActive ? 380 : 0),
      now,
      0.06,
    );
    this.engineGain.gain.setTargetAtTime(
      params.active ? 0.14 + Math.min(1, r) * 0.16 : 0.0001,
      now,
      0.08,
    );

    if (this.screechGain && this.screechFilter) {
      const screechVol = params.active && params.driftingOnGround ? 0.14 + Math.min(1, r) * 0.08 : 0.0001;
      this.screechGain.gain.setTargetAtTime(screechVol, now, 0.05);
      this.screechFilter.frequency.setTargetAtTime(980 + r * 420, now, 0.05);
    }
  }

  private playTone(
    freq0: number,
    freq1: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq0, t0);
    if (freq1 !== freq0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), t0 + duration);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(volume, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  private playNoiseBurst(centerFreq: number, endFreq: number, duration: number, volume: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted || this.ctx.state !== 'running') return;
    const t0 = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(centerFreq, t0);
    filt.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq), t0 + duration);
    filt.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(volume, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  }

  playCountdown(step: 3 | 2 | 1 | 0): void {
    if (step === 0) {
      // GO! 明快双音大三和弦
      this.playTone(523.25, 523.25, 0.34, 'triangle', 0.34, 0);
      this.playTone(783.99, 783.99, 0.38, 'triangle', 0.32, 0.02);
      this.playTone(1046.5, 1046.5, 0.42, 'sine', 0.28, 0.04);
    } else {
      this.playTone(440, 440, 0.16, 'triangle', 0.28, 0);
    }
  }

  playHop(): void {
    this.playTone(150, 290, 0.08, 'sine', 0.16);
  }

  /** 三档漂移蓄力升档提示音：C5 -> E5 -> G#5 */
  playTierUp(tier: 1 | 2 | 3): void {
    const freqs = [523.25, 659.25, 830.61];
    const f = freqs[tier - 1] ?? 523.25;
    this.playTone(f, f * 1.04, 0.14, 'triangle', 0.26);
    if (tier === 3) {
      this.playTone(f * 1.5, f * 1.55, 0.18, 'sine', 0.2, 0.05);
    }
  }

  playMiniTurbo(tier: 1 | 2 | 3): void {
    const base = tier === 3 ? 640 : tier === 2 ? 480 : 360;
    this.playNoiseBurst(base, base * 2.6, 0.24 + tier * 0.08, 0.22 + tier * 0.04);
    this.playTone(base * 0.65, base * 1.35, 0.18, 'sawtooth', 0.16);
  }

  playCounterSnap(): void {
    this.playTone(740, 1180, 0.12, 'triangle', 0.25);
    this.playNoiseBurst(900, 2200, 0.16, 0.18);
  }

  playNitro(): void {
    this.playNoiseBurst(260, 2400, 0.55, 0.36);
    this.playTone(190, 620, 0.34, 'sawtooth', 0.24);
    this.playTone(587.33, 880, 0.28, 'triangle', 0.2, 0.06);
  }

  playBoostPad(): void {
    this.playTone(440, 880, 0.16, 'triangle', 0.24);
    this.playTone(660, 1320, 0.18, 'sine', 0.18, 0.05);
  }

  playAirTrick(): void {
    this.playTone(587.33, 880, 0.14, 'triangle', 0.26);
    this.playTone(880, 1318.5, 0.16, 'sine', 0.22, 0.05);
  }

  playTrickLand(): void {
    this.playNoiseBurst(340, 2200, 0.36, 0.32);
    this.playTone(523.25, 1046.5, 0.22, 'sawtooth', 0.22);
  }

  playWallScrape(): void {
    this.playNoiseBurst(520, 180, 0.11, 0.16);
  }

  playFinish(won: boolean): void {
    const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [440, 523.25, 659.25];
    notes.forEach((f, idx) => {
      this.playTone(f, f, 0.26, 'triangle', 0.28, idx * 0.09);
    });
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  dispose(): void {
    this.disposed = true;
    try {
      this.engineOsc1?.stop();
      this.engineOsc2?.stop();
    } catch {
      // ignore
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.engineOsc1 = null;
    this.engineOsc2 = null;
    this.engineFilter = null;
    this.engineGain = null;
    this.screechFilter = null;
    this.screechGain = null;
    this.noiseBuffer = null;
  }
}
