import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import {
  DIORAMA_COLLIDERS,
  DIORAMA_WALKABLE_HALF_M,
  PLAYER_LOCOMOTION,
  findDioramaDoorway,
  resolveDioramaSolidCollisions,
} from '@aitown/shared';
import { getDioramaGroundY } from './dioramaInfrastructure';
import { LIGHTING_PRESETS, disposeThreeGroup, type DioramaTimeOfDay } from './dioramaPalette';
import { TOWER_LIFT, type TowerSightseeingLift } from './towerLift';
import { createZombieSharedResources, type AncientZombieRig, type ZombieSharedResources } from './zombieParkAssets';
import { BreakoutAudio, type BreakoutWeaponId } from './breakoutAudio';
import {
  BREAKOUT_WEAPONS,
  BreakoutEnemySharedAssets,
  BreakoutViewmodel,
  createBloodSplatterTexture,
  createBulletHoleTexture,
  createCombatDropMesh,
  createExtractionSmokeBeacon,
  createFlyingHelmetMesh,
  createGlowSprite,
  createRescueHelicopter,
  getSharedGlowTexture,
  type ExtractionBeaconRig,
  type MercArchetype,
  type MercRig,
  type RescueHeliRig,
} from './breakoutAssets';
import { BreakoutPhysicsWorld, type PhysicsExplosionEvent } from './breakoutPhysics';
import { sampleWalkableCoasterDeck } from './kartPhysics';

export type BreakoutPhase = 'ready' | 'playing' | 'paused' | 'victory' | 'failed';
export type BreakoutStage = 'street_assault' | 'lift_ride' | 'helipad_hold' | 'boarding' | 'scenic_flight';
export type BreakoutDifficultyId = 'kindergarten' | 'elementary' | 'middle' | 'high' | 'college' | 'beast';

export interface BreakoutDifficultySpec {
  id: BreakoutDifficultyId;
  label: string;
  badge: string;
  tagline: string;
  accentHex: string;
  hpMul: number;
  dmgMul: number;
  accMul: number;
  speedMul: number;
  matchTimeSec: number;
  regenDelaySec: number;
  maxArmor: number;
  fragCooldownSec: number;
  mercBurstSize: number;
  mercFireIntervalMul: number;
  roofWaves: number;
  extraEncounterUnits: number;
  scoreMul: number;
}

export const BREAKOUT_DIFFICULTIES: readonly BreakoutDifficultySpec[] = [
  {
    id: 'kindergarten',
    label: '幼儿园',
    badge: '🍼 幼儿园',
    tagline: '轻松解压 · 7分钟 · 0.7×分',
    accentHex: '#4ade80',
    hpMul: 0.65,
    dmgMul: 0.55,
    accMul: 0.65,
    speedMul: 0.85,
    matchTimeSec: 420,
    regenDelaySec: 2.0,
    maxArmor: 60,
    fragCooldownSec: 6,
    mercBurstSize: 2,
    mercFireIntervalMul: 1.25,
    roofWaves: 1,
    extraEncounterUnits: 0,
    scoreMul: 0.7,
  },
  {
    id: 'elementary',
    label: '小学生',
    badge: '🎒 小学生',
    tagline: '默认基准 · 6分钟 · 1.0×分',
    accentHex: '#38bdf8',
    hpMul: 1.0,
    dmgMul: 1.0,
    accMul: 1.0,
    speedMul: 1.0,
    matchTimeSec: 360,
    regenDelaySec: 3.0,
    maxArmor: 50,
    fragCooldownSec: 6,
    mercBurstSize: 2,
    mercFireIntervalMul: 1.0,
    roofWaves: 2,
    extraEncounterUnits: 0,
    scoreMul: 1.0,
  },
  {
    id: 'middle',
    label: '初中生',
    badge: '📘 初中生',
    tagline: '3连发压制 · 5分30秒 · 1.3×分',
    accentHex: '#818cf8',
    hpMul: 1.15,
    dmgMul: 1.2,
    accMul: 1.15,
    speedMul: 1.06,
    matchTimeSec: 330,
    regenDelaySec: 3.3,
    maxArmor: 50,
    fragCooldownSec: 6,
    mercBurstSize: 3,
    mercFireIntervalMul: 0.94,
    roofWaves: 2,
    extraEncounterUnits: 1,
    scoreMul: 1.3,
  },
  {
    id: 'high',
    label: '高中生',
    badge: '📐 高中生',
    tagline: '精英提前 · 天台3波 · 1.65×分',
    accentHex: '#f59e0b',
    hpMul: 1.3,
    dmgMul: 1.45,
    accMul: 1.3,
    speedMul: 1.12,
    matchTimeSec: 300,
    regenDelaySec: 4.0,
    maxArmor: 45,
    fragCooldownSec: 6,
    mercBurstSize: 3,
    mercFireIntervalMul: 0.88,
    roofWaves: 3,
    extraEncounterUnits: 1,
    scoreMul: 1.65,
  },
  {
    id: 'college',
    label: '大学生',
    badge: '🎓 大学生',
    tagline: '高强火力 · 40甲上限 · 2.1×分',
    accentHex: '#fb7185',
    hpMul: 1.45,
    dmgMul: 1.7,
    accMul: 1.45,
    speedMul: 1.18,
    matchTimeSec: 300,
    regenDelaySec: 4.5,
    maxArmor: 40,
    fragCooldownSec: 6,
    mercBurstSize: 3,
    mercFireIntervalMul: 0.8,
    roofWaves: 3,
    extraEncounterUnits: 2,
    scoreMul: 2.1,
  },
  {
    id: 'beast',
    label: '畜生',
    badge: '💀 畜生',
    tagline: '极限硬核 · 4分30秒 · 3.0×分',
    accentHex: '#ef4444',
    hpMul: 1.55,
    dmgMul: 2.1,
    accMul: 1.65,
    speedMul: 1.25,
    matchTimeSec: 270,
    regenDelaySec: 5.0,
    maxArmor: 30,
    fragCooldownSec: 6,
    mercBurstSize: 4,
    mercFireIntervalMul: 0.72,
    roofWaves: 4,
    extraEncounterUnits: 2,
    scoreMul: 3.0,
  },
] as const;

export function getBreakoutDifficulty(id: BreakoutDifficultyId): BreakoutDifficultySpec {
  return BREAKOUT_DIFFICULTIES.find((d) => d.id === id) ?? BREAKOUT_DIFFICULTIES[1];
}

export interface BreakoutKillFeedItem {
  id: number;
  text: string;
  headshot: boolean;
  age: number;
}

export interface BreakoutRadarBlip {
  rx: number; // -1..+1 relative right
  rz: number; // -1..+1 relative back (-1 = straight ahead)
  kind: 'merc' | 'zombie' | 'drum' | 'alarm';
}

export interface BreakoutHudSnapshot {
  phase: BreakoutPhase;
  stage: BreakoutStage;
  difficulty: BreakoutDifficultyId;
  difficultyLabel: string;
  difficultyBadge: string;
  scoreMul: number;
  pointerLocked: boolean;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  weapon: BreakoutWeaponId;
  weaponName: string;
  magAmmo: number;
  magSize: number;
  reloading: boolean;
  reloadRatio: number;
  ads: boolean;
  dmrScoped: boolean;
  opticZoomLabel: string | null;
  rangefinderDistM: number | null;
  suppressionFlash: number;
  aimingAtEnemy: boolean;
  crosshairSpreadPx: number;
  fragCooldown: number;
  fragMaxCooldown: number;
  fragCooking: boolean;
  fragFuseRemaining: number;
  fragFuseMax: number;
  breathRatio: number;
  holdingBreath: boolean;
  adrenalineSec: number;
  enemyGrenadeWarning: { deg: number; distM: number; urgency: number } | null;
  timeRemainingSec: number;
  elapsedSec: number;
  heliHoldSec: number;
  roofEnemiesRemaining: number;
  scenicFlightPct: number;
  onSkyway: boolean;
  liftProgressPct: number;
  score: number;
  kills: number;
  headshots: number;
  zombieKills: number;
  mercKills: number;
  streak: number;
  maxStreak: number;
  yawDeg: number;
  objectiveLabel: string;
  objectiveBearingDeg: number;
  objectiveDistM: number;
  interactPrompt: string | null;
  hitMarkerKind: 'none' | 'hit' | 'headshot' | 'kill' | 'shield';
  hitMarkerSeq: number;
  damageDirDeg: number | null;
  damageFlash: number;
  callout: { text: string; tone: 'danger' | 'gold' | 'info' } | null;
  killFeed: BreakoutKillFeedItem[];
  radarBlips: BreakoutRadarBlip[];
  activeAlarmSec: number;
  renderScale: number;
  drawCalls: number;
  fps: number;
  muted: boolean;
  failReason: string | null;
}

export interface BreakoutControllerOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sunLight: THREE.DirectionalLight;
  earthGroup: THREE.Object3D;
  domElement: HTMLElement;
  staticWorldRoots: THREE.Object3D[];
  towerLift: TowerSightseeingLift;
  onHudUpdate: (hud: BreakoutHudSnapshot) => void;
  getCommunityTime: () => DioramaTimeOfDay;
  onUpdateWorldLod?: (px: number, pz: number, fwdX: number, fwdZ: number, highAlt: boolean) => void;
}

interface EnemyUnit {
  id: number;
  faction: 'zombie' | 'merc';
  zombieKind?: 'runner' | 'brute' | 'boomer';
  mercKind?: MercArchetype;
  zombieRig?: AncientZombieRig;
  mercRig?: MercRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  height: number;
  headY: number;
  headRadius: number;
  state: 'patrol' | 'alert' | 'combat' | 'dead';
  alertPos: THREE.Vector3;
  attackCd: number;
  burstLeft: number;
  burstTimer: number;
  strafeDir: number;
  strafeTimer: number;
  hitFlash: number;
  flinchTimer: number;
  flinchPitch: number;
  flinchRoll: number;
  staggerTimer: number;
  muzzleTimer: number;
  deathAge: number;
  deathRoll: number;
  corpseSettled: boolean;
  bloodPoolIdx: number;
  bloodYaw: number;
  crippled: boolean;
  helmetPopped: boolean;
  backpackDetonated: boolean;
  grenadeCd: number;
  lastFiredSec: number;
  animPhase: number;
  onRoof: boolean;
  onSkyway: boolean;
  coverX: number | null;
  coverZ: number | null;
  coverCrouch: number;
  peekPhase: 'crouch' | 'peek';
  peekTimer: number;
  suppressedTimer: number;
  sniperLockTimer: number;
  sniperWarned: boolean;
}

interface ProjectileSlot {
  active: boolean;
  fromPlayer: boolean;
  weapon: BreakoutWeaponId;
  isSniper: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  traveled: number;
  maxRange: number;
  baseDmg: number;
  headMul: number;
  falloffStartM: number;
  falloffEndM: number;
  minDamageRatio: number;
  penetrationsLeft: number;
  hitEnemyIds: number[];
  muzzleX: number;
  muzzleY: number;
  muzzleZ: number;
  age: number;
  srcX: number;
  srcZ: number;
  whizPlayed: boolean;
  isPrimaryPellet: boolean;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  life: number;
  maxLife: number;
  s0: number;
  s1: number;
}

interface SmokePuffSlot {
  active: boolean;
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  s0: number;
  s1: number;
  op0: number;
}

interface FlyingHelmetFX {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  rz: number;
  life: number;
}

interface CarAlarmState {
  x: number;
  y: number;
  z: number;
  timer: number;
  pulseCd: number;
  sprite: THREE.Sprite;
}

interface ShockRingFX {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxR: number;
}

interface CombatDropFX {
  kind: 'armor' | 'adrenaline';
  x: number;
  y: number;
  z: number;
  mesh: THREE.Group;
  age: number;
  ttl: number;
}

const FRAG_FUSE_MAX = 2.0;
const BREATH_MAX_SEC = 3.5;
const AR_ZOOM_HIGH_FOV = 29;
const DMR_ZOOM_HIGH_FOV = 14;

// =============================================================================
// CACHED STATIC CITY BVH (BUILT ONCE PER SESSION, ZERO REBUILD ON REPLAY)
// =============================================================================

let cachedCityBvh: MeshBVH | null = null;

function buildStaticCityBvh(roots: THREE.Object3D[], extraMeshes: THREE.Mesh[]): MeshBVH {
  if (cachedCityBvh) return cachedCityBvh;
  const positions: number[] = [];
  const v = new THREE.Vector3();
  const seen = new Set<THREE.Mesh>();

  const collectMesh = (mesh: THREE.Mesh, forceInclude: boolean) => {
    if (seen.has(mesh)) return;
    seen.add(mesh);
    if (!forceInclude && !mesh.visible) return;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!forceInclude && mat) {
      // Skip non-blocking visual overlays (water puddles, AO shadows, light cones)
      if (mat instanceof THREE.MeshBasicMaterial && mat.transparent && !mat.depthWrite) return;
      if ('transparent' in mat && mat.transparent && !mat.depthWrite && mat.opacity < 0.28) return;
    }
    const geo = mesh.geometry;
    const posAttr = geo.attributes.position;
    if (!posAttr) return;
    mesh.updateWorldMatrix(true, false);
    const mw = mesh.matrixWorld;
    const idx = geo.index;
    const pushVert = (i: number) => {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(mw);
      positions.push(v.x, v.y, v.z);
    };
    if (idx) {
      for (let i = 0; i + 2 < idx.count; i += 3) {
        pushVert(idx.getX(i));
        pushVert(idx.getX(i + 1));
        pushVert(idx.getX(i + 2));
      }
    } else {
      for (let i = 0; i + 2 < posAttr.count; i += 3) {
        pushVert(i);
        pushVert(i + 1);
        pushVert(i + 2);
      }
    }
  };

  for (const m of extraMeshes) collectMesh(m, true);
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) collectMesh(obj, false);
    });
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  cachedCityBvh = new MeshBVH(merged, { maxDepth: 32, targetLeafSize: 12 });
  return cachedCityBvh;
}

// =============================================================================
// CONSTANTS & COVER / SPAWN LAYOUT (DIAGONAL B9 SE -> B1 NW HELIPAD)
// =============================================================================

const SPAWN_X = 152.0;
const SPAWN_Z = 152.0;
const HELI_HOLD_SEC = 30;
const SCENIC_FLIGHT_SEC = 17.5;
const PLAYER_RADIUS = 0.44;
const STAND_EYE_Y = PLAYER_LOCOMOTION.standEyeM;
const CROUCH_EYE_Y = PLAYER_LOCOMOTION.crouchEyeM;
const SLIDE_EYE_Y = PLAYER_LOCOMOTION.slideEyeM;
const BASE_FOV = PLAYER_LOCOMOTION.baseFovDeg;
const MAX_ACTIVE_ENEMIES = 34;
const MAX_PERSISTENT_CORPSES = 36;
const CORPSE_VISIBLE_RANGE_M = 85;
const ESPORTS_SCALES = [1.0, 0.88, 0.78, 0.72] as const;

// Tactical cover points derived once from real street props (parked cars, bus shelters, benches, planters)
const STREET_COVERS: Array<{ x: number; z: number }> = DIORAMA_COLLIDERS.filter(
  (c) =>
    c.blocking &&
    (c.kind === 'parkedCar' ||
      c.kind === 'shelterWall' ||
      c.kind === 'planter' ||
      c.kind === 'powerBox' ||
      c.kind === 'parcelLocker' ||
      c.kind === 'kiosk'),
).map((c) => ({ x: c.x, z: c.z }));

const PARKED_CARS = DIORAMA_COLLIDERS.filter((c) => c.kind === 'parkedCar').map((c) => ({
  x: c.x,
  z: c.z,
  y: getDioramaGroundY(c.x, c.z) + 1.65,
}));

function isInsideDoorwayOrHollowShop(x: number, z: number): boolean {
  return findDioramaDoorway(x, z) !== null;
}

const ROOFTOP_CRATES: ReadonlyArray<{ x: number; z: number; rot: number; hw: number; hd: number }> = [
  { x: -129.2, z: -112.4, rot: 0.25, hw: 1.25, hd: 0.45 },
  { x: -118.2, z: -113.0, rot: -0.35, hw: 1.25, hd: 0.45 },
  { x: -124.2, z: -128.4, rot: 0, hw: 1.25, hd: 0.45 },
];

/** Far-perimeter rooftop fire-stairwell breach points (NEVER on the elevator skybridge!). */
const ROOFTOP_STAIRWELLS: ReadonlyArray<{ x: number; z: number; label: string }> = [
  { x: -112.2, z: -130.8, label: '天台东北角楼梯间' },
  { x: -135.8, z: -130.8, label: '天台西北角楼梯间' },
  { x: -112.2, z: -109.2, label: '天台东南角楼梯间' },
];

/** Curated encounter sectors along the 393m diagonal from B9 SE (152,152) to B1 NW (-124,-120). */
interface EncounterDef {
  id: number;
  triggerDistFromStart: number;
  cx: number;
  cz: number;
  label: string;
  units: Array<
    | { faction: 'zombie'; kind: 'runner' | 'brute' | 'boomer'; dx: number; dz: number }
    | { faction: 'merc'; kind: MercArchetype; dx: number; dz: number }
  >;
}

const ENCOUNTERS: EncounterDef[] = [
  {
    id: 1,
    triggerDistFromStart: 0,
    cx: 112,
    cz: 122,
    label: 'B9 滨水外环遭遇暗影先锋与游荡古尸！',
    units: [
      { faction: 'zombie', kind: 'runner', dx: 18, dz: 14 },
      { faction: 'zombie', kind: 'runner', dx: 12, dz: 20 },
      { faction: 'merc', kind: 'assault', dx: -6, dz: -8 },
      { faction: 'merc', kind: 'assault', dx: 8, dz: -12 },
    ],
  },
  {
    id: 2,
    triggerDistFromStart: 70,
    cx: 52,
    cz: 52,
    label: '前方东南十字路口有暗影小队封锁，注意红激光狙击手！',
    units: [
      { faction: 'merc', kind: 'assault', dx: -4, dz: 6 },
      { faction: 'merc', kind: 'assault', dx: 6, dz: -6 },
      { faction: 'merc', kind: 'sniper', dx: -16, dz: -18 },
      { faction: 'merc', kind: 'grenadier', dx: -10, dz: -8 },
      { faction: 'zombie', kind: 'runner', dx: 14, dz: 4 },
      { faction: 'zombie', kind: 'boomer', dx: 8, dz: 12 },
    ],
  },
  {
    id: 3,
    triggerDistFromStart: 150,
    cx: -8,
    cz: -12,
    label: '进入 B5 中心广场巷战区！小心暗影榴弹兵抛雷与商铺伏兵！',
    units: [
      { faction: 'merc', kind: 'shield', dx: -8, dz: -6 },
      { faction: 'merc', kind: 'assault', dx: 8, dz: -10 },
      { faction: 'merc', kind: 'grenadier', dx: -14, dz: 6 },
      { faction: 'merc', kind: 'sniper', dx: -28, dz: -24 },
      { faction: 'zombie', kind: 'runner', dx: 12, dz: 10 },
      { faction: 'zombie', kind: 'brute', dx: 4, dz: -18 },
    ],
  },
  {
    id: 4,
    triggerDistFromStart: 220,
    cx: 2,
    cz: -52,
    label: '警报！B2 远古丧尸园封印破口，大批破笼古尸潮正冲向大街！',
    units: [
      { faction: 'zombie', kind: 'runner', dx: 14, dz: -10 },
      { faction: 'zombie', kind: 'runner', dx: 18, dz: -4 },
      { faction: 'zombie', kind: 'runner', dx: 8, dz: -14 },
      { faction: 'zombie', kind: 'brute', dx: 12, dz: -8 },
      { faction: 'zombie', kind: 'boomer', dx: 4, dz: -6 },
      { faction: 'merc', kind: 'assault', dx: -24, dz: 2 },
      { faction: 'merc', kind: 'grenadier', dx: -32, dz: -8 },
    ],
  },
  {
    id: 5,
    triggerDistFromStart: 295,
    cx: -92,
    cz: -78,
    label: '天府科创中心就在眼前！击溃广场重甲与榴弹防线，抢占天府观光电梯！',
    units: [
      { faction: 'merc', kind: 'shield', dx: -16, dz: -10 },
      { faction: 'merc', kind: 'grenadier', dx: -8, dz: -14 },
      { faction: 'merc', kind: 'sniper', dx: -26, dz: -2 },
      { faction: 'zombie', kind: 'brute', dx: 6, dz: 8 },
      { faction: 'zombie', kind: 'runner', dx: 12, dz: -4 },
      { faction: 'zombie', kind: 'boomer', dx: -4, dz: 10 },
    ],
  },
];

/** Elevated Sky Coaster shadow roadblocks so the aerial glass highway has real tactical risk/reward! */
const SKYWAY_ROADBLOCKS: ReadonlyArray<{
  id: number;
  cx: number;
  cy: number;
  cz: number;
  label: string;
  units: ReadonlyArray<{ kind: MercArchetype; dx: number; dz: number }>;
}> = [
  {
    id: 101,
    cx: 52,
    cy: 23.0,
    cz: -56,
    label: '⚠️ 东大街高空赛道发现暗影桥面封锁组！',
    units: [
      { kind: 'assault', dx: 0, dz: 3 },
      { kind: 'grenadier', dx: 0, dz: -4 },
    ],
  },
  {
    id: 102,
    cx: -134,
    cy: 41.0,
    cz: 16,
    label: '⚠️ 41m 锦官云霄制高点遭暗影狙击组封锁！',
    units: [
      { kind: 'sniper', dx: 2, dz: -3 },
      { kind: 'assault', dx: -2, dz: 3 },
    ],
  },
  {
    id: 103,
    cx: -68,
    cy: 12.0,
    cz: -52,
    label: '⚠️ 科创出口高架段遇暗影重盾与榴弹阻击！',
    units: [
      { kind: 'shield', dx: 4, dz: 0 },
      { kind: 'grenadier', dx: -4, dz: 0 },
    ],
  },
];

/** Sweeping 3D victory scenic flight path: B1 40m Helipad -> over B2/B5/Sky Coaster -> B9 SE Starting Point. */
const SCENIC_FLIGHT_CURVE = new THREE.CatmullRomCurve3([
  new THREE.Vector3(TOWER_LIFT.helipadX, TOWER_LIFT.helipadY + 0.05, TOWER_LIFT.helipadZ),
  new THREE.Vector3(-114, 58, -104),
  new THREE.Vector3(-56, 74, -58),
  new THREE.Vector3(8, 78, -6),
  new THREE.Vector3(78, 70, 64),
  new THREE.Vector3(132, 58, 126),
  new THREE.Vector3(SPAWN_X - 4, 46, SPAWN_Z - 4),
]);

export class BreakoutController {
  private readonly opts: BreakoutControllerOptions;
  private readonly root = new THREE.Group();
  private readonly bvh: MeshBVH;
  private readonly audio = new BreakoutAudio();
  private readonly viewmodel = new BreakoutViewmodel();
  private readonly zombieAssets: ZombieSharedResources;
  private readonly mercAssets = new BreakoutEnemySharedAssets();
  private readonly heli: RescueHeliRig;
  private readonly beacon: ExtractionBeaconRig;
  private physics: BreakoutPhysicsWorld;

  // Pure High-FPS Esports pipeline: compact moving sun shadow + adaptive 3D render scale
  private scaleStep = 0;
  private scaleCheckTimer = 0;
  private lowFpsTicks = 0;
  private highFpsTicks = 0;
  private realFps = 60;
  private fpsFrameCount = 0;
  private fpsSampleStartMs = performance.now();
  private shadowLastX = 9999;
  private shadowLastZ = 9999;
  private shadowRefreshTimer = 0;
  private worldLodTimer = 0;
  private aimingAtEnemy = false;
  private prevSunSpan = 95;
  private prevShadowType: THREE.ShadowMapType = THREE.PCFSoftShadowMap;
  private readonly muzzleWorldLight = new THREE.PointLight('#ffaa44', 0, 11.5, 1.7);
  private muzzleLightTimer = 0;
  private hitstopTimer = 0;
  private strafeRoll = 0;

  // Game & player state
  private phase: BreakoutPhase = 'ready';
  private stage: BreakoutStage = 'street_assault';
  private difficulty: BreakoutDifficultyId = 'elementary';
  private pointerLocked = false;
  private disposed = false;

  private px = SPAWN_X;
  private py = 0.06;
  private pz = SPAWN_Z;
  private pvx = 0;
  private pvy = 0;
  private pvz = 0;
  private grounded = true;
  private wasGrounded = true;
  private fallStartY = 0.06;
  private onSkyway = false;
  private yaw = Math.atan2(-(TOWER_LIFT.helipadX - SPAWN_X), -(TOWER_LIFT.helipadZ - SPAWN_Z));
  private pitch = 0.06;
  private eyeY = STAND_EYE_Y;
  private crouching = false;
  private crouchHold = false;
  private crouchToggle = false;
  private slideTimer = 0;
  private slideDirX = 0;
  private slideDirZ = 0;

  private hp = 100;
  private readonly maxHp = 100;
  private armor = 50;
  private maxArmor = 50;
  private timeSinceHit = 10;
  private damageFlash = 0;
  private damageDirDeg: number | null = null;
  private damageDirTimer = 0;
  private screenShake = 0;

