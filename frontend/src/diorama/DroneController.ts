import * as THREE from 'three';
import { dioramaColliderAabb, dioramaCollidersOfKind } from '@aitown/shared';
import type { DioramaTimeOfDay, DioramaWeather } from './dioramaPalette.js';
import {
  DroneAssets,
  DroneRibbonTrail,
  type CinewhoopDroneHandle,
} from './droneAssets.js';

export type DroneMode = 'ring_rush' | 'airdrop';
type DronePhase = 'ready' | 'running' | 'paused' | 'gameover';
export type DroneSkyPreset = 'day' | 'dusk' | 'night' | 'rain';
type DroneCameraView = 'third' | 'fpv';

interface DroneCallout {
  id: number;
  text: string;
  tone: 'cyan' | 'gold' | 'emerald' | 'rose';
}

export interface DroneScreenMarker {
  /** Normalized screen coordinates 0..1 */
  x: number;
  y: number;
  onScreen: boolean;
  /** Angle in degrees pointing toward target when off-screen (0 = up, 90 = right) */
  edgeAngleDeg: number;
  /** Altitude delta (targetY - droneY) in meters so HUD can prompt ↑ Climb or ↓ Dive */
  altDeltaM: number;
}

export interface DroneHudSnapshot {
  mode: DroneMode;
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
  // Mode 2: 90s Rooftop Airdrop
  dropsHit: number;
  targetName: string;
  targetDistM: number;
  targetBearingDeg: number; // relative to drone heading (-180..+180)
  targetScreen: DroneScreenMarker;
  dropLocked: boolean;
  dropCooldownSec: number;
  // Live feedback
  proximityLabel: string;
  boundaryWarn: boolean;
  callout: DroneCallout | null;
  endReason: string;
}

// =============================================================================
// 1. CURATED 3D CHENGDU LANDMARK COURSES (VERIFIED CLEAR OF ALL 37 BUILDINGS)
// =============================================================================

interface RingWaypoint {
  x: number;
  y: number;
  z: number;
  label: string;
}

/**
 * 20-Ring Seamless Endless 3D Loop weaving every iconic vertical tier of the
 * 332x332m Chengdu 9-block diorama:
 *   B5 Launch -> B2 Mall/IMAX 5m Canyon -> B1 39m Spiral Climb to 66m Skyline Overlook
 *   -> High-Altitude Gravity Dive through B8 Twin Tower Gap -> 4.5m Water Skim over B9 Lake
 *   -> B3 Concert Hall Rooftop -> B5 Finish/Lap Gate!
 */
const RING_RUSH_COURSE: readonly RingWaypoint[] = [
  { x: 0, y: 10, z: 10, label: 'B5 口袋公园起飞门' },
  { x: -22, y: 11, z: -18, label: 'B5 篮球场上空' },
  { x: -6, y: 12, z: -52, label: '北大街低空冲刺' },
  { x: 12, y: 13, z: -108, label: '万象汇 · IMAX 峡谷缝' },
  { x: -32, y: 21, z: -148, label: '北外环花墙拉升' },
  { x: -72, y: 29, z: -118, label: '逼近 B1 写字楼' },
  { x: -120, y: 39, z: -82, label: 'B1 摩天楼螺旋爬升' },
  { x: -146, y: 53, z: -118, label: '云端高空拉升' },
  { x: -116, y: 66, z: -146, label: '66m 云端全城俯瞰' },
  { x: -52, y: 54, z: -84, label: '俯冲起跳点' },
  { x: -52, y: 31, z: 8, label: '西大街高空大俯冲' },
  { x: -28, y: 20, z: 52, label: '南大街低空拉平' },
  { x: 1, y: 16, z: 88, label: 'B8 梧桐双子塔楼缝' },
  { x: 46, y: 10, z: 112, label: '冲向 B9 滨水大湖' },
  { x: 93, y: 4.5, z: 112, label: 'B9 滨水湖面掠水疾行' },
  { x: 146, y: 12, z: 72, label: '东外环花坛墙拉升' },
  { x: 112, y: 22, z: 18, label: 'B6 老火锅屋顶群' },
  { x: 92, y: 26, z: -74, label: 'B3 现代音乐厅屋顶' },
  { x: 52, y: 18, z: -32, label: '东大街俯冲回切' },
  { x: 16, y: 12, z: 18, label: 'B5 中心冲线拱门' },
];

