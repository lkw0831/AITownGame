import * as THREE from 'three';
import type {
  KartBoostKindShared,
  KartGhostReplayData,
  KartGhostSampleTuple,
  KartGhostUploadPayload,
  KartRoomSnapshot,
  KartTelemetryPacket,
  KartTrackId,
} from '@aitown/shared';
import {
  VRM_PARKOUR_RUNNERS,
  VrmFigure,
  type VrmKartDriverId,
} from '../engine/vrmFigure.js';
import type { DioramaTimeOfDay, DioramaWeather } from './dioramaPalette.js';
import {
  KartAssets,
  type GhostKartRig,
  type KartRig,
  type RaceEnvironmentHandle,
} from './kartAssets.js';
import { KartAudioSynth } from './kartAudio.js';
import {
  KART_COUNTDOWN_SEC,
  KART_PRESETS,
  KART_ROAD_Y,
  computeGhostDeltaMs,
  createKartRacer,
  encodeGhostSample,
  evaluateGhostReplay,
  fwdOf,
  getKartLapLength,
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
export type { KartPresetId, KartTrackId, VrmKartDriverId };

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
  isHuman: boolean;
  presetName: string;
  place: 1 | 2 | 3;
  finishTimeMs: number;
  finished: boolean;
  dnf?: boolean;
}

export interface KartHudSnapshot {
  phase: KartPhase;
  trackId: KartTrackId;
  isMultiplayer: boolean;
  countdownNum: 3 | 2 | 1 | 0;
  place: 1 | 2 | 3;
  elapsedMs: number;
  finishTimeMs: number;
  progressRatio: number; // 0..1
  streetName: string;
  altitudeM: number;
  speedKmh: number;
  drifting: boolean;
  driftTier: DriftTier;
  driftChargeRatio: number; // 0..1 相对三档紫火满值
  airborne: boolean;
  canAirTrick: boolean;
  nitroCharges: number; // 0 | 1 | 2
  nitroGauge: number; // 0..100
  nitroActive: boolean;
  wrongWay: boolean;
  callout: KartCallout | null;
  ghostActive: boolean;
  ghostLabel: string;
  ghostDeltaMs: number | null;
  ghostFinishTimeMs: number | null;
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
  onTrackChange?: (trackId: KartTrackId) => void;
}

interface RemoteVisualTrack {
  target: KartTelemetryPacket | null;
  receivedAtMs: number;
  boostKind: KartBoostKindShared;
  drafting: boolean;
}

interface RacerVisualSlot {
  state: KartRacerState;
  rig: KartRig;
  vrm: VrmFigure | null;
  vrmLoadGen: number;
  skidAccum: number;
  sparkAccum: number;
  isHuman: boolean;
  dnf: boolean;
  remote: RemoteVisualTrack | null;
}

export interface KartMultiplayerCallbacks {
  onEmitTelemetry: (frames: KartTelemetryPacket[]) => void;
  onFinishReport: (payload: { finishTimeMs?: number; aiFinishTimeMs?: number }) => void;
}

const AI_NAMES: readonly [string, string] = ['稳健切弯手 · 阿明', '蓉城漂移王'];
const GRID_SLOTS: readonly { offsetS: number; lateralD: number }[] = [
  { offsetS: -2.4, lateralD: -2.0 },
  { offsetS: -5.0, lateralD: 2.0 },
  { offsetS: -7.8, lateralD: 0 },
];

export class KartController {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly onHudUpdate: (hud: KartHudSnapshot) => void;
  private readonly onApplyAtmosphere: (time: DioramaTimeOfDay, weather: DioramaWeather) => void;
  private readonly getCommunityAtmosphere: () => { time: DioramaTimeOfDay; weather: DioramaWeather };
  private readonly onTrackChange?: (trackId: KartTrackId) => void;

  private readonly assets = new KartAssets();
  private readonly audio = new KartAudioSynth();
  private readonly raceRoot = new THREE.Group();
  private readonly envRoot = new THREE.Group();
  private envHandle: RaceEnvironmentHandle;

  private phase: KartPhase = 'ready';
  private trackId: KartTrackId = 'pinwheel';
  private presetId: KartPresetId = 'crimson';
  private driverId: VrmKartDriverId = 'shino';
  private skyMode: KartSkyMode = 'day';
  private autoThrottle = false;
  private cameraView: KartCameraView = 'standard';

  // 纪录幽灵车（仅单人竞速生效：全息无碰撞陪跑 + 本地本局紧凑录制）
  private ghostData: KartGhostReplayData | null = null;
  private ghostLabel = '';
  private ghostAccent = '#22d3ee';
  private ghostRig: GhostKartRig | null = null;
  private ghostRadarPoint: KartRadarPoint | null = null;
  private ghostDeltaMs: number | null = null;
  private recordedGhostSamples: KartGhostSampleTuple[] = [];
  private lastGhostRecordMs = -999;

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
  private telemetryThrottle = 0;
  private callout: KartCallout | null = null;
  private calloutSeq = 0;
  private calloutTimer = 0;
  private disposed = false;

