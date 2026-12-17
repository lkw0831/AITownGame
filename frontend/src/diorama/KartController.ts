import * as THREE from 'three';
import {
  VRM_PARKOUR_RUNNERS,
  VrmFigure,
  type VrmKartDriverId,
} from '../engine/vrmFigure.js';
import type { DioramaTimeOfDay, DioramaWeather } from './dioramaPalette.js';
import { KartAssets, type KartRig, type RaceEnvironmentHandle } from './kartAssets.js';
import { KartAudioSynth } from './kartAudio.js';
import {
  KART_COUNTDOWN_SEC,
  KART_LAP_LENGTH,
  KART_PRESETS,
  KART_ROAD_Y,
  createKartRacer,
  fwdOf,
  getKartPreset,
  resetKartToCenterline,
  resolveRaceStart,
  rightOf,
  stepCountdownRocket,
  stepKartWorld,
  wrapAngle,
  type DriftTier,
  type KartInput,
  type KartPresetId,
  type KartRacerState,
} from './kartPhysics.js';

export type KartPhase = 'ready' | 'countdown' | 'running' | 'paused' | 'finished';
export type KartSkyMode = 'community' | 'day' | 'dusk' | 'night';
export type KartCameraView = 'standard' | 'low';
export type { KartPresetId, VrmKartDriverId };

export interface KartCallout {
  id: number;
  text: string;
  tone: 'gold' | 'cyan' | 'orange' | 'purple' | 'rose';
}

export interface KartRadarPoint {
  id: string;
  isPlayer: boolean;
  x: number;
  z: number;
  color: string;
}

export interface KartStandingRow {
  id: string;
  name: string;
  isPlayer: boolean;
  presetName: string;
  place: 1 | 2 | 3;
  finishTimeMs: number;
}

export interface KartHudSnapshot {
  phase: KartPhase;
  countdownNum: 3 | 2 | 1 | 0;
  place: 1 | 2 | 3;
  elapsedMs: number;
  finishTimeMs: number;
  progressRatio: number; // 0..1
  streetName: string;
  speedKmh: number;
  drifting: boolean;
  driftTier: DriftTier;
  driftChargeRatio: number; // 0..1 相对三档紫火满值
  nitroCharges: number; // 0 | 1 | 2
  nitroGauge: number; // 0..100
  nitroActive: boolean;
  wrongWay: boolean;
  callout: KartCallout | null;
  presetId: KartPresetId;
  driverId: VrmKartDriverId;
  skyMode: KartSkyMode;
  autoThrottle: boolean;
  muted: boolean;
  cameraView: KartCameraView;
  radarPoints: KartRadarPoint[];
  standings: KartStandingRow[];
}

export interface KartControllerOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  onHudUpdate: (hud: KartHudSnapshot) => void;
  onApplyAtmosphere: (time: DioramaTimeOfDay, weather: DioramaWeather) => void;
  getCommunityAtmosphere: () => { time: DioramaTimeOfDay; weather: DioramaWeather };
}

interface RacerVisualSlot {
  state: KartRacerState;
  rig: KartRig;
  vrm: VrmFigure | null;
  vrmLoadGen: number;
  skidAccum: number;
  sparkAccum: number;
}

const AI_NAMES: readonly [string, string] = ['稳健切弯手 · 阿明', '蓉城漂移王'];

export class KartController {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly onHudUpdate: (hud: KartHudSnapshot) => void;
  private readonly onApplyAtmosphere: (time: DioramaTimeOfDay, weather: DioramaWeather) => void;
  private readonly getCommunityAtmosphere: () => { time: DioramaTimeOfDay; weather: DioramaWeather };

  private readonly assets = new KartAssets();
  private readonly audio = new KartAudioSynth();
  private readonly raceRoot = new THREE.Group();
  private readonly envHandle: RaceEnvironmentHandle;

  private phase: KartPhase = 'ready';
  private presetId: KartPresetId = 'crimson';
  private driverId: VrmKartDriverId = 'shino';
  private skyMode: KartSkyMode = 'day';
  private autoThrottle = false;
  private cameraView: KartCameraView = 'standard';

