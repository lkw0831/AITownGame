import * as THREE from 'three';
import { dioramaColliderAabb, dioramaCollidersOfKind } from '@aitown/shared';
import type { DioramaTimeOfDay, DioramaWeather } from './dioramaPalette.js';
import {
  DroneAssets,
  DroneRibbonTrail,
  type CinewhoopDroneHandle,
  type GhostDroneMeshHandle,
  type GhostDroneTier,
} from './droneAssets.js';

export type DroneMode = 'ring_rush' | 'dogfight';
export type DroneCourseId = 'fat8' | 'grand_circle';
type DronePhase = 'ready' | 'running' | 'paused' | 'gameover';
export type DroneSkyPreset = 'day' | 'dusk' | 'night' | 'rain';
type DroneCameraView = 'third' | 'fpv';

interface DroneCallout {
  id: number;
  text: string;
  tone: 'cyan' | 'gold' | 'emerald' | 'rose';
}

export interface DroneScreenMarker {
  x: number;
  y: number;
  onScreen: boolean;
  edgeAngleDeg: number;
  altDeltaM: number;
}

export interface DogfightEnemyMarker {
  id: number;
  name: string;
  tier: GhostDroneTier;
  hpPct: number; // 0..100
  distM: number;
  locked: boolean;
  locking: boolean;
  screen: DroneScreenMarker;
}

export interface DroneHudSnapshot {
  mode: DroneMode;
  course: DroneCourseId;
  phase: DronePhase;
  skyPreset: DroneSkyPreset;
  cameraView: DroneCameraView;
  pointerLocked: boolean;
  score: number;
  timeLeftSec: number;
  durationSec: number;
  speedKmh: number;
  speedRatio: number; // 0..1
  altitudeM: number;
  pitchDeg: number;
  rollDeg: number;
  turboPct: number; // 0..100
  hull: number; // 0..3
  maxHull: number;
  combo: number;
  maxCombo: number;
  // Mode 1: Endless Ring Rush
  lap: number;
  ringsPassed: number;
  bullseyeCount: number;
  ringIndexInLap: number;
  totalRingsPerLap: number;
  targetName: string;
  targetDistM: number;
  targetBearingDeg: number;
  targetScreen: DroneScreenMarker;
  // Mode 2: Sky Dogfight
  wave: number;
  kills: number;
  radarLockPct: number; // 0..100
  radarLocked: boolean;
  missileCooldownSec: number;
  slipstreamActive: boolean;
  enemies: DogfightEnemyMarker[];
  // Live feedback
  proximityLabel: string;
  boundaryWarn: boolean;
  callout: DroneCallout | null;
  endReason: string;
}

// =============================================================================
// 1. VERIFIED ZERO-COLLISION 3D CHENGDU AERIAL COURSES
// =============================================================================

interface RingWaypoint {
  x: number;
  y: number;
  z: number;
  label: string;
}

function buildFat8Course(): RingWaypoint[] {
  const rings: RingWaypoint[] = [];
  for (let i = 0; i < 12; i++) {
    const a = Math.PI / 2 + (i / 12) * Math.PI * 2;
    const x = +(68 * Math.cos(a)).toFixed(1);
    const z = +(-68 + 68 * Math.sin(a)).toFixed(1);
    const y = +(34 - 12 * Math.sin(a)).toFixed(1);
    const label =
      i === 0
        ? 'B5 中心起飞门'
        : i <= 3
          ? '北环西翼 · 缓升'
          : i <= 7
            ? '北环云端 · 俯瞰全城'
            : '北环东翼 · 回切中心';
    rings.push({ x, y, z, label });
  }
  for (let i = 0; i < 12; i++) {
    const a = -Math.PI / 2 - (i / 12) * Math.PI * 2;
    const x = +(68 * Math.cos(a)).toFixed(1);
    const z = +(68 + 68 * Math.sin(a)).toFixed(1);
    const y = +(26 + 8 * Math.sin(a) - 6 * Math.cos(a)).toFixed(1);
    const label =
      i === 0
        ? 'B5 中心切入南环'
        : i <= 3
          ? '南环西翼 · B8 双子塔'
          : i <= 7
            ? '南环低空 · B9 滨水大湖'
            : '南环东翼 · 冲刺归位';
    rings.push({ x, y, z, label });
  }
  return rings;
}

function buildGrandCircleCourse(): RingWaypoint[] {
  const rings: RingWaypoint[] = [];
  for (let i = 0; i < 24; i++) {
    const a = Math.PI / 2 - (i / 24) * Math.PI * 2;
    const x = +(126 * Math.cos(a)).toFixed(1);
    const z = +(126 * Math.sin(a)).toFixed(1);
    const y = +(31 - 17 * Math.cos(a - Math.PI / 4)).toFixed(1);
    const label =
      i < 4
        ? '东南低空 · B9 滨水大湖'
        : i < 10
          ? '东翼缓升 · 火锅街与音乐厅'
          : i < 16
            ? '北翼云端 · 48m 全城俯瞰'
            : '西翼滑降 · B1 写字楼与南巷';
    rings.push({ x, y, z, label });
  }
  return rings;
}

const DRONE_COURSES: Record<DroneCourseId, readonly RingWaypoint[]> = {
  fat8: buildFat8Course(),
  grand_circle: buildGrandCircleCourse(),
};

/**
 * Smooth continuous 3D zero-collision skyway paths for Neon Ghost Drones (ADR 0021).
 * Guaranteed well above/clear of all 37 building AABBs across the 332x332m city!
 */
function sampleGhostSkyway(pathKind: number, u: number, out: THREE.Vector3): void {
  const t = ((u % 1) + 1) % 1;
  if (pathKind === 0) {
    // Smooth Grand Circle (R=116m, 22m..48m)
    const a = t * Math.PI * 2;
    out.set(116 * Math.cos(a), 35 - 13 * Math.cos(a - Math.PI / 4), 116 * Math.sin(a));
  } else if (pathKind === 1) {
    // Smooth Fat-8 Double Circle (R=68m, 22m..48m)
    if (t < 0.5) {
      const a = Math.PI / 2 + t * 2 * Math.PI * 2;
      out.set(68 * Math.cos(a), 36 - 12 * Math.sin(a), -68 + 68 * Math.sin(a));
    } else {
      const a = -Math.PI / 2 - (t - 0.5) * 2 * Math.PI * 2;
      out.set(68 * Math.cos(a), 30 + 8 * Math.sin(a) - 5 * Math.cos(a), 68 + 68 * Math.sin(a));
    }
  } else {
    // High-Skyline Counter-Clockwise Sweep (R=94m, 30m..54m)
    const a = -t * Math.PI * 2;
    out.set(94 * Math.cos(a), 42 + 12 * Math.sin(a), 94 * Math.sin(a));
  }
}

interface BuildingBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxY: number;
}

interface TreeCyl {
  x: number;
  z: number;
  r: number;
  maxY: number;
}

interface GhostDroneUnit {
  id: number;
  name: string;
  tier: GhostDroneTier;
  hp: number;
  maxHp: number;
  pathKind: number;
  pathU: number;
  baseSpeed: number;
  weaveAmp: number;
  weavePhase: number;
  startleTimer: number;
  startledOnce: boolean;
  mineCooldown: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh: GhostDroneMeshHandle;
  leftTrail: DroneRibbonTrail;
  rightTrail: DroneRibbonTrail;
}

interface ActiveMissile {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  targetId: number;
  damage: number;
  age: number;
  smokeAccum: number;
  mesh: THREE.Group;
}

interface ActivePulseBolt {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  mesh: THREE.Mesh;
}

interface ActiveEmpMine {
  pos: THREE.Vector3;
  age: number;
  nearMissAwarded: boolean;
  handle: ReturnType<DroneAssets['buildEmpMine']>;
}

interface DroneParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  ring: boolean;
}

// =============================================================================
// 2. MAIN 3D FPV CINEWHOOP + SKY DOGFIGHT CONTROLLER
// =============================================================================

export interface DroneControllerHooks {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  domElement: HTMLElement;
  onHudUpdate: (hud: DroneHudSnapshot) => void;
  onApplyAtmosphere: (time: DioramaTimeOfDay, weather: DioramaWeather) => void;
}

export class DroneController {
  private readonly hooks: DroneControllerHooks;
  private readonly root = new THREE.Group();
  private readonly assets = new DroneAssets();
  private readonly drone: CinewhoopDroneHandle;
  private readonly leftTrail: DroneRibbonTrail;
  private readonly rightTrail: DroneRibbonTrail;
  private readonly droneLight: THREE.PointLight;

  private readonly buildings: BuildingBox[];
  private readonly trees: TreeCyl[];

  // Mode 1 visuals (24 glowing portal rings + 12 volumetric flowing 3D guide beads)
  private readonly ringMeshes: Array<ReturnType<DroneAssets['buildEnergyRing']>> = [];
  private readonly activeGuideBeads: THREE.Mesh[] = [];
  private readonly nextGuideBeads: THREE.Mesh[] = [];