interface AirdropSite {
  name: string;
  x: number;
  y: number;
  z: number;
}

const AIRDROP_SITES: readonly AirdropSite[] = [
  { name: 'B2 太平洋 IMAX 影城屋顶', x: 28, y: 16.05, z: -114 },
  { name: 'B2 万象汇空中露台', x: -16, y: 18.05, z: -114 },
  { name: 'B1 12F 写字楼顶楼停机坪', x: -119, y: 39.05, z: -117 },
  { name: 'B3 现代音乐厅屋顶', x: 88, y: 18.05, z: -117 },
  { name: 'B5 街角篮球场中圈', x: -21.5, y: 0.24, z: -22.5 },
  { name: 'B9 滨水公园木栈桥', x: 94, y: 0.8, z: 110 },
  { name: 'B8 梧桐双子塔西塔顶', x: -30, y: 24.05, z: 78 },
  { name: 'B6 老火锅楼天台', x: 81, y: 13.05, z: -23 },
  { name: 'B4 农贸市场大屋顶', x: -115, y: 13.05, z: -15 },
  { name: 'B7 教培中心屋顶', x: -126, y: 15.05, z: 82 },
];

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

interface ActiveCrate {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  dropAltM: number;
  targetIdx: number;
  group: THREE.Group;
  chute: THREE.Group;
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
// 2. MAIN 3D FPV CINEWHOOP CONTROLLER
// =============================================================================

interface DroneControllerHooks {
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

  // Real 3D city collision & proximity tables (directly from @aitown/shared)
  private readonly buildings: BuildingBox[];
  private readonly trees: TreeCyl[];

  // Mode 1 visuals (20 glowing portal rings + 12 volumetric flowing 3D guide beads!)
  private readonly ringMeshes: Array<ReturnType<DroneAssets['buildEnergyRing']>> = [];
  private readonly activeGuideBeads: THREE.Mesh[] = [];
  private readonly nextGuideBeads: THREE.Mesh[] = [];

  // Mode 2 visuals (rooftop helipad + 82m sky pillar + physics-predicted ground reticle)
  private readonly airdropTarget: ReturnType<DroneAssets['buildAirdropTarget']>;
  private readonly dropReticle: ReturnType<DroneAssets['buildDropReticle']>;
  private crates: ActiveCrate[] = [];
  private particles: DroneParticle[] = [];

  // Core game state
  private mode: DroneMode = 'ring_rush';
  private phase: DronePhase = 'ready';
  private skyPreset: DroneSkyPreset = 'day';
  private cameraView: DroneCameraView = 'third';
  private pointerLocked = false;

  // 6-DoF semi-stabilized Cinewhoop kinematics
  private pos = new THREE.Vector3(-4, 7.5, 24);
  private vel = new THREE.Vector3();
  private yaw = Math.PI; // Facing North (-Z) toward B5 plaza & B2 Mall
  private pitch = 0; // -65°..+65°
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
  private lap = 1;
  private ringsPassed = 0;
  private bullseyeCount = 0;
  private activeRingIdx = 0;
  private prevRingDistSigned = 1;
  private dropsHit = 0;
  private activeSiteIdx = 0;
  private dropCooldownSec = 0;
  private dropLocked = false;
  private predictedDropPos = new THREE.Vector3();

  private calloutSeq = 0;
  private callout: DroneCallout | null = null;
  private calloutTimer = 0;
  private endReason = '';
  private hudEmitAccum = 0;

  // Input state
  private keys = new Set<string>();

