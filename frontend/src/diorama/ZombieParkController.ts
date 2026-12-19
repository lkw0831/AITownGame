import * as THREE from 'three';
import { DIORAMA_ZOMBIE_PARK } from '@aitown/shared';
import { SIDEWALK_Y } from './dioramaInfrastructure';
import type { ArcadeTimeMode } from './dioramaPalette';
import {
  ZombieSoundFx,
  buildZombieSanctuaryMesh,
  createZombieSharedResources,
  type AncientZombieRig,
  type ZombieArchetype,
  type ZombieSanctuaryHandle,
  type ZombieSharedResources,
} from './zombieParkAssets';

export type ZombieTeaseKind = 'clang' | 'meat' | 'hotpot' | 'cracker';
export type ZombieWeaponId = 'slingshot' | 'chili' | 'crossbow' | 'oilpot';
export type ZombieDefensePhase = 'ready' | 'playing' | 'paused' | 'gameover';

export interface ZombieDamagePopup {
  id: number;
  text: string;
  xPct: number;
  yPct: number;
  kind: 'normal' | 'headshot' | 'armor' | 'burn' | 'blast' | 'boss';
  age: number;
}

export interface ZombieDefenseHudSnapshot {
  phase: ZombieDefensePhase;
  skyMode: ArcadeTimeMode;
  wave: number;
  remainingInWave: number;
  score: number;
  kills: number;
  headshots: number;
  combo: number;
  maxCombo: number;
  gateHp: number;
  gateMaxHp: number;
  weapon: ZombieWeaponId;
  cooldowns: Record<ZombieWeaponId, number>;
  maxCooldowns: Record<ZombieWeaponId, number>;
  pulseCharge: number; // 0..1
  bossHp: number;
  bossMaxHp: number;
  bossName: string;
  durationSec: number;
  muted: boolean;
  cursorXPct: number;
  cursorYPct: number;
  cursorLockedHead: boolean;
  cursorLockedBody: boolean;
  hitMarkerKind: 'none' | 'hit' | 'headshot' | 'kill';
  hitMarkerSeq: number;
  callout: { text: string; tone: 'danger' | 'gold' | 'info' } | null;
  popups: ZombieDamagePopup[];
}

interface ZombieUnit {
  id: number;
  archetype: ZombieArchetype;
  rig: AncientZombieRig;
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
  vy: number;
  yaw: number;
  phase: number;
  speedBase: number;
  wanderX: number;
  wanderZ: number;
  wanderTimer: number;
  // Combat state (defense mode)
  active: boolean;
  hp: number;
  maxHp: number;
  hasMask: boolean;
  hitFlash: number;
  staggerTimer: number;
  burnTimer: number;
  burnTick: number;
  slowTimer: number;
  spicyHopTimer: number;
  airborne: boolean;
  tumblePitch: number;
  tumbleSpin: number;
  deathTimer: number;
  attackCooldown: number;
}

interface Projectile {
  kind: ZombieWeaponId | ZombieTeaseKind;
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  life: number;
  isTease: boolean;
  damage: number;
  armorMul: number;
  headMul: number;
  blastRadius: number;
}

interface HazardZone {
  kind: 'chili' | 'meat' | 'cracker';
  mesh: THREE.Mesh;
  x: number;
  z: number;
  radius: number;
  life: number;
  maxLife: number;
  tickTimer: number;
  isDefense: boolean;
}

interface DebrisPiece {
  mesh: THREE.Object3D;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  life: number;
}

interface Particle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  life: number;
  maxLife: number;
  scale0: number;
  scale1: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxRadius: number;
}

const PIT_PAD = 0.95;
const PIT_MIN_X = DIORAMA_ZOMBIE_PARK.minX + PIT_PAD;
const PIT_MAX_X = DIORAMA_ZOMBIE_PARK.maxX - PIT_PAD;
const PIT_MIN_Z = DIORAMA_ZOMBIE_PARK.minZ + PIT_PAD;
const PIT_MAX_Z = DIORAMA_ZOMBIE_PARK.maxZ - PIT_PAD;
const ALTAR_X = DIORAMA_ZOMBIE_PARK.cx;
const ALTAR_Z = DIORAMA_ZOMBIE_PARK.cz - 1.2;
const GATE_X = DIORAMA_ZOMBIE_PARK.gateX;
const GATE_Z = DIORAMA_ZOMBIE_PARK.gateZ;
// Standing human eye height (1.68m) strictly inside the West-edge wooden watchtower deck (deckY = SIDEWALK_Y + 4.8) facing East across the full pit!
const TOWER_CAM_BASE = new THREE.Vector3(
  DIORAMA_ZOMBIE_PARK.towerX + 0.35,
  SIDEWALK_Y + 6.48,
  DIORAMA_ZOMBIE_PARK.towerZ,
);
const GATE_MAX_HP = 1000;

const WEAPON_CD: Record<ZombieWeaponId, number> = {
  slingshot: 0.25,
  chili: 1.45,
  crossbow: 0.56,
  oilpot: 6.5,
};

const PERMANENT_ROSTER: ZombieArchetype[] = [
  // 14 Shroud Ghouls, 8 Bronze Mask Sentinels, 5 Tomb Priests, 3 Rusted Generals = 30 Ancient Zombies
  'ghoul', 'ghoul', 'ghoul', 'ghoul', 'ghoul', 'ghoul', 'ghoul',
  'ghoul', 'ghoul', 'ghoul', 'ghoul', 'ghoul', 'ghoul', 'ghoul',
  'bronze', 'bronze', 'bronze', 'bronze', 'bronze', 'bronze', 'bronze', 'bronze',
  'priest', 'priest', 'priest', 'priest', 'priest',
  'general', 'general', 'general',
];

export interface ZombieParkControllerOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  domElement: HTMLElement;
}

export class ZombieParkController {
  readonly group = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;

  private readonly sanctuary: ZombieSanctuaryHandle;
  private readonly shared: ZombieSharedResources;
  private readonly fxGroup = new THREE.Group();
  private readonly sound = new ZombieSoundFx();

  private readonly units: ZombieUnit[] = [];
  private bossUnit: ZombieUnit;
  private readonly projectiles: Projectile[] = [];
  private readonly hazards: HazardZone[] = [];
  private readonly debris: DebrisPiece[] = [];
  private readonly particles: Particle[] = [];
  private readonly shockRings: ShockRing[] = [];

