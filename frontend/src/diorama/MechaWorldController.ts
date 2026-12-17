import * as THREE from 'three';
import {
  DIORAMA_MECHA_SILO,
  dioramaColliderAabb,
  dioramaCollidersOfKind,
  type MechaEnemyKind,
  type MechaEnemySyncItem,
  type MechaShockwaveEvent,
  type MechaWorldPhase,
  type MechaWorldSnapshot,
} from '@aitown/shared';
import { SIDEWALK_Y } from './dioramaInfrastructure';
import {
  MechaEnemyFactory,
  MechaSoundFx,
  buildCrimsonOperaMechaRig,
  buildMechaSiloMesh,
  type CrimsonMechaRig,
  type MechaEnemyRig,
  type MechaSiloHandle,
} from './mechaAssets';

export type MechaTeaseKind = 'glow' | 'steam' | 'siren';
export type MechaCameraMode = 'first' | 'third';

export interface MechaDamagePopup {
  id: number;
  text: string;
  xPct: number;
  yPct: number;
  tone: 'missile' | 'punch' | 'fire' | 'boss';
  age: number;
}

export interface MechaPilotHudSnapshot {
  phase: MechaWorldPhase;
  cameraMode: MechaCameraMode;
  riseProgress: number; // 0..1 during 6.5s mechanical-punk hydraulic ascent
  altitudeM: number;
  headingDeg: number;
  cockpitShakeX: number;
  cockpitShakeY: number;
  steamVeil: number; // 0..1 pressurized steam haze brushing across bridge glass
  altitudeLabel: string;
  wave: number;
  remainingInWave: number;
  score: number;
  kills: number;
  cityIntegrity: number; // 0..100
  mechaHp: number;
  mechaMaxHp: number;
  dashCd: number;
  punchCd: number;
  fireCharge: number; // 0..1
  fireActiveSec: number;
  bossHp: number;
  bossMaxHp: number;
  bossName: string;
  durationSec: number;
  muted: boolean;
  cursorXPct: number;
  cursorYPct: number;
  lockedTargetName: string | null;
  hitMarkerSeq: number;
  hitMarkerBig: boolean;
  callout: { text: string; tone: 'danger' | 'gold' | 'info' } | null;
  popups: MechaDamagePopup[];
}

interface ActiveEnemy {
  id: number;
  kind: MechaEnemyKind;
  rig: MechaEnemyRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  hitFlash: number;
  targetX: number;
  targetZ: number;
  orbitAngle: number;
  attackTimer: number;
  knockVx: number;
  knockVy: number;
  knockVz: number;
}

interface HomingMissile {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  targetId: number | null;
  tx: number;
  ty: number;
  tz: number;
  life: number;
  trailTimer: number;
}

interface VfxParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  life: number;
  maxLife: number;
  s0: number;
  s1: number;
}

interface VfxRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxRadius: number;
}

const SILO_X = DIORAMA_MECHA_SILO.cx; // -76
const SILO_Z = DIORAMA_MECHA_SILO.cz; // -76
const PARKED_Y = -10.25;
const DECK_TOP_Y = SIDEWALK_Y + 1.85;
const GROUND_Y = SIDEWALK_Y;
const MECHA_MAX_HP = 1000;
const RISE_TOTAL_SEC = 6.5;
const LAUNCH_STEP_X = -52;
const LAUNCH_STEP_Z = -52;

const BUILDING_AABBS = dioramaCollidersOfKind('building')
  .filter((b) => b.h >= 4)
  .map((b) => dioramaColliderAabb(b));

const CITY_TARGET_LANDMARKS: ReadonlyArray<{ name: string; x: number; z: number }> = [
  { name: '锦城万象汇商场', x: -16, z: -114 },
  { name: '老成都火锅楼', x: 81, z: -23 },
  { name: '天府科创写字楼', x: -119, z: -117 },
  { name: '太平洋IMAX影城', x: 28, z: -114 },
  { name: '中心口袋公园', x: -14, z: 24 },
  { name: '云朵咖啡烘焙', x: 26, z: -22 },
  { name: '蓉城现代音乐厅', x: 88, z: -117 },
];

export interface MechaWorldControllerOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  domElement: HTMLElement;
  onEmitTelemetry: (snapshot: MechaWorldSnapshot) => void;
  onShockwave: (ev: MechaShockwaveEvent) => void;
}

export class MechaWorldController {
  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly onEmitTelemetry: (snapshot: MechaWorldSnapshot) => void;
  private readonly onShockwave: (ev: MechaShockwaveEvent) => void;

  private readonly silo: MechaSiloHandle;
  private readonly mecha: CrimsonMechaRig;
  private readonly enemyFactory = new MechaEnemyFactory();
  private readonly fxGroup = new THREE.Group();
  private readonly sound = new MechaSoundFx();