  // 联机房间同步状态
  private mpRoom: KartRoomSnapshot | null = null;
  private mpSelfAccountId = '';
  private mpLobbySig = '';
  private mpActiveRaceStartMs: number | null = null;
  private mpServerOffsetMs = 0;
  private mpCallbacks: KartMultiplayerCallbacks | null = null;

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
    this.onTrackChange = opts.onTrackChange;

    this.raceRoot.name = 'chengdu_kart_race_root';
    this.envRoot.name = 'chengdu_kart_env_root';
    this.raceRoot.add(this.envRoot);
    this.envHandle = this.assets.buildRaceEnvironment(this.envRoot, this.trackId);
    this.onTrackChange?.(this.trackId);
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
    return out.set(p.x, p.y, p.z);
  }

  private rebuildEnvironmentForTrack(): void {
    this.envRoot.clear();
    this.envHandle = this.assets.buildRaceEnvironment(this.envRoot, this.trackId);
    this.onTrackChange?.(this.trackId);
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
    void VrmFigure.load(spec.url, 1.7)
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

  private buildGridFromConfigs(
    configs: Array<{
      id: string;
      name: string;
      isPlayer: boolean;
      isRemote: boolean;
      isHuman: boolean;
      presetId: KartPresetId;
      driverId: VrmKartDriverId;
      aiProfile?: 'steady' | 'rival';
      gridOffsetS: number;
      gridLateralD: number;
      showNameplate?: boolean;
      nameplateAccent?: string;
    }>,
  ): void {
    this.disposeSlots();
    this.assets.clearEffects();

    for (const cfg of configs) {
      const state = createKartRacer({
        id: cfg.id,
        name: cfg.name,
        isPlayer: cfg.isPlayer,
        isRemote: cfg.isRemote,
        presetId: cfg.presetId,
        driverId: cfg.driverId,
        aiProfile: cfg.aiProfile,
        gridOffsetS: cfg.gridOffsetS,
        gridLateralD: cfg.gridLateralD,
        trackId: this.trackId,
      });
      const rig = this.assets.createKartRig(getKartPreset(cfg.presetId));
      rig.root.position.set(state.x, state.y, state.z);
      rig.root.rotation.order = 'YXZ';
      rig.root.rotation.set(-state.pitch, state.moveYaw, state.bankAngle);
      if (cfg.showNameplate) {
        const badge = this.assets.createNameplate(cfg.name, cfg.nameplateAccent ?? '#38bdf8');
        rig.root.add(badge);
      }
      this.raceRoot.add(rig.root);

      const slot: RacerVisualSlot = {
        state,
        rig,
        vrm: null,
        vrmLoadGen: 0,
        skidAccum: 0,
        sparkAccum: 0,
        isHuman: cfg.isHuman,
        dnf: false,
        remote: cfg.isRemote
          ? { target: null, receivedAtMs: 0, boostKind: 'none', drafting: false }
          : null,
      };
      this.slots.push(slot);
      this.loadDriverForSlot(slot, cfg.driverId);
    }

    const player = this.getPlayerSlot()?.state;
    if (player) this.camYaw = player.moveYaw;
    this.updateSignalLights('off');
  }

  private rebuildGridRacers(): void {
    const [aiDriver1, aiDriver2] = this.pickDistinctAiDrivers();
    const [aiPreset1, aiPreset2] = this.pickDistinctAiPresets();

    this.buildGridFromConfigs([
      {
        id: 'ai_rival',
        name: AI_NAMES[1],
        isPlayer: false,
        isRemote: false,
        isHuman: false,
        presetId: aiPreset2,
        driverId: aiDriver2,
        aiProfile: 'rival',
        gridOffsetS: GRID_SLOTS[0].offsetS,
        gridLateralD: GRID_SLOTS[0].lateralD,
      },
      {
        id: 'ai_steady',
        name: AI_NAMES[0],
        isPlayer: false,
        isRemote: false,
        isHuman: false,
        presetId: aiPreset1,
        driverId: aiDriver1,
        aiProfile: 'steady',
        gridOffsetS: GRID_SLOTS[1].offsetS,
        gridLateralD: GRID_SLOTS[1].lateralD,
      },
      {
        id: 'player',
        name: '你',
        isPlayer: true,
        isRemote: false,
        isHuman: true,
        presetId: this.presetId,
        driverId: this.driverId,
        aiProfile: undefined,
        gridOffsetS: GRID_SLOTS[2].offsetS,
        gridLateralD: GRID_SLOTS[2].lateralD,
      },
    ]);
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

  setTrack(trackId: KartTrackId): void {
    if (this.trackId === trackId) return;
    if (this.phase !== 'ready' && !this.mpRoom) return;
    this.trackId = trackId;
    this.rebuildEnvironmentForTrack();
    if (!this.mpRoom) {
      this.rebuildGridRacers();
      this.snapShowcaseCamera(0);
    }
    this.emitHud();
  }

  /** 设置单人竞速的纪录幽灵车数据（传 null 关闭幽灵车） */
  setGhostReplay(ghost: KartGhostReplayData | null, label = '', accentHex = '#22d3ee'): void {
    this.ghostData = ghost;
    this.ghostLabel = label;
    this.ghostAccent = accentHex;
    this.ghostDeltaMs = null;
    this.ghostRadarPoint = null;
    if (!ghost) {
      if (this.ghostRig) this.ghostRig.root.visible = false;
      this.emitHud();
      return;
    }
    if (!this.ghostRig) {
      this.ghostRig = this.assets.createGhostKart(label || `👻 ${ghost.displayName}`, accentHex);
      this.ghostRig.root.visible = false;
      this.raceRoot.add(this.ghostRig.root);
    } else {
      this.ghostRig.setLabel(label || `👻 ${ghost.displayName}`, accentHex);
    }
    this.emitHud();
  }

  /** 获取刚刚完赛录制好的玩家幽灵轨迹（供上报后端 SQLite） */
  getRecordedGhostReplay(): KartGhostUploadPayload | undefined {
    const player = this.getPlayerSlot()?.state;
    if (!player || !player.finished || this.recordedGhostSamples.length < 10) return undefined;
    return {
      presetId: this.presetId,
      finishTimeMs: player.finishTimeMs,
      samples: this.recordedGhostSamples,
    };
  }

  setMultiplayerCallbacks(callbacks: KartMultiplayerCallbacks | null): void {
    this.mpCallbacks = callbacks;
  }

  /** 同步联机房间状态（传 null 切回单人模式） */
  syncMultiplayerRoom(room: KartRoomSnapshot | null, selfAccountId: string): void {
    this.mpSelfAccountId = selfAccountId;
    if (!room) {
      const wasMp = this.mpRoom !== null;
      this.mpRoom = null;
      this.mpLobbySig = '';
      this.mpActiveRaceStartMs = null;
      if (wasMp) {
        this.phase = 'ready';
        this.rebuildGridRacers();
        this.snapShowcaseCamera(0);
        this.emitHud();
      }
      return;
    }

    // 平滑对齐服务端时钟偏移
    const rawOffset = room.serverNowMs - Date.now();
    this.mpServerOffsetMs =
      this.mpRoom === null ? rawOffset : this.mpServerOffsetMs * 0.6 + rawOffset * 0.4;
    this.mpRoom = room;

    const selfMember = room.members.find((m) => m.accountId === selfAccountId);
    if (selfMember) {
      this.presetId = selfMember.presetId;
      this.driverId = selfMember.driverId;
    }
    if (room.trackId && room.trackId !== this.trackId) {
      this.trackId = room.trackId;
      this.rebuildEnvironmentForTrack();
    }
    if (this.ghostRig) {
      this.ghostRig.root.visible = false;
    }

    if (room.status === 'lobby') {
      this.mpActiveRaceStartMs = null;
      const sig =
        `${room.trackId}|` +
        room.members.map((m) => `${m.accountId}:${m.presetId}:${m.driverId}`).join('|');
      if (this.phase !== 'ready' || sig !== this.mpLobbySig) {
        this.phase = 'ready';
        this.mpLobbySig = sig;
        this.rebuildMultiplayerLobbyGrid(room, selfAccountId);
        this.snapShowcaseCamera(0);
      }
      this.emitHud();
      return;
    }

    if (room.status === 'racing' && room.countdownStartServerMs !== null) {
      if (this.mpActiveRaceStartMs !== room.countdownStartServerMs) {
        this.mpActiveRaceStartMs = room.countdownStartServerMs;
        this.startMultiplayerRace(room, selfAccountId);
      } else {
        this.applyRoomMetaToActiveSlots(room, selfAccountId);
      }
      this.emitHud();
      return;
    }

    if (room.status === 'finished') {
      this.applyRoomMetaToActiveSlots(room, selfAccountId);
      if (this.phase !== 'finished') {
        this.phase = 'finished';
        const me = this.getPlayerSlot()?.state;
        this.audio.playFinish(me?.place === 1);
      }
      this.emitHud();
    }
  }

  /** 接收服务端转发的远端真人/房主AI 20Hz 状态帧 */
  applyRemoteTelemetry(frames: KartTelemetryPacket[]): void {
    const now = performance.now();
    for (const f of frames) {
      const slot = this.slots.find((s) => s.state.id === f.racerId);
      if (!slot || !slot.state.isRemote || !slot.remote) continue;
      slot.remote.target = f;
      slot.remote.receivedAtMs = now;
      slot.remote.boostKind = f.boostKind;
      slot.remote.drafting = f.drafting;

      // 立刻同步离散状态（漂移档位/进度/幽灵保护/完赛）
      const st = slot.state;
      st.drifting = f.drifting;
      st.driftDir = f.driftDir;
      st.driftTier = f.driftTier;
      st.onCurb = f.onCurb;
      st.airborne = Boolean(f.airborne);
      st.progressS = f.progressS;
      st.lateralD = f.lateralD;
      st.ghostTimer = f.ghost ? 0.25 : 0;
      if (f.finished && !st.finished) {
        st.finished = true;
        st.finishTimeMs = f.finishTimeMs;
      }
    }
  }

  private rebuildMultiplayerLobbyGrid(room: KartRoomSnapshot, selfAccountId: string): void {
    const configs: Parameters<KartController['buildGridFromConfigs']>[0] = [];
    // 自己放 P3 方便巡礼镜头居中聚焦，其余真人按 P1/P2 排位，不足 3 车补 1 位 AI 预览
    const others = room.members.filter((m) => m.accountId !== selfAccountId);
    const selfMember = room.members.find((m) => m.accountId === selfAccountId);

    if (others[0]) {
      configs.push({
        id: others[0].accountId,
        name: others[0].displayName,
        isPlayer: false,
        isRemote: true,
        isHuman: true,
        presetId: others[0].presetId,
        driverId: others[0].driverId,
        gridOffsetS: GRID_SLOTS[0].offsetS,
        gridLateralD: GRID_SLOTS[0].lateralD,
        showNameplate: true,
        nameplateAccent: '#34d399',
      });
    } else {
      const [aiDriver1] = this.pickDistinctAiDrivers();
      const [aiPreset1] = this.pickDistinctAiPresets();
      configs.push({
        id: 'ai_rival',
        name: AI_NAMES[1],
        isPlayer: false,
        isRemote: false,
        isHuman: false,
        presetId: aiPreset1,
        driverId: aiDriver1,
        aiProfile: 'rival',
        gridOffsetS: GRID_SLOTS[0].offsetS,
        gridLateralD: GRID_SLOTS[0].lateralD,
        showNameplate: true,
        nameplateAccent: '#fb7185',
      });
    }

    if (others[1]) {
      configs.push({
        id: others[1].accountId,
        name: others[1].displayName,
        isPlayer: false,
        isRemote: true,
        isHuman: true,
        presetId: others[1].presetId,
        driverId: others[1].driverId,
        gridOffsetS: GRID_SLOTS[1].offsetS,
        gridLateralD: GRID_SLOTS[1].lateralD,
        showNameplate: true,
        nameplateAccent: '#38bdf8',
      });
    } else if (others.length === 1) {
      const usedPresets = new Set(room.members.map((m) => m.presetId));
      const usedDrivers = new Set(room.members.map((m) => m.driverId));
      const aiPreset = KART_PRESETS.find((p) => !usedPresets.has(p.id))?.id ?? 'thunder';
      const aiDriver = VRM_PARKOUR_RUNNERS.find((d) => !usedDrivers.has(d.id))?.id ?? 'dark';
      configs.push({
        id: 'ai_rival',
        name: AI_NAMES[1],
        isPlayer: false,
        isRemote: false,
        isHuman: false,
        presetId: aiPreset,
        driverId: aiDriver,
        aiProfile: 'rival',
        gridOffsetS: GRID_SLOTS[1].offsetS,
        gridLateralD: GRID_SLOTS[1].lateralD,
        showNameplate: true,
        nameplateAccent: '#fb7185',
      });
    }

    configs.push({
      id: selfAccountId || 'player',
      name: selfMember?.displayName ?? '你',
      isPlayer: true,
      isRemote: false,
      isHuman: true,
      presetId: selfMember?.presetId ?? this.presetId,
      driverId: selfMember?.driverId ?? this.driverId,
      gridOffsetS: GRID_SLOTS[2].offsetS,
      gridLateralD: GRID_SLOTS[2].lateralD,
    });

    this.buildGridFromConfigs(configs);
  }

  private startMultiplayerRace(room: KartRoomSnapshot, selfAccountId: string): void {
    this.audio.unlock();
    const isHost = room.hostAccountId === selfAccountId;
    const order = room.gridOrder.length > 0 ? room.gridOrder : room.members.map((m) => m.accountId);
    const configs: Parameters<KartController['buildGridFromConfigs']>[0] = [];

    order.forEach((id, idx) => {
      const grid = GRID_SLOTS[Math.min(idx, GRID_SLOTS.length - 1)];
      if (id === 'ai_rival' && room.aiFiller) {
        configs.push({
          id: 'ai_rival',
          name: room.aiFiller.name,
          isPlayer: false,
          isRemote: !isHost,
          isHuman: false,
          presetId: room.aiFiller.presetId,
          driverId: room.aiFiller.driverId,
          aiProfile: isHost ? 'rival' : undefined,
          gridOffsetS: grid.offsetS,
          gridLateralD: grid.lateralD,
          showNameplate: true,
          nameplateAccent: '#fb7185',
        });
        return;
      }
      const member = room.members.find((m) => m.accountId === id);
      if (!member) return;
      const isSelf = member.accountId === selfAccountId;
      configs.push({
        id: member.accountId,
        name: isSelf ? `${member.displayName} (你)` : member.displayName,
        isPlayer: isSelf,
        isRemote: !isSelf,
        isHuman: true,
        presetId: member.presetId,
        driverId: member.driverId,
        gridOffsetS: grid.offsetS,
        gridLateralD: grid.lateralD,
        showNameplate: !isSelf,
        nameplateAccent: idx === 0 ? '#34d399' : '#38bdf8',
      });
    });

    this.buildGridFromConfigs(configs);

    const serverNow = Date.now() + this.mpServerOffsetMs;
    const goAtServerMs = (room.countdownStartServerMs ?? serverNow) + KART_COUNTDOWN_SEC * 1000;
    this.countdownRem = Math.max(0.05, Math.min(KART_COUNTDOWN_SEC + 0.5, (goAtServerMs - serverNow) / 1000));
    this.phase = 'countdown';
    this.lastCountdownStep = 3;
    this.raceElapsedMs = 0;
    this.recordedGhostSamples = [];
    this.lastGhostRecordMs = -999;
    this.ghostDeltaMs = null;
    this.ghostRadarPoint = null;
    this.callout = null;
    this.calloutTimer = 0;
    this.camBlend = 0;
    this.boostShake = 0;
    this.nitroPressedQueued = false;
    this.telemetryThrottle = 0;

    this.updateSignalLights(3);
    this.audio.playCountdown(3);
  }

  private applyRoomMetaToActiveSlots(room: KartRoomSnapshot, selfAccountId: string): void {
    const isHost = room.hostAccountId === selfAccountId;
    for (const slot of this.slots) {
      if (slot.state.id === 'ai_rival') {
        // 房主掉线后无缝接管 AI 驱动
        if (isHost && slot.state.isRemote) {
          slot.state.isRemote = false;
          slot.state.aiProfile = 'rival';
          slot.remote = null;
        }
        if (room.aiFiller?.finished && room.aiFiller.finishTimeMs !== null) {
          slot.state.finished = true;
          slot.state.finishTimeMs = room.aiFiller.finishTimeMs;
        }
        continue;
      }
      const member = room.members.find((m) => m.accountId === slot.state.id);
      if (!member) continue;
      slot.dnf = member.dnf;
      if (member.finished && member.finishTimeMs !== null) {
        slot.state.finished = true;
        slot.state.finishTimeMs = member.finishTimeMs;
      }
      if (member.place !== null) {
        slot.state.place = member.place;
      }
    }
  }

  startRace(): void {
    if (this.mpRoom) return;
    this.audio.unlock();
    this.rebuildGridRacers();
    this.phase = 'countdown';
    this.countdownRem = KART_COUNTDOWN_SEC;
    this.lastCountdownStep = 3;
    this.raceElapsedMs = 0;
    this.recordedGhostSamples = [];
    this.lastGhostRecordMs = -999;
    this.ghostDeltaMs = null;
    this.ghostRadarPoint = null;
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
    if (this.mpRoom) {
      if (this.phase === 'running' || this.phase === 'countdown') {
        this.pushCallout('联机竞速中不可暂停', 'cyan', 1.1);
      }
      return;
    }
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
    if (this.phase === 'ready' && !this.mpRoom) {
      this.rebuildGridRacers();
    }
    this.emitHud();
  }

  setDriver(driverId: VrmKartDriverId): void {
    if (this.driverId === driverId) return;
    this.driverId = driverId;
    if (this.phase === 'ready' && !this.mpRoom) {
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
    resetKartToCenterline(player, this.trackId);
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
        this.trackId,
      );
      this.stepRemoteSlots(dt);
      this.handlePhysicsEvents(events);
      this.maybeEmitTelemetry(dt);

      // 录制当前玩家轨迹（每 100ms 一帧，用于单槽更新个人最佳幽灵车）
      if (this.phase === 'running' && player && !player.finished) {
        if (this.raceElapsedMs - this.lastGhostRecordMs >= 100 && this.recordedGhostSamples.length < 1400) {
          this.lastGhostRecordMs = this.raceElapsedMs;
          this.recordedGhostSamples.push(encodeGhostSample(this.raceElapsedMs, player));
        }
      }
      this.updateGhostPlayback(player);

      this.updateRacerVisuals(dt, elapsed, playerInput);
      this.emitDriftEffects(dt);
      this.updateChaseCamera(dt, elapsed);

      if (player) {
        this.audio.updateContinuous({
          active: this.phase === 'running',
          speedRatio: Math.abs(player.speed) / 34,
          driftingOnGround: player.drifting && !player.airborne && player.hopY <= 0.02 && player.speed > 10,
          nitroActive: player.nitroTimer > 0 || player.trickBoostTimer > 0,
        });
      }
    }

    if (this.phase === 'countdown') {
      this.stepRemoteSlots(dt);
      this.maybeEmitTelemetry(dt);
    }

    // 天空穹顶跟随相机防穿帮
    this.assets.skyDome.position.copy(this.camera.position);

    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.05) {
      this.hudThrottle = 0;
      this.emitHud();
    }
  }

  private stepRemoteSlots(dt: number): void {
    const now = performance.now();
    const k = 1 - Math.exp(-14 * dt);
    for (const slot of this.slots) {
      if (!slot.state.isRemote || !slot.remote?.target) continue;
      const t = slot.remote.target;
      const st = slot.state;
      const lead = Math.min(0.09, Math.max(0, (now - slot.remote.receivedAtMs) / 1000));
      const tx = t.x + Math.sin(t.moveYaw) * t.speed * lead;
      const tz = t.z + Math.cos(t.moveYaw) * t.speed * lead;

      const distSq = (tx - st.x) * (tx - st.x) + (tz - st.z) * (tz - st.z);
      if (distSq > 18 * 18) {
        st.x = tx;
        st.y = t.y ?? KART_ROAD_Y;
        st.z = tz;
        st.moveYaw = t.moveYaw;
        st.pitch = t.pitch ?? 0;
        st.bankAngle = t.bankAngle ?? 0;
      } else {
        st.x += (tx - st.x) * k;
        st.y += ((t.y ?? KART_ROAD_Y) - st.y) * k;
        st.z += (tz - st.z) * k;
        st.moveYaw = wrapAngle(st.moveYaw + wrapAngle(t.moveYaw - st.moveYaw) * k);
        st.pitch += ((t.pitch ?? 0) - st.pitch) * k;
        st.bankAngle += ((t.bankAngle ?? 0) - st.bankAngle) * k;
      }
      st.hopY += (t.hopY - st.hopY) * k;
      st.slipAngle += (t.slipAngle - st.slipAngle) * k;
      st.speed += (t.speed - st.speed) * k;
      st.steerVisual += (t.steerVisual - st.steerVisual) * k;
      st.wheelSpin += st.speed * dt * 2.2;
      if (st.ghostTimer > 0) st.ghostTimer = Math.max(0, st.ghostTimer - dt);
    }
  }

  private getBoostKind(r: KartRacerState): KartBoostKindShared {
    if (r.nitroTimer > 0) return 'nitro';
    if (r.trickBoostTimer > 0) return 'trick';
    if (r.miniTurboTimer > 0) {
      return r.miniTurboBonus >= 8.5 ? 'mt3' : r.miniTurboBonus >= 6.0 ? 'mt2' : 'mt1';
    }
    if (r.padBoostTimer > 0 || r.draftBoostTimer > 0) return 'pad';
    return 'none';
  }

  private updateGhostPlayback(player: KartRacerState | undefined): void {
    const active =
      this.mpRoom === null &&
      this.ghostData !== null &&
      this.ghostRig !== null &&
      (this.phase === 'running' || this.phase === 'finished');
    if (!active || !this.ghostData || !this.ghostRig) {
      if (this.ghostRig) this.ghostRig.root.visible = false;
      this.ghostRadarPoint = null;
      this.ghostDeltaMs = null;
      return;
    }

    const pose = evaluateGhostReplay(this.ghostData.samples, this.raceElapsedMs, this.trackId);
    if (!pose) {
      this.ghostRig.root.visible = false;
      return;
    }
    this.ghostRig.root.visible = true;
    this.ghostRig.root.position.set(pose.x, pose.y, pose.z);
    this.ghostRig.root.rotation.order = 'YXZ';
    this.ghostRig.root.rotation.set(-pose.pitch, pose.yaw + pose.slipAngle, pose.bankAngle);
    this.ghostRadarPoint = {
      id: '__ghost__',
      isPlayer: false,
      x: pose.x,
      z: pose.z,
      color: this.ghostAccent,
    };
    if (player && !player.finished) {
      this.ghostDeltaMs = computeGhostDeltaMs(
        this.ghostData.samples,
        player.progressS,
        this.raceElapsedMs,
      );
    } else if (player && player.finished) {
      this.ghostDeltaMs = Math.round(player.finishTimeMs - this.ghostData.finishTimeMs);
    }
  }

  private maybeEmitTelemetry(dt: number): void {
    if (!this.mpRoom || this.mpRoom.status !== 'racing' || !this.mpCallbacks) return;
    this.telemetryThrottle += dt;
    if (this.telemetryThrottle < 0.05) return;
    this.telemetryThrottle = 0;

    const isHost = this.mpRoom.hostAccountId === this.mpSelfAccountId;
    const frames: KartTelemetryPacket[] = [];
    for (const slot of this.slots) {
      const r = slot.state;
      if (r.isRemote) continue;
      if (!r.isPlayer && !(isHost && r.id === 'ai_rival')) continue;
      frames.push({
        racerId: r.id,
        x: Math.round(r.x * 100) / 100,
        y: Math.round(r.y * 100) / 100,
        z: Math.round(r.z * 100) / 100,
        hopY: Math.round(r.hopY * 100) / 100,
        moveYaw: Math.round(r.moveYaw * 1000) / 1000,
        pitch: Math.round(r.pitch * 1000) / 1000,
        bankAngle: Math.round(r.bankAngle * 1000) / 1000,
        slipAngle: Math.round(r.slipAngle * 1000) / 1000,
        speed: Math.round(r.speed * 100) / 100,
        steerVisual: Math.round(r.steerVisual * 100) / 100,
        wheelSpin: Math.round(r.wheelSpin * 100) / 100,
        drifting: r.drifting,
        driftDir: r.driftDir,
        driftTier: r.driftTier,
        boostKind: this.getBoostKind(r),
        drafting: r.draftTimer > 0.25 || r.draftBoostTimer > 0,
        onCurb: r.onCurb,
        airborne: r.airborne,
        ghost: r.ghostTimer > 0,
        progressS: Math.round(r.progressS * 10) / 10,
        lateralD: Math.round(r.lateralD * 100) / 100,
        finished: r.finished,
        finishTimeMs: r.finishTimeMs,
      });
    }
    if (frames.length > 0) {
      this.mpCallbacks.onEmitTelemetry(frames);
    }
  }

  private handlePhysicsEvents(events: ReturnType<typeof stepKartWorld>): void {
    const player = this.getPlayerSlot()?.state;
    if (!player) return;

    const isHost = Boolean(this.mpRoom && this.mpRoom.hostAccountId === this.mpSelfAccountId);

    for (const ev of events) {
      if (ev.type === 'finish' && this.mpRoom && this.mpCallbacks) {
        if (ev.racerId === player.id) {
          this.mpCallbacks.onFinishReport({ finishTimeMs: ev.finishTimeMs });
        } else if (isHost && ev.racerId === 'ai_rival') {
          this.mpCallbacks.onFinishReport({ aiFinishTimeMs: ev.finishTimeMs });
        }
      }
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
        case 'air_launch':
          this.audio.playHop();
          this.pushCallout('🛫 腾空！按 Shift/Space 触发特技喷', 'cyan', 1.0);
          break;
        case 'air_trick':
          this.audio.playAirTrick();
          this.pushCallout('✨ 空中特技就绪！', 'gold', 0.9);
          break;
        case 'trick_land':
          this.audio.playTrickLand();
          this.boostShake = 0.24;
          this.pushCallout('🔥 完美落地 · 腾空特技喷！', 'gold', 1.45);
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
          if (this.recordedGhostSamples.length < 1450) {
            this.recordedGhostSamples.push(encodeGhostSample(ev.finishTimeMs, player));
          }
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
      slot.rig.root.position.set(r.x, r.y, r.z);
      slot.rig.root.rotation.order = 'YXZ';
      slot.rig.root.rotation.set(-r.pitch, visualYaw, r.bankAngle);

      const curbJoltY =
        !r.airborne && r.onCurb && Math.abs(r.speed) > 4 ? Math.sin(elapsed * 45) * 0.025 : 0;
      const rollRad = (r.drifting ? r.driftDir * 0.09 : r.steerVisual * 0.045) * Math.min(1, Math.abs(r.speed) / 24);
      const trickPitchRad =
        r.trickAnimTimer > 0 ? -Math.sin((r.trickAnimTimer / 0.58) * Math.PI) * 0.42 : 0;

      const boostKind: KartBoostKindShared = slot.remote
        ? slot.remote.boostKind
        : this.getBoostKind(r);
      const drafting = slot.remote
        ? slot.remote.drafting
        : r.draftTimer > 0.25 || r.draftBoostTimer > 0;

      slot.rig.setVisuals({
        steerVisual: r.steerVisual,
        wheelSpin: r.wheelSpin,
        hopY: r.hopY,
        rollRad,
        curbJoltY,
        braking: r.isPlayer && playerInput.brake && this.phase === 'running',
        boostKind,
        drafting,
        ghost: r.ghostTimer > 0,
        trickPitchRad,
        elapsed,
      });

      if (slot.vrm) {
        slot.vrm.updateKart(dt, {
          steer: r.steerVisual,
          driftDir: r.driftDir,
          boosting: boostKind !== 'none',
          celebrate: (r.finished && r.place === 1) || r.trickAnimTimer > 0,
        });
      }
    }
  }

  private emitDriftEffects(dt: number): void {
    for (const slot of this.slots) {
      const r = slot.state;
      if (!r.drifting || r.airborne || r.hopY > 0.02 || r.speed < 10) continue;

      const visualYaw = r.moveYaw + r.slipAngle;
      const f = fwdOf(visualYaw);
      const rt = rightOf(visualYaw);

      slot.skidAccum += dt;
      if (slot.skidAccum >= 0.038) {
        slot.skidAccum = 0;
        for (const side of [-0.62, 0.62]) {
          const wx = r.x - f.x * 0.68 + rt.x * side;
          const wz = r.z - f.z * 0.68 + rt.z * side;
          const wy = r.y - side * Math.sin(r.bankAngle);
          this.assets.stampSkidmark(wx, wy, wz, visualYaw, r.pitch, r.bankAngle);
        }
      }

      slot.sparkAccum += dt;
      if (slot.sparkAccum >= 0.032) {
        slot.sparkAccum = 0;
        for (const side of [-0.62, 0.62]) {
          const wx = r.x - f.x * 0.78 + rt.x * side;
          const wz = r.z - f.z * 0.78 + rt.z * side;
          const wy = r.y - side * Math.sin(r.bankAngle);
          const spray = 2.4 + Math.random() * 2.6;
          this.assets.emitDriftParticle(
            wx,
            wy + 0.12,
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
          r.y - smokeSide * Math.sin(r.bankAngle) + 0.16,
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
    const targetPosY =
      player.y + height + player.hopY * 0.45 - Math.sin(player.pitch) * backDist * 0.72;

    const lookX = player.x + f.x * lookAhead;
    const lookZ = player.z + f.z * lookAhead;
    const lookY =
      player.y + 0.95 + player.hopY * 0.35 + Math.sin(player.pitch) * lookAhead * 0.85;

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

    // 氮气/特技喷/加速高频轻震
    this.boostShake = Math.max(0, this.boostShake - dt * 0.85);
    const shakeAmp =
      (player.nitroTimer > 0 || player.trickBoostTimer > 0 ? 0.045 : 0) + this.boostShake * 0.08;
    const sx = shakeAmp > 0 ? Math.sin(elapsed * 65) * shakeAmp : 0;
    const sy = shakeAmp > 0 ? Math.cos(elapsed * 78) * shakeAmp * 0.6 : 0;

    // 过弯 + 高空侧倾弯道柔和随倾（正倾不倒置，刺激又不晕）
    const targetRoll =
      -player.bankAngle * 0.48 +
      (player.drifting ? -player.driftDir * 0.038 : -player.steerVisual * 0.015);
    this.camRoll += (targetRoll - this.camRoll) * Math.min(1, dt * 8);

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.up.set(Math.sin(this.camRoll), Math.cos(this.camRoll), 0);
    this.camera.lookAt(this.camTarget);

    // 动态 FOV（基准 54° -> 速度 63° -> 下坡超速/特技喷/氮气最高 78°）
    const speedRatio = Math.min(1.25, Math.max(0, player.speed / 35));
    let targetFov = 54 + speedRatio * 9;
    if (player.miniTurboTimer > 0 || player.padBoostTimer > 0 || player.draftBoostTimer > 0) {
      targetFov += 5;
    }
    if (player.trickBoostTimer > 0) {
      targetFov += 8;
    }
    if (player.nitroTimer > 0) {
      targetFov += 12;
    }
    targetFov = Math.min(78, targetFov);
    this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 7);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.08) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private buildStandings(): KartStandingRow[] {
    const lapLength = getKartLapLength(this.trackId);
    const rows = this.slots.map((slot) => {
      const r = slot.state;
      let finishTimeMs = r.finishTimeMs;
      if (!r.finished && this.phase === 'finished') {
        const remM = Math.max(12, lapLength - r.progressS);
        const estSpeed = Math.max(22, r.speed);
        finishTimeMs = Math.round(this.raceElapsedMs + (remM / estSpeed) * 1000);
      }
      return {
        id: r.id,
        name: r.name,
        isPlayer: r.isPlayer,
        isHuman: slot.isHuman,
        presetName: getKartPreset(r.presetId).name,
        place: r.place,
        finishTimeMs,
        progressS: r.progressS,
        finished: r.finished,
        dnf: slot.dnf,
      };
    });
    rows.sort((a, b) => {
      if (a.dnf && !b.dnf) return 1;
      if (!a.dnf && b.dnf) return -1;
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
      isHuman: row.isHuman,
      presetName: row.presetName,
      place: (idx + 1) as 1 | 2 | 3,
      finishTimeMs: row.finishTimeMs,
      finished: row.finished,
      dnf: row.dnf,
    }));
  }

  private emitHud(): void {
    const player = this.getPlayerSlot()?.state;
    if (!player) return;
    const lapLength = getKartLapLength(this.trackId);

    const radarPoints: KartRadarPoint[] = this.slots.map((slot) => ({
      id: slot.state.id,
      isPlayer: slot.state.isPlayer,
      x: slot.state.x,
      z: slot.state.z,
      color: slot.state.isPlayer
        ? '#facc15'
        : slot.isHuman
          ? '#34d399'
          : slot.state.aiProfile === 'rival'
            ? '#f43f5e'
            : '#38bdf8',
    }));
    if (this.ghostRadarPoint) {
      radarPoints.push(this.ghostRadarPoint);
    }

    const ghostActive = this.mpRoom === null && this.ghostData !== null;

    this.onHudUpdate({
      phase: this.phase,
      trackId: this.trackId,
      isMultiplayer: this.mpRoom !== null,
      countdownNum: this.lastCountdownStep,
      place: player.place,
      elapsedMs: Math.round(this.raceElapsedMs),
      finishTimeMs: player.finishTimeMs || Math.round(this.raceElapsedMs),
      progressRatio: Math.max(0, Math.min(1, player.progressS / lapLength)),
      streetName: player.streetName,
      altitudeM: Math.max(0, Math.round(player.y + player.hopY - KART_ROAD_Y)),
      speedKmh: Math.max(0, Math.round(player.speed * 3.6)),
      drifting: player.drifting,
      driftTier: player.driftTier,
      driftChargeRatio: Math.max(0, Math.min(1, player.driftCharge / 2.55)),
      airborne: player.airborne,
      canAirTrick: player.airborne && !player.trickDone && !player.finished,
      nitroCharges: player.nitroCharges,
      nitroGauge: Math.round(player.nitroGauge),
      nitroActive: player.nitroTimer > 0,
      wrongWay: player.wrongWayTimer > 0.6,
      callout: this.callout,
      ghostActive,
      ghostLabel: this.ghostLabel,
      ghostDeltaMs: ghostActive ? this.ghostDeltaMs : null,
      ghostFinishTimeMs: ghostActive && this.ghostData ? this.ghostData.finishTimeMs : null,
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