  // Shared VFX geometries & materials
  private readonly geoProjectile = new THREE.SphereGeometry(0.16, 8, 7);
  private readonly geoBolt = new THREE.CylinderGeometry(0.035, 0.035, 0.9, 5);
  private readonly geoPot = new THREE.DodecahedronGeometry(0.28, 1);
  private readonly geoParticle = new THREE.DodecahedronGeometry(0.16, 0);
  private readonly geoRing = new THREE.RingGeometry(0.78, 1.0, 28);
  private readonly geoZone = new THREE.CircleGeometry(1, 24);
  private readonly matSlingshot = new THREE.MeshStandardMaterial({ color: '#e2e8f0', emissive: '#94a3b8', emissiveIntensity: 0.7, metalness: 0.85, roughness: 0.2 });
  private readonly matChiliBall = new THREE.MeshStandardMaterial({ color: '#dc2626', emissive: '#ef4444', emissiveIntensity: 1.5, roughness: 0.4 });
  private readonly matBolt = new THREE.MeshStandardMaterial({ color: '#fde047', emissive: '#facc15', emissiveIntensity: 2.2, roughness: 0.25 });
  private readonly matOilPot = new THREE.MeshStandardMaterial({ color: '#9a3412', emissive: '#f97316', emissiveIntensity: 1.6, roughness: 0.55 });
  private readonly matMeat = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.72 });
  private readonly matCracker = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#f59e0b', emissiveIntensity: 1.2, roughness: 0.5 });

  // 3D Aiming guide (defense mode)
  private readonly aimGroup = new THREE.Group();
  private readonly aimRing: THREE.Mesh;
  private readonly aimRingMat: THREE.MeshBasicMaterial;
  private readonly aimArcLine: THREE.Line;
  private readonly aimArcPositions = new Float32Array(18 * 3);
  private readonly aimArcMat: THREE.LineBasicMaterial;

  // Ambient tease state
  private gateLureTimer = 0;
  private gateShake = 0;

  // Defense mode state
  private defenseMode = false;
  private phase: ZombieDefensePhase = 'ready';
  private skyMode: ArcadeTimeMode = 'community';
  private onHudUpdate: ((hud: ZombieDefenseHudSnapshot) => void) | null = null;

  private wave = 1;
  private waveQueue: ZombieArchetype[] = [];
  private spawnTimer = 0;
  private waveBreakTimer = 0;
  private score = 0;
  private kills = 0;
  private headshots = 0;
  private combo = 0;
  private comboTimer = 0;
  private maxCombo = 0;
  private gateHp = GATE_MAX_HP;
  private weapon: ZombieWeaponId = 'slingshot';
  private cooldowns: Record<ZombieWeaponId, number> = { slingshot: 0, chili: 0, crossbow: 0, oilpot: 0 };
  private burstQueue: Array<{ delay: number; tx: number; ty: number; tz: number }> = [];
  private pulseCharge = 1.0;
  private durationSec = 0;

  // Juice / Camera / Aim state
  private hitStopTimer = 0;
  private shakeTrauma = 0;
  private recoilKick = 0;
  private pointerNdc = new THREE.Vector2(0, 0);
  private cursorXPct = 50;
  private cursorYPct = 50;
  private mouseDown = false;
  private aimWorld = new THREE.Vector3(GATE_X, SIDEWALK_Y + 0.2, GATE_Z - 6);
  private aimTargetUnit: ZombieUnit | null = null;
  private aimIsHeadshot = false;
  private hitMarkerKind: 'none' | 'hit' | 'headshot' | 'kill' = 'none';
  private hitMarkerTimer = 0;
  private hitMarkerSeq = 0;
  private callout: { text: string; tone: 'danger' | 'gold' | 'info'; timer: number } | null = null;
  private popups: ZombieDamagePopup[] = [];
  private popupNextId = 1;
  private hudSyncTimer = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pitPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(SIDEWALK_Y + 0.1));
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  constructor(opts: ZombieParkControllerOptions) {
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.domElement = opts.domElement;

    this.group.name = 'ZombieParkSystem';
    this.sanctuary = buildZombieSanctuaryMesh();
    this.shared = createZombieSharedResources();
    this.group.add(this.sanctuary.group);
    this.group.add(this.fxGroup);

    this.geoBolt.rotateX(Math.PI / 2);
    this.geoRing.rotateX(-Math.PI / 2);
    this.geoZone.rotateX(-Math.PI / 2);

    // 3D Aim indicator (ring + ballistic arc)
    this.aimRingMat = new THREE.MeshBasicMaterial({
      color: '#bef264',
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.aimRing = new THREE.Mesh(this.geoRing, this.aimRingMat);
    this.aimRing.position.y = SIDEWALK_Y + 0.18;
    this.aimGroup.add(this.aimRing);

    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(this.aimArcPositions, 3));
    this.aimArcMat = new THREE.LineBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.55 });
    this.aimArcLine = new THREE.Line(arcGeo, this.aimArcMat);
    this.aimGroup.add(this.aimArcLine);
    this.aimGroup.visible = false;
    this.group.add(this.aimGroup);

    // Spawn 30 permanent ancient zombies inside the enclosure
    PERMANENT_ROSTER.forEach((arch, idx) => {
      const unit = this.createUnit(idx, arch);
      this.placeUnitAmbient(unit, idx);
      this.units.push(unit);
      this.group.add(unit.rig.root);
    });

    // Pre-allocate giant Boss rig (hidden in ambient mode, unleashed on Wave 3/6/9)
    this.bossUnit = this.createUnit(999, 'boss');
    this.bossUnit.active = false;
    this.bossUnit.rig.root.visible = false;
    this.group.add(this.bossUnit.rig.root);

    this.scene.add(this.group);
  }

  /** Hide the 30 caged zombies & miasma FX while other live-world games (e.g. Breakout) own the GPU budget. */
  setAmbientActorsVisible(visible: boolean): void {
    for (const u of this.units) u.rig.root.visible = visible;
    if (!visible) this.bossUnit.rig.root.visible = false;
    this.fxGroup.visible = visible;
    for (const m of this.sanctuary.miasmaPlanes) m.visible = visible;
  }

  private createUnit(id: number, archetype: ZombieArchetype): ZombieUnit {
    const rig = this.shared.createRig(archetype, id + 13);
    const speedBase =
      archetype === 'priest'
        ? 2.25
        : archetype === 'boss'
          ? 1.55
          : archetype === 'general'
            ? 1.65
            : archetype === 'bronze'
              ? 1.85
              : 1.95;
    const maxHp =
      archetype === 'boss'
        ? 1150
        : archetype === 'general'
          ? 240
          : archetype === 'bronze'
            ? 145
            : archetype === 'priest'
              ? 95
              : 85;
    return {
      id,
      archetype,
      rig,
      x: DIORAMA_ZOMBIE_PARK.cx,
      z: DIORAMA_ZOMBIE_PARK.cz,
      y: SIDEWALK_Y + 0.08,
      vx: 0,
      vz: 0,
      vy: 0,
      yaw: Math.random() * Math.PI * 2,
      phase: Math.random() * Math.PI * 2,
      speedBase,
      wanderX: DIORAMA_ZOMBIE_PARK.cx,
      wanderZ: DIORAMA_ZOMBIE_PARK.cz,
      wanderTimer: 1 + Math.random() * 4,
      active: true,
      hp: maxHp,
      maxHp,
      hasMask: rig.maskMesh !== null,
      hitFlash: 0,
      staggerTimer: 0,
      burnTimer: 0,
      burnTick: 0,
      slowTimer: 0,
      spicyHopTimer: 0,
      airborne: false,
      tumblePitch: 0,
      tumbleSpin: 0,
      deathTimer: 0,
      attackCooldown: 0,
    };
  }

  private placeUnitAmbient(u: ZombieUnit, idx: number): void {
    const cols = 6;
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const fx = PIT_MIN_X + 1.2 + ((col + 0.25 + Math.random() * 0.5) / cols) * (PIT_MAX_X - PIT_MIN_X - 2.4);
    const fz = PIT_MIN_Z + 1.0 + ((row + 0.25 + Math.random() * 0.5) / 5) * (PIT_MAX_Z - PIT_MIN_Z - 2.0);
    const clamped = this.clampToPit(fx, fz);
    u.x = clamped.x;
    u.z = clamped.z;
    u.y = SIDEWALK_Y + 0.08;
    u.vx = 0;
    u.vz = 0;
    u.vy = 0;
    u.airborne = false;
    u.tumblePitch = 0;
    u.deathTimer = 0;
    u.active = true;
    u.hasMask = u.rig.maskMesh !== null;
    if (u.rig.maskMesh) u.rig.maskMesh.visible = true;
    u.rig.root.visible = true;
    u.rig.root.rotation.set(0, u.yaw, 0);
    u.rig.root.position.set(u.x, u.y, u.z);
    u.wanderX = u.x;
    u.wanderZ = u.z;
    u.hitFlash = 0;
    u.burnTimer = 0;
    u.slowTimer = 0;
    u.spicyHopTimer = 0;
    this.resetUnitVisualTint(u);
  }

  private clampToPit(x: number, z: number): { x: number; z: number } {
    let cx = Math.max(PIT_MIN_X, Math.min(PIT_MAX_X, x));
    let cz = Math.max(PIT_MIN_Z, Math.min(PIT_MAX_Z, z));
    // Push smoothly out of central raised stone altar [ALTAR_X ± 3.35, ALTAR_Z ± 2.55]
    const dx = cx - ALTAR_X;
    const dz = cz - ALTAR_Z;
    const hw = 3.4;
    const hd = 2.6;
    if (Math.abs(dx) < hw && Math.abs(dz) < hd) {
      if (hw - Math.abs(dx) < hd - Math.abs(dz)) {
        cx = ALTAR_X + (dx >= 0 ? hw : -hw);
      } else {
        cz = ALTAR_Z + (dz >= 0 ? hd : -hd);
      }
    }
    return { x: cx, z: cz };
  }

  private resetUnitVisualTint(u: ZombieUnit): void {
    for (let i = 0; i < u.rig.hitMats.length; i++) {
      u.rig.hitMats[i].emissive.setHex(u.rig.baseEmissiveColors[i]);
      u.rig.hitMats[i].emissiveIntensity = u.rig.baseEmissiveColors[i] ? 0.55 : 0;
    }
  }

  // ===========================================================================
  // PUBLIC API — AMBIENT TEASING (ALWAYS AVAILABLE DURING NORMAL STROLL)
  // ===========================================================================

  isNearGate(wx: number, wz: number): boolean {
    return (
      wx >= DIORAMA_ZOMBIE_PARK.minX - 6 &&
      wx <= DIORAMA_ZOMBIE_PARK.maxX + 6 &&
      wz >= DIORAMA_ZOMBIE_PARK.minZ - 5 &&
      wz <= DIORAMA_ZOMBIE_PARK.maxZ + 8.5
    );
  }

  triggerTease(kind: ZombieTeaseKind, playerX: number, playerZ: number): string {
    if (this.defenseMode) return '';
    this.sound.playTease(kind);

    if (kind === 'clang') {
      this.gateLureTimer = 8.0;
      this.gateShake = 1.0;
      this.spawnBurstParticles(GATE_X, SIDEWALK_Y + 2.1, GATE_Z, '#fde047', 16, 4.5);
      this.spawnShockRing(GATE_X, SIDEWALK_Y + 0.25, GATE_Z - 0.5, '#84cc16', 5.5, 0.55);
      return '🔔 你猛敲铁门！园内 30 只远古丧尸听到动静蜂拥扑向铁栅栏！';
    }

    // Arc prop from player position over the fence into the pit center-front
    const tx = GATE_X + (Math.random() - 0.5) * 10;
    const tz = GATE_Z - 4.5 - Math.random() * 5.5;
    const sx = Math.max(DIORAMA_ZOMBIE_PARK.minX - 5, Math.min(DIORAMA_ZOMBIE_PARK.maxX + 5, playerX));
    const sz = Math.max(DIORAMA_ZOMBIE_PARK.maxZ + 1.0, Math.min(DIORAMA_ZOMBIE_PARK.maxZ + 8.0, playerZ));
    const flightT = 0.72;
    const g = 18;
    const vx = (tx - sx) / flightT;
    const vz = (tz - sz) / flightT;
    const vy = (SIDEWALK_Y + 0.2 - (SIDEWALK_Y + 1.5) + 0.5 * g * flightT * flightT) / flightT;

    const mat = kind === 'meat' ? this.matMeat : kind === 'hotpot' ? this.matChiliBall : this.matCracker;
    const mesh = new THREE.Mesh(kind === 'meat' ? this.geoPot : this.geoProjectile, mat);
    mesh.scale.setScalar(kind === 'meat' ? 1.25 : 1.35);
    mesh.position.set(sx, SIDEWALK_Y + 1.5, sz);
    this.fxGroup.add(mesh);

    this.projectiles.push({
      kind,
      mesh,
      x: sx,
      y: SIDEWALK_Y + 1.5,
      z: sz,
      vx,
      vy,
      vz,
      gravity: g,
      life: flightT + 0.4,
      isTease: true,
      damage: 0,
      armorMul: 1,
      headMul: 1,
      blastRadius: 5.5,
    });

    if (kind === 'meat') return '🥩 你隔墙扔进一大块生肉，远古丧尸群立刻疯狂扑去抢食！';
    if (kind === 'hotpot') return '🌶️ 你扔进一块老成都牛油火锅底料，古尸被辣得原地乱蹦转圈！';
    return '🧨 你丢进一挂小鞭炮，劈里啪啦把古尸群吓得四散乱窜！';
  }

  // ===========================================================================
  // PUBLIC API — WATCHTOWER 3D REAL-SCENE DEFENSE MODE
  // ===========================================================================

  enterDefenseMode(onHudUpdate: (hud: ZombieDefenseHudSnapshot) => void): void {
    this.onHudUpdate = onHudUpdate;
    this.defenseMode = true;
    this.phase = 'ready';
    this.skyMode = 'community';

    this.camera.fov = 52;
    this.camera.near = 0.4;
    this.camera.updateProjectionMatrix();
    this.aimGroup.visible = true;
    this.clearTransients();
    this.resetDefenseStats();
    this.positionWatchtowerCamera(0);
    this.bindDefenseInputs();
    this.emitHud();
  }

  exitDefenseMode(): void {
    if (!this.defenseMode) return;
    this.unbindDefenseInputs();
    this.defenseMode = false;
    this.phase = 'ready';
    this.onHudUpdate = null;
    this.aimGroup.visible = false;
    this.mouseDown = false;
    this.clearTransients();

    // Restore all 30 zombies cleanly to peaceful ambient graveyard roaming
    this.bossUnit.active = false;
    this.bossUnit.rig.root.visible = false;
    this.units.forEach((u, i) => this.placeUnitAmbient(u, i));
  }

  setSkyMode(mode: ArcadeTimeMode): void {
    this.skyMode = mode;
    this.emitHud();
  }

  startDefenseRun(): void {
    if (!this.defenseMode) return;
    this.clearTransients();
    this.resetDefenseStats();
    this.phase = 'playing';
    this.beginWave(1);
    this.emitHud();
  }

  togglePause(): void {
    if (!this.defenseMode) return;
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.mouseDown = false;
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
    }
    this.emitHud();
  }

  selectWeapon(w: ZombieWeaponId): void {
    this.weapon = w;
    this.emitHud();
  }

  triggerGatePulse(): void {
    if (!this.defenseMode || this.phase !== 'playing' || this.pulseCharge < 1) return;
    this.pulseCharge = 0;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.65);
    this.hitStopTimer = 0.032;
    this.sound.playGatePulse();
    this.spawnShockRing(GATE_X, SIDEWALK_Y + 0.35, GATE_Z - 0.6, '#38bdf8', 9.5, 0.52);
    this.spawnBurstParticles(GATE_X, SIDEWALK_Y + 1.6, GATE_Z - 0.8, '#7dd3fc', 28, 8.5);
    this.pushCallout('⚡ 铁门镇魂脉冲释放！击退全线古尸！', 'info', 2.0);

    for (const u of this.allActiveCombatUnits()) {
      const dx = u.x - GATE_X;
      const dz = u.z - GATE_Z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 9.5) {
        const nx = dist > 0.1 ? dx / dist : 0;
        const nz = dist > 0.1 ? dz / dist : -1;
        this.applyDamage(u, 72, false, true, nx * 11, nz * 11, 4.6, 'blast', '镇魂击退');
        u.staggerTimer = Math.max(u.staggerTimer, 1.5);
      }
    }
    this.emitHud();
  }

  setMuted(muted: boolean): void {
    this.sound.setMuted(muted);
    this.emitHud();
  }

  isDefenseActive(): boolean {
    return this.defenseMode;
  }

  private resetDefenseStats(): void {
    this.wave = 1;
    this.waveQueue = [];
    this.spawnTimer = 0;
    this.waveBreakTimer = 0;
    this.score = 0;
    this.kills = 0;
    this.headshots = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.maxCombo = 0;
    this.gateHp = GATE_MAX_HP;
    this.weapon = 'slingshot';
    this.cooldowns = { slingshot: 0, chili: 0, crossbow: 0, oilpot: 0 };
    this.burstQueue = [];
    this.pulseCharge = 1.0;
    this.durationSec = 0;
    this.shakeTrauma = 0;
    this.recoilKick = 0;
    this.hitStopTimer = 0;
    this.popups = [];
    this.callout = null;

    for (const u of this.units) {
      u.active = false;
      u.rig.root.visible = false;
    }
    this.bossUnit.active = false;
    this.bossUnit.rig.root.visible = false;
  }

  private beginWave(waveNum: number): void {
    this.wave = waveNum;
    const queue: ZombieArchetype[] = [];
    const totalCount = Math.min(30, 10 + waveNum * 4);
    for (let i = 0; i < totalCount; i++) {
      const r = Math.random();
      if (waveNum >= 3 && r < 0.14) queue.push('general');
      else if (waveNum >= 2 && r < 0.34) queue.push('priest');
      else if (r < 0.56) queue.push('bronze');
      else queue.push('ghoul');
    }
    if (waveNum % 3 === 0) {
      queue.push('boss');
      this.pushCallout(`⚠ 第 ${waveNum} 波 · 古蜀青铜尸王降临！瞄准头部打碎面具！`, 'danger', 3.4);
    } else {
      this.pushCallout(`🔥 第 ${waveNum} 波古尸潮暴动（${totalCount} 只）！守住大铁门！`, 'gold', 2.4);
    }
    this.waveQueue = queue;
    this.spawnTimer = 0.25;
    this.sound.playWaveHorn();
  }

  private spawnWaveZombie(arch: ZombieArchetype): void {
    const unit =
      arch === 'boss'
        ? this.bossUnit
        : this.units.find((u) => !u.active && u.archetype === arch) ?? this.units.find((u) => !u.active);
    if (!unit) return;

    const hpScale = 1 + (this.wave - 1) * 0.16;
    const baseHp =
      unit.archetype === 'boss'
        ? 980
        : unit.archetype === 'general'
          ? 220
          : unit.archetype === 'bronze'
            ? 135
            : unit.archetype === 'priest'
              ? 88
              : 78;

    unit.active = true;
    unit.maxHp = Math.round(baseHp * hpScale);
    unit.hp = unit.maxHp;
    unit.hasMask = unit.rig.maskMesh !== null;
    if (unit.rig.maskMesh) unit.rig.maskMesh.visible = true;
    unit.hitFlash = 0;
    unit.staggerTimer = 0;
    unit.burnTimer = 0;
    unit.burnTick = 0;
    unit.slowTimer = 0;
    unit.spicyHopTimer = 0;
    unit.airborne = false;
    unit.tumblePitch = 0;
    unit.deathTimer = 0;
    unit.attackCooldown = 0.4 + Math.random() * 0.4;
    unit.vx = 0;
    unit.vz = 0;
    unit.vy = 0;

    // Spawn from dark northern tomb shadows or central cracked sarcophagus
    const spawnSide = Math.random();
    const sx =
      unit.archetype === 'boss'
        ? ALTAR_X
        : spawnSide < 0.72
          ? PIT_MIN_X + 1.0 + Math.random() * (PIT_MAX_X - PIT_MIN_X - 2.0)
          : spawnSide < 0.86
            ? PIT_MIN_X + 0.8
            : PIT_MAX_X - 0.8;
    const sz =
      unit.archetype === 'boss'
        ? PIT_MIN_Z + 1.8
        : spawnSide < 0.72
          ? PIT_MIN_Z + 0.6 + Math.random() * 3.5
          : PIT_MIN_Z + 2.5 + Math.random() * 6.5;

    unit.x = sx;
    unit.z = sz;
    unit.y = SIDEWALK_Y + 0.08;
    unit.yaw = Math.atan2(GATE_X - sx, GATE_Z - sz);
    unit.rig.root.visible = true;
    unit.rig.root.rotation.set(0, unit.yaw, 0);
    unit.rig.root.position.set(unit.x, unit.y, unit.z);
    this.resetUnitVisualTint(unit);

    // Eerie green earth-rise burst on spawn
    this.spawnBurstParticles(unit.x, SIDEWALK_Y + 0.5, unit.z, unit.archetype === 'boss' ? '#ef4444' : '#4ade80', unit.archetype === 'boss' ? 24 : 8, 3.2);
  }

  private allActiveCombatUnits(): ZombieUnit[] {
    const out: ZombieUnit[] = [];
    for (const u of this.units) if (u.active && u.deathTimer <= 0) out.push(u);
    if (this.bossUnit.active && this.bossUnit.deathTimer <= 0) out.push(this.bossUnit);
    return out;
  }

  // ===========================================================================
  // INPUT BINDINGS FOR WATCHTOWER SHOOTING
  // ===========================================================================

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.defenseMode) return;
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    this.cursorXPct = Math.max(0, Math.min(100, nx * 100));
    this.cursorYPct = Math.max(0, Math.min(100, ny * 100));
    this.pointerNdc.set(nx * 2 - 1, -(ny * 2 - 1));
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.defenseMode || this.phase !== 'playing' || e.button !== 0) return;
    this.onPointerMove(e);
    this.mouseDown = true;
    this.tryFireWeapon();
  };

  private onPointerUp = (): void => {
    this.mouseDown = false;
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.defenseMode || this.phase !== 'playing') return;
    const order: ZombieWeaponId[] = ['slingshot', 'chili', 'crossbow', 'oilpot'];
    const idx = order.indexOf(this.weapon);
    const next = order[(idx + (e.deltaY > 0 ? 1 : -1) + order.length) % order.length];
    this.selectWeapon(next);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.defenseMode) return;
    if (e.code === 'Digit1') this.selectWeapon('slingshot');
    else if (e.code === 'Digit2') this.selectWeapon('chili');
    else if (e.code === 'Digit3') this.selectWeapon('crossbow');
    else if (e.code === 'Digit4') this.selectWeapon('oilpot');
    else if (e.code === 'Space') {
      e.preventDefault();
      if (this.phase === 'ready') this.startDefenseRun();
      else this.triggerGatePulse();
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      if (this.phase === 'playing' || this.phase === 'paused') {
        e.preventDefault();
        this.togglePause();
      }
    }
  };

  private bindDefenseInputs(): void {
    window.addEventListener('pointermove', this.onPointerMove);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
  }

  private unbindDefenseInputs(): void {
    window.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
  }

  // ===========================================================================
  // WEAPON FIRING & AIM RAYCAST
  // ===========================================================================

  private updateAim(): void {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // 1. Check direct ray proximity against active zombie head & body spheres for generous, crisp tactile aiming!
    const ray = this.raycaster.ray;
    let bestUnit: ZombieUnit | null = null;
    let bestHead = false;
    let bestDist = Number.POSITIVE_INFINITY;
    const hitPoint = new THREE.Vector3();

    for (const u of this.allActiveCombatUnits()) {
      const headCenter = this.tmpVec.set(u.x, u.y + u.rig.headHeight, u.z);
      const headR = 0.42 * u.rig.scale;
      const bodyCenter = this.tmpVec2.set(u.x, u.y + u.rig.headHeight * 0.56, u.z);
      const bodyR = u.rig.bodyRadius * 1.25;

      const dHead = ray.distanceSqToPoint(headCenter);
      const camDist = this.camera.position.distanceTo(headCenter);
      if (dHead <= headR * headR && camDist < bestDist) {
        bestDist = camDist;
        bestUnit = u;
        bestHead = true;
        hitPoint.copy(headCenter);
        continue;
      }
      const dBody = ray.distanceSqToPoint(bodyCenter);
      if (dBody <= bodyR * bodyR && camDist < bestDist) {
        bestDist = camDist;
        bestUnit = u;
        bestHead = false;
        hitPoint.copy(bodyCenter);
      }
    }

    this.aimTargetUnit = bestUnit;
    this.aimIsHeadshot = bestHead;

    if (bestUnit) {
      this.aimWorld.copy(hitPoint);
    } else if (ray.intersectPlane(this.pitPlane, this.tmpVec)) {
      this.aimWorld.set(
        Math.max(PIT_MIN_X - 0.5, Math.min(PIT_MAX_X + 0.5, this.tmpVec.x)),
        SIDEWALK_Y + 0.16,
        Math.max(PIT_MIN_Z - 0.5, Math.min(PIT_MAX_Z + 0.5, this.tmpVec.z)),
      );
    }

    // Update 3D aim ring & ballistic arc
    const isLob = this.weapon === 'chili' || this.weapon === 'oilpot';
    const ringRadius = this.weapon === 'oilpot' ? 5.6 : this.weapon === 'chili' ? 4.4 : bestUnit ? 0.85 : 0.65;
    this.aimRing.position.set(this.aimWorld.x, SIDEWALK_Y + 0.16, this.aimWorld.z);
    this.aimRing.scale.setScalar(ringRadius);
    if (this.weapon === 'oilpot') this.aimRingMat.color.set('#fb923c');
    else if (this.weapon === 'chili') this.aimRingMat.color.set('#ef4444');
    else if (bestHead) this.aimRingMat.color.set('#f43f5e');
    else if (bestUnit) this.aimRingMat.color.set('#fde047');
    else this.aimRingMat.color.set('#a3e635');

    // Draw trajectory arc from watchtower muzzle to target
    const muzzleX = TOWER_CAM_BASE.x + 0.45;
    const muzzleY = TOWER_CAM_BASE.y - 0.45;
    const muzzleZ = TOWER_CAM_BASE.z + 0.25;
    const arcLift = isLob ? 4.4 : 0.35;
    for (let i = 0; i < 18; i++) {
      const t = i / 17;
      const px = muzzleX + (this.aimWorld.x - muzzleX) * t;
      const pz = muzzleZ + (this.aimWorld.z - muzzleZ) * t;
      const py = muzzleY + (this.aimWorld.y - muzzleY) * t + Math.sin(t * Math.PI) * arcLift;
      this.aimArcPositions[i * 3] = px;
      this.aimArcPositions[i * 3 + 1] = py;
      this.aimArcPositions[i * 3 + 2] = pz;
    }
    this.aimArcLine.geometry.attributes.position.needsUpdate = true;
    this.aimArcMat.color.copy(this.aimRingMat.color);
  }

  private tryFireWeapon(): void {
    const w = this.weapon;
    if (this.cooldowns[w] > 0) return;
    this.cooldowns[w] = WEAPON_CD[w];

    const tx = this.aimWorld.x;
    const ty = this.aimWorld.y;
    const tz = this.aimWorld.z;

    if (w === 'slingshot') {
      this.recoilKick = Math.min(1, this.recoilKick + 0.45);
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.14);
      this.sound.playSlingshot();
      this.launchDirectProjectile('slingshot', tx, ty, tz, 64, 52, 1.0, 2.55);
    } else if (w === 'crossbow') {
      this.recoilKick = Math.min(1, this.recoilKick + 0.32);
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.12);
      this.sound.playCrossbow();
      this.launchDirectProjectile('crossbow', tx, ty, tz, 72, 30, 1.9, 1.65);
      // Queue 2 rapid follow-up bolts for crisp 3-round burst feel!
      this.burstQueue.push({ delay: 0.075, tx: tx + (Math.random() - 0.5) * 0.35, ty, tz: tz + (Math.random() - 0.5) * 0.35 });
      this.burstQueue.push({ delay: 0.15, tx: tx + (Math.random() - 0.5) * 0.45, ty, tz: tz + (Math.random() - 0.5) * 0.45 });
    } else if (w === 'chili') {
      this.recoilKick = Math.min(1, this.recoilKick + 0.72);
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.28);
      this.sound.playMortarLaunch();
      this.launchLobProjectile('chili', tx, tz, 0.52, 26, 28, 4.4);
    } else {
      this.recoilKick = Math.min(1, this.recoilKick + 0.95);
      this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.38);
      this.sound.playMortarLaunch();
      this.launchLobProjectile('oilpot', tx, tz, 0.58, 28, 138, 5.6);
    }
  }

  private launchDirectProjectile(
    kind: 'slingshot' | 'crossbow',
    tx: number,
    ty: number,
    tz: number,
    speed: number,
    damage: number,
    armorMul: number,
    headMul: number,
  ): void {
    const sx = TOWER_CAM_BASE.x + 0.45;
    const sy = TOWER_CAM_BASE.y - 0.4;
    const sz = TOWER_CAM_BASE.z + 0.25;
    const dx = tx - sx;
    const dy = ty - sy;
    const dz = tz - sz;
    const len = Math.max(0.1, Math.hypot(dx, dy, dz));
    const mesh = new THREE.Mesh(kind === 'crossbow' ? this.geoBolt : this.geoProjectile, kind === 'crossbow' ? this.matBolt : this.matSlingshot);
    mesh.position.set(sx, sy, sz);
    mesh.lookAt(tx, ty, tz);
    this.fxGroup.add(mesh);

    this.projectiles.push({
      kind,
      mesh,
      x: sx,
      y: sy,
      z: sz,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      vz: (dz / len) * speed,
      gravity: kind === 'slingshot' ? 2.5 : 0.8,
      life: 1.1,
      isTease: false,
      damage,
      armorMul,
      headMul,
      blastRadius: 0,
    });
  }

  private launchLobProjectile(
    kind: 'chili' | 'oilpot',
    tx: number,
    tz: number,
    flightT: number,
    gravity: number,
    damage: number,
    blastRadius: number,
  ): void {
    const sx = TOWER_CAM_BASE.x + 0.45;
    const sy = TOWER_CAM_BASE.y - 0.3;
    const sz = TOWER_CAM_BASE.z + 0.25;
    const vx = (tx - sx) / flightT;
    const vz = (tz - sz) / flightT;
    const vy = (SIDEWALK_Y + 0.15 - sy + 0.5 * gravity * flightT * flightT) / flightT;

    const mesh = new THREE.Mesh(kind === 'oilpot' ? this.geoPot : this.geoProjectile, kind === 'oilpot' ? this.matOilPot : this.matChiliBall);
    mesh.scale.setScalar(kind === 'oilpot' ? 1.25 : 1.35);
    mesh.position.set(sx, sy, sz);
    this.fxGroup.add(mesh);

    this.projectiles.push({
      kind,
      mesh,
      x: sx,
      y: sy,
      z: sz,
      vx,
      vy,
      vz,
      gravity,
      life: flightT + 0.4,
      isTease: false,
      damage,
      armorMul: 1.15,
      headMul: 1.0,
      blastRadius,
    });
  }

  // ===========================================================================
  // DAMAGE, KNOCKBACK, MASK DETACHMENT & VISUAL JUICE
  // ===========================================================================

  private applyDamage(
    u: ZombieUnit,
    rawDmg: number,
    headshot: boolean,
    armorPierce: boolean,
    kbX: number,
    kbZ: number,
    launchY: number,
    popupKind: ZombieDamagePopup['kind'],
    tag?: string,
  ): void {
    if (!u.active || u.deathTimer > 0) return;

    let dmg = rawDmg;
    let brokeMask = false;
    const armored = u.archetype === 'bronze' || u.archetype === 'general' || u.archetype === 'boss';

    if (headshot && u.hasMask && u.rig.maskMesh) {
      // Pop off the ancient Sanxingdui bronze mask spinning through the air!
      u.hasMask = false;
      u.rig.maskMesh.visible = false;
      brokeMask = true;
      dmg = Math.round(dmg * 1.25 + 32);
      this.spawnDetachedMask(u);
    } else if (armored && !armorPierce && !headshot) {
      dmg = Math.round(dmg * 0.72);
    }

    u.hp -= dmg;
    u.hitFlash = 0.11;
    u.staggerTimer = Math.max(u.staggerTimer, headshot ? 0.34 : 0.18);

    // Directional knockback & airborne tumble launch!
    const kbScale = u.archetype === 'boss' ? 0.28 : u.archetype === 'general' ? 0.62 : 1.0;
    u.vx += kbX * kbScale;
    u.vz += kbZ * kbScale;
    if (launchY > 0.5 && u.archetype !== 'boss') {
      u.vy = Math.max(u.vy, launchY * kbScale);
      u.airborne = true;
      u.tumbleSpin = (Math.random() > 0.5 ? 1 : -1) * (6 + Math.random() * 5);
    }

    // Visual white-crimson hit flash on struck zombie
    for (const m of u.rig.hitMats) {
      m.emissive.setHex(headshot ? 0xffe4e6 : 0xffffff);
      m.emissiveIntensity = headshot ? 2.6 : 1.9;
    }

    // Head-snap recoil & hit particles
    if (headshot) {
      u.rig.headPivot.rotation.x = -0.85;
      this.headshots++;
      this.hitStopTimer = Math.max(this.hitStopTimer, brokeMask ? 0.036 : 0.022);
      this.spawnBurstParticles(u.x, u.y + u.rig.headHeight, u.z, brokeMask ? '#5eead4' : '#ef4444', brokeMask ? 16 : 11, 5.5);
    } else {
      this.spawnBurstParticles(u.x, u.y + u.rig.headHeight * 0.55, u.z, '#991b1b', 6, 3.6);
    }

    const killed = u.hp <= 0;
    this.sound.playHit(headshot, brokeMask);
    this.hitMarkerKind = killed ? 'kill' : headshot ? 'headshot' : 'hit';
    this.hitMarkerTimer = 0.2;
    this.hitMarkerSeq++;

    const label = brokeMask
      ? `破盔爆头 -${dmg}!`
      : tag
        ? `${tag} -${dmg}`
        : headshot
          ? `爆头 -${dmg}!`
          : `-${dmg}`;
    this.pushPopup(u.x, u.y + u.rig.headHeight + 0.35, u.z, label, brokeMask ? 'armor' : headshot ? 'headshot' : popupKind);

    if (killed) {
      u.hp = 0;
      u.deathTimer = 0.62;
      this.kills++;
      this.combo++;
      this.comboTimer = 3.2;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;

      const basePts =
        u.archetype === 'boss' ? 850 : u.archetype === 'general' ? 180 : u.archetype === 'bronze' ? 120 : u.archetype === 'priest' ? 105 : 80;
      const comboMul = 1 + Math.min(2.0, (this.combo - 1) * 0.12);
      const pts = Math.round(basePts * comboMul + (headshot ? 35 : 0));
      this.score += pts;
      this.pulseCharge = Math.min(1, this.pulseCharge + (u.archetype === 'boss' ? 0.5 : 0.08));

      if (u.archetype === 'boss') {
        this.hitStopTimer = 0.065;
        this.shakeTrauma = 1.0;
        this.sound.playOilExplosion();
        this.spawnShockRing(u.x, SIDEWALK_Y + 0.3, u.z, '#facc15', 7.2, 0.65);
        this.spawnBurstParticles(u.x, u.y + 1.5, u.z, '#f97316', 34, 8.5);
        this.pushCallout(`🏆 击溃古蜀青铜尸王！+${pts} 分！`, 'gold', 3.0);
      } else {
        this.spawnBurstParticles(u.x, u.y + 0.9, u.z, '#4ade80', 10, 4.2);
      }
    }
  }

  private spawnDetachedMask(u: ZombieUnit): void {
    if (!u.rig.maskMesh) return;
    const clone = u.rig.maskMesh.clone();
    clone.visible = true;
    clone.scale.setScalar(u.rig.scale * 1.1);
    clone.position.set(u.x, u.y + u.rig.headHeight, u.z);
    this.fxGroup.add(clone);
    this.debris.push({
      mesh: clone,
      vx: (Math.random() - 0.5) * 4.5,
      vy: 4.8 + Math.random() * 2.2,
      vz: -3.2 - Math.random() * 2.5,
      rx: 8 + Math.random() * 6,
      ry: 10 + Math.random() * 6,
      rz: 6,
      life: 1.6,
    });
  }

  private spawnBurstParticles(x: number, y: number, z: number, colorHex: string, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 150) break;
      const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
      const mesh = new THREE.Mesh(this.geoParticle, mat);
      mesh.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.65) * speed;
      const maxLife = 0.28 + Math.random() * 0.34;
      const s0 = 0.6 + Math.random() * 0.9;
      mesh.scale.setScalar(s0);
      this.fxGroup.add(mesh);
      this.particles.push({
        mesh,
        mat,
        vx: Math.cos(ang) * spd,
        vy: 1.6 + Math.random() * speed * 0.8,
        vz: Math.sin(ang) * spd,
        gravity: 15,
        life: maxLife,
        maxLife,
        scale0: s0,
        scale1: 0.05,
      });
    }
  }

  private spawnShockRing(x: number, y: number, z: number, colorHex: string, maxRadius: number, maxLife: number): void {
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
    mesh.scale.setScalar(0.4);
    this.fxGroup.add(mesh);
    this.shockRings.push({ mesh, mat, life: maxLife, maxLife, maxRadius });
  }

  private spawnHazardZone(kind: 'chili' | 'meat' | 'cracker', x: number, z: number, radius: number, duration: number, isDefense: boolean): void {
    const colorHex = kind === 'chili' ? '#ef4444' : kind === 'meat' ? '#991b1b' : '#f59e0b';
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: kind === 'chili' ? 0.38 : 0.45,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.geoZone, mat);
    mesh.position.set(x, SIDEWALK_Y + 0.14, z);
    mesh.scale.setScalar(kind === 'meat' ? 0.85 : radius);
    this.fxGroup.add(mesh);
    this.hazards.push({ kind, mesh, x, z, radius, life: duration, maxLife: duration, tickTimer: 0.1, isDefense });
  }

  private pushPopup(wx: number, wy: number, wz: number, text: string, kind: ZombieDamagePopup['kind']): void {
    this.tmpVec.set(wx, wy, wz).project(this.camera);
    if (this.tmpVec.z > 1) return;
    const xPct = (this.tmpVec.x * 0.5 + 0.5) * 100;
    const yPct = (-this.tmpVec.y * 0.5 + 0.5) * 100;
    if (xPct < 2 || xPct > 98 || yPct < 4 || yPct > 96) return;
    this.popups.push({ id: this.popupNextId++, text, xPct, yPct, kind, age: 0 });
    if (this.popups.length > 14) this.popups.shift();
  }

  private pushCallout(text: string, tone: 'danger' | 'gold' | 'info', timer: number): void {
    this.callout = { text, tone, timer };
  }

  // ===========================================================================
  // MAIN FRAME UPDATE (BOTH AMBIENT STROLL & WATCHTOWER DEFENSE)
  // ===========================================================================

  update(dt: number, elapsed: number, spectators: ReadonlyArray<{ x: number; z: number }>, nightFactor: number): void {
    // Hit-stop micro freeze for visceral impact weight
    let simDt = dt;
    if (this.defenseMode && this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      simDt = dt * 0.12;
    }

    if (this.gateShake > 0) this.gateShake = Math.max(0, this.gateShake - dt * 2.8);
    if (this.gateLureTimer > 0) this.gateLureTimer = Math.max(0, this.gateLureTimer - dt);

    const camDist = this.camera.position.distanceTo(
      this.tmpVec.set(DIORAMA_ZOMBIE_PARK.cx, SIDEWALK_Y + 2, DIORAMA_ZOMBIE_PARK.cz),
    );
    const gateHpRatio = this.defenseMode ? Math.max(0, this.gateHp / GATE_MAX_HP) : 1;
    this.sanctuary.update(elapsed, simDt, {
      tense: this.defenseMode,
      gateShake: this.gateShake,
      gateHpRatio,
      nightFactor,
      camDist,
    });

    if (this.defenseMode) {
      this.updateDefenseFrame(dt, simDt, elapsed);
    } else {
      this.updateAmbientFrame(dt, elapsed, spectators, nightFactor);
    }

    this.updateProjectiles(simDt);
    this.updateHazards(simDt, elapsed);
    this.updateDebrisAndVfx(simDt);
  }

  private updateAmbientFrame(
    dt: number,
    elapsed: number,
    spectators: ReadonlyArray<{ x: number; z: number }>,
    nightFactor: number,
  ): void {
    // Distance LOD in ambient mode: far away (>130m) hide pit mob; mid-far (88..130m) show 10 reps; close (<88m) show all 30!
    const camDist = Math.hypot(
      this.camera.position.x - DIORAMA_ZOMBIE_PARK.cx,
      this.camera.position.z - DIORAMA_ZOMBIE_PARK.cz,
    );
    const maxVisible = camDist > 135 ? 0 : camDist > 88 ? 10 : this.units.length;

    // Find nearest meat or hotpot or cracker tease zone
    const meatZone = this.hazards.find((h) => h.kind === 'meat');
    const crackerZone = this.hazards.find((h) => h.kind === 'cracker');

    for (let idx = 0; idx < this.units.length; idx++) {
      const u = this.units[idx];
      if (!u.active) continue;
      const show = idx < maxVisible;
      u.rig.root.visible = show;
      if (!show) continue;
      // Glowing eyes brighten eerily at night!
      u.rig.eyeMat.emissiveIntensity = 1.6 + nightFactor * 2.2;

      let targetX = u.wanderX;
      let targetZ = u.wanderZ;
      let speed = u.speedBase * 0.42;
      let agitated = false;

      if (crackerZone && Math.hypot(u.x - crackerZone.x, u.z - crackerZone.z) < 9.5) {
        // Flee firecrackers in panic!
        const dx = u.x - crackerZone.x;
        const dz = u.z - crackerZone.z;
        const d = Math.max(0.2, Math.hypot(dx, dz));
        targetX = u.x + (dx / d) * 6;
        targetZ = u.z + (dz / d) * 6;
        speed = u.speedBase * 1.15;
        agitated = true;
      } else if (meatZone) {
        // Mob rush raw meat hunk!
        const ang = u.id * 1.17;
        targetX = meatZone.x + Math.cos(ang) * 1.3;
        targetZ = meatZone.z + Math.sin(ang) * 1.3;
        speed = u.speedBase * 0.95;
        agitated = true;
      } else if (this.gateLureTimer > 0) {
        // Clang gate lure: all 30 zombies crowd the South Iron Gate!
        const spreadX = ((u.id % 10) - 4.5) * 0.68;
        const rowZ = Math.floor(u.id / 10) * 0.95;
        targetX = GATE_X + spreadX;
        targetZ = PIT_MAX_Z - 0.15 - rowZ;
        speed = u.speedBase * 0.98;
        agitated = true;
      } else {
        // Check if any living player / AI resident is close to the fence!
        let nearestSpec: { x: number; z: number } | null = null;
        let bestD = 9.5;
        for (const s of spectators) {
          const d = Math.hypot(s.x - u.x, s.z - u.z);
          if (d < bestD) {
            bestD = d;
            nearestSpec = s;
          }
        }
        if (nearestSpec) {
          targetX = nearestSpec.x;
          targetZ = nearestSpec.z;
          speed = u.speedBase * 0.82;
          agitated = true;
        } else {
          u.wanderTimer -= dt;
          if (u.wanderTimer <= 0 || Math.hypot(u.wanderX - u.x, u.wanderZ - u.z) < 0.7) {
            u.wanderTimer = 3.2 + Math.random() * 5.0;
            u.wanderX = PIT_MIN_X + Math.random() * (PIT_MAX_X - PIT_MIN_X);
            u.wanderZ = PIT_MIN_Z + Math.random() * (PIT_MAX_Z - PIT_MIN_Z);
          }
        }
      }

      const dx = targetX - u.x;
      const dz = targetZ - u.z;
      const dist = Math.hypot(dx, dz);

      if (u.spicyHopTimer > 0) {
        u.spicyHopTimer = Math.max(0, u.spicyHopTimer - dt);
        u.yaw += dt * 7.5;
        u.y = SIDEWALK_Y + 0.08 + Math.abs(Math.sin(elapsed * 15 + u.phase)) * 0.65;
        for (const m of u.rig.hitMats) {
          m.emissive.setHex(0xea580c);
          m.emissiveIntensity = 0.85;
        }
      } else {
        u.y = SIDEWALK_Y + 0.08;
        if (u.hitFlash <= 0) this.resetUnitVisualTint(u);
        if (dist > 0.25) {
          const nx = dx / dist;
          const nz = dz / dist;
          const next = this.clampToPit(u.x + nx * speed * dt, u.z + nz * speed * dt);
          u.x = next.x;
          u.z = next.z;
          const desiredYaw = Math.atan2(nx, nz);
          u.yaw = this.lerpAngle(u.yaw, desiredYaw, Math.min(1, dt * 6));
        }
      }

      // Soft separation so zombies look like a creepy mob without stacking on 1 exact point
      this.applySoftSeparation(u, dt);
      this.animateZombieRig(u, dt, elapsed, agitated ? 1.35 : 0.65, agitated && u.z > PIT_MAX_Z - 1.1);
    }
  }

  private updateDefenseFrame(dt: number, simDt: number, elapsed: number): void {
    this.positionWatchtowerCamera(dt);
    this.updateAim();

    if (this.phase === 'playing') {
      this.durationSec += dt;
      this.pulseCharge = Math.min(1, this.pulseCharge + dt * 0.045);

      for (const w of ['slingshot', 'chili', 'crossbow', 'oilpot'] as const) {
        if (this.cooldowns[w] > 0) this.cooldowns[w] = Math.max(0, this.cooldowns[w] - dt);
      }

      // Process crossbow 3-bolt burst queue
      for (let i = this.burstQueue.length - 1; i >= 0; i--) {
        this.burstQueue[i].delay -= dt;
        if (this.burstQueue[i].delay <= 0) {
          const b = this.burstQueue.splice(i, 1)[0];
          this.sound.playCrossbow();
          this.recoilKick = Math.min(1, this.recoilKick + 0.16);
          this.launchDirectProjectile('crossbow', b.tx, b.ty, b.tz, 72, 30, 1.9, 1.65);
        }
      }

      if (this.mouseDown) this.tryFireWeapon();

      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.combo = 0;
      }

      // Spawn queued zombies for current wave
      if (this.waveQueue.length > 0) {
        this.spawnTimer -= simDt;
        if (this.spawnTimer <= 0) {
          const nextArch = this.waveQueue.shift()!;
          this.spawnWaveZombie(nextArch);
          this.spawnTimer = Math.max(0.32, 1.05 - this.wave * 0.08) * (0.75 + Math.random() * 0.5);
        }
      }

      // Update active combat zombies (30 regular + Boss)
      const roster = [...this.units, this.bossUnit];
      let aliveCount = 0;
      for (const u of roster) {
        if (!u.active) continue;

        if (u.deathTimer > 0) {
          u.deathTimer -= simDt;
          u.rig.root.rotation.x = Math.min(Math.PI * 0.48, u.rig.root.rotation.x + simDt * 4.5);
          u.rig.root.position.y = Math.max(SIDEWALK_Y - 0.15, u.rig.root.position.y - simDt * 0.9);
          if (u.deathTimer <= 0) {
            u.active = false;
            u.rig.root.visible = false;
          }
          continue;
        }

        aliveCount++;
        u.rig.eyeMat.emissiveIntensity = u.archetype === 'boss' ? 4.4 : 3.2;

        // Hit flash & burn tick updates
        if (u.hitFlash > 0) {
          u.hitFlash -= dt;
          if (u.hitFlash <= 0) this.resetUnitVisualTint(u);
        }
        if (u.burnTimer > 0) {
          u.burnTimer -= simDt;
          u.burnTick -= simDt;
          if (u.hitFlash <= 0) {
            for (const m of u.rig.hitMats) {
              m.emissive.setHex(0xea580c);
              m.emissiveIntensity = 0.75;
            }
          }
          if (u.burnTick <= 0) {
            u.burnTick = 0.48;
            this.applyDamage(u, 15, false, true, 0, 0, 0, 'burn', '灼烧');
            if (u.deathTimer > 0) continue;
          }
          if (u.burnTimer <= 0 && u.hitFlash <= 0) this.resetUnitVisualTint(u);
        }
        if (u.slowTimer > 0) u.slowTimer -= simDt;
        if (u.staggerTimer > 0) u.staggerTimer -= simDt;

        // Airborne launch physics (Oil Pot blast!)
        if (u.airborne) {
          u.vy -= 20 * simDt;
          u.y += u.vy * simDt;
          u.x += u.vx * simDt;
          u.z += u.vz * simDt;
          u.tumblePitch += u.tumbleSpin * simDt;
          const clamped = this.clampToPit(u.x, u.z);
          u.x = clamped.x;
          u.z = clamped.z;
          if (u.y <= SIDEWALK_Y + 0.08) {
            u.y = SIDEWALK_Y + 0.08;
            u.vy = 0;
            u.vx *= 0.3;
            u.vz *= 0.3;
            u.airborne = false;
            u.tumblePitch = 0;
            u.staggerTimer = Math.max(u.staggerTimer, 0.45);
          }
        } else {
          // Decay horizontal knockback velocity
          u.x += u.vx * simDt;
          u.z += u.vz * simDt;
          u.vx *= Math.exp(-8 * simDt);
          u.vz *= Math.exp(-8 * simDt);

          // Advance menacingly toward South Iron Gate (x ∈ [GATE_X-2.8 .. GATE_X+2.8], z = PIT_MAX_Z)
          const gateTargetX = GATE_X + ((u.id % 7) - 3) * 0.78;
          const gateTargetZ = PIT_MAX_Z;
          const dx = gateTargetX - u.x;
          const dz = gateTargetZ - u.z;
          const dist = Math.hypot(dx, dz);

          const isAtGate = u.z >= PIT_MAX_Z - 0.55 && Math.abs(u.x - GATE_X) <= 3.6;
          if (isAtGate) {
            u.yaw = this.lerpAngle(u.yaw, 0, Math.min(1, simDt * 8));
            u.attackCooldown -= simDt;
            if (u.attackCooldown <= 0 && u.staggerTimer <= 0) {
              u.attackCooldown = u.archetype === 'boss' ? 1.15 : 1.35;
              const gateDmg =
                u.archetype === 'boss' ? 68 : u.archetype === 'general' ? 28 : u.archetype === 'bronze' ? 18 : 13;
              this.gateHp = Math.max(0, this.gateHp - gateDmg);
              this.gateShake = Math.min(1, this.gateShake + (u.archetype === 'boss' ? 0.95 : 0.45));
              this.shakeTrauma = Math.min(1, this.shakeTrauma + (u.archetype === 'boss' ? 0.42 : 0.14));
              this.sound.playGateSlam();
              this.spawnBurstParticles(u.x, SIDEWALK_Y + 1.4, GATE_Z - 0.2, '#f97316', 7, 3.8);
              if (this.gateHp <= 0) {
                this.phase = 'gameover';
                this.mouseDown = false;
                this.pushCallout('💀 大铁门被远古尸潮撞破！防线失守！', 'danger', 4.0);
                this.emitHud();
                break;
              }
            }
          } else if (u.staggerTimer <= 0 && dist > 0.15) {
            const waveSpeedBoost = 1 + Math.min(0.45, (this.wave - 1) * 0.06);
            const slowMul = u.slowTimer > 0 ? 0.45 : 1.0;
            const spd = u.speedBase * waveSpeedBoost * slowMul;
            const nx = dx / dist;
            const nz = dz / dist;
            u.x += nx * spd * simDt;
            u.z += nz * spd * simDt;
            u.yaw = this.lerpAngle(u.yaw, Math.atan2(nx, nz), Math.min(1, simDt * 7));
          }

          const clamped = this.clampToPit(u.x, u.z);
          u.x = clamped.x;
          u.z = clamped.z;
          this.applySoftSeparation(u, simDt);
        }

        const slamming = !u.airborne && u.z >= PIT_MAX_Z - 0.65 && Math.abs(u.x - GATE_X) <= 3.6;
        this.animateZombieRig(u, simDt, elapsed, u.slowTimer > 0 ? 0.75 : 1.55, slamming);
      }

      // Check wave clear!
      if (this.phase === 'playing' && this.waveQueue.length === 0 && aliveCount === 0) {
        this.waveBreakTimer += dt;
        if (this.waveBreakTimer >= 1.9) {
          this.waveBreakTimer = 0;
          this.gateHp = Math.min(GATE_MAX_HP, this.gateHp + 130);
          this.score += 180 * this.wave;
          this.beginWave(this.wave + 1);
        }
      }
    }

    // Update UI timers
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= dt;
      if (this.hitMarkerTimer <= 0) this.hitMarkerKind = 'none';
    }
    if (this.callout) {
      this.callout.timer -= dt;
      if (this.callout.timer <= 0) this.callout = null;
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].age += dt;
      this.popups[i].yPct -= dt * 7.5;
      if (this.popups[i].age > 0.85) this.popups.splice(i, 1);
    }

    this.hudSyncTimer += dt;
    if (this.hudSyncTimer >= 0.045) {
      this.hudSyncTimer = 0;
      this.emitHud();
    }
  }

  private positionWatchtowerCamera(dt: number): void {
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.4);
    this.recoilKick = Math.max(0, this.recoilKick - dt * 5.2);

    const shake = this.shakeTrauma * this.shakeTrauma;
    const t = performance.now() * 0.025;
    const sx = Math.sin(t * 2.1) * 0.24 * shake;
    const sy = Math.cos(t * 2.7) * 0.22 * shake + this.recoilKick * 0.14;
    const sz = Math.sin(t * 1.8) * 0.18 * shake;

    this.camera.position.set(TOWER_CAM_BASE.x + sx, TOWER_CAM_BASE.y + sy, TOWER_CAM_BASE.z + sz);

    // Looking East (+X) from the West watchtower across the full 30m pit + unobstructed side-view of the South Gate!
    const lookX = DIORAMA_ZOMBIE_PARK.cx + 0.5 + this.pointerNdc.y * 2.8;
    const lookY = SIDEWALK_Y + 0.9 + this.pointerNdc.y * 1.4 + this.recoilKick * 0.45;
    const lookZ = DIORAMA_ZOMBIE_PARK.cz + 1.6 + this.pointerNdc.x * 3.6;
    this.tmpLook.set(lookX, lookY, lookZ);
    this.camera.lookAt(this.tmpLook);
  }

  private applySoftSeparation(u: ZombieUnit, dt: number): void {
    const minD = 0.82 * u.rig.scale;
    const minD2 = minD * minD;
    for (const o of this.units) {
      if (o === u || !o.active || o.deathTimer > 0) continue;
      const dx = u.x - o.x;
      const dz = u.z - o.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 0.0001 && d2 < minD2) {
        const d = Math.sqrt(d2);
        const push = (minD - d) * 2.6 * dt;
        u.x += (dx / d) * push;
        u.z += (dz / d) * push;
      }
    }
    const clamped = this.clampToPit(u.x, u.z);
    u.x = clamped.x;
    u.z = clamped.z;
  }

  private animateZombieRig(u: ZombieUnit, dt: number, elapsed: number, gaitMul: number, clawingGate: boolean): void {
    const r = u.rig;
    r.root.position.set(u.x, u.y, u.z);

    if (u.airborne) {
      r.root.rotation.set(u.tumblePitch, u.yaw, u.tumblePitch * 0.45);
      r.leftArmPivot.rotation.x = -2.4;
      r.rightArmPivot.rotation.x = -2.2;
      return;
    }

    r.root.rotation.set(0, u.yaw, 0);
    const t = elapsed * 5.2 * gaitMul + u.phase;
    const limp = Math.sin(t);
    const limp2 = Math.cos(t);

    // Upright rigid corpse spine (no forward slouch); staggers backward cleanly when hit
    const staggerLean = u.staggerTimer > 0 ? -0.34 * Math.min(1, u.staggerTimer * 3.5) : 0;
    r.bodyPivot.rotation.x = 0.03 + staggerLean + Math.abs(limp) * 0.025;
    r.bodyPivot.rotation.z = limp * 0.085;

    // Creepy twitching head & gaping chattering mandible jaw
    const twitch = Math.sin(elapsed * 13 + u.phase * 3) > 0.94 ? 0.22 : 0;
    r.headPivot.rotation.x += (0.02 - r.headPivot.rotation.x) * Math.min(1, dt * 10);
    r.headPivot.rotation.z = Math.sin(t * 0.65) * 0.14 + twitch;
    const jawGape = clawingGate
      ? 0.42 + Math.abs(Math.sin(elapsed * 11 + u.phase)) * 0.28
      : 0.12 + Math.max(0, Math.sin(elapsed * 4.5 + u.phase * 2)) * 0.24;
    r.jawPivot.rotation.x = jawGape;

    // Clawing/slamming iron gate vs stiff upright stalking reach
    if (clawingGate) {
      const slam = Math.sin(elapsed * 9.5 + u.phase);
      r.leftArmPivot.rotation.x = -1.68 + slam * 0.48;
      r.rightArmPivot.rotation.x = -1.68 - slam * 0.48;
      r.leftLegPivot.rotation.x = 0.08;
      r.rightLegPivot.rotation.x = -0.08;
    } else {
      r.leftArmPivot.rotation.x = -1.36 + limp * 0.18;
      r.rightArmPivot.rotation.x = -1.30 - limp * 0.16;
      r.leftLegPivot.rotation.x = limp * 0.46;
      r.rightLegPivot.rotation.x = -limp2 * 0.38;
    }
  }

  private updateProjectiles(dt: number): void {
    const targets = this.defenseMode ? this.allActiveCombatUnits() : [];
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);
      if (p.kind === 'oilpot' || p.kind === 'chili' || p.isTease) {
        p.mesh.rotation.x += dt * 9;
        p.mesh.rotation.z += dt * 6;
      }

      let hit = false;

      // Direct hit check for Slingshot & Crossbow
      if (!p.isTease && p.blastRadius === 0) {
        for (const u of targets) {
          const headY = u.y + u.rig.headHeight;
          const dHead = Math.hypot(p.x - u.x, p.y - headY, p.z - u.z);
          if (dHead <= 0.44 * u.rig.scale) {
            const vLen = Math.max(0.1, Math.hypot(p.vx, p.vz));
            const kb = p.kind === 'slingshot' ? 4.8 : 2.6;
            this.applyDamage(
              u,
              Math.round(p.damage * p.headMul),
              true,
              p.armorMul > 1.2,
              (p.vx / vLen) * kb,
              (p.vz / vLen) * kb,
              0,
              'headshot',
            );
            hit = true;
            break;
          }
          const bodyY = u.y + u.rig.headHeight * 0.54;
          const dBody = Math.hypot(p.x - u.x, (p.y - bodyY) * 0.72, p.z - u.z);
          if (dBody <= u.rig.bodyRadius * 1.15) {
            const vLen = Math.max(0.1, Math.hypot(p.vx, p.vz));
            const kb = p.kind === 'slingshot' ? 3.2 : 1.9;
            const dmg =
              p.armorMul > 1.2 && (u.archetype === 'bronze' || u.archetype === 'general' || u.archetype === 'boss')
                ? Math.round(p.damage * p.armorMul)
                : p.damage;
            this.applyDamage(
              u,
              dmg,
              false,
              p.armorMul > 1.2,
              (p.vx / vLen) * kb,
              (p.vz / vLen) * kb,
              0,
              p.armorMul > 1.2 ? 'armor' : 'normal',
              p.armorMul > 1.2 ? '破甲' : undefined,
            );
            hit = true;
            break;
          }
        }
      }

      // Ground detonation for Lob Weapons & Tease Props
      if (!hit && (p.y <= SIDEWALK_Y + 0.16 || p.life <= 0)) {
        hit = true;
        if (p.isTease) {
          this.detonateTeaseProp(p.kind as ZombieTeaseKind, p.x, p.z);
        } else if (p.kind === 'chili') {
          this.detonateChiliMortar(p.x, p.z, p.damage, p.blastRadius);
        } else if (p.kind === 'oilpot') {
          this.detonateOilPot(p.x, p.z, p.damage, p.blastRadius);
        } else {
          this.spawnBurstParticles(p.x, SIDEWALK_Y + 0.18, p.z, '#cbd5e1', 5, 2.5);
        }
      }

      if (hit) {
        this.fxGroup.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private detonateTeaseProp(kind: ZombieTeaseKind, x: number, z: number): void {
    const c = this.clampToPit(x, z);
    if (kind === 'meat') {
      this.spawnHazardZone('meat', c.x, c.z, 2.2, 8.5, false);
      this.spawnBurstParticles(c.x, SIDEWALK_Y + 0.4, c.z, '#dc2626', 10, 3.0);
    } else if (kind === 'hotpot') {
      this.sound.playChiliBurst();
      this.spawnShockRing(c.x, SIDEWALK_Y + 0.25, c.z, '#ef4444', 5.2, 0.5);
      this.spawnBurstParticles(c.x, SIDEWALK_Y + 0.5, c.z, '#f97316', 24, 5.2);
      this.spawnHazardZone('chili', c.x, c.z, 4.8, 6.0, false);
    } else if (kind === 'cracker') {
      this.spawnShockRing(c.x, SIDEWALK_Y + 0.25, c.z, '#facc15', 5.5, 0.45);
      this.spawnBurstParticles(c.x, SIDEWALK_Y + 0.6, c.z, '#fde047', 22, 6.5);
      this.spawnHazardZone('cracker', c.x, c.z, 6.5, 4.2, false);
    }
  }

  private detonateChiliMortar(x: number, z: number, dmg: number, radius: number): void {
    this.sound.playChiliBurst();
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.34);
    this.spawnShockRing(x, SIDEWALK_Y + 0.25, z, '#ef4444', radius, 0.45);
    this.spawnBurstParticles(x, SIDEWALK_Y + 0.55, z, '#f97316', 26, 6.2);
    this.spawnHazardZone('chili', x, z, radius, 4.6, true);

    for (const u of this.allActiveCombatUnits()) {
      const dist = Math.hypot(u.x - x, u.z - z);
      if (dist <= radius) {
        u.slowTimer = 4.6;
        u.burnTimer = 4.2;
        u.burnTick = 0.42;
        this.applyDamage(u, dmg, false, true, 0, -2.5, 0, 'burn', '麻辣灼烧');
      }
    }
  }

  private detonateOilPot(x: number, z: number, dmg: number, radius: number): void {
    this.sound.playOilExplosion();
    this.hitStopTimer = 0.04;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.88);
    this.spawnShockRing(x, SIDEWALK_Y + 0.32, z, '#fb923c', radius * 1.15, 0.56);
    this.spawnShockRing(x, SIDEWALK_Y + 0.48, z, '#fde047', radius * 0.78, 0.38);
    this.spawnBurstParticles(x, SIDEWALK_Y + 0.8, z, '#f97316', 38, 9.5);
    this.spawnBurstParticles(x, SIDEWALK_Y + 1.0, z, '#fde047', 22, 7.8);

    let blasted = 0;
    for (const u of this.allActiveCombatUnits()) {
      const dx = u.x - x;
      const dz = u.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist <= radius) {
        const falloff = Math.max(0.55, 1 - dist / (radius * 1.3));
        const nx = dist > 0.15 ? dx / dist : (Math.random() - 0.5);
        const nz = dist > 0.15 ? dz / dist : -1;
        u.burnTimer = Math.max(u.burnTimer, 3.0);
        this.applyDamage(
          u,
          Math.round(dmg * falloff),
          false,
          true,
          nx * (10.5 + falloff * 5.0),
          nz * (10.5 + falloff * 5.0) - 3.0,
          5.6 + falloff * 2.8,
          'blast',
          '炸飞',
        );
        blasted++;
      }
    }
    if (blasted >= 4) {
      this.pushCallout(`💥 火油烈焰横扫！一口气炸飞 ${blasted} 只古尸！`, 'gold', 1.9);
    }
  }

  private updateHazards(dt: number, elapsed: number): void {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.life -= dt;
      h.tickTimer -= dt;

      const mat = h.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.min(0.45, (h.life / h.maxLife) * 0.55);

      if (h.tickTimer <= 0) {
        h.tickTimer = h.kind === 'cracker' ? 0.22 : 0.45;
        if (h.kind === 'chili') {
          this.spawnBurstParticles(
            h.x + (Math.random() - 0.5) * h.radius * 1.2,
            SIDEWALK_Y + 0.35,
            h.z + (Math.random() - 0.5) * h.radius * 1.2,
            '#ef4444',
            3,
            2.2,
          );
          const list = h.isDefense ? this.allActiveCombatUnits() : this.units;
          for (const u of list) {
            if (!u.active) continue;
            if (Math.hypot(u.x - h.x, u.z - h.z) <= h.radius) {
              if (h.isDefense) {
                u.slowTimer = Math.max(u.slowTimer, 1.0);
                u.burnTimer = Math.max(u.burnTimer, 1.2);
              } else {
                u.spicyHopTimer = 1.6;
              }
            }
          }
        } else if (h.kind === 'cracker') {
          this.spawnBurstParticles(
            h.x + Math.sin(elapsed * 20) * 1.4,
            SIDEWALK_Y + 0.45,
            h.z + Math.cos(elapsed * 17) * 1.4,
            '#facc15',
            6,
            4.8,
          );
        }
      }

      if (h.life <= 0) {
        this.fxGroup.remove(h.mesh);
        (h.mesh.material as THREE.Material).dispose();
        this.hazards.splice(i, 1);
      }
    }
  }

  private updateDebrisAndVfx(dt: number): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      d.vy -= 18 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      d.mesh.rotation.x += d.rx * dt;
      d.mesh.rotation.y += d.ry * dt;
      d.mesh.rotation.z += d.rz * dt;
      if (d.mesh.position.y < SIDEWALK_Y + 0.16) {
        d.mesh.position.y = SIDEWALK_Y + 0.16;
        d.vy = Math.abs(d.vy) * 0.35;
        d.vx *= 0.65;
        d.vz *= 0.65;
      }
      if (d.life <= 0) {
        this.fxGroup.remove(d.mesh);
        this.debris.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(SIDEWALK_Y + 0.08, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      const t = 1 - Math.max(0, p.life / p.maxLife);
      p.mesh.scale.setScalar(p.scale0 + (p.scale1 - p.scale0) * t);
      p.mat.opacity = 1 - t;
      if (p.life <= 0) {
        this.fxGroup.remove(p.mesh);
        p.mat.dispose();
        this.particles.splice(i, 1);
      }
    }

    for (let i = this.shockRings.length - 1; i >= 0; i--) {
      const r = this.shockRings[i];
      r.life -= dt;
      const t = 1 - Math.max(0, r.life / r.maxLife);
      r.mesh.scale.setScalar(0.5 + (r.maxRadius - 0.5) * (1 - (1 - t) * (1 - t)));
      r.mat.opacity = (1 - t) * 0.85;
      if (r.life <= 0) {
        this.fxGroup.remove(r.mesh);
        r.mat.dispose();
        this.shockRings.splice(i, 1);
      }
    }
  }

  private clearTransients(): void {
    for (const p of this.projectiles) this.fxGroup.remove(p.mesh);
    this.projectiles.length = 0;
    for (const h of this.hazards) {
      this.fxGroup.remove(h.mesh);
      (h.mesh.material as THREE.Material).dispose();
    }
    this.hazards.length = 0;
    for (const d of this.debris) this.fxGroup.remove(d.mesh);
    this.debris.length = 0;
    for (const p of this.particles) {
      this.fxGroup.remove(p.mesh);
      p.mat.dispose();
    }
    this.particles.length = 0;
    for (const r of this.shockRings) {
      this.fxGroup.remove(r.mesh);
      r.mat.dispose();
    }
    this.shockRings.length = 0;
    this.burstQueue.length = 0;
  }

  private emitHud(): void {
    if (!this.onHudUpdate) return;
    const aliveInField = this.allActiveCombatUnits().length;
    this.onHudUpdate({
      phase: this.phase,
      skyMode: this.skyMode,
      wave: this.wave,
      remainingInWave: aliveInField + this.waveQueue.length,
      score: this.score,
      kills: this.kills,
      headshots: this.headshots,
      combo: this.combo,
      maxCombo: this.maxCombo,
      gateHp: Math.round(this.gateHp),
      gateMaxHp: GATE_MAX_HP,
      weapon: this.weapon,
      cooldowns: { ...this.cooldowns },
      maxCooldowns: { ...WEAPON_CD },
      pulseCharge: this.pulseCharge,
      bossHp: this.bossUnit.active && this.bossUnit.deathTimer <= 0 ? Math.round(this.bossUnit.hp) : 0,
      bossMaxHp: this.bossUnit.maxHp,
      bossName: '古蜀青铜尸王',
      durationSec: Math.round(this.durationSec),
      muted: this.sound.isMuted(),
      cursorXPct: this.cursorXPct,
      cursorYPct: this.cursorYPct,
      cursorLockedHead: this.aimIsHeadshot && this.aimTargetUnit !== null,
      cursorLockedBody: this.aimTargetUnit !== null,
      hitMarkerKind: this.hitMarkerKind,
      hitMarkerSeq: this.hitMarkerSeq,
      callout: this.callout ? { text: this.callout.text, tone: this.callout.tone } : null,
      popups: this.popups.map((p) => ({ ...p })),
    });
  }

  private lerpAngle(cur: number, target: number, k: number): number {
    let diff = ((target - cur + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return cur + diff * k;
  }

  dispose(): void {
    this.unbindDefenseInputs();
    this.clearTransients();
    this.sanctuary.dispose();
    this.shared.dispose();
    this.sound.dispose();
    this.geoProjectile.dispose();
    this.geoBolt.dispose();
    this.geoPot.dispose();
    this.geoParticle.dispose();
    this.geoRing.dispose();
    this.geoZone.dispose();
    this.matSlingshot.dispose();
    this.matChiliBall.dispose();
    this.matBolt.dispose();
    this.matOilPot.dispose();
    this.matMeat.dispose();
    this.matCracker.dispose();
    this.aimRingMat.dispose();
    this.aimArcLine.geometry.dispose();
    this.aimArcMat.dispose();
    this.scene.remove(this.group);
  }
}