  // Shared VFX geos/mats
  private readonly geoMissile = new THREE.ConeGeometry(0.28, 1.35, 6);
  private readonly geoParticle = new THREE.DodecahedronGeometry(0.45, 0);
  private readonly geoRing = new THREE.RingGeometry(0.75, 1.0, 30);
  private readonly matMissile = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#f97316',
    emissiveIntensity: 2.4,
    roughness: 0.25,
  });

  // Live mode & network state
  private pilotMode = false;
  private pilotAccountId: string | null = null;
  private pilotName: string | null = null;
  private onHudUpdate: ((hud: MechaPilotHudSnapshot) => void) | null = null;
  private remoteState: MechaWorldSnapshot | null = null;
  private lastRemoteShockSeq = 0;

  // Mecha physical pose (shared by pilot & interpolated by spectators)
  private phase: MechaWorldPhase = 'idle';
  private hatchOpen = 0;
  private mx: number = SILO_X;
  private my: number = PARKED_Y;
  private mz: number = SILO_Z;
  private myaw = 0;
  private aimYaw = 0;
  private walkCycle = 0;
  private moving = false;
  private dashing = false;
  private lastStepHalf = 0;

  // Launch & combat state (pilot authoritative)
  private riseTimer = 0;
  private wave = 1;
  private waveQueue: MechaEnemyKind[] = [];
  private spawnTimer = 0;
  private waveBreakTimer = 0;
  private score = 0;
  private kills = 0;
  private cityIntegrity = 100;
  private mechaHp = MECHA_MAX_HP;
  private durationSec = 0;
  private missileCd = 0;
  private missileSide: -1 | 1 = -1;
  private punchCd = 0;
  private punchTimer = 0;
  private dashCd = 0;
  private dashTimer = 0;
  private dashDirX = 0;
  private dashDirZ = 1;
  private fireCharge = 0.45;
  private fireActiveSec = 0;
  private fireTickTimer = 0;
  private fireTarget = new THREE.Vector3(SILO_X, 12, SILO_Z + 30);

  // Tease ambient state
  private teaseGlowTimer = 0;
  private teaseSirenTimer = 0;
  private ambientSteamTimer = 2.5;

  // Pilot input & juice
  private cameraMode: MechaCameraMode = 'first';
  private cockpitShakeX = 0;
  private cockpitShakeY = 0;
  private steamVeil = 0;
  private lastRatchetStep = -1;
  private keys = new Set<string>();
  private pointerNdc = new THREE.Vector2(0, 0.08);
  private cursorXPct = 50;
  private cursorYPct = 46;
  private mouseLeftDown = false;
  private lockedEnemy: ActiveEnemy | null = null;
  private shakeTrauma = 0;
  private hitStopTimer = 0;
  private hitMarkerSeq = 0;
  private hitMarkerBig = false;
  private callout: { text: string; tone: 'danger' | 'gold' | 'info'; timer: number } | null = null;
  private popups: MechaDamagePopup[] = [];
  private popupSeq = 1;
  private enemySeq = 1;
  private shockSeq = 1;
  private pendingShockwave: MechaShockwaveEvent | null = null;
  private telemetryTimer = 0;
  private hudTimer = 0;

  // Entities
  private readonly enemies = new Map<number, ActiveEnemy>();
  private readonly missiles: HomingMissile[] = [];
  private readonly particles: VfxParticle[] = [];
  private readonly rings: VfxRing[] = [];

  private readonly raycaster = new THREE.Raycaster();
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();

  constructor(opts: MechaWorldControllerOptions) {
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.domElement = opts.domElement;
    this.onEmitTelemetry = opts.onEmitTelemetry;
    this.onShockwave = opts.onShockwave;

    this.group.name = 'CrimsonMechaWorldSystem';
    this.geoMissile.rotateX(Math.PI / 2);
    this.geoRing.rotateX(-Math.PI / 2);

    this.silo = buildMechaSiloMesh();
    this.mecha = buildCrimsonOperaMechaRig();
    this.mecha.root.position.set(this.mx, this.my, this.mz);
    this.group.add(this.silo.group, this.mecha.root, this.fxGroup);
    this.scene.add(this.group);
  }

  // ===========================================================================
  // PUBLIC QUERIES & AMBIENT TEASE
  // ===========================================================================

  isPilotActive(): boolean {
    return this.pilotMode;
  }

  isEventLive(): boolean {
    return this.phase !== 'idle';
  }

  getMechaWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.mx, Math.max(GROUND_Y, this.my) + 7.5, this.mz);
  }

  triggerTease(kind: MechaTeaseKind, silentAudio = false): string {
    if (this.phase !== 'idle') return '';
    if (!silentAudio) this.sound.playTease(kind);

    if (kind === 'glow') {
      this.teaseGlowTimer = 4.2;
      this.spawnBurst(SILO_X, SIDEWALK_Y + 2.2, SILO_Z, '#facc15', 14, 4.5, 0.65);
      return '⚡ 井下猎人机甲启动神经桥接，驾驶舱金色舷窗与胸口反应堆骤然亮起！';
    }
    if (kind === 'steam') {
      for (const [dx, dz] of [[-4.8, -4.8], [4.8, -4.8], [-4.8, 4.8], [4.8, 4.8]]) {
        this.spawnBurst(SILO_X + dx, SIDEWALK_Y + 2.3, SILO_Z + dz, '#e2e8f0', 10, 5.2, 1.35, -3.5);
      }
      return '💨 川电 04 号整备井四隅泄压阀喷出滚滚白色蒸汽！';
    }
    this.teaseSirenTimer = 4.8;
    this.spawnRing(SILO_X, SIDEWALK_Y + 2.25, SILO_Z, '#ef4444', 9.5, 0.75);
    return '🚨 变电站红黄出击警报骤响！路过街坊纷纷抬头张望！';
  }

  // ===========================================================================
  // PILOT MODE LIFECYCLE (EXCLUSIVE COCKPIT)
  // ===========================================================================

  enterPilotMode(
    pilotAccountId: string,
    pilotName: string,
    onHudUpdate: (hud: MechaPilotHudSnapshot) => void,
  ): void {
    this.pilotMode = true;
    this.pilotAccountId = pilotAccountId;
    this.pilotName = pilotName;
    this.onHudUpdate = onHudUpdate;
    this.remoteState = null;

    this.clearCombatEntities();
    this.resetRunState();
    this.cameraMode = 'first';
    this.lastRatchetStep = -1;
    this.steamVeil = 0.85;
    this.phase = 'rising';
    this.riseTimer = 0;
    this.hatchOpen = 0;
    this.mx = SILO_X;
    this.my = PARKED_Y;
    this.mz = SILO_Z;
    this.myaw = Math.PI * 0.25;
    this.aimYaw = this.myaw;
    this.sound.playLaunchSequence();
    this.pushCallout('⚙ 驾驶舱神经桥接完成！重型井盖液压开启，正在缓缓升出地面…', 'gold', 5.8);

    this.applyCameraProjection();
    this.bindPilotInputs();
    this.emitTelemetryNow();
    this.emitHud();
  }

  private applyCameraProjection(): void {
    this.camera.fov = this.cameraMode === 'first' ? 68 : 52;
    this.camera.near = this.cameraMode === 'first' ? 0.35 : 0.6;
    this.camera.updateProjectionMatrix();
  }

  toggleCameraMode(): void {
    if (!this.pilotMode) return;
    this.cameraMode = this.cameraMode === 'first' ? 'third' : 'first';
    this.applyCameraProjection();
    this.mecha.headPivot.visible = this.cameraMode === 'third';
    this.pushCallout(
      this.cameraMode === 'first' ? '👁 已切换：第一人称驾驶舱舷窗视角 (V 切换)' : '🎥 已切换：第三人称巨型机甲全景视角 (V 切换)',
      'info',
      2.0,
    );
    this.emitHud();
  }

  exitPilotMode(): void {
    if (!this.pilotMode) return;
    this.unbindPilotInputs();
    this.pilotMode = false;
    this.onHudUpdate = null;
    this.keys.clear();
    this.mouseLeftDown = false;
    this.mecha.headPivot.visible = true;
    this.clearCombatEntities();
    this.returnToIdleDocked();
  }

  restartPilotRun(): void {
    if (!this.pilotMode || !this.pilotAccountId || !this.pilotName || !this.onHudUpdate) return;
    this.enterPilotMode(this.pilotAccountId, this.pilotName, this.onHudUpdate);
  }

  setMuted(muted: boolean): void {
    this.sound.setMuted(muted);
    this.emitHud();
  }

  triggerFireBreath(): void {
    if (!this.pilotMode || this.phase !== 'fighting') return;
    if (this.fireCharge < 1 || this.fireActiveSec > 0) return;
    this.fireCharge = 0;
    this.fireActiveSec = 3.2;
    this.fireTickTimer = 0;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.55);
    this.sound.playOperaFireBreath();
    this.pushCallout('🔥 胸口核能热浪炮 · 超载横扫苍穹！', 'gold', 3.0);
    this.emitShockwave(this.mx, this.mz, 16, 1.3, 'fire');
    this.emitHud();
  }

  private resetRunState(): void {
    this.wave = 1;
    this.waveQueue = [];
    this.spawnTimer = 0;
    this.waveBreakTimer = 0;
    this.score = 0;
    this.kills = 0;
    this.cityIntegrity = 100;
    this.mechaHp = MECHA_MAX_HP;
    this.durationSec = 0;
    this.missileCd = 0;
    this.punchCd = 0;
    this.punchTimer = 0;
    this.dashCd = 0;
    this.dashTimer = 0;
    this.fireCharge = 0.5;
    this.fireActiveSec = 0;
    this.shakeTrauma = 0;
    this.hitStopTimer = 0;
    this.popups = [];
    this.callout = null;
    this.pendingShockwave = null;
  }

  private returnToIdleDocked(): void {
    this.phase = 'idle';
    this.pilotAccountId = null;
    this.pilotName = null;
    this.hatchOpen = 0;
    this.mx = SILO_X;
    this.my = PARKED_Y;
    this.mz = SILO_Z;
    this.myaw = 0;
    this.aimYaw = 0;
    this.moving = false;
    this.dashing = false;
    this.punchTimer = 0;
    this.fireActiveSec = 0;
    this.mecha.fireBeamGroup.visible = false;
    this.mecha.thrusterFlameL.visible = false;
    this.mecha.thrusterFlameR.visible = false;
    this.mecha.root.position.set(this.mx, this.my, this.mz);
    this.mecha.root.rotation.set(0, 0, 0);
    this.mecha.torsoPivot.rotation.set(0, 0, 0);
  }

  // ===========================================================================
  // SPECTATOR REMOTE SYNC (ALL ONLINE PLAYERS WATCH THE SAME 3D MECHA LIVE!)
  // ===========================================================================

  applyRemoteSnapshot(snapshot: MechaWorldSnapshot): void {
    if (this.pilotMode) return;
    this.remoteState = snapshot;
    this.pilotAccountId = snapshot.pilotAccountId;
    this.pilotName = snapshot.pilotName;

    if (snapshot.phase === 'idle') {
      if (this.phase !== 'idle') {
        this.clearCombatEntities();
        this.returnToIdleDocked();
      }
      return;
    }

    if (this.phase === 'idle' && snapshot.phase === 'rising') {
      // First moment spectators witness the silo opening!
      this.sound.playLaunchSequence();
      this.spawnRing(SILO_X, SIDEWALK_Y + 2.2, SILO_Z, '#f97316', 12, 0.8);
    }

    this.phase = snapshot.phase;
    this.wave = snapshot.wave;
    this.cityIntegrity = snapshot.cityIntegrity;
    this.score = snapshot.score;

    // Trigger remote shockwave once per seq (visual ring + comedic knockback on nearby spectators/NPCs!)
    if (snapshot.shockwave && snapshot.shockwave.seq > this.lastRemoteShockSeq) {
      this.lastRemoteShockSeq = snapshot.shockwave.seq;
      this.spawnShockwaveVfx(snapshot.shockwave);
      this.onShockwave(snapshot.shockwave);
    }

    // Reconcile remote enemy rigs
    const seenIds = new Set<number>();
    for (const item of snapshot.enemies) {
      seenIds.add(item.id);
      let ent = this.enemies.get(item.id);
      if (!ent) {
        const rig = this.enemyFactory.create(item.kind);
        rig.root.position.set(item.x, item.y, item.z);
        this.fxGroup.add(rig.root);
        ent = {
          id: item.id,
          kind: item.kind,
          rig,
          x: item.x,
          y: item.y,
          z: item.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: item.yaw,
          hp: item.hpRatio * 100,
          maxHp: 100,
          hitFlash: item.hitFlash ? 0.12 : 0,
          targetX: item.x,
          targetZ: item.z,
          orbitAngle: 0,
          attackTimer: 0,
          knockVx: 0,
          knockVy: 0,
          knockVz: 0,
        };
        this.enemies.set(item.id, ent);
      } else {
        ent.targetX = item.x;
        ent.targetZ = item.z;
        ent.vx = item.x;
        ent.vy = item.y;
        ent.vz = item.z;
        ent.yaw = item.yaw;
        if (item.hitFlash) ent.hitFlash = 0.12;
      }
    }
    for (const [id, ent] of this.enemies) {
      if (!seenIds.has(id)) {
        this.spawnBurst(ent.x, ent.y, ent.z, '#f97316', 14, 8, 1.0);
        this.fxGroup.remove(ent.rig.root);
        this.enemies.delete(id);
      }
    }
  }

  // ===========================================================================
  // PILOT INPUT HANDLERS
  // ===========================================================================

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.pilotMode) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const k = e.key.toLowerCase();
    this.keys.add(k);
    if (e.code === 'Space') {
      e.preventDefault();
      this.tryIronFistPunch();
    } else if (k === 'f') {
      e.preventDefault();
      this.triggerFireBreath();
    } else if (k === 'v') {
      e.preventDefault();
      this.toggleCameraMode();
    } else if (e.key === 'Shift') {
      this.tryThrusterDash();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.pilotMode) return;
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    this.cursorXPct = Math.max(0, Math.min(100, nx * 100));
    this.cursorYPct = Math.max(0, Math.min(100, ny * 100));
    this.pointerNdc.set(nx * 2 - 1, -(ny * 2 - 1));
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.pilotMode || this.phase !== 'fighting') return;
    this.onPointerMove(e);
    if (e.button === 0) {
      this.mouseLeftDown = true;
      this.tryFireMissile();
    } else if (e.button === 2) {
      e.preventDefault();
      this.tryIronFistPunch();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.button === 0) this.mouseLeftDown = false;
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.pilotMode) e.preventDefault();
  };

  private bindPilotInputs(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointermove', this.onPointerMove);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  private unbindPilotInputs(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
  }

  // ===========================================================================
  // MAIN FRAME UPDATE (IDLE, PILOT, AND SPECTATOR SYNC)
  // ===========================================================================

  update(dt: number, elapsed: number, nightFactor: number): void {
    let simDt = dt;
    if (this.pilotMode && this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      simDt = dt * 0.14;
    }

    if (this.teaseGlowTimer > 0) this.teaseGlowTimer = Math.max(0, this.teaseGlowTimer - dt);
    if (this.teaseSirenTimer > 0) this.teaseSirenTimer = Math.max(0, this.teaseSirenTimer - dt);

    if (this.pilotMode) {
      this.updatePilotFrame(dt, simDt, elapsed);
    } else if (this.remoteState && this.remoteState.phase !== 'idle') {
      this.updateSpectatorFrame(dt, elapsed);
    } else {
      this.updateIdleDocked(dt, elapsed, nightFactor);
    }

    this.silo.update(elapsed, {
      hatchOpen: this.hatchOpen,
      elevatorY: this.phase === 'rising' ? this.my : GROUND_Y,
      alarmActive: this.phase === 'rising' || this.teaseSirenTimer > 0,
      nightFactor,
    });

    this.updateVfx(simDt);
  }

  private updateIdleDocked(dt: number, elapsed: number, nightFactor: number): void {
    this.mecha.root.position.set(SILO_X, PARKED_Y, SILO_Z);
    this.mecha.root.rotation.set(0, 0, 0);
    // Subtle menacing scan of the Crimson Opera face peering up beneath the grating
    this.mecha.headPivot.rotation.y = Math.sin(elapsed * 0.55) * 0.35;
    this.mecha.headPivot.rotation.x = -0.32;
    this.mecha.eyeMat.emissiveIntensity = this.teaseGlowTimer > 0 ? 5.2 : 2.2 + nightFactor * 1.8;
    this.mecha.flagMat.emissiveIntensity = this.teaseGlowTimer > 0 ? 1.5 : 0.35 + nightFactor * 0.4;
    this.mecha.fireBeamGroup.visible = false;
    this.mecha.thrusterFlameL.visible = false;
    this.mecha.thrusterFlameR.visible = false;

    // Gentle periodic steam puff from underground vents
    this.ambientSteamTimer -= dt;
    if (this.ambientSteamTimer <= 0) {
      this.ambientSteamTimer = 3.2 + Math.random() * 2.5;
      const sx = SILO_X + (Math.random() > 0.5 ? 4.8 : -4.8);
      const sz = SILO_Z + (Math.random() > 0.5 ? 4.8 : -4.8);
      this.spawnBurst(sx, SIDEWALK_Y + 2.2, sz, '#cbd5e1', 4, 2.2, 1.1, -2.0);
    }
  }

  private updateSpectatorFrame(dt: number, elapsed: number): void {
    const s = this.remoteState;
    if (!s) return;
    const k = Math.min(1, dt * 11);
    this.hatchOpen += (s.hatchOpen - this.hatchOpen) * k;
    this.mx += (s.x - this.mx) * k;
    this.my += (s.y - this.my) * k;
    this.mz += (s.z - this.mz) * k;
    this.myaw = this.lerpAngle(this.myaw, s.yaw, k);
    this.aimYaw = this.lerpAngle(this.aimYaw, s.aimYaw, k);
    this.walkCycle = s.walkCycle;
    this.moving = s.moving;
    this.dashing = s.dashing;
    this.punchTimer = s.punchTimer;
    this.fireActiveSec = s.fireBreathActive ? 1 : 0;
    this.fireTarget.set(s.fireTargetX, s.fireTargetY, s.fireTargetZ);

    this.applyMechaPose(elapsed);

    // Smoothly interpolate all synced sky/street enemies
    for (const ent of this.enemies.values()) {
      ent.x += (ent.vx - ent.x) * k;
      ent.y += (ent.vy - ent.y) * k;
      ent.z += (ent.vz - ent.z) * k;
      ent.rig.root.position.set(ent.x, ent.y, ent.z);
      ent.rig.root.rotation.y = ent.yaw;
      this.animateEnemyRig(ent, dt, elapsed);
    }
  }

  private updatePilotFrame(dt: number, simDt: number, elapsed: number): void {
    if (this.phase === 'rising') {
      this.riseTimer += dt;
      const t = this.riseTimer;

      // 0.0..1.4s: Heavy steel blast doors slowly grind open overhead + dense pressurized steam vents!
      this.hatchOpen = Math.min(1, t / 1.4);
      if (t < 5.75 && Math.random() < dt * 24) {
        const ang = Math.random() * Math.PI * 2;
        const r = 3.2 + Math.random() * 2.4;
        const steamY = Math.max(SIDEWALK_Y + 0.6, this.my + 9.2 + Math.random() * 2.8);
        this.spawnBurst(
          SILO_X + Math.cos(ang) * r,
          steamY,
          SILO_Z + Math.sin(ang) * r,
          '#e2e8f0',
          2,
          3.6,
          1.6,
          -3.2,
        );
      }

      if (t < 1.4) {
        this.my = PARKED_Y;
        this.shakeTrauma = 0.42;
        this.steamVeil = 0.78 - (t / 1.4) * 0.25;
      } else if (t < 5.75) {
        // 1.4..5.75s (4.35s): Slow mechanical-punk hydraulic climb with rhythmic piston jolts!
        const u = (t - 1.4) / 4.35;
        const smooth = u * u * (3 - 2 * u);
        // Subtle 7-stage mechanical ratchet pulses so you literally feel hydraulic teeth locking!
        const ratchetIdx = Math.floor((t - 1.4) / 0.62);
        if (ratchetIdx !== this.lastRatchetStep) {
          this.lastRatchetStep = ratchetIdx;
          this.shakeTrauma = Math.min(1, 0.52);
          // Steam puffs right across the cockpit flanks on each piston lock
          for (const side of [-1, 1]) {
            this.spawnBurst(
              SILO_X + Math.cos(this.aimYaw) * side * 3.4,
              this.my + 10.6,
              SILO_Z - Math.sin(this.aimYaw) * side * 3.4,
              '#f1f5f9',
              5,
              4.2,
              1.5,
              -3.8,
            );
          }
        } else {
          this.shakeTrauma = Math.max(0.24, this.shakeTrauma - dt * 0.9);
        }
        const microPulse = Math.sin(u * Math.PI * 14) * 0.04;
        this.my = PARKED_Y + (DECK_TOP_Y - PARKED_Y) * Math.min(1, smooth + microPulse * 0.15);
        this.steamVeil = Math.max(0.08, (1 - u) * 0.58 + Math.sin(t * 7) * 0.08);
        this.mecha.headPivot.rotation.x = -0.22 * (1 - smooth);
      } else {
        // 5.75..6.5s: Heavy top-deck lock-in + giant weighted step onto the Chengdu crossroad!
        const u = Math.min(1, (t - 5.75) / 0.75);
        this.mx = SILO_X + (LAUNCH_STEP_X - SILO_X) * u;
        this.mz = SILO_Z + (LAUNCH_STEP_Z - SILO_Z) * u;
        this.my = DECK_TOP_Y * (1 - u) + GROUND_Y * u + Math.sin(u * Math.PI) * 1.3;
        this.walkCycle += dt * 6.2;
        this.moving = true;
        this.shakeTrauma = Math.max(0.32, this.shakeTrauma - dt * 0.8);
        this.steamVeil = Math.max(0, (1 - u) * 0.2);
      }

      this.applyMechaPose(elapsed);
      this.mecha.headPivot.visible = this.cameraMode === 'third';
      this.updateRiseCamera(t, elapsed);

      if (t >= RISE_TOTAL_SEC) {
        this.mx = LAUNCH_STEP_X;
        this.my = GROUND_Y;
        this.mz = LAUNCH_STEP_Z;
        this.moving = false;
        this.steamVeil = 0;
        this.phase = 'fighting';
        this.shakeTrauma = 0.92;
        this.sound.playStomp();
        this.emitShockwave(this.mx, this.mz, 18, 1.4, 'stomp');
        this.beginWave(1);
      }
    } else if (this.phase === 'fighting') {
      this.durationSec += dt;
      this.steamVeil = Math.max(0, this.steamVeil - dt * 1.2);
      this.updatePilotControls(simDt, elapsed);
      this.updatePilotAim();
      this.updatePilotCombat(dt, simDt, elapsed);
      this.applyMechaPose(elapsed);
      this.mecha.headPivot.visible = this.cameraMode === 'third';
      this.updateCombatCamera(dt, elapsed);
    } else if (this.phase === 'victory' || this.phase === 'defeat') {
      // Hold heroic view over the community while settlement modal displays
      this.moving = false;
      this.fireActiveSec = 0;
      this.steamVeil = 0;
      this.applyMechaPose(elapsed);
      this.mecha.headPivot.visible = this.cameraMode === 'third';
      this.updateCombatCamera(dt, elapsed);
    }

    // Popups & callouts
    if (this.callout) {
      this.callout.timer -= dt;
      if (this.callout.timer <= 0) this.callout = null;
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].age += dt;
      this.popups[i].yPct -= dt * 8;
      if (this.popups[i].age > 0.9) this.popups.splice(i, 1);
    }

    // 15Hz Telemetry relay to server -> all online spectators watch in real time!
    this.telemetryTimer += dt;
    if (this.telemetryTimer >= 1 / 15) {
      this.telemetryTimer = 0;
      this.emitTelemetryNow();
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.045) {
      this.hudTimer = 0;
      this.emitHud();
    }
  }

  /**
   * 6.5s Slow Mechanical-Punk Launch Camera:
   * - First-Person (Default): Inside the Jaeger Conn-Pod looking through the porthole
   *   as the heavy blast doors grind open overhead, steam whooshes past the glass,
   *   hydraulic pistons vibrate, and you slowly rise above streetlamps & Chengdu rooftops!
   * - Third-Person (V toggle): Low-angle outside hero camera orbiting the rising giant.
   */
  private updateRiseCamera(t: number, elapsed: number): void {
    const vibX = (Math.sin(elapsed * 43) * 0.6 + Math.cos(elapsed * 71) * 0.4) * this.shakeTrauma;
    const vibY = (Math.cos(elapsed * 51) * 0.65 + Math.sin(elapsed * 83) * 0.35) * this.shakeTrauma;
    this.cockpitShakeX = vibX * 14;
    this.cockpitShakeY = vibY * 14;

    if (this.cameraMode === 'first') {
      const eye = this.mecha.getCockpitWorldPos(this.tmpV1);
      this.camera.position.set(eye.x + vibX * 0.22, eye.y + vibY * 0.22, eye.z);
      // Start looking UP toward the opening blast doors (+18°), smoothly leveling down onto Chengdu skyline!
      const riseU = Math.max(0, Math.min(1, (t - 0.8) / 4.8));
      const pitch = 0.34 * (1 - riseU) - 0.08 * riseU;
      const dist = 42;
      this.camera.lookAt(
        eye.x + Math.sin(this.aimYaw) * dist,
        eye.y + Math.sin(pitch) * dist + vibY * 0.5,
        eye.z + Math.cos(this.aimYaw) * dist,
      );
      return;
    }

    const headY = Math.max(GROUND_Y + 1.5, this.my + 11.4);
    const orbitAng = Math.PI * 0.25 + (t / RISE_TOTAL_SEC) * 0.65;
    const dist = 19 + Math.min(1, t / RISE_TOTAL_SEC) * 11;
    const camY =
      t < 1.6
        ? SIDEWALK_Y + 3.2
        : SIDEWALK_Y + 3.2 + Math.min(1, (t - 1.6) / 4.2) * 12.8;

    this.camera.position.set(
      this.mx + Math.sin(orbitAng) * dist + vibX * 0.3,
      camY + vibY * 0.3,
      this.mz + Math.cos(orbitAng) * dist,
    );
    this.camera.lookAt(this.mx, headY - 1.2, this.mz);
  }

  private updateCombatCamera(dt: number, elapsed: number): void {
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.5);
    const shake = this.shakeTrauma * this.shakeTrauma;
    const vibX = Math.sin(elapsed * 47) * shake;
    const vibY = Math.cos(elapsed * 59) * shake;
    const stepBob = this.moving && !this.dashing ? Math.sin(this.walkCycle * 2) * 0.18 : 0;
    this.cockpitShakeX = vibX * 16 + (this.punchTimer > 0 ? Math.sin((this.punchTimer / 0.45) * Math.PI) * -10 : 0);
    this.cockpitShakeY = vibY * 16 + stepBob * 22;

    if (this.cameraMode === 'first') {
      // True First-Person Jaeger Conn-Pod Bridge View (inside the 13m mecha's head looking out the porthole!)
      const eye = this.mecha.getCockpitWorldPos(this.tmpV1);
      const punchLunge = this.punchTimer > 0 ? Math.sin((this.punchTimer / 0.45) * Math.PI) * 0.45 : 0;
      this.camera.position.set(
        eye.x + Math.sin(this.aimYaw) * punchLunge + vibX * 0.28,
        eye.y + stepBob + vibY * 0.25,
        eye.z + Math.cos(this.aimYaw) * punchLunge,
      );
      const lookAhead = 56;
      const pitchRad = Math.max(-0.34, Math.min(0.56, this.pointerNdc.y * 0.52 - 0.06));
      this.camera.lookAt(
        eye.x + Math.sin(this.aimYaw) * lookAhead * Math.cos(pitchRad),
        eye.y + Math.sin(pitchRad) * lookAhead + vibY * 0.8,
        eye.z + Math.cos(this.aimYaw) * lookAhead * Math.cos(pitchRad),
      );
      return;
    }

    // Third-Person Over-the-Shoulder Towering Giant View
    const backDist = 27.5;
    const desiredX = this.mx - Math.sin(this.aimYaw) * backDist + Math.cos(this.aimYaw) * 3.8;
    const desiredZ = this.mz - Math.cos(this.aimYaw) * backDist - Math.sin(this.aimYaw) * 3.8;
    const desiredY = this.my + 15.8;

    const k = Math.min(1, dt * 7.5);
    this.camera.position.x += (desiredX - this.camera.position.x) * k + vibX * 0.65;
    this.camera.position.y += (desiredY - this.camera.position.y) * k + vibY * 0.55;
    this.camera.position.z += (desiredZ - this.camera.position.z) * k;

    const lookAhead = 38;
    const lookY = Math.max(2, this.my + 11.5 + this.pointerNdc.y * 18);
    this.camera.lookAt(
      this.mx + Math.sin(this.aimYaw) * lookAhead,
      lookY,
      this.mz + Math.cos(this.aimYaw) * lookAhead,
    );
  }

  private updatePilotControls(dt: number, _elapsed: number): void {
    if (this.missileCd > 0) this.missileCd = Math.max(0, this.missileCd - dt);
    if (this.punchCd > 0) this.punchCd = Math.max(0, this.punchCd - dt);
    if (this.punchTimer > 0) this.punchTimer = Math.max(0, this.punchTimer - dt);
    if (this.dashCd > 0) this.dashCd = Math.max(0, this.dashCd - dt);

    // Smooth steering of upper torso + camera orbit with mouse horizontal offset near screen edges
    if (Math.abs(this.pointerNdc.x) > 0.14) {
      const turnRate = (Math.abs(this.pointerNdc.x) - 0.14) * 2.35;
      this.aimYaw -= Math.sign(this.pointerNdc.x) * turnRate * dt;
    }

    let inFwd = 0;
    let inRight = 0;
    if (this.keys.has('w') || this.keys.has('arrowup')) inFwd += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) inFwd -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) inRight += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) inRight -= 1;

    let moveX = 0;
    let moveZ = 0;
    if (this.dashTimer > 0) {
      this.dashTimer = Math.max(0, this.dashTimer - dt);
      this.dashing = true;
      moveX = this.dashDirX * 44 * dt;
      moveZ = this.dashDirZ * 44 * dt;
    } else {
      this.dashing = false;
      if (inFwd !== 0 || inRight !== 0) {
        const len = Math.hypot(inFwd, inRight);
        const nf = inFwd / len;
        const nr = inRight / len;
        const fwdX = Math.sin(this.aimYaw);
        const fwdZ = Math.cos(this.aimYaw);
        const rightX = -Math.cos(this.aimYaw);
        const rightZ = Math.sin(this.aimYaw);
        const wx = fwdX * nf + rightX * nr;
        const wz = fwdZ * nf + rightZ * nr;
        const speed = 19.5;
        moveX = wx * speed * dt;
        moveZ = wz * speed * dt;
        this.myaw = this.lerpAngle(this.myaw, Math.atan2(wx, wz), Math.min(1, dt * 8));
        this.moving = true;
        this.walkCycle += dt * 4.4;

        // Every giant footstep emits a low rumble & comedic stomp shockwave!
        const halfStep = Math.floor(this.walkCycle / Math.PI);
        if (halfStep !== this.lastStepHalf) {
          this.lastStepHalf = halfStep;
          this.sound.playStomp();
          this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.16);
          this.emitShockwave(this.mx, this.mz, 12.5, 0.85, 'stomp');
        }
      } else {
        this.moving = false;
      }
    }

    if (moveX !== 0 || moveZ !== 0) {
      const next = this.resolveMechaBuildingSlide(this.mx + moveX, this.mz + moveZ);
      this.mx = next.x;
      this.mz = next.z;
    }

    if (this.mouseLeftDown) this.tryFireMissile();
  }

  private resolveMechaBuildingSlide(cx: number, cz: number): { x: number; z: number } {
    let x = Math.max(-158, Math.min(158, cx));
    let z = Math.max(-158, Math.min(158, cz));
    const r = 2.6;
    for (const b of BUILDING_AABBS) {
      if (x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r) {
        const penL = Math.abs(x - (b.minX - r));
        const penR = Math.abs(b.maxX + r - x);
        const penT = Math.abs(z - (b.minZ - r));
        const penB = Math.abs(b.maxZ + r - z);
        const m = Math.min(penL, penR, penT, penB);
        if (m === penL) x = b.minX - r;
        else if (m === penR) x = b.maxX + r;
        else if (m === penT) z = b.minZ - r;
        else z = b.maxZ + r;
      }
    }
    return { x, z };
  }

  private tryThrusterDash(): void {
    if (this.phase !== 'fighting' || this.dashCd > 0) return;
    this.dashCd = 2.4;
    this.dashTimer = 0.32;
    this.dashDirX = Math.sin(this.aimYaw);
    this.dashDirZ = Math.cos(this.aimYaw);
    this.sound.playMissile();
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.25);
    this.spawnBurst(this.mx, this.my + 7, this.mz, '#38bdf8', 14, 9, 1.2);
  }

  private updatePilotAim(): void {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const ray = this.raycaster.ray;

    let best: ActiveEnemy | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const ent of this.enemies.values()) {
      const center = this.tmpV1.set(ent.x, ent.y + (ent.kind === 'kaiju' ? 4.2 : 0), ent.z);
      const dSq = ray.distanceSqToPoint(center);
      const lockR = ent.rig.hitRadius * 2.15;
      if (dSq <= lockR * lockR) {
        const camD = this.camera.position.distanceTo(center);
        const score = Math.sqrt(dSq) * 3 + camD * 0.08;
        if (score < bestScore) {
          bestScore = score;
          best = ent;
        }
      }
    }
    this.lockedEnemy = best;

    if (best) {
      this.fireTarget.set(best.x, best.y + (best.kind === 'kaiju' ? 4.0 : 0), best.z);
    } else {
      ray.at(72, this.fireTarget);
      if (this.fireTarget.y < SIDEWALK_Y + 1) this.fireTarget.y = SIDEWALK_Y + 1;
    }
  }

  private tryFireMissile(): void {
    if (this.missileCd > 0) return;
    this.missileCd = 0.22;
    this.missileSide = this.missileSide === -1 ? 1 : -1;

    const origin = this.mecha.getShoulderPodWorldPos(this.missileSide, this.tmpV1);
    const tx = this.fireTarget.x;
    const ty = this.fireTarget.y;
    const tz = this.fireTarget.z;
    const dx = tx - origin.x;
    const dy = ty - origin.y;
    const dz = tz - origin.z;
    const len = Math.max(1, Math.hypot(dx, dy, dz));

    const mesh = new THREE.Mesh(this.geoMissile, this.matMissile);
    mesh.position.copy(origin);
    mesh.lookAt(tx, ty, tz);
    this.fxGroup.add(mesh);

    const speed = 78;
    this.missiles.push({
      mesh,
      x: origin.x,
      y: origin.y,
      z: origin.z,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed + 7,
      vz: (dz / len) * speed,
      targetId: this.lockedEnemy?.id ?? null,
      tx,
      ty,
      tz,
      life: 2.8,
      trailTimer: 0,
    });

    this.sound.playMissile();
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.09);
    this.spawnBurst(origin.x, origin.y, origin.z, '#fb923c', 5, 6, 0.7);
  }

  private tryIronFistPunch(): void {
    if (this.phase !== 'fighting' || this.punchCd > 0) return;
    this.punchCd = 1.05;
    this.punchTimer = 0.45;
    this.sound.playIronFist();
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.55);

    const fx = this.mx + Math.sin(this.aimYaw) * 8.5;
    const fz = this.mz + Math.cos(this.aimYaw) * 8.5;
    this.emitShockwave(fx, fz, 18.5, 1.65, 'punch');
    this.spawnBurst(fx, this.my + 6.5, fz, '#facc15', 24, 14, 1.3);

    let hitAny = false;
    for (const ent of [...this.enemies.values()]) {
      const dist = Math.hypot(ent.x - fx, ent.z - fz);
      if (dist <= 16.5 && Math.abs(ent.y - (this.my + 5)) <= 16) {
        const nx = dist > 0.2 ? (ent.x - this.mx) / dist : Math.sin(this.aimYaw);
        const nz = dist > 0.2 ? (ent.z - this.mz) / dist : Math.cos(this.aimYaw);
        ent.knockVx += nx * 36;
        ent.knockVz += nz * 36;
        ent.knockVy += 10;
        this.damageEnemy(ent, 240, 'punch', '铁拳轰飞');
        hitAny = true;
      }
    }
    if (hitAny) {
      this.hitStopTimer = 0.048;
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.4);
    }
  }

  // ===========================================================================
  // 3-WAVE KAIJU / METEOR / BOSS "玄铁炎龙" COMBAT LOOP
  // ===========================================================================

  private beginWave(waveNum: number): void {
    this.wave = waveNum;
    const q: MechaEnemyKind[] = [];
    if (waveNum === 1) {
      for (let i = 0; i < 7; i++) q.push('meteor');
      for (let i = 0; i < 5; i++) q.push('bird');
      this.pushCallout('☄ 第 1 波空袭！火球陨石与机械飞禽正扑向社区楼群！', 'gold', 3.2);
    } else if (waveNum === 2) {
      for (let i = 0; i < 8; i++) q.push('meteor');
      for (let i = 0; i < 4; i++) q.push('bird');
      for (let i = 0; i < 4; i++) q.push('kaiju');
      this.pushCallout('⚡ 第 2 波铁骑踏街！重型机械巨兽杀入大道，用右键铁拳轰飞！', 'danger', 3.4);
    } else {
      q.push('boss');
      for (let i = 0; i < 6; i++) q.push('meteor');
      for (let i = 0; i < 3; i++) q.push('bird');
      this.pushCallout('🐉 最终决战 · 空天巨兽【玄铁炎龙】降临社区上空！', 'danger', 4.0);
    }
    // Interleave queue naturally (keep boss first on wave 3)
    if (waveNum < 3) q.sort(() => Math.random() - 0.5);
    this.waveQueue = q;
    this.spawnTimer = 0.4;
  }

  private spawnEnemy(kind: MechaEnemyKind): void {
    const id = this.enemySeq++;
    const rig = this.enemyFactory.create(kind);
    const target = CITY_TARGET_LANDMARKS[Math.floor(Math.random() * CITY_TARGET_LANDMARKS.length)];

    let x = 0;
    let y = 40;
    let z = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;

    if (kind === 'meteor') {
      const ang = Math.random() * Math.PI * 2;
      x = target.x + Math.cos(ang) * 48;
      z = target.z + Math.sin(ang) * 48;
      y = 95 + Math.random() * 25;
      const fallT = 6.2 + Math.random() * 2.2;
      vx = (target.x - x) / fallT;
      vz = (target.z - z) / fallT;
      vy = (SIDEWALK_Y - y) / fallT;
    } else if (kind === 'bird') {
      const ang = Math.random() * Math.PI * 2;
      x = Math.cos(ang) * 145;
      z = Math.sin(ang) * 145;
      y = 22 + Math.random() * 14;
    } else if (kind === 'kaiju') {
      const spawns: Array<[number, number]> = [
        [52, -130],
        [135, 52],
        [-52, 135],
        [-135, 52],
      ];
      const sp = spawns[id % spawns.length];
      x = sp[0];
      z = sp[1];
      y = SIDEWALK_Y;
    } else {
      // Boss: 玄铁炎龙 circling dramatically above B5/B2!
      x = 20;
      y = 34;
      z = -75;
    }

    rig.root.position.set(x, y, z);
    this.fxGroup.add(rig.root);

    const maxHp = kind === 'boss' ? 2400 : kind === 'kaiju' ? 420 : kind === 'bird' ? 140 : 95;
    this.enemies.set(id, {
      id,
      kind,
      rig,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      yaw: 0,
      hp: maxHp,
      maxHp,
      hitFlash: 0,
      targetX: target.x,
      targetZ: target.z,
      orbitAngle: Math.random() * Math.PI * 2,
      attackTimer: 3.5,
      knockVx: 0,
      knockVy: 0,
      knockVz: 0,
    });
  }

  private updatePilotCombat(dt: number, simDt: number, elapsed: number): void {
    // Spawn queued enemies
    if (this.waveQueue.length > 0) {
      this.spawnTimer -= simDt;
      if (this.spawnTimer <= 0) {
        const nextKind = this.waveQueue.shift()!;
        this.spawnEnemy(nextKind);
        this.spawnTimer = nextKind === 'boss' ? 1.8 : Math.max(0.85, 1.8 - this.wave * 0.25);
      }
    }

    // Update Opera Fire Breath Beam ("川剧吐火")
    if (this.fireActiveSec > 0) {
      this.fireActiveSec = Math.max(0, this.fireActiveSec - dt);
      this.fireTickTimer -= dt;
      if (this.fireTickTimer <= 0) {
        this.fireTickTimer = 0.11;
        const mouth = this.mecha.getMouthWorldPos(this.tmpV1);
        const dir = this.tmpV2.copy(this.fireTarget).sub(mouth).normalize();
        const beamRay = new THREE.Ray(mouth, dir);
        for (const ent of [...this.enemies.values()]) {
          const p = this.tmpV3.set(ent.x, ent.y + (ent.kind === 'kaiju' ? 4 : 0), ent.z);
          const distAlong = p.clone().sub(mouth).dot(dir);
          if (distAlong > 0 && distAlong < 125) {
            const perpSq = beamRay.distanceSqToPoint(p);
            const r = ent.rig.hitRadius + 4.4;
            if (perpSq <= r * r) {
              this.damageEnemy(ent, 62, 'fire', '核能热浪');
            }
          }
        }
        this.spawnBurst(this.fireTarget.x, this.fireTarget.y, this.fireTarget.z, '#f97316', 5, 10, 1.2);
      }
    }

    // Update Homing Missiles
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.life -= simDt;
      const locked = m.targetId !== null ? this.enemies.get(m.targetId) : undefined;
      if (locked) {
        m.tx = locked.x;
        m.ty = locked.y + (locked.kind === 'kaiju' ? 4.2 : 0);
        m.tz = locked.z;
      }
      const dx = m.tx - m.x;
      const dy = m.ty - m.y;
      const dz = m.tz - m.z;
      const dist = Math.max(0.1, Math.hypot(dx, dy, dz));
      const spd = 82;
      m.vx += ((dx / dist) * spd - m.vx) * Math.min(1, simDt * 7.5);
      m.vy += ((dy / dist) * spd - m.vy) * Math.min(1, simDt * 7.5);
      m.vz += ((dz / dist) * spd - m.vz) * Math.min(1, simDt * 7.5);
      m.x += m.vx * simDt;
      m.y += m.vy * simDt;
      m.z += m.vz * simDt;
      m.mesh.position.set(m.x, m.y, m.z);
      m.mesh.lookAt(m.x + m.vx, m.y + m.vy, m.z + m.vz);

      m.trailTimer -= simDt;
      if (m.trailTimer <= 0) {
        m.trailTimer = 0.04;
        this.spawnBurst(m.x, m.y, m.z, '#fb923c', 1, 1.2, 0.55, 0);
      }

      let hit = false;
      for (const ent of [...this.enemies.values()]) {
        const ey = ent.y + (ent.kind === 'kaiju' ? 4.2 : 0);
        if (Math.hypot(m.x - ent.x, m.y - ey, m.z - ent.z) <= ent.rig.hitRadius + 1.8) {
          this.damageEnemy(ent, 68, 'missile');
          this.spawnBurst(m.x, m.y, m.z, '#f97316', 10, 9, 0.9);
          hit = true;
          break;
        }
      }
      if (!hit && (m.life <= 0 || m.y <= SIDEWALK_Y)) {
        hit = true;
        this.spawnBurst(m.x, Math.max(SIDEWALK_Y + 0.5, m.y), m.z, '#fb923c', 7, 6, 0.8);
      }
      if (hit) {
        this.fxGroup.remove(m.mesh);
        this.missiles.splice(i, 1);
      }
    }

    // Update Active Enemies
    for (const ent of [...this.enemies.values()]) {
      if (ent.hitFlash > 0) {
        ent.hitFlash -= dt;
        if (ent.hitFlash <= 0) this.resetEnemyTint(ent);
      }

      // Apply knockback impulse (from Iron Fist Punch!)
      if (Math.hypot(ent.knockVx, ent.knockVy, ent.knockVz) > 0.4) {
        ent.x += ent.knockVx * simDt;
        ent.y += ent.knockVy * simDt;
        ent.z += ent.knockVz * simDt;
        ent.knockVx *= Math.exp(-3.5 * simDt);
        ent.knockVz *= Math.exp(-3.5 * simDt);
        ent.knockVy -= 22 * simDt;
        if (ent.kind === 'kaiju' && ent.y <= SIDEWALK_Y) {
          ent.y = SIDEWALK_Y;
          ent.knockVy = 0;
        }
      }

      if (ent.kind === 'meteor') {
        ent.x += ent.vx * simDt;
        ent.y += ent.vy * simDt;
        ent.z += ent.vz * simDt;
        ent.rig.root.rotation.x += simDt * 2.4;
        ent.rig.root.rotation.z += simDt * 1.9;
        if (ent.y <= SIDEWALK_Y + 1.5) {
          // Meteor strikes the community!
          this.cityIntegrity = Math.max(0, this.cityIntegrity - 10);
          this.sound.playExplosion(true);
          this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.72);
          this.spawnBurst(ent.x, SIDEWALK_Y + 2, ent.z, '#ef4444', 28, 15, 1.5);
          this.emitShockwave(ent.x, ent.z, 19, 1.5, 'meteor');
          this.pushCallout('💥 陨石砸中社区街区！建筑完整度下降！', 'danger', 2.2);
          this.removeEnemy(ent.id);
          continue;
        }
      } else if (ent.kind === 'bird') {
        // Swoop around mecha & dive-attack
        ent.orbitAngle += simDt * 0.95;
        const desiredX = this.mx + Math.cos(ent.orbitAngle) * 32;
        const desiredZ = this.mz + Math.sin(ent.orbitAngle) * 32;
        const desiredY = 17 + Math.sin(elapsed * 2.2 + ent.id) * 5;
        ent.x += (desiredX - ent.x) * Math.min(1, simDt * 1.8);
        ent.y += (desiredY - ent.y) * Math.min(1, simDt * 2.0);
        ent.z += (desiredZ - ent.z) * Math.min(1, simDt * 1.8);
        ent.yaw = Math.atan2(this.mx - ent.x, this.mz - ent.z);
        ent.attackTimer -= simDt;
        if (ent.attackTimer <= 0) {
          ent.attackTimer = 3.8 + Math.random() * 1.5;
          this.mechaHp = Math.max(0, this.mechaHp - 28);
          this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.22);
        }
      } else if (ent.kind === 'kaiju') {
        const dx = this.mx - ent.x;
        const dz = this.mz - ent.z;
        const d = Math.hypot(dx, dz);
        ent.yaw = Math.atan2(dx, dz);
        if (d > 9.5) {
          ent.x += (dx / d) * 11.5 * simDt;
          ent.z += (dz / d) * 11.5 * simDt;
        } else {
          ent.attackTimer -= simDt;
          if (ent.attackTimer <= 0) {
            ent.attackTimer = 1.9;
            this.mechaHp = Math.max(0, this.mechaHp - 52);
            this.cityIntegrity = Math.max(0, this.cityIntegrity - 3);
            this.sound.playStomp();
            this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.45);
          }
        }
      } else if (ent.kind === 'boss') {
        // Giant 20m "玄铁炎龙" sweeping figure-eight above the community + calling down meteors!
        ent.orbitAngle += simDt * 0.52;
        const bx = Math.sin(ent.orbitAngle) * 62;
        const bz = Math.sin(ent.orbitAngle * 2) * 44 - 22;
        const by = 29 + Math.cos(ent.orbitAngle * 1.5) * 6;
        const dx = bx - ent.x;
        const dz = bz - ent.z;
        ent.x += dx * Math.min(1, simDt * 1.4);
        ent.y += (by - ent.y) * Math.min(1, simDt * 1.5);
        ent.z += dz * Math.min(1, simDt * 1.4);
        if (Math.hypot(dx, dz) > 0.2) ent.yaw = Math.atan2(dx, dz);

        ent.attackTimer -= simDt;
        if (ent.attackTimer <= 0) {
          ent.attackTimer = 4.6;
          this.spawnEnemy('meteor');
          this.mechaHp = Math.max(0, this.mechaHp - 35);
          this.pushCallout('🔥 玄铁炎龙呼唤天火陨石雨！快用导弹与吐火反击！', 'danger', 2.4);
        }
      }

      ent.rig.root.position.set(ent.x, ent.y, ent.z);
      ent.rig.root.rotation.y = ent.yaw;
      this.animateEnemyRig(ent, simDt, elapsed);
    }

    // Check Defeat
    if (this.cityIntegrity <= 0 || this.mechaHp <= 0) {
      this.phase = 'defeat';
      this.mouseLeftDown = false;
      this.pushCallout(
        this.cityIntegrity <= 0 ? '💔 社区受损过重，猎人机甲紧急回井整修！' : '💔 机甲护甲耗尽，紧急撤回地下整备井！',
        'danger',
        4.0,
      );
      this.emitTelemetryNow();
      this.emitHud();
      return;
    }

    // Check Wave Clear -> Victory after Wave 3!
    if (this.waveQueue.length === 0 && this.enemies.size === 0) {
      this.waveBreakTimer += dt;
      if (this.waveBreakTimer >= 1.8) {
        this.waveBreakTimer = 0;
        if (this.wave >= 3) {
          this.score += 1200 + this.cityIntegrity * 12;
          this.phase = 'victory';
          this.mouseLeftDown = false;
          this.sound.playLaunchSequence();
          this.spawnRing(this.mx, SIDEWALK_Y + 0.5, this.mz, '#facc15', 26, 0.9);
          this.pushCallout('🏆 凯旋大捷！玄铁炎龙被击溃，成都烟火社区安然无恙！', 'gold', 5.0);
          this.emitTelemetryNow();
          this.emitHud();
        } else {
          this.mechaHp = Math.min(MECHA_MAX_HP, this.mechaHp + 200);
          this.score += 350 * this.wave;
          this.beginWave(this.wave + 1);
        }
      }
    }
  }

  private damageEnemy(
    ent: ActiveEnemy,
    amount: number,
    tone: MechaDamagePopup['tone'],
    tag?: string,
  ): void {
    if (!this.enemies.has(ent.id)) return;
    ent.hp -= amount;
    ent.hitFlash = 0.1;
    for (const m of ent.rig.hitMats) {
      m.emissive.setHex(0xffffff);
      m.emissiveIntensity = 2.6;
    }

    this.fireCharge = Math.min(1, this.fireCharge + (tone === 'fire' ? 0 : 0.035));
    this.hitMarkerSeq++;
    this.hitMarkerBig = tone === 'punch' || ent.hp <= 0;
    this.pushPopup(
      ent.x,
      ent.y + (ent.kind === 'kaiju' ? 6.5 : 2.5),
      ent.z,
      tag ? `${tag} -${amount}` : `-${amount}`,
      ent.kind === 'boss' ? 'boss' : tone,
    );

    if (ent.hp <= 0) {
      const pts = ent.kind === 'boss' ? 1800 : ent.kind === 'kaiju' ? 320 : ent.kind === 'bird' ? 180 : 120;
      this.score += pts;
      this.kills++;
      this.fireCharge = Math.min(1, this.fireCharge + (ent.kind === 'boss' ? 1 : 0.12));
      this.sound.playExplosion(ent.kind === 'boss' || ent.kind === 'kaiju');
      this.shakeTrauma = Math.min(1, this.shakeTrauma + (ent.kind === 'boss' ? 1.0 : 0.35));
      this.spawnBurst(
        ent.x,
        ent.y + (ent.kind === 'kaiju' ? 4 : 0),
        ent.z,
        ent.kind === 'boss' ? '#facc15' : '#f97316',
        ent.kind === 'boss' ? 48 : 22,
        ent.kind === 'boss' ? 18 : 11,
        ent.kind === 'boss' ? 2.0 : 1.1,
      );
      if (ent.kind === 'boss') {
        this.hitStopTimer = 0.08;
        this.spawnRing(ent.x, SIDEWALK_Y + 1, ent.z, '#facc15', 32, 0.9);
      }
      this.removeEnemy(ent.id);
    }
  }

  private removeEnemy(id: number): void {
    const ent = this.enemies.get(id);
    if (!ent) return;
    this.fxGroup.remove(ent.rig.root);
    this.enemies.delete(id);
  }

  private resetEnemyTint(ent: ActiveEnemy): void {
    for (let i = 0; i < ent.rig.hitMats.length; i++) {
      const hex = ent.rig.baseEmissives[i];
      ent.rig.hitMats[i].emissive.setHex(hex);
      ent.rig.hitMats[i].emissiveIntensity = hex ? 1.8 : 0;
    }
  }

  private animateEnemyRig(ent: ActiveEnemy, _dt: number, elapsed: number): void {
    if (ent.rig.wingL && ent.rig.wingR) {
      const flap = Math.sin(elapsed * (ent.kind === 'boss' ? 5.2 : 9.5) + ent.id) * 0.42;
      ent.rig.wingL.rotation.z = flap;
      ent.rig.wingR.rotation.z = -flap;
    }
  }

  // ===========================================================================
  // MECHA ANIMATION, FIRE BREATH BEAM & SHOCKWAVE VFX
  // ===========================================================================

  private applyMechaPose(elapsed: number): void {
    const m = this.mecha;
    m.root.position.set(this.mx, this.my, this.mz);
    m.root.rotation.set(0, this.myaw, 0);

    // Upper torso tracks aimYaw independently of leg stride direction!
    const relAim = this.wrapAngle(this.aimYaw - this.myaw);
    m.torsoPivot.rotation.y = relAim;

    // Giant weighted walking gait
    if (this.moving && !this.dashing) {
      const s = Math.sin(this.walkCycle);
      m.leftLegPivot.rotation.x = s * 0.42;
      m.rightLegPivot.rotation.x = -s * 0.42;
      m.hipsPivot.position.y = 5.6 + Math.abs(Math.cos(this.walkCycle)) * 0.32;
      m.leftArmPivot.rotation.x = -s * 0.28 - 0.18;
      if (this.punchTimer <= 0) m.rightArmPivot.rotation.x = s * 0.28 - 0.18;
    } else {
      m.leftLegPivot.rotation.x *= 0.85;
      m.rightLegPivot.rotation.x *= 0.85;
      m.hipsPivot.position.y = 5.6 + Math.sin(elapsed * 2.2) * 0.1;
      m.leftArmPivot.rotation.x = -0.22;
      if (this.punchTimer <= 0) m.rightArmPivot.rotation.x = -0.22;
    }

    // Blazing Iron Fist Punch swing
    if (this.punchTimer > 0) {
      const p = 1 - Math.min(1, this.punchTimer / 0.45);
      const swing = Math.sin(p * Math.PI);
      m.rightArmPivot.rotation.x = -0.2 - swing * 1.55;
      m.rightArmPivot.rotation.z = -swing * 0.35;
      m.torsoPivot.rotation.y = relAim + swing * 0.42;
    } else {
      m.rightArmPivot.rotation.z = 0;
    }

    // Back Thruster Jet Cones
    const jetOn = this.dashing || this.phase === 'rising';
    m.thrusterFlameL.visible = jetOn;
    m.thrusterFlameR.visible = jetOn;
    if (jetOn) {
      const flick = 0.85 + Math.sin(elapsed * 42) * 0.25;
      m.thrusterFlameL.scale.set(1, flick, 1);
      m.thrusterFlameR.scale.set(1, flick, 1);
    }

    // Opera Fire Breath Beam ("川剧吐火")
    const breathing = this.fireActiveSec > 0;
    m.fireBeamGroup.visible = breathing;
    m.eyeMat.emissiveIntensity = breathing ? 6.5 : 3.4;
    m.flagMat.emissiveIntensity = breathing || this.phase === 'victory' ? 1.8 : 0.65;
    if (breathing) {
      const mouth = m.getMouthWorldPos(this.tmpV1);
      const dist = Math.max(12, Math.min(125, mouth.distanceTo(this.fireTarget)));
      m.fireBeamGroup.lookAt(this.fireTarget);
      const pulse = 0.9 + Math.sin(elapsed * 38) * 0.18;
      m.fireOuterMesh.scale.set(pulse, pulse, dist);
      m.fireInnerMesh.scale.set(pulse * 0.9, pulse * 0.9, dist);
    }
  }

  private emitShockwave(x: number, z: number, radius: number, power: number, kind: MechaShockwaveEvent['kind']): void {
    const ev: MechaShockwaveEvent = { seq: this.shockSeq++, x, z, radius, power, kind };
    this.pendingShockwave = ev;
    this.spawnShockwaveVfx(ev);
    this.onShockwave(ev);
  }

  private spawnShockwaveVfx(ev: MechaShockwaveEvent): void {
    const color =
      ev.kind === 'punch'
        ? '#facc15'
        : ev.kind === 'meteor'
          ? '#ef4444'
          : ev.kind === 'fire'
            ? '#f97316'
            : '#fbbf24';
    this.spawnRing(ev.x, SIDEWALK_Y + 0.35, ev.z, color, ev.radius, 0.55);
  }

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    colorHex: string,
    count: number,
    speed: number,
    scale = 1.0,
    gravity = 16,
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 160) break;
      const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.92 });
      const mesh = new THREE.Mesh(this.geoParticle, mat);
      mesh.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.7) * speed;
      const maxLife = 0.35 + Math.random() * 0.45;
      const s0 = (0.55 + Math.random() * 0.75) * scale;
      mesh.scale.setScalar(s0);
      this.fxGroup.add(mesh);
      this.particles.push({
        mesh,
        mat,
        vx: Math.cos(ang) * spd,
        vy: 1.5 + Math.random() * speed * 0.7,
        vz: Math.sin(ang) * spd,
        gravity,
        life: maxLife,
        maxLife,
        s0,
        s1: 0.06,
      });
    }
  }

  private spawnRing(x: number, y: number, z: number, colorHex: string, maxRadius: number, maxLife: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.geoRing, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(1);
    this.fxGroup.add(mesh);
    this.rings.push({ mesh, mat, life: maxLife, maxLife, maxRadius });
  }

  private updateVfx(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(SIDEWALK_Y + 0.1, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      const t = 1 - Math.max(0, p.life / p.maxLife);
      p.mesh.scale.setScalar(p.s0 + (p.s1 - p.s0) * t);
      p.mat.opacity = 1 - t;
      if (p.life <= 0) {
        this.fxGroup.remove(p.mesh);
        p.mat.dispose();
        this.particles.splice(i, 1);
      }
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const t = 1 - Math.max(0, r.life / r.maxLife);
      r.mesh.scale.setScalar(1 + (r.maxRadius - 1) * (1 - (1 - t) * (1 - t)));
      r.mat.opacity = (1 - t) * 0.85;
      if (r.life <= 0) {
        this.fxGroup.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
      }
    }
  }

  private pushPopup(wx: number, wy: number, wz: number, text: string, tone: MechaDamagePopup['tone']): void {
    this.tmpV3.set(wx, wy, wz).project(this.camera);
    if (this.tmpV3.z > 1) return;
    const xPct = (this.tmpV3.x * 0.5 + 0.5) * 100;
    const yPct = (-this.tmpV3.y * 0.5 + 0.5) * 100;
    if (xPct < 3 || xPct > 97 || yPct < 4 || yPct > 95) return;
    this.popups.push({ id: this.popupSeq++, text, xPct, yPct, tone, age: 0 });
    if (this.popups.length > 14) this.popups.shift();
  }

  private pushCallout(text: string, tone: 'danger' | 'gold' | 'info', timer: number): void {
    this.callout = { text, tone, timer };
  }

  private emitTelemetryNow(): void {
    if (!this.pilotMode) return;
    const enemies: MechaEnemySyncItem[] = [];
    let bossHpRatio = 0;
    for (const ent of this.enemies.values()) {
      const ratio = Math.max(0, Math.min(1, ent.hp / Math.max(1, ent.maxHp)));
      if (ent.kind === 'boss') bossHpRatio = ratio;
      enemies.push({
        id: ent.id,
        kind: ent.kind,
        x: Math.round(ent.x * 10) / 10,
        y: Math.round(ent.y * 10) / 10,
        z: Math.round(ent.z * 10) / 10,
        yaw: Math.round(ent.yaw * 100) / 100,
        hpRatio: ratio,
        hitFlash: ent.hitFlash > 0,
      });
    }
    const snap: MechaWorldSnapshot = {
      phase: this.phase,
      pilotAccountId: this.pilotAccountId,
      pilotName: this.pilotName,
      hatchOpen: this.hatchOpen,
      x: Math.round(this.mx * 10) / 10,
      y: Math.round(this.my * 10) / 10,
      z: Math.round(this.mz * 10) / 10,
      yaw: Math.round(this.myaw * 100) / 100,
      aimYaw: Math.round(this.aimYaw * 100) / 100,
      walkCycle: this.walkCycle,
      moving: this.moving,
      dashing: this.dashing,
      punchTimer: this.punchTimer,
      fireBreathActive: this.fireActiveSec > 0,
      fireTargetX: Math.round(this.fireTarget.x * 10) / 10,
      fireTargetY: Math.round(this.fireTarget.y * 10) / 10,
      fireTargetZ: Math.round(this.fireTarget.z * 10) / 10,
      wave: this.wave,
      cityIntegrity: this.cityIntegrity,
      mechaHpRatio: Math.max(0, this.mechaHp / MECHA_MAX_HP),
      score: this.score,
      bossHpRatio,
      enemies,
      shockwave: this.pendingShockwave,
      serverNowMs: Date.now(),
    };
    this.pendingShockwave = null;
    this.onEmitTelemetry(snap);
  }

  private emitHud(): void {
    if (!this.onHudUpdate) return;
    let bossHp = 0;
    let bossMaxHp = 2400;
    for (const ent of this.enemies.values()) {
      if (ent.kind === 'boss') {
        bossHp = Math.max(0, Math.round(ent.hp));
        bossMaxHp = ent.maxHp;
      }
    }
    const headAlt = Math.max(0, Math.round((this.my + 12.2) * 10) / 10);
    const headingDeg = ((Math.round((this.aimYaw * 180) / Math.PI) % 360) + 360) % 360;
    const altitudeLabel =
      this.riseTimer < 1.4
        ? '重型钢铁井盖液压解锁开启中 · 泄压蒸汽狂喷…'
        : headAlt < 5.5
          ? `驾驶舱海拔 +${headAlt.toFixed(1)}m · 液压棘轮推进 · 正在破井而出…`
          : headAlt < 10.5
            ? `驾驶舱海拔 +${headAlt.toFixed(1)}m · 缓缓越过路灯与临街商铺屋顶…`
            : `驾驶舱海拔 +${headAlt.toFixed(1)}m · 俯瞰全城楼群 · 准备跨步出击！`;

    const lockedTargetName = this.lockedEnemy
      ? this.lockedEnemy.kind === 'boss'
        ? '玄铁炎龙'
        : this.lockedEnemy.kind === 'kaiju'
          ? '重型机械巨兽'
          : this.lockedEnemy.kind === 'bird'
            ? '机械飞禽'
            : '炽热陨石'
      : null;

    this.onHudUpdate({
      phase: this.phase,
      cameraMode: this.cameraMode,
      riseProgress: Math.max(0, Math.min(1, this.riseTimer / RISE_TOTAL_SEC)),
      altitudeM: headAlt,
      headingDeg,
      cockpitShakeX: Math.round(this.cockpitShakeX * 10) / 10,
      cockpitShakeY: Math.round(this.cockpitShakeY * 10) / 10,
      steamVeil: Math.round(this.steamVeil * 100) / 100,
      altitudeLabel,
      wave: this.wave,
      remainingInWave: this.enemies.size + this.waveQueue.length,
      score: this.score,
      kills: this.kills,
      cityIntegrity: this.cityIntegrity,
      mechaHp: Math.round(this.mechaHp),
      mechaMaxHp: MECHA_MAX_HP,
      dashCd: this.dashCd,
      punchCd: this.punchCd,
      fireCharge: this.fireCharge,
      fireActiveSec: this.fireActiveSec,
      bossHp,
      bossMaxHp,
      bossName: '玄铁炎龙',
      durationSec: Math.round(this.durationSec),
      muted: this.sound.isMuted(),
      cursorXPct: this.cursorXPct,
      cursorYPct: this.cursorYPct,
      lockedTargetName,
      hitMarkerSeq: this.hitMarkerSeq,
      hitMarkerBig: this.hitMarkerBig,
      callout: this.callout ? { text: this.callout.text, tone: this.callout.tone } : null,
      popups: this.popups.map((p) => ({ ...p })),
    });
  }

  private clearCombatEntities(): void {
    for (const ent of this.enemies.values()) this.fxGroup.remove(ent.rig.root);
    this.enemies.clear();
    for (const m of this.missiles) this.fxGroup.remove(m.mesh);
    this.missiles.length = 0;
  }

  private wrapAngle(a: number): number {
    let d = (a + Math.PI) % (Math.PI * 2);
    if (d < 0) d += Math.PI * 2;
    return d - Math.PI;
  }

  private lerpAngle(cur: number, target: number, k: number): number {
    return cur + this.wrapAngle(target - cur) * k;
  }

  dispose(): void {
    this.unbindPilotInputs();
    this.clearCombatEntities();
    for (const p of this.particles) {
      this.fxGroup.remove(p.mesh);
      p.mat.dispose();
    }
    for (const r of this.rings) {
      this.fxGroup.remove(r.mesh);
      r.mat.dispose();
    }
    this.silo.dispose();
    this.mecha.dispose();
    this.enemyFactory.dispose();
    this.sound.dispose();
    this.geoMissile.dispose();
    this.geoParticle.dispose();
    this.geoRing.dispose();
    this.matMissile.dispose();
    this.scene.remove(this.group);
  }
}
