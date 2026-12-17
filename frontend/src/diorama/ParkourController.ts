import * as THREE from 'three';
import type { Avatar3D } from '../engine/avatar3d.js';
import {
  VRM_PARKOUR_RUNNERS,
  VrmFigure,
  type VrmParkourPose,
  type VrmParkourRunnerId,
} from '../engine/vrmFigure.js';
import type { DioramaTimeOfDay, DioramaWeather } from './dioramaPalette.js';
import { ParkourAssets, type ParkourPowerupKind } from './parkourAssets.js';

type ParkourPhase = 'ready' | 'running' | 'paused' | 'gameover';
export type ParkourSkyMode = 'community' | 'cycle' | 'night' | 'dawn';
export type { ParkourPowerupKind, VrmParkourRunnerId };

interface ParkourCallout {
  id: number;
  text: string;
  tone: 'gold' | 'cyan' | 'emerald' | 'rose';
}

export interface ParkourHudSnapshot {
  phase: ParkourPhase;
  score: number;
  distanceM: number;
  coins: number;
  lap: number;
  streetName: string;
  speedKmh: number;
  speedRatio: number; // 0..1 for subtle HUD speed lines
  combo: number;
  maxCombo: number;
  nearMissCount: number;
  durationSec: number;
  stumbleWarn: boolean;
  skyMode: ParkourSkyMode;
  runnerId: VrmParkourRunnerId;
  magnetSec: number;
  boardSec: number;
  boostSec: number;
  callout: ParkourCallout | null;
  deathReason: string;
}

// =============================================================================
// 1. 2,046.5m GRAND PINWHEEL CIRCUIT — ALL 4 FULL 312m AVENUES + OUTER RING!
// =============================================================================
// 12-segment closed orthogonal loop with 6.5m circular fillets at every corner:
//   - Zero dead ends, zero 180° U-turns, zero retraced edges
//   - All 4 main avenues run their FULL 312m length (~299m pure straightaway!)
//   - Perimeter flowerbed boulevards at ±156m enclosed by red-brick garden walls (±164m)
// =============================================================================

const ROAD_Y = 0.06;
const CORNER_R = 6.5;
const LANE_OFFSETS = [-3.0, 0, 3.0] as const;

interface RouteWaypoint {
  x: number;
  z: number;
  streetName: string;
}

const PINWHEEL_WAYPOINTS: readonly RouteWaypoint[] = [
  { x: -156, z: -52, streetName: '北大街 · 万象汇 / IMAX 影城' }, // ① East 312m
  { x: 156, z: -52, streetName: '东外环 · 音乐厅花坛绿道' }, // ② North 104m
  { x: 156, z: -156, streetName: '北外环 · 川西红墙花坛' }, // ③ West 104m
  { x: 52, z: -156, streetName: '东大街 · 音乐厅 / 滨水公园' }, // ④ South 312m
  { x: 52, z: 156, streetName: '南外环 · 滨水湖畔花墙' }, // ⑤ East 104m
  { x: 156, z: 156, streetName: '东外环 · 烟火老街绿道' }, // ⑥ North 104m
  { x: 156, z: 52, streetName: '南大街 · 梧桐公寓 / 南巷洋房' }, // ⑦ West 312m
  { x: -156, z: 52, streetName: '西外环 · 书香红墙绿道' }, // ⑧ South 104m
  { x: -156, z: 156, streetName: '南外环 · 南巷花园大道' }, // ⑨ East 104m
  { x: -52, z: 156, streetName: '西大街 · 老火锅街 / 梧桐社区' }, // ⑩ North 312m
  { x: -52, z: -156, streetName: '北外环 · 银杏林荫红墙' }, // ⑪ West 104m
  { x: -156, z: -156, streetName: '西外环 · 梧桐西墙花道' }, // ⑫ South 104m -> back to ①
];

interface RouteSegment {
  kind: 'straight' | 'arc';
  sStart: number;
  length: number;
  streetName: string;
  // Straight params
  ax: number;
  az: number;
  tx: number;
  tz: number;
  // Arc params
  cx: number;
  cz: number;
  tinX: number;
  tinZ: number;
  toutX: number;
  toutZ: number;
  turnSign: number; // +1 right turn, -1 left turn
}

function buildFilletedCircuit(waypoints: readonly RouteWaypoint[], radius: number): {
  segments: RouteSegment[];
  totalLength: number;
} {
  const n = waypoints.length;
  const dirs = waypoints.map((p, i) => {
    const next = waypoints[(i + 1) % n];
    const dx = next.x - p.x;
    const dz = next.z - p.z;
    const len = Math.hypot(dx, dz);
    return { tx: dx / len, tz: dz / len, len };
  });

  const segments: RouteSegment[] = [];
  let cursor = 0;
  const arcLen = (Math.PI / 2) * radius;

  for (let i = 0; i < n; i++) {
    const p = waypoints[i];
    const next = waypoints[(i + 1) % n];
    const dIn = dirs[i];
    const dOut = dirs[(i + 1) % n];

    // Straight section trimmed by `radius` at both ends
    const straightLen = Math.max(1, dIn.len - 2 * radius);
    segments.push({
      kind: 'straight',
      sStart: cursor,
      length: straightLen,
      streetName: p.streetName,
      ax: p.x + dIn.tx * radius,
      az: p.z + dIn.tz * radius,
      tx: dIn.tx,
      tz: dIn.tz,
      cx: 0,
      cz: 0,
      tinX: 0,
      tinZ: 0,
      toutX: 0,
      toutZ: 0,
      turnSign: 0,
    });
    cursor += straightLen;

    // 90° smooth circular fillet at vertex `next`
    const cx = next.x - dIn.tx * radius + dOut.tx * radius;
    const cz = next.z - dIn.tz * radius + dOut.tz * radius;
    // Right normal of incoming edge = (-dIn.tz, dIn.tx)
    const rightDotOut = -dIn.tz * dOut.tx + dIn.tx * dOut.tz;
    segments.push({
      kind: 'arc',
      sStart: cursor,
      length: arcLen,
      streetName: next.streetName,
      ax: 0,
      az: 0,
      tx: 0,
      tz: 0,
      cx,
      cz,
      tinX: dIn.tx,
      tinZ: dIn.tz,
      toutX: dOut.tx,
      toutZ: dOut.tz,
      turnSign: rightDotOut >= 0 ? 1 : -1,
    });
    cursor += arcLen;
  }

  return { segments, totalLength: cursor };
}

const CIRCUIT = buildFilletedCircuit(PINWHEEL_WAYPOINTS, CORNER_R);
const PARKOUR_LAP_LENGTH_M = CIRCUIT.totalLength; // ~2,046.52m!
// Start on North Avenue west straight (x = -126, z = -52) staring down 280m+ of straight Chengdu street!
const START_S_OFFSET = 24;

interface TrackSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  yaw: number;
  curvature: number;
  streetName: string;
  inCorner: boolean;
}

function wrapS(s: number): number {
  const m = s % PARKOUR_LAP_LENGTH_M;
  return m < 0 ? m + PARKOUR_LAP_LENGTH_M : m;
}

function findSegment(sWrapped: number): RouteSegment {
  const segs = CIRCUIT.segments;
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid].sStart <= sWrapped) lo = mid;
    else hi = mid - 1;
  }
  return segs[lo];
}

