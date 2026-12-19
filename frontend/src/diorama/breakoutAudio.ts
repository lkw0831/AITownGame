import * as THREE from 'three';

export type BreakoutWeaponId = 'ar' | 'sg' | 'dmr';

type SfxKey =
  | 'ar_fire'
  | 'ar_reload'
  | 'ar_switch'
  | 'sg_fire'
  | 'sg_reload'
  | 'sg_switch'
  | 'dmr_fire'
  | 'dmr_reload'
  | 'dmr_switch'
  | 'enemy_ar'
  | 'enemy_sniper'
  | 'frag_throw'
  | 'frag_boom'
  | 'whiz_1'
  | 'whiz_2'
  | 'ricochet_1'
  | 'ricochet_2'
  | 'hurt_1'
  | 'hurt_2'
  | 'impact_wall'
  | 'melee'
  | 'step_1'
  | 'step_2'
  | 'lift_door'
  | 'zombie_roar'
  | 'heli_loop';

const ALL_SFX_KEYS: readonly SfxKey[] = [
  'ar_fire', 'ar_reload', 'ar_switch',
  'sg_fire', 'sg_reload', 'sg_switch',
  'dmr_fire', 'dmr_reload', 'dmr_switch',
  'enemy_ar', 'enemy_sniper',
  'frag_throw', 'frag_boom',
  'whiz_1', 'whiz_2',
  'ricochet_1', 'ricochet_2',
  'hurt_1', 'hurt_2',
  'impact_wall', 'melee',
  'step_1', 'step_2',
  'lift_door', 'zombie_roar', 'heli_loop',
];

function makeSoftClipCurve(drive = 2.6): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  return curve;
}

/**
 * 3A Hybrid Real-Sample + Web Audio Dynamic Mixing Engine:
 * - Preloads 26 mastered real weapon/combat recordings from /assets/audio/breakout/
 * - Anti-machine-gun micro pitch/filter randomization + soft saturation punch + urban street canyon reverb
 * - Distance-based air-absorption lowpass + 3D PannerNode spatialization for distant gunfire/explosions
 * - Real looping military helicopter rotor + bullet flyby whiz + shield ricochets + footsteps
 * - Automatic nonlinear synth fallback if any sample is still decoding
 */