  private slots: RacerVisualSlot[] = [];
  private countdownRem = KART_COUNTDOWN_SEC;
  private lastCountdownStep: 3 | 2 | 1 | 0 = 3;
  private raceElapsedMs = 0;

  // 相机追尾与过场状态
  private camYaw = Math.PI / 2;
  private camPos = new THREE.Vector3();
  private camTarget = new THREE.Vector3();
  private camBlend = 1; // 0->1 从巡礼镜头平滑过渡到追尾镜头
  private showcaseAngle = 0.58;
  private currentFov = 54;
  private camRoll = 0;
  private boostShake = 0;

  // 输入与节流
  private readonly keysDown = new Set<string>();
  private nitroPressedQueued = false;
  private hudThrottle = 0;
  private callout: KartCallout | null = null;
  private calloutSeq = 0;
  private calloutTimer = 0;
  private disposed = false;

  // 复用的临时向量（零每帧分配）
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpCamLook = new THREE.Vector3();

  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleKeyUpBound: (e: KeyboardEvent) => void;

  constructor(opts: KartControllerOptions) {
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.onHudUpdate = opts.onHudUpdate;
    this.onApplyAtmosphere = opts.onApplyAtmosphere;
    this.getCommunityAtmosphere = opts.getCommunityAtmosphere;

    this.raceRoot.name = 'chengdu_kart_race_root';
    this.envHandle = this.assets.buildRaceEnvironment(this.raceRoot);
    this.scene.add(this.raceRoot);
    this.scene.add(this.assets.skyDome);

    this.camera.near = 0.25;
    this.camera.fov = 54;
    this.camera.updateProjectionMatrix();

    this.applySkyMode(this.skyMode);
    this.rebuildGridRacers();
    this.snapShowcaseCamera(0);

    this.handleKeyDownBound = (e) => this.onKeyDown(e);
    this.handleKeyUpBound = (e) => this.onKeyUp(e);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);