function sampleTrack(rawS: number, laneOffset: number): TrackSample {
  const s = wrapS(rawS);
  const seg = findSegment(s);
  const local = s - seg.sStart;
  let cx = 0;
  let cz = 0;
  let tx = 0;
  let tz = 0;
  let curvature = 0;
  let inCorner = false;

  if (seg.kind === 'straight') {
    cx = seg.ax + seg.tx * local;
    cz = seg.az + seg.tz * local;
    tx = seg.tx;
    tz = seg.tz;
  } else {
    inCorner = true;
    const phi = (local / seg.length) * (Math.PI / 2);
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    cx = seg.cx + (-seg.toutX * cp + seg.tinX * sp) * CORNER_R;
    cz = seg.cz + (-seg.toutZ * cp + seg.tinZ * sp) * CORNER_R;
    tx = seg.tinX * cp + seg.toutX * sp;
    tz = seg.tinZ * cp + seg.toutZ * sp;
    curvature = seg.turnSign / CORNER_R;
  }

  const rx = -tz;
  const rz = tx;
  return {
    x: cx + rx * laneOffset,
    z: cz + rz * laneOffset,
    tx,
    tz,
    rx,
    rz,
    yaw: Math.atan2(tx, tz),
    curvature,
    streetName: seg.streetName,
    inCorner,
  };
}

function isNearCorner(rawS: number, padM = 9.5): boolean {
  const s = wrapS(rawS);
  const seg = findSegment(s);
  if (seg.kind === 'arc') return true;
  const local = s - seg.sStart;
  return local < padM || seg.length - local < padM;
}

// =============================================================================
// 2. TRACK ENTITIES
// =============================================================================

type ObstacleKind = 'barrier' | 'bikes' | 'overhead' | 'bus' | 'ramp';

interface TrackObstacle {
  id: number;
  kind: ObstacleKind;
  lane: number;
  s: number;
  length: number;
  halfW: number;
  minY: number;
  maxY: number;
  walkableRoof: boolean;
  oncomingSpeed: number;
  nearMissed: boolean;
  smashed: boolean;
  smashVel: THREE.Vector3 | null;
  smashSpin: THREE.Vector3 | null;
  mesh: THREE.Group;
}

interface TrackCoin {
  id: number;
  lane: number;
  laneOffset: number;
  s: number;
  y: number;
  collected: boolean;
  magnetizing: boolean;
  worldPos: THREE.Vector3;
  mesh: THREE.Mesh;
}

interface TrackPowerup {
  id: number;
  kind: ParkourPowerupKind;
  lane: number;
  s: number;
  y: number;
  collected: boolean;
  mesh: THREE.Group;
}

interface ParkourParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  ring: boolean;
}

// =============================================================================
// 3. MAIN 3D REAL-SCENE PARKOUR CONTROLLER (VRM HERO + 2046m CIRCUIT + SKY DOME)
// =============================================================================

interface ParkourControllerHooks {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  selfAvatar: Avatar3D;
  onHudUpdate: (hud: ParkourHudSnapshot) => void;
  onApplyAtmosphere: (time: DioramaTimeOfDay, weather: DioramaWeather) => void;
  getCommunityAtmosphere: () => { time: DioramaTimeOfDay; weather: DioramaWeather };
}

export class ParkourController {
  private readonly hooks: ParkourControllerHooks;
  private readonly root = new THREE.Group();
  private readonly assets = new ParkourAssets();
  private readonly skyDome: THREE.Mesh;
  private readonly hoverboard: THREE.Group;
  private readonly runnerLight: THREE.PointLight;

  // High-poly smooth 3D VRM runner (replaces blocky procedural fallback as soon as cloned!)
  private runnerId: VrmParkourRunnerId = 'shino';
  private vrmRunner: VrmFigure | null = null;
  private vrmLoadToken = 0;
  private disposed = false;

  private phase: ParkourPhase = 'ready';
  private skyMode: ParkourSkyMode = 'cycle';
  private activeCycleStage = -1;

  // Runner kinematics along 2,046.5m Grand Pinwheel circuit
  private runS = START_S_OFFSET;
  private startS = START_S_OFFSET;
  private speedMps = 15.0;
  private lane = 1;
  private prevLane = 1;
  private laneOffset = 0;
  private laneVel = 0;
  private y = 0;
  private vy = 0;
  private grounded = true;
  private jumpsUsed = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private queuedLaneDir = 0;
  private laneBufferTimer = 0;
  private flipTimer = 0;
  private readonly flipDuration = 0.44;
  private slideTimer = 0;
  private fastFalling = false;
  private squashY = 1.0;
  private squashVel = 0;
  private bankRad = 0;

  // Forgiveness & juice
  private stumbleTimer = 0;
  private stumbleWarnTimer = 0;
  private invulnTimer = 0;
  private hitStopTimer = 0;
  private camShake = 0;
  private camDipY = 0;
  private camDipVel = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camRoll = 0;
  private camSmoothY = 0;

  // Scoring & power-ups
  private score = 0;
  private coins = 0;
  private lap = 1;
  private combo = 1;
  private maxCombo = 1;
  private comboDecayTimer = 0;
  private nearMissCount = 0;
  private durationSec = 0;
  private magnetTimer = 0;
  private boardTimer = 0;
  private boostTimer = 0;
  private deathReason = '';
  private calloutSeq = 0;
  private callout: ParkourCallout | null = null;
  private calloutTimer = 0;

  // World entities
  private nextEntityId = 1;
  private spawnedUntilS = START_S_OFFSET + 28;
  private obstacles: TrackObstacle[] = [];
  private coinItems: TrackCoin[] = [];
  private powerups: TrackPowerup[] = [];
  private particles: ParkourParticle[] = [];

  private hudEmitAccum = 0;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchActive = false;

  constructor(hooks: ParkourControllerHooks) {
    this.hooks = hooks;
    this.root.name = 'parkour_track_root';
    this.hooks.scene.add(this.root);

    this.skyDome = this.assets.buildSkyDome();
    this.root.add(this.skyDome);

    this.hoverboard = this.assets.buildHoverboard();
    this.root.add(this.hoverboard);

    this.runnerLight = new THREE.PointLight('#fffbeb', 2.4, 20, 1.4);
    this.root.add(this.runnerLight);

    this.buildLaneGuideMarkers();
    this.loadVrmRunner(this.runnerId);
    this.resetToReady();
    this.bindInput();
  }

  setRunner(id: VrmParkourRunnerId): void {
    if (id === this.runnerId && this.vrmRunner) return;
    this.runnerId = id;
    this.loadVrmRunner(id);
    this.emitHud();
  }

  private loadVrmRunner(id: VrmParkourRunnerId): void {
    const spec = VRM_PARKOUR_RUNNERS.find((r) => r.id === id) ?? VRM_PARKOUR_RUNNERS[0];
    const token = ++this.vrmLoadToken;
    VrmFigure.load(spec.url, 1.72)
      .then((fig) => {
        if (this.disposed || token !== this.vrmLoadToken) {
          fig.dispose();
          return;
        }
        if (this.vrmRunner) {
          this.root.remove(this.vrmRunner.root);
          this.vrmRunner.dispose();
        }
        this.vrmRunner = fig;
        this.root.add(fig.root);
        // Hide the boxy procedural town avatar while smooth VRM hero is active!
        this.hooks.selfAvatar.root.visible = false;
        const pt = sampleTrack(this.runS, this.laneOffset);
        fig.root.position.set(pt.x, ROAD_Y + this.y, pt.z);
        fig.updateParkour(0.016, {
          mode: this.phase === 'running' ? 'run' : 'idle',
          speedRatio: 1,
          bankRad: 0,
          flipProgress: 0,
          squashY: 1,
          yawRad: pt.yaw,
        });
      })
      .catch(() => {
        // Fallback smoothly to existing selfAvatar if VRM unavailable
        this.hooks.selfAvatar.root.visible = true;
      });
  }