  constructor(hooks: DroneControllerHooks) {
    this.hooks = hooks;
    this.root.name = 'drone_flight_root';
    this.hooks.scene.add(this.root);

    this.root.add(this.assets.skyDome.mesh);

    this.drone = this.assets.buildCinewhoopDrone();
    this.root.add(this.drone.root);

    this.leftTrail = new DroneRibbonTrail(28, 0.09, '#22d3ee');
    this.rightTrail = new DroneRibbonTrail(28, 0.09, '#22d3ee');
    this.root.add(this.leftTrail.mesh, this.rightTrail.mesh);

    this.droneLight = new THREE.PointLight('#e0f2fe', 2.0, 22, 1.5);
    this.root.add(this.droneLight);

    // Preload real 3D building & tree colliders from @aitown/shared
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

    // Build all 20 course rings oriented smoothly along their tangent!
    for (let i = 0; i < RING_RUSH_COURSE.length; i++) {
      const curr = RING_RUSH_COURSE[i];
      const next = RING_RUSH_COURSE[(i + 1) % RING_RUSH_COURSE.length];
      const ring = this.assets.buildEnergyRing();
      ring.group.position.set(curr.x, curr.y, curr.z);
      ring.group.lookAt(next.x, next.y, next.z);
      this.root.add(ring.group);
      this.ringMeshes.push(ring);
    }

    // Volumetric animated 3D glowing guide beads streaming from Drone -> Active Ring (8 cyan) & Active -> Next Ring (4 gold)!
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

    // Build Mode 2 Rooftop Airdrop Target & Dynamic Reticle
    this.airdropTarget = this.assets.buildAirdropTarget();
    this.dropReticle = this.assets.buildDropReticle();
    this.root.add(this.airdropTarget.group, this.dropReticle.group);

    this.applySkyPreset(this.skyPreset);
    this.resetToReady(this.mode);
    this.bindEvents();
  }

  setMode(mode: DroneMode): void {
    this.mode = mode;
    if (this.phase === 'ready') {
      this.resetToReady(mode);
    } else {
      this.startRun(mode);
    }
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

  resetToReady(mode: DroneMode = this.mode): void {
    this.mode = mode;
    this.phase = 'ready';
    this.releasePointerLock();
    this.clearDynamicEntities();
    this.keys.clear();

    this.pos.set(-4, 9.5, 24);
    this.vel.set(0, 0, 0);
    this.yaw = Math.atan2(0 - -4, 10 - 24); // Aim toward Ring #1 / North Plaza
    this.pitch = -0.06;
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
    this.dropsHit = 0;
    this.activeSiteIdx = 0;
    this.dropCooldownSec = 0;
    this.dropLocked = false;
    this.timeLeftSec = mode === 'ring_rush' ? 28 : 90;
    this.callout = null;
    this.calloutTimer = 0;
    this.endReason = '';
    this.proximityLabel = '';
    this.boundaryWarn = false;

    this.drone.root.visible = this.cameraView === 'third';
    this.syncModeVisualVisibility();
    this.updateRingStates();
    this.syncAirdropTargetPos();
    this.leftTrail.reset(this.pos);
    this.rightTrail.reset(this.pos);
    this.snapCamera();
    this.emitHud();
  }

  startRun(mode: DroneMode = this.mode): void {
    this.resetToReady(mode);
    this.phase = 'running';
    if (mode === 'airdrop') {
      this.pos.set(-4, 24, 24);
      this.activeSiteIdx = Math.floor(Math.random() * AIRDROP_SITES.length);
      this.syncAirdropTargetPos();
      const tgt = AIRDROP_SITES[this.activeSiteIdx];
      this.yaw = Math.atan2(tgt.x - this.pos.x, tgt.z - this.pos.z);
    } else {
      const r0 = RING_RUSH_COURSE[0];
      this.yaw = Math.atan2(r0.x - this.pos.x, r0.z - this.pos.z);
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
    this.airdropTarget.group.visible = !isRing;
    this.dropReticle.group.visible = !isRing;
  }

  private currentRingRadius(): number {
    // Q7=A: Lap 1 generous 5.5m radius (11m dia) -> Lap 2 4.6m -> Lap 3+ 3.9m challenge!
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
      if (i === this.activeRingIdx) rm.setState('active');
      else if (i === (this.activeRingIdx + 1) % n) rm.setState('next');
      else rm.setState('dim');
    }
  }

  private syncAirdropTargetPos(): void {
    const s = AIRDROP_SITES[this.activeSiteIdx];
    this.airdropTarget.group.position.set(s.x, s.y, s.z);
  }

  private pushCallout(text: string, tone: DroneCallout['tone']): void {
    this.callout = { id: ++this.calloutSeq, text, tone };
    this.calloutTimer = 1.45;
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

    if (k === 'f' && this.mode === 'airdrop') {
      e.preventDefault();
      if (!e.repeat) this.triggerDropCrate();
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
    this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sens, -1.12, 1.12); // ±64° anti-nausea clamp
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.phase !== 'running') return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    if (e.button === 0) {
      if (!this.pointerLocked) {
        this.requestMouseControl();
      } else if (this.mode === 'airdrop') {
        this.triggerDropCrate();
      }
    }
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.hooks.domElement;
    this.emitHud();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown, { capture: true });
    window.addEventListener('keyup', this.onKeyUp, { capture: true });
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private unbindEvents(): void {
    window.removeEventListener('keydown', this.onKeyDown, { capture: true });
    window.removeEventListener('keyup', this.onKeyUp, { capture: true });
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }

  // ===========================================================================
  // 3. PHYSICS-PREDICTED AIRDROP PARABOLA & CRATE LAUNCH
  // ===========================================================================

  private computePredictedDropPoint(targetPadY: number, out: THREE.Vector3): void {
    // Simulates the exact same drag + parachute descent used by ActiveCrate!
    const px = this.pos.x;
    const py = this.pos.y - 0.4;
    const pz = this.pos.z;
    let vx = this.vel.x * 0.72;
    let vy = Math.min(0, this.vel.y * 0.5) - 2.0;
    let vz = this.vel.z * 0.72;
    let x = px;
    let y = py;
    let z = pz;
    const step = 0.05;
    for (let i = 0; i < 160; i++) {
      const t = i * step;
      const drag = t > 0.35 ? 1.15 : 0.35;
      vx *= Math.max(0, 1 - drag * step);
      vz *= Math.max(0, 1 - drag * step);
      const termVy = t > 0.35 ? -11.5 : -24;
      vy = Math.max(termVy, vy - 22 * step);
      x += vx * step;
      y += vy * step;
      z += vz * step;
      if (y <= targetPadY) break;
    }
    out.set(x, targetPadY, z);
  }

  private triggerDropCrate(): void {
    if (this.mode !== 'airdrop' || this.dropCooldownSec > 0) return;
    this.dropCooldownSec = 1.0;
    const { group, chute } = this.assets.buildParachuteCrate();
    const startPos = this.pos.clone().add(new THREE.Vector3(0, -0.4, 0));
    group.position.copy(startPos);
    this.root.add(group);
    const site = AIRDROP_SITES[this.activeSiteIdx];
    this.crates.push({
      pos: startPos,
      vel: new THREE.Vector3(this.vel.x * 0.72, Math.min(0, this.vel.y * 0.5) - 2.0, this.vel.z * 0.72),
      age: 0,
      dropAltM: Math.max(1, this.pos.y - site.y),
      targetIdx: this.activeSiteIdx,
      group,
      chute,
    });
    this.emitHud();
  }

  // ===========================================================================
  // 4. PER-FRAME UPDATE (60FPS CINEWHOOP FLIGHT + RINGS + AIRDROP + VFX)
  // ===========================================================================

  update(rawDt: number, elapsed: number): void {
    const dt = Math.min(0.05, rawDt);
    this.assets.skyDome.mesh.position.set(this.hooks.camera.position.x, 0, this.hooks.camera.position.z);
    this.assets.skyDome.mesh.rotation.y = elapsed * 0.006;

    // Spin 4 Cinewhoop rotors continuously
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
    this.updateCrates(dt);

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
    if (this.dropCooldownSec > 0) this.dropCooldownSec = Math.max(0, this.dropCooldownSec - dt);
    if (this.combo > 1) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) this.combo = 1;
    }

    if (this.timeLeftSec <= 0) {
      this.finishGame(this.mode === 'ring_rush' ? '检查点倒计时结束' : '90 秒高空空投挑战结束');
      return;
    }

    this.updateFlightPhysics(dt, elapsed);
    this.resolveWorldCollisionsAndProximity(dt);