export class BreakoutAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private punchBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private readonly buffers = new Map<SfxKey, AudioBuffer>();
  private preloadStarted = false;
  private muted = false;
  private disposed = false;
  private readonly listenerPos = new THREE.Vector3();
  private stepParity = 0;

  // Continuous loop nodes (elevator hum + real helicopter rotor loop)
  private liftOsc: OscillatorNode | null = null;
  private liftGain: GainNode | null = null;
  private heliSrc: AudioBufferSourceNode | null = null;
  private heliGain: GainNode | null = null;
  private heliFilter: BiquadFilterNode | null = null;
  private activeReloadSrc: AudioBufferSourceNode | null = null;

  /** Warm up fetch/decode as soon as Breakout ready screen opens so first shot has 0ms latency. */
  preload(): void {
    this.unlock();
    if (this.preloadStarted || !this.ctx) return;
    this.preloadStarted = true;
    const ctx = this.ctx;
    for (const key of ALL_SFX_KEYS) {
      fetch(`/assets/audio/breakout/${key}.mp3`)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((ab) => (ab && !this.disposed ? ctx.decodeAudioData(ab) : null))
        .then((decoded) => {
          if (decoded && !this.disposed) {
            this.buffers.set(key, decoded);
            if (key === 'heli_loop') this.startHeliLoopNode();
          }
        })
        .catch(() => {});
    }
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.82;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8;
    comp.knee.value = 12;
    comp.ratio.value = 5.5;
    comp.attack.value = 0.002;
    comp.release.value = 0.14;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.masterGain = master;

    // Punch bus for player firearms: subtle chest low-shelf + soft saturation for real muzzle impact
    const punchIn = ctx.createGain();
    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = 105;
    lowShelf.gain.value = 3.2;
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeSoftClipCurve(1.65);
    shaper.oversample = '2x';
    punchIn.connect(lowShelf);
    lowShelf.connect(shaper);
    shaper.connect(master);
    this.punchBus = punchIn;

    // Reusable 2s white noise buffer (fallback & slide/casing layers)
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // Urban street canyon convolution reverb (~1.05s with discrete concrete building slapback reflections)
    const irLen = Math.floor(ctx.sampleRate * 1.05);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const chData = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        const t = i / ctx.sampleRate;
        const decay = Math.exp(-t * 4.8);
        const slap =
          Math.abs(t - 0.038) < 0.005 || Math.abs(t - 0.088) < 0.007 || Math.abs(t - 0.16) < 0.009 ? 1.95 : 1;
        chData[i] = (Math.random() * 2 - 1) * decay * slap * 0.44;
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const revGain = ctx.createGain();
    revGain.gain.value = 0.42;
    const revFilter = ctx.createBiquadFilter();
    revFilter.type = 'lowpass';
    revFilter.frequency.value = 2600;
    revGain.connect(conv);
    conv.connect(revFilter);
    revFilter.connect(master);
    this.reverbSend = revGain;

    // Smooth elevator cabin motor hum
    const liftOsc = ctx.createOscillator();
    liftOsc.type = 'triangle';
    liftOsc.frequency.value = 72;
    const liftGain = ctx.createGain();
    liftGain.gain.value = 0;
    liftOsc.connect(liftGain);
    liftGain.connect(master);
    liftOsc.start();
    this.liftOsc = liftOsc;
    this.liftGain = liftGain;

    // Helicopter gain & air-absorption lowpass bus (buffer source starts once heli_loop decodes)
    const heliFilter = ctx.createBiquadFilter();
    heliFilter.type = 'lowpass';
    heliFilter.frequency.value = 1800;
    const heliGain = ctx.createGain();
    heliGain.gain.value = 0;
    heliFilter.connect(heliGain);
    heliGain.connect(master);
    this.heliFilter = heliFilter;
    this.heliGain = heliGain;
  }

  private startHeliLoopNode(): void {
    if (!this.ctx || !this.heliFilter || this.heliSrc) return;
    const buf = this.buffers.get('heli_loop');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.heliFilter);
    src.start();
    this.heliSrc = src;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.82, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  updateListener(pos: THREE.Vector3, forward: THREE.Vector3, up: THREE.Vector3): void {
    this.listenerPos.copy(pos);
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

  // ===========================================================================
  // PLAYER FIREARMS, RELOAD, SWITCH, FOOTSTEPS & FOLEY
  // ===========================================================================

  playShot(weapon: BreakoutWeaponId): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx || !this.punchBus || !this.reverbSend) return;

    const key: SfxKey = weapon === 'sg' ? 'sg_fire' : weapon === 'dmr' ? 'dmr_fire' : 'ar_fire';
    const buf = this.buffers.get(key);
    const t = ctx.currentTime;

    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      // Anti-machine-gun micro variation on every shot
      src.playbackRate.value = (weapon === 'ar' ? 0.965 : 0.975) + Math.random() * 0.07;

      const tone = ctx.createBiquadFilter();
      tone.type = 'highshelf';
      tone.frequency.value = 3400;
      tone.gain.value = (Math.random() - 0.45) * 3.5;

      const dryGain = ctx.createGain();
      dryGain.gain.value = weapon === 'sg' ? 1.05 : weapon === 'dmr' ? 0.98 : 0.88;
      const revAmt = ctx.createGain();
      revAmt.gain.value = weapon === 'sg' ? 0.56 : weapon === 'dmr' ? 0.62 : 0.36;

      src.connect(tone);
      tone.connect(dryGain);
      dryGain.connect(this.punchBus);
      tone.connect(revAmt);
      revAmt.connect(this.reverbSend);
      src.start(t);

      // Subtle brass casing clink (AR/DMR) or hollow 12G plastic hull bounce (SG) on asphalt
      if (weapon !== 'sg') {
        this.playBrassClink(t + 0.28 + Math.random() * 0.14);
      } else {
        this.playShotgunHullDrop(t + 0.46 + Math.random() * 0.12);
      }
      return;
    }

    // Nonlinear saturated shockwave fallback if still decoding
    this.playFallbackShot(weapon);
  }

  playReloadStart(weapon: BreakoutWeaponId): void {
    if (this.muted) return;
    this.unlock();
    this.stopReloadAudio();
    const key: SfxKey = weapon === 'sg' ? 'sg_reload' : weapon === 'dmr' ? 'dmr_reload' : 'ar_reload';
    const src = this.playOneShot2D(key, 0.72, 0.97 + Math.random() * 0.06);
    if (src) this.activeReloadSrc = src;
  }

  stopReloadAudio(): void {
    if (this.activeReloadSrc) {
      try {
        this.activeReloadSrc.stop();
      } catch {
        // already ended
      }
      this.activeReloadSrc = null;
    }
  }

  /** Tactile click when thumbing a single 12G shell into M870 underbarrel tube magazine. */
  playShellInsert(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180 + Math.random() * 140, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.048);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.068);
  }

  /** Urgent high-frequency chirp during final 0.25s sniper laser lock-on strobe before live round fires. */
  playSniperLockWarn(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const t0 = now + i * 0.085;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2250, t0);
      osc.frequency.exponentialRampToValueAtTime(2720, t0 + 0.05);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.11, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.06);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.065);
    }
  }

  private playShotgunHullDrop(when: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640 + Math.random() * 110, when);
    osc.frequency.exponentialRampToValueAtTime(290, when + 0.042);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(0.065, when + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(when);
    osc.stop(when + 0.06);
  }

  playWeaponSwitch(weapon: BreakoutWeaponId): void {
    if (this.muted) return;
    this.stopReloadAudio();
    const key: SfxKey = weapon === 'sg' ? 'sg_switch' : weapon === 'dmr' ? 'dmr_switch' : 'ar_switch';
    if (!this.playOneShot2D(key, 0.65, 0.98 + Math.random() * 0.05)) {
      this.playUiConfirm(520);
    }
  }

  playFragThrow(): void {
    if (this.muted) return;
    if (!this.playOneShot2D('frag_throw', 0.78, 0.96 + Math.random() * 0.08)) {
      this.playMelee();
    }
  }

  /** Metallic grenade safety-pin pull click when starting to cook G. */
  playPinPull(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(2450, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.055);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  /** Crisp mechanical flip click when toggling EOTech 3x magnifier or DMR 6x scope zoom. */
  playOpticFlip(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(1680, now + 0.032);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /** Tactile auto-pickup audio: ceramic armor plate lock vs adrenaline injector hiss+chime. */
  playPickup(kind: 'armor' | 'adrenaline'): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    if (kind === 'armor') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(620, now + 0.09);
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(560, now);
      osc.frequency.exponentialRampToValueAtTime(1120, now + 0.16);
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    }
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  /** Subtle low-pass inhale cue when pressing Shift to steady DMR sniper breath. */
  playBreathHold(): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const bufLen = Math.floor(this.ctx.sampleRate * 0.28);
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) ch[i] = (Math.random() * 2 - 1) * Math.sin((i / bufLen) * Math.PI);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.value = 520;
    lp.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.12, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
  }

  playFootstep(sprinting: boolean): void {
    if (this.muted || !this.ctx) return;
    this.stepParity = 1 - this.stepParity;
    const key: SfxKey = this.stepParity === 0 ? 'step_1' : 'step_2';
    this.playOneShot2D(key, sprinting ? 0.28 : 0.16, (sprinting ? 1.06 : 0.94) + Math.random() * 0.08);
  }

  playLiftDoor(): void {
    if (this.muted) return;
    this.playOneShot2D('lift_door', 0.65, 1.0);
  }

  // ===========================================================================
  // 3D SPATIALIZED BATTLEFIELD AUDIO (AIR-ABSORPTION + PANNER + BULLET WHIZ)
  // ===========================================================================

  playEnemyShot(worldPos: THREE.Vector3, isSniper: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const key: SfxKey = isSniper ? 'enemy_sniper' : 'enemy_ar';
    const dist = worldPos.distanceTo(this.listenerPos);
    if (dist > 155) return;
    this.playOneShot3D(key, worldPos, {
      gain: isSniper ? 0.95 : 0.68,
      rate: (isSniper ? 0.95 : 0.92) + Math.random() * 0.14,
      refDist: isSniper ? 16 : 11,
      maxDist: 155,
      reverbSend: isSniper ? 0.65 : 0.45,
      airAbsorbDist: dist,
    });
  }

  playBulletWhiz(worldPos: THREE.Vector3): void {
    if (this.muted || !this.ctx) return;
    const key: SfxKey = Math.random() < 0.5 ? 'whiz_1' : 'whiz_2';
    this.playOneShot3D(key, worldPos, {
      gain: 0.72,
      rate: 0.94 + Math.random() * 0.14,
      refDist: 5,
      maxDist: 28,
      reverbSend: 0.15,
      airAbsorbDist: 4,
    });
  }

  playSurfaceImpact(worldPos: THREE.Vector3, surface: 'concrete' | 'metal' | 'glass'): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const dist = worldPos.distanceTo(this.listenerPos);
    if (dist > 52) return;
    if (surface === 'concrete') {
      this.playOneShot3D('impact_wall', worldPos, {
        gain: 0.42,
        rate: 0.88 + Math.random() * 0.24,
        refDist: 6,
        maxDist: 48,
        reverbSend: 0.2,
        airAbsorbDist: dist,
      });
      return;
    }
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const panner = this.createPanner(worldPos, 7, 52);
    panner.connect(this.masterGain);
    if (surface === 'metal') {
      // Crisp car-body metallic clang + brief ricochet whine
      for (const freq of [1420 + Math.random() * 260, 2980 + Math.random() * 480]) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.62, t + 0.14);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        osc.connect(g);
        g.connect(panner);
        osc.start(t);
        osc.stop(t + 0.17);
      }
    } else {
      // Crystalline glass shatter burst (high-passed noise + sparkling tinkle harmonics)
      if (this.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 3400;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.28, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        src.connect(hp);
        hp.connect(g);
        g.connect(panner);
        src.start(t, Math.random() * 0.8, 0.2);
      }
      for (let i = 0; i < 3; i++) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(4200 + Math.random() * 2600, t + i * 0.025);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.11, t + i * 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.025 + 0.09);
        osc.connect(g);
        g.connect(panner);
        osc.start(t + i * 0.025);
        osc.stop(t + i * 0.025 + 0.1);
      }
    }
  }

  playExplosion(worldPos: THREE.Vector3): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const dist = worldPos.distanceTo(this.listenerPos);
    const played = this.playOneShot3D('frag_boom', worldPos, {
      gain: 1.25,
      rate: 0.93 + Math.random() * 0.12,
      refDist: 22,
      maxDist: 220,
      reverbSend: 0.78,
      airAbsorbDist: dist,
    });
    if (!played) this.playFallbackExplosion(worldPos);
  }

  playZombieAlert(worldPos: THREE.Vector3, brute = false): void {
    if (this.muted || !this.ctx) return;
    const dist = worldPos.distanceTo(this.listenerPos);
    if (dist > 75) return;
    this.playOneShot3D('zombie_roar', worldPos, {
      gain: brute ? 0.62 : 0.44,
      rate: (brute ? 0.74 : 0.98) + Math.random() * 0.14,
      refDist: 8,
      maxDist: 75,
      reverbSend: 0.35,
      airAbsorbDist: dist,
    });
  }

  // ===========================================================================
  // TACTILE FEEDBACK (COD HITMARKER, SHIELD RICOCHET, MELEE, HURT, SLIDE)
  // ===========================================================================

  playHitMarker(headshot: boolean, kill: boolean, shieldBlock = false): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    if (shieldBlock) {
      const key: SfxKey = Math.random() < 0.5 ? 'ricochet_1' : 'ricochet_2';
      if (this.playOneShot2D(key, 0.68, 0.95 + Math.random() * 0.14)) return;
    }

    const ctx = this.ctx;
    const t = ctx.currentTime;
    const tick = ctx.createOscillator();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(headshot ? 2950 : 1850, t);
    tick.frequency.exponentialRampToValueAtTime(headshot ? 1900 : 950, t + 0.036);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(headshot ? 0.34 : 0.22, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
    tick.connect(tg);
    tg.connect(this.masterGain);
    tick.start(t);
    tick.stop(t + 0.05);

    if (headshot) {
      // Crisp metallic helmet "dink" double harmonic
      for (const freq of [3650, 5200]) {
        const bell = ctx.createOscillator();
        bell.type = 'sine';
        bell.frequency.setValueAtTime(freq, t + 0.008);
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.16, t + 0.008);
        bg.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        bell.connect(bg);
        bg.connect(this.masterGain);
        bell.start(t + 0.008);
        bell.stop(t + 0.15);
      }
    }

    if (kill) {
      const thud = ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(210, t + 0.015);
      thud.frequency.exponentialRampToValueAtTime(62, t + 0.12);
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.28, t + 0.015);
      kg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      thud.connect(kg);
      kg.connect(this.masterGain);
      thud.start(t + 0.015);
      thud.stop(t + 0.14);
    }
  }

  playSlide(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuf) return;
    const ctx = this.ctx;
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

  playMelee(): void {
    if (this.muted) return;
    if (this.playOneShot2D('melee', 0.72, 0.94 + Math.random() * 0.12)) return;
  }

  playHurt(): void {
    if (this.muted) return;
    const key: SfxKey = Math.random() < 0.5 ? 'hurt_1' : 'hurt_2';
    this.playOneShot2D(key, 0.78, 0.92 + Math.random() * 0.12);
  }

  playCarAlarmPulse(worldPos: THREE.Vector3): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const panner = this.createPanner(worldPos, 10, 95);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.32, t + 0.02);
    gain.gain.setValueAtTime(0.28, t + 0.19);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    gain.connect(panner);
    panner.connect(this.masterGain);
    if (this.reverbSend) panner.connect(this.reverbSend);

    for (const freq of [510, 642]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 1.6;
      osc.connect(bp);
      bp.connect(gain);
      osc.start(t);
      osc.stop(t + 0.27);
    }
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
    this.liftGain.gain.setTargetAtTime(active && !this.muted ? 0.06 + speedRatio * 0.06 : 0, t, 0.08);
    this.liftOsc.frequency.setTargetAtTime(62 + speedRatio * 48, t, 0.08);
  }

  setHeliRotor(active: boolean, distM: number): void {
    if (!this.ctx || !this.heliGain || !this.heliFilter) return;
    if (active && !this.heliSrc) this.startHeliLoopNode();
    const t = this.ctx.currentTime;
    const atten = active && !this.muted ? THREE.MathUtils.clamp(1 - distM / 195, 0.06, 1) : 0;
    this.heliGain.gain.setTargetAtTime(atten * 0.72, t, 0.14);
    // Air absorption: distant helicopter is deep thumping bass, overhead chopper is full rotor roar!
    const cutoff = THREE.MathUtils.clamp(420 + atten * atten * 4200, 420, 4800);
    this.heliFilter.frequency.setTargetAtTime(cutoff, t, 0.14);
  }

  // ===========================================================================
  // INTERNAL SAMPLE ROUTING & FALLBACKS
  // ===========================================================================

  private playOneShot2D(key: SfxKey, gainAmt: number, rate = 1): AudioBufferSourceNode | null {
    if (!this.ctx || !this.masterGain) return null;
    const buf = this.buffers.get(key);
    if (!buf) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gainAmt;
    src.connect(g);
    g.connect(this.masterGain);
    src.start(this.ctx.currentTime);
    return src;
  }

  private playOneShot3D(
    key: SfxKey,
    worldPos: THREE.Vector3,
    cfg: { gain: number; rate: number; refDist: number; maxDist: number; reverbSend: number; airAbsorbDist: number },
  ): boolean {
    if (!this.ctx || !this.masterGain) return false;
    const buf = this.buffers.get(key);
    if (!buf) return false;

    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = cfg.rate;

    // Physical air-absorption lowpass: farther shots lose crisp highs and become deep distant street echoes!
    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.value = THREE.MathUtils.clamp(16000 * Math.exp(-cfg.airAbsorbDist / 44), 850, 16000);

    const g = ctx.createGain();
    g.gain.value = cfg.gain;

    const panner = this.createPanner(worldPos, cfg.refDist, cfg.maxDist);
    src.connect(airLp);
    airLp.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);

    if (this.reverbSend && cfg.reverbSend > 0) {
      const rs = ctx.createGain();
      // Distant gunshots carry proportionally more street echo tail
      rs.gain.value = cfg.reverbSend * THREE.MathUtils.clamp(0.55 + cfg.airAbsorbDist / 80, 0.55, 1.35);
      panner.connect(rs);
      rs.connect(this.reverbSend);
    }

    src.start(t);
    return true;
  }

  private playBrassClink(when: number): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;
    // Two inharmonic metallic casing frequencies simulating brass bouncing on asphalt
    for (const [freq, delay, amp] of [
      [5100 + Math.random() * 900, 0, 0.032],
      [7400 + Math.random() * 1100, 0.055, 0.022],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, when + delay);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp, when + delay);
      g.gain.exponentialRampToValueAtTime(0.0006, when + delay + 0.05);
      osc.connect(g);
      g.connect(master);
      osc.start(when + delay);
      osc.stop(when + delay + 0.055);
    }
  }

  private playFallbackShot(weapon: BreakoutWeaponId): void {
    const ctx = this.ctx;
    const bus = this.punchBus;
    const noise = this.noiseBuf;
    if (!ctx || !bus || !noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(weapon === 'sg' ? 2400 : 3200, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    src.connect(bp);
    bp.connect(g);
    g.connect(bus);
    if (this.reverbSend) g.connect(this.reverbSend);
    src.start(t, Math.random(), 0.24);
  }

  private playFallbackExplosion(worldPos: THREE.Vector3): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    const noise = this.noiseBuf;
    if (!ctx || !master || !noise) return;
    const t = ctx.currentTime;
    const panner = this.createPanner(worldPos, 18, 180);
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + 0.85);
    const g = ctx.createGain();
    g.gain.setValueAtTime(1.0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    src.connect(lp);
    lp.connect(g);
    g.connect(panner);
    panner.connect(master);
    src.start(t, Math.random() * 0.5, 0.95);
  }

  private createPanner(pos: THREE.Vector3, refDistance: number, maxDistance: number): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = refDistance;
    p.maxDistance = maxDistance;
    p.rolloffFactor = 1.25;
    p.positionX.setValueAtTime(pos.x, this.ctx!.currentTime);
    p.positionY.setValueAtTime(pos.y, this.ctx!.currentTime);
    p.positionZ.setValueAtTime(pos.z, this.ctx!.currentTime);
    return p;
  }

  dispose(): void {
    this.disposed = true;
    this.stopReloadAudio();
    try {
      this.liftOsc?.stop();
      this.heliSrc?.stop();
      void this.ctx?.close();
    } catch {
      // ignore close errors
    }
    this.buffers.clear();
    this.ctx = null;
    this.masterGain = null;
    this.punchBus = null;
    this.reverbSend = null;
    this.noiseBuf = null;
    this.heliSrc = null;
  }
}