  private buildLaneGuideMarkers(): void {
    // Subtle instanced lane dashes along all 12 segments (single draw call!)
    const dashGeo = new THREE.PlaneGeometry(0.14, 2.2);
    dashGeo.rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    this.assets.geos.push(dashGeo);
    this.assets.mats.push(dashMat);

    const step = 8.0;
    const matrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    for (let s = 0; s < PARKOUR_LAP_LENGTH_M; s += step) {
      if (isNearCorner(s, 3.5)) continue;
      for (const dividerX of [-1.5, 1.5]) {
        const pt = sampleTrack(s, dividerX);
        dummy.position.set(pt.x, ROAD_Y + 0.02, pt.z);
        dummy.rotation.set(0, pt.yaw, 0);
        dummy.updateMatrix();
        matrices.push(dummy.matrix.clone());
      }
    }
    const inst = new THREE.InstancedMesh(dashGeo, dashMat, matrices.length);
    for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
    inst.instanceMatrix.needsUpdate = true;
    this.root.add(inst);
  }

  setSkyMode(mode: ParkourSkyMode): void {
    this.skyMode = mode;
    this.activeCycleStage = -1;
    this.syncSkyAtmosphere();
    this.emitHud();
  }

  private applySkyAndAtmo(time: DioramaTimeOfDay, weather: DioramaWeather): void {
    this.assets.setSkyDomeTime(time);
    this.hooks.onApplyAtmosphere(time, weather);
  }

  private syncSkyAtmosphere(): void {
    if (this.skyMode === 'community') {
      const base = this.hooks.getCommunityAtmosphere();
      this.applySkyAndAtmo(base.time, base.weather);
      return;
    }
    if (this.skyMode === 'night') {
      this.applySkyAndAtmo('night', 'clear');
      return;
    }
    if (this.skyMode === 'dawn') {
      this.applySkyAndAtmo('dawn', 'clear');
      return;
    }
    // Progressive Tour every 500m across the 2,046m Grand Pinwheel (Azure Day -> Golden Dusk -> Starry Neon Night -> Rainy Night!)
    const distM = Math.max(0, this.runS - this.startS);
    const stage = Math.floor(distM / 500) % 4;
    if (stage === this.activeCycleStage) return;
    this.activeCycleStage = stage;
    if (stage === 0) this.applySkyAndAtmo('day', 'clear');
    else if (stage === 1) this.applySkyAndAtmo('dusk', 'clear');
    else if (stage === 2) this.applySkyAndAtmo('night', 'clear');
    else this.applySkyAndAtmo('night', 'rain');
  }

  startRun(): void {
    this.resetTrackEntities();
    this.runS = START_S_OFFSET;
    this.startS = START_S_OFFSET;
    this.speedMps = 15.2;
    this.lane = 1;
    this.prevLane = 1;
    this.laneOffset = 0;
    this.laneVel = 0;
    this.y = 0;
    this.vy = 0;
    this.grounded = true;
    this.jumpsUsed = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.queuedLaneDir = 0;
    this.laneBufferTimer = 0;
    this.flipTimer = 0;
    this.slideTimer = 0;
    this.fastFalling = false;
    this.squashY = 1;
    this.squashVel = 0;
    this.bankRad = 0;
    this.stumbleTimer = 0;
    this.stumbleWarnTimer = 0;
    this.invulnTimer = 0;
    this.hitStopTimer = 0;
    this.camShake = 0;
    this.camDipY = 0;
    this.camDipVel = 0;
    this.camSmoothY = 0;
    this.score = 0;
    this.coins = 0;
    this.lap = 1;
    this.combo = 1;
    this.maxCombo = 1;
    this.comboDecayTimer = 0;
    this.nearMissCount = 0;
    this.durationSec = 0;
    this.magnetTimer = 0;
    this.boardTimer = 0;
    this.boostTimer = 0;
    this.deathReason = '';
    this.callout = null;
    this.calloutTimer = 0;
    this.spawnedUntilS = START_S_OFFSET + 28;
    this.phase = 'running';
    this.activeCycleStage = -1;
    this.syncSkyAtmosphere();
    this.ensureAheadSpawned();
    this.snapCameraAndAvatar();
    this.emitHud();
  }

  resetToReady(): void {
    this.resetTrackEntities();
    this.runS = START_S_OFFSET;
    this.startS = START_S_OFFSET;
    this.lane = 1;
    this.laneOffset = 0;
    this.y = 0;
    this.vy = 0;
    this.grounded = true;
    this.slideTimer = 0;
    this.flipTimer = 0;
    this.boardTimer = 0;
    this.magnetTimer = 0;
    this.boostTimer = 0;
    this.score = 0;
    this.coins = 0;
    this.lap = 1;
    this.combo = 1;
    this.maxCombo = 1;
    this.nearMissCount = 0;
    this.durationSec = 0;
    this.phase = 'ready';
    this.activeCycleStage = -1;
    this.syncSkyAtmosphere();
    this.spawnedUntilS = START_S_OFFSET + 24;
    this.ensureAheadSpawned();
    this.snapCameraAndAvatar();
    this.emitHud();
  }

  togglePause(): void {
    if (this.phase === 'running') {
      this.phase = 'paused';
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'running';
      this.emitHud();
    }
  }

  getHudSnapshot(): ParkourHudSnapshot {
    const sample = sampleTrack(this.runS, this.laneOffset);
    const distM = Math.max(0, Math.floor(this.runS - this.startS));
    const speedNorm = Math.max(0, Math.min(1, (this.speedMps - 15) / 14));
    return {
      phase: this.phase,
      score: Math.floor(this.score),
      distanceM: distM,
      coins: this.coins,
      lap: this.lap,
      streetName: sample.streetName,
      speedKmh: Math.round(this.speedMps * 3.6),
      speedRatio: this.boostTimer > 0 ? 1 : speedNorm,
      combo: this.combo,
      maxCombo: this.maxCombo,
      nearMissCount: this.nearMissCount,
      durationSec: Math.max(1, Math.round(this.durationSec)),
      stumbleWarn: this.stumbleWarnTimer > 0,
      skyMode: this.skyMode,
      runnerId: this.runnerId,
      magnetSec: Math.max(0, this.magnetTimer),
      boardSec: Math.max(0, this.boardTimer),
      boostSec: Math.max(0, this.boostTimer),
      callout: this.calloutTimer > 0 ? this.callout : null,
      deathReason: this.deathReason,
    };
  }

  private emitHud(): void {
    this.hooks.onHudUpdate(this.getHudSnapshot());
  }

  private pushCallout(text: string, tone: ParkourCallout['tone']): void {
    this.callout = { id: ++this.calloutSeq, text, tone };
    this.calloutTimer = 1.25;
  }

  // ── Input Handling ──
  private onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    const key = e.key.toLowerCase();
    if (key === 'p' || code === 'Escape') {
      if (this.phase === 'running' || this.phase === 'paused') {
        e.preventDefault();
        this.togglePause();
      }
      return;
    }
    if (this.phase === 'ready' && (code === 'Space' || code === 'Enter')) {
      e.preventDefault();
      this.startRun();
      return;
    }
    if (this.phase !== 'running') return;