    if (this.mode === 'ring_rush') {
      this.updateRingRush(dt, elapsed);
    } else {
      this.updateAirdropMode(elapsed);
    }

    this.updateDroneVisualsAndCamera(dt, elapsed);

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private updateFlightPhysics(dt: number, _elapsed: number): void {
    // Intuitive 1-hand steering: A/D smoothly bank-turn left/right (just like arcade flight!) + ←/→/↑/↓ + Mouse Pointer Lock!
    const steerInput =
      (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0) -
      (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0);
    if (steerInput !== 0) {
      this.yaw += steerInput * 2.15 * dt;
    }
    if (this.keys.has('arrowup')) this.pitch = Math.min(1.12, this.pitch + 1.45 * dt);
    if (this.keys.has('arrowdown')) this.pitch = Math.max(-1.12, this.pitch - 1.45 * dt);

    const fwdInput = (this.keys.has('w') ? 1 : 0) - (this.keys.has('s') ? 1 : 0);
    // Gentle lateral bank-carve paired with A/D turning so banking around skyscrapers feels silky & natural
    const strafeInput = -steerInput * 0.28;
    const vertInput =
      (this.keys.has(' ') || this.keys.has('e') ? 1 : 0) -
      (this.keys.has('q') || this.keys.has('c') || this.keys.has('control') ? 1 : 0);

    const wantBoost = this.keys.has('shift') && this.turbo > 4 && (fwdInput > 0 || steerInput !== 0);
    if (wantBoost) {
      this.turbo = Math.max(0, this.turbo - dt * 36);
    } else {
      this.turbo = Math.min(100, this.turbo + dt * 15);
    }

    // Lap speed progression in Ring Rush (+10% per lap)
    const lapMul = this.mode === 'ring_rush' ? 1 + Math.min(0.4, (this.lap - 1) * 0.1) : 1;
    const baseCruise = 21.5 * lapMul;
    const maxSpeed = (wantBoost ? 34.0 : baseCruise) * (1 + Math.max(0, -Math.sin(this.pitch)) * 0.28);

    // 3D Forward aim vector (Q2=A: point-and-fly climb/dive!) & horizontal right vector
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const fwd = new THREE.Vector3(sy * cp, sp, cy * cp).normalize();
    const right = new THREE.Vector3(-cy, 0, sy);

    const desiredVel = new THREE.Vector3();
    desiredVel.addScaledVector(fwd, fwdInput * maxSpeed);
    desiredVel.addScaledVector(right, strafeInput * baseCruise * 0.65);
    desiredVel.y += vertInput * 15.5;

    // Gravity Dive Boost: diving nose-down while flying forward adds exhilarating acceleration!
    if (fwdInput > 0 && sp < -0.22) {
      desiredVel.addScaledVector(fwd, -sp * 7.5);
    }

    // Crisp Cinewhoop response + automatic smooth Auto-Hover braking on release!
    const accelRate = fwdInput !== 0 || steerInput !== 0 || vertInput !== 0 ? 5.8 : 4.6;
    this.vel.lerp(desiredVel, Math.min(1, dt * accelRate));
    this.pos.addScaledVector(this.vel, dt);

    // Soft Perimeter & Altitude Ceiling Return (Q6=A: zero ugly hard walls!)
    const maxHoriz = 172;
    const maxAlt = 92;
    let out = false;
    if (Math.abs(this.pos.x) > maxHoriz || Math.abs(this.pos.z) > maxHoriz) {
      out = true;
      const pullX = -Math.sign(this.pos.x) * Math.max(0, Math.abs(this.pos.x) - maxHoriz);
      const pullZ = -Math.sign(this.pos.z) * Math.max(0, Math.abs(this.pos.z) - maxHoriz);
      this.vel.x += pullX * dt * 14;
      this.vel.z += pullZ * dt * 14;
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, -182, 182);
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, -182, 182);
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

    // Expressive clamped visual roll (±36°) & forward pitch tilt
    const targetRoll = THREE.MathUtils.clamp(-steerInput * 0.54, -0.62, 0.62);
    const targetVisPitch = THREE.MathUtils.clamp(fwdInput * 0.26 - this.pitch * 0.5, -0.58, 0.58);
    this.visualRoll += (targetRoll - this.visualRoll) * Math.min(1, dt * 10);
    this.visualPitch += (targetVisPitch - this.visualPitch) * Math.min(1, dt * 10);