  // Mode 2 dynamic entities (Ghost Drones, Homing EMP Missiles, Twin Pulse Bolts, EMP Mines)
  private ghostSeq = 0;
  private ghosts: GhostDroneUnit[] = [];
  private missiles: ActiveMissile[] = [];
  private pulseBolts: ActivePulseBolt[] = [];
  private empMines: ActiveEmpMine[] = [];
  private particles: DroneParticle[] = [];

  // Core game state
  private mode: DroneMode = 'ring_rush';
  private course: DroneCourseId = 'fat8';
  private phase: DronePhase = 'ready';
  private skyPreset: DroneSkyPreset = 'day';
  private cameraView: DroneCameraView = 'third';
  private pointerLocked = false;

  // 6-DoF semi-stabilized Cinewhoop kinematics
  private pos = new THREE.Vector3(-4, 9.5, 24);
  private vel = new THREE.Vector3();
  private yaw = Math.PI;
  private pitch = 0;
  private visualRoll = 0;
  private visualPitch = 0;
  private turbo = 100;
  private hull = 3;
  private readonly maxHull = 3;
  private invulnTimer = 0;
  private camShake = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private waterSplashAccum = 0;
  private proximityAccum = 0;
  private proximityLabel = '';
  private proximityLabelTimer = 0;
  private boundaryWarn = false;

  // Scoring & mode progression
  private score = 0;
  private timeLeftSec = 28;
  private durationSec = 0;
  private combo = 1;
  private maxCombo = 1;
  private comboDecayTimer = 0;

  // Mode 1 state
  private lap = 1;
  private ringsPassed = 0;
  private bullseyeCount = 0;
  private activeRingIdx = 0;
  private prevRingDistSigned = 1;

  // Mode 2 state (Sky Dogfight)
  private wave = 1;
  private kills = 0;
  private nextWaveDelay = 0;
  private lockTargetId: number | null = null;
  private lockProgress = 0; // 0..1
  private missileCooldownSec = 0;
  private pulseCooldownSec = 0;
  private slipstreamActive = false;
  private mouseFireHeld = false;

  private calloutSeq = 0;
  private callout: DroneCallout | null = null;
  private calloutTimer = 0;
  private endReason = '';
  private hudEmitAccum = 0;

  private keys = new Set<string>();

  constructor(hooks: DroneControllerHooks) {
    this.hooks = hooks;
    this.root.name = 'drone_flight_root';
    this.hooks.scene.add(this.root);

    this.root.add(this.assets.skyDome.mesh);

    this.drone = this.assets.buildCinewhoopDrone();
    this.root.add(this.drone.root);

    this.leftTrail = new DroneRibbonTrail(28, 0.09, '#22d3ee', '#fb923c');
    this.rightTrail = new DroneRibbonTrail(28, 0.09, '#22d3ee', '#fb923c');
    this.root.add(this.leftTrail.mesh, this.rightTrail.mesh);

    this.droneLight = new THREE.PointLight('#e0f2fe', 2.0, 22, 1.5);
    this.root.add(this.droneLight);

    this.buildings = dioramaCollidersOfKind('building').map((c) => {
      const a = dioramaColliderAabb(c);
      return { minX: a.minX, maxX: a.maxX, minZ: a.minZ, maxZ: a.maxZ, maxY: c.h };
    });
    this.trees = dioramaCollidersOfKind('tree').map((c) => ({
      x: c.x,
      z: c.z,
      r: Math.max(0.9, c.w * 0.45),
      maxY: c.h,
    }));

    for (let i = 0; i < 24; i++) {
      const ring = this.assets.buildEnergyRing();
      this.root.add(ring.group);
      this.ringMeshes.push(ring);
    }
    this.syncCourseRingLayout();

    for (let i = 0; i < 8; i++) {
      const bead = new THREE.Mesh(this.assets.guideBeadGeo, this.assets.guideBeadActiveMat);
      this.root.add(bead);
      this.activeGuideBeads.push(bead);
    }
    for (let i = 0; i < 4; i++) {
      const bead = new THREE.Mesh(this.assets.guideBeadGeo, this.assets.guideBeadNextMat);
      this.root.add(bead);
      this.nextGuideBeads.push(bead);
    }

    this.applySkyPreset(this.skyPreset);
    this.resetToReady(this.mode);
    this.bindEvents();
  }

  private activeCourse(): readonly RingWaypoint[] {
    return DRONE_COURSES[this.course];
  }

  private syncCourseRingLayout(): void {
    const pts = this.activeCourse();
    const n = pts.length;
    for (let i = 0; i < this.ringMeshes.length; i++) {
      const curr = pts[i % n];
      const prev = pts[(i - 1 + n) % n];
      const next = pts[(i + 1) % n];
      const rm = this.ringMeshes[i];
      rm.group.position.set(curr.x, curr.y, curr.z);
      rm.group.lookAt(
        curr.x + (next.x - prev.x),
        curr.y + (next.y - prev.y),
        curr.z + (next.z - prev.z),
      );
    }
  }

  setCourse(course: DroneCourseId): void {
    if (this.course === course) return;
    this.course = course;
    this.syncCourseRingLayout();
    if (this.phase === 'ready') this.resetToReady(this.mode);
    else this.startRun(this.mode);
  }

  setMode(mode: DroneMode): void {
    this.mode = mode;
    // Q6=A: Cyber Night default preview for Dogfight; Vivid Azure Day for Ring Rush!
    this.skyPreset = mode === 'dogfight' ? 'night' : 'day';
    this.applySkyPreset(this.skyPreset);
    if (this.phase === 'ready') this.resetToReady(mode);
    else this.startRun(mode);
  }

  setSkyPreset(preset: DroneSkyPreset): void {
    this.skyPreset = preset;
    this.applySkyPreset(preset);
    this.emitHud();
  }

  toggleCameraView(): void {
    this.cameraView = this.cameraView === 'third' ? 'fpv' : 'third';
    this.drone.root.visible = this.cameraView === 'third';
    this.emitHud();
  }

  requestMouseControl(): void {
    if (this.phase !== 'running') return;
    try {
      this.hooks.domElement.requestPointerLock?.();
    } catch {
      // Pure keyboard flight works seamlessly without pointer lock
    }
  }

  private releasePointerLock(): void {
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
  }

  private applySkyPreset(preset: DroneSkyPreset): void {
    if (preset === 'day') {
      this.assets.skyDome.setTime('day');
      this.hooks.onApplyAtmosphere('day', 'clear');
    } else if (preset === 'dusk') {
      this.assets.skyDome.setTime('dusk');
      this.hooks.onApplyAtmosphere('dusk', 'clear');
    } else if (preset === 'night') {
      this.assets.skyDome.setTime('night');
      this.hooks.onApplyAtmosphere('night', 'clear');
    } else {
      this.assets.skyDome.setTime('night');
      this.hooks.onApplyAtmosphere('night', 'rain');
    }
  }

  private getCourseSpawnPose(): { pos: THREE.Vector3; yaw: number; pitch: number } {
    if (this.mode === 'dogfight') {
      return { pos: new THREE.Vector3(0, 32, 34), yaw: Math.PI, pitch: 0.04 };
    }
    const pts = this.activeCourse();
    const r0 = pts[0];
    const r1 = pts[1];
    const rPrev = pts[pts.length - 1];
    const dir = new THREE.Vector3(r1.x - rPrev.x, r1.y - rPrev.y, r1.z - rPrev.z).normalize();
    const spawn = new THREE.Vector3(
      r0.x - dir.x * 24,
      Math.max(6, r0.y - dir.y * 24),
      r0.z - dir.z * 24,
    );
    const yaw = Math.atan2(r0.x - spawn.x, r0.z - spawn.z);
    const horiz = Math.max(1, Math.hypot(r0.x - spawn.x, r0.z - spawn.z));
    const pitch = THREE.MathUtils.clamp(Math.atan2(r0.y - spawn.y, horiz), -0.35, 0.35);
    return { pos: spawn, yaw, pitch };
  }

  resetToReady(mode: DroneMode = this.mode): void {
    this.mode = mode;
    this.phase = 'ready';
    this.releasePointerLock();
    this.clearDynamicEntities();
    this.keys.clear();
    this.mouseFireHeld = false;

    const sp = this.getCourseSpawnPose();
    this.pos.copy(sp.pos);
    this.vel.set(0, 0, 0);
    this.yaw = sp.yaw;
    this.pitch = sp.pitch;
    this.visualRoll = 0;
    this.visualPitch = 0;
    this.turbo = 100;
    this.hull = this.maxHull;
    this.invulnTimer = 0;
    this.score = 0;
    this.durationSec = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.lap = 1;
    this.ringsPassed = 0;
    this.bullseyeCount = 0;
    this.activeRingIdx = 0;

    this.wave = 1;
    this.kills = 0;
    this.nextWaveDelay = 0;
    this.lockTargetId = null;
    this.lockProgress = 0;
    this.missileCooldownSec = 0;
    this.pulseCooldownSec = 0;
    this.slipstreamActive = false;

    this.timeLeftSec = mode === 'ring_rush' ? 28 : 75;
    this.callout = null;
    this.calloutTimer = 0;
    this.endReason = '';
    this.proximityLabel = '';
    this.boundaryWarn = false;

    this.drone.root.visible = this.cameraView === 'third';
    this.syncModeVisualVisibility();
    this.updateRingStates();
    if (mode === 'dogfight') {
      // Spawn preview Ghost Drone circling dramatically across the neon skyline!
      this.spawnGhostUnit('scout', '青影侦察机', 100, 1, 0.08, 17, 6);
    }
    this.leftTrail.reset(this.pos);
    this.rightTrail.reset(this.pos);
    this.snapCamera();
    this.emitHud();
  }