    if (key === 'a' || code === 'ArrowLeft') {
      e.preventDefault();
      this.triggerLaneSwitch(-1);
    } else if (key === 'd' || code === 'ArrowRight') {
      e.preventDefault();
      this.triggerLaneSwitch(1);
    } else if (code === 'Space' || key === 'w' || code === 'ArrowUp') {
      e.preventDefault();
      if (!e.repeat) this.triggerJump();
    } else if (key === 's' || code === 'ArrowDown') {
      e.preventDefault();
      if (!e.repeat) this.triggerSlideOrSlam();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    const key = e.key.toLowerCase();
    if (code === 'Space' || key === 'w' || code === 'ArrowUp') {
      if (this.vy > 4.6) this.vy *= 0.62;
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'running') return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    this.touchActive = true;
    this.touchStartX = e.clientX;
    this.touchStartY = e.clientY;
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.touchActive || this.phase !== 'running') return;
    this.touchActive = false;
    const dx = e.clientX - this.touchStartX;
    const dy = e.clientY - this.touchStartY;
    if (Math.hypot(dx, dy) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) this.triggerLaneSwitch(dx > 0 ? 1 : -1);
    else if (dy < 0) this.triggerJump();
    else this.triggerSlideOrSlam();
  };

  private bindInput(): void {
    window.addEventListener('keydown', this.onKeyDown, { capture: true });
    window.addEventListener('keyup', this.onKeyUp, { capture: true });
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  private unbindInput(): void {
    window.removeEventListener('keydown', this.onKeyDown, { capture: true });
    window.removeEventListener('keyup', this.onKeyUp, { capture: true });
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
  }

  private triggerLaneSwitch(dir: -1 | 1): void {
    const next = Math.max(0, Math.min(2, this.lane + dir));
    if (next !== this.lane) {
      this.prevLane = this.lane;
      this.lane = next;
      this.queuedLaneDir = 0;
      this.laneBufferTimer = 0;
    } else {
      this.queuedLaneDir = dir;
      this.laneBufferTimer = 0.12;
    }
  }

  private triggerJump(): void {
    if (this.grounded || this.coyoteTimer > 0) {
      this.executePrimaryJump();
      return;
    }
    if (this.jumpsUsed < 2) {
      this.executeDoubleJump();
      return;
    }
    this.jumpBufferTimer = 0.12;
  }

  private executePrimaryJump(): void {
    this.grounded = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.slideTimer = 0;
    this.fastFalling = false;
    this.jumpsUsed = 1;
    this.vy = 11.7;
    this.squashY = 1.15;
    this.squashVel = 0;
    const pt = sampleTrack(this.runS, this.laneOffset);
    this.spawnDustBurst(pt.x, ROAD_Y + this.y + 0.08, pt.z, 7);
  }

  private executeDoubleJump(): void {
    this.grounded = false;
    this.slideTimer = 0;
    this.fastFalling = false;
    this.jumpsUsed = 2;
    this.vy = 10.6;
    this.flipTimer = this.flipDuration;
    this.squashY = 1.12;
    const pt = sampleTrack(this.runS, this.laneOffset);
    this.spawnRingPulse(pt.x, ROAD_Y + this.y + 0.12, pt.z, this.assets.goldSparkMat, 0.5, 2.2);
    this.spawnSparkBurst(pt.x, ROAD_Y + this.y + 0.15, pt.z, this.assets.goldSparkMat, 8);
  }

  private triggerSlideOrSlam(): void {
    if (!this.grounded) {
      this.fastFalling = true;
      this.flipTimer = 0;
      this.vy = Math.min(this.vy, -26.5);
      this.slideTimer = 0.68;
    } else {
      this.slideTimer = 0.68;
      this.squashY = 0.85;
      const pt = sampleTrack(this.runS, this.laneOffset);
      this.spawnDustBurst(pt.x, ROAD_Y + this.y + 0.06, pt.z, 5);
    }
  }

  // ===========================================================================
  // 4. PROCEDURAL FAIR WAVE GENERATOR (TUNED FOR 300m LONG STRAIGHTAWAYS!)
  // ===========================================================================

  private ensureAheadSpawned(): void {
    const horizonS = this.runS + 160;
    while (this.spawnedUntilS < horizonS) {
      if (isNearCorner(this.spawnedUntilS, 11)) {
        const cornerLane = Math.floor(Math.random() * 3);
        this.spawnCoinLine(cornerLane, this.spawnedUntilS, 5, 2.1, 0.85);
        this.spawnedUntilS += 14;
        continue;
      }

      const distFromStart = this.runS - this.startS;
      const difficulty = Math.min(1, distFromStart / 1800);
      const waveSpacing = 25 - difficulty * 4.5 + Math.random() * 5.5;
      const roll = Math.random();

      if (roll < 0.27) {
        // Pattern A: Curved Metallic Launch Ramp -> Chengdu K12 EV Bus Roof Sprint!
        const busLane = Math.floor(Math.random() * 3);
        const sideLane = (busLane + 1 + Math.floor(Math.random() * 2)) % 3;
        this.spawnObstacle('ramp', busLane, this.spawnedUntilS);
        this.spawnObstacle('bus', busLane, this.spawnedUntilS + 8.0, 0);
        const chainSecond = Math.random() < 0.5 + difficulty * 0.3;
        if (chainSecond) {
          this.spawnObstacle('bus', busLane, this.spawnedUntilS + 20.8, 0);
          this.spawnCoinLine(busLane, this.spawnedUntilS + 6.5, 9, 2.2, 3.65);
        } else {
          this.spawnCoinLine(busLane, this.spawnedUntilS + 4.5, 5, 2.1, 3.65);
        }
        for (let i = 0; i < 3; i++) {
          this.spawnCoin(busLane, this.spawnedUntilS - 1.8 + i * 1.9, 1.0 + i * 0.9);
        }
        this.spawnObstacle('barrier', sideLane, this.spawnedUntilS + 7.5);
        this.maybeSpawnPowerup(busLane, this.spawnedUntilS + (chainSecond ? 26.5 : 14.5), 3.75, 0.25);
        this.spawnedUntilS += chainSecond ? 33 : 24;
      } else if (roll < 0.51) {
        // Pattern B: Ornate Chengdu Lantern Arch (Slide Under!) + Barrier/Bike Jump Arc
        const slideLane = Math.floor(Math.random() * 3);
        const jumpLane = (slideLane + 1) % 3;
        this.spawnObstacle('overhead', slideLane, this.spawnedUntilS);
        this.spawnCoinLine(slideLane, this.spawnedUntilS - 3.0, 4, 2.0, 0.52);
        this.spawnObstacle(Math.random() < 0.5 ? 'barrier' : 'bikes', jumpLane, this.spawnedUntilS + 1.5);
        this.spawnJumpCoinArc(jumpLane, this.spawnedUntilS + 1.5);
        this.maybeSpawnPowerup((slideLane + 2) % 3, this.spawnedUntilS + 4, 1.05, 0.16);
        this.spawnedUntilS += waveSpacing;
      } else if (roll < 0.76) {
        // Pattern C: Bus Traffic (Oncoming buses after 280m!) + open slalom lane
        const openLane = Math.floor(Math.random() * 3);
        const oncoming = distFromStart > 280 ? 6.8 + difficulty * 4.8 : 0;
        for (let l = 0; l < 3; l++) {
          if (l === openLane) continue;
          if (l === (openLane + 1) % 3) {
            this.spawnObstacle('bus', l, this.spawnedUntilS + 4, oncoming);
          } else {
            this.spawnObstacle(Math.random() < 0.5 ? 'barrier' : 'overhead', l, this.spawnedUntilS);
          }
        }
        this.spawnCoinLine(openLane, this.spawnedUntilS - 2, 6, 2.1, 0.9);
        this.maybeSpawnPowerup(openLane, this.spawnedUntilS + 11.5, 1.1, 0.18);
        this.spawnedUntilS += waveSpacing + 5;
      } else {
        // Pattern D: Rhythm Combo (Jump Bikes -> Air Fast-Fall Slam -> Slide under Lantern Arch!)
        const laneA = Math.floor(Math.random() * 3);
        const laneB = (laneA + 1) % 3;
        this.spawnObstacle('bikes', laneA, this.spawnedUntilS);
        this.spawnJumpCoinArc(laneA, this.spawnedUntilS);
        this.spawnObstacle('overhead', laneA, this.spawnedUntilS + 11.5);
        this.spawnCoinLine(laneA, this.spawnedUntilS + 9.5, 3, 1.8, 0.52);
        this.spawnObstacle('barrier', laneB, this.spawnedUntilS + 5.5);
        this.spawnedUntilS += waveSpacing + 4;
      }
    }
  }

  private spawnObstacle(kind: ObstacleKind, lane: number, s: number, oncomingSpeed = 0): void {
    let mesh: THREE.Group;
    let length = 1.4;
    let halfW = 1.15;
    let minY = 0;
    let maxY = 1.02;
    let walkableRoof = false;

    if (kind === 'barrier') {
      mesh = this.assets.buildBarrier();
      length = 0.9;
      maxY = 1.02;
    } else if (kind === 'bikes') {
      mesh = this.assets.buildBikes();
      length = 1.45;
      maxY = 0.98;
    } else if (kind === 'overhead') {
      mesh = this.assets.buildOverheadGantry();
      length = 0.85;
      halfW = 1.22;
      minY = 1.12;
      maxY = 2.95;
    } else if (kind === 'ramp') {
      mesh = this.assets.buildRamp();
      length = 5.6;
      halfW = 1.18;
      maxY = 2.75;
      walkableRoof = true;
    } else {
      mesh = this.assets.buildBus(oncomingSpeed > 0);
      length = 10.4;
      halfW = 1.2;
      maxY = 2.75;
      walkableRoof = true;
    }

    const pt = sampleTrack(s, LANE_OFFSETS[lane]);
    mesh.position.set(pt.x, ROAD_Y, pt.z);
    mesh.rotation.y = pt.yaw;
    this.root.add(mesh);

    this.obstacles.push({
      id: this.nextEntityId++,
      kind,
      lane,
      s,
      length,
      halfW,
      minY,
      maxY,
      walkableRoof,
      oncomingSpeed,
      nearMissed: false,
      smashed: false,
      smashVel: null,
      smashSpin: null,
      mesh,
    });
  }

  private spawnCoin(lane: number, s: number, y: number): void {
    const laneOffset = LANE_OFFSETS[lane];
    const pt = sampleTrack(s, laneOffset);
    const mesh = this.assets.buildCoin();
    mesh.position.set(pt.x, ROAD_Y + y, pt.z);
    this.root.add(mesh);
    this.coinItems.push({
      id: this.nextEntityId++,
      lane,
      laneOffset,
      s,
      y,
      collected: false,
      magnetizing: false,
      worldPos: mesh.position.clone(),
      mesh,
    });
  }

  private spawnCoinLine(lane: number, startS: number, count: number, spacing: number, y: number): void {
    for (let i = 0; i < count; i++) {
      this.spawnCoin(lane, startS + i * spacing, y);
    }
  }

  private spawnJumpCoinArc(lane: number, centerS: number): void {
    const offsets = [-3.6, -1.8, 0, 1.8, 3.6];
    const heights = [1.1, 2.05, 2.48, 2.05, 1.1];
    for (let i = 0; i < offsets.length; i++) {
      this.spawnCoin(lane, centerS + offsets[i], heights[i]);
    }
  }

  private maybeSpawnPowerup(lane: number, s: number, y: number, chance: number): void {
    if (Math.random() > chance) return;
    const kinds: ParkourPowerupKind[] = ['magnet', 'board', 'boost'];
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    const mesh = this.assets.buildPowerup(kind);
    const pt = sampleTrack(s, LANE_OFFSETS[lane]);
    mesh.position.set(pt.x, ROAD_Y + y, pt.z);
    this.root.add(mesh);
    this.powerups.push({
      id: this.nextEntityId++,
      kind,
      lane,
      s,
      y,
      collected: false,
      mesh,
    });
  }

  // ===========================================================================
  // 5. VFX PARTICLES
  // ===========================================================================

  private spawnDustBurst(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.assets.particleSphereGeo, this.assets.dustMat);
      mesh.position.set(x + (Math.random() - 0.5) * 0.35, y, z + (Math.random() - 0.5) * 0.35);
      this.root.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const spd = 1.1 + Math.random() * 2.1;
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(a) * spd, 0.8 + Math.random() * 1.6, Math.sin(a) * spd),
        age: 0,
        life: 0.34 + Math.random() * 0.14,
        startScale: 0.75,
        endScale: 0.06,
        ring: false,
      });
    }
  }

  private spawnSparkBurst(x: number, y: number, z: number, mat: THREE.Material, count: number): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.assets.particleSphereGeo, mat);
      mesh.position.set(x, y, z);
      this.root.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 3.8;
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.5 + Math.random() * 3.5, Math.sin(a) * spd),
        age: 0,
        life: 0.36 + Math.random() * 0.18,
        startScale: 0.85,
        endScale: 0.04,
        ring: false,
      });
    }
  }

  private spawnRingPulse(
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    startScale: number,
    endScale: number,
  ): void {
    const mesh = new THREE.Mesh(this.assets.particleRingGeo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(startScale);
    this.root.add(mesh);
    this.particles.push({
      mesh,
      vel: new THREE.Vector3(0, 0.2, 0),
      age: 0,
      life: 0.36,
      startScale,
      endScale,
      ring: true,
    });
  }

  // ===========================================================================
  // 6. PER-FRAME UPDATE (60FPS KINEMATICS, COLLISIONS, VRM HERO, SKY & CAMERA)
  // ===========================================================================

  update(rawDt: number, elapsed: number): void {
    const dt = Math.min(0.05, rawDt);
    // Keep vivid sky dome centered on camera so clouds never clip and drift subtly
    this.skyDome.position.set(this.hooks.camera.position.x, 0, this.hooks.camera.position.z);
    this.skyDome.rotation.y = elapsed * 0.008;

    if (this.phase === 'ready') {
      this.updateReadyPreview(dt, elapsed);
      return;
    }
    if (this.phase === 'paused') return;

    if (this.calloutTimer > 0) this.calloutTimer = Math.max(0, this.calloutTimer - dt);
    this.updateParticles(dt);

    if (this.phase === 'gameover') {
      this.updateGameOverDrift(dt);
      return;
    }

    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      return;
    }

    this.durationSec += dt;
    if (this.stumbleTimer > 0) this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
    if (this.stumbleWarnTimer > 0) this.stumbleWarnTimer = Math.max(0, this.stumbleWarnTimer - dt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.magnetTimer > 0) this.magnetTimer = Math.max(0, this.magnetTimer - dt);
    if (this.boardTimer > 0) this.boardTimer = Math.max(0, this.boardTimer - dt);
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.flipTimer > 0) this.flipTimer = Math.max(0, this.flipTimer - dt);
    if (this.slideTimer > 0) this.slideTimer = Math.max(0, this.slideTimer - dt);
    if (this.coyoteTimer > 0) this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    if (this.jumpBufferTimer > 0) this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    if (this.laneBufferTimer > 0) {
      this.laneBufferTimer = Math.max(0, this.laneBufferTimer - dt);
      if (this.laneBufferTimer <= 0) this.queuedLaneDir = 0;
    }
    if (this.combo > 1) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) this.combo = 1;
    }

    // Progressive speed curve tuned for long 312m avenues (15.2 m/s -> 25.5 m/s, Boost -> 31 m/s)
    const distM = this.runS - this.startS;
    const baseTargetSpeed = Math.min(25.5, 15.2 + distM * 0.0042 + (this.lap - 1) * 1.4);
    const targetSpeed = this.boostTimer > 0 ? Math.max(30, baseTargetSpeed * 1.46) : baseTargetSpeed;
    this.speedMps += (targetSpeed - this.speedMps) * Math.min(1, dt * 6);

    const ds = this.speedMps * dt;
    this.runS += ds;
    const boostMul = this.boostTimer > 0 ? 2 : 1;
    this.score += ds * 2.2 * this.combo * boostMul;

    // Progressive sky atmosphere shift every 500m in 'cycle' mode
    if (this.skyMode === 'cycle') this.syncSkyAtmosphere();

    const newLap = Math.floor((this.runS - this.startS) / PARKOUR_LAP_LENGTH_M) + 1;
    if (newLap > this.lap) {
      this.lap = newLap;
      this.score += 600;
      this.pushCallout(`完成全城大环线！第 ${this.lap} 圈 +600`, 'emerald');
    }

    // Spring-damped snappy lane switching
    const targetOffset = LANE_OFFSETS[this.lane];
    const diffX = targetOffset - this.laneOffset;
    this.laneVel += (diffX * 225 - this.laneVel * 24) * dt;
    this.laneOffset += this.laneVel * dt;
    if (Math.abs(diffX) < 0.03 && Math.abs(this.laneVel) < 0.08) {
      this.laneOffset = targetOffset;
      this.laneVel = 0;
      if (this.queuedLaneDir !== 0 && this.laneBufferTimer > 0) {
        this.triggerLaneSwitch(this.queuedLaneDir as -1 | 1);
      }
    }

    const supportY = this.computeSupportFloorY();
    const wasGrounded = this.grounded;
    const prevY = this.y;
    if (!this.grounded) {
      let gravity = 28;
      if (this.fastFalling) gravity = 64;
      else if (Math.abs(this.vy) < 2.2) gravity = 18.2;
      else if (this.vy < 0) gravity = 43;
      this.vy -= gravity * dt;
      this.y += this.vy * dt;
    } else if (supportY > this.y + 0.02 && supportY - this.y <= 1.25) {
      this.y = supportY;
      this.vy = 0;
    } else if (supportY < this.y - 0.12) {
      this.grounded = false;
      this.coyoteTimer = 0.085;
      this.vy = 0;
    } else {
      this.y = supportY;
      this.vy = 0;
    }

    if (!this.grounded && this.vy <= 0 && prevY >= supportY - 0.35 && this.y <= supportY) {
      const impactSpeed = Math.abs(this.vy);
      this.y = supportY;
      this.vy = 0;
      this.grounded = true;
      this.jumpsUsed = 0;
      this.flipTimer = 0;

      const landingStrength = Math.min(1, impactSpeed / 22);
      this.squashY = 1 - 0.18 * landingStrength;
      this.camDipVel = -3.8 * landingStrength;
      const pt = sampleTrack(this.runS, this.laneOffset);
      if (this.fastFalling) {
        this.fastFalling = false;
        this.camShake = Math.max(this.camShake, 0.24);
        this.spawnRingPulse(pt.x, ROAD_Y + this.y + 0.08, pt.z, this.assets.cyanSparkMat, 0.4, 2.5);
        this.spawnDustBurst(pt.x, ROAD_Y + this.y + 0.08, pt.z, 10);
      } else if (!wasGrounded) {
        this.spawnDustBurst(pt.x, ROAD_Y + this.y + 0.06, pt.z, 6);
      }
      if (this.jumpBufferTimer > 0) this.executePrimaryJump();
    }

    const sqErr = 1.0 - this.squashY;
    this.squashVel += (sqErr * 185 - this.squashVel * 19) * dt;
    this.squashY += this.squashVel * dt;

    if (this.boostTimer > 0 && Math.random() < 0.72) {
      const pt = sampleTrack(this.runS - 0.4, this.laneOffset);
      this.spawnSparkBurst(pt.x, ROAD_Y + this.y + 0.45, pt.z, this.assets.fireSparkMat, 2);
    }

    this.ensureAheadSpawned();
    this.updateObstaclesAndCollisions(dt);
    this.updateCoinsAndPowerups(dt, elapsed);
    this.prunePassedEntities();
    this.syncAvatarAndCamera(dt, elapsed);

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.06) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private computeSupportFloorY(): number {
    let floorY = 0;
    for (const obs of this.obstacles) {
      if (obs.smashed || !obs.walkableRoof) continue;
      const obsX = LANE_OFFSETS[obs.lane];
      if (Math.abs(this.laneOffset - obsX) > obs.halfW + 0.24) continue;
      const halfL = obs.length / 2;
      const relS = this.runS - obs.s;
      if (relS < -halfL - 0.35 || relS > halfL + 0.35) continue;

      if (obs.kind === 'ramp') {
        const u = Math.max(0, Math.min(1, (relS + halfL) / obs.length));
        const omt = 1 - u;
        // Exact match with the concave Bezier deck curve of the sculpted ramp!
        const rampH = omt * omt * 0.06 + 2 * omt * u * (obs.maxY * 0.42) + u * u * obs.maxY;
        if (this.y >= rampH - 1.15) floorY = Math.max(floorY, rampH);
      } else if (obs.kind === 'bus') {
        if (this.y >= obs.maxY - 0.65) floorY = Math.max(floorY, obs.maxY);
      }
    }
    return floorY;
  }

  private updateObstaclesAndCollisions(dt: number): void {
    const runnerMinY = this.y;
    const runnerMaxY = this.y + (this.slideTimer > 0 && this.grounded ? 0.72 : 1.62);

    for (const obs of this.obstacles) {
      if (obs.smashed && obs.smashVel && obs.smashSpin) {
        obs.mesh.position.addScaledVector(obs.smashVel, dt);
        obs.smashVel.y -= 28 * dt;
        obs.mesh.rotation.x += obs.smashSpin.x * dt;
        obs.mesh.rotation.y += obs.smashSpin.y * dt;
        obs.mesh.rotation.z += obs.smashSpin.z * dt;
        continue;
      }

      if (obs.oncomingSpeed > 0 && obs.s - this.runS < 130) {
        obs.s -= obs.oncomingSpeed * dt;
        const pt = sampleTrack(obs.s, LANE_OFFSETS[obs.lane]);
        obs.mesh.position.set(pt.x, ROAD_Y, pt.z);
        obs.mesh.rotation.y = pt.yaw;
      }

      if (obs.kind === 'ramp') continue;

      const obsX = LANE_OFFSETS[obs.lane];
      const dx = Math.abs(this.laneOffset - obsX);
      const halfL = obs.length / 2;
      const relS = this.runS - obs.s;

      if (!obs.nearMissed && relS > halfL * 0.35 && relS < halfL + 1.8) {
        const sideSkim = dx > obs.halfW + 0.15 && dx < obs.halfW + 1.15 && runnerMinY < obs.maxY;
        const vaultSkim =
          dx <= obs.halfW &&
          ((obs.kind !== 'overhead' && runnerMinY >= obs.maxY - 0.05 && runnerMinY <= obs.maxY + 0.75) ||
            (obs.kind === 'overhead' && this.slideTimer > 0 && runnerMaxY < obs.minY));
        if (sideSkim || vaultSkim) {
          obs.nearMissed = true;
          this.nearMissCount += 1;
          this.combo = Math.min(5, this.combo + 1);
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          this.comboDecayTimer = 4.2;
          const bonus = 50 * this.combo;
          this.score += bonus;
          this.hitStopTimer = 0.028;
          this.pushCallout(
            obs.kind === 'overhead' ? `极限滑铲 +${bonus}` : `险避 ×${this.combo} +${bonus}`,
            'cyan',
          );
          const pt = sampleTrack(this.runS, this.laneOffset);
          this.spawnSparkBurst(pt.x, ROAD_Y + this.y + 0.9, pt.z, this.assets.cyanSparkMat, 7);
        }
      }

      if (Math.abs(relS) > halfL + 0.32) continue;
      if (dx > obs.halfW + 0.22) continue;
      if (runnerMinY >= obs.maxY - 0.22) continue;
      if (runnerMaxY <= obs.minY) continue;

      if (this.boostTimer > 0 || this.invulnTimer > 0) {
        this.smashObstacle(obs);
        continue;
      }
      if (this.boardTimer > 0) {
        this.boardTimer = 0;
        this.invulnTimer = 1.25;
        this.camShake = 0.45;
        this.hitStopTimer = 0.045;
        this.smashObstacle(obs);
        this.pushCallout('竹编滑板抵挡撞击！', 'emerald');
        continue;
      }

      const isSideGraze =
        Math.abs(this.laneVel) > 2.2 && relS > -halfL + 0.45 && this.lane !== this.prevLane;
      if (isSideGraze && this.stumbleWarnTimer <= 0) {
        this.lane = this.prevLane;
        this.laneVel = 0;
        this.stumbleTimer = 0.42;
        this.stumbleWarnTimer = 3.2;
        this.invulnTimer = 0.45;
        this.camShake = 0.36;
        this.combo = 1;
        this.pushCallout('擦碰踉跄！注意躲避', 'rose');
        const pt = sampleTrack(this.runS, this.laneOffset);
        this.spawnSparkBurst(pt.x, ROAD_Y + this.y + 0.85, pt.z, this.assets.fireSparkMat, 10);
        continue;
      }

      const reasonMap: Record<ObstacleKind, string> = {
        barrier: '迎面撞上了市政施工路障',
        bikes: '被成排共享单车绊倒了',
        overhead: '没有滑铲钻过花灯限高牌坊',
        bus: '正面撞上了成都新能源公交车',
        ramp: '撞击了跳板',
      };
      this.triggerGameOver(reasonMap[obs.kind]);
      return;
    }
  }

  private smashObstacle(obs: TrackObstacle): void {
    obs.smashed = true;
    const pt = sampleTrack(obs.s, LANE_OFFSETS[obs.lane]);
    obs.smashVel = new THREE.Vector3(
      pt.tx * 22 + (Math.random() - 0.5) * 14,
      10 + Math.random() * 6,
      pt.tz * 22 + (Math.random() - 0.5) * 14,
    );
    obs.smashSpin = new THREE.Vector3(
      (Math.random() - 0.5) * 9,
      (Math.random() - 0.5) * 9,
      (Math.random() - 0.5) * 9,
    );
    this.score += 80;
    this.spawnSparkBurst(
      obs.mesh.position.x,
      obs.mesh.position.y + 1.1,
      obs.mesh.position.z,
      this.assets.goldSparkMat,
      12,
    );
  }

  private updateCoinsAndPowerups(dt: number, elapsed: number): void {
    const runnerPt = sampleTrack(this.runS, this.laneOffset);
    const runnerCenter = new THREE.Vector3(runnerPt.x, ROAD_Y + this.y + 0.9, runnerPt.z);

    for (const c of this.coinItems) {
      if (c.collected) continue;
      c.mesh.rotation.y = elapsed * 3.8 + c.id * 0.4;

      if (this.magnetTimer > 0 && Math.abs(c.s - this.runS) < 18) c.magnetizing = true;
      if (c.magnetizing) {
        c.worldPos.lerp(runnerCenter, Math.min(1, dt * 15));
        c.mesh.position.copy(c.worldPos);
      } else {
        c.mesh.position.y = ROAD_Y + c.y + Math.sin(elapsed * 4.5 + c.id) * 0.11;
      }

      if (c.mesh.position.distanceTo(runnerCenter) < (c.magnetizing ? 1.25 : 1.18)) {
        c.collected = true;
        c.mesh.visible = false;
        this.coins += 1;
        this.score += 15 * this.combo * (this.boostTimer > 0 ? 2 : 1);
        this.spawnSparkBurst(c.mesh.position.x, c.mesh.position.y, c.mesh.position.z, this.assets.goldSparkMat, 4);
      }
    }

    for (const p of this.powerups) {
      if (p.collected) continue;
      p.mesh.rotation.y = elapsed * 2.4 + p.id;
      p.mesh.position.y = ROAD_Y + p.y + Math.sin(elapsed * 3.4 + p.id) * 0.18;
      if (p.mesh.position.distanceTo(runnerCenter) < 1.45) {
        p.collected = true;
        p.mesh.visible = false;
        this.activatePowerup(p.kind);
        this.spawnRingPulse(p.mesh.position.x, p.mesh.position.y, p.mesh.position.z, this.assets.cyanSparkMat, 0.4, 2.4);
      }
    }
  }

  private activatePowerup(kind: ParkourPowerupKind): void {
    if (kind === 'magnet') {
      this.magnetTimer = 8.5;
      this.pushCallout('🧲 熊猫磁铁 · 全道吸金 8 秒', 'cyan');
    } else if (kind === 'board') {
      this.boardTimer = 12;
      this.pushCallout('🛡️ 竹编滑板 · 护盾冲浪 12 秒', 'emerald');
    } else {
      this.boostTimer = 5.0;
      this.invulnTimer = Math.max(this.invulnTimer, 5.4);
      this.camShake = 0.25;
      this.pushCallout('🔥 红油冲刺 · 无敌双倍狂飙！', 'rose');
    }
    this.emitHud();
  }

  private triggerGameOver(reason: string): void {
    this.phase = 'gameover';
    this.deathReason = reason;
    this.camShake = 0.55;
    const pt = sampleTrack(this.runS, this.laneOffset);
    this.spawnSparkBurst(pt.x, ROAD_Y + this.y + 0.9, pt.z, this.assets.fireSparkMat, 16);
    this.emitHud();
  }

  private prunePassedEntities(): void {
    const cutoffS = this.runS - 18;
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      if (o.s < cutoffS || (o.smashed && o.mesh.position.y < -8)) {
        this.root.remove(o.mesh);
        this.obstacles.splice(i, 1);
      }
    }
    for (let i = this.coinItems.length - 1; i >= 0; i--) {
      const c = this.coinItems[i];
      if (c.collected || c.s < cutoffS) {
        this.root.remove(c.mesh);
        this.coinItems.splice(i, 1);
      }
    }
    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const p = this.powerups[i];
      if (p.collected || p.s < cutoffS) {
        this.root.remove(p.mesh);
        this.powerups.splice(i, 1);
      }
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.root.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      const t = p.age / p.life;
      p.mesh.position.addScaledVector(p.vel, dt);
      if (!p.ring) p.vel.y -= 7.5 * dt;
      p.mesh.scale.setScalar(p.startScale + (p.endScale - p.startScale) * t);
    }
  }

  // ===========================================================================
  // 7. VRM HERO POSE & CINEMATIC BEHIND-THE-BACK CHASE CAMERA
  // ===========================================================================

  private applyRunnerPose(dt: number, x: number, y: number, z: number, pose: VrmParkourPose): void {
    // Keep selfAvatar position synced for sun shadow tracking even when hidden behind VRM hero!
    this.hooks.selfAvatar.root.position.set(x, y, z);
    if (this.vrmRunner) {
      this.hooks.selfAvatar.root.visible = false;
      this.vrmRunner.root.position.set(x, y, z);
      this.vrmRunner.updateParkour(dt, pose);
    } else {
      this.hooks.selfAvatar.root.visible = true;
      this.hooks.selfAvatar.setParkourPose(pose);
      this.hooks.selfAvatar.update(dt, pose.mode !== 'idle', true);
    }
  }

  private syncAvatarAndCamera(dt: number, elapsed: number): void {
    const pt = sampleTrack(this.runS, this.laneOffset);
    const boardLift = this.boardTimer > 0 ? 0.16 : 0;
    this.runnerLight.position.set(pt.x + pt.tx * 2.2, ROAD_Y + this.y + 3.4, pt.z + pt.tz * 2.2);

    this.hoverboard.visible = this.boardTimer > 0;
    if (this.boardTimer > 0) {
      this.hoverboard.position.set(pt.x, ROAD_Y + this.y + 0.1 + Math.sin(elapsed * 12) * 0.03, pt.z);
      this.hoverboard.rotation.y = pt.yaw;
      this.hoverboard.rotation.z = -this.bankRad * 1.1;
    }

    const targetBank = Math.max(
      -0.34,
      Math.min(0.34, this.laneVel * 0.022 + pt.curvature * this.speedMps * 0.055),
    );
    this.bankRad += (targetBank - this.bankRad) * Math.min(1, dt * 14);

    let mode: VrmParkourPose['mode'] = 'run';
    let flipProgress = 0;
    if (this.stumbleTimer > 0) mode = 'stumble';
    else if (this.flipTimer > 0) {
      mode = 'flip';
      flipProgress = 1 - this.flipTimer / this.flipDuration;
    } else if (!this.grounded) mode = this.vy > 0.4 ? 'jump' : 'fall';
    else if (this.slideTimer > 0) mode = 'slide';
    else if (this.boardTimer > 0) mode = 'surf';

    this.applyRunnerPose(dt, pt.x, ROAD_Y + this.y + boardLift, pt.z, {
      mode,
      speedRatio: Math.max(0.8, this.speedMps / 15),
      bankRad: this.bankRad,
      flipProgress,
      squashY: this.squashY,
      yawRad: pt.yaw,
    });

    this.camDipVel += (-this.camDipY * 95 - this.camDipVel * 14) * dt;
    this.camDipY += this.camDipVel * dt;
    this.camShake = Math.max(0, this.camShake - dt * 1.9);

    const followDist = this.boostTimer > 0 ? 7.4 : 6.4;
    const camAnchor = sampleTrack(this.runS - followDist, this.laneOffset * 0.62);
    const lookAhead = sampleTrack(this.runS + 15, this.laneOffset * 0.45);

    this.camSmoothY += (this.y * 0.62 - this.camSmoothY) * Math.min(1, dt * 9.5);
    const shakeX = this.camShake > 0 ? (Math.random() - 0.5) * this.camShake * 0.45 : 0;
    const shakeY = this.camShake > 0 ? (Math.random() - 0.5) * this.camShake * 0.45 : 0;

    const desiredPos = new THREE.Vector3(
      camAnchor.x + shakeX,
      ROAD_Y + 3.2 + this.camSmoothY + this.camDipY + shakeY,
      camAnchor.z,
    );
    const desiredLook = new THREE.Vector3(
      lookAhead.x,
      ROAD_Y + 1.35 + this.camSmoothY * 0.85,
      lookAhead.z,
    );

    this.camPos.lerp(desiredPos, Math.min(1, dt * 11.5));
    this.camLook.lerp(desiredLook, Math.min(1, dt * 14));

    const desiredFov =
      this.boostTimer > 0 ? 67 : 54 + Math.min(10, Math.max(0, (this.speedMps - 15) * 0.95));
    if (Math.abs(this.hooks.camera.fov - desiredFov) > 0.05) {
      this.hooks.camera.fov += (desiredFov - this.hooks.camera.fov) * Math.min(1, dt * 6);
      this.hooks.camera.updateProjectionMatrix();
    }

    const targetRoll = -this.bankRad * 0.24;
    this.camRoll += (targetRoll - this.camRoll) * Math.min(1, dt * 9);
    const fwd = desiredLook.clone().sub(this.camPos).normalize();
    const up = new THREE.Vector3(0, 1, 0).applyAxisAngle(fwd, this.camRoll);
    this.hooks.camera.up.copy(up);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(this.camLook);
  }

  private updateReadyPreview(dt: number, elapsed: number): void {
    const pt = sampleTrack(this.runS, 0);
    this.runnerLight.position.set(pt.x + pt.tx * 2.0, ROAD_Y + 3.4, pt.z + pt.tz * 2.0);
    this.applyRunnerPose(dt, pt.x, ROAD_Y, pt.z, {
      mode: 'idle',
      speedRatio: 0,
      bankRad: 0,
      flipProgress: 0,
      squashY: 1,
      yawRad: pt.yaw,
    });

    // Frame hero clearly in mid-screen right above the compact Ready dock!
    const sway = Math.sin(elapsed * 0.65) * 0.8;
    const camAnchor = sampleTrack(this.runS - 5.1, sway);
    const lookAhead = sampleTrack(this.runS + 14, 0);
    this.camPos.lerp(new THREE.Vector3(camAnchor.x, ROAD_Y + 2.55, camAnchor.z), Math.min(1, dt * 6));
    this.camLook.lerp(new THREE.Vector3(lookAhead.x, ROAD_Y + 0.9, lookAhead.z), Math.min(1, dt * 6));
    this.hooks.camera.up.set(0, 1, 0);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(this.camLook);

    for (const c of this.coinItems) {
      c.mesh.rotation.y = elapsed * 3.2 + c.id * 0.4;
      c.mesh.position.y = ROAD_Y + c.y + Math.sin(elapsed * 4 + c.id) * 0.1;
    }
  }

  private updateGameOverDrift(dt: number): void {
    this.camShake = Math.max(0, this.camShake - dt * 1.4);
    const pt = sampleTrack(this.runS, this.laneOffset);
    this.applyRunnerPose(dt, pt.x, ROAD_Y + this.y, pt.z, {
      mode: 'stumble',
      speedRatio: 0,
      bankRad: 0,
      flipProgress: 0,
      squashY: 1,
      yawRad: pt.yaw,
    });
    const camAnchor = sampleTrack(this.runS - 7.6, this.laneOffset * 0.5);
    this.camPos.lerp(
      new THREE.Vector3(
        camAnchor.x + (Math.random() - 0.5) * this.camShake * 0.35,
        ROAD_Y + 4.2,
        camAnchor.z,
      ),
      Math.min(1, dt * 4),
    );
    this.hooks.camera.up.set(0, 1, 0);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(pt.x, ROAD_Y + 1.2, pt.z);
  }

  private snapCameraAndAvatar(): void {
    const pt = sampleTrack(this.runS, this.laneOffset);
    this.hooks.selfAvatar.root.position.set(pt.x, ROAD_Y + this.y, pt.z);
    if (this.vrmRunner) this.vrmRunner.root.position.set(pt.x, ROAD_Y + this.y, pt.z);
    const camAnchor = sampleTrack(this.runS - 5.9, this.laneOffset * 0.6);
    const lookAhead = sampleTrack(this.runS + 16, 0);
    this.camPos.set(camAnchor.x, ROAD_Y + 3.15, camAnchor.z);
    this.camLook.set(lookAhead.x, ROAD_Y + 1.55, lookAhead.z);
    this.hooks.camera.fov = 54;
    this.hooks.camera.near = 0.25;
    this.hooks.camera.updateProjectionMatrix();
    this.hooks.camera.up.set(0, 1, 0);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(this.camLook);
  }

  private resetTrackEntities(): void {
    for (const o of this.obstacles) this.root.remove(o.mesh);
    for (const c of this.coinItems) this.root.remove(c.mesh);
    for (const p of this.powerups) this.root.remove(p.mesh);
    for (const pt of this.particles) this.root.remove(pt.mesh);
    this.obstacles = [];
    this.coinItems = [];
    this.powerups = [];
    this.particles = [];
    this.hoverboard.visible = false;
  }

  dispose(): void {
    this.disposed = true;
    this.unbindInput();
    this.resetTrackEntities();
    if (this.vrmRunner) {
      this.root.remove(this.vrmRunner.root);
      this.vrmRunner.dispose();
      this.vrmRunner = null;
    }
    this.root.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    this.hooks.scene.remove(this.root);
    this.assets.dispose();
    this.hooks.selfAvatar.root.visible = true;
    this.hooks.selfAvatar.setParkourPose(null);
    this.hooks.camera.up.set(0, 1, 0);
  }
}