    this.drone.thrusterMat.color.set(wantBoost ? '#fb923c' : '#22d3ee');
  }

  private resolveWorldCollisionsAndProximity(dt: number): void {
    const droneR = 0.72;
    const speed = this.vel.length();
    let nearFacade = false;

    for (const b of this.buildings) {
      if (this.pos.y - droneR > b.maxY + 2.6) continue;
      // Closest point on 3D building AABB
      const cx = THREE.MathUtils.clamp(this.pos.x, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(this.pos.z, b.minZ, b.maxZ);
      const cy = THREE.MathUtils.clamp(this.pos.y, 0, b.maxY);
      const dx = this.pos.x - cx;
      const dy = this.pos.y - cy;
      const dz = this.pos.z - cz;
      const dist = Math.hypot(dx, dy, dz);

      if (dist < droneR) {
        // Real 3D bounce off building wall or roof!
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

    // B9 Waterfront Lake Low-Altitude Water Skim VFX & Bonus! (Lake centered ~(93, 113), rx~26, rz~22)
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
    const curr = RING_RUSH_COURSE[idx];
    const next = RING_RUSH_COURSE[(idx + 1) % RING_RUSH_COURSE.length];
    const normal = new THREE.Vector3(next.x - curr.x, next.y - curr.y, next.z - curr.z).normalize();
    return (this.pos.x - curr.x) * normal.x + (this.pos.y - curr.y) * normal.y + (this.pos.z - curr.z) * normal.z;
  }

  private updateRingRush(_dt: number, elapsed: number): void {
    const curr = RING_RUSH_COURSE[this.activeRingIdx];
    const next = RING_RUSH_COURSE[(this.activeRingIdx + 1) % RING_RUSH_COURSE.length];
    const activeMesh = this.ringMeshes[this.activeRingIdx];

    // Rotate active bullseye inner ring & bounce overhead golden arrow beacon!
    activeMesh.inner.rotation.z = elapsed * 2.6;
    activeMesh.beacon.position.y = 1.55 + Math.sin(elapsed * 5.2) * 0.16;
    activeMesh.beacon.rotation.y = elapsed * 2.8;

    // Stream 8 luminous cyan guide beads from drone straight into the active portal ring!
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
      const s = 0.65 + Math.sin(t * Math.PI) * 0.7;
      bead.scale.setScalar(s);
    }
    // Stream 4 gold preview beads from active ring toward next ring so player sees upcoming turn!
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

    // Detect clean pass through active ring (either plane crossing within radius OR close center pass)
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

      this.activeRingIdx = (this.activeRingIdx + 1) % RING_RUSH_COURSE.length;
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

  private updateAirdropMode(elapsed: number): void {
    const site = AIRDROP_SITES[this.activeSiteIdx];
    const pulse = 0.94 + Math.sin(elapsed * 4.5) * 0.08;
    this.airdropTarget.ring.scale.set(pulse, pulse, 1);
    this.airdropTarget.beam.rotation.y = elapsed * 0.8;

    this.computePredictedDropPoint(site.y, this.predictedDropPos);
    this.dropReticle.group.position.set(this.predictedDropPos.x, site.y + 0.25, this.predictedDropPos.z);
    this.dropReticle.group.rotation.y = elapsed * 1.4;

    // Stretch glowing vertical laser sight from predicted rooftop drop ring up to drone altitude!
    const dropH = Math.max(1.5, this.pos.y - site.y);
    this.dropReticle.beam.scale.set(1, dropH, 1);
    this.dropReticle.beam.position.set(0, dropH * 0.5, 0);

    const predErr = Math.hypot(this.predictedDropPos.x - site.x, this.predictedDropPos.z - site.z);
    this.dropLocked = predErr <= 8.2;
    this.dropReticle.setLocked(this.dropLocked);
  }

  private updateCrates(dt: number): void {
    for (let i = this.crates.length - 1; i >= 0; i--) {
      const c = this.crates[i];
      c.age += dt;
      const drag = c.age > 0.35 ? 1.15 : 0.35;
      c.vel.x *= Math.max(0, 1 - drag * dt);
      c.vel.z *= Math.max(0, 1 - drag * dt);
      const termVy = c.age > 0.35 ? -11.5 : -24;
      c.vel.y = Math.max(termVy, c.vel.y - 22 * dt);
      c.pos.addScaledVector(c.vel, dt);
      c.group.position.copy(c.pos);

      // Smoothly unfold parachute canopy at 0.35s!
      const chuteTarget = c.age > 0.22 ? 1.0 : 0.1;
      const curS = c.chute.scale.x + (chuteTarget - c.chute.scale.x) * Math.min(1, dt * 10);
      c.chute.scale.setScalar(curS);
      c.group.rotation.y += dt * 1.6;

      const site = AIRDROP_SITES[c.targetIdx];
      const floorY = c.targetIdx === this.activeSiteIdx ? site.y : 0.16;
      if (c.pos.y <= floorY + 0.35 || c.age > 12) {
        const hitDist = Math.hypot(c.pos.x - site.x, c.pos.z - site.z);
        if (this.phase === 'running' && this.mode === 'airdrop' && c.targetIdx === this.activeSiteIdx && hitDist <= 8.6) {
          const bullseye = hitDist <= 3.4;
          const altMul = c.dropAltM >= 35 ? 2.5 : c.dropAltM >= 15 ? 1.5 : 1.0;
          const altTag = c.dropAltM >= 35 ? '高空甩投 ×2.5' : c.dropAltM >= 15 ? '中空精准 ×1.5' : '';
          this.dropsHit += 1;
          this.combo = bullseye ? Math.min(5, this.combo + 1) : Math.max(1, this.combo);
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          this.comboDecayTimer = 14;
          const base = bullseye ? 300 : 160;
          const pts = Math.round(base * altMul * this.combo);
          this.score += pts;
          if (bullseye) {
            this.bullseyeCount += 1;
            this.timeLeftSec = Math.min(99, this.timeLeftSec + 6.0);
            this.pushCallout(`🎯 正中红心！+${pts} ${altTag} · +6s`, 'gold');
            this.spawnSparkBurst(c.pos.x, floorY + 0.6, c.pos.z, this.assets.goldSparkMat, 18);
          } else {
            this.pushCallout(`📦 精准送达！+${pts} ${altTag}`, 'emerald');
            this.spawnSparkBurst(c.pos.x, floorY + 0.6, c.pos.z, this.assets.cyanSparkMat, 12);
          }
          // Pick a distant next rooftop site so player gets an exciting cross-town flight!
          const candidates = AIRDROP_SITES.map((s, idx) => ({ idx, d: Math.hypot(s.x - site.x, s.z - site.z) }))
            .filter((x) => x.idx !== this.activeSiteIdx && x.d > 75);
          const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? {
            idx: (this.activeSiteIdx + 1) % AIRDROP_SITES.length,
          };
          this.activeSiteIdx = pick.idx;
          this.syncAirdropTargetPos();
          this.emitHud();
        } else {
          this.spawnRingPulse(c.pos.x, Math.max(0.2, c.pos.y), c.pos.z, this.assets.waterMat, 0.4, 2.2);
        }
        this.root.remove(c.group);
        this.crates.splice(i, 1);
      }
    }
  }

  private updateDroneVisualsAndCamera(dt: number, _elapsed: number): void {
    // Invuln blink feedback
    const blinkHide = this.invulnTimer > 0 && Math.floor(this.invulnTimer * 16) % 2 === 0;
    this.drone.root.visible = this.cameraView === 'third' && !blinkHide;

    this.drone.root.position.copy(this.pos);
    this.drone.root.rotation.order = 'YXZ';
    this.drone.root.rotation.set(this.visualPitch, this.yaw, -this.visualRoll);
    this.drone.root.updateMatrixWorld(true);

    this.droneLight.position.set(this.pos.x, this.pos.y + 1.8, this.pos.z);

    // Stream twin dynamic 3D neon wingtip trails
    const boosting = this.keys.has('shift') && this.turbo > 4;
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

    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const fwd = new THREE.Vector3(sy * cp, sp, cy * cp).normalize();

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
    const hoverY = 9.5 + Math.sin(elapsed * 2.4) * 0.35;
    this.pos.set(-4, hoverY, 24);
    this.drone.root.position.copy(this.pos);
    this.drone.root.rotation.order = 'YXZ';
    this.drone.root.rotation.set(0.06, this.yaw + Math.sin(elapsed * 0.6) * 0.14, Math.sin(elapsed * 1.2) * 0.08);
    this.droneLight.position.set(this.pos.x, this.pos.y + 2, this.pos.z);

    // Also animate active ring beacon & guide beads in ready preview so the first ring is unmistakable!
    if (this.mode === 'ring_rush') {
      const curr = RING_RUSH_COURSE[0];
      const next = RING_RUSH_COURSE[1];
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
    }

    // Sweeping hero shot behind the hovering Cinewhoop drone overlooking B5 Plaza, B2 Mall/IMAX, and B1 Tower!
    const angle = this.yaw + Math.sin(elapsed * 0.4) * 0.25;
    const desiredPos = new THREE.Vector3(
      this.pos.x - Math.sin(angle) * 4.8,
      hoverY + 1.85,
      this.pos.z - Math.cos(angle) * 4.8,
    );
    const desiredLook = new THREE.Vector3(
      this.pos.x + Math.sin(this.yaw) * 26,
      hoverY + 0.8,
      this.pos.z + Math.cos(this.yaw) * 26,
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
    this.hooks.camera.far = 1100;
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
    this.releasePointerLock();
    this.emitHud();
  }

  // ── VFX Helpers ──
  private spawnSparkBurst(x: number, y: number, z: number, mat: THREE.Material, count: number): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.assets.sparkGeo, mat);
      mesh.position.set(x, y, z);
      this.root.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 5.2;
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.5 + Math.random() * 4.2, Math.sin(a) * spd),
        age: 0,
        life: 0.42 + Math.random() * 0.2,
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
      life: 0.45,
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
      if (!p.ring) p.vel.y -= 6.5 * dt;
      p.mesh.scale.setScalar(p.startScale + (p.endScale - p.startScale) * t);
    }
  }

  private clearDynamicEntities(): void {
    for (const c of this.crates) this.root.remove(c.group);
    for (const p of this.particles) this.root.remove(p.mesh);
    this.crates = [];
    this.particles = [];
  }

  getHudSnapshot(): DroneHudSnapshot {
    const targetObj =
      this.mode === 'ring_rush'
        ? RING_RUSH_COURSE[this.activeRingIdx]
        : AIRDROP_SITES[this.activeSiteIdx];
    const targetName =
      this.mode === 'ring_rush'
        ? RING_RUSH_COURSE[this.activeRingIdx].label
        : AIRDROP_SITES[this.activeSiteIdx].name;
    const dx = targetObj.x - this.pos.x;
    const dz = targetObj.z - this.pos.z;
    const targetDistM = Math.round(Math.hypot(dx, targetObj.y - this.pos.y, dz));
    const desiredYaw = Math.atan2(dx, dz);
    let bearing = desiredYaw - this.yaw;
    while (bearing > Math.PI) bearing -= Math.PI * 2;
    while (bearing < -Math.PI) bearing += Math.PI * 2;

    // Ace-Combat-style screen-space 3D projection of the active Ring / Airdrop Target!
    const worldPt = new THREE.Vector3(
      targetObj.x,
      this.mode === 'airdrop' ? targetObj.y + 4.5 : targetObj.y,
      targetObj.z,
    );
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

    const speed = this.vel.length();
    return {
      mode: this.mode,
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
      totalRingsPerLap: RING_RUSH_COURSE.length,
      dropsHit: this.dropsHit,
      targetName,
      targetDistM,
      targetBearingDeg: Math.round((bearing * 180) / Math.PI),
      targetScreen: {
        x: clampedX,
        y: clampedY,
        onScreen,
        edgeAngleDeg,
        altDeltaM: Math.round(targetObj.y - this.pos.y),
      },
      dropLocked: this.dropLocked,
      dropCooldownSec: Math.max(0, this.dropCooldownSec),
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