  startRun(mode: DroneMode = this.mode): void {
    this.resetToReady(mode);
    this.phase = 'running';
    if (mode === 'dogfight') {
      this.clearGhosts();
      this.spawnWave(1);
      // Aim player directly toward the newly spawned Wave 1 Ghost Drone!
      const g0 = this.ghosts[0];
      if (g0) {
        this.yaw = Math.atan2(g0.pos.x - this.pos.x, g0.pos.z - this.pos.z);
        this.pitch = THREE.MathUtils.clamp(
          Math.atan2(g0.pos.y - this.pos.y, Math.max(1, Math.hypot(g0.pos.x - this.pos.x, g0.pos.z - this.pos.z))),
          -0.4,
          0.4,
        );
      }
      this.pushCallout('⚡ Wave 1 · 锁定青影侦察机！左键 / F 开火', 'cyan');
    } else {
      const sp = this.getCourseSpawnPose();
      this.pos.copy(sp.pos);
      this.yaw = sp.yaw;
      this.pitch = sp.pitch;
      this.prevRingDistSigned = this.signedDistToRing(0);
    }
    this.leftTrail.reset(this.pos);
    this.rightTrail.reset(this.pos);
    this.snapCamera();
    this.requestMouseControl();
    this.emitHud();
  }

  togglePause(): void {
    if (this.phase === 'running') {
      this.phase = 'paused';
      this.keys.clear();
      this.mouseFireHeld = false;
      this.releasePointerLock();
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'running';
      this.requestMouseControl();
      this.emitHud();
    }
  }

  private syncModeVisualVisibility(): void {
    const isRing = this.mode === 'ring_rush';
    for (const r of this.ringMeshes) r.group.visible = isRing;
    for (const b of this.activeGuideBeads) b.visible = isRing;
    for (const b of this.nextGuideBeads) b.visible = isRing;
  }

  private currentRingRadius(): number {
    if (this.lap === 1) return 5.5;
    if (this.lap === 2) return 4.6;
    return 3.9;
  }

  private updateRingStates(): void {
    const n = this.ringMeshes.length;
    const rad = this.currentRingRadius();
    for (let i = 0; i < n; i++) {
      const rm = this.ringMeshes[i];
      rm.group.scale.setScalar(rad);
      const ahead = (i - this.activeRingIdx + n) % n;
      if (ahead === 0) rm.setState('active');
      else if (ahead >= 1 && ahead <= 3) rm.setState('next');
      else rm.setState('dim');
    }
  }

  private pushCallout(text: string, tone: DroneCallout['tone']): void {
    this.callout = { id: ++this.calloutSeq, text, tone };
    this.calloutTimer = 1.65;
  }

  // ── Input Handlers (Pointer Lock + Full Keyboard Fallback) ──
  private onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    const k = e.key.toLowerCase();
    if (k === 'p' || (code === 'Escape' && this.phase === 'running')) {
      if (this.phase === 'running' || this.phase === 'paused') {
        e.preventDefault();
        this.togglePause();
      }
      return;
    }
    if (k === 'v' && (this.phase === 'running' || this.phase === 'ready')) {
      e.preventDefault();
      if (!e.repeat) this.toggleCameraView();
      return;
    }
    if (this.phase === 'ready' && (code === 'Space' || code === 'Enter')) {
      e.preventDefault();
      this.startRun(this.mode);
      return;
    }
    if (this.phase !== 'running') return;