  // Weapons
  private weapon: BreakoutWeaponId = 'ar';
  private ammo: Record<BreakoutWeaponId, number> = { ar: 30, sg: 6, dmr: 10 };
  private fireCd = 0;
  private reloadTimer = 0;
  private reloadDuration = 0;
  private reloadIsTactical = false;
  private burstShotIdx = 0;
  private burstResetTimer = 0;
  private stepTimer = 0;
  private recoilPitchVel = 0;
  private recoilPitchOff = 0;
  private recoilYawOff = 0;
  private spreadBloom = 0;
  private suppressionFlash = 0;
  private rangefinderDistM: number | null = null;
  private ads = false;
  private adsMouse = false;
  private adsKey = false;
  private triggerHeld = false;
  private semiLocked = false;
  private fragCd = 0;
  private fragCooking = false;
  private fragCookTimer = 0;
  private arZoomHigh = false;
  private dmrZoomHigh = false;
  private breathStamina = BREATH_MAX_SEC;
  private holdingBreath = false;
  private breathLocked = false;
  private breathPhase = 0;
  private adrenalineTimer = 0;
  private lastFrameDrawCalls = 0;
  private meleeCd = 0;

  // Match progress & score
  private timeRemaining = 360;
  private elapsedSec = 0;
  private heliHoldSec = HELI_HOLD_SEC;
  private roofWavesRemaining = 0;
  private announcedClearToLand = false;
  private heliLandingT = 0;
  private scenicFlightT = 0;
  private scenicYawOff = 0.45;
  private scenicPitchOff = -0.34;
  private score = 0;
  private kills = 0;
  private headshots = 0;
  private zombieKills = 0;
  private mercKills = 0;
  private streak = 0;
  private maxStreak = 0;
  private failReason: string | null = null;
  private spawnedEncounters = new Set<number>();
  private roofWaveTimer = 0;
  private nextEnemyId = 1;
  private nextKillFeedId = 1;
  private hitMarkerKind: BreakoutHudSnapshot['hitMarkerKind'] = 'none';
  private hitMarkerSeq = 0;
  private hitMarkerTimer = 0;
  private callout: BreakoutHudSnapshot['callout'] = null;
  private calloutTimer = 0;
  private killFeed: BreakoutKillFeedItem[] = [];
  private hudEmitAccum = 0;

  // Active combat entities & Full InstancedMesh Zero-GC FX pools (4 fixed Draw Calls total!)
  private enemies: EnemyUnit[] = [];
  private rings: ShockRingFX[] = [];
  private flyingHelmets: FlyingHelmetFX[] = [];
  private combatDrops: CombatDropFX[] = [];
  private carAlarm: CarAlarmState | null = null;

  // Live 3D grenade cooking trajectory arc + landing indicator (0 cost when hidden!)
  private readonly fragArcPositions = new Float32Array(26 * 3);
  private readonly fragArcGeo = new THREE.BufferGeometry();
  private readonly fragArcMat = new THREE.LineDashedMaterial({
    color: '#38bdf8',
    dashSize: 0.45,
    gapSize: 0.25,
    transparent: true,
    opacity: 0.88,
  });
  private readonly fragArcLine: THREE.Line;
  private readonly fragArcRingGeo = new THREE.RingGeometry(0.45, 0.65, 24);
  private readonly fragArcRingMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private readonly fragArcRing: THREE.Mesh;

  private readonly imDecals: THREE.InstancedMesh;
  private readonly imTracers: THREE.InstancedMesh;
  private readonly imParticles: THREE.InstancedMesh;
  private readonly imBloodPools: THREE.InstancedMesh;
  private decalCursor = 0;
  private projectileCursor = 0;
  private particleCursor = 0;
  private smokeCursor = 0;
  private bloodCursor = 0;
  private readonly projectiles: ProjectileSlot[] = [];
  private readonly particleSlots: ParticleSlot[] = [];
  private readonly smokeSlots: SmokePuffSlot[] = [];

