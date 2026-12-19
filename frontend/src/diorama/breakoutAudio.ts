import * as THREE from 'three';

export type BreakoutWeaponId = 'ar' | 'sg' | 'dmr';

/**
 * Procedural 3A Web Audio gunfight sound engine:
 * - Synthesized urban canyon convolution reverb for street gunfire slapback
 * - Layered weapon audio (mechanical bolt + mid crack + sub punch + brass casing ping)
 * - 3D spatialized enemy gunfire / explosions / zombie groans via PannerNode
 * - Continuous distance-attenuated helicopter rotor & lift hum loops
 */
export class BreakoutAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;

  // Continuous loop nodes (lift + rescue helicopter)
  private liftOsc: OscillatorNode | null = null;
  private liftGain: GainNode | null = null;
  private heliGain: GainNode | null = null;
  private heliOsc: OscillatorNode | null = null;
  private heliLfo: OscillatorNode | null = null;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.72;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.14;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.masterGain = master;

    // 2s reusable white noise buffer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // Urban street canyon impulse response (~0.95s with discrete building slapback echoes)
    const irLen = Math.floor(ctx.sampleRate * 0.95);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const chData = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        const t = i / ctx.sampleRate;
        const decay = Math.exp(-t * 5.2);
        const earlyBoost =
          (Math.abs(t - 0.042) < 0.006 || Math.abs(t - 0.095) < 0.008 || Math.abs(t - 0.165) < 0.01) ? 1.8 : 1;
        chData[i] = (Math.random() * 2 - 1) * decay * earlyBoost * 0.42;
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const revGain = ctx.createGain();
    revGain.gain.value = 0.42;
    const revFilter = ctx.createBiquadFilter();
    revFilter.type = 'lowpass';
    revFilter.frequency.value = 2400;
    revGain.connect(conv);
    conv.connect(revFilter);
    revFilter.connect(master);
    this.reverbSend = revGain;

    // Elevator smooth cabin motor hum
    const liftOsc = ctx.createOscillator();
    liftOsc.type = 'triangle';
    liftOsc.frequency.value = 78;
    const liftGain = ctx.createGain();
    liftGain.gain.value = 0;
    liftOsc.connect(liftGain);
    liftGain.connect(master);
    liftOsc.start();
    this.liftOsc = liftOsc;
    this.liftGain = liftGain;

    // Rescue helicopter blade thump loop (AM-modulated low rumble)
    const heliOsc = ctx.createOscillator();
    heliOsc.type = 'sawtooth';
    heliOsc.frequency.value = 54;
    const heliFilter = ctx.createBiquadFilter();
    heliFilter.type = 'lowpass';
    heliFilter.frequency.value = 180;
    const heliMod = ctx.createGain();
    heliMod.gain.value = 0.5;
    const heliLfo = ctx.createOscillator();
    heliLfo.type = 'sine';
    heliLfo.frequency.value = 11.5; // rotor blade pass Hz
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.48;
    heliLfo.connect(lfoDepth);
    lfoDepth.connect(heliMod.gain);
    const heliGain = ctx.createGain();
    heliGain.gain.value = 0;
    heliOsc.connect(heliFilter);
    heliFilter.connect(heliMod);
    heliMod.connect(heliGain);
    heliGain.connect(master);
    heliOsc.start();
    heliLfo.start();
    this.heliOsc = heliOsc;
    this.heliLfo = heliLfo;
    this.heliGain = heliGain;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  updateListener(pos: THREE.Vector3, forward: THREE.Vector3, up: THREE.Vector3): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(pos.x, t);
      l.positionY.setValueAtTime(pos.y, t);
      l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(forward.x, t);
      l.forwardY.setValueAtTime(forward.y, t);
      l.forwardZ.setValueAtTime(forward.z, t);
      l.upX.setValueAtTime(up.x, t);
      l.upY.setValueAtTime(up.y, t);
      l.upZ.setValueAtTime(up.z, t);
    }
  }

  playShot(weapon: BreakoutWeaponId): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    const master = this.masterGain;
    const rev = this.reverbSend;
    const noise = this.noiseBuf;
    if (!ctx || !master || !rev || !noise) return;

    const t = ctx.currentTime;
    const pitchJit = 0.94 + Math.random() * 0.12;

    // 1. Sub chest punch
    const osc = ctx.createOscillator();
    osc.type = weapon === 'sg' ? 'triangle' : 'sine';
    const subGain = ctx.createGain();
    const startFreq = weapon === 'sg' ? 128 : weapon === 'dmr' ? 175 : 152;
    const endFreq = weapon === 'sg' ? 28 : 38;
    const punchDur = weapon === 'sg' ? 0.19 : weapon === 'dmr' ? 0.16 : 0.095;
    osc.frequency.setValueAtTime(startFreq * pitchJit, t);
    osc.frequency.exponentialRampToValueAtTime(endFreq, t + punchDur);
    subGain.gain.setValueAtTime(weapon === 'sg' ? 0.85 : weapon === 'dmr' ? 0.72 : 0.56, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + punchDur);
    osc.connect(subGain);
    subGain.connect(master);
    osc.start(t);
    osc.stop(t + punchDur + 0.02);

    // 2. Supersonic crack / muzzle roar
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = weapon === 'sg' ? 'lowpass' : 'bandpass';
    bp.frequency.setValueAtTime(
      (weapon === 'sg' ? 2200 : weapon === 'dmr' ? 1850 : 1450) * pitchJit,
      t,
    );
    bp.frequency.exponentialRampToValueAtTime(weapon === 'sg' ? 280 : 380, t + (weapon === 'sg' ? 0.28 : 0.14));
    bp.Q.value = weapon === 'dmr' ? 1.15 : 0.7;

    const crackGain = ctx.createGain();
    const crackDur = weapon === 'sg' ? 0.30 : weapon === 'dmr' ? 0.24 : 0.13;
    crackGain.gain.setValueAtTime(weapon === 'sg' ? 0.95 : weapon === 'dmr' ? 0.82 : 0.64, t);
    crackGain.gain.exponentialRampToValueAtTime(0.001, t + crackDur);
    src.connect(bp);
    bp.connect(crackGain);
    crackGain.connect(master);
    crackGain.connect(rev);
    src.start(t, Math.random() * 1.2, crackDur + 0.03);

    // 3. Sharp mechanical bolt snap
    const snap = ctx.createBufferSource();
    snap.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;
    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.32, t);
    snapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.022);
    snap.connect(hp);
    hp.connect(snapGain);
    snapGain.connect(master);
    snap.start(t, Math.random() * 1.5, 0.03);

    // 4. Shotgun pump-rack or brass casing clink
    if (weapon === 'sg') {
      this.playMechClick(t + 0.24, 1300, 0.14);
      this.playMechClick(t + 0.36, 1750, 0.16);
    } else {
      this.playBrassClink(t + 0.28 + Math.random() * 0.14);
    }
  }

  private playBrassClink(when: number): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(4800 + Math.random() * 1400, when);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.045, when);
    g.gain.exponentialRampToValueAtTime(0.0008, when + 0.055);
    osc.connect(g);
    g.connect(master);
    osc.start(when);
    osc.stop(when + 0.06);
  }

  private playMechClick(when: number, freq: number, gainAmt: number): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    const noise = this.noiseBuf;
    if (!ctx || !master || !noise) return;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 3.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainAmt, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.045);
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(when, Math.random() * 1.2, 0.055);
  }

  playEnemyShot(worldPos: THREE.Vector3, isSniper: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuf) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const panner = this.createPanner(worldPos, isSniper ? 14 : 9, 130);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = isSniper ? 1550 : 1150;
    bp.Q.value = 1.0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(isSniper ? 0.62 : 0.42, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (isSniper ? 0.2 : 0.11));
    src.connect(bp);
    bp.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    if (this.reverbSend) panner.connect(this.reverbSend);
    src.start(t, Math.random() * 1.3, 0.22);
  }

  playHitMarker(headshot: boolean, kill: boolean, shieldBlock = false): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    if (shieldBlock) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1250, t);
      osc.frequency.exponentialRampToValueAtTime(420, t + 0.075);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.24, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.09);
      return;
    }

    // Crisp COD-style hit tick
    const tick = ctx.createOscillator();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(headshot ? 2950 : 1850, t);
    tick.frequency.exponentialRampToValueAtTime(headshot ? 1900 : 950, t + 0.038);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(headshot ? 0.34 : 0.22, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
    tick.connect(tg);
    tg.connect(this.masterGain);
    tick.start(t);
    tick.stop(t + 0.05);

    // Metallic headshot "dink" bell harmonic
    if (headshot) {
      const bell = ctx.createOscillator();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(4150, t + 0.008);
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.22, t + 0.008);
      bg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      bell.connect(bg);
      bg.connect(this.masterGain);
      bell.start(t + 0.008);
      bell.stop(t + 0.14);
    }

    if (kill) {
      const thud = ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(220, t + 0.015);
      thud.frequency.exponentialRampToValueAtTime(68, t + 0.12);
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.28, t + 0.015);
      kg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      thud.connect(kg);
      kg.connect(this.masterGain);
      thud.start(t + 0.015);
      thud.stop(t + 0.14);
    }
  }

  playReload(stage: 'start' | 'mid' | 'done'): void {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (stage === 'start') {
      this.playMechClick(t, 1100, 0.22);
      this.playMechClick(t + 0.09, 760, 0.18);
    } else if (stage === 'mid') {
      this.playMechClick(t, 1450, 0.26);
    } else {
      this.playMechClick(t, 2100, 0.24);
      this.playMechClick(t + 0.08, 2850, 0.26);
    }
  }

  playExplosion(worldPos: THREE.Vector3): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuf) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const panner = this.createPanner(worldPos, 18, 180);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, t);
    osc.frequency.exponentialRampToValueAtTime(22, t + 0.65);
    const og = ctx.createGain();
    og.gain.setValueAtTime(1.0, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
    osc.connect(og);
    og.connect(panner);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, t);
    lp.frequency.exponentialRampToValueAtTime(140, t + 0.85);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.95, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.92);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(panner);

    panner.connect(this.masterGain);
    if (this.reverbSend) panner.connect(this.reverbSend);
    osc.start(t);
    osc.stop(t + 0.75);
    src.start(t, Math.random() * 0.5, 0.95);
  }

  playZombieAlert(worldPos: THREE.Vector3, brute = false): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const panner = this.createPanner(worldPos, 7, 70);
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const base = brute ? 78 : 138 + Math.random() * 35;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.linearRampToValueAtTime(base * 0.68, t + 0.34);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = brute ? 320 : 540;
    bp.Q.value = 2.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    osc.connect(bp);
    bp.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.4);
  }

  playSlide(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuf) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(750, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + 0.32);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(t, Math.random() * 1.1, 0.38);
  }

  playMelee(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuf) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(620, t);
    bp.frequency.exponentialRampToValueAtTime(220, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(t, Math.random(), 0.18);
  }

  playHurt(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.16);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  playUiConfirm(pitch = 680): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, t);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.45, t + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.15);
  }

  setLiftHum(active: boolean, speedRatio: number): void {
    if (!this.ctx || !this.liftGain || !this.liftOsc) return;
    const t = this.ctx.currentTime;
    this.liftGain.gain.setTargetAtTime(active && !this.muted ? 0.08 + speedRatio * 0.07 : 0, t, 0.08);
    this.liftOsc.frequency.setTargetAtTime(64 + speedRatio * 52, t, 0.08);
  }

  setHeliRotor(active: boolean, distM: number): void {
    if (!this.ctx || !this.heliGain || !this.heliOsc || !this.heliLfo) return;
    const t = this.ctx.currentTime;
    const atten = active && !this.muted ? THREE.MathUtils.clamp(1 - distM / 180, 0.08, 1) : 0;
    this.heliGain.gain.setTargetAtTime(atten * 0.28, t, 0.12);
    this.heliOsc.frequency.setTargetAtTime(48 + atten * 18, t, 0.12);
    this.heliLfo.frequency.setTargetAtTime(10 + atten * 3.5, t, 0.12);
  }

  private createPanner(pos: THREE.Vector3, refDistance: number, maxDistance: number): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = refDistance;
    p.maxDistance = maxDistance;
    p.rolloffFactor = 1.35;
    p.positionX.setValueAtTime(pos.x, this.ctx!.currentTime);
    p.positionY.setValueAtTime(pos.y, this.ctx!.currentTime);
    p.positionZ.setValueAtTime(pos.z, this.ctx!.currentTime);
    return p;
  }

  dispose(): void {
    try {
      this.liftOsc?.stop();
      this.heliOsc?.stop();
      this.heliLfo?.stop();
      void this.ctx?.close();
    } catch {
      // ignore close errors
    }
    this.ctx = null;
    this.masterGain = null;
    this.reverbSend = null;
    this.noiseBuf = null;
  }
}