    if (k === 'f' && this.mode === 'dogfight') {
      e.preventDefault();
      this.keys.add('f');
      this.triggerDogfightFire();
      return;
    }
    if (
      [
        'w',
        'a',
        's',
        'd',
        'q',
        'e',
        'c',
        'shift',
        'control',
        ' ',
        'arrowup',
        'arrowdown',
        'arrowleft',
        'arrowright',
      ].includes(k)
    ) {
      e.preventDefault();
      this.keys.add(k);
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.phase !== 'running' || !this.pointerLocked) return;
    const sens = 0.0023;
    this.yaw -= e.movementX * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sens, -1.12, 1.12);
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.phase !== 'running') return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    if (e.button === 0) {
      if (!this.pointerLocked) {
        this.requestMouseControl();
      }
      if (this.mode === 'dogfight') {
        this.mouseFireHeld = true;
        this.triggerDogfightFire();
      }
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseFireHeld = false;
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.hooks.domElement;
    if (!this.pointerLocked) this.mouseFireHeld = false;
    this.emitHud();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown, { capture: true });
    window.addEventListener('keyup', this.onKeyUp, { capture: true });
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private unbindEvents(): void {
    window.removeEventListener('keydown', this.onKeyDown, { capture: true });
    window.removeEventListener('keyup', this.onKeyUp, { capture: true });
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }

  // ===========================================================================
  // 3. SKY DOGFIGHT: GHOST DRONE WAVES, RADAR LOCK, HOMING MISSILES & PULSE CANNON
  // ===========================================================================

  private spawnGhostUnit(
    tier: GhostDroneTier,
    name: string,
    maxHp: number,
    pathKind: number,
    startU: number,
    baseSpeed: number,
    weaveAmp: number,
  ): void {
    const pos = new THREE.Vector3();
    sampleGhostSkyway(pathKind, startU, pos);
    const mesh = this.assets.buildGhostDrone(tier);
    mesh.root.position.copy(pos);
    this.root.add(mesh.root);

    const trailColor =
      tier === 'ace'
        ? '#fb7185'
        : tier === 'interceptor'
          ? '#e879f9'
          : tier === 'wingman'
            ? '#2dd4bf'
            : '#38bdf8';
    const trailBoost = tier === 'ace' ? '#facc15' : '#f43f5e';
    // 52-point luminous 48m twin phantom ribbon trails visible from anywhere in Chengdu!
    const leftTrail = new DroneRibbonTrail(52, 0.16, trailColor, trailBoost);
    const rightTrail = new DroneRibbonTrail(52, 0.16, trailColor, trailBoost);
    leftTrail.reset(pos);
    rightTrail.reset(pos);
    this.root.add(leftTrail.mesh, rightTrail.mesh);

    this.ghosts.push({
      id: ++this.ghostSeq,
      name,
      tier,
      hp: maxHp,
      maxHp,
      pathKind,
      pathU: startU,
      baseSpeed,
      weaveAmp,
      weavePhase: Math.random() * Math.PI * 2,
      startleTimer: 0,
      startledOnce: false,
      mineCooldown: 3.5,
      pos,
      vel: new THREE.Vector3(),
      mesh,
      leftTrail,
      rightTrail,
    });
  }

  private spawnWave(waveNum: number): void {
    this.wave = waveNum;
    const baseU = Math.random();
    const pathKind = (waveNum - 1) % 3;
    if (waveNum === 1) {
      // Wave 1: friendly opening duel (~1 missile + short cannon burst)
      this.spawnGhostUnit('scout', '青影侦察机', 115, 1, 0.05, 19.0, 6.2);
    } else if (waveNum === 2) {
      this.spawnGhostUnit('interceptor', '紫电拦截机', 155, 0, baseU, 21.2, 8.2);
    } else {
      const extra = waveNum - 3;
      const aceHp = 185 + extra * 32;
      const aceSpd = Math.min(28.5, 22.5 + extra * 1.4);
      const aceWeave = Math.min(11.5, 9.0 + extra * 0.7);
      this.spawnGhostUnit('ace', `赤金王牌机 Mk.${extra + 1}`, aceHp, pathKind, baseU, aceSpd, aceWeave);
      // Wave 3+ pairs the Ace with a nimble Wingman escort (still 1-shot by EMP missile!)
      const wingHp = 60 + Math.min(40, extra * 10);
      this.spawnGhostUnit('wingman', '青影护航僚机', wingHp, pathKind, (baseU + 0.05) % 1, aceSpd * 0.96, 6.8);
    }
  }

  private triggerDogfightFire(): void {
    if (this.phase !== 'running' || this.mode !== 'dogfight') return;

    // Q1=A & Q7=A: Single unified fire key -> Homing EMP Missile when locked & ready, else rapid soft-assist Pulse Cannon!
    if (this.lockProgress >= 0.99 && this.lockTargetId !== null && this.missileCooldownSec <= 0) {
      const target = this.ghosts.find((g) => g.id === this.lockTargetId);
      if (target) {
        const mesh = this.assets.buildHomingMissile();
        const fwd = this.getAimForward();
        const start = this.pos.clone().addScaledVector(fwd, 1.4).add(new THREE.Vector3(0, -0.25, 0));
        mesh.position.copy(start);
        this.root.add(mesh);
        const dmg =
          target.tier === 'wingman'
            ? target.maxHp + 10
            : target.tier === 'scout'
              ? Math.ceil(target.maxHp * 0.5)
              : Math.ceil(target.maxHp * 0.4);
        this.missiles.push({
          pos: start,
          vel: fwd.clone().multiplyScalar(54),
          targetId: target.id,
          damage: dmg,
          age: 0,
          smokeAccum: 0,
          mesh,
        });
        this.lockProgress = 0;
        this.missileCooldownSec = this.wave >= 3 ? 2.0 : 1.8;
        this.camShake = 0.2;
        this.pushCallout('🚀 追踪 EMP 导弹发射！', 'gold');
        this.emitHud();
        return;
      }
    }

    // Secondary fire: Twin rapid Cyan-Gold Pulse Cannon with generous soft aim-assist!
    if (this.pulseCooldownSec > 0) return;
    this.pulseCooldownSec = 0.135;
    const fwd = this.getAimForward();
    let aimDir = fwd.clone();
    // Soft aim-assist toward the ghost closest to our reticle within 165m & 18° cone
    let bestDot = 0.94;
    for (const g of this.ghosts) {
      const toG = g.pos.clone().sub(this.pos);
      const dist = toG.length();
      if (dist > 165 || dist < 1) continue;
      toG.divideScalar(dist);
      const dot = toG.dot(fwd);
      if (dot > bestDot) {
        bestDot = dot;
        // Mild lead prediction for silky hits while weaving
        const leadPos = g.pos.clone().addScaledVector(g.vel, dist / 120);
        aimDir = leadPos.sub(this.pos).normalize();
      }
    }
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    for (const sx of [-0.45, 0.45]) {
      const mesh = this.assets.buildPulseBolt();
      const start = this.pos.clone().addScaledVector(fwd, 1.1).addScaledVector(right, sx);
      mesh.position.copy(start);
      mesh.lookAt(start.clone().add(aimDir));
      this.root.add(mesh);
      this.pulseBolts.push({
        pos: start,
        vel: aimDir.clone().multiplyScalar(118),
        age: 0,
        mesh,
      });
    }
  }

  private damageGhost(ghost: GhostDroneUnit, amount: number, isMissile: boolean): void {
    ghost.hp -= amount;
    // Q4=A: First hit triggers a brief startled evasive sprint!
    if (!ghost.startledOnce && ghost.hp > 0) {
      ghost.startledOnce = true;
      ghost.startleTimer = 1.5;
    }
    this.spawnSparkBurst(
      ghost.pos.x,
      ghost.pos.y,
      ghost.pos.z,
      isMissile ? this.assets.goldSparkMat : this.assets.cyanSparkMat,
      isMissile ? 16 : 6,
    );
    if (isMissile) {
      this.spawnRingPulse(ghost.pos.x, ghost.pos.y, ghost.pos.z, this.assets.violetSparkMat, 0.8, 5.5);
    }

    if (ghost.hp <= 0) {
      this.destroyGhost(ghost);
    }
  }

  private destroyGhost(ghost: GhostDroneUnit): void {
    const idx = this.ghosts.indexOf(ghost);
    if (idx === -1) return;
    this.ghosts.splice(idx, 1);

    // Epic purple-gold 3D aerial explosion firework!
    this.spawnSparkBurst(ghost.pos.x, ghost.pos.y, ghost.pos.z, this.assets.goldSparkMat, 22);
    this.spawnSparkBurst(ghost.pos.x, ghost.pos.y, ghost.pos.z, this.assets.violetSparkMat, 18);
    this.spawnRingPulse(ghost.pos.x, ghost.pos.y, ghost.pos.z, this.assets.goldSparkMat, 1.2, 9.5);
    this.camShake = 0.45;

    this.root.remove(ghost.mesh.root, ghost.leftTrail.mesh, ghost.rightTrail.mesh);
    ghost.leftTrail.dispose();
    ghost.rightTrail.dispose();

    this.kills += 1;
    this.combo = Math.min(5, this.combo + 1);
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboDecayTimer = 14;
    if (this.lockTargetId === ghost.id) {
      this.lockTargetId = null;
      this.lockProgress = 0;
    }

    if (ghost.tier === 'wingman') {
      const pts = 300 * this.combo;
      this.score += pts;
      this.timeLeftSec = Math.min(99, this.timeLeftSec + 5.0);
      this.pushCallout(`💥 击落护航僚机！+${pts} · +5s`, 'cyan');
    } else {
      const pts = 800 * this.combo;
      this.score += pts;
      this.pushCallout(`💥 击落 ${ghost.name}！+${pts}`, 'gold');
    }

    // Q8=A: Wave clears only when ALL enemies (Ace + Wingman) are eliminated -> +14s + full Turbo + +1 Hull!
    if (this.ghosts.length === 0) {
      this.timeLeftSec = Math.min(99, this.timeLeftSec + 14.0);
      this.turbo = 100;
      this.hull = Math.min(this.maxHull, this.hull + 1);
      this.nextWaveDelay = 1.45;
      this.pushCallout(`🔥 第 ${this.wave} 波全歼！+14s · 满氮气 · 修复耐久`, 'emerald');
    }
    this.emitHud();
  }

  private updateDogfight(dt: number, elapsed: number): void {
    if (this.missileCooldownSec > 0) this.missileCooldownSec = Math.max(0, this.missileCooldownSec - dt);
    if (this.pulseCooldownSec > 0) this.pulseCooldownSec = Math.max(0, this.pulseCooldownSec - dt);

    // Continuous fire while holding Left Click or F
    if (this.mouseFireHeld || this.keys.has('f')) {
      this.triggerDogfightFire();
    }

    if (this.nextWaveDelay > 0) {
      this.nextWaveDelay -= dt;
      if (this.nextWaveDelay <= 0 && this.ghosts.length === 0) {
        this.spawnWave(this.wave + 1);
        this.pushCallout(
          this.wave >= 3
            ? `⚠️ Wave ${this.wave} · 赤金王牌编队空降！`
            : `⚡ Wave ${this.wave} · 紫电拦截机来袭（注意干扰雷球）！`,
          'rose',
        );
      }
    }

    // 1. Update Neon Ghost Drones (Zero-Collision Parametric Skyway + Elastic Pursuit + Slipstream!)
    this.slipstreamActive = false;
    const pBase = new THREE.Vector3();
    const pAhead = new THREE.Vector3();
    const ltWorld = new THREE.Vector3();
    const rtWorld = new THREE.Vector3();
    const upAxis = new THREE.Vector3(0, 1, 0);

    for (const g of this.ghosts) {
      const distToPlayer = g.pos.distanceTo(this.pos);
      if (g.startleTimer > 0) g.startleTimer = Math.max(0, g.startleTimer - dt);

      // Elastic rubber-banding speed: gently rises per wave so higher levels reward slipstream + Turbo!
      let targetSpd = g.baseSpeed;
      const catchupCap = 15.2 + Math.min(4.5, (this.wave - 1) * 0.9);
      if (distToPlayer > 68) targetSpd = Math.min(targetSpd, catchupCap);
      else if (distToPlayer < 40) targetSpd = g.baseSpeed * 1.1;
      if (g.startleTimer > 0) targetSpd += 5.5;

      // Approximate skyway length (~740m) to advance smooth normalized pathU
      const du = (targetSpd * dt) / 740;
      g.pathU = (g.pathU + du) % 1;
      sampleGhostSkyway(g.pathKind, g.pathU, pBase);
      sampleGhostSkyway(g.pathKind, g.pathU + 0.008, pAhead);
      const tangent = pAhead.clone().sub(pBase).normalize();
      const side = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();

      // Gentle sinusoidal lateral evasive weave (slightly snappier each wave)
      const weaveRate = (distToPlayer < 45 ? 1.85 : 1.1) + Math.min(0.65, (this.wave - 1) * 0.14);
      g.weavePhase += dt * weaveRate;
      const weaveOffset = Math.sin(g.weavePhase) * g.weaveAmp;
      const desiredPos = pBase.clone().addScaledVector(side, weaveOffset);
      desiredPos.y = Math.max(16, desiredPos.y + Math.cos(g.weavePhase * 0.7) * 2.4);

      const prevPos = g.pos.clone();
      g.pos.lerp(desiredPos, Math.min(1, dt * 6));
      g.vel.copy(g.pos).sub(prevPos).divideScalar(Math.max(0.001, dt));

      // Orient stealth delta wing cleanly along travel velocity with expressive banking!
      const lookDir = g.vel.lengthSq() > 0.2 ? g.vel.clone().normalize() : tangent;
      const gYaw = Math.atan2(lookDir.x, lookDir.z);
      const gPitch = -Math.asin(THREE.MathUtils.clamp(lookDir.y, -0.7, 0.7));
      const gRoll = Math.cos(g.weavePhase) * 0.45;
      g.mesh.root.position.copy(g.pos);
      g.mesh.root.rotation.order = 'YXZ';
      g.mesh.root.rotation.set(gPitch, gYaw, gRoll);
      g.mesh.core.rotation.y = elapsed * 4.2;
      g.mesh.root.updateMatrixWorld(true);

      g.mesh.leftTip.getWorldPosition(ltWorld);
      g.mesh.rightTip.getWorldPosition(rtWorld);
      g.leftTrail.push(ltWorld, upAxis, g.startleTimer > 0);
      g.rightTrail.push(rtWorld, upAxis, g.startleTimer > 0);

      // Q2=A: Slipstream Boost detection (player tucked inside the ghost's luminous 48m trail!)
      if (!this.slipstreamActive && distToPlayer > 7 && distToPlayer < 58) {
        const pts = g.leftTrail.getPoints();
        for (let k = 2; k < pts.length; k += 3) {
          if (pts[k].distanceToSquared(this.pos) < 52) {
            this.slipstreamActive = true;
            this.turbo = Math.min(100, this.turbo + dt * 32);
            break;
          }
        }
      }

      // Q4=A: Wave 2+ Interceptor/Ace drops glowing red-violet EMP Interference Mines when tailed closely!
      if ((g.tier === 'interceptor' || g.tier === 'ace') && distToPlayer < 62) {
        g.mineCooldown -= dt;
        if (g.mineCooldown <= 0) {
          g.mineCooldown =
            g.tier === 'ace' ? Math.max(2.6, 3.8 - (this.wave - 3) * 0.3) : 4.6;
          const handle = this.assets.buildEmpMine();
          const minePos = g.pos.clone().addScaledVector(lookDir, -3.5);
          handle.group.position.copy(minePos);
          this.root.add(handle.group);
          this.empMines.push({ pos: minePos, age: 0, nearMissAwarded: false, handle });
        }
      }
    }

    // 2. Radar Lock-On Cone (auto-locks closest ghost inside central circle within 150m!)
    let bestCandidate: GhostDroneUnit | null = null;
    let bestScreenDist = 0.155;
    for (const g of this.ghosts) {
      const dist = g.pos.distanceTo(this.pos);
      if (dist > 150) continue;
      const proj = this.projectToScreen(g.pos);
      if (!proj.onScreen) continue;
      const sd = Math.hypot(proj.x - 0.5, proj.y - 0.5);
      if (sd < bestScreenDist) {
        bestScreenDist = sd;
        bestCandidate = g;
      }
    }
    const lockTimeSec = this.wave <= 2 ? 1.5 : this.wave === 3 ? 1.65 : 1.8;
    if (bestCandidate && this.missileCooldownSec <= 0) {
      if (this.lockTargetId !== bestCandidate.id) {
        this.lockTargetId = bestCandidate.id;
        this.lockProgress = 0.12;
      } else {
        this.lockProgress = Math.min(1, this.lockProgress + dt / lockTimeSec);
      }
    } else {
      this.lockProgress = Math.max(0, this.lockProgress - dt * 1.4);
      if (this.lockProgress <= 0.01) this.lockTargetId = null;
    }

    // 3. Update Homing EMP Missiles (aggressive proportional steering right into the locked ghost!)
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.age += dt;
      const tgt = this.ghosts.find((g) => g.id === m.targetId) ?? this.ghosts[0];
      if (tgt) {
        const desired = tgt.pos.clone().sub(m.pos).normalize().multiplyScalar(58);
        m.vel.lerp(desired, Math.min(1, dt * 8.5)).normalize().multiplyScalar(58);
      }
      m.pos.addScaledVector(m.vel, dt);
      m.mesh.position.copy(m.pos);
      m.mesh.lookAt(m.pos.clone().add(m.vel));

      m.smokeAccum += dt;
      if (m.smokeAccum >= 0.04) {
        m.smokeAccum = 0;
        this.spawnSparkBurst(m.pos.x, m.pos.y, m.pos.z, this.assets.waterMat, 1);
      }

      let hit = false;
      for (const g of this.ghosts) {
        if (m.pos.distanceTo(g.pos) <= 3.6) {
          this.damageGhost(g, m.damage, true);
          hit = true;
          break;
        }
      }
      if (hit || m.age > 4.2) {
        this.root.remove(m.mesh);
        this.missiles.splice(i, 1);
      }
    }

    // 4. Update Twin Pulse Cannon Bolts
    for (let i = this.pulseBolts.length - 1; i >= 0; i--) {
      const b = this.pulseBolts[i];
      b.age += dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);

      let hit = false;
      for (const g of this.ghosts) {
        if (b.pos.distanceTo(g.pos) <= 3.0) {
          this.damageGhost(g, 7, false);
          hit = true;
          break;
        }
      }
      if (hit || b.age > 1.75) {
        this.root.remove(b.mesh);
        this.pulseBolts.splice(i, 1);
      }
    }

    // 5. Update Floating EMP Interference Mines (dodge within 5.5m -> +150 Near-Miss bonus!)
    for (let i = this.empMines.length - 1; i >= 0; i--) {
      const mine = this.empMines[i];
      mine.age += dt;
      mine.handle.core.rotation.y = elapsed * 2.5;
      mine.handle.ringA.rotation.z = elapsed * 3.1;
      mine.handle.ringB.rotation.y = -elapsed * 2.8;

      const d = mine.pos.distanceTo(this.pos);
      if (d < 2.65) {
        this.root.remove(mine.handle.group);
        this.empMines.splice(i, 1);
        this.applyImpactDamage('撞上电磁干扰雷球');
        continue;
      } else if (!mine.nearMissAwarded && d < 6.0 && mine.age > 0.4) {
        mine.nearMissAwarded = true;
        this.score += 150;
        this.turbo = Math.min(100, this.turbo + 18);
        this.pushCallout('⚡ 险避干扰雷 +150', 'cyan');
      }

      if (mine.age > 5.4) {
        this.root.remove(mine.handle.group);
        this.empMines.splice(i, 1);
      }
    }
  }

  // ===========================================================================
  // 4. PER-FRAME UPDATE (60FPS CINEWHOOP FLIGHT + RINGS / DOGFIGHT + VFX)
  // ===========================================================================

  update(rawDt: number, elapsed: number): void {
    const dt = Math.min(0.05, rawDt);
    const camY = Math.max(0, this.hooks.camera.position.y);
    this.assets.skyDome.mesh.position.set(this.hooks.camera.position.x, 0, this.hooks.camera.position.z);
    this.assets.skyDome.mesh.rotation.y = elapsed * 0.006;
    // Fade daytime cloud dome smoothly above 105m -> 240m so the deep-space starfield & curved Earth shine clearly
    this.assets.skyDome.setOpacity(1 - THREE.MathUtils.clamp((camY - 105) / 135, 0, 1));

    const rotorSpin = this.phase === 'running' ? 38 + this.vel.length() * 1.1 : 22;
    for (let i = 0; i < this.drone.rotors.length; i++) {
      this.drone.rotors[i].rotation.y += dt * rotorSpin * (i % 2 === 0 ? 1 : -1);
    }

    if (this.phase === 'ready') {
      this.updateReadyHover(dt, elapsed);
      return;
    }
    if (this.phase === 'paused') return;

    this.updateParticles(dt);

    if (this.calloutTimer > 0) this.calloutTimer = Math.max(0, this.calloutTimer - dt);
    if (this.proximityLabelTimer > 0) {
      this.proximityLabelTimer = Math.max(0, this.proximityLabelTimer - dt);
      if (this.proximityLabelTimer <= 0) this.proximityLabel = '';
    }

    if (this.phase === 'gameover') {
      this.updateGameOverOrbit(dt, elapsed);
      return;
    }

    this.durationSec += dt;
    this.timeLeftSec = Math.max(0, this.timeLeftSec - dt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.combo > 1) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) this.combo = 1;
    }

    if (this.timeLeftSec <= 0) {
      this.finishGame(this.mode === 'ring_rush' ? '检查点倒计时结束' : '云端拦截行动时间到');
      return;
    }

    this.updateFlightPhysics(dt);
    this.resolveWorldCollisionsAndProximity(dt);

    if (this.mode === 'ring_rush') {
      this.updateRingRush(elapsed);
    } else {
      this.updateDogfight(dt, elapsed);
    }

    this.updateDroneVisualsAndCamera(dt);

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private getAimForward(): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    return new THREE.Vector3(sy * cp, sp, cy * cp).normalize();
  }

  private updateFlightPhysics(dt: number): void {
    const steerInput =
      (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0) -
      (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0);
    if (steerInput !== 0) this.yaw += steerInput * 2.15 * dt;
    if (this.keys.has('arrowup')) this.pitch = Math.min(1.12, this.pitch + 1.45 * dt);
    if (this.keys.has('arrowdown')) this.pitch = Math.max(-1.12, this.pitch - 1.45 * dt);

    const fwdInput = (this.keys.has('w') ? 1 : 0) - (this.keys.has('s') ? 1 : 0);
    const strafeInput = -steerInput * 0.28;
    const vertInput =
      (this.keys.has(' ') || this.keys.has('e') ? 1 : 0) -
      (this.keys.has('q') || this.keys.has('c') || this.keys.has('control') ? 1 : 0);

    const wantBoost = this.keys.has('shift') && this.turbo > 4 && (fwdInput > 0 || steerInput !== 0 || vertInput !== 0);
    if (wantBoost) this.turbo = Math.max(0, this.turbo - dt * 36);
    else this.turbo = Math.min(100, this.turbo + dt * 15);

    const lapMul = this.mode === 'ring_rush' ? 1 + Math.min(0.4, (this.lap - 1) * 0.1) : 1;
    const slipMul = this.mode === 'dogfight' && this.slipstreamActive ? 1.25 : 1.0;
    const baseCruise = (this.mode === 'dogfight' ? 23.5 : 21.5) * lapMul * slipMul;
    const maxSpeed =
      (wantBoost ? 35.0 * slipMul : baseCruise) * (1 + Math.max(0, -Math.sin(this.pitch)) * 0.28);

    const fwd = this.getAimForward();
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));

    const vertSpeed = (16.5 + Math.min(18, this.pos.y * 0.085)) * (wantBoost ? 1.45 : 1.0);
    const desiredVel = new THREE.Vector3();
    desiredVel.addScaledVector(fwd, fwdInput * maxSpeed);
    desiredVel.addScaledVector(right, strafeInput * baseCruise * 0.65);
    desiredVel.y += vertInput * vertSpeed;

    if (fwdInput > 0 && Math.sin(this.pitch) < -0.22) {
      desiredVel.addScaledVector(fwd, -Math.sin(this.pitch) * 7.5);
    }

    const accelRate = fwdInput !== 0 || steerInput !== 0 || vertInput !== 0 ? 5.8 : 4.6;
    this.vel.lerp(desiredVel, Math.min(1, dt * accelRate));
    this.pos.addScaledVector(this.vel, dt);

    // High-altitude flight envelope: up to 320m ceiling, gently widening horizontal vista as you climb
    const maxHoriz = 178 + Math.min(110, this.pos.y * 0.36);
    const maxAlt = 320;
    let out = false;
    if (Math.abs(this.pos.x) > maxHoriz || Math.abs(this.pos.z) > maxHoriz) {
      out = true;
      const pullX = -Math.sign(this.pos.x) * Math.max(0, Math.abs(this.pos.x) - maxHoriz);
      const pullZ = -Math.sign(this.pos.z) * Math.max(0, Math.abs(this.pos.z) - maxHoriz);
      this.vel.x += pullX * dt * 14;
      this.vel.z += pullZ * dt * 14;
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, -(maxHoriz + 12), maxHoriz + 12);
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, -(maxHoriz + 12), maxHoriz + 12);
    }
    if (this.pos.y > maxAlt) {
      out = true;
      this.pos.y = maxAlt;
      if (this.vel.y > 0) this.vel.y *= 0.2;
    }
    if (this.pos.y < 1.35) {
      this.pos.y = 1.35;
      if (this.vel.y < 0) this.vel.y = 0;
    }
    this.boundaryWarn = out;

    const targetRoll = THREE.MathUtils.clamp(-steerInput * 0.54, -0.62, 0.62);
    const targetVisPitch = THREE.MathUtils.clamp(fwdInput * 0.26 - this.pitch * 0.5, -0.58, 0.58);
    this.visualRoll += (targetRoll - this.visualRoll) * Math.min(1, dt * 10);
    this.visualPitch += (targetVisPitch - this.visualPitch) * Math.min(1, dt * 10);

    this.drone.thrusterMat.color.set(
      wantBoost || this.slipstreamActive ? '#fb923c' : '#22d3ee',
    );
  }

  private resolveWorldCollisionsAndProximity(dt: number): void {
    const droneR = 0.72;
    const speed = this.vel.length();
    let nearFacade = false;

    for (const b of this.buildings) {
      if (this.pos.y - droneR > b.maxY + 2.6) continue;
      const cx = THREE.MathUtils.clamp(this.pos.x, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(this.pos.z, b.minZ, b.maxZ);
      const cy = THREE.MathUtils.clamp(this.pos.y, 0, b.maxY);
      const dx = this.pos.x - cx;
      const dy = this.pos.y - cy;
      const dz = this.pos.z - cz;
      const dist = Math.hypot(dx, dy, dz);

      if (dist < droneR) {
        const nx = dist > 1e-4 ? dx / dist : 0;
        const ny = dist > 1e-4 ? dy / dist : 1;
        const nz = dist > 1e-4 ? dz / dist : 0;
        this.pos.set(cx + nx * (droneR + 0.35), cy + ny * (droneR + 0.35), cz + nz * (droneR + 0.35));
        this.vel.set(nx * 11, Math.max(2, ny * 8), nz * 11);
        this.applyImpactDamage('撞上了建筑外墙');
        return;
      } else if (dist < 2.9 && speed > 11.5) {
        nearFacade = true;
      }
    }

    for (const tr of this.trees) {
      if (this.pos.y > tr.maxY + 0.5) continue;
      const dx = this.pos.x - tr.x;
      const dz = this.pos.z - tr.z;
      const dist = Math.hypot(dx, dz);
      if (dist < tr.r + droneR * 0.65) {
        const nx = dist > 1e-4 ? dx / dist : 1;
        const nz = dist > 1e-4 ? dz / dist : 0;
        this.pos.x = tr.x + nx * (tr.r + droneR + 0.25);
        this.pos.z = tr.z + nz * (tr.r + droneR + 0.25);
        this.vel.x = nx * 9;
        this.vel.z = nz * 9;
        this.applyImpactDamage('擦撞了行道树冠');
        return;
      }
    }

    const lakeDx = (this.pos.x - 93) / 26;
    const lakeDz = (this.pos.z - 113) / 22;
    const overLake = lakeDx * lakeDx + lakeDz * lakeDz <= 1.0 && this.pos.y <= 5.2;
    if (overLake && speed > 10) {
      this.waterSplashAccum += dt;
      if (this.waterSplashAccum >= 0.08) {
        this.waterSplashAccum = 0;
        this.spawnRingPulse(this.pos.x, 0.36, this.pos.z, this.assets.waterMat, 0.5, 3.2);
        this.spawnSparkBurst(this.pos.x, 0.45, this.pos.z, this.assets.waterMat, 3);
      }
      this.awardProximity(dt, '掠水疾行 +18');
    } else if (nearFacade) {
      this.awardProximity(dt, '贴楼险飞 +18');
    }
  }

  private awardProximity(dt: number, label: string): void {
    this.proximityAccum += dt;
    this.proximityLabel = label;
    this.proximityLabelTimer = 0.45;
    if (this.proximityAccum >= 0.25) {
      this.proximityAccum = 0;
      this.score += 18 * this.combo;
      this.turbo = Math.min(100, this.turbo + 4.5);
    }
  }

  private applyImpactDamage(reason: string): void {
    if (this.invulnTimer > 0) return;
    this.invulnTimer = 1.2;
    this.camShake = 0.55;
    this.combo = 1;
    this.hull = Math.max(0, this.hull - 1);
    this.spawnSparkBurst(this.pos.x, this.pos.y, this.pos.z, this.assets.roseSparkMat, 14);
    if (this.hull <= 0) {
      this.finishGame(`${reason} · 机身耐久耗尽`);
    } else {
      this.pushCallout(`${reason}！剩余耐久 ${this.hull}/${this.maxHull}`, 'rose');
    }
    this.emitHud();
  }

  private signedDistToRing(idx: number): number {
    const pts = this.activeCourse();
    const curr = pts[idx];
    const next = pts[(idx + 1) % pts.length];
    const normal = new THREE.Vector3(next.x - curr.x, next.y - curr.y, next.z - curr.z).normalize();
    return (this.pos.x - curr.x) * normal.x + (this.pos.y - curr.y) * normal.y + (this.pos.z - curr.z) * normal.z;
  }

  private updateRingRush(elapsed: number): void {
    const coursePts = this.activeCourse();
    const curr = coursePts[this.activeRingIdx];
    const next = coursePts[(this.activeRingIdx + 1) % coursePts.length];
    const activeMesh = this.ringMeshes[this.activeRingIdx];

    activeMesh.inner.rotation.z = elapsed * 2.6;
    activeMesh.beacon.position.y = 1.55 + Math.sin(elapsed * 5.2) * 0.16;
    activeMesh.beacon.rotation.y = elapsed * 2.8;

    const flowPhase = (elapsed * 0.85) % 1;
    for (let i = 0; i < this.activeGuideBeads.length; i++) {
      const t = ((i + flowPhase) / this.activeGuideBeads.length) * 0.88 + 0.08;
      const bead = this.activeGuideBeads[i];
      bead.position.set(
        THREE.MathUtils.lerp(this.pos.x, curr.x, t),
        THREE.MathUtils.lerp(this.pos.y, curr.y, t),
        THREE.MathUtils.lerp(this.pos.z, curr.z, t),
      );
      bead.rotation.y = elapsed * 3 + i;
      bead.scale.setScalar(0.65 + Math.sin(t * Math.PI) * 0.7);
    }
    for (let i = 0; i < this.nextGuideBeads.length; i++) {
      const t = ((i + flowPhase) / this.nextGuideBeads.length) * 0.78 + 0.12;
      const bead = this.nextGuideBeads[i];
      bead.position.set(
        THREE.MathUtils.lerp(curr.x, next.x, t),
        THREE.MathUtils.lerp(curr.y, next.y, t),
        THREE.MathUtils.lerp(curr.z, next.z, t),
      );
      bead.rotation.y = -elapsed * 2.5 + i;
      bead.scale.setScalar(0.8);
    }

    const distToCenter = Math.hypot(this.pos.x - curr.x, this.pos.y - curr.y, this.pos.z - curr.z);
    const rad = this.currentRingRadius();
    const signed = this.signedDistToRing(this.activeRingIdx);
    const crossedPlane = this.prevRingDistSigned <= 0 && signed > 0 && distToCenter <= rad + 1.1;
    const directHit = distToCenter <= rad * 0.88;
    this.prevRingDistSigned = signed;

    if (crossedPlane || directHit) {
      const bullseye = distToCenter <= rad * 0.45;
      this.ringsPassed += 1;
      if (bullseye) {
        this.bullseyeCount += 1;
        this.combo = Math.min(5, this.combo + 1);
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.comboDecayTimer = 8.5;
        this.turbo = 100;
        this.timeLeftSec = Math.min(45, this.timeLeftSec + 5.0);
        const ptsGain = 350 * this.combo;
        this.score += ptsGain;
        this.pushCallout(`🎯 完美穿心 ×${this.combo} +${ptsGain} · +5s`, 'gold');
        this.spawnSparkBurst(curr.x, curr.y, curr.z, this.assets.goldSparkMat, 16);
      } else {
        this.comboDecayTimer = Math.max(this.comboDecayTimer, 6.0);
        this.timeLeftSec = Math.min(45, this.timeLeftSec + 3.5);
        const ptsGain = 200 * this.combo;
        this.score += ptsGain;
        this.pushCallout(`穿环通过 +${ptsGain} · +3.5s`, 'cyan');
        this.spawnSparkBurst(curr.x, curr.y, curr.z, this.assets.cyanSparkMat, 10);
      }

      this.activeRingIdx = (this.activeRingIdx + 1) % coursePts.length;
      if (this.activeRingIdx === 0) {
        this.lap += 1;
        this.timeLeftSec = Math.min(50, this.timeLeftSec + 10);
        this.score += 500;
        this.pushCallout(`🔥 第 ${this.lap} 圈全速开启！+500 · +10s`, 'emerald');
      }
      this.updateRingStates();
      this.prevRingDistSigned = this.signedDistToRing(this.activeRingIdx);
      this.emitHud();
    }
  }

  private updateDroneVisualsAndCamera(dt: number): void {
    const blinkHide = this.invulnTimer > 0 && Math.floor(this.invulnTimer * 16) % 2 === 0;
    this.drone.root.visible = this.cameraView === 'third' && !blinkHide;

    this.drone.root.position.copy(this.pos);
    this.drone.root.rotation.order = 'YXZ';
    this.drone.root.rotation.set(this.visualPitch, this.yaw, -this.visualRoll);
    this.drone.root.updateMatrixWorld(true);

    this.droneLight.position.set(this.pos.x, this.pos.y + 1.8, this.pos.z);

    const boosting = (this.keys.has('shift') && this.turbo > 4) || this.slipstreamActive;
    const ltWorld = new THREE.Vector3();
    const rtWorld = new THREE.Vector3();
    this.drone.leftTip.getWorldPosition(ltWorld);
    this.drone.rightTip.getWorldPosition(rtWorld);
    const sideAxis = new THREE.Vector3(0, 1, 0);
    this.leftTrail.push(ltWorld, sideAxis, boosting);
    this.rightTrail.push(rtWorld, sideAxis, boosting);

    this.camShake = Math.max(0, this.camShake - dt * 2.2);
    const speed = this.vel.length();
    const desiredFov =
      this.cameraView === 'fpv'
        ? 72 + Math.min(14, speed * 0.4)
        : 58 + Math.min(18, Math.max(0, (speed - 12) * 0.72));
    if (Math.abs(this.hooks.camera.fov - desiredFov) > 0.05) {
      this.hooks.camera.fov += (desiredFov - this.hooks.camera.fov) * Math.min(1, dt * 7);
      this.hooks.camera.updateProjectionMatrix();
    }

    const fwd = this.getAimForward();
    const sx = this.camShake > 0 ? (Math.random() - 0.5) * this.camShake * 0.4 : 0;
    const syShake = this.camShake > 0 ? (Math.random() - 0.5) * this.camShake * 0.4 : 0;

    if (this.cameraView === 'fpv') {
      const nosePos = this.pos.clone().addScaledVector(fwd, 0.55);
      this.camPos.set(nosePos.x + sx, nosePos.y + syShake, nosePos.z);
      this.camLook.copy(nosePos).addScaledVector(fwd, 32);
    } else {
      const backDist = boosting ? 5.1 : 4.4;
      const desiredPos = new THREE.Vector3(
        this.pos.x - fwd.x * backDist + sx,
        Math.max(1.2, this.pos.y - fwd.y * backDist + 1.45 + syShake),
        this.pos.z - fwd.z * backDist,
      );
      const desiredLook = this.pos.clone().addScaledVector(fwd, 18);
      this.camPos.lerp(desiredPos, Math.min(1, dt * 12));
      this.camLook.lerp(desiredLook, Math.min(1, dt * 15));
    }

    const up = new THREE.Vector3(0, 1, 0).applyAxisAngle(fwd, -this.visualRoll * 0.28);
    this.hooks.camera.up.copy(up);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(this.camLook);
  }

  private updateReadyHover(dt: number, elapsed: number): void {
    const sp = this.getCourseSpawnPose();
    const hoverY = sp.pos.y + Math.sin(elapsed * 2.4) * 0.32;
    this.pos.set(sp.pos.x, hoverY, sp.pos.z);
    this.drone.root.position.copy(this.pos);
    this.drone.root.rotation.order = 'YXZ';
    this.drone.root.rotation.set(0.06, this.yaw + Math.sin(elapsed * 0.6) * 0.12, Math.sin(elapsed * 1.2) * 0.08);
    this.droneLight.position.set(this.pos.x, this.pos.y + 2, this.pos.z);

    if (this.mode === 'ring_rush') {
      const coursePts = this.activeCourse();
      const curr = coursePts[0];
      const next = coursePts[1];
      this.ringMeshes[0].inner.rotation.z = elapsed * 2.2;
      this.ringMeshes[0].beacon.position.y = 1.55 + Math.sin(elapsed * 5.2) * 0.16;
      const flowPhase = (elapsed * 0.85) % 1;
      for (let i = 0; i < this.activeGuideBeads.length; i++) {
        const t = ((i + flowPhase) / this.activeGuideBeads.length) * 0.88 + 0.08;
        this.activeGuideBeads[i].position.set(
          THREE.MathUtils.lerp(this.pos.x, curr.x, t),
          THREE.MathUtils.lerp(this.pos.y, curr.y, t),
          THREE.MathUtils.lerp(this.pos.z, curr.z, t),
        );
      }
      for (let i = 0; i < this.nextGuideBeads.length; i++) {
        const t = ((i + flowPhase) / this.nextGuideBeads.length) * 0.78 + 0.12;
        this.nextGuideBeads[i].position.set(
          THREE.MathUtils.lerp(curr.x, next.x, t),
          THREE.MathUtils.lerp(curr.y, next.y, t),
          THREE.MathUtils.lerp(curr.z, next.z, t),
        );
      }
    } else if (this.ghosts.length > 0) {
      // Animate preview Neon Ghost Drone sweeping past the cyber skyline!
      const g = this.ghosts[0];
      g.pathU = (g.pathU + dt * 0.025) % 1;
      const pNext = new THREE.Vector3();
      sampleGhostSkyway(g.pathKind, g.pathU, g.pos);
      sampleGhostSkyway(g.pathKind, g.pathU + 0.01, pNext);
      const dir = pNext.sub(g.pos).normalize();
      g.mesh.root.position.copy(g.pos);
      g.mesh.root.rotation.order = 'YXZ';
      g.mesh.root.rotation.set(-Math.asin(dir.y), Math.atan2(dir.x, dir.z), 0.25);
      g.mesh.root.updateMatrixWorld(true);
      const lt = new THREE.Vector3();
      const rt = new THREE.Vector3();
      g.mesh.leftTip.getWorldPosition(lt);
      g.mesh.rightTip.getWorldPosition(rt);
      g.leftTrail.push(lt, new THREE.Vector3(0, 1, 0), false);
      g.rightTrail.push(rt, new THREE.Vector3(0, 1, 0), false);
      this.yaw = Math.atan2(g.pos.x - this.pos.x, g.pos.z - this.pos.z);
    }

    const angle = this.yaw + Math.sin(elapsed * 0.4) * 0.18;
    const desiredPos = new THREE.Vector3(
      this.pos.x - Math.sin(angle) * 4.8,
      hoverY + 1.85,
      this.pos.z - Math.cos(angle) * 4.8,
    );
    const desiredLook = new THREE.Vector3(
      this.pos.x + Math.sin(this.yaw) * 28,
      hoverY + 0.6,
      this.pos.z + Math.cos(this.yaw) * 28,
    );
    this.camPos.lerp(desiredPos, Math.min(1, dt * 5));
    this.camLook.lerp(desiredLook, Math.min(1, dt * 5));
    this.hooks.camera.up.set(0, 1, 0);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(this.camLook);
  }

  private updateGameOverOrbit(dt: number, elapsed: number): void {
    const a = elapsed * 0.55;
    const desired = new THREE.Vector3(
      this.pos.x + Math.cos(a) * 14,
      Math.max(8, this.pos.y + 7),
      this.pos.z + Math.sin(a) * 14,
    );
    this.camPos.lerp(desired, Math.min(1, dt * 3));
    this.hooks.camera.up.set(0, 1, 0);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(this.pos);
  }

  private snapCamera(): void {
    this.hooks.camera.fov = this.cameraView === 'fpv' ? 74 : 58;
    this.hooks.camera.near = 0.2;
    this.hooks.camera.far = 24000;
    this.hooks.camera.updateProjectionMatrix();
    const back = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.camPos.set(this.pos.x - back.x * 4.6, this.pos.y + 1.7, this.pos.z - back.z * 4.6);
    this.camLook.set(this.pos.x + back.x * 20, this.pos.y + 0.5, this.pos.z + back.z * 20);
    this.hooks.camera.up.set(0, 1, 0);
    this.hooks.camera.position.copy(this.camPos);
    this.hooks.camera.lookAt(this.camLook);
  }

  private finishGame(reason: string): void {
    this.phase = 'gameover';
    this.endReason = reason;
    this.keys.clear();
    this.mouseFireHeld = false;
    this.releasePointerLock();
    this.emitHud();
  }

  // ── VFX & Cleanup Helpers ──
  private spawnSparkBurst(x: number, y: number, z: number, mat: THREE.Material, count: number): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.assets.sparkGeo, mat);
      mesh.position.set(x, y, z);
      this.root.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.8 + Math.random() * 6.5;
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(a) * spd, (Math.random() - 0.3) * 6.5, Math.sin(a) * spd),
        age: 0,
        life: 0.45 + Math.random() * 0.25,
        startScale: 1.0,
        endScale: 0.05,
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
    const mesh = new THREE.Mesh(this.assets.ringPulseGeo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(startScale);
    this.root.add(mesh);
    this.particles.push({
      mesh,
      vel: new THREE.Vector3(0, 0.08, 0),
      age: 0,
      life: 0.48,
      startScale,
      endScale,
      ring: true,
    });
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
      if (!p.ring) p.vel.y -= 5.2 * dt;
      p.mesh.scale.setScalar(p.startScale + (p.endScale - p.startScale) * t);
    }
  }

  private clearGhosts(): void {
    for (const g of this.ghosts) {
      this.root.remove(g.mesh.root, g.leftTrail.mesh, g.rightTrail.mesh);
      g.leftTrail.dispose();
      g.rightTrail.dispose();
    }
    this.ghosts = [];
  }

  private clearDynamicEntities(): void {
    this.clearGhosts();
    for (const m of this.missiles) this.root.remove(m.mesh);
    for (const b of this.pulseBolts) this.root.remove(b.mesh);
    for (const e of this.empMines) this.root.remove(e.handle.group);
    for (const p of this.particles) this.root.remove(p.mesh);
    this.missiles = [];
    this.pulseBolts = [];
    this.empMines = [];
    this.particles = [];
  }

  private projectToScreen(worldPt: THREE.Vector3): DroneScreenMarker {
    const camSpace = worldPt.clone().applyMatrix4(this.hooks.camera.matrixWorldInverse);
    const inFront = camSpace.z < -0.5;
    const ndc = worldPt.clone().project(this.hooks.camera);
    let sx = (ndc.x + 1) * 0.5;
    let sy = (1 - ndc.y) * 0.5;
    if (!inFront) {
      sx = 1 - sx;
      sy = 1 - sy;
    }
    const onScreen = inFront && sx >= 0.08 && sx <= 0.92 && sy >= 0.12 && sy <= 0.88;
    const dirX = sx - 0.5;
    const dirY = sy - 0.5;
    const edgeAngleDeg = Math.round((Math.atan2(dirX, -dirY) * 180) / Math.PI);
    let clampedX = sx;
    let clampedY = sy;
    if (!onScreen) {
      const len = Math.max(1e-4, Math.hypot(dirX, dirY));
      const ux = dirX / len;
      const uy = dirY / len;
      const scale = Math.min(0.42 / Math.max(0.001, Math.abs(ux)), 0.36 / Math.max(0.001, Math.abs(uy)));
      clampedX = 0.5 + ux * scale;
      clampedY = 0.5 + uy * scale;
    }
    return {
      x: clampedX,
      y: clampedY,
      onScreen,
      edgeAngleDeg,
      altDeltaM: Math.round(worldPt.y - this.pos.y),
    };
  }

  getHudSnapshot(): DroneHudSnapshot {
    const coursePts = this.activeCourse();
    const ringTarget = coursePts[this.activeRingIdx];
    const primaryGhost = this.ghosts.find((g) => g.id === this.lockTargetId) ?? this.ghosts[0] ?? null;

    const focusPt =
      this.mode === 'dogfight' && primaryGhost
        ? primaryGhost.pos
        : new THREE.Vector3(ringTarget.x, ringTarget.y, ringTarget.z);
    const targetName =
      this.mode === 'dogfight'
        ? primaryGhost
          ? primaryGhost.name
          : `等待第 ${this.wave + 1} 波幽灵机`
        : ringTarget.label;

    const dx = focusPt.x - this.pos.x;
    const dz = focusPt.z - this.pos.z;
    const targetDistM = Math.round(focusPt.distanceTo(this.pos));
    const desiredYaw = Math.atan2(dx, dz);
    let bearing = desiredYaw - this.yaw;
    while (bearing > Math.PI) bearing -= Math.PI * 2;
    while (bearing < -Math.PI) bearing += Math.PI * 2;

    const enemies: DogfightEnemyMarker[] =
      this.mode === 'dogfight'
        ? this.ghosts.map((g) => ({
            id: g.id,
            name: g.name,
            tier: g.tier,
            hpPct: Math.max(0, Math.round((g.hp / g.maxHp) * 100)),
            distM: Math.round(g.pos.distanceTo(this.pos)),
            locked: this.lockTargetId === g.id && this.lockProgress >= 0.99,
            locking: this.lockTargetId === g.id && this.lockProgress > 0.05 && this.lockProgress < 0.99,
            screen: this.projectToScreen(g.pos),
          }))
        : [];

    const speed = this.vel.length();
    return {
      mode: this.mode,
      course: this.course,
      phase: this.phase,
      skyPreset: this.skyPreset,
      cameraView: this.cameraView,
      pointerLocked: this.pointerLocked,
      score: Math.floor(this.score),
      timeLeftSec: this.timeLeftSec,
      durationSec: Math.max(1, Math.round(this.durationSec)),
      speedKmh: Math.round(speed * 3.6),
      speedRatio: Math.max(0, Math.min(1, (speed - 14) / 22)),
      altitudeM: Math.round(this.pos.y),
      pitchDeg: Math.round((this.pitch * 180) / Math.PI),
      rollDeg: Math.round((this.visualRoll * 180) / Math.PI),
      turboPct: Math.round(this.turbo),
      hull: this.hull,
      maxHull: this.maxHull,
      combo: this.combo,
      maxCombo: this.maxCombo,
      lap: this.lap,
      ringsPassed: this.ringsPassed,
      bullseyeCount: this.bullseyeCount,
      ringIndexInLap: this.activeRingIdx + 1,
      totalRingsPerLap: coursePts.length,
      targetName,
      targetDistM,
      targetBearingDeg: Math.round((bearing * 180) / Math.PI),
      targetScreen: this.projectToScreen(focusPt),
      wave: this.wave,
      kills: this.kills,
      radarLockPct: Math.round(this.lockProgress * 100),
      radarLocked: this.lockProgress >= 0.99 && this.missileCooldownSec <= 0,
      missileCooldownSec: this.missileCooldownSec,
      slipstreamActive: this.slipstreamActive,
      enemies,
      proximityLabel: this.proximityLabelTimer > 0 ? this.proximityLabel : '',
      boundaryWarn: this.boundaryWarn,
      callout: this.calloutTimer > 0 ? this.callout : null,
      endReason: this.endReason,
    };
  }

  private emitHud(): void {
    this.hooks.onHudUpdate(this.getHudSnapshot());
  }

  dispose(): void {
    this.releasePointerLock();
    this.unbindEvents();
    this.clearDynamicEntities();
    this.leftTrail.dispose();
    this.rightTrail.dispose();
    this.hooks.scene.remove(this.root);
    this.assets.dispose();
    this.hooks.camera.up.set(0, 1, 0);
  }
}