  // Shared FX geometries & materials (razor-thin additive tracers + velocity-stretched micro sparks!)
  private readonly tracerGeo = new THREE.CylinderGeometry(0.0048, 0.0008, 1, 5);
  private readonly tracerMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly decalTex = createBulletHoleTexture();
  private readonly decalGeo = new THREE.PlaneGeometry(0.18, 0.18);
  private readonly decalMat: THREE.MeshBasicMaterial;
  private readonly particleGeo = new THREE.BoxGeometry(0.015, 0.015, 0.072);
  private readonly particleMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.92,
  });
  private readonly bloodPoolTex = createBloodSplatterTexture();
  private readonly bloodPoolGeo = new THREE.PlaneGeometry(1.78, 1.78);
  private readonly bloodPoolMat: THREE.MeshBasicMaterial;
  private readonly shockRingGeo = new THREE.RingGeometry(0.4, 1.0, 24);
  private readonly rooftopCrateGeo = new THREE.BoxGeometry(2.4, 1.15, 0.72);
  private readonly rooftopCrateMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.7, metalness: 0.28 });
  private readonly fxDummy = new THREE.Object3D();
  private readonly fxZeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly fxSparkColor = new THREE.Color('#ffd166');
  private readonly fxDustColor = new THREE.Color('#94a3b8');
  private readonly fxGlassColor = new THREE.Color('#e0f2fe');
  private readonly fxIchorColor = new THREE.Color('#7c2d12');
  private readonly fxToxicColor = new THREE.Color('#84cc16');
  private readonly fxPlayerTracerColor = new THREE.Color('#ffda75');
  private readonly fxDmrTracerColor = new THREE.Color('#fff5cc');
  private readonly fxEnemyTracerColor = new THREE.Color('#ff3b30');

  // Input state
  private readonly keys = new Set<string>();
  private unbindInput: () => void = () => {};

  // Reusable scratch vectors (avoid per-frame heap churn)
  private readonly tmpRay = new THREE.Ray();
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpSeg = new THREE.Line3();
  private readonly tmpPtA = new THREE.Vector3();
  private readonly tmpPtB = new THREE.Vector3();

  constructor(opts: BreakoutControllerOptions) {
    this.opts = opts;
    this.root.name = 'BreakoutLiveWorldRoot';
    this.opts.scene.add(this.root);

    this.decalMat = new THREE.MeshBasicMaterial({
      map: this.decalTex,
      transparent: true,
      opacity: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      depthWrite: false,
    });
    this.bloodPoolMat = new THREE.MeshBasicMaterial({
      map: this.bloodPoolTex,
      transparent: true,
      opacity: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      depthWrite: false,
    });

    this.fragArcGeo.setAttribute('position', new THREE.BufferAttribute(this.fragArcPositions, 3));
    this.fragArcLine = new THREE.Line(this.fragArcGeo, this.fragArcMat);
    this.fragArcLine.visible = false;
    this.fragArcLine.frustumCulled = false;
    this.fragArcRingGeo.rotateX(-Math.PI / 2);
    this.fragArcRing = new THREE.Mesh(this.fragArcRingGeo, this.fragArcRingMat);
    this.fragArcRing.visible = false;
    this.root.add(this.fragArcLine, this.fragArcRing);

    this.tracerGeo.rotateX(Math.PI / 2);
    this.bloodPoolGeo.rotateX(-Math.PI / 2);
    this.zombieAssets = createZombieSharedResources();
    this.bvh = buildStaticCityBvh(opts.staticWorldRoots, opts.towerLift.staticColliderMeshes);

    // Extraction beacon on B1 40.36m helipad + Rescue Helicopter parked high in sky until summoned
    this.beacon = createExtractionSmokeBeacon(TOWER_LIFT.helipadX, TOWER_LIFT.helipadY, TOWER_LIFT.helipadZ);
    this.root.add(this.beacon.group);

    this.heli = createRescueHelicopter();
    this.heli.group.visible = false;
    this.root.add(this.heli.group);

    // Zero-GC Full InstancedMesh FX Pools (decals + live flying projectiles + particles + blood pools = 4 Draw Calls!)
    this.imDecals = new THREE.InstancedMesh(this.decalGeo, this.decalMat, 96);
    this.imDecals.frustumCulled = false;
    this.imTracers = new THREE.InstancedMesh(this.tracerGeo, this.tracerMat, 96);
    this.imTracers.frustumCulled = false;
    this.imParticles = new THREE.InstancedMesh(this.particleGeo, this.particleMat, 160);
    this.imParticles.frustumCulled = false;
    this.imBloodPools = new THREE.InstancedMesh(this.bloodPoolGeo, this.bloodPoolMat, 40);
    this.imBloodPools.frustumCulled = false;

    for (let i = 0; i < 96; i++) {
      this.projectiles.push({
        active: false,
        fromPlayer: true,
        weapon: 'ar',
        isSniper: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 9.8,
        traveled: 0,
        maxRange: 200,
        baseDmg: 30,
        headMul: 2.5,
        falloffStartM: 45,
        falloffEndM: 140,
        minDamageRatio: 0.6,
        penetrationsLeft: 1,
        hitEnemyIds: [],
        muzzleX: 0,
        muzzleY: 0,
        muzzleZ: 0,
        age: 0,
        srcX: 0,
        srcZ: 0,
        whizPlayed: false,
        isPrimaryPellet: true,
      });
    }
    for (let i = 0; i < 160; i++) {
      this.particleSlots.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, gravity: 14, life: 0, maxLife: 0.5, s0: 1, s1: 0.05 });
    }
    // 16-slot soft radial translucent smoke/dust puff pool (zero boxy cubes!)
    const smokeTex = getSharedGlowTexture();
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: '#cbd5e1',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.root.add(sprite);
      this.smokeSlots.push({
        active: false,
        sprite,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.35,
        s0: 0.14,
        s1: 0.45,
        op0: 0.2,
      });
    }
    this.resetInstancedPools();
    this.root.add(this.imDecals, this.imTracers, this.imParticles, this.imBloodPools);

    // Non-shadow muzzle flash world PointLight (0.055s warm flash illuminating nearby walls/cars/zombies!)
    this.muzzleWorldLight.castShadow = false;
    this.root.add(this.muzzleWorldLight);

    // Rapier3D dynamic physics world (explosive red oil drums, launchable crates/cones/barricades, real-bounce frags)
    this.physics = new BreakoutPhysicsWorld((ev) => this.handlePhysicsExplosion(ev), getSharedGlowTexture());
    this.root.add(this.physics.group);

    // Add rooftop waist-high tactical cover crates + far north stairwell bulkheads on the 40m roof
    for (const c of ROOFTOP_CRATES) {
      const crate = new THREE.Mesh(this.rooftopCrateGeo, this.rooftopCrateMat);
      crate.position.set(c.x, TOWER_LIFT.roofY + 0.58, c.z);
      crate.rotation.y = c.rot;
      crate.castShadow = true;
      crate.receiveShadow = true;
      this.root.add(crate);
    }
    for (const sw of ROOFTOP_STAIRWELLS.slice(0, 2)) {
      const hatch = new THREE.Mesh(this.rooftopCrateGeo, this.rooftopCrateMat);
      hatch.scale.set(1.1, 1.9, 2.2);
      hatch.position.set(sw.x, TOWER_LIFT.roofY + 1.1, sw.z - 0.8);
      hatch.receiveShadow = true;
      this.root.add(hatch);
    }

    opts.towerLift.resetToGround();
    opts.towerLift.setWartimeHighlight(true);

    // Save community sunLight frustum span & shadow filter so we can cleanly restore on exit
    this.prevSunSpan = this.opts.sunLight.shadow.camera.right;
    this.prevShadowType = this.opts.renderer.shadowMap.type;

    // Setup FPS camera projection (ground-level culled to 285m, expands to 680m on 40m rooftop!)
    this.opts.camera.fov = BASE_FOV;
    this.opts.camera.near = 0.14;
    this.opts.camera.far = 285;
    this.opts.camera.updateProjectionMatrix();
    this.viewmodel.setAspect(this.opts.camera.aspect);
    this.opts.earthGroup.visible = false;

    // Configure crisp single compact moving sun shadow (±48m, lighter PCFShadowMap filter!)
    this.opts.sunLight.visible = true;
    this.opts.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.opts.renderer.shadowMap.autoUpdate = false;
    const sc = this.opts.sunLight.shadow.camera;
    sc.left = -48;
    sc.right = 48;
    sc.top = 48;
    sc.bottom = -48;
    sc.updateProjectionMatrix();
    this.applyBreakoutPixelRatio();

    this.bindInput();
    this.viewmodel.setEnvironment(this.opts.scene.environment, this.resolveActiveTime());
    this.audio.preload();
    this.positionCameraForReadyPreview();
    this.refreshShadowsOnDemand(1);
    this.emitHud();
  }

  private resetInstancedPools(): void {
    for (let i = 0; i < 96; i++) this.imDecals.setMatrixAt(i, this.fxZeroMat);
    for (let i = 0; i < 96; i++) {
      this.projectiles[i].active = false;
      this.projectiles[i].hitEnemyIds.length = 0;
      this.imTracers.setMatrixAt(i, this.fxZeroMat);
      this.imTracers.setColorAt(i, this.fxPlayerTracerColor);
    }
    for (let i = 0; i < 160; i++) {
      this.particleSlots[i].active = false;
      this.imParticles.setMatrixAt(i, this.fxZeroMat);
      this.imParticles.setColorAt(i, this.fxSparkColor);
    }
    for (let i = 0; i < this.smokeSlots.length; i++) {
      this.smokeSlots[i].active = false;
      this.smokeSlots[i].sprite.visible = false;
      this.smokeSlots[i].mat.opacity = 0;
    }
    for (let i = 0; i < 40; i++) this.imBloodPools.setMatrixAt(i, this.fxZeroMat);
    this.imDecals.instanceMatrix.needsUpdate = true;
    this.imTracers.instanceMatrix.needsUpdate = true;
    this.imParticles.instanceMatrix.needsUpdate = true;
    this.imBloodPools.instanceMatrix.needsUpdate = true;
    if (this.imTracers.instanceColor) this.imTracers.instanceColor.needsUpdate = true;
    if (this.imParticles.instanceColor) this.imParticles.instanceColor.needsUpdate = true;
    this.decalCursor = 0;
    this.projectileCursor = 0;
    this.particleCursor = 0;
    this.smokeCursor = 0;
    this.bloodCursor = 0;
  }

  private applyBreakoutPixelRatio(): void {
    const nativeDpr = Math.min(window.devicePixelRatio || 1, 1.0);
    this.opts.renderer.setPixelRatio(Math.max(0.65, nativeDpr * ESPORTS_SCALES[this.scaleStep]));
  }

  private resolveActiveTime(): DioramaTimeOfDay {
    return this.opts.getCommunityTime();
  }

  syncTimeOfDay(): void {
    this.viewmodel.setEnvironment(this.opts.scene.environment, this.resolveActiveTime());
    this.shadowLastX = 9999;
    this.refreshShadowsOnDemand(1);
  }

  setDifficulty(id: BreakoutDifficultyId): void {
    this.difficulty = id;
    const d = getBreakoutDifficulty(id);
    if (this.phase === 'ready') {
      this.maxArmor = d.maxArmor;
      this.armor = d.maxArmor;
      this.timeRemaining = d.matchTimeSec;
    }
    this.emitHud();
  }

  skipScenicFlight(): void {
    if (this.phase === 'playing' && this.stage === 'scenic_flight') {
      this.finishMatch(true, null);
    }
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.emitHud();
  }

  requestPointerLock(): void {
    if (this.disposed) return;
    this.audio.unlock();
    try {
      this.opts.domElement.requestPointerLock?.();
    } catch {
      // ignore browser lock rejection
    }
  }

  private releasePointerLock(): void {
    if (document.pointerLockElement === this.opts.domElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
  }

  startRun(difficultyId?: BreakoutDifficultyId): void {
    if (difficultyId) this.difficulty = difficultyId;
    const diff = getBreakoutDifficulty(this.difficulty);
    this.audio.preload();
    this.clearMatchEntities();
    // Reset Rapier physics drums & street props cleanly for each new run
    this.root.remove(this.physics.group);
    this.physics.dispose();
    this.physics = new BreakoutPhysicsWorld((ev) => this.handlePhysicsExplosion(ev), getSharedGlowTexture());
    this.root.add(this.physics.group);
    this.hitstopTimer = 0;
    this.strafeRoll = 0;
    this.muzzleLightTimer = 0;
    this.muzzleWorldLight.intensity = 0;
    this.phase = 'playing';
    this.stage = 'street_assault';
    this.px = SPAWN_X;
    this.py = getDioramaGroundY(SPAWN_X, SPAWN_Z);
    this.pz = SPAWN_Z;
    this.pvx = 0;
    this.pvy = 0;
    this.pvz = 0;
    this.grounded = true;
    this.wasGrounded = true;
    this.fallStartY = this.py;
    this.onSkyway = false;
    this.yaw = Math.atan2(-(TOWER_LIFT.helipadX - SPAWN_X), -(TOWER_LIFT.helipadZ - SPAWN_Z));
    this.pitch = 0.05;
    this.eyeY = STAND_EYE_Y;
    this.crouching = false;
    this.crouchHold = false;
    this.crouchToggle = false;
    this.slideTimer = 0;

    this.hp = this.maxHp;
    this.maxArmor = diff.maxArmor;
    this.armor = diff.maxArmor;
    this.timeSinceHit = 10;
    this.damageFlash = 0;
    this.damageDirDeg = null;
    this.damageDirTimer = 0;
    this.screenShake = 0;

    this.weapon = 'ar';
    this.viewmodel.setWeapon('ar');
    this.viewmodel.setScopeHidden(false);
    this.ammo = { ar: 30, sg: 6, dmr: 10 };
    this.fireCd = 0;
    this.reloadTimer = 0;
    this.reloadIsTactical = false;
    this.burstShotIdx = 0;
    this.burstResetTimer = 0;
    this.suppressionFlash = 0;
    this.rangefinderDistM = null;
    this.ads = false;
    this.adsMouse = false;
    this.adsKey = false;
    this.triggerHeld = false;
    this.semiLocked = false;
    this.fragCd = 0;
    this.fragCooking = false;
    this.fragCookTimer = 0;
    this.fragArcLine.visible = false;
    this.fragArcRing.visible = false;
    this.arZoomHigh = false;
    this.dmrZoomHigh = false;
    this.breathStamina = BREATH_MAX_SEC;
    this.holdingBreath = false;
    this.breathLocked = false;
    this.adrenalineTimer = 0;
    this.meleeCd = 0;
    this.recoilPitchOff = 0;
    this.recoilPitchVel = 0;
    this.recoilYawOff = 0;
    this.spreadBloom = 0;

    this.timeRemaining = diff.matchTimeSec;
    this.elapsedSec = 0;
    this.heliHoldSec = HELI_HOLD_SEC;
    this.roofWavesRemaining = diff.roofWaves;
    this.announcedClearToLand = false;
    this.heliLandingT = 0;
    this.scenicFlightT = 0;
    this.scenicYawOff = 0.45;
    this.scenicPitchOff = -0.34;
    this.score = 0;
    this.kills = 0;
    this.headshots = 0;
    this.zombieKills = 0;
    this.mercKills = 0;
    this.streak = 0;
    this.maxStreak = 0;
    this.failReason = null;
    this.spawnedEncounters.clear();
    this.roofWaveTimer = 0;
    this.killFeed = [];
    this.opts.towerLift.resetToGround();
    this.opts.towerLift.setWartimeHighlight(true);
    this.heli.group.visible = false;

    this.pushCallout(
      `【${diff.badge}】行动开始！可沿街道巷战或从旁侧「云霄入口」走高空赛道压制，抢占 B1 观光电梯登顶撤离！`,
      'gold',
      5.0,
    );
    this.spawnEncounter(ENCOUNTERS[0]);
    this.requestPointerLock();
    this.emitHud();
  }

  togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.triggerHeld = false;
      this.ads = false;
      this.adsMouse = false;
      this.adsKey = false;
      this.crouchHold = false;
      this.releasePointerLock();
      this.audio.setLiftHum(false, 0);
      this.audio.setHeliRotor(false, 200);
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.requestPointerLock();
      this.emitHud();
    }
  }

  onResize(w: number, h: number): void {
    this.viewmodel.setAspect(w / Math.max(1, h));
  }

  private positionCameraForReadyPreview(): void {
    this.opts.camera.position.set(SPAWN_X + 3.5, 4.2, SPAWN_Z + 3.5);
    this.opts.camera.lookAt(TOWER_LIFT.helipadX, 18, TOWER_LIFT.helipadZ);
  }

  private bindInput(): void {
    const el = this.opts.domElement;

    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === el;
      this.pointerLocked = locked;
      if (!locked) {
        this.triggerHeld = false;
        this.ads = false;
        this.adsMouse = false;
        this.adsKey = false;
        this.crouchHold = false;
        if (this.phase === 'playing') {
          // Pressing ESC releases pointer lock -> auto-pause cleanly so mouse returns for UI
          this.phase = 'paused';
          this.audio.setLiftHum(false, 0);
        }
      }
      this.emitHud();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.phase !== 'playing') return;
      if (this.stage === 'scenic_flight') {
        if (!this.pointerLocked && !(e.buttons & 1)) return;
        const dx = THREE.MathUtils.clamp(e.movementX, -140, 140);
        const dy = THREE.MathUtils.clamp(e.movementY, -140, 140);
        this.scenicYawOff -= dx * 0.0024;
        this.scenicPitchOff = THREE.MathUtils.clamp(this.scenicPitchOff - dy * 0.0022, -Math.PI * 0.44, Math.PI * 0.25);
        return;
      }
      if (!this.pointerLocked) return;
      const dx = THREE.MathUtils.clamp(e.movementX, -140, 140);
      const dy = THREE.MathUtils.clamp(e.movementY, -140, 140);
      // Scale mouse sensitivity smoothly with optical FOV magnification (1.5x, 3x, 3.3x, 6x all feel silky!)
      const fovRatio = Math.tan(THREE.MathUtils.degToRad(this.opts.camera.fov * 0.5)) / Math.tan(THREE.MathUtils.degToRad(BASE_FOV * 0.5));
      const sens = 0.00215 * THREE.MathUtils.clamp(fovRatio, 0.22, 1.0);
      this.yaw -= dx * sens;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -Math.PI * 0.46, Math.PI * 0.46);
      this.viewmodel.addLookSway(dx, dy);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (this.phase !== 'playing') return;
      if (this.stage === 'scenic_flight') {
        if (!this.pointerLocked && e.button === 0) this.requestPointerLock();
        return;
      }
      if (!this.pointerLocked) {
        if (e.button === 0) this.requestPointerLock();
        return;
      }
      if (e.button === 0) {
        this.triggerHeld = true;
        this.semiLocked = false;
      } else if (e.button === 1) {
        e.preventDefault();
        this.toggleOpticZoom();
      } else if (e.button === 2) {
        this.adsMouse = true;
        this.ads = true;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        this.triggerHeld = false;
        this.semiLocked = false;
      } else if (e.button === 2) {
        this.adsMouse = false;
        this.ads = this.adsKey;
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      // Only suppress context menu while actively inside Breakout pointer lock (never in daily town!)
      if (this.pointerLocked) e.preventDefault();
    };

    const onWheel = (e: WheelEvent) => {
      if (this.phase !== 'playing' || !this.pointerLocked) return;
      e.preventDefault();
      const order: BreakoutWeaponId[] = ['ar', 'sg', 'dmr'];
      const cur = order.indexOf(this.weapon);
      const next = order[(cur + (e.deltaY > 0 ? 1 : 2)) % order.length];
      this.switchWeapon(next);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return; // Prevents OS key-repeat crouch/ADS oscillation!
      const code = e.code;
      const k = e.key.toLowerCase();
      if (code === 'KeyP' && (this.phase === 'playing' || this.phase === 'paused')) {
        this.togglePause();
        return;
      }
      if (this.phase !== 'playing') return;
      if (this.stage === 'scenic_flight') {
        if (code === 'Space' || code === 'Enter') {
          e.preventDefault();
          this.skipScenicFlight();
        }
        return;
      }
      this.keys.add(k);
      if (code === 'Digit1') this.switchWeapon('ar');
      else if (code === 'Digit2') this.switchWeapon('sg');
      else if (code === 'Digit3') this.switchWeapon('dmr');
      else if (code === 'KeyR') this.startReload();
      else if (code === 'KeyG') this.startCookFrag();
      else if (code === 'KeyQ') this.toggleOpticZoom();
      else if (code === 'KeyF') {
        // Toggle ADS / Scope magnification cleanly via F key (in addition to Right-Click hold)
        this.adsKey = !this.adsKey;
        this.ads = this.adsMouse || this.adsKey;
      } else if (code === 'KeyV') this.triggerMelee();
      else if (code === 'KeyE') this.tryInteractLift();
      else if (code === 'KeyH') this.tryTriggerNearbyCarAlarm();
      else if (code === 'ControlLeft' || code === 'ControlRight') {
        const speedHoriz = Math.hypot(this.pvx, this.pvz);
        if (
          this.grounded &&
          this.slideTimer <= 0 &&
          this.keys.has('shift') &&
          speedHoriz > PLAYER_LOCOMOTION.slideTriggerSpeedMps &&
          this.stage !== 'lift_ride'
        ) {
          this.slideTimer = PLAYER_LOCOMOTION.slideDurationSec;
          this.slideDirX = this.pvx / speedHoriz;
          this.slideDirZ = this.pvz / speedHoriz;
          this.audio.playSlide();
        }
        this.crouchHold = true;
        this.crouching = true;
      } else if (code === 'KeyC') {
        const speedHoriz = Math.hypot(this.pvx, this.pvz);
        if (
          this.grounded &&
          this.slideTimer <= 0 &&
          this.keys.has('shift') &&
          speedHoriz > PLAYER_LOCOMOTION.slideTriggerSpeedMps &&
          this.stage !== 'lift_ride'
        ) {
          this.slideTimer = PLAYER_LOCOMOTION.slideDurationSec;
          this.slideDirX = this.pvx / speedHoriz;
          this.slideDirZ = this.pvz / speedHoriz;
          this.audio.playSlide();
        } else {
          this.crouchToggle = !this.crouchToggle;
          this.crouching = this.crouchHold || this.crouchToggle;
        }
      } else if (code === 'Space' && this.grounded && this.stage !== 'lift_ride') {
        e.preventDefault();
        this.pvy = PLAYER_LOCOMOTION.jumpVelocityMps;
        this.grounded = false;
        this.crouchToggle = false;
        this.crouching = this.crouchHold;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.key.toLowerCase());
      if (e.code === 'KeyG' && this.fragCooking) {
        this.releaseCookedFrag();
      }
      if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
        this.crouchHold = false;
        this.crouching = this.crouchToggle;
      }
    };

    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('mousemove', onMouseMove);
    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    this.unbindInput = () => {
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('mousemove', onMouseMove);
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }

  private switchWeapon(id: BreakoutWeaponId): void {
    if (this.weapon === id) return;
    this.cancelReload();
    this.weapon = id;
    this.fireCd = 0.28;
    this.burstShotIdx = 0;
    this.semiLocked = false;
    this.adsKey = false;
    this.ads = this.adsMouse;
    this.viewmodel.setWeapon(id);
    this.audio.playWeaponSwitch(id);
  }

  private cancelReload(): void {
    if (this.reloadTimer > 0) {
      this.reloadTimer = 0;
      this.reloadDuration = 0;
      this.reloadIsTactical = false;
      this.audio.stopReloadAudio();
    }
  }

  private startReload(): void {
    const spec = BREAKOUT_WEAPONS[this.weapon];
    const maxCap = this.weapon === 'sg' ? spec.magSize : spec.magSize + 1;
    if (this.reloadTimer > 0 || this.ammo[this.weapon] >= maxCap) return;
    const adrenalineMul = this.adrenalineTimer > 0 ? 0.7 : 1.0;
    if (this.weapon === 'sg') {
      // Shell-by-shell reload (interruptible at any moment by left-click fire!)
      this.reloadIsTactical = false;
      const dur = spec.reloadSec * adrenalineMul;
      this.reloadDuration = dur;
      this.reloadTimer = dur;
      this.adsKey = false;
      this.ads = false;
      this.audio.playShellInsert();
      return;
    }
    // Tactical reload: retaining 1 round in chamber speeds up mag swap by 25% and yields magSize+1
    this.reloadIsTactical = this.ammo[this.weapon] > 0;
    const dur = spec.reloadSec * (this.reloadIsTactical ? 0.75 : 1.0) * adrenalineMul;
    this.reloadDuration = dur;
    this.reloadTimer = dur;
    this.adsKey = false;
    this.ads = false;
    this.audio.playReloadStart(this.weapon);
  }

  private toggleOpticZoom(): void {
    if (this.weapon === 'ar') {
      this.arZoomHigh = !this.arZoomHigh;
      this.audio.playOpticFlip();
      this.emitHud();
    } else if (this.weapon === 'dmr') {
      this.dmrZoomHigh = !this.dmrZoomHigh;
      this.audio.playOpticFlip();
      this.emitHud();
    }
  }

  private tryInteractLift(): void {
    if (this.stage !== 'street_assault') return;
    const dist = Math.hypot(this.px - TOWER_LIFT.boardGroundX, this.pz - TOWER_LIFT.boardGroundZ);
    if (dist > 5.5) return;

    this.stage = 'lift_ride';
    this.px = TOWER_LIFT.shaftX;
    this.pz = TOWER_LIFT.shaftZ;
    this.py = this.opts.towerLift.getCarFloorWorldY();
    this.pvx = 0;
    this.pvz = 0;
    this.pvy = 0;
    this.opts.towerLift.requestRide('up');
    this.opts.towerLift.setWartimeHighlight(false);
    this.audio.playLiftDoor();
    this.pushCallout('天府观光电梯启动！正以 2.2 m/s 升往 40 米天台停机坪，准备迎战天台暗影守军！', 'info', 4.5);

    // Pre-position rooftop defenders ONLY on the far north perimeter (28–32m across helipad, holding patrol until you arrive!)
    // Never teleport ghost enemies onto a cleared ground plaza!
    this.spawnEnemy('merc', 'assault', -114.5, -129.5, 'roof');
    if (this.difficulty !== 'kindergarten') {
      this.spawnEnemy('merc', 'shield', -123.5, -130.5, 'roof');
    }
    if (this.difficulty === 'college' || this.difficulty === 'beast') {
      this.spawnEnemy('merc', 'grenadier', -131.5, -129.5, 'roof');
    }
  }

  private startCookFrag(): void {
    if (this.fragCd > 0 || this.fragCooking) return;
    this.fragCooking = true;
    this.fragCookTimer = 0;
    this.audio.playPinPull();
    this.emitHud();
  }

  private releaseCookedFrag(): void {
    if (!this.fragCooking) return;
    const fuseLeft = Math.max(0.15, FRAG_FUSE_MAX - this.fragCookTimer);
    this.fragCooking = false;
    this.fragCookTimer = 0;
    this.fragArcLine.visible = false;
    this.fragArcRing.visible = false;
    this.fragCd = getBreakoutDifficulty(this.difficulty).fragCooldownSec;
    this.viewmodel.triggerFragThrow();
    this.audio.playFragThrow();

    const dir = this.tmpDir.set(0, 0, -1).applyQuaternion(this.opts.camera.quaternion).normalize();
    const origin = new THREE.Vector3(
      this.px + dir.x * 0.7,
      this.py + this.eyeY - 0.1 + dir.y * 0.5,
      this.pz + dir.z * 0.7,
    );
    const vel = new THREE.Vector3(
      dir.x * 22 + this.pvx * 0.35,
      dir.y * 20 + 4.8,
      dir.z * 22 + this.pvz * 0.35,
    );
    this.physics.spawnGrenade(origin, vel, fuseLeft, false);
    this.emitHud();
  }

  private updateFragCooking(dt: number): void {
    if (!this.fragCooking) {
      this.fragArcLine.visible = false;
      this.fragArcRing.visible = false;
      return;
    }
    this.fragCookTimer += dt;
    // Safety auto-release at 0.15s remaining so cooking never causes accidental suicide in hand
    if (this.fragCookTimer >= FRAG_FUSE_MAX - 0.15) {
      this.releaseCookedFrag();
      return;
    }

    // Project real ballistic trajectory matching Rapier gravity (-15.5 m/s^2)
    const dir = this.tmpDir.set(0, 0, -1).applyQuaternion(this.opts.camera.quaternion).normalize();
    let x = this.px + dir.x * 0.7;
    let y = this.py + this.eyeY - 0.1 + dir.y * 0.5;
    let z = this.pz + dir.z * 0.7;
    const vx = dir.x * 22 + this.pvx * 0.35;
    let vy = dir.y * 20 + 4.8;
    const vz = dir.z * 22 + this.pvz * 0.35;
    const stepDt = 0.065;
    let landed = false;
    let landX = x;
    let landY = y;
    let landZ = z;

    for (let i = 0; i < 26; i++) {
      this.fragArcPositions[i * 3] = x;
      this.fragArcPositions[i * 3 + 1] = y;
      this.fragArcPositions[i * 3 + 2] = z;
      if (!landed) {
        const nx = x + vx * stepDt;
        const ny = y + vy * stepDt;
        const nz = z + vz * stepDt;
        vy -= 15.5 * stepDt;
        const gy = getDioramaGroundY(nx, nz) + 0.08;
        const deck = sampleWalkableCoasterDeck(nx, ny, nz);
        const deckTop =
          deck && y >= deck.deckY - 0.05 && ny <= deck.deckY ? deck.deckY + 0.08 : -Infinity;
        const floorY = Math.max(gy, deckTop);
        if (ny <= floorY) {
          landed = true;
          landX = nx;
          landY = floorY;
          landZ = nz;
          x = landX;
          y = landY;
          z = landZ;
        } else {
          x = nx;
          y = ny;
          z = nz;
          landX = x;
          landY = y;
          landZ = z;
        }
      }
    }

    const posAttr = this.fragArcGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    this.fragArcLine.computeLineDistances();

    const ratio = this.fragCookTimer / FRAG_FUSE_MAX;
    const colorHex = ratio > 0.72 ? '#ef4444' : ratio > 0.48 ? '#f59e0b' : '#38bdf8';
    this.fragArcMat.color.set(colorHex);
    this.fragArcRingMat.color.set(colorHex);
    this.fragArcLine.visible = true;
    this.fragArcRing.visible = true;
    this.fragArcRing.position.set(landX, landY + 0.04, landZ);
    const ringScale = 1 + Math.sin(this.fragCookTimer * 16) * 0.12;
    this.fragArcRing.scale.set(ringScale, 1, ringScale);
  }

  private findNearestParkedCar(x: number, z: number, maxDist: number): { x: number; y: number; z: number } | null {
    let best: { x: number; y: number; z: number } | null = null;
    let bestD2 = maxDist * maxDist;
    for (const car of PARKED_CARS) {
      const dx = car.x - x;
      const dz = car.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = car;
      }
    }
    return best;
  }

  private tryTriggerNearbyCarAlarm(): void {
    if (this.stage !== 'street_assault') return;
    const car = this.findNearestParkedCar(this.px, this.pz, 5.4);
    if (!car) return;
    this.triggerCarAlarmAt(car.x, car.y, car.z);
  }

  private triggerCarAlarmAt(x: number, y: number, z: number): void {
    if (this.carAlarm) {
      this.root.remove(this.carAlarm.sprite);
      this.carAlarm.sprite.material.dispose();
    }
    const sprite = createGlowSprite(getSharedGlowTexture(), '#ff3b30', 2.6, 0.92);
    sprite.position.set(x, y + 0.55, z);
    this.root.add(sprite);
    this.carAlarm = { x, y, z, timer: 9.0, pulseCd: 0, sprite };
    this.audio.playCarAlarmPulse(new THREE.Vector3(x, y, z));
    this.alertZombiesBySound(x, z, 68);
    this.pushCallout('🚨 路边车警大作！68m 内古尸潮正蜂拥扑向声源！', 'info', 3.4);
  }

  private updateCarAlarm(dt: number): void {
    if (!this.carAlarm) return;
    const a = this.carAlarm;
    a.timer -= dt;
    a.pulseCd -= dt;
    if (a.pulseCd <= 0) {
      a.pulseCd = 0.44;
      this.audio.playCarAlarmPulse(new THREE.Vector3(a.x, a.y, a.z));
      this.alertZombiesBySound(a.x, a.z, 68);
    }
    const flash = Math.sin(a.timer * 18) > 0;
    a.sprite.visible = flash;
    a.sprite.material.color.set(Math.sin(a.timer * 9) > 0 ? '#ff3b30' : '#f59e0b');
    if (a.timer <= 0) {
      this.root.remove(a.sprite);
      a.sprite.material.dispose();
      this.carAlarm = null;
    }
  }

  private handlePhysicsExplosion(ev: PhysicsExplosionEvent): void {
    this.detonateBlast(ev.x, ev.y, ev.z, ev.radius, ev.damage, false, true, ev.isEnemyGrenade === true);
    if (ev.isDrum) {
      this.killFeed.unshift({
        id: this.nextKillFeedId++,
        text: '🔥 引爆街头红油桶！范围震飞周边杂物',
        headshot: false,
        age: 0,
      });
      if (this.killFeed.length > 5) this.killFeed.pop();
    }
  }

  private triggerMelee(): void {
    if (this.meleeCd > 0) return;
    this.cancelReload();
    this.meleeCd = 0.62;
    this.viewmodel.triggerMelee();
    this.audio.playMelee();

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    for (const e of this.enemies) {
      if (e.state === 'dead') continue;
      if (Math.abs(e.y - this.py) > 2.2) continue;
      const dx = e.x - this.px;
      const dz = e.z - this.pz;
      const d = Math.hypot(dx, dz);
      if (d > 3.1 || d < 0.01) continue;
      const dot = (dx / d) * fwdX + (dz / d) * fwdZ;
      if (dot < 0.35) continue;
      e.vx += (dx / d) * 11;
      e.vz += (dz / d) * 11;
      e.staggerTimer = 0.65;
      this.damageEnemy(e, 55, false, new THREE.Vector3(e.x, e.y + 1.1, e.z));
    }
  }

  // ===========================================================================
  // MAIN FRAME TICK & RENDER (100% BROWSER RESOURCE BUDGET OWNED BY BREAKOUT)
  // ===========================================================================

  update(dt: number, elapsed: number): void {
    const safeDt = Math.min(0.045, dt);

    // Measure TRUE wall-clock FPS over 500ms windows (never inflated by clamped dt!)
    this.fpsFrameCount++;
    const nowPerf = performance.now();
    const spanMs = nowPerf - this.fpsSampleStartMs;
    if (spanMs >= 500) {
      this.realFps = Math.round((this.fpsFrameCount * 1000) / Math.max(1, spanMs));
      this.fpsFrameCount = 0;
      this.fpsSampleStartMs = nowPerf;
    }

    // Adaptive 3D render scale (keeps 3D silky near 60 FPS while React HUD stays 100% crisp!)
    if (this.phase === 'playing') {
      this.scaleCheckTimer += safeDt;
      if (this.scaleCheckTimer >= 1.2) {
        this.scaleCheckTimer = 0;
        if (this.realFps < 52) {
          this.lowFpsTicks++;
          this.highFpsTicks = 0;
          if (this.lowFpsTicks >= 2 && this.scaleStep < ESPORTS_SCALES.length - 1) {
            this.scaleStep++;
            this.lowFpsTicks = 0;
            this.applyBreakoutPixelRatio();
          }
        } else if (this.realFps >= 58) {
          this.highFpsTicks++;
          this.lowFpsTicks = 0;
          if (this.highFpsTicks >= 6 && this.scaleStep > 0) {
            this.scaleStep--;
            this.highFpsTicks = 0;
            this.applyBreakoutPixelRatio();
          }
        } else {
          this.lowFpsTicks = 0;
          this.highFpsTicks = 0;
        }
      }
    }

    // Elevation-aware culling: hide Earth globe & clamp far=285m on street; expand to 760m + Earth above 10m or during scenic flight!
    const highAlt =
      this.py >= 10 ||
      this.onSkyway ||
      this.stage === 'lift_ride' ||
      this.stage === 'helipad_hold' ||
      this.stage === 'boarding' ||
      this.stage === 'scenic_flight';
    if (this.opts.earthGroup.visible !== highAlt) {
      this.opts.earthGroup.visible = highAlt;
    }
    const targetFar = this.stage === 'scenic_flight' ? 760 : highAlt ? 680 : 285;
    if (Math.abs(this.opts.camera.far - targetFar) > 10) {
      this.opts.camera.far = targetFar;
      this.opts.camera.updateProjectionMatrix();
    }

    const activeTime = this.resolveActiveTime();
    const nightFactor = activeTime === 'night' ? 1 : activeTime === 'dusk' ? 0.6 : activeTime === 'dawn' ? 0.25 : 0;
    this.opts.towerLift.update(safeDt, elapsed, nightFactor);
    this.beacon.update(safeDt, elapsed);
    if (this.heli.group.visible) this.heli.update(safeDt, elapsed);

    if (this.phase === 'ready') {
      this.positionCameraForReadyPreview();
      this.refreshShadowsOnDemand(safeDt);
      return;
    }

    if (this.phase !== 'playing') {
      return;
    }

    // Throttled 9-block sector + 45m hollow shop interior + 65m tree canopy LOD culling
    this.worldLodTimer += safeDt;
    if (this.worldLodTimer >= 0.22) {
      this.worldLodTimer = 0;
      this.opts.onUpdateWorldLod?.(this.px, this.pz, -Math.sin(this.yaw), -Math.cos(this.yaw), highAlt);
    }

    // Muzzle flash dynamic world PointLight decay (0.055s warm glow!)
    if (this.muzzleLightTimer > 0) {
      this.muzzleLightTimer = Math.max(0, this.muzzleLightTimer - safeDt);
      this.muzzleWorldLight.intensity = (this.muzzleLightTimer / 0.055) * (this.weapon === 'sg' ? 10.5 : 6.8);
    } else if (this.muzzleWorldLight.intensity > 0) {
      this.muzzleWorldLight.intensity = 0;
    }

    // 35ms crisp headshot hitstop: momentarily freezes combat sim while keeping camera/audio snappy!
    let simDt = safeDt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - safeDt);
      simDt = 0;
    }

    // Victory Scenic Flight: timer frozen, invincible, full-city 760m panoramic flight back to B9 starting point!
    if (this.stage === 'scenic_flight') {
      this.updateScenicFlight(safeDt, elapsed);
      this.updateFx(safeDt);
      this.syncSpatialAudio();
      this.refreshShadowsOnDemand(safeDt);
      this.hudEmitAccum += safeDt;
      if (this.hudEmitAccum >= 0.08) {
        this.hudEmitAccum = 0;
        this.emitHud();
      }
      return;
    }

    this.elapsedSec += safeDt;
    this.timeRemaining = Math.max(0, this.timeRemaining - safeDt);
    if (this.timeRemaining <= 0) {
      this.finishMatch(false, '撤离窗口已关闭，救援直升机被迫离场！');
      return;
    }

    this.updatePlayerMovement(safeDt);
    // CRITICAL: Sync FPS camera to latest yaw/pitch/pos BEFORE raycasting shots (zero 1-frame aiming lag!)
    this.syncCameraPose(safeDt);
    this.updateWeaponsAndShooting(safeDt);
    // Re-sync camera pose & viewmodel after weapon recoil kick so visuals match the shot on the exact same frame
    this.syncCameraPose(0);
    this.updateFragCooking(safeDt);
    this.syncViewmodel(safeDt);
    this.viewmodel.updateWatch(this.timeRemaining, this.hp);
    this.adrenalineTimer = Math.max(0, this.adrenalineTimer - safeDt);
    if (simDt > 0) {
      this.updateEncountersAndStages(simDt, elapsed);
      this.updateEnemies(simDt, elapsed);
      this.updateProjectiles(simDt);
      this.physics.step(simDt);
      this.updateCarAlarm(simDt);
      this.updateCombatDrops(simDt, elapsed);
      this.updateFx(simDt);
    }

    // Health regeneration (delay scales cleanly with chosen difficulty tier)
    const regenDelay = getBreakoutDifficulty(this.difficulty).regenDelaySec;
    this.timeSinceHit += safeDt;
    if (this.timeSinceHit > regenDelay && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + 25 * safeDt);
    }

    // Decay HUD & screen effects
    this.damageFlash = Math.max(0, this.damageFlash - safeDt * 2.2);
    this.suppressionFlash = Math.max(0, this.suppressionFlash - safeDt * 2.4);
    this.damageDirTimer = Math.max(0, this.damageDirTimer - safeDt);
    if (this.damageDirTimer <= 0) this.damageDirDeg = null;
    this.screenShake = Math.max(0, this.screenShake - safeDt * 4.5);
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= safeDt;
      if (this.hitMarkerTimer <= 0) this.hitMarkerKind = 'none';
    }
    if (this.calloutTimer > 0) {
      this.calloutTimer -= safeDt;
      if (this.calloutTimer <= 0) this.callout = null;
    }
    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      this.killFeed[i].age += safeDt;
      if (this.killFeed[i].age > 4.8) this.killFeed.splice(i, 1);
    }

    this.syncSpatialAudio();
    this.refreshShadowsOnDemand(safeDt);

    // Check if crosshair is directly over an enemy hitbox + update M110 live laser rangefinder
    this.hudEmitAccum += safeDt;
    if (this.hudEmitAccum >= 0.08) {
      this.hudEmitAccum = 0;
      const aimDir = this.tmpDir.set(0, 0, -1).applyQuaternion(this.opts.camera.quaternion).normalize();
      const enemyAim = this.raycastEnemies(this.opts.camera.position, aimDir, 260);
      this.aimingAtEnemy = enemyAim !== null && enemyAim.dist <= 185;
      if (this.weapon === 'dmr' && this.ads) {
        this.tmpRay.set(this.opts.camera.position, aimDir);
        const wallD = this.bvh.raycastFirst(this.tmpRay, THREE.DoubleSide, 0.2, 280)?.distance ?? 280;
        const measured = enemyAim ? Math.min(wallD, enemyAim.dist) : wallD;
        this.rangefinderDistM = measured < 279 ? Math.round(measured) : null;
      } else {
        this.rangefinderDistM = null;
      }
      this.emitHud();
    }
  }

  /** Displacement-only compact moving sun shadow (±48m, refreshes every ~7.5m — zero mouse-turn stutter!). */
  private refreshShadowsOnDemand(dt: number): void {
    this.shadowRefreshTimer += dt;
    const moved = Math.hypot(this.px - this.shadowLastX, this.pz - this.shadowLastZ);
    if (moved > 7.5 || this.shadowRefreshTimer >= 1.5) {
      this.shadowRefreshTimer = 0;
      this.shadowLastX = this.px;
      this.shadowLastZ = this.pz;
      const preset = LIGHTING_PRESETS[this.resolveActiveTime()];
      this.opts.sunLight.position.set(
        this.px + preset.sunPos[0] * 1.1,
        this.py + preset.sunPos[1] * 1.1,
        this.pz + preset.sunPos[2] * 1.1,
      );
      this.opts.sunLight.target.position.set(this.px, this.py, this.pz);
      this.opts.sunLight.target.updateMatrixWorld();
      this.opts.renderer.shadowMap.needsUpdate = true;
    }
  }

  render(): void {
    this.opts.renderer.render(this.opts.scene, this.opts.camera);
    let totalCalls = this.opts.renderer.info.render.calls;

    // Anti-clipping FPS Viewmodel pass on cleared depth buffer (hidden during victory scenic cabin flight!)
    if ((this.phase === 'playing' || this.phase === 'paused') && this.stage !== 'scenic_flight') {
      const prevAutoClear = this.opts.renderer.autoClear;
      this.opts.renderer.autoClear = false;
      this.opts.renderer.clearDepth();
      this.opts.renderer.render(this.viewmodel.scene, this.viewmodel.camera);
      totalCalls += this.opts.renderer.info.render.calls;
      this.opts.renderer.autoClear = prevAutoClear;
    }
    this.lastFrameDrawCalls = totalCalls;
  }

  // ===========================================================================
  // PLAYER MOVEMENT + STATIC BVH CAPSULE WALL SLIDING + HOLLOW SHOPS + LIFT
  // ===========================================================================

  private updatePlayerMovement(dt: number): void {
    const lift = this.opts.towerLift;

    // Locked cleanly inside panoramic elevator car during the 2.2 m/s ascent (free 360° aiming & shooting!)
    if (this.stage === 'lift_ride') {
      this.py = lift.getCarFloorWorldY();
      this.eyeY += (STAND_EYE_Y - this.eyeY) * Math.min(1, dt * 12);
      // Allow subtle step inside cabin (1.1m box) so player can lean near glass edges and fire down
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      let ix = 0;
      let iz = 0;
      if (this.keys.has('w')) iz += 1;
      if (this.keys.has('s')) iz -= 1;
      if (this.keys.has('d')) ix += 1;
      if (this.keys.has('a')) ix -= 1;
      if (ix !== 0 || iz !== 0) {
        const len = Math.hypot(ix, iz);
        this.px += ((fwdX * iz + rightX * ix) / len) * 2.4 * dt;
        this.pz += ((fwdZ * iz + rightZ * ix) / len) * 2.4 * dt;
      }
      this.px = THREE.MathUtils.clamp(this.px, TOWER_LIFT.shaftX - 1.05, TOWER_LIFT.shaftX + 1.05);
      this.pz = THREE.MathUtils.clamp(this.pz, TOWER_LIFT.shaftZ - 1.0, TOWER_LIFT.shaftZ + 1.0);
      this.audio.setLiftHum(lift.state === 'moving_up', lift.velocity / TOWER_LIFT.speedMps);

      if (lift.state === 'idle_roof') {
        // Step out onto the top skybridge automatically & trigger 30s helicopter hold!
        this.stage = 'helipad_hold';
        this.px = TOWER_LIFT.boardRoofX;
        this.pz = TOWER_LIFT.boardRoofZ - 0.6;
        this.py = TOWER_LIFT.roofY;
        this.audio.setLiftHum(false, 0);
        this.audio.playLiftDoor();
        this.heliHoldSec = HELI_HOLD_SEC;
        this.roofWavesRemaining = getBreakoutDifficulty(this.difficulty).roofWaves;
        this.announcedClearToLand = false;
        this.heliLandingT = 0;
        this.roofWaveTimer = 6.5; // Grace period so reinforcements NEVER pop in your face on exit!
        for (const e of this.enemies) {
          if (e.onRoof && e.state === 'patrol') {
            e.state = 'combat';
            e.alertPos.set(this.px, this.py, this.pz);
          }
        }
        this.heli.group.visible = true;
        this.heli.group.position.set(TOWER_LIFT.helipadX + 145, TOWER_LIFT.helipadY + 72, TOWER_LIFT.helipadZ + 135);
        this.pushCallout('已抵达 40 米天台！击溃全部天台暗影守军，净空停机坪后救援直升机才能降落！', 'gold', 5.2);
      }
      return;
    }

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let inX = 0;
    let inZ = 0;
    if (this.keys.has('w')) inZ += 1;
    if (this.keys.has('s')) inZ -= 1;
    if (this.keys.has('d')) inX += 1;
    if (this.keys.has('a')) inX -= 1;

    const sprinting = this.keys.has('shift') && inZ > 0 && !this.ads && !this.crouching && this.slideTimer <= 0;
    if (sprinting && this.reloadTimer > 0 && this.ammo[this.weapon] > 0) {
      this.cancelReload();
    }
    if (this.slideTimer > 0) {
      this.slideTimer -= dt;
      const slideSpd =
        PLAYER_LOCOMOTION.slideBaseSpeedMps +
        (this.slideTimer / PLAYER_LOCOMOTION.slideDurationSec) * PLAYER_LOCOMOTION.slideBonusSpeedMps;
      this.pvx = this.slideDirX * slideSpd;
      this.pvz = this.slideDirZ * slideSpd;
    } else {
      const adrenalineMul = this.adrenalineTimer > 0 ? 1.2 : 1.0;
      const targetSpd =
        (this.ads
          ? 3.2
          : this.crouching
            ? PLAYER_LOCOMOTION.crouchSpeedMps
            : sprinting
              ? PLAYER_LOCOMOTION.sprintSpeedMps
              : PLAYER_LOCOMOTION.walkSpeedMps) * adrenalineMul;
      let wishX = 0;
      let wishZ = 0;
      if (inX !== 0 || inZ !== 0) {
        const len = Math.hypot(inX, inZ);
        wishX = ((fwdX * inZ + rightX * inX) / len) * targetSpd;
        wishZ = ((fwdZ * inZ + rightZ * inX) / len) * targetSpd;
      }
      const accel = this.grounded ? PLAYER_LOCOMOTION.groundAccel : PLAYER_LOCOMOTION.airAccel;
      this.pvx += (wishX - this.pvx) * Math.min(1, dt * accel);
      this.pvz += (wishZ - this.pvz) * Math.min(1, dt * accel);
    }

    // Track peak fall height while airborne for realistic >4m fall damage
    if (!this.grounded && this.py > this.fallStartY) {
      this.fallStartY = this.py;
    }
    this.wasGrounded = this.grounded;

    // Gravity & vertical step
    this.pvy -= PLAYER_LOCOMOTION.gravityMps2 * dt;
    this.px += this.pvx * dt;
    this.pz += this.pvz * dt;
    this.py += this.pvy * dt;

    // Resolve horizontal collision cleanly: rooftop railings vs Sky Coaster elevated deck vs ground city BVH
    const onRoof = this.stage === 'helipad_hold' || this.stage === 'boarding';
    this.onSkyway = false;
    if (onRoof) {
      const clamped = lift.clampRoofPosition(this.px, this.pz);
      this.px = clamped.x;
      this.pz = clamped.z;
      this.resolveRooftopCrateCollision(PLAYER_RADIUS);
      const floorY = lift.getRoofWalkHeight(this.px, this.pz) ?? TOWER_LIFT.roofY;
      if (this.py <= floorY) {
        this.py = floorY;
        this.pvy = 0;
        this.grounded = true;
      }
    } else {
      // Clamp within outer Sichuan perimeter walls (unified with 3rd-person & NPC walkable boundary)
      this.px = THREE.MathUtils.clamp(this.px, -DIORAMA_WALKABLE_HALF_M, DIORAMA_WALKABLE_HALF_M);
      this.pz = THREE.MathUtils.clamp(this.pz, -DIORAMA_WALKABLE_HALF_M, DIORAMA_WALKABLE_HALF_M);

      // Check walkable elevated Sky Coaster track & B9/B1 ground ramps
      const deckHit = sampleWalkableCoasterDeck(this.px, this.py, this.pz);
      if (deckHit) {
        this.onSkyway = deckHit.deckY > 1.6;
        // 0.72m crystal guardrails keep walking players safely on track; open merge seams allow seamless crossover, jumping lets you vault off!
        const maxLat = Math.max(0.2, deckHit.halfW - PLAYER_RADIUS);
        const vaultingRail = !this.grounded && this.py > deckHit.deckY + 0.56;
        if (!vaultingRail) {
          if (!deckHit.openLeft && deckHit.lateral < -maxLat) {
            const delta = -maxLat - deckHit.lateral;
            this.px += deckHit.rx * delta;
            this.pz += deckHit.rz * delta;
          } else if (!deckHit.openRight && deckHit.lateral > maxLat) {
            const delta = maxLat - deckHit.lateral;
            this.px += deckHit.rx * delta;
            this.pz += deckHit.rz * delta;
          }
        }
        // Only run street-level building/prop collision when near ground (< 1.4m)
        if (deckHit.deckY < 1.4) {
          this.resolveGroundCollision();
        }
        const floorY = Math.max(getDioramaGroundY(this.px, this.pz), deckHit.deckY);
        if (this.py <= floorY) {
          this.py = floorY;
          this.pvy = 0;
          this.grounded = true;
        } else if (this.py - floorY < 0.52 && this.pvy <= 0) {
          // Smooth downhill ramp tracking without micro-hopping
          this.py = floorY;
          this.pvy = 0;
          this.grounded = true;
        } else {
          this.grounded = false;
        }
      } else {
        if (this.py < 4.5) {
          this.resolveGroundCollision();
          if (isInsideDoorwayOrHollowShop(this.px, this.pz)) {
            this.resolveBvhWallSlide();
          }
        }
        const floorY = getDioramaGroundY(this.px, this.pz);
        if (this.py <= floorY) {
          this.py = floorY;
          this.pvy = 0;
          this.grounded = true;
        } else if (this.py - floorY < 0.35 && this.pvy <= 0) {
          this.py = floorY;
          this.pvy = 0;
          this.grounded = true;
        } else {
          this.grounded = false;
        }
      }
    }

    // Realistic fall damage on landing: <= 4.0m = 0 damage; > 4.0m = progressive fall injury (bypasses armor!)
    if (!this.wasGrounded && this.grounded) {
      const dropH = this.fallStartY - this.py;
      if (dropH > 4.0) {
        const fallDmg = Math.round(Math.pow(dropH - 4.0, 1.32) * 3.1 + 4);
        this.applyFallDamage(fallDmg, dropH);
      }
      this.fallStartY = this.py;
    } else if (this.wasGrounded && !this.grounded) {
      this.fallStartY = this.py;
    }

    // Smooth crouch / slide camera height & rhythmic grounded footsteps
    const targetEye = this.slideTimer > 0 ? SLIDE_EYE_Y : this.crouching ? CROUCH_EYE_Y : STAND_EYE_Y;
    this.eyeY += (targetEye - this.eyeY) * Math.min(1, dt * 14);
    const horizSpd = Math.hypot(this.pvx, this.pvz);
    if (this.grounded && this.slideTimer <= 0 && horizSpd > 1.8) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.audio.playFootstep(sprinting);
        this.stepTimer = sprinting
          ? PLAYER_LOCOMOTION.sprintStepIntervalSec
          : this.crouching
            ? PLAYER_LOCOMOTION.crouchStepIntervalSec
            : PLAYER_LOCOMOTION.walkStepIntervalSec;
      }
    } else {
      this.stepTimer = 0.08;
    }
  }

  private resolveRooftopCrateCollision(radius: number): void {
    for (const c of ROOFTOP_CRATES) {
      const cx = THREE.MathUtils.clamp(this.px, c.x - c.hw, c.x + c.hw);
      const cz = THREE.MathUtils.clamp(this.pz, c.z - c.hd, c.z + c.hd);
      const dx = this.px - cx;
      const dz = this.pz - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < radius * radius && dSq > 1e-6) {
        const d = Math.sqrt(dSq);
        this.px += (dx / d) * (radius - d);
        this.pz += (dz / d) * (radius - d);
      }
    }
  }

  /** Unified exact 2D solid prop/building/lake push-out (identical to 1st/3rd-person community roaming). */
  private resolveGroundCollision(): void {
    const res = resolveDioramaSolidCollisions(this.px, this.pz, PLAYER_RADIUS);
    this.px = res.x;
    this.pz = res.z;
  }

  /** Fine horizontal capsule-vs-mesh sliding via three-mesh-bvh (handles shop interior walls, counters & frames). */
  private resolveBvhWallSlide(): void {
    const segStartY = this.py + 0.52;
    const segEndY = this.py + 1.52;
    const r = PLAYER_RADIUS * 0.92;
    this.tmpSeg.start.set(this.px, segStartY, this.pz);
    this.tmpSeg.end.set(this.px, segEndY, this.pz);
    this.tmpBox.makeEmpty();
    this.tmpBox.expandByPoint(this.tmpSeg.start);
    this.tmpBox.expandByPoint(this.tmpSeg.end);
    this.tmpBox.min.addScalar(-r);
    this.tmpBox.max.addScalar(r);

    this.bvh.shapecast({
      intersectsBounds: (box) => box.intersectsBox(this.tmpBox),
      intersectsTriangle: (tri) => {
        // Only push against near-vertical walls (ignore flat ground/curb steps < 0.45m)
        tri.getNormal(this.tmpV3);
        if (Math.abs(this.tmpV3.y) > 0.48) return false;
        const dist = tri.closestPointToSegment(this.tmpSeg, this.tmpPtA, this.tmpPtB);
        if (dist < r && dist > 1e-5) {
          const dx = this.tmpPtB.x - this.tmpPtA.x;
          const dz = this.tmpPtB.z - this.tmpPtA.z;
          const horiz = Math.hypot(dx, dz);
          if (horiz > 1e-4) {
            const push = r - dist;
            this.px += (dx / horiz) * push;
            this.pz += (dz / horiz) * push;
            this.tmpSeg.start.x = this.px;
            this.tmpSeg.start.z = this.pz;
            this.tmpSeg.end.x = this.px;
            this.tmpSeg.end.z = this.pz;
          }
        }
        return false;
      },
    });
  }

  // ===========================================================================
  // WEAPONS, RECOIL, BVH RAYCASTING, BONE HITBOXES & DECALS
  // ===========================================================================

  private updateWeaponsAndShooting(dt: number): void {
    const spec = BREAKOUT_WEAPONS[this.weapon];
    this.fireCd = Math.max(0, this.fireCd - dt);
    this.fragCd = Math.max(0, this.fragCd - dt);
    this.meleeCd = Math.max(0, this.meleeCd - dt);
    this.spreadBloom = Math.max(0, this.spreadBloom - dt * 0.28);

    // Burst shot counter resets smoothly after brief trigger pause (rewards controlled 3-round bursts!)
    if (this.burstResetTimer > 0) {
      this.burstResetTimer -= dt;
      if (this.burstResetTimer <= 0) this.burstShotIdx = 0;
    }

    // Recoil spring recovery (snappy COD kick + smooth return)
    this.recoilPitchOff += this.recoilPitchVel * dt;
    this.recoilPitchVel += (-this.recoilPitchOff * 92 - this.recoilPitchVel * 14.5) * dt;
    this.recoilYawOff += (0 - this.recoilYawOff) * Math.min(1, dt * 12);

    // M870 shell-by-shell reload can be interrupted immediately by pulling the trigger if >= 1 shell loaded!
    if (
      this.reloadTimer > 0 &&
      this.weapon === 'sg' &&
      this.triggerHeld &&
      !this.semiLocked &&
      this.ammo.sg > 0 &&
      this.fireCd <= 0
    ) {
      this.cancelReload();
    }

    // Reload progress (shell-by-shell for M870, tactical +1 / dry full for AR & DMR)
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        if (this.weapon === 'sg') {
          this.ammo.sg = Math.min(spec.magSize, this.ammo.sg + 1);
          this.viewmodel.triggerShellInsert();
          if (this.ammo.sg < spec.magSize) {
            const dur = spec.reloadSec * (this.adrenalineTimer > 0 ? 0.7 : 1.0);
            this.reloadDuration = dur;
            this.reloadTimer = dur;
            this.audio.playShellInsert();
          } else {
            this.reloadTimer = 0;
            this.reloadDuration = 0;
          }
          this.emitHud();
        } else {
          this.reloadTimer = 0;
          this.reloadDuration = 0;
          this.ammo[this.weapon] = this.reloadIsTactical ? spec.magSize + 1 : spec.magSize;
          this.reloadIsTactical = false;
          this.emitHud();
        }
      }
      return;
    }

    if (this.triggerHeld && this.fireCd <= 0 && (!this.semiLocked || spec.auto)) {
      if (this.ammo[this.weapon] <= 0) {
        this.startReload();
        return;
      }
      this.fireWeapon();
      if (!spec.auto) this.semiLocked = true;
    }
  }

  private fireWeapon(): void {
    const spec = BREAKOUT_WEAPONS[this.weapon];
    this.ammo[this.weapon]--;
    this.fireCd = 60 / spec.rpm;
    this.viewmodel.triggerFire();
    this.audio.playShot(this.weapon);

    // Learnable 3A staged recoil curve (COD/Apex feel):
    // MK18 shots 1–3 are laser-tight; 4+ climb predictably with gentle learnable lateral sway
    this.burstShotIdx++;
    this.burstResetTimer = 0.24;
    const adsMul = this.ads ? 0.54 : 1.0;
    const crouchMul = this.crouching ? 0.72 : 1.0;
    let stagePitchMul = 1.0;
    let stageYawSigned = (Math.random() - 0.5) * 2;
    if (this.weapon === 'ar') {
      if (this.burstShotIdx <= 3) {
        stagePitchMul = 0.78;
        stageYawSigned *= 0.28;
      } else {
        stagePitchMul = Math.min(1.28, 0.96 + (this.burstShotIdx - 3) * 0.045);
        stageYawSigned = Math.sin((this.burstShotIdx - 3) * 0.58) * 0.75 + (Math.random() - 0.5) * 0.35;
      }
    }

    const kickP = spec.recoilPitch * adsMul * crouchMul * stagePitchMul;
    this.recoilPitchVel += kickP * 22;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch + kickP * (this.weapon === 'ar' ? 0.42 : 0.34),
      -Math.PI * 0.46,
      Math.PI * 0.46,
    );
    const kickY = stageYawSigned * spec.recoilYaw * adsMul * crouchMul;
    this.yaw += kickY * 0.52;
    this.recoilYawOff += kickY * 0.38;
    this.screenShake = Math.min(0.38, this.screenShake + (this.weapon === 'sg' ? 0.22 : this.weapon === 'dmr' ? 0.14 : 0.055));

    // Alert nearby escaped zombies to gunshot noise (3-way chaos!)
    this.alertZombiesBySound(this.px, this.pz, this.weapon === 'sg' ? 62 : 48);

    const origin = this.opts.camera.position;
    const muzzle = this.viewmodel.getMuzzleWorldPos(this.opts.camera, this.tmpV1);
    // Flash dynamic world PointLight + subtle zero-DC muzzle smoke puff right outside the barrel
    this.muzzleWorldLight.position.copy(muzzle);
    this.muzzleWorldLight.intensity = this.weapon === 'sg' ? 10.5 : 6.8;
    this.muzzleLightTimer = 0.055;
    this.spawnMuzzleSmoke(muzzle);

    const moveFactor = THREE.MathUtils.clamp(Math.hypot(this.pvx, this.pvz) / 8, 0, 1);
    const baseSpread =
      ((this.ads ? spec.adsSpread : spec.hipSpread) + this.spreadBloom + moveFactor * (this.ads ? 0.0014 : 0.007)) *
      (this.crouching ? 0.65 : 1);

    // Sightline zeroing pitch compensation so projectile crosses dead-center of reticle at spec.zeroRangeM!
    const zeroPitchRad = (0.5 * spec.gravity * spec.zeroRangeM) / (spec.muzzleVel * spec.muzzleVel);

    for (let p = 0; p < spec.pellets; p++) {
      let rx = 0;
      let ry = 0;
      if (spec.pellets > 1) {
        // Modern 3A shotgun pattern: 1 tight core pellet + 7 evenly distributed ring pellets
        if (p === 0) {
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.random() * baseSpread * 0.24;
          rx = Math.cos(ang) * rad;
          ry = Math.sin(ang) * rad;
        } else {
          const sector = ((p - 1) / (spec.pellets - 1)) * Math.PI * 2 + (Math.random() - 0.5) * 0.42;
          const rad = baseSpread * (0.58 + Math.random() * 0.42);
          rx = Math.cos(sector) * rad;
          ry = Math.sin(sector) * rad;
        }
      } else {
        // True circular disk spread (never square!)
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * baseSpread;
        rx = Math.cos(ang) * rad;
        ry = Math.sin(ang) * rad;
      }

      const dir = new THREE.Vector3(rx, ry + zeroPitchRad, -1)
        .normalize()
        .applyQuaternion(this.opts.camera.quaternion)
        .normalize();

      this.spawnProjectile({
        fromPlayer: true,
        weapon: this.weapon,
        isSniper: this.weapon === 'dmr',
        originX: origin.x,
        originY: origin.y,
        originZ: origin.z,
        muzzleX: muzzle.x,
        muzzleY: muzzle.y,
        muzzleZ: muzzle.z,
        dirX: dir.x,
        dirY: dir.y,
        dirZ: dir.z,
        speed: spec.muzzleVel,
        gravity: spec.gravity,
        maxRange: spec.range,
        baseDmg: spec.damage,
        headMul: spec.headMul,
        falloffStartM: spec.falloffStartM,
        falloffEndM: spec.falloffEndM,
        minDamageRatio: spec.minDamageRatio,
        penetrationsLeft: spec.penetratesBodies,
        srcX: this.px,
        srcZ: this.pz,
        isPrimaryPellet: p === 0,
      });
    }

    this.spreadBloom = Math.min(0.018, this.spreadBloom + (this.weapon === 'ar' ? 0.0028 : 0.0075));
    // Emit HUD immediately on shot so ammo counter responds with 0ms lag!
    this.emitHud();
    if (this.ammo[this.weapon] <= 0) this.startReload();
  }

  private spawnSmokePuff(
    pos: THREE.Vector3,
    colorHex: string,
    op0: number,
    s0: number,
    s1: number,
    maxLife: number,
    upSpeed: number,
  ): void {
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % this.smokeSlots.length;
    const sm = this.smokeSlots[idx];
    sm.active = true;
    sm.sprite.visible = true;
    sm.sprite.position.set(
      pos.x + (Math.random() - 0.5) * 0.05,
      pos.y + (Math.random() - 0.5) * 0.04,
      pos.z + (Math.random() - 0.5) * 0.05,
    );
    sm.sprite.scale.setScalar(s0);
    sm.mat.color.set(colorHex);
    sm.mat.opacity = op0;
    sm.vx = (Math.random() - 0.5) * 0.42;
    sm.vy = upSpeed + Math.random() * 0.35;
    sm.vz = (Math.random() - 0.5) * 0.42;
    sm.life = maxLife;
    sm.maxLife = maxLife;
    sm.s0 = s0;
    sm.s1 = s1;
    sm.op0 = op0;
  }

  private spawnMuzzleSmoke(muzzle: THREE.Vector3): void {
    // Subtle translucent gunpowder wisp — never opaque blocks!
    const puffs = this.weapon === 'sg' ? 2 : 1;
    for (let i = 0; i < puffs; i++) {
      this.spawnSmokePuff(muzzle, '#d6dde6', this.weapon === 'sg' ? 0.22 : 0.14, 0.14, 0.48, 0.28, 0.55);
    }
  }

  private spawnProjectile(cfg: {
    fromPlayer: boolean;
    weapon: BreakoutWeaponId;
    isSniper: boolean;
    originX: number;
    originY: number;
    originZ: number;
    muzzleX: number;
    muzzleY: number;
    muzzleZ: number;
    dirX: number;
    dirY: number;
    dirZ: number;
    speed: number;
    gravity: number;
    maxRange: number;
    baseDmg: number;
    headMul: number;
    falloffStartM: number;
    falloffEndM: number;
    minDamageRatio: number;
    penetrationsLeft: number;
    srcX: number;
    srcZ: number;
    isPrimaryPellet: boolean;
  }): void {
    const idx = this.projectileCursor;
    this.projectileCursor = (this.projectileCursor + 1) % this.projectiles.length;
    const p = this.projectiles[idx];
    p.active = true;
    p.fromPlayer = cfg.fromPlayer;
    p.weapon = cfg.weapon;
    p.isSniper = cfg.isSniper;
    p.x = cfg.originX;
    p.y = cfg.originY;
    p.z = cfg.originZ;
    p.vx = cfg.dirX * cfg.speed;
    p.vy = cfg.dirY * cfg.speed;
    p.vz = cfg.dirZ * cfg.speed;
    p.gravity = cfg.gravity;
    p.traveled = 0;
    p.maxRange = cfg.maxRange;
    p.baseDmg = cfg.baseDmg;
    p.headMul = cfg.headMul;
    p.falloffStartM = cfg.falloffStartM;
    p.falloffEndM = cfg.falloffEndM;
    p.minDamageRatio = cfg.minDamageRatio;
    p.penetrationsLeft = cfg.penetrationsLeft;
    p.hitEnemyIds.length = 0;
    p.muzzleX = cfg.muzzleX;
    p.muzzleY = cfg.muzzleY;
    p.muzzleZ = cfg.muzzleZ;
    p.age = 0;
    p.srcX = cfg.srcX;
    p.srcZ = cfg.srcZ;
    p.whizPlayed = false;
    p.isPrimaryPellet = cfg.isPrimaryPellet;

    this.imTracers.setColorAt(
      idx,
      cfg.fromPlayer ? (cfg.isSniper ? this.fxDmrTracerColor : this.fxPlayerTracerColor) : this.fxEnemyTracerColor,
    );
    if (this.imTracers.instanceColor) this.imTracers.instanceColor.needsUpdate = true;
  }

  private registerHitMarker(kind: BreakoutHudSnapshot['hitMarkerKind']): void {
    if (kind === 'none') return;
    const rank = (k: BreakoutHudSnapshot['hitMarkerKind']) =>
      k === 'kill' ? 4 : k === 'headshot' ? 3 : k === 'hit' ? 2 : k === 'shield' ? 1 : 0;
    if (this.hitMarkerTimer <= 0.04 || rank(kind) >= rank(this.hitMarkerKind)) {
      this.hitMarkerKind = kind;
    }
    this.hitMarkerSeq++;
    this.hitMarkerTimer = 0.22;
    this.audio.playHitMarker(kind === 'headshot', kind === 'kill', kind === 'shield');
    this.emitHud();
  }

  private classifyImpactSurface(pt: THREE.Vector3, normal: THREE.Vector3 | null): 'metal' | 'glass' | 'concrete' {
    // Parked car bodywork or metal street props -> metallic sparks + clang
    if (pt.y < 2.25 && this.findNearestParkedCar(pt.x, pt.z, 2.85)) return 'metal';
    // B1 panoramic tower lift glass shaft or hollow shop glazed storefronts
    if (Math.abs(pt.x - TOWER_LIFT.shaftX) < 3.4 && Math.abs(pt.z - TOWER_LIFT.shaftZ) < 3.4 && pt.y > 0.6) {
      return 'glass';
    }
    const nearVertical = normal ? Math.abs(normal.y) < 0.35 : false;
    if (nearVertical && pt.y > 0.85 && pt.y < 3.45 && isInsideDoorwayOrHollowShop(pt.x, pt.z)) {
      return 'glass';
    }
    if (nearVertical && pt.y > 3.6 && pt.y < 39.5 && pt.x < -82 && pt.z < -82) {
      // B1 office curtain-wall glazing
      return 'glass';
    }
    return 'concrete';
  }

  /** Advance all live physical player & enemy projectiles with continuous frame-to-frame BVH/hitbox sweeps. */
  private updateProjectiles(dt: number): void {
    let dirty = false;
    const segOrigin = this.tmpV1;
    const segDir = this.tmpDir;

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;
      dirty = true;
      p.age += dt;

      // Integrate ballistic gravity & step displacement
      p.vy -= p.gravity * dt;
      const stepX = p.vx * dt;
      const stepY = p.vy * dt;
      const stepZ = p.vz * dt;
      const segLen = Math.hypot(stepX, stepY, stepZ);
      if (segLen < 1e-5) {
        p.active = false;
        this.imTracers.setMatrixAt(i, this.fxZeroMat);
        continue;
      }

      segOrigin.set(p.x, p.y, p.z);
      segDir.set(stepX / segLen, stepY / segLen, stepZ / segLen);
      const nextX = p.x + stepX;
      const nextY = p.y + stepY;
      const nextZ = p.z + stepZ;

      // 1. Static city BVH wall/cover collision along this frame's flight segment
      this.tmpRay.set(segOrigin, segDir);
      const wallHit = this.bvh.raycastFirst(this.tmpRay, THREE.DoubleSide, 0, segLen);
      let limitDist = wallHit ? wallHit.distance : segLen;
      const wallNormal = wallHit?.face?.normal ?? null;

      if (p.fromPlayer) {
        // Suppress Shadow Mercs if player fire snaps near their cover!
        for (const e of this.enemies) {
          if (e.state === 'dead' || e.faction !== 'merc') continue;
          const ex = e.x - segOrigin.x;
          const ey = e.y + 1.15 - segOrigin.y;
          const ez = e.z - segOrigin.z;
          const proj = ex * segDir.x + ey * segDir.y + ez * segDir.z;
          if (proj > 0 && proj < limitDist) {
            const dx = segOrigin.x + segDir.x * proj - e.x;
            const dy = segOrigin.y + segDir.y * proj - (e.y + 1.15);
            const dz = segOrigin.z + segDir.z * proj - e.z;
            if (dx * dx + dy * dy + dz * dz < 2.35 * 2.35) {
              e.suppressedTimer = Math.max(e.suppressedTimer, 1.5);
            }
          }
        }

        // 2. Explosive Red Oil Drum + Multi-Zone Fitted Enemy Hitbox sweep
        const drumHit = this.physics.raycastDrum(segOrigin, segDir, limitDist);
        const enemyHit = this.raycastEnemies(
          segOrigin,
          segDir,
          drumHit ? drumHit.dist : limitDist,
          p.hitEnemyIds,
        );

        if (enemyHit) {
          const hitDistTotal = p.traveled + enemyHit.dist;
          const falloffT = THREE.MathUtils.clamp(
            (hitDistTotal - p.falloffStartM) / Math.max(1, p.falloffEndM - p.falloffStartM),
            0,
            1,
          );
          const distMul = THREE.MathUtils.lerp(1, p.minDamageRatio, falloffT);
          const hitPoint = enemyHit.point;

          if (enemyHit.shieldBlock) {
            this.spawnImpactParticles(hitPoint, this.fxSparkColor, 7, 4.8);
            this.audio.playSurfaceImpact(hitPoint, 'metal');
            if (p.weapon === 'dmr') {
              const apDmg = Math.round(p.baseDmg * distMul * 0.65);
              enemyHit.enemy.staggerTimer = Math.max(enemyHit.enemy.staggerTimer, 0.55);
              const killed = this.damageEnemy(enemyHit.enemy, apDmg, false, hitPoint, 'torso', segDir);
              this.registerHitMarker(killed ? 'kill' : 'hit');
            } else if (p.weapon === 'sg' && hitDistTotal < 14) {
              enemyHit.enemy.staggerTimer = Math.max(enemyHit.enemy.staggerTimer, 0.72);
              enemyHit.enemy.x += segDir.x * 0.22;
              enemyHit.enemy.z += segDir.z * 0.22;
              this.registerHitMarker('shield');
            } else {
              this.registerHitMarker('shield');
            }
            p.active = false;
            this.imTracers.setMatrixAt(i, this.fxZeroMat);
            continue;
          }

          if (enemyHit.backpackHit && !enemyHit.enemy.backpackDetonated) {
            enemyHit.enemy.backpackDetonated = true;
            if (enemyHit.enemy.mercRig?.backpackMesh) enemyHit.enemy.mercRig.backpackMesh.visible = false;
            this.killFeed.unshift({
              id: this.nextKillFeedId++,
              text: '💥 打爆暗影榴弹兵背部弹药筒！连环殉爆！',
              headshot: true,
              age: 0,
            });
            if (this.killFeed.length > 5) this.killFeed.pop();
            this.damageEnemy(enemyHit.enemy, 999, true, hitPoint, 'torso', segDir);
            this.detonateBlast(hitPoint.x, hitPoint.y, hitPoint.z, 7.6, 195, false, false, false);
            this.registerHitMarker('kill');
            p.active = false;
            this.imTracers.setMatrixAt(i, this.fxZeroMat);
            continue;
          }

          const zoneMul = enemyHit.headshot ? p.headMul : enemyHit.legShot ? 0.75 : 1.0;
          const dmg = Math.max(1, Math.round(p.baseDmg * distMul * zoneMul));
          if (p.weapon === 'sg' && hitDistTotal < 14 && enemyHit.enemy.zombieKind === 'brute') {
            enemyHit.enemy.staggerTimer = Math.max(enemyHit.enemy.staggerTimer, 0.45);
            enemyHit.enemy.x += segDir.x * 0.16;
            enemyHit.enemy.z += segDir.z * 0.16;
          }
          const hitZone: 'head' | 'torso' | 'leg' = enemyHit.headshot ? 'head' : enemyHit.legShot ? 'leg' : 'torso';
          const killed = this.damageEnemy(enemyHit.enemy, dmg, enemyHit.headshot, hitPoint, hitZone, segDir);
          this.registerHitMarker(killed ? 'kill' : enemyHit.headshot ? 'headshot' : 'hit');

          // M110 7.62mm armor-piercing round penetrates first enemy body (collateral 65% dmg to second!)
          p.hitEnemyIds.push(enemyHit.enemy.id);
          p.penetrationsLeft--;
          if (p.penetrationsLeft <= 0) {
            p.active = false;
            this.imTracers.setMatrixAt(i, this.fxZeroMat);
            continue;
          }
          p.baseDmg *= 0.65;
        } else if (drumHit) {
          this.spawnImpactParticles(drumHit.point, this.fxSparkColor, 8, 5.2);
          this.audio.playSurfaceImpact(drumHit.point, 'metal');
          const boom = this.physics.damageDrum(drumHit.drumId, p.baseDmg);
          this.registerHitMarker(boom ? 'kill' : 'hit');
          p.active = false;
          this.imTracers.setMatrixAt(i, this.fxZeroMat);
          continue;
        } else {
          // Knock dynamic Rapier crates/cones/barricades if struck
          const propPt = this.physics.hitPropBullet(segOrigin, segDir, limitDist);
          if (propPt) {
            this.spawnImpactParticles(propPt, this.fxDustColor, 5, 3.6);
            if (p.isPrimaryPellet) this.audio.playSurfaceImpact(propPt, 'concrete');
            p.active = false;
            this.imTracers.setMatrixAt(i, this.fxZeroMat);
            continue;
          } else if (wallHit) {
            const hitPt = wallHit.point;
            const surface = this.classifyImpactSurface(hitPt, wallNormal);
            if (surface === 'metal') {
              this.spawnImpactParticles(hitPt, this.fxSparkColor, 9, 5.8);
              if (p.isPrimaryPellet) this.audio.playSurfaceImpact(hitPt, 'metal');
              if (!this.carAlarm && hitPt.y < 2.2) {
                const hitCar = this.findNearestParkedCar(hitPt.x, hitPt.z, 2.85);
                if (hitCar) this.triggerCarAlarmAt(hitCar.x, hitCar.y, hitCar.z);
              }
            } else if (surface === 'glass') {
              this.spawnImpactParticles(hitPt, this.fxGlassColor, 8, 4.6);
              if (p.isPrimaryPellet) this.audio.playSurfaceImpact(hitPt, 'glass');
            } else {
              if (wallNormal) this.placeBulletDecal(hitPt, wallNormal);
              this.spawnSmokePuff(hitPt, '#94a3b8', 0.34, 0.16, 0.68, 0.36, 0.72);
              this.spawnImpactParticles(hitPt, this.fxSparkColor, 3, 5.4);
              this.spawnImpactParticles(hitPt, this.fxDustColor, 3, 3.2);
              if (p.isPrimaryPellet) this.audio.playSurfaceImpact(hitPt, 'concrete');
            }
            p.active = false;
            this.imTracers.setMatrixAt(i, this.fxZeroMat);
            continue;
          }
        }
      } else {
        // ENEMY PHYSICAL PROJECTILE: genuinely blocked by walls/cars/crates & dodgeable by strafe/slide!
        const playerBotY = this.py + 0.28;
        const playerTopY = this.py + this.eyeY + 0.12;
        const capR = this.slideTimer > 0 ? 0.30 : 0.37;
        const tPlayer = this.raycastVerticalCapsule(
          segOrigin.x,
          segOrigin.y,
          segOrigin.z,
          segDir.x,
          segDir.y,
          segDir.z,
          limitDist,
          this.px,
          playerBotY,
          playerTopY,
          this.pz,
          capR,
        );
        if (tPlayer !== null && this.stage !== 'boarding' && this.stage !== 'scenic_flight') {
          this.damagePlayer(p.baseDmg, p.srcX, p.srcZ);
          p.active = false;
          this.imTracers.setMatrixAt(i, this.fxZeroMat);
          continue;
        }

        // Near-miss supersonic crack + subtle suppression edge vignette when enemy round snaps past player's head!
        if (!p.whizPlayed) {
          const headY = this.py + this.eyeY;
          const hx = this.px - segOrigin.x;
          const hy = headY - segOrigin.y;
          const hz = this.pz - segOrigin.z;
          const proj = hx * segDir.x + hy * segDir.y + hz * segDir.z;
          if (proj >= 0 && proj <= limitDist) {
            const cx = segOrigin.x + segDir.x * proj;
            const cy = segOrigin.y + segDir.y * proj;
            const cz = segOrigin.z + segDir.z * proj;
            const d2 = (cx - this.px) ** 2 + (cy - headY) ** 2 + (cz - this.pz) ** 2;
            if (d2 < 1.65 * 1.65) {
              p.whizPlayed = true;
              this.audio.playBulletWhiz(this.tmpPtA.set(cx, cy, cz));
              this.suppressionFlash = Math.min(1, this.suppressionFlash + (p.isSniper ? 0.52 : 0.24));
            }
          }
        }

        if (wallHit) {
          const surface = this.classifyImpactSurface(wallHit.point, wallNormal);
          this.spawnImpactParticles(
            wallHit.point,
            surface === 'metal' ? this.fxSparkColor : surface === 'glass' ? this.fxGlassColor : this.fxDustColor,
            4,
            3.5,
          );
          if (wallNormal && surface === 'concrete') this.placeBulletDecal(wallHit.point, wallNormal);
          p.active = false;
          this.imTracers.setMatrixAt(i, this.fxZeroMat);
          continue;
        }
      }

      // Advance live projectile position
      p.x = nextX;
      p.y = nextY;
      p.z = nextZ;
      p.traveled += segLen;
      if (p.traveled >= p.maxRange || p.y < -4) {
        p.active = false;
        this.imTracers.setMatrixAt(i, this.fxZeroMat);
        continue;
      }

      // Render razor-thin glowing supersonic tracer bolt (fade in cleanly beyond 1.8m so it never looks like a pole near camera!)
      if (p.fromPlayer && p.traveled < 1.8) {
        this.imTracers.setMatrixAt(i, this.fxZeroMat);
        continue;
      }
      const speed = Math.hypot(p.vx, p.vy, p.vz);
      const boltLen = THREE.MathUtils.clamp(speed * (p.fromPlayer ? 0.018 : 0.026), 1.1, 6.2);
      const blend = p.fromPlayer ? THREE.MathUtils.clamp(p.traveled / 14, 0, 1) : 1;
      const visHeadX = THREE.MathUtils.lerp(p.muzzleX + segDir.x * p.traveled, p.x, blend);
      const visHeadY = THREE.MathUtils.lerp(p.muzzleY + segDir.y * p.traveled, p.y, blend);
      const visHeadZ = THREE.MathUtils.lerp(p.muzzleZ + segDir.z * p.traveled, p.z, blend);
      const segVisLen = Math.min(Math.max(0.4, p.traveled - 0.6), boltLen);
      const midDist = segVisLen * 0.5;

      this.fxDummy.position.set(
        visHeadX - segDir.x * midDist,
        visHeadY - segDir.y * midDist,
        visHeadZ - segDir.z * midDist,
      );
      const thickness = p.isSniper ? 1.35 : p.fromPlayer ? 0.85 : 1.45;
      this.fxDummy.scale.set(thickness, thickness, segVisLen);
      this.fxDummy.lookAt(visHeadX + segDir.x, visHeadY + segDir.y, visHeadZ + segDir.z);
      this.fxDummy.updateMatrix();
      this.imTracers.setMatrixAt(i, this.fxDummy.matrix);
    }

    if (dirty) this.imTracers.instanceMatrix.needsUpdate = true;
  }

  /** Exact 3D ray-vs-vertical-capsule intersection (accurate even at steep rooftop/skyway pitch angles!). */
  private raycastVerticalCapsule(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    cx: number,
    yMin: number,
    yMax: number,
    cz: number,
    radius: number,
  ): number | null {
    const r2 = radius * radius;
    const fx = ox - cx;
    const fz = oz - cz;
    const a = dx * dx + dz * dz;
    let bestT: number | null = null;

    if (a > 1e-6) {
      const b = 2 * (fx * dx + fz * dz);
      const c = fx * fx + fz * fz - r2;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        const t1 = (-b - sq) / (2 * a);
        const t2 = (-b + sq) / (2 * a);
        const t = t1 >= 0 ? t1 : t2 >= 0 ? t2 : -1;
        if (t >= 0 && t <= maxDist) {
          const hitY = oy + dy * t;
          if (hitY >= yMin && hitY <= yMax) bestT = t;
        }
      }
    }

    // End-cap spheres (handles looking steeply down from B1 rooftop or Sky Coaster!)
    for (const capY of [yMax, yMin]) {
      const ex = ox - cx;
      const ey = oy - capY;
      const ez = oz - cz;
      const b = 2 * (ex * dx + ey * dy + ez * dz);
      const c = ex * ex + ey * ey + ez * ez - r2;
      const disc = b * b - 4 * c;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        const t1 = (-b - sq) * 0.5;
        const t = t1 >= 0 ? t1 : (-b + sq) * 0.5;
        if (t >= 0 && t <= maxDist && (bestT === null || t < bestT)) {
          bestT = t;
        }
      }
    }
    return bestT;
  }

  /** 3A Fitted Multi-Zone Enemy Hitboxes: Head Sphere, Torso Capsule, Leg Capsule, Oriented Shield Plane, Backpack. */
  private raycastEnemies(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    ignoreIds?: readonly number[],
  ): {
    enemy: EnemyUnit;
    dist: number;
    point: THREE.Vector3;
    headshot: boolean;
    shieldBlock: boolean;
    legShot: boolean;
    backpackHit: boolean;
  } | null {
    let best: {
      enemy: EnemyUnit;
      dist: number;
      point: THREE.Vector3;
      headshot: boolean;
      shieldBlock: boolean;
      legShot: boolean;
      backpackHit: boolean;
    } | null = null;
    let bestD = maxDist;

    for (const e of this.enemies) {
      if (e.state === 'dead') continue;
      if (ignoreIds && ignoreIds.includes(e.id)) continue;

      const crouchDrop = e.coverCrouch * 0.48;
      const effHeadY = e.y + e.headY - crouchDrop;
      const effTorsoTop = effHeadY - 0.14;
      const effHipY = e.y + Math.max(0.42, 0.78 - crouchDrop * 0.5);

      // Quick sphere-of-influence reject
      const ox = e.x - origin.x;
      const oy = e.y + e.height * 0.5 - origin.y;
      const oz = e.z - origin.z;
      const proj = ox * dir.x + oy * dir.y + oz * dir.z;
      if (proj < -1.2 || proj > bestD + 1.5) continue;

      // 0) True Oriented Ballistic Riot Shield Plane Intersection (allows shooting ankles, sides, or flanking!)
      if (e.faction === 'merc' && e.mercKind === 'shield') {
        const fwdX = Math.sin(e.yaw);
        const fwdZ = Math.cos(e.yaw);
        const denom = dir.x * fwdX + dir.z * fwdZ;
        if (denom < -0.15) {
          const sx = e.x + fwdX * 0.42;
          const sz = e.z + fwdZ * 0.42;
          const tSh = ((sx - origin.x) * fwdX + (sz - origin.z) * fwdZ) / denom;
          if (tSh > 0 && tSh < bestD) {
            const hx = origin.x + dir.x * tSh;
            const hy = origin.y + dir.y * tSh;
            const hz = origin.z + dir.z * tSh;
            const rightX = Math.cos(e.yaw);
            const rightZ = -Math.sin(e.yaw);
            const lat = (hx - sx) * rightX + (hz - sz) * rightZ;
            if (Math.abs(lat) <= 0.34 && hy >= e.y + 0.42 && hy <= e.y + 1.54) {
              bestD = tSh;
              best = {
                enemy: e,
                dist: tSh,
                point: new THREE.Vector3(hx, hy, hz),
                headshot: false,
                shieldBlock: true,
                legShot: false,
                backpackHit: false,
              };
              continue;
            }
          }
        }
      }

      // 1) Shadow Grenadier explosive red backpack ammo-drum weakspot test!
      if (e.faction === 'merc' && e.mercKind === 'grenadier' && !e.backpackDetonated) {
        const bx = e.x - Math.sin(e.yaw) * 0.28;
        const by = e.y + 1.26 - crouchDrop;
        const bz = e.z - Math.cos(e.yaw) * 0.28;
        const tBp = (bx - origin.x) * dir.x + (by - origin.y) * dir.y + (bz - origin.z) * dir.z;
        if (tBp > 0 && tBp < bestD) {
          const dpx = origin.x + dir.x * tBp - bx;
          const dpy = origin.y + dir.y * tBp - by;
          const dpz = origin.z + dir.z * tBp - bz;
          if (dpx * dpx + dpy * dpy + dpz * dpz <= 0.26 * 0.26) {
            bestD = tBp;
            best = {
              enemy: e,
              dist: tBp,
              point: new THREE.Vector3(origin.x + dir.x * tBp, origin.y + dir.y * tBp, origin.z + dir.z * tBp),
              headshot: false,
              shieldBlock: false,
              legShot: false,
              backpackHit: true,
            };
            continue;
          }
        }
      }

      // 2) Fitted Head Sphere (0.19m merc / 0.20–0.24m zombie — crisp precision with fair forgiveness)
      const ex = origin.x - e.x;
      const ey = origin.y - effHeadY;
      const ez = origin.z - e.z;
      const hb = 2 * (ex * dir.x + ey * dir.y + ez * dir.z);
      const hc = ex * ex + ey * ey + ez * ez - e.headRadius * e.headRadius;
      const hDisc = hb * hb - 4 * hc;
      if (hDisc >= 0) {
        const sq = Math.sqrt(hDisc);
        const tHead = (-hb - sq) * 0.5 >= 0 ? (-hb - sq) * 0.5 : (-hb + sq) * 0.5;
        if (tHead > 0 && tHead < bestD) {
          bestD = tHead;
          best = {
            enemy: e,
            dist: tHead,
            point: new THREE.Vector3(origin.x + dir.x * tHead, origin.y + dir.y * tHead, origin.z + dir.z * tHead),
            headshot: true,
            shieldBlock: false,
            legShot: false,
            backpackHit: false,
          };
          continue;
        }
      }

      // 3) Fitted Torso Capsule (exact 3D capsule, 1.0x damage)
      const tTorso = this.raycastVerticalCapsule(
        origin.x,
        origin.y,
        origin.z,
        dir.x,
        dir.y,
        dir.z,
        bestD,
        e.x,
        effHipY,
        effTorsoTop,
        e.z,
        e.radius,
      );
      if (tTorso !== null && tTorso < bestD) {
        bestD = tTorso;
        best = {
          enemy: e,
          dist: tTorso,
          point: new THREE.Vector3(origin.x + dir.x * tTorso, origin.y + dir.y * tTorso, origin.z + dir.z * tTorso),
          headshot: false,
          shieldBlock: false,
          legShot: false,
          backpackHit: false,
        };
        continue;
      }

      // 4) Fitted Lower-Body / Legs Capsule (narrower 0.82x radius, 0.75x damage, cripples zombies & staggers mercs!)
      const tLegs = this.raycastVerticalCapsule(
        origin.x,
        origin.y,
        origin.z,
        dir.x,
        dir.y,
        dir.z,
        bestD,
        e.x,
        e.y + 0.04,
        effHipY,
        e.z,
        e.radius * 0.82,
      );
      if (tLegs !== null && tLegs < bestD) {
        bestD = tLegs;
        best = {
          enemy: e,
          dist: tLegs,
          point: new THREE.Vector3(origin.x + dir.x * tLegs, origin.y + dir.y * tLegs, origin.z + dir.z * tLegs),
          headshot: false,
          shieldBlock: false,
          legShot: true,
          backpackHit: false,
        };
      }
    }
    return best;
  }

  private damageEnemy(
    e: EnemyUnit,
    dmg: number,
    headshot: boolean,
    hitPoint: THREE.Vector3,
    hitZone: 'head' | 'torso' | 'leg' = 'torso',
    shotDir?: THREE.Vector3,
  ): boolean {
    if (e.state === 'dead') return false;
    e.hp -= dmg;
    e.hitFlash = 0.14;
    e.state = 'combat';
    e.alertPos.set(this.px, this.py, this.pz);
    // Directional anatomical flinch (head snaps back sharply; shoulder/torso twists from impact side!)
    const rightX = Math.cos(e.yaw);
    const rightZ = -Math.sin(e.yaw);
    const latOffset = (hitPoint.x - e.x) * rightX + (hitPoint.z - e.z) * rightZ;
    const sideSign = latOffset >= 0 ? 1 : -1;
    e.flinchTimer = headshot ? 0.28 : 0.2;
    e.flinchPitch = headshot ? -0.46 : hitZone === 'leg' ? 0.22 : -0.26;
    e.flinchRoll = headshot ? sideSign * 0.24 : sideSign * 0.28;
    if (shotDir) {
      e.vx += shotDir.x * (headshot ? 1.8 : 1.1);
      e.vz += shotDir.z * (headshot ? 1.8 : 1.1);
    }

    this.spawnImpactParticles(hitPoint, e.zombieKind === 'boomer' ? this.fxToxicColor : this.fxIchorColor, headshot ? 10 : 5, 4.0);

    // Crisp 35ms headshot hitstop + popping merc tactical helmet flying off!
    if (headshot) {
      this.hitstopTimer = Math.max(this.hitstopTimer, 0.035);
      if (e.faction === 'merc' && e.mercRig && !e.helmetPopped) {
        e.helmetPopped = true;
        e.mercRig.helmetMesh.visible = false;
        const hMesh = createFlyingHelmetMesh();
        hMesh.position.set(e.x, e.y + e.headY - e.coverCrouch * 0.48 + 0.08, e.z);
        this.root.add(hMesh);
        this.flyingHelmets.push({
          mesh: hMesh,
          vx: (Math.random() - 0.5) * 4.2 + (e.x - this.px) * 0.12,
          vy: 4.8 + Math.random() * 2.2,
          vz: (Math.random() - 0.5) * 4.2 + (e.z - this.pz) * 0.12,
          rx: (Math.random() - 0.5) * 14,
          rz: (Math.random() - 0.5) * 14,
          life: 2.6,
        });
      }
    }

    // Leg hits: slow zombies permanently with hunched limp; briefly stagger mercs!
    if (hitZone === 'leg' && e.hp > 0) {
      if (e.faction === 'zombie' && !e.crippled) {
        e.crippled = true;
        e.speed *= 0.45;
        e.staggerTimer = 0.25;
        this.killFeed.unshift({
          id: this.nextKillFeedId++,
          text: '🦵 命中下肢 · 古尸断腿减速！',
          headshot: false,
          age: 0,
        });
        if (this.killFeed.length > 5) this.killFeed.pop();
      } else if (e.faction === 'merc') {
        e.staggerTimer = Math.max(e.staggerTimer, 0.28);
      }
    }

    if (e.hp <= 0) {
      e.state = 'dead';
      e.deathAge = 0;
      e.deathRoll = (Math.random() - 0.5) * 0.55;
      e.corpseSettled = false;
      if (e.mercRig?.laserLine) e.mercRig.laserLine.visible = false;
      if (e.mercRig?.laserDot) e.mercRig.laserDot.visible = false;
      // Disable shadow casting on fallen corpse immediately to save 100% shadow passes!
      const deadRoot = e.zombieRig?.root ?? e.mercRig?.root;
      if (deadRoot) {
        deadRoot.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.castShadow = false;
        });
      }
      // Allocate instanced ground blood pool slot (0 extra Draw Calls, randomized organic rotation!)
      const bIdx = this.bloodCursor;
      this.bloodCursor = (this.bloodCursor + 1) % 40;
      e.bloodPoolIdx = bIdx;
      e.bloodYaw = Math.random() * Math.PI * 2;
      this.fxDummy.position.set(e.x, e.y + 0.035, e.z);
      this.fxDummy.rotation.set(0, e.bloodYaw, 0);
      this.fxDummy.scale.setScalar(0.25);
      this.fxDummy.updateMatrix();
      this.imBloodPools.setMatrixAt(bIdx, this.fxDummy.matrix);
      this.imBloodPools.instanceMatrix.needsUpdate = true;
      this.enforceCorpseBudget();
      this.kills++;
      this.streak++;
      if (this.streak > this.maxStreak) this.maxStreak = this.streak;
      if (headshot) this.headshots++;
      if (e.faction === 'zombie') this.zombieKills++;
      else this.mercKills++;

      // Reward aggressive crisp gunplay with generous Tactical Armor recharge
      this.armor = Math.min(this.maxArmor, this.armor + (headshot ? 20 : 8));
      const basePts =
        e.faction === 'merc'
          ? e.mercKind === 'shield'
            ? 240
            : e.mercKind === 'grenadier'
              ? 250
              : e.mercKind === 'sniper'
                ? 220
                : 150
          : e.zombieKind === 'brute'
            ? 200
            : e.zombieKind === 'boomer'
              ? 180
              : 100;
      const pts = Math.round(basePts * (headshot ? 1.5 : 1) + Math.min(120, this.streak * 15));
      this.score += pts;

      const label =
        e.faction === 'merc'
          ? e.mercKind === 'shield'
            ? '暗影重盾兵'
            : e.mercKind === 'grenadier'
              ? '暗影榴弹兵'
              : e.mercKind === 'sniper'
                ? '暗影狙击手'
                : '暗影突击兵'
          : e.zombieKind === 'brute'
            ? '青铜重甲古尸'
            : e.zombieKind === 'boomer'
              ? '爆裂毒尸'
              : '破笼疾跑尸';
      this.killFeed.unshift({
        id: this.nextKillFeedId++,
        text: `${headshot ? '💀 爆头击杀 ' : '击杀 '}${label} +${pts}`,
        headshot,
        age: 0,
      });
      if (this.killFeed.length > 5) this.killFeed.pop();

      // Explosive toxic boomer detonation damages nearby zombies/mercs/player!
      if (e.faction === 'zombie' && e.zombieKind === 'boomer') {
        this.detonateBlast(e.x, e.y + 1.0, e.z, 6.2, 65, true);
      }
      // Elite Combat Drops (walk-over auto-pickup: Armor Plate from Shield/Brute, Adrenaline from Grenadier)
      if ((e.faction === 'merc' && e.mercKind === 'shield') || (e.faction === 'zombie' && e.zombieKind === 'brute')) {
        this.spawnCombatDrop('armor', e.x, e.y, e.z);
      } else if (e.faction === 'merc' && e.mercKind === 'grenadier') {
        this.spawnCombatDrop('adrenaline', e.x, e.y, e.z);
      }
      return true;
    }
    return false;
  }

  // ===========================================================================
  // ENCOUNTERS, DUAL-FACTION AI (SOUND-DRAWN ZOMBIES + COVER-USING MERCS) & HELI
  // ===========================================================================

  private countLiveRoofEnemies(): number {
    let n = 0;
    for (const e of this.enemies) {
      if (e.onRoof && e.state !== 'dead') n++;
    }
    return n;
  }

  private updateEncountersAndStages(dt: number, elapsed: number): void {
    if (this.stage === 'street_assault') {
      const distFromStart = Math.hypot(this.px - SPAWN_X, this.pz - SPAWN_Z);
      for (const enc of ENCOUNTERS) {
        if (this.spawnedEncounters.has(enc.id)) continue;
        const distToEnc = Math.hypot(this.px - enc.cx, this.pz - enc.cz);
        if (distFromStart >= enc.triggerDistFromStart || distToEnc < 86) {
          this.spawnEncounter(enc);
        }
      }
      // Spawn elevated Sky Coaster shadow roadblocks when player ascends onto the crystal highway
      if (this.onSkyway || this.py > 6) {
        for (const rb of SKYWAY_ROADBLOCKS) {
          if (this.spawnedEncounters.has(rb.id)) continue;
          if (Math.hypot(this.px - rb.cx, this.pz - rb.cz) < 95) {
            this.spawnedEncounters.add(rb.id);
            this.pushCallout(rb.label, 'danger', 4.0);
            for (const u of rb.units) {
              this.spawnEnemy('merc', u.kind, rb.cx + u.dx, rb.cz + u.dz, 'skyway', rb.cy);
            }
          }
        }
      }
    }

    // Stage 3: Helipad Hold + Fixed Wave Count + Clear-to-Land Gate!
    if (this.stage === 'helipad_hold') {
      this.heliHoldSec = Math.max(0, this.heliHoldSec - dt);
      const t = 1 - this.heliHoldSec / HELI_HOLD_SEC;
      const roofAlive = this.countLiveRoofEnemies();
      const allCleared = this.roofWavesRemaining <= 0 && roofAlive === 0;

      // Spawn fixed reinforcement waves spaced evenly while heli approaches (never infinite!)
      this.roofWaveTimer -= dt;
      if (this.roofWavesRemaining > 0 && (this.roofWaveTimer <= 0 || this.heliHoldSec <= 3.5)) {
        this.roofWavesRemaining--;
        this.roofWaveTimer = this.difficulty === 'beast' ? 6.2 : 8.4;
        let bestSw = ROOFTOP_STAIRWELLS[0];
        let bestDist = -1;
        for (const sw of ROOFTOP_STAIRWELLS) {
          const d = Math.hypot(sw.x - this.px, sw.z - this.pz);
          if (d > bestDist) {
            bestDist = d;
            bestSw = sw;
          }
        }
        const ox = bestSw.x < -124 ? 2.4 : -2.4;
        const oz = bestSw.z < -120 ? 1.8 : -1.8;
        this.spawnEnemy('merc', 'assault', bestSw.x, bestSw.z, 'roof');
        if (this.difficulty !== 'kindergarten') {
          const secondKind: MercArchetype =
            this.roofWavesRemaining === 0
              ? 'grenadier'
              : Math.random() < 0.45
                ? 'shield'
                : 'sniper';
          this.spawnEnemy('merc', secondKind, bestSw.x + ox, bestSw.z + oz, 'roof');
        }
        if (this.difficulty === 'college' || this.difficulty === 'beast') {
          this.spawnEnemy('merc', 'assault', bestSw.x + ox * 0.5, bestSw.z - oz * 0.8, 'roof');
        }
        this.pushCallout(`⚠️ 暗影增援正从${bestSw.label}突破天台！（剩余波次：${this.roofWavesRemaining}）`, 'danger', 3.4);
      }

      // Approach spiral to 14.5m hover altitude above helipad -> only descends onto pad once roof is 100% CLEAR!
      const readyToLand = allCleared && (this.heliHoldSec <= 0 || this.heliHoldSec <= 5.5);
      if (readyToLand) {
        this.heliLandingT = Math.min(1, this.heliLandingT + dt / 2.2);
        const smooth = 1 - Math.pow(1 - this.heliLandingT, 3);
        const hy = THREE.MathUtils.lerp(TOWER_LIFT.helipadY + 14.5, TOWER_LIFT.helipadY + 0.05, smooth);
        this.heli.group.position.set(TOWER_LIFT.helipadX, hy, TOWER_LIFT.helipadZ);
        this.heli.group.rotation.y = Math.atan2(SPAWN_X - TOWER_LIFT.helipadX, SPAWN_Z - TOWER_LIFT.helipadZ);
        this.audio.setHeliRotor(true, Math.max(8, hy - this.py));
        if (this.heliLandingT >= 1) {
          this.stage = 'boarding';
          this.heli.group.position.set(TOWER_LIFT.helipadX, TOWER_LIFT.helipadY + 0.05, TOWER_LIFT.helipadZ);
          this.pushCallout('✅ 天台已净空！救援直升机安全着陆，冲向停机坪登机返航！', 'gold', 6.0);
          this.audio.playUiConfirm(1040);
        }
      } else if (this.heliHoldSec <= 0) {
        // Hover dynamically 14.5m above the helipad waiting for player to clear all remaining rooftop enemies!
        const hx = TOWER_LIFT.helipadX + Math.cos(elapsed * 0.85) * 4.5;
        const hz = TOWER_LIFT.helipadZ + Math.sin(elapsed * 0.85) * 4.5;
        const hy = TOWER_LIFT.helipadY + 14.5 + Math.sin(elapsed * 2.4) * 0.45;
        this.heli.group.position.set(hx, hy, hz);
        this.heli.group.rotation.y = Math.atan2(TOWER_LIFT.helipadX - hx, TOWER_LIFT.helipadZ - hz) + 0.6;
        this.audio.setHeliRotor(true, 18);
        if (!this.announcedClearToLand) {
          this.announcedClearToLand = true;
          this.pushCallout(
            `🚁 救援直升机悬停待命！天台仍有 ${roofAlive} 名残敌，必须全部清理干净才能降落！`,
            'danger',
            5.5,
          );
          this.audio.playUiConfirm(760);
        }
      } else {
        const angle = (1 - t) * Math.PI * 1.45 + 0.4;
        const rad = (1 - t) * (1 - t) * 145;
        const hx = TOWER_LIFT.helipadX + Math.cos(angle) * rad;
        const hz = TOWER_LIFT.helipadZ + Math.sin(angle) * rad;
        const hy = TOWER_LIFT.helipadY + 14.5 + (1 - t) * (1 - t) * 52 + Math.sin(elapsed * 2.2) * 0.35 * (1 - t);
        this.heli.group.position.set(hx, hy, hz);
        this.heli.group.rotation.y = Math.atan2(TOWER_LIFT.helipadX - hx, TOWER_LIFT.helipadZ - hz) + t * 0.8;
        const distToHeli = Math.hypot(hx - this.px, hy - this.py, hz - this.pz);
        this.audio.setHeliRotor(true, distToHeli);
      }
    } else if (this.stage === 'boarding') {
      this.audio.setHeliRotor(true, 10);
      const distPad = Math.hypot(this.px - TOWER_LIFT.helipadX, this.pz - TOWER_LIFT.helipadZ);
      if (distPad <= 6.8) {
        this.beginScenicVictoryFlight();
      }
    }
  }

  private beginScenicVictoryFlight(): void {
    const diff = getBreakoutDifficulty(this.difficulty);
    const timeBonus = Math.round(this.timeRemaining * 16);
    this.score = Math.round((this.score + 1200 + timeBonus) * diff.scoreMul);
    this.stage = 'scenic_flight';
    this.scenicFlightT = 0;
    this.scenicYawOff = 0.55;
    this.scenicPitchOff = -0.32;
    this.triggerHeld = false;
    this.ads = false;
    this.adsMouse = false;
    this.adsKey = false;
    this.damageFlash = 0;
    this.damageDirDeg = null;
    this.screenShake = 0;
    this.viewmodel.setScopeHidden(true);
    this.opts.camera.fov = 76;
    this.opts.camera.far = 760;
    this.opts.camera.updateProjectionMatrix();
    this.opts.earthGroup.visible = true;
    // Restore all 8 blocks & full-detail trees for panoramic victory sightseeing!
    this.opts.onUpdateWorldLod?.(this.px, this.pz, 0, -1, true);
    this.audio.playUiConfirm(1220);
    this.pushCallout(
      `🚁 已登机撤离成功（${diff.badge} · ×${diff.scoreMul} 积分已锁定）！正高空巡游飞回起点，自由转动视角俯瞰全城 · 按 [Space] 跳过`,
      'gold',
      8.0,
    );
    this.emitHud();
  }

  private updateScenicFlight(dt: number, elapsed: number): void {
    this.scenicFlightT = Math.min(1, this.scenicFlightT + dt / SCENIC_FLIGHT_SEC);
    // Smooth ease-in takeoff & gentle arrival deceleration over B9 SE starting point
    const u = this.scenicFlightT;
    const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    const pos = SCENIC_FLIGHT_CURVE.getPointAt(eased);
    const lookAhead = SCENIC_FLIGHT_CURVE.getPointAt(Math.min(1, eased + 0.025));
    const heading = Math.atan2(lookAhead.x - pos.x, lookAhead.z - pos.z);

    this.heli.group.position.copy(pos);
    this.heli.group.position.y += Math.sin(elapsed * 2.1) * 0.28;
    this.heli.group.rotation.order = 'YXZ';
    this.heli.group.rotation.y = heading;
    // Natural forward pitch tilt during cruise + gentle scenic banking over Center Plaza
    const cruiseAmt = Math.sin(u * Math.PI);
    this.heli.group.rotation.x = 0.085 * cruiseAmt;
    this.heli.group.rotation.z = Math.sin(u * Math.PI * 2) * 0.09 * cruiseAmt;
    this.heli.group.updateMatrixWorld(true);

    // First-person seated in open right-side rescue cabin doorway with free wide mouse sightseeing!
    const cabinLocal = this.tmpV1.set(1.22, 1.48, 0.35);
    cabinLocal.applyMatrix4(this.heli.group.matrixWorld);
    const vib = Math.sin(elapsed * 34) * 0.012;
    this.px = cabinLocal.x;
    this.py = cabinLocal.y;
    this.pz = cabinLocal.z;
    this.opts.camera.position.set(cabinLocal.x, cabinLocal.y + vib, cabinLocal.z);
    this.opts.camera.rotation.order = 'YXZ';
    const baseCamYaw = heading - Math.PI * 0.5; // naturally faces out the open right doorway toward the city below
    this.opts.camera.rotation.set(this.scenicPitchOff, baseCamYaw + this.scenicYawOff, this.heli.group.rotation.z * 0.35);
    this.opts.camera.updateMatrixWorld();

    this.audio.setHeliRotor(true, 6);
    if (this.scenicFlightT >= 1) {
      this.finishMatch(true, null);
    }
  }

  private spawnEncounter(enc: EncounterDef): void {
    const diff = getBreakoutDifficulty(this.difficulty);
    this.spawnedEncounters.add(enc.id);
    if (enc.id > 1) this.pushCallout(enc.label, enc.id === 4 ? 'danger' : 'info', 4.2);
    for (const u of enc.units) {
      // Kindergarten tones down heavy shields/snipers in early zones while keeping Grenadiers present across all tiers!
      if (this.difficulty === 'kindergarten' && (u.kind === 'shield' || u.kind === 'sniper') && enc.id <= 3) {
        this.spawnEnemy('merc', 'assault', enc.cx + u.dx, enc.cz + u.dz, 'ground');
        continue;
      }
      this.spawnEnemy(u.faction, u.kind, enc.cx + u.dx, enc.cz + u.dz, 'ground');
    }
    // Higher difficulty tiers add tactical reinforcements to each encounter
    for (let i = 0; i < diff.extraEncounterUnits; i++) {
      const ang = (i + enc.id) * 2.1;
      const ox = Math.cos(ang) * 11;
      const oz = Math.sin(ang) * 11;
      if (i % 2 === 0) {
        const elite: MercArchetype =
          this.difficulty === 'beast' ? 'grenadier' : this.difficulty === 'college' ? 'sniper' : 'assault';
        this.spawnEnemy('merc', elite, enc.cx + ox, enc.cz + oz, 'ground');
      } else {
        this.spawnEnemy('zombie', this.difficulty === 'beast' ? 'boomer' : 'runner', enc.cx - ox, enc.cz - oz, 'ground');
      }
    }
  }

  private spawnEnemy(
    faction: 'zombie' | 'merc',
    kind: string,
    rawX: number,
    rawZ: number,
    elevation: 'ground' | 'roof' | 'skyway',
    skywayY = 12,
  ): void {
    if (this.enemies.filter((e) => e.state !== 'dead').length >= MAX_ACTIVE_ENEMIES) return;
    const diff = getBreakoutDifficulty(this.difficulty);
    const onRoof = elevation === 'roof';
    const onSkyway = elevation === 'skyway';
    let x = rawX;
    let z = rawZ;
    let y = onRoof ? TOWER_LIFT.roofY : onSkyway ? skywayY : getDioramaGroundY(x, z);

    // Ensure ground units never pop point-blank in the player's face (<18m) or inside solid obstacles
    if (elevation === 'ground') {
      const dp = Math.hypot(x - this.px, z - this.pz);
      if (dp < 18 && dp > 0.01) {
        x = this.px + ((x - this.px) / dp) * 20;
        z = this.pz + ((z - this.pz) / dp) * 20;
      }
      const spawned = resolveDioramaSolidCollisions(x, z, 0.8);
      x = spawned.x;
      z = spawned.z;
      y = getDioramaGroundY(x, z);
    } else if (onRoof) {
      x = THREE.MathUtils.clamp(x, TOWER_LIFT.roofMinX + 0.8, TOWER_LIFT.roofMaxX - 0.8);
      z = THREE.MathUtils.clamp(z, TOWER_LIFT.roofMinZ + 0.8, TOWER_LIFT.roofMaxZ - 1.4);
      y = this.opts.towerLift.getRoofWalkHeight(x, z) ?? TOWER_LIFT.roofY;
    } else {
      const hit = sampleWalkableCoasterDeck(x, skywayY, z);
      if (hit) {
        x = hit.centerX;
        z = hit.centerZ;
        y = hit.deckY;
      }
    }

    let zombieRig: AncientZombieRig | undefined;
    let mercRig: MercRig | undefined;
    let hp = 100;
    let speed = 4.2;
    let radius = 0.45;
    let height = 1.75;
    let headY = 1.56;
    let headRadius = 0.24;

    if (faction === 'zombie') {
      const zKind = kind as 'runner' | 'brute' | 'boomer';
      const arch = zKind === 'brute' ? 'general' : zKind === 'boomer' ? 'priest' : 'ghoul';
      zombieRig = this.zombieAssets.createRig(arch, this.nextEnemyId * 37);
      zombieRig.root.position.set(x, y, z);
      if (zKind === 'boomer') {
        zombieRig.eyeMat.color.set('#84cc16');
        zombieRig.eyeMat.emissive.set('#84cc16');
        zombieRig.eyeMat.emissiveIntensity = 3.2;
      }
      this.root.add(zombieRig.root);
      hp = Math.round((zKind === 'brute' ? 210 : zKind === 'boomer' ? 115 : 85) * diff.hpMul);
      speed = (zKind === 'runner' ? 5.9 : zKind === 'boomer' ? 4.3 : 3.6) * diff.speedMul;
      radius = zKind === 'brute' ? 0.38 : 0.30;
      height = zombieRig.headHeight + 0.24;
      headY = zombieRig.headHeight;
      headRadius = zKind === 'brute' ? 0.24 : 0.20;
    } else {
      const mKind = kind as MercArchetype;
      mercRig = this.mercAssets.createMercRig(mKind);
      mercRig.root.position.set(x, y, z);
      this.root.add(mercRig.root);
      if (mercRig.laserLine) this.root.add(mercRig.laserLine);
      if (mercRig.laserDot) this.root.add(mercRig.laserDot);
      const baseHp = mKind === 'shield' ? 185 : mKind === 'grenadier' ? 145 : mKind === 'sniper' ? 95 : 120;
      const baseSpd = mKind === 'shield' ? 2.8 : mKind === 'grenadier' ? 3.5 : mKind === 'sniper' ? 3.2 : 4.2;
      hp = Math.round(baseHp * diff.hpMul);
      speed = baseSpd * diff.speedMul;
      radius = mKind === 'shield' ? 0.32 : 0.28;
      height = 1.84;
      headY = 1.64;
      headRadius = 0.19;
    }

    // Pick nearest street cover for Tactical Mercs
    let coverX: number | null = null;
    let coverZ: number | null = null;
    if (faction === 'merc' && elevation === 'ground') {
      let bestD = 26;
      for (const c of STREET_COVERS) {
        const d = Math.hypot(c.x - x, c.z - z);
        if (d < bestD) {
          bestD = d;
          coverX = c.x;
          coverZ = c.z;
        }
      }
    }

    this.enemies.push({
      id: this.nextEnemyId++,
      faction,
      zombieKind: faction === 'zombie' ? (kind as 'runner' | 'brute' | 'boomer') : undefined,
      mercKind: faction === 'merc' ? (kind as MercArchetype) : undefined,
      zombieRig,
      mercRig,
      x,
      y,
      z,
      vx: 0,
      vz: 0,
      yaw: Math.atan2(this.px - x, this.pz - z),
      hp,
      maxHp: hp,
      speed,
      radius,
      height,
      headY,
      headRadius,
      state: (onRoof && this.stage === 'helipad_hold') || onSkyway ? 'combat' : 'patrol',
      alertPos: new THREE.Vector3(this.px, this.py, this.pz),
      attackCd: 0.7 + Math.random() * 0.8,
      burstLeft: 0,
      burstTimer: 0,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      strafeTimer: 1.5 + Math.random() * 2,
      hitFlash: 0,
      flinchTimer: 0,
      flinchPitch: 0,
      flinchRoll: 0,
      staggerTimer: 0,
      muzzleTimer: 0,
      deathAge: 0,
      deathRoll: 0,
      corpseSettled: false,
      bloodPoolIdx: -1,
      bloodYaw: 0,
      crippled: false,
      helmetPopped: false,
      backpackDetonated: false,
      grenadeCd: 2.2 + Math.random() * 2.0,
      lastFiredSec: -99,
      animPhase: Math.random() * Math.PI * 2,
      onRoof,
      onSkyway,
      coverX,
      coverZ,
      coverCrouch: 0,
      peekPhase: 'peek',
      peekTimer: 1.4 + Math.random() * 1.2,
      suppressedTimer: 0,
      sniperLockTimer: 0,
      sniperWarned: false,
    });
  }

  private alertZombiesBySound(sx: number, sz: number, radiusM: number): void {
    let playedGroan = false;
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.faction !== 'zombie') continue;
      const d = Math.hypot(e.x - sx, e.z - sz);
      if (d <= radiusM) {
        e.state = 'combat';
        e.alertPos.set(sx, this.py, sz);
        if (!playedGroan && d < 42) {
          playedGroan = true;
          this.audio.playZombieAlert(new THREE.Vector3(e.x, e.y + 1.4, e.z), e.zombieKind === 'brute');
        }
      }
    }
  }

  private hasLineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.5) return true;
    this.tmpV1.set(ax, ay, az);
    this.tmpDir.set(dx / dist, dy / dist, dz / dist);
    this.tmpRay.set(this.tmpV1, this.tmpDir);
    const hit = this.bvh.raycastFirst(this.tmpRay, THREE.DoubleSide, 0.25, dist - 0.35);
    return hit === null;
  }

  private updateEnemies(dt: number, elapsed: number): void {
    const playerEyeY = this.py + this.eyeY;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];

      // Persistent battlefield corpse: smooth 0.45s fall, then 0-CPU rest + 85m distance cull
      if (e.state === 'dead') {
        const rigRoot = e.zombieRig?.root ?? e.mercRig?.root;
        const distSq = (e.x - this.px) * (e.x - this.px) + (e.z - this.pz) * (e.z - this.pz);
        const vis = distSq < CORPSE_VISIBLE_RANGE_M * CORPSE_VISIBLE_RANGE_M;
        if (!e.corpseSettled) {
          e.deathAge += dt;
          const fall = THREE.MathUtils.clamp(e.deathAge / 0.42, 0, 1);
          const ease = 1 - (1 - fall) * (1 - fall);
          if (rigRoot) {
            rigRoot.rotation.x = -ease * Math.PI * 0.48;
            rigRoot.rotation.z = ease * e.deathRoll;
            rigRoot.position.y = e.y + (1 - ease) * 0.12 + 0.1;
          }
          if (e.bloodPoolIdx >= 0) {
            this.fxDummy.position.set(e.x, e.y + 0.035, e.z);
            this.fxDummy.rotation.set(0, e.bloodYaw, 0);
            this.fxDummy.scale.setScalar(vis ? 0.25 + ease * 0.85 : 0);
            this.fxDummy.updateMatrix();
            this.imBloodPools.setMatrixAt(e.bloodPoolIdx, this.fxDummy.matrix);
            this.imBloodPools.instanceMatrix.needsUpdate = true;
          }
          if (fall >= 1) e.corpseSettled = true;
        }
        // Distance cull distant settled corpses so GPU Draw Calls stay tiny even with 36 bodies on map
        if (rigRoot && rigRoot.visible !== vis) {
          rigRoot.visible = vis;
          if (e.bloodPoolIdx >= 0) {
            if (vis) {
              this.fxDummy.position.set(e.x, e.y + 0.035, e.z);
              this.fxDummy.rotation.set(0, e.bloodYaw, 0);
              this.fxDummy.scale.setScalar(1.1);
              this.fxDummy.updateMatrix();
              this.imBloodPools.setMatrixAt(e.bloodPoolIdx, this.fxDummy.matrix);
            } else {
              this.imBloodPools.setMatrixAt(e.bloodPoolIdx, this.fxZeroMat);
            }
            this.imBloodPools.instanceMatrix.needsUpdate = true;
          }
        }
        continue;
      }

      // Hit flash decay
      if (e.hitFlash > 0) {
        e.hitFlash = Math.max(0, e.hitFlash - dt);
        const mats = e.zombieRig?.hitMats ?? e.mercRig?.hitMats ?? [];
        const bases = e.zombieRig?.baseEmissiveColors ?? e.mercRig?.baseEmissive ?? [];
        for (let m = 0; m < mats.length; m++) {
          if (e.hitFlash > 0) mats[m].emissive.setHex(0xffffff);
          else mats[m].emissive.setHex(bases[m] ?? 0);
        }
      }

      if (e.staggerTimer > 0) {
        e.staggerTimer -= dt;
        e.vx *= Math.max(0, 1 - dt * 6);
        e.vz *= Math.max(0, 1 - dt * 6);
        e.x += e.vx * dt;
        e.z += e.vz * dt;
        this.syncEnemyVisual(e, dt, 0, 0, Math.hypot(this.px - e.x, this.pz - e.z));
        continue;
      }

      const dPlayer = Math.hypot(this.px - e.x, this.pz - e.z);
      // During elevator ride: ground mercs can only engage at angled panoramic glass range (never shooting straight up through steel lift floor!),
      // and rooftop garrison stays patrolling the far side until the player reaches the rooftop!
      const sameHeightBand = e.onRoof
        ? this.stage === 'helipad_hold' || this.stage === 'boarding'
        : Math.abs(this.py - e.y) < 10 || (this.stage === 'lift_ride' && e.faction === 'merc' && dPlayer > 9 && this.py < 22);
      const playerVisible =
        dPlayer < (e.mercKind === 'sniper' ? 110 : 72) &&
        sameHeightBand &&
        this.hasLineOfSight(e.x, e.y + 1.5, e.z, this.px, playerEyeY, this.pz);

      if (playerVisible) {
        e.state = 'combat';
        e.alertPos.set(this.px, this.py, this.pz);
      }

      // Three-way chaos: zombies chase screaming Car Alarm first, or maul nearby Shadow Mercs!
      let targetX = this.px;
      let targetY = this.py;
      let targetZ = this.pz;
      let targetEnemy: EnemyUnit | null = null;
      if (e.faction === 'zombie' && !e.onRoof) {
        if (this.carAlarm && Math.hypot(this.carAlarm.x - e.x, this.carAlarm.z - e.z) < 68 && dPlayer > 6.5) {
          targetX = this.carAlarm.x;
          targetY = this.carAlarm.y;
          targetZ = this.carAlarm.z;
          e.state = 'combat';
        }
        let bestD = Math.min(dPlayer * 0.78, 26);
        for (const other of this.enemies) {
          if (other.state === 'dead' || other.faction !== 'merc' || other.onRoof) continue;
          const dm = Math.hypot(other.x - e.x, other.z - e.z);
          if (dm < bestD) {
            bestD = dm;
            targetEnemy = other;
            targetX = other.x;
            targetY = other.y;
            targetZ = other.z;
          }
        }
      }

      if (e.state === 'patrol') {
        e.animPhase += dt * 2.2;
        this.syncEnemyVisual(e, dt, 0, 0, dPlayer);
        continue;
      }

      const prevX = e.x;
      const prevZ = e.z;
      const dx = targetX - e.x;
      const dz = targetZ - e.z;
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      e.yaw = Math.atan2(dx, dz);

      if (e.faction === 'zombie') {
        // Sprinting melee pursuit
        if (dist > 1.45) {
          e.x += (dx / dist) * e.speed * dt;
          e.z += (dz / dist) * e.speed * dt;
        }
        e.attackCd -= dt;
        if (dist <= 1.95 && Math.abs(targetY - e.y) < 2.2 && e.attackCd <= 0) {
          e.attackCd = e.zombieKind === 'brute' ? 1.5 : 1.15;
          if (targetEnemy) {
            this.damageEnemy(targetEnemy, 28, false, new THREE.Vector3(targetEnemy.x, targetEnemy.y + 1.1, targetEnemy.z));
          } else {
            const zDmg = Math.round((e.zombieKind === 'brute' ? 13 : 7) * getBreakoutDifficulty(this.difficulty).dmgMul);
            this.damagePlayer(zDmg, e.x, e.z);
          }
        }
      } else {
        // Tactical Shadow Mercenary (Cover-Peek crouch/lean + suppression + sniper 0.85s laser charge + live rounds!)
        const diff = getBreakoutDifficulty(this.difficulty);
        const desiredDist = e.mercKind === 'sniper' ? 42 : e.mercKind === 'grenadier' ? 28 : e.mercKind === 'shield' ? 12 : 24;
        e.suppressedTimer = Math.max(0, e.suppressedTimer - dt);
        e.strafeTimer -= dt;
        if (e.strafeTimer <= 0) {
          e.strafeDir *= -1;
          e.strafeTimer = 1.6 + Math.random() * 1.8;
        }

        // Cover-Peek Tactical State Machine (assault & grenadier crouch behind street cover, peek to burst, duck under suppression!)
        const canUseCover =
          !e.onRoof && !e.onSkyway && (e.mercKind === 'assault' || e.mercKind === 'grenadier') && e.coverX !== null && e.coverZ !== null;
        const distToCover = canUseCover ? Math.hypot(e.coverX! - e.x, e.coverZ! - e.z) : 999;
        let inCoverDuck = false;
        if (canUseCover && distToCover < 3.6 && dist < 52 && dist > 11) {
          e.peekTimer -= dt;
          if (e.suppressedTimer > 0 && e.peekPhase === 'peek') {
            e.peekPhase = 'crouch';
            e.peekTimer = 1.1 + Math.random() * 0.8;
            e.burstLeft = 0;
          } else if (e.peekTimer <= 0) {
            if (e.peekPhase === 'crouch') {
              e.peekPhase = 'peek';
              e.peekTimer = 1.65 + Math.random() * 0.9;
            } else {
              e.peekPhase = 'crouch';
              e.peekTimer = 1.15 + Math.random() * 0.85;
              e.burstLeft = 0;
            }
          }
          inCoverDuck = e.peekPhase === 'crouch';
        } else {
          e.peekPhase = 'peek';
        }
        const targetCrouch = inCoverDuck ? 1 : 0;
        e.coverCrouch += (targetCrouch - e.coverCrouch) * Math.min(1, dt * 10);

        let mx = 0;
        let mz = 0;
        if (inCoverDuck && e.coverX !== null && e.coverZ !== null) {
          // Hug cover spot while crouched
          const cdx = e.coverX - e.x;
          const cdz = e.coverZ - e.z;
          const cd = Math.hypot(cdx, cdz);
          if (cd > 0.6) {
            mx = (cdx / cd) * e.speed * 0.72;
            mz = (cdz / cd) * e.speed * 0.72;
          }
        } else if (!playerVisible && e.coverX !== null && e.coverZ !== null && distToCover > 2.2) {
          const cdx = e.coverX - e.x;
          const cdz = e.coverZ - e.z;
          mx = (cdx / distToCover) * e.speed;
          mz = (cdz / distToCover) * e.speed;
        } else if (dist > desiredDist + 4) {
          mx = (dx / dist) * e.speed;
          mz = (dz / dist) * e.speed;
        } else if (dist < desiredDist - 5 && e.mercKind !== 'shield') {
          mx = -(dx / dist) * e.speed * 0.7;
          mz = -(dz / dist) * e.speed * 0.7;
        } else {
          // Tactical lateral strafe / cover peek sidestep
          mx = -(dz / dist) * e.strafeDir * e.speed * 0.55;
          mz = (dx / dist) * e.strafeDir * e.speed * 0.55;
        }
        e.x += mx * dt;
        e.z += mz * dt;

        // Sniper crimson laser warning beam: 0.85s lock-on telegraph + final 0.25s strobe & chirp before live 175 m/s round!
        const sniperLockDur = 0.85;
        if (e.mercKind === 'sniper' && playerVisible && e.attackCd <= 0) {
          e.sniperLockTimer += dt;
          if (e.sniperLockTimer >= sniperLockDur - 0.25 && !e.sniperWarned) {
            e.sniperWarned = true;
            this.audio.playSniperLockWarn();
          }
          if (e.sniperLockTimer >= sniperLockDur) {
            e.sniperLockTimer = 0;
            e.sniperWarned = false;
            e.attackCd = (2.75 + Math.random() * 0.9) * diff.mercFireIntervalMul;
            this.fireEnemyShot(e, true);
          }
        } else {
          e.sniperLockTimer = Math.max(0, e.sniperLockTimer - dt * 2.5);
          if (e.sniperLockTimer <= 0.1) e.sniperWarned = false;
        }

        if (e.mercRig?.laserLine) {
          if (playerVisible && e.mercKind === 'sniper') {
            const strobing = e.sniperLockTimer >= sniperLockDur - 0.25;
            const strobeOn = !strobing || Math.floor(elapsed * 32) % 2 === 0;
            e.mercRig.laserLine.visible = strobeOn;
            const posAttr = e.mercRig.laserLine.geometry.attributes.position as THREE.BufferAttribute;
            posAttr.setXYZ(0, e.x, e.y + 1.42, e.z);
            posAttr.setXYZ(1, this.px, playerEyeY - 0.14, this.pz);
            posAttr.needsUpdate = true;
            if (e.mercRig.laserDot) {
              e.mercRig.laserDot.visible = strobeOn;
              e.mercRig.laserDot.scale.setScalar(strobing ? 0.58 : 0.34);
              e.mercRig.laserDot.position.set(
                THREE.MathUtils.lerp(e.x, this.px, 0.94),
                THREE.MathUtils.lerp(e.y + 1.42, playerEyeY - 0.14, 0.94),
                THREE.MathUtils.lerp(e.z, this.pz, 0.94),
              );
            }
          } else {
            e.mercRig.laserLine.visible = false;
            if (e.mercRig.laserDot) e.mercRig.laserDot.visible = false;
          }
        }

        // Enemy ranged fire + Shadow Grenadier bouncing Rapier frag lob!
        if (e.muzzleTimer > 0) {
          e.muzzleTimer -= dt;
          if (e.mercRig && e.muzzleTimer <= 0) e.mercRig.muzzleFlash.visible = false;
        }
        if (e.mercKind === 'grenadier' && !inCoverDuck) {
          e.grenadeCd -= dt;
          if (
            e.grenadeCd <= 0 &&
            dist > 9 &&
            dist < 44 &&
            (playerVisible || (dist < 26 && Math.abs(this.py - e.y) < 8))
          ) {
            e.grenadeCd = (5.6 + Math.random() * 1.8) * diff.mercFireIntervalMul;
            this.lobEnemyGrenade(e);
          }
        }
        e.attackCd -= dt;
        if (playerVisible && !inCoverDuck && e.mercKind !== 'sniper' && e.attackCd <= 0) {
          e.burstLeft = e.mercKind === 'grenadier' ? 2 : diff.mercBurstSize;
          e.burstTimer = 0;
          e.attackCd = (1.85 + Math.random() * 0.95) * diff.mercFireIntervalMul;
        }
        if (e.burstLeft > 0) {
          e.burstTimer -= dt;
          if (e.burstTimer <= 0) {
            e.burstLeft--;
            e.burstTimer = 0.14;
            if (playerVisible && !inCoverDuck) this.fireEnemyShot(e, false);
          }
        }
      }

      // Keep enemy out of solid buildings/vehicles/cover crates & clamp rooftop / skyway defenders to their deck
      if (e.onRoof) {
        e.x = THREE.MathUtils.clamp(e.x, TOWER_LIFT.roofMinX + e.radius, TOWER_LIFT.roofMaxX - e.radius);
        e.z = THREE.MathUtils.clamp(e.z, TOWER_LIFT.roofMinZ + e.radius, TOWER_LIFT.roofMaxZ - 1.1);
        for (const c of ROOFTOP_CRATES) {
          const cx = THREE.MathUtils.clamp(e.x, c.x - c.hw, c.x + c.hw);
          const cz = THREE.MathUtils.clamp(e.z, c.z - c.hd, c.z + c.hd);
          const bx = e.x - cx;
          const bz = e.z - cz;
          const d2 = bx * bx + bz * bz;
          if (d2 < e.radius * e.radius && d2 > 1e-6) {
            const d = Math.sqrt(d2);
            e.x += (bx / d) * (e.radius - d);
            e.z += (bz / d) * (e.radius - d);
          }
        }
        e.y = this.opts.towerLift.getRoofWalkHeight(e.x, e.z) ?? TOWER_LIFT.roofY;
      } else if (e.onSkyway) {
        const hit = sampleWalkableCoasterDeck(e.x, e.y, e.z);
        if (hit) {
          const maxLat = hit.halfW - e.radius;
          if (Math.abs(hit.lateral) > maxLat) {
            const delta = Math.sign(hit.lateral) * maxLat - hit.lateral;
            e.x += hit.rx * delta;
            e.z += hit.rz * delta;
          }
          e.y = hit.deckY;
        } else {
          e.x = prevX;
          e.z = prevZ;
        }
      } else {
        e.x = THREE.MathUtils.clamp(e.x, -DIORAMA_WALKABLE_HALF_M, DIORAMA_WALKABLE_HALF_M);
        e.z = THREE.MathUtils.clamp(e.z, -DIORAMA_WALKABLE_HALF_M, DIORAMA_WALKABLE_HALF_M);
        const pushed = resolveDioramaSolidCollisions(e.x, e.z, e.radius);
        e.x = pushed.x;
        e.z = pushed.z;
        e.y = getDioramaGroundY(e.x, e.z);
      }

      // Compute true ground displacement decomposed into forward & strafe velocities (zero ice-skating!)
      const actualVx = (e.x - prevX) / Math.max(0.001, dt);
      const actualVz = (e.z - prevZ) / Math.max(0.001, dt);
      const fwdX = Math.sin(e.yaw);
      const fwdZ = Math.cos(e.yaw);
      const rightX = Math.cos(e.yaw);
      const rightZ = -Math.sin(e.yaw);
      const fwdSpd = actualVx * fwdX + actualVz * fwdZ;
      const strafeSpd = actualVx * rightX + actualVz * rightZ;

      void elapsed;
      this.syncEnemyVisual(e, dt, fwdSpd, strafeSpd, dPlayer);
    }
  }

  private enforceCorpseBudget(): void {
    let deadCount = 0;
    for (const u of this.enemies) if (u.state === 'dead') deadCount++;
    if (deadCount <= MAX_PERSISTENT_CORPSES) return;
    // Recycle oldest settled corpse farthest behind the player
    let oldestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < this.enemies.length; i++) {
      const u = this.enemies[i];
      if (u.state !== 'dead') continue;
      const d = Math.hypot(u.x - this.px, u.z - this.pz);
      const score = d + u.deathAge * 4;
      if (score > bestScore) {
        bestScore = score;
        oldestIdx = i;
      }
    }
    if (oldestIdx >= 0) {
      const dead = this.enemies[oldestIdx];
      if (dead.zombieRig) {
        this.root.remove(dead.zombieRig.root);
        dead.zombieRig.dispose();
      }
      if (dead.mercRig) {
        this.root.remove(dead.mercRig.root);
        if (dead.mercRig.laserLine) this.root.remove(dead.mercRig.laserLine);
        if (dead.mercRig.laserDot) this.root.remove(dead.mercRig.laserDot);
        dead.mercRig.dispose();
      }
      if (dead.bloodPoolIdx >= 0) {
        this.imBloodPools.setMatrixAt(dead.bloodPoolIdx, this.fxZeroMat);
        this.imBloodPools.instanceMatrix.needsUpdate = true;
      }
      this.enemies.splice(oldestIdx, 1);
    }
  }

  private lobEnemyGrenade(e: EnemyUnit): void {
    e.lastFiredSec = this.elapsedSec;
    const origin = new THREE.Vector3(e.x, e.y + 1.55, e.z);
    const dx = this.px - e.x + (Math.random() - 0.5) * 2.4;
    const dz = this.pz - e.z + (Math.random() - 0.5) * 2.4;
    const dy = this.py + 0.5 - origin.y;
    const flightT = THREE.MathUtils.clamp(Math.hypot(dx, dz) / 17.5, 0.75, 1.65);
    const vel = new THREE.Vector3(dx / flightT, (dy + 0.5 * 18.5 * flightT * flightT) / flightT, dz / flightT);
    this.physics.spawnGrenade(origin, vel, 1.85, true);
    this.audio.playEnemyShot(origin, false);
    this.pushCallout('💣 注意！暗影榴弹兵投出高爆弹跳榴弹，迅速滑铲规避！', 'danger', 2.4);
  }

  /** Launch a real physical dodgeable enemy ballistic projectile (zero RNG hit-rolls!). */
  private fireEnemyShot(e: EnemyUnit, isSniper: boolean): void {
    const diff = getBreakoutDifficulty(this.difficulty);
    e.lastFiredSec = this.elapsedSec;
    const muzzleY = e.y + 1.42 - e.coverCrouch * 0.44;
    const start = new THREE.Vector3(e.x + Math.sin(e.yaw) * 0.35, muzzleY, e.z + Math.cos(e.yaw) * 0.35);
    if (e.mercRig) {
      e.mercRig.muzzleFlash.visible = true;
      e.muzzleTimer = 0.06;
    }
    this.audio.playEnemyShot(start, isSniper);
    // Merc gunfire ALSO draws nearby zombies -> real 3-way chaos!
    this.alertZombiesBySound(e.x, e.z, 34);

    // Physical ballistic round aimed at player's current chest position (with mild difficulty-tuned angular spread)
    const targetY = this.py + this.eyeY - 0.28;
    const dx = this.px - start.x;
    const dy = targetY - start.y;
    const dz = this.pz - start.z;
    const dist = Math.max(0.5, Math.hypot(dx, dy, dz));
    const speed = isSniper ? 175 : 68;
    const grav = isSniper ? 4.2 : 2.2;
    const flightT = dist / speed;
    const aimDir = this.tmpDir.set(dx / dist, (dy + 0.5 * grav * flightT * flightT) / dist, dz / dist).normalize();

    const spreadRad = (isSniper ? 0.011 : 0.036) / Math.max(0.65, diff.accMul);
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * spreadRad;
    const rightX = Math.cos(e.yaw);
    const rightZ = -Math.sin(e.yaw);
    aimDir.x += rightX * Math.cos(ang) * rad;
    aimDir.y += Math.sin(ang) * rad;
    aimDir.z += rightZ * Math.cos(ang) * rad;
    aimDir.normalize();

    const dmg = Math.round((isSniper ? 17 : 7) * diff.dmgMul);
    this.spawnProjectile({
      fromPlayer: false,
      weapon: isSniper ? 'dmr' : 'ar',
      isSniper,
      originX: start.x,
      originY: start.y,
      originZ: start.z,
      muzzleX: start.x,
      muzzleY: start.y,
      muzzleZ: start.z,
      dirX: aimDir.x,
      dirY: aimDir.y,
      dirZ: aimDir.z,
      speed,
      gravity: grav,
      maxRange: isSniper ? 185 : 105,
      baseDmg: dmg,
      headMul: 1,
      falloffStartM: 120,
      falloffEndM: 200,
      minDamageRatio: 1,
      penetrationsLeft: 1,
      srcX: e.x,
      srcZ: e.z,
      isPrimaryPellet: true,
    });
  }

  private applyFallDamage(fallDmg: number, dropH: number): void {
    if (this.phase !== 'playing' || this.stage === 'scenic_flight') return;
    this.timeSinceHit = 0;
    this.damageFlash = Math.min(1, this.damageFlash + 0.62);
    this.screenShake = Math.min(0.85, this.screenShake + 0.45);
    this.audio.playHurt();
    this.hp = Math.max(0, this.hp - fallDmg);
    this.pushCallout(`⚠️ 从 ${dropH.toFixed(1)}m 高处坠落摔伤 -${fallDmg} HP！`, 'danger', 2.8);
    if (this.hp <= 0) {
      this.finishMatch(false, `从 ${dropH.toFixed(1)} 米高空坠落重伤倒地，未能抵达停机坪。`);
    }
  }

  private damagePlayer(rawDmg: number, srcX: number, srcZ: number): void {
    if (this.phase !== 'playing' || this.stage === 'scenic_flight') return;
    this.timeSinceHit = 0;
    this.damageFlash = Math.min(1, this.damageFlash + 0.55);
    this.screenShake = Math.min(0.65, this.screenShake + 0.28);
    this.audio.playHurt();

    // Directional damage indicator angle relative to player camera forward (0°=front, +90°=right, -90°=left)
    const dtx = srcX - this.px;
    const dtz = srcZ - this.pz;
    const fwdDot = dtx * -Math.sin(this.yaw) + dtz * -Math.cos(this.yaw);
    const rightDot = dtx * Math.cos(this.yaw) + dtz * -Math.sin(this.yaw);
    this.damageDirDeg = (Math.atan2(rightDot, fwdDot) * 180) / Math.PI;
    this.damageDirTimer = 1.15;

    let remaining = rawDmg;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, remaining * 0.65);
      this.armor -= absorbed;
      remaining -= absorbed;
    }
    this.hp = Math.max(0, this.hp - remaining);
    if (this.hp <= 0) {
      this.finishMatch(false, '你在街头交火中倒下了，未能赶上顶楼撤离直升机。');
    }
  }

  private syncEnemyVisual(e: EnemyUnit, dt: number, fwdSpd: number, strafeSpd: number, dPlayer: number): void {
    const moveSpeed = Math.hypot(fwdSpd, strafeSpd);
    const moving = moveSpeed > 0.22;
    const farLod = dPlayer > 55;
    e.animPhase += dt * (moving ? 3.2 + moveSpeed * 2.1 : 2.0);
    const s = Math.sin(e.animPhase);
    const c = Math.cos(e.animPhase);
    const amp = THREE.MathUtils.clamp(moveSpeed / 3.4, 0, 1.15);

    // Decay directional anatomical bullet flinch smoothly
    let flinchK = 0;
    if (e.flinchTimer > 0) {
      e.flinchTimer = Math.max(0, e.flinchTimer - dt);
      flinchK = Math.sin(Math.min(1, e.flinchTimer / 0.22) * Math.PI);
    }

    if (e.zombieRig) {
      const r = e.zombieRig;
      r.root.position.set(e.x, e.y, e.z);
      r.root.rotation.y = e.yaw;
      if (farLod) {
        if (moving) {
          r.leftLegPivot.rotation.x = s * 0.75 * amp;
          r.rightLegPivot.rotation.x = -s * 0.75 * amp;
        }
        return;
      }
      if (moving) {
        const stride = s * 0.92 * amp;
        if (e.crippled) {
          // Asymmetric hunched leg-crippled limp!
          r.leftLegPivot.rotation.x = stride * 0.45;
          r.rightLegPivot.rotation.x = -0.35 + Math.max(0, -s) * 0.35;
          r.bodyPivot.rotation.x = 0.48 + e.flinchPitch * flinchK;
          r.bodyPivot.rotation.z = 0.22 + c * 0.16 + e.flinchRoll * flinchK;
        } else {
          r.leftLegPivot.rotation.x = stride;
          r.rightLegPivot.rotation.x = -stride;
          r.bodyPivot.rotation.x = 0.26 * amp + e.flinchPitch * flinchK;
          r.bodyPivot.rotation.z = c * 0.14 * amp + e.flinchRoll * flinchK;
        }
        r.leftArmPivot.rotation.x = -1.25 + s * 0.42 * amp;
        r.rightArmPivot.rotation.x = -1.25 - s * 0.42 * amp;
        r.headPivot.rotation.x = e.flinchPitch * flinchK * 1.15;
        r.headPivot.rotation.z = -c * 0.16 * amp + e.flinchRoll * flinchK * 0.9;
        r.jawPivot.rotation.x = 0.15 + Math.abs(s) * 0.25;
      } else {
        r.leftLegPivot.rotation.x *= 0.85;
        r.rightLegPivot.rotation.x *= 0.85;
        r.bodyPivot.rotation.x = e.flinchPitch * flinchK;
        r.bodyPivot.rotation.z = Math.sin(e.animPhase) * 0.05 + e.flinchRoll * flinchK;
        r.headPivot.rotation.x = e.flinchPitch * flinchK * 1.15;
      }
    } else if (e.mercRig) {
      const r = e.mercRig;
      r.root.position.set(e.x, e.y, e.z);
      r.root.rotation.y = e.yaw;
      r.groundShadow.visible = dPlayer < 52;
      const crouchY = e.coverCrouch * 0.42;
      if (farLod) {
        r.bodyPivot.position.y = 0.86 - crouchY;
        if (moving) {
          r.leftLeg.rotation.x = s * 0.65 * amp;
          r.rightLeg.rotation.x = -s * 0.65 * amp;
        }
        return;
      }
      if (moving) {
        const fwdRatio = fwdSpd / moveSpeed;
        const strafeRatio = strafeSpd / moveSpeed;
        const swingL = s * amp;
        const swingR = -s * amp;
        // Forward/back thigh swing + prominent lateral side-stepping visible head-on!
        r.leftLeg.rotation.x =
          swingL * 0.82 * (0.45 + 0.55 * Math.abs(fwdRatio)) * (fwdRatio < -0.2 ? -1 : 1) - e.coverCrouch * 0.65;
        r.rightLeg.rotation.x =
          swingR * 0.82 * (0.45 + 0.55 * Math.abs(fwdRatio)) * (fwdRatio < -0.2 ? -1 : 1) - e.coverCrouch * 0.65;
        r.leftLeg.rotation.z = -Math.max(0, s) * 0.42 * amp * Math.abs(strafeRatio) - 0.05;
        r.rightLeg.rotation.z = Math.max(0, -s) * 0.42 * amp * Math.abs(strafeRatio) + 0.05;
        // Dynamic knee flexion: bend trailing/lifted leg sharply + deeper bend when ducked behind cover!
        r.leftShin.rotation.x =
          0.18 + Math.max(0, -s * (fwdRatio < -0.2 ? -1 : 1)) * 0.95 * amp + Math.abs(strafeRatio) * Math.max(0, s) * 0.55 + e.coverCrouch * 1.1;
        r.rightShin.rotation.x =
          0.18 + Math.max(0, s * (fwdRatio < -0.2 ? -1 : 1)) * 0.95 * amp + Math.abs(strafeRatio) * Math.max(0, -s) * 0.55 + e.coverCrouch * 1.1;
        // Vertical hip bounce + cover crouch + tactical torso lean + bullet impact flinch!
        r.bodyPivot.position.y = 0.84 + Math.abs(c) * 0.085 * amp - crouchY;
        r.bodyPivot.rotation.x = 0.10 * amp * Math.max(0, fwdRatio) + e.coverCrouch * 0.24 + e.flinchPitch * flinchK;
        r.bodyPivot.rotation.z = -strafeRatio * 0.12 * amp + c * 0.045 * amp + e.flinchRoll * flinchK;
        r.gunPivot.rotation.y = -c * 0.07 * amp;
        r.headPivot.rotation.x = e.flinchPitch * flinchK * 1.2;
        r.headPivot.rotation.y = 0;
      } else {
        // Relaxed alert breathing, cover-crouch stance & anatomical flinch
        r.leftLeg.rotation.x = THREE.MathUtils.lerp(r.leftLeg.rotation.x, -e.coverCrouch * 0.85, Math.min(1, dt * 10));
        r.rightLeg.rotation.x = THREE.MathUtils.lerp(r.rightLeg.rotation.x, -e.coverCrouch * 0.85, Math.min(1, dt * 10));
        r.leftLeg.rotation.z *= 0.82;
        r.rightLeg.rotation.z *= 0.82;
        r.leftShin.rotation.x = 0.12 + e.coverCrouch * 1.35;
        r.rightShin.rotation.x = 0.12 + e.coverCrouch * 1.35;
        r.bodyPivot.position.y = 0.86 + s * 0.015 - crouchY;
        r.bodyPivot.rotation.x = e.coverCrouch * 0.28 + e.flinchPitch * flinchK;
        r.bodyPivot.rotation.z = e.flinchRoll * flinchK;
        r.headPivot.rotation.x = e.flinchPitch * flinchK * 1.2;
        r.headPivot.rotation.y = e.state === 'patrol' ? Math.sin(e.animPhase * 0.65) * 0.35 : 0;
      }
    }
  }

  // ===========================================================================
  // EXPLOSIONS & FULL INSTANCED ZERO-GC FX POOLS (4 DRAW CALLS TOTAL)
  // ===========================================================================

  private detonateBlast(
    x: number,
    y: number,
    z: number,
    radius: number,
    maxDmg: number,
    toxic: boolean,
    fromPhysics = false,
    isEnemyGrenade = false,
  ): void {
    const pos = new THREE.Vector3(x, y, z);
    this.audio.playExplosion(pos);
    this.alertZombiesBySound(x, z, 75);
    if (!fromPhysics) {
      this.physics.applyExplosionImpulse(x, y, z, radius * 1.3, 18);
    }

    const ringMat = new THREE.MeshBasicMaterial({
      color: toxic ? new THREE.Color(1.0, 3.2, 0.5) : new THREE.Color(3.6, 1.5, 0.3),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockRingGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y + 0.15, z);
    this.root.add(ring);
    this.rings.push({ mesh: ring, mat: ringMat, life: 0.45, maxLife: 0.45, maxR: radius });

    this.spawnImpactParticles(pos, toxic ? this.fxToxicColor : this.fxSparkColor, 20, 9.8);
    this.spawnImpactParticles(pos, this.fxDustColor, 14, 6.2);

    // Camera shake if player is close
    const dPlayer = Math.hypot(this.px - x, this.py - y, this.pz - z);
    if (dPlayer < 28) {
      const k = 1 - dPlayer / 28;
      this.screenShake = Math.min(0.85, this.screenShake + k * 0.68);
    }
    if (dPlayer < radius) {
      const basePlayerDmg = isEnemyGrenade
        ? maxDmg * getBreakoutDifficulty(this.difficulty).dmgMul
        : toxic
          ? 18
          : 26;
      const selfDmg = Math.round((1 - dPlayer / radius) * basePlayerDmg);
      if (selfDmg > 2) this.damagePlayer(selfDmg, x, z);
    }

    // Blast all enemies in radius (enemy grenades do reduced friendly splash so they still knock zombies!)
    const enemyScale = isEnemyGrenade ? 0.45 : 1.0;
    for (const e of this.enemies) {
      if (e.state === 'dead') continue;
      const d = Math.hypot(e.x - x, e.y + 0.9 - y, e.z - z);
      if (d < radius) {
        const dmg = Math.round((1 - d / radius) * maxDmg * enemyScale);
        if (dmg > 2) this.damageEnemy(e, dmg, false, new THREE.Vector3(e.x, e.y + 1.0, e.z));
      }
    }
  }

  private placeBulletDecal(point: THREE.Vector3, normal: THREE.Vector3): void {
    const idx = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % 96;
    this.fxDummy.position.copy(point).addScaledVector(normal, 0.018);
    this.fxDummy.scale.setScalar(0.82 + Math.random() * 0.36);
    this.fxDummy.lookAt(point.x + normal.x, point.y + normal.y, point.z + normal.z);
    this.fxDummy.rotateZ(Math.random() * Math.PI * 2);
    this.fxDummy.updateMatrix();
    this.imDecals.setMatrixAt(idx, this.fxDummy.matrix);
    this.imDecals.instanceMatrix.needsUpdate = true;
  }

  private spawnCombatDrop(kind: 'armor' | 'adrenaline', x: number, y: number, z: number): void {
    // Cap concurrent active drops at 6 (remove oldest if full)
    if (this.combatDrops.length >= 6) {
      const oldest = this.combatDrops.shift()!;
      this.root.remove(oldest.mesh);
      disposeThreeGroup(oldest.mesh);
    }
    const mesh = createCombatDropMesh(kind);
    const groundY = Math.max(y, getDioramaGroundY(x, z));
    mesh.position.set(x, groundY + 0.52, z);
    this.root.add(mesh);
    this.combatDrops.push({ kind, x, y: groundY + 0.52, z, mesh, age: 0, ttl: 25 });
  }

  private updateCombatDrops(dt: number, elapsed: number): void {
    for (let i = this.combatDrops.length - 1; i >= 0; i--) {
      const d = this.combatDrops[i];
      d.age += dt;
      if (d.age >= d.ttl) {
        this.root.remove(d.mesh);
        disposeThreeGroup(d.mesh);
        this.combatDrops.splice(i, 1);
        continue;
      }
      d.mesh.rotation.y += dt * 2.2;
      d.mesh.position.y = d.y + Math.sin(elapsed * 3.8 + i) * 0.11;

      const dist = Math.hypot(this.px - d.x, this.pz - d.z);
      const dy = Math.abs(this.py - (d.y - 0.52));
      if (dist <= 2.6 && dy < 2.2) {
        if (d.kind === 'armor') {
          this.armor = Math.min(this.maxArmor, this.armor + 25);
          this.audio.playPickup('armor');
          this.killFeed.unshift({
            id: this.nextKillFeedId++,
            text: '🛡️ 自动拾取陶瓷护甲板 · 护甲 +25',
            headshot: false,
            age: 0,
          });
        } else {
          this.hp = Math.min(this.maxHp, this.hp + 30);
          this.adrenalineTimer = 5.0;
          this.audio.playPickup('adrenaline');
          this.killFeed.unshift({
            id: this.nextKillFeedId++,
            text: '⚡ 自动注射肾上腺素 · 生命+30 · 移速换弹爆发 5s！',
            headshot: true,
            age: 0,
          });
        }
        if (this.killFeed.length > 5) this.killFeed.pop();
        this.root.remove(d.mesh);
        disposeThreeGroup(d.mesh);
        this.combatDrops.splice(i, 1);
        this.emitHud();
      }
    }
  }

  private spawnImpactParticles(pos: THREE.Vector3, color: THREE.Color, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const idx = this.particleCursor;
      this.particleCursor = (this.particleCursor + 1) % this.particleSlots.length;
      const p = this.particleSlots[idx];
      p.active = true;
      p.x = pos.x;
      p.y = pos.y;
      p.z = pos.z;
      p.vx = (Math.random() - 0.5) * speed * 2;
      p.vy = 1.4 + Math.random() * speed;
      p.vz = (Math.random() - 0.5) * speed * 2;
      p.gravity = 14;
      p.maxLife = 0.35 + Math.random() * 0.25;
      p.life = p.maxLife;
      p.s0 = 0.8 + Math.random() * 0.7;
      p.s1 = 0.05;
      this.imParticles.setColorAt(idx, color);
    }
    if (this.imParticles.instanceColor) this.imParticles.instanceColor.needsUpdate = true;
  }

  private updateFx(dt: number): void {
    let particlesDirty = false;
    for (let i = 0; i < this.particleSlots.length; i++) {
      const p = this.particleSlots[i];
      if (!p.active) continue;
      particlesDirty = true;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.imParticles.setMatrixAt(i, this.fxZeroMat);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = 1 - p.life / p.maxLife;
      const s = THREE.MathUtils.lerp(p.s0, p.s1, t);
      const spd = Math.hypot(p.vx, p.vy, p.vz);
      this.fxDummy.position.set(p.x, p.y, p.z);
      if (spd > 0.2) {
        this.fxDummy.lookAt(p.x + p.vx, p.y + p.vy, p.z + p.vz);
      } else {
        this.fxDummy.rotation.set(0, 0, 0);
      }
      // Velocity-stretched crisp micro sparks & shards (never boxy Lego cubes!)
      this.fxDummy.scale.set(s, s, s * (0.65 + Math.min(3.2, spd * 0.34)));
      this.fxDummy.updateMatrix();
      this.imParticles.setMatrixAt(i, this.fxDummy.matrix);
    }
    if (particlesDirty) this.imParticles.instanceMatrix.needsUpdate = true;

    // Soft radial translucent muzzle smoke & concrete dust puffs
    for (let i = 0; i < this.smokeSlots.length; i++) {
      const sm = this.smokeSlots[i];
      if (!sm.active) continue;
      sm.life -= dt;
      if (sm.life <= 0) {
        sm.active = false;
        sm.sprite.visible = false;
        sm.mat.opacity = 0;
        continue;
      }
      const t = 1 - sm.life / sm.maxLife;
      sm.sprite.position.x += sm.vx * dt;
      sm.sprite.position.y += sm.vy * dt;
      sm.sprite.position.z += sm.vz * dt;
      sm.vx *= Math.max(0, 1 - dt * 3.5);
      sm.vz *= Math.max(0, 1 - dt * 3.5);
      sm.sprite.scale.setScalar(THREE.MathUtils.lerp(sm.s0, sm.s1, t));
      sm.mat.opacity = sm.op0 * (1 - t) * (1 - t);
    }

    for (let i = this.flyingHelmets.length - 1; i >= 0; i--) {
      const h = this.flyingHelmets[i];
      h.life -= dt;
      if (h.life <= 0) {
        this.root.remove(h.mesh);
        h.mesh.geometry.dispose();
        (h.mesh.material as THREE.Material).dispose();
        this.flyingHelmets.splice(i, 1);
        continue;
      }
      h.vy -= 16 * dt;
      h.mesh.position.x += h.vx * dt;
      h.mesh.position.y += h.vy * dt;
      h.mesh.position.z += h.vz * dt;
      h.mesh.rotation.x += h.rx * dt;
      h.mesh.rotation.z += h.rz * dt;
      const gy = getDioramaGroundY(h.mesh.position.x, h.mesh.position.z) + 0.1;
      if (h.mesh.position.y < gy) {
        h.mesh.position.y = gy;
        h.vy = Math.abs(h.vy) * 0.35;
        h.vx *= 0.65;
        h.vz *= 0.65;
        h.rx *= 0.6;
        h.rz *= 0.6;
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.root.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const t = 1 - r.life / r.maxLife;
      r.mesh.scale.setScalar(0.5 + t * r.maxR);
      r.mat.opacity = (1 - t) * 0.85;
    }
  }

  private syncCameraPose(dt: number): void {
    const spec = BREAKOUT_WEAPONS[this.weapon];
    let adsTargetFov = spec.adsFov;
    if (this.weapon === 'ar' && this.arZoomHigh) adsTargetFov = AR_ZOOM_HIGH_FOV;
    else if (this.weapon === 'dmr' && this.dmrZoomHigh) adsTargetFov = DMR_ZOOM_HIGH_FOV;

    const targetFov =
      this.ads && this.reloadTimer <= 0
        ? adsTargetFov
        : this.slideTimer > 0
          ? PLAYER_LOCOMOTION.slideFovDeg
          : BASE_FOV;
    if (dt > 0 && Math.abs(this.opts.camera.fov - targetFov) > 0.08) {
      this.opts.camera.fov += (targetFov - this.opts.camera.fov) * Math.min(1, dt * 16);
      this.opts.camera.updateProjectionMatrix();
    }

    // DMR Sniper natural subtle breath sway (~0.3 deg) + Shift Hold-Breath (3.5s rock-steady aim)
    const dmrScoped = this.weapon === 'dmr' && this.ads && this.reloadTimer <= 0 && this.opts.camera.fov < 36;
    if (dt > 0) {
      this.breathPhase += dt;
      const wantsHold = dmrScoped && this.keys.has('shift') && !this.breathLocked && this.breathStamina > 0.05;
      if (wantsHold) {
        if (!this.holdingBreath) this.audio.playBreathHold();
        this.holdingBreath = true;
        this.breathStamina = Math.max(0, this.breathStamina - dt);
        if (this.breathStamina <= 0.01) {
          this.holdingBreath = false;
          this.breathLocked = true;
        }
      } else {
        this.holdingBreath = false;
        this.breathStamina = Math.min(BREATH_MAX_SEC, this.breathStamina + dt * 1.15);
        if (this.breathLocked && this.breathStamina >= 0.75) {
          this.breathLocked = false;
        }
      }
    }
    const swayAmp = dmrScoped && !this.holdingBreath ? (this.crouching ? 0.0028 : 0.0046) : 0;
    const breathPitch = swayAmp * Math.sin(this.breathPhase * 1.45);
    const breathYaw = swayAmp * 0.72 * Math.sin(this.breathPhase * 0.85 + 0.9);

    // Smooth FPS lateral strafe camera roll tilt (±0.022 rad, or -0.068 during tactical slide)
    if (dt > 0) {
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const lateralSpd = this.pvx * rightX + this.pvz * rightZ;
      const targetRoll = this.slideTimer > 0 ? -0.068 : THREE.MathUtils.clamp(-lateralSpd * 0.0042, -0.024, 0.024);
      this.strafeRoll += (targetRoll - this.strafeRoll) * Math.min(1, dt * 11);
    }

    const shakeX = (Math.random() - 0.5) * this.screenShake * 0.09;
    const shakeY = (Math.random() - 0.5) * this.screenShake * 0.09;
    this.opts.camera.position.set(this.px + shakeX, this.py + this.eyeY + shakeY, this.pz);
    this.opts.camera.rotation.order = 'YXZ';
    this.opts.camera.rotation.set(
      THREE.MathUtils.clamp(this.pitch + this.recoilPitchOff + breathPitch, -Math.PI * 0.48, Math.PI * 0.48),
      this.yaw + this.recoilYawOff + breathYaw,
      this.strafeRoll,
    );
    this.opts.camera.updateMatrixWorld();
  }

  private syncViewmodel(dt: number): void {
    const dmrScoped = this.weapon === 'dmr' && this.ads && this.reloadTimer <= 0 && this.opts.camera.fov < 36;
    this.viewmodel.setScopeHidden(dmrScoped);

    const speed = Math.hypot(this.pvx, this.pvz);
    const sprinting = this.keys.has('shift') && speed > 6.2 && !this.ads && this.slideTimer <= 0;
    const reloadProgress = this.reloadTimer > 0 ? 1 - this.reloadTimer / Math.max(0.01, this.reloadDuration) : 0;
    this.viewmodel.update(dt, {
      ads: this.ads,
      arMagnified: this.arZoomHigh,
      sprinting,
      sliding: this.slideTimer > 0,
      moveSpeed: speed,
      reloadProgress,
    });
  }

  private syncSpatialAudio(): void {
    this.tmpFwd.set(0, 0, -1).applyQuaternion(this.opts.camera.quaternion);
    this.audio.updateListener(this.opts.camera.position, this.tmpFwd, this.tmpUp);
  }

  private pushCallout(text: string, tone: 'danger' | 'gold' | 'info', duration = 3.6): void {
    this.callout = { text, tone };
    this.calloutTimer = duration;
  }

  private finishMatch(victory: boolean, failReason: string | null): void {
    if (!victory) {
      this.score = Math.round(this.score * getBreakoutDifficulty(this.difficulty).scoreMul);
    }
    this.phase = victory ? 'victory' : 'failed';
    this.failReason = failReason;
    this.triggerHeld = false;
    this.ads = false;
    this.audio.setLiftHum(false, 0);
    this.audio.setHeliRotor(false, 200);
    this.releasePointerLock();
    this.emitHud();
  }

  private clearMatchEntities(): void {
    for (const e of this.enemies) {
      if (e.zombieRig) {
        this.root.remove(e.zombieRig.root);
        e.zombieRig.dispose();
      }
      if (e.mercRig) {
        this.root.remove(e.mercRig.root);
        if (e.mercRig.laserLine) this.root.remove(e.mercRig.laserLine);
        if (e.mercRig.laserDot) this.root.remove(e.mercRig.laserDot);
        e.mercRig.dispose();
      }
    }
    this.enemies = [];
    for (const h of this.flyingHelmets) {
      this.root.remove(h.mesh);
      h.mesh.geometry.dispose();
      (h.mesh.material as THREE.Material).dispose();
    }
    this.flyingHelmets = [];
    if (this.carAlarm) {
      this.root.remove(this.carAlarm.sprite);
      this.carAlarm.sprite.material.dispose();
      this.carAlarm = null;
    }
    for (const r of this.rings) {
      this.root.remove(r.mesh);
      r.mat.dispose();
    }
    this.rings = [];
    for (const d of this.combatDrops) {
      this.root.remove(d.mesh);
      disposeThreeGroup(d.mesh);
    }
    this.combatDrops = [];
    this.fragCooking = false;
    this.fragCookTimer = 0;
    this.fragArcLine.visible = false;
    this.fragArcRing.visible = false;
    this.resetInstancedPools();
  }

  private emitHud(): void {
    const spec = BREAKOUT_WEAPONS[this.weapon];
    const objX = this.stage === 'street_assault' ? TOWER_LIFT.boardGroundX : TOWER_LIFT.helipadX;
    const objZ = this.stage === 'street_assault' ? TOWER_LIFT.boardGroundZ : TOWER_LIFT.helipadZ;
    const objDist = Math.round(Math.hypot(objX - this.px, objZ - this.pz));
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const otx = objX - this.px;
    const otz = objZ - this.pz;
    const fwdDot = otx * fwdX + otz * fwdZ;
    const rightDot = otx * rightX + otz * rightZ;
    const relDeg = (Math.atan2(rightDot, fwdDot) * 180) / Math.PI;

    let interactPrompt: string | null = null;
    if (this.stage === 'street_assault' && objDist <= 5.5) {
      interactPrompt = '按 [E] 启动天府观光电梯 · 直冲 40m 楼顶停机坪';
    } else if (this.stage === 'boarding') {
      interactPrompt = '冲向停机坪直升机登机撤离！';
    } else if (this.stage === 'street_assault' && !this.carAlarm && this.findNearestParkedCar(this.px, this.pz, 5.4)) {
      interactPrompt = '按 [H] 或开枪击中停泊车辆 · 触发车警引尸！';
    }

    // Build compact rotating Tactical Radar blips (56m scan, altitude-filtered so 40m street units never clutter rooftop radar!)
    const radarBlips: BreakoutRadarBlip[] = [];
    const radarRange = 56;
    const pushBlip = (wx: number, wz: number, kind: BreakoutRadarBlip['kind'], maxRange: number) => {
      const dx = wx - this.px;
      const dz = wz - this.pz;
      const d = Math.hypot(dx, dz);
      if (d > maxRange) return;
      const rx = (dx * rightX + dz * rightZ) / radarRange;
      const rz = -(dx * fwdX + dz * fwdZ) / radarRange;
      if (rx * rx + rz * rz <= 0.96 * 0.96) {
        radarBlips.push({ rx, rz, kind });
      }
    };
    for (const e of this.enemies) {
      if (e.state === 'dead') continue;
      if (Math.abs(e.y - this.py) > 14) continue;
      if (e.faction === 'merc') {
        const exposed = this.elapsedSec - e.lastFiredSec < 4.2;
        pushBlip(e.x, e.z, 'merc', exposed ? radarRange : 34);
      } else {
        pushBlip(e.x, e.z, 'zombie', 32);
      }
    }
    if (this.py < 12) {
      for (const drum of this.physics.getActiveDrumPositions()) {
        pushBlip(drum.x, drum.z, 'drum', radarRange);
      }
      if (this.carAlarm) {
        pushBlip(this.carAlarm.x, this.carAlarm.z, 'alarm', radarRange);
      }
    }

    const diff = getBreakoutDifficulty(this.difficulty);
    const roofAlive = this.countLiveRoofEnemies();
    const objectiveLabel =
      this.stage === 'street_assault'
        ? this.onSkyway
          ? '高空赛道制空推进 · 前往西北出口直冲 B1 电梯'
          : '前往 B1 天府观光电梯入口（或走旁侧云霄入口高空压制）'
        : this.stage === 'lift_ride'
          ? '乘观光电梯升顶中 · 警惕追兵'
          : this.stage === 'helipad_hold'
            ? this.heliHoldSec > 0
              ? `清剿天台残敌（剩余 ${roofAlive}）· 直升机抵近 ${Math.ceil(this.heliHoldSec)}s`
              : roofAlive > 0 || this.roofWavesRemaining > 0
                ? `🚁 直升机悬停待命！清理全部天台残敌（剩余 ${roofAlive}）才可降落`
                : '天台已净空！救援直升机正在着陆...'
            : this.stage === 'boarding'
              ? '救援直升机已着陆 · 立即登机返航！'
              : '🚁 凯旋高空巡游返航中 · 自由转动视角俯瞰全城';

    const liftPct = Math.round(
      THREE.MathUtils.clamp((this.opts.towerLift.carY - TOWER_LIFT.groundY) / (TOWER_LIFT.roofY - TOWER_LIFT.groundY), 0, 1) * 100,
    );
    const moveSpd = Math.hypot(this.pvx, this.pvz);
    const spreadPx = Math.round(
      THREE.MathUtils.clamp(
        (this.ads ? 4 : 10) + this.spreadBloom * 420 + (this.ads ? 0 : moveSpd * 1.4) + (this.weapon === 'sg' ? 14 : 0),
        4,
        42,
      ),
    );

    // Nearest threatening enemy grenade directional warning (within 14m)
    let enemyGrenadeWarning: BreakoutHudSnapshot['enemyGrenadeWarning'] = null;
    let nearestGrenadeD = 14;
    for (const eg of this.physics.getActiveEnemyGrenades()) {
      const d = Math.hypot(eg.x - this.px, eg.y - this.py, eg.z - this.pz);
      if (d < nearestGrenadeD) {
        nearestGrenadeD = d;
        const gtx = eg.x - this.px;
        const gtz = eg.z - this.pz;
        const gFwd = gtx * fwdX + gtz * fwdZ;
        const gRight = gtx * rightX + gtz * rightZ;
        enemyGrenadeWarning = {
          deg: (Math.atan2(gRight, gFwd) * 180) / Math.PI,
          distM: Math.round(d * 10) / 10,
          urgency: THREE.MathUtils.clamp(1 - eg.fuse / Math.max(0.2, eg.maxFuse), 0, 1),
        };
      }
    }

    const opticZoomLabel =
      this.weapon === 'ar'
        ? this.arZoomHigh
          ? '3.0×'
          : '1.5×'
        : this.weapon === 'dmr'
          ? this.dmrZoomHigh
            ? '6.0×'
            : '3.3×'
          : null;

    this.opts.onHudUpdate({
      phase: this.phase,
      stage: this.stage,
      difficulty: this.difficulty,
      difficultyLabel: diff.label,
      difficultyBadge: diff.badge,
      scoreMul: diff.scoreMul,
      pointerLocked: this.pointerLocked,
      hp: Math.ceil(this.hp),
      maxHp: this.maxHp,
      armor: Math.ceil(this.armor),
      maxArmor: this.maxArmor,
      weapon: this.weapon,
      weaponName: spec.shortName,
      magAmmo: this.ammo[this.weapon],
      magSize: spec.magSize,
      reloading: this.reloadTimer > 0,
      reloadRatio: this.reloadTimer > 0 ? 1 - this.reloadTimer / Math.max(0.01, this.reloadDuration) : 0,
      ads: this.ads,
      dmrScoped: this.weapon === 'dmr' && this.ads && this.reloadTimer <= 0 && this.opts.camera.fov < 36,
      opticZoomLabel,
      rangefinderDistM: this.rangefinderDistM,
      suppressionFlash: this.suppressionFlash,
      aimingAtEnemy: this.aimingAtEnemy,
      crosshairSpreadPx: spreadPx,
      fragCooldown: this.fragCd,
      fragMaxCooldown: diff.fragCooldownSec,
      fragCooking: this.fragCooking,
      fragFuseRemaining: this.fragCooking ? Math.max(0, FRAG_FUSE_MAX - this.fragCookTimer) : FRAG_FUSE_MAX,
      fragFuseMax: FRAG_FUSE_MAX,
      breathRatio: this.breathStamina / BREATH_MAX_SEC,
      holdingBreath: this.holdingBreath,
      adrenalineSec: Math.ceil(this.adrenalineTimer),
      enemyGrenadeWarning,
      timeRemainingSec: this.timeRemaining,
      elapsedSec: this.elapsedSec,
      heliHoldSec: this.heliHoldSec,
      roofEnemiesRemaining: roofAlive,
      scenicFlightPct: Math.round(this.scenicFlightT * 100),
      onSkyway: this.onSkyway,
      liftProgressPct: liftPct,
      score: this.score,
      kills: this.kills,
      headshots: this.headshots,
      zombieKills: this.zombieKills,
      mercKills: this.mercKills,
      streak: this.streak,
      maxStreak: this.maxStreak,
      yawDeg: (((-this.yaw * 180) / Math.PI) % 360 + 360) % 360,
      objectiveLabel,
      objectiveBearingDeg: relDeg,
      objectiveDistM: objDist,
      interactPrompt,
      hitMarkerKind: this.hitMarkerKind,
      hitMarkerSeq: this.hitMarkerSeq,
      damageDirDeg: this.damageDirDeg,
      damageFlash: this.damageFlash,
      callout: this.callout,
      killFeed: [...this.killFeed],
      radarBlips,
      activeAlarmSec: this.carAlarm ? Math.ceil(this.carAlarm.timer) : 0,
      renderScale: ESPORTS_SCALES[this.scaleStep],
      drawCalls: this.lastFrameDrawCalls,
      fps: this.realFps,
      muted: this.audio.isMuted(),
      failReason: this.failReason,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.releasePointerLock();
    this.unbindInput();
    this.clearMatchEntities();
    this.physics.dispose();
    this.opts.earthGroup.visible = true;
    this.opts.renderer.shadowMap.type = this.prevShadowType;
    this.opts.renderer.shadowMap.needsUpdate = true;
    const sc = this.opts.sunLight.shadow.camera;
    sc.left = -this.prevSunSpan;
    sc.right = this.prevSunSpan;
    sc.top = this.prevSunSpan;
    sc.bottom = -this.prevSunSpan;
    sc.updateProjectionMatrix();
    this.viewmodel.dispose();
    this.audio.dispose();
    this.zombieAssets.dispose();
    this.mercAssets.dispose();
    this.heli.dispose();
    this.beacon.dispose();
    this.imDecals.dispose();
    this.imTracers.dispose();
    this.imParticles.dispose();
    this.imBloodPools.dispose();
    this.tracerGeo.dispose();
    this.tracerMat.dispose();
    this.decalTex.dispose();
    this.decalGeo.dispose();
    this.decalMat.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.bloodPoolTex.dispose();
    this.bloodPoolGeo.dispose();
    this.bloodPoolMat.dispose();
    this.fragArcGeo.dispose();
    this.fragArcMat.dispose();
    this.fragArcRingGeo.dispose();
    this.fragArcRingMat.dispose();
    this.shockRingGeo.dispose();
    this.rooftopCrateGeo.dispose();
    this.rooftopCrateMat.dispose();
    for (const sm of this.smokeSlots) sm.mat.dispose();
    this.opts.towerLift.setWartimeHighlight(false);
    this.opts.towerLift.resetToGround();
    this.opts.scene.remove(this.root);
    // Restore default community renderer state
    this.opts.renderer.autoClear = true;
    void this.tmpRight;
  }
}