    this.emitHud();
  }

  /** 供主循环对齐太阳阴影中心 */
  getPlayerWorldPos(out: THREE.Vector3): THREE.Vector3 {
    const p = this.getPlayerSlot()?.state;
    if (!p) return out.set(0, KART_ROAD_Y, -52);
    return out.set(p.x, KART_ROAD_Y, p.z);
  }

  private getPlayerSlot(): RacerVisualSlot | undefined {
    return this.slots.find((s) => s.state.isPlayer);
  }

  private pickDistinctAiDrivers(): [VrmKartDriverId, VrmKartDriverId] {
    const others = VRM_PARKOUR_RUNNERS.map((r) => r.id).filter((id) => id !== this.driverId);
    return [others[0] ?? 'male', others[1] ?? 'dark'];
  }

  private pickDistinctAiPresets(): [KartPresetId, KartPresetId] {
    const others = KART_PRESETS.map((p) => p.id).filter((id) => id !== this.presetId);
    return [others[0] ?? 'bamboo', others[1] ?? 'thunder'];
  }

  private disposeSlots(): void {
    for (const slot of this.slots) {
      slot.vrmLoadGen += 1;
      if (slot.vrm) {
        slot.vrm.dispose();
        slot.vrm = null;
      }
      this.raceRoot.remove(slot.rig.root);
    }
    this.slots = [];
  }

  private loadDriverForSlot(slot: RacerVisualSlot, driverId: VrmKartDriverId): void {
    const gen = ++slot.vrmLoadGen;
    const spec = VRM_PARKOUR_RUNNERS.find((r) => r.id === driverId) ?? VRM_PARKOUR_RUNNERS[0];
    if (slot.vrm) {
      slot.rig.driverMount.remove(slot.vrm.root);
      slot.vrm.dispose();
      slot.vrm = null;
    }
    void VrmFigure.load(spec.url, 1.56)
      .then((fig) => {
        if (this.disposed || slot.vrmLoadGen !== gen) {
          fig.dispose();
          return;
        }
        slot.vrm = fig;
        slot.rig.driverMount.add(fig.root);
        // 立刻写一帧标准坐姿，首帧不出现站姿闪烁
        fig.updateKart(0.016, { steer: 0, driftDir: 0, boosting: false, celebrate: false });
      })
      .catch(() => {
        // VRM 加载失败时保留空座舱，不阻塞比赛
      });
  }

  private rebuildGridRacers(): void {
    this.disposeSlots();
    this.assets.clearEffects();

    const [aiDriver1, aiDriver2] = this.pickDistinctAiDrivers();
    const [aiPreset1, aiPreset2] = this.pickDistinctAiPresets();

    const configs = [
      {
        id: 'ai_rival',
        name: AI_NAMES[1],
        isPlayer: false,
        presetId: aiPreset2,
        driverId: aiDriver2,
        aiProfile: 'rival' as const,
        gridOffsetS: -2.5,
        gridLateralD: -2.4,
      },
      {
        id: 'ai_steady',
        name: AI_NAMES[0],
        isPlayer: false,
        presetId: aiPreset1,
        driverId: aiDriver1,
        aiProfile: 'steady' as const,
        gridOffsetS: -5.2,
        gridLateralD: 2.4,
      },
      {
        id: 'player',
        name: '你',
        isPlayer: true,
        presetId: this.presetId,
        driverId: this.driverId,
        aiProfile: undefined,
        gridOffsetS: -8.2,
        gridLateralD: 0,
      },
    ];

    for (const cfg of configs) {
      const state = createKartRacer(cfg);
      const rig = this.assets.createKartRig(getKartPreset(cfg.presetId));
      rig.root.position.set(state.x, KART_ROAD_Y, state.z);
      rig.root.rotation.y = state.moveYaw;
      this.raceRoot.add(rig.root);

      const slot: RacerVisualSlot = {
        state,
        rig,
        vrm: null,
        vrmLoadGen: 0,
        skidAccum: 0,
        sparkAccum: 0,
      };
      this.slots.push(slot);
      this.loadDriverForSlot(slot, cfg.driverId);
    }

    const player = this.getPlayerSlot()?.state;
    if (player) this.camYaw = player.moveYaw;
    this.updateSignalLights('off');
  }

  private updateSignalLights(state: 'off' | 3 | 2 | 1 | 'go'): void {
    const mats = this.envHandle.signalLightMats;
    if (mats.length < 3) return;
    if (state === 'off') {
      mats.forEach((m) => m.color.set('#334155'));
    } else if (state === 'go') {
      mats.forEach((m) => m.color.set('#22c55e'));
    } else {
      const lit = state === 3 ? 1 : state === 2 ? 2 : 3;
      mats.forEach((m, idx) => m.color.set(idx < lit ? '#ef4444' : '#334155'));
    }
  }

  private pushCallout(text: string, tone: KartCallout['tone'], duration = 1.4): void {
    this.callout = { id: ++this.calloutSeq, text, tone };
    this.calloutTimer = duration;
    this.emitHud();
  }

  // ===========================================================================
  // 公开控制方法（供 BoutiqueDioramaStage / KartArcadeOverlay 调用）
  // ===========================================================================

  startRace(): void {
    this.audio.unlock();
    this.rebuildGridRacers();
    this.phase = 'countdown';
    this.countdownRem = KART_COUNTDOWN_SEC;
    this.lastCountdownStep = 3;
    this.raceElapsedMs = 0;
    this.callout = null;
    this.calloutTimer = 0;
    this.camBlend = 0;
    this.boostShake = 0;
    this.nitroPressedQueued = false;

    this.updateSignalLights(3);
    this.audio.playCountdown(3);
    this.emitHud();
  }

  togglePause(): void {
    if (this.phase === 'running' || this.phase === 'countdown') {
      this.phase = 'paused';
      this.audio.suspend();
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = this.countdownRem > 0 ? 'countdown' : 'running';
      this.audio.resume();
      this.emitHud();
    }
  }

  setPreset(presetId: KartPresetId): void {
    if (this.presetId === presetId) return;
    this.presetId = presetId;
    if (this.phase === 'ready') {
      this.rebuildGridRacers();
    }
    this.emitHud();
  }

  setDriver(driverId: VrmKartDriverId): void {
    if (this.driverId === driverId) return;
    this.driverId = driverId;
    if (this.phase === 'ready') {
      this.rebuildGridRacers();
    }
    this.emitHud();
  }

  setSkyMode(mode: KartSkyMode): void {
    this.skyMode = mode;
    this.applySkyMode(mode);
    this.emitHud();
  }

  setAutoThrottle(enabled: boolean): void {
    this.autoThrottle = enabled;
    this.emitHud();
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.emitHud();
  }

  toggleCameraView(): void {
    this.cameraView = this.cameraView === 'standard' ? 'low' : 'standard';
    this.emitHud();
  }

  manualReset(): void {
    if (this.phase !== 'running') return;
    const player = this.getPlayerSlot()?.state;
    if (!player || player.finished) return;
    resetKartToCenterline(player);
    this.camYaw = player.moveYaw;
    this.pushCallout('已归位赛道中心线', 'cyan', 1.1);
  }

  private applySkyMode(mode: KartSkyMode): void {
    if (mode === 'community') {
      const atmo = this.getCommunityAtmosphere();
      this.onApplyAtmosphere(atmo.time, atmo.weather);
      this.assets.setSkyTime(atmo.time);
    } else {
      this.onApplyAtmosphere(mode, 'clear');
      this.assets.setSkyTime(mode);
    }
  }

  // ===========================================================================
  // 键盘输入处理
  // ===========================================================================

  private onKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const code = e.code;
    const k = e.key.toLowerCase();

    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code) ||
      ['w', 'a', 's', 'd'].includes(k)
    ) {
      e.preventDefault();
    }

    this.keysDown.add(code);
    this.keysDown.add(k);

    if (e.repeat) return;

    if (k === 'p' || code === 'Escape') {
      if (this.phase === 'running' || this.phase === 'countdown' || this.phase === 'paused') {
        this.togglePause();
      }
      return;
    }

    if (k === 'c') {
      this.toggleCameraView();
      return;
    }

    if (k === 'r' && this.phase === 'running') {
      this.manualReset();
      return;
    }

    if (code === 'ControlLeft' || code === 'ControlRight' || k === 'e' || k === 'f') {
      this.nitroPressedQueued = true;
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
    this.keysDown.delete(e.key.toLowerCase());
  }

  private readPlayerInput(): KartInput {
    const k = this.keysDown;
    const throttleKey = k.has('w') || k.has('ArrowUp');
    const brake = k.has('s') || k.has('ArrowDown');
    const left = k.has('a') || k.has('ArrowLeft');
    const right = k.has('d') || k.has('ArrowRight');
    const drift = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('Space');
    const nitroKey = k.has('ControlLeft') || k.has('ControlRight') || k.has('e') || k.has('f');
    const nitro = this.nitroPressedQueued || nitroKey;
    this.nitroPressedQueued = false;

    const steer = (right ? 1 : 0) - (left ? 1 : 0);
    const throttle = throttleKey || (this.autoThrottle && !brake);
    return { throttle, brake, steer, drift, nitro };
  }

  // ===========================================================================
  // 主帧循环（由 BoutiqueDioramaStage.tick 驱动）
  // ===========================================================================

  update(rawDt: number, elapsed: number): void {
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    if (this.phase === 'paused') {
      this.audio.updateContinuous({ active: false, speedRatio: 0, driftingOnGround: false, nitroActive: false });
      return;
    }

    this.envHandle.updateAnimatedTextures(dt);
    this.assets.updateParticles(dt);

    if (this.calloutTimer > 0) {
      this.calloutTimer = Math.max(0, this.calloutTimer - dt);
      if (this.calloutTimer <= 0) this.callout = null;
    }

    const playerSlot = this.getPlayerSlot();
    const player = playerSlot?.state;
    const playerInput = this.readPlayerInput();

    if (this.phase === 'ready') {
      this.showcaseAngle += dt * 0.28;
      this.updateRacerVisuals(dt, elapsed, playerInput);
      this.snapShowcaseCamera(dt);
      this.audio.updateContinuous({ active: false, speedRatio: 0, driftingOnGround: false, nitroActive: false });
    } else if (this.phase === 'countdown') {
      if (player) {
        stepCountdownRocket(player, playerInput.throttle, this.countdownRem, dt);
      }
      this.countdownRem -= dt;
      const step: 3 | 2 | 1 | 0 =
        this.countdownRem > 1.8 ? 3 : this.countdownRem > 0.9 ? 2 : this.countdownRem > 0 ? 1 : 0;
      if (step !== this.lastCountdownStep) {
        this.lastCountdownStep = step;
        if (step === 3 || step === 2 || step === 1) {
          this.updateSignalLights(step);
          this.audio.playCountdown(step);
        } else {
          this.updateSignalLights('go');
          this.audio.playCountdown(0);
          const startEvents: ReturnType<typeof stepKartWorld> = [];
          resolveRaceStart(
            this.slots.map((s) => s.state),
            startEvents,
          );
          this.handlePhysicsEvents(startEvents);
          this.phase = 'running';
          this.pushCallout('GO! 全速出发！', 'gold', 1.1);
        }
        this.emitHud();
      }
      this.updateRacerVisuals(dt, elapsed, playerInput);
      this.updateChaseCamera(dt, elapsed);
      this.audio.updateContinuous({
        active: true,
        speedRatio: playerInput.throttle ? 0.55 : 0.14,
        driftingOnGround: false,
        nitroActive: false,
      });
    } else if (this.phase === 'running' || this.phase === 'finished') {
      if (this.phase === 'running') {
        this.raceElapsedMs += dt * 1000;
      }

      const events = stepKartWorld(
        this.slots.map((s) => s.state),
        this.phase === 'running'
          ? playerInput
          : { throttle: false, brake: false, steer: 0, drift: false, nitro: false },
        this.raceElapsedMs,
        dt,
      );
      this.handlePhysicsEvents(events);

      this.updateRacerVisuals(dt, elapsed, playerInput);
      this.emitDriftEffects(dt);
      this.updateChaseCamera(dt, elapsed);

      if (player) {
        this.audio.updateContinuous({
          active: this.phase === 'running',
          speedRatio: Math.abs(player.speed) / 34,
          driftingOnGround: player.drifting && player.hopY <= 0.02 && player.speed > 10,
          nitroActive: player.nitroTimer > 0,
        });
      }
    }

    // 天空穹顶跟随相机防穿帮
    this.assets.skyDome.position.copy(this.camera.position);

    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.05) {
      this.hudThrottle = 0;
      this.emitHud();
    }
  }

  private handlePhysicsEvents(events: ReturnType<typeof stepKartWorld>): void {
    const player = this.getPlayerSlot()?.state;
    if (!player) return;

    for (const ev of events) {
      if (ev.racerId !== player.id) continue;
      switch (ev.type) {
        case 'hop':
          this.audio.playHop();
          break;
        case 'drift_tier':
          this.audio.playTierUp(ev.tier);
          break;
        case 'mini_turbo':
          this.audio.playMiniTurbo(ev.tier);
          if (ev.tier === 3) this.pushCallout('紫火超级小喷！', 'purple', 1.3);
          else if (ev.tier === 2) this.pushCallout('橙火超级喷！', 'orange', 1.1);
          else this.pushCallout('蓝火小喷！', 'cyan', 0.9);
          break;
        case 'counter_snap':
          this.audio.playCounterSnap();
          this.pushCallout('断位拉车头！+顺势喷', 'cyan', 1.2);
          break;
        case 'nitro':
          this.audio.playNitro();
          this.boostShake = 0.25;
          this.pushCallout('🔥 N2O 氮气爆燃！', 'purple', 1.4);
          break;
        case 'pad_boost':
          this.audio.playBoostPad();
          this.boostShake = 0.14;
          this.pushCallout('⚡ 加速带提速！', 'cyan', 1.0);
          break;
        case 'rocket_start':
          this.audio.playNitro();
          this.boostShake = 0.22;
          this.pushCallout('🚀 完美起跑喷！', 'gold', 1.5);
          break;
        case 'draft_boost':
          this.audio.playBoostPad();
          this.pushCallout('💨 尾流弹射加速！', 'cyan', 1.2);
          break;
        case 'wall_scrape':
          this.audio.playWallScrape();
          break;
        case 'auto_reset':
          this.pushCallout('自动归位赛道中心', 'cyan', 1.1);
          break;
        case 'finish':
          this.phase = 'finished';
          this.audio.playFinish(ev.place === 1);
          this.pushCallout(
            ev.place === 1 ? '🏆 冲线夺冠！蓉城车神！' : `🏁 冲线完赛 · 第 ${ev.place} 名`,
            ev.place === 1 ? 'gold' : 'cyan',
            2.5,
          );
          this.emitHud();
          break;
      }
    }
  }

  private updateRacerVisuals(dt: number, elapsed: number, playerInput: KartInput): void {
    for (const slot of this.slots) {
      const r = slot.state;
      const visualYaw = r.moveYaw + r.slipAngle;
      slot.rig.root.position.set(r.x, KART_ROAD_Y, r.z);
      slot.rig.root.rotation.y = visualYaw;

      const curbJoltY = r.onCurb && Math.abs(r.speed) > 4 ? Math.sin(elapsed * 45) * 0.025 : 0;
      const rollRad = (r.drifting ? r.driftDir * 0.09 : r.steerVisual * 0.045) * Math.min(1, Math.abs(r.speed) / 24);

      let boostKind: 'none' | 'mt1' | 'mt2' | 'mt3' | 'nitro' | 'pad' = 'none';
      if (r.nitroTimer > 0) boostKind = 'nitro';
      else if (r.miniTurboTimer > 0) {
        boostKind = r.miniTurboBonus >= 8.5 ? 'mt3' : r.miniTurboBonus >= 6.0 ? 'mt2' : 'mt1';
      } else if (r.padBoostTimer > 0 || r.draftBoostTimer > 0) {
        boostKind = 'pad';
      }

      slot.rig.setVisuals({
        steerVisual: r.steerVisual,
        wheelSpin: r.wheelSpin,
        hopY: r.hopY,
        rollRad,
        curbJoltY,
        braking: r.isPlayer && playerInput.brake && this.phase === 'running',
        boostKind,
        drafting: r.draftTimer > 0.25 || r.draftBoostTimer > 0,
        elapsed,
      });

      if (slot.vrm) {
        slot.vrm.updateKart(dt, {
          steer: r.steerVisual,
          driftDir: r.driftDir,
          boosting: boostKind !== 'none',
          celebrate: r.finished && r.place === 1,
        });
      }
    }
  }

  private emitDriftEffects(dt: number): void {
    for (const slot of this.slots) {
      const r = slot.state;
      if (!r.drifting || r.hopY > 0.02 || r.speed < 10) continue;

      const visualYaw = r.moveYaw + r.slipAngle;
      const f = fwdOf(visualYaw);
      const rt = rightOf(visualYaw);

      slot.skidAccum += dt;
      if (slot.skidAccum >= 0.038) {
        slot.skidAccum = 0;
        for (const side of [-0.62, 0.62]) {
          const wx = r.x - f.x * 0.68 + rt.x * side;
          const wz = r.z - f.z * 0.68 + rt.z * side;
          this.assets.stampSkidmark(wx, wz, visualYaw);
        }
      }

      slot.sparkAccum += dt;
      if (slot.sparkAccum >= 0.032) {
        slot.sparkAccum = 0;
        for (const side of [-0.62, 0.62]) {
          const wx = r.x - f.x * 0.78 + rt.x * side;
          const wz = r.z - f.z * 0.78 + rt.z * side;
          const spray = 2.4 + Math.random() * 2.6;
          this.assets.emitDriftParticle(
            wx,
            KART_ROAD_Y + 0.12,
            wz,
            -f.x * spray + (Math.random() - 0.5) * 2.2,
            1.4 + Math.random() * 1.8,
            -f.z * spray + (Math.random() - 0.5) * 2.2,
            r.driftTier,
            false,
          );
        }
        // 外侧后轮补一缕轻胎烟
        const smokeSide = -r.driftDir * 0.62;
        this.assets.emitDriftParticle(
          r.x - f.x * 0.8 + rt.x * smokeSide,
          KART_ROAD_Y + 0.16,
          r.z - f.z * 0.8 + rt.z * smokeSide,
          -f.x * 1.6,
          0.95,
          -f.z * 1.6,
          r.driftTier,
          true,
        );
      }
    }
  }

  private snapShowcaseCamera(dt: number): void {
    const player = this.getPlayerSlot()?.state;
    if (!player) return;
    const baseYaw = player.moveYaw;
    const ang = baseYaw + 0.52 + Math.sin(this.showcaseAngle) * 0.28;
    const dist = 4.6;
    const desiredX = player.x + Math.sin(ang) * dist;
    const desiredZ = player.z + Math.cos(ang) * dist;
    const desiredY = KART_ROAD_Y + 1.68;

    if (dt <= 0) {
      this.camPos.set(desiredX, desiredY, desiredZ);
      this.camTarget.set(player.x, KART_ROAD_Y + 0.65, player.z);
    } else {
      const k = Math.min(1, dt * 6);
      this.camPos.lerp(this.tmpCamPos.set(desiredX, desiredY, desiredZ), k);
      this.camTarget.lerp(this.tmpCamLook.set(player.x, KART_ROAD_Y + 0.65, player.z), k);
    }
    this.camera.position.copy(this.camPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.camTarget);
    if (Math.abs(this.camera.fov - 46) > 0.2) {
      this.camera.fov += (46 - this.camera.fov) * Math.min(1, Math.max(0.08, dt * 6));
      this.camera.updateProjectionMatrix();
    }
  }

  private updateChaseCamera(dt: number, elapsed: number): void {
    const player = this.getPlayerSlot()?.state;
    if (!player) return;

    // 滞后跟随 moveYaw，让漂移时车尾横滑尽收眼底
    const yawErr = wrapAngle(player.moveYaw - this.camYaw);
    this.camYaw = wrapAngle(this.camYaw + yawErr * Math.min(1, dt * 6.8));

    const f = fwdOf(this.camYaw);
    const backDist = this.cameraView === 'low' ? 4.2 : 5.6;
    const height = this.cameraView === 'low' ? 1.72 : 2.45;
    const lookAhead = this.cameraView === 'low' ? 7.5 : 6.5;

    const targetPosX = player.x - f.x * backDist;
    const targetPosZ = player.z - f.z * backDist;
    const targetPosY = KART_ROAD_Y + height + player.hopY * 0.25;

    const lookX = player.x + f.x * lookAhead;
    const lookZ = player.z + f.z * lookAhead;
    const lookY = KART_ROAD_Y + 0.95;

    if (this.camBlend < 1) {
      this.camBlend = Math.min(1, this.camBlend + dt / 0.6);
      const k = Math.min(1, dt * 9.5);
      this.camPos.lerp(this.tmpCamPos.set(targetPosX, targetPosY, targetPosZ), k);
      this.camTarget.lerp(this.tmpCamLook.set(lookX, lookY, lookZ), k);
    } else {
      const posK = Math.min(1, dt * 14);
      this.camPos.lerp(this.tmpCamPos.set(targetPosX, targetPosY, targetPosZ), posK);
      this.camTarget.lerp(this.tmpCamLook.set(lookX, lookY, lookZ), Math.min(1, dt * 16));
    }

    // 氮气/加速高频轻震
    this.boostShake = Math.max(0, this.boostShake - dt * 0.85);
    const shakeAmp = (player.nitroTimer > 0 ? 0.045 : 0) + this.boostShake * 0.08;
    const sx = shakeAmp > 0 ? Math.sin(elapsed * 65) * shakeAmp : 0;
    const sy = shakeAmp > 0 ? Math.cos(elapsed * 78) * shakeAmp * 0.6 : 0;

    // 过弯轻微侧倾
    const targetRoll = player.drifting ? -player.driftDir * 0.038 : -player.steerVisual * 0.015;
    this.camRoll += (targetRoll - this.camRoll) * Math.min(1, dt * 8);

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.up.set(Math.sin(this.camRoll), Math.cos(this.camRoll), 0);
    this.camera.lookAt(this.camTarget);

    // 动态 FOV（基准 54° -> 速度 62° -> 小喷 +5° -> 大氮气 +12°，上限 74°）
    const speedRatio = Math.min(1, Math.max(0, player.speed / 35));
    let targetFov = 54 + speedRatio * 8;
    if (player.miniTurboTimer > 0 || player.padBoostTimer > 0 || player.draftBoostTimer > 0) {
      targetFov += 5;
    }
    if (player.nitroTimer > 0) {
      targetFov += 12;
    }
    targetFov = Math.min(74, targetFov);
    this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 7);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.08) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private buildStandings(): KartStandingRow[] {
    const rows = this.slots.map((slot) => {
      const r = slot.state;
      let finishTimeMs = r.finishTimeMs;
      if (!r.finished && this.phase === 'finished') {
        const remM = Math.max(12, KART_LAP_LENGTH - r.progressS);
        const estSpeed = Math.max(22, r.speed);
        finishTimeMs = Math.round(this.raceElapsedMs + (remM / estSpeed) * 1000);
      }
      return {
        id: r.id,
        name: r.name,
        isPlayer: r.isPlayer,
        presetName: getKartPreset(r.presetId).name,
        place: r.place,
        finishTimeMs,
        progressS: r.progressS,
        finished: r.finished,
      };
    });
    rows.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTimeMs - b.finishTimeMs;
      if (a.finished) return -1;
      if (b.finished) return 1;
      if (this.phase === 'finished') return a.finishTimeMs - b.finishTimeMs;
      return b.progressS - a.progressS;
    });
    return rows.map((row, idx) => ({
      id: row.id,
      name: row.name,
      isPlayer: row.isPlayer,
      presetName: row.presetName,
      place: (idx + 1) as 1 | 2 | 3,
      finishTimeMs: row.finishTimeMs,
    }));
  }

  private emitHud(): void {
    const player = this.getPlayerSlot()?.state;
    if (!player) return;

    const radarPoints: KartRadarPoint[] = this.slots.map((slot) => ({
      id: slot.state.id,
      isPlayer: slot.state.isPlayer,
      x: slot.state.x,
      z: slot.state.z,
      color: slot.state.isPlayer
        ? '#facc15'
        : slot.state.aiProfile === 'rival'
          ? '#f43f5e'
          : '#38bdf8',
    }));

    this.onHudUpdate({
      phase: this.phase,
      countdownNum: this.lastCountdownStep,
      place: player.place,
      elapsedMs: Math.round(this.raceElapsedMs),
      finishTimeMs: player.finishTimeMs || Math.round(this.raceElapsedMs),
      progressRatio: Math.max(0, Math.min(1, player.progressS / KART_LAP_LENGTH)),
      streetName: player.streetName,
      speedKmh: Math.max(0, Math.round(player.speed * 3.6)),
      drifting: player.drifting,
      driftTier: player.driftTier,
      driftChargeRatio: Math.max(0, Math.min(1, player.driftCharge / 2.55)),
      nitroCharges: player.nitroCharges,
      nitroGauge: Math.round(player.nitroGauge),
      nitroActive: player.nitroTimer > 0,
      wrongWay: player.wrongWayTimer > 0.6,
      callout: this.callout,
      presetId: this.presetId,
      driverId: this.driverId,
      skyMode: this.skyMode,
      autoThrottle: this.autoThrottle,
      muted: this.audio.isMuted,
      cameraView: this.cameraView,
      radarPoints,
      standings: this.buildStandings(),
    });
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    this.disposeSlots();
    this.scene.remove(this.raceRoot);
    this.scene.remove(this.assets.skyDome);
    this.assets.dispose();
    this.audio.dispose();
  }
}
