import * as THREE from 'three';
import {
  ADULT_WALK_SPEED_MPS,
  ARCADE_VENUES,
  DIORAMA_HALF_M,
  DIORAMA_WALKABLE_HALF_M,
  MultiFloorNavigator,
  PLAYER_RUN_SPEED_MPS,
  deriveInteractionSlots,
  dioramaPushOutOfCollider,
  getArcadeVenueMapPos,
  glbMapToWorld,
  glbWorldToMap,
  type ArcadeVenueId,
  type ArcadeVenueSpec,
  type HonorChampionSlot,
  type HonorWorldState,
  type InteractionSlot,
  type KartGhostReplayData,
  type KartGhostUploadPayload,
  type KartRoomSnapshot,
  type KartTelemetryPacket,
  type KartTrackId,
  type NowShowingMovie,
  type PlayerSnapshot,
  type Point,
  type RecordCelebrationEvent,
  type ResidentSnapshot,
  type RouteStep,
  type StreetLifeSnapshot,
  type TownMap,
} from '@aitown/shared';
import { Avatar3D } from '../engine/avatar3d.js';
import type {
  AvatarState,
  CameraViewMode,
  FirstPersonHudState,
  NearAction,
  StageCallbacks,
} from '../engine/stageTypes.js';
import {
  LIGHTING_PRESETS,
  createDioramaTextures,
  createSkyReflectionEquirect,
  type ArcadeTimeMode,
  type DioramaTextureSet,
  type DioramaTimeOfDay,
  type DioramaWeather,
  chengduHour,
} from './dioramaPalette';
import {
  SIDEWALK_Y,
  buildCityInfrastructure,
  getDioramaGroundY,
  type InfrastructureHandle,
} from './dioramaInfrastructure';
import { buildEarthGlobe, type EarthGlobeHandle } from './dioramaEarth';
import { buildAllCityBlocks, type BlocksHandle } from './dioramaBlockBuilders';
import { buildStreetFurniture, type StreetFurnitureHandle } from './dioramaStreetFurniture';
import { buildStaticColliderDebug } from './dioramaColliderDebug';
import { buildVehiclesAndPeople, type StreetLife300mHandle } from './dioramaVehiclesAndPeople';
import {
  HONOR_PLAZA_INTERACT_WORLD,
  HonorCelebrationSystem,
} from './honorCelebration';
import { createSkyCoasterLandmark, type SkyCoasterLandmark } from './kartAssets';
import { isBlockedBySkyCoasterRampFootprint } from './kartPhysics';
import {
  ParkourController,
  type ParkourHudSnapshot,
  type VrmParkourRunnerId,
} from './ParkourController';
import {
  BasketballController,
  type BasketballHudSnapshot,
} from './BasketballController';
import type { StreetballMode } from './streetballSim';
import type { VrmStreetballPlayerId } from '../engine/vrmFigure';
import {
  DroneController,
  type DroneCourseId,
  type DroneHudSnapshot,
  type DroneMode,
} from './DroneController';
import {
  KartController,
  type KartHudSnapshot,
  type KartMultiplayerCallbacks,
  type KartPresetId,
  type VrmKartDriverId,
} from './KartController';
import {
  ZombieParkController,
  type ZombieDefenseHudSnapshot,
  type ZombieTeaseKind,
  type ZombieWeaponId,
} from './ZombieParkController';
import { TOWER_LIFT, TowerSightseeingLift } from './towerLift';
import { createBreakoutStagingVehicle, type StagingVehicleLandmark } from './breakoutAssets';
import { BreakoutController, type BreakoutDifficultyId, type BreakoutHudSnapshot } from './BreakoutController';

const DEFAULT_YAW = Math.PI * 0.25;
const DEFAULT_PITCH = 0.62;
const DEFAULT_DIST = 64;
const FP_EYE_STAND_M = 1.62;
const FP_EYE_SEAT_M = 1.12;
const FP_FOV_WALK = 66;
const FP_FOV_RUN = 70;
const FP_NEAR = 0.12;
const FP_MIN_PITCH = -1.15;
const FP_MAX_PITCH = 1.28;
const MIN_DIST = 18;
const MAX_DIST = 3400;
const CAMERA_FAR = 24000;
const MIN_PITCH = 0.26;
const MAX_PITCH = 1.44;
const MOVE_SYNC_INTERVAL_MS = 110;
const SEAT_NEAR_RADIUS_M = 2.6;
/** 动态分辨率档位：帧时间持续超标就降一档，富余时再升回来 */
const QUALITY_STEPS = [1.5, 1.25, 1.0, 0.85];


interface ResidentEntity {
  snapshot: ResidentSnapshot;
  avatar: Avatar3D;
  targetX: number;
  targetZ: number;
  curX: number;
  curZ: number;
  yawRad: number;
}

interface RemotePlayerEntity {
  snapshot: PlayerSnapshot;
  avatar: Avatar3D;
  targetX: number;
  targetZ: number;
  curX: number;
  curZ: number;
  yawRad: number;
}

function getAutoTimeOfDay(): DioramaTimeOfDay {
  const cdtHour = chengduHour();
  if (cdtHour >= 6 && cdtHour < 10) return 'dawn';
  if (cdtHour >= 10 && cdtHour < 17) return 'day';
  if (cdtHour >= 17 && cdtHour < 20) return 'dusk';
  return 'night';
}

function hexStringToNumber(hex: string): number {
  const clean = hex.replace(/^#/, '');
  const n = Number.parseInt(clean, 16);
  return Number.isFinite(n) ? n : 0x3b82f6;
}

function yawToFacing(yawRad: number): 'down' | 'up' | 'left' | 'right' {
  const dx = Math.sin(yawRad);
  const dz = Math.cos(yawRad);
  if (Math.abs(dx) > Math.abs(dz)) return dx >= 0 ? 'right' : 'left';
  return dz >= 0 ? 'down' : 'up';
}

/**
 * Full playable live multiplayer Three.js Stage for the 300m × 300m Stylized Chengdu Diorama:
 * - Hosts all 20 real AI Residents (named, clickable, talking, pathfinding strictly on sidewalks & crosswalks)
 * - Hosts real human players (WASD + click-to-walk + Shift+Left-drag 360° orbit + seating)
 * - Preserves dynamic ambient crowd tide (5-16 recurring passersby, >=3 pickup basketball w/ 3D ball, 2-5 joggers)
 * - Syncs 1:1 real-time Chengdu lighting with optional manual time/weather preview override
 */
export class BoutiqueDioramaStage {
  private container: HTMLElement;
  private map: TownMap;
  private callbacks: StageCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private textures: DioramaTextureSet;
  private earth: EarthGlobeHandle;
  private infra: InfrastructureHandle;
  private blocks: BlocksHandle;
  private furniture: StreetFurnitureHandle;
  private life: StreetLife300mHandle;
  private honor: HonorCelebrationSystem;
  private audioMuted = false;

  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SIDEWALK_Y);
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();

  private navigator: MultiFloorNavigator;
  private interactionSlots: InteractionSlot[] = [];
  private occupiedSlots: Record<string, string> = {};

  // Player state
  private selfAccountId: string | null = null;
  private selfAvatar: Avatar3D;
  private selfRing: THREE.Mesh;
  private hoverRing: THREE.Mesh;
  private hoverResidentId: string | null = null;
  private playerX = 0; // map px
  private playerY = 0; // map px
  private playerYaw = 0;
  private running = false;
  private seatedSlotId: string | null = null;
  private seatedSlotLabel: string | null = null;
  private route: RouteStep[] = [];
  private waypoints: Point[] = [];
  private onRouteArrive: (() => void) | null = null;
  private keys = new Set<string>();
  private lastSyncAt = 0;
  private lastNearActionKey = '';
  private lowQualityVisuals = false;
  // Dynamic vehicle anti-clipping, lateral bump knockback & person-to-person soft separation
  private vehicleKnockVx = 0;
  private vehicleKnockVz = 0;
  private vehicleBumpShakeT = 0;
  private vehicleBumpCooldown = 0;
  private personPushT = 0;

  // Entities
  private residents = new Map<string, ResidentEntity>();
  private remotePlayers = new Map<string, RemotePlayerEntity>();
  private residentRoot = new THREE.Group();
  private remoteRoot = new THREE.Group();
  private destMarker: THREE.Mesh;
  private destMarkerTimer = 0;

  // Camera orbit & pan (Shift+Left-drag orbits 360° — never hijacks right-click!)
  private target = new THREE.Vector3(-12, 0.5, 18);
  private desiredTarget = new THREE.Vector3(-12, 0.5, 18);
  private followPlayer = true;
  private yaw = DEFAULT_YAW;
  private desiredYaw = DEFAULT_YAW;
  private pitch = DEFAULT_PITCH;
  private desiredPitch = DEFAULT_PITCH;
  private dist = DEFAULT_DIST;
  private desiredDist = DEFAULT_DIST;
  private draggingMode: 'none' | 'pan' | 'orbit' = 'none';
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0 };
  private pointerMoved = false;

  // First-Person Street View state (dual-mode: free drag-look + opt-in FPS pointer lock)
  private viewMode: CameraViewMode = 'third_person';
  private fpYaw = 0; // 0 = facing North straight toward B2 MixC & Honor Billboard
  private desiredFpYaw = 0;
  private fpPitch = 0.06;
  private desiredFpPitch = 0.06;
  private fpEyeHeight = FP_EYE_STAND_M;
  private fpBobPhase = 0;
  private fpBobAmp = 0;
  private fpMoving = false;
  private fpPointerLocked = false;
  private lastFpHeadingDeg = -999;
  private lastFpPointerLocked = false;

  // Atmosphere & Perf
  private selfArcadeVenue: ArcadeVenueId | null = null;
  private basketball: BasketballController | null = null;
  private basketballSavedAtmo: { time: DioramaTimeOfDay; weather: DioramaWeather } | null = null;
  private parkour: ParkourController | null = null;
  private parkourSavedAtmo: { time: DioramaTimeOfDay; weather: DioramaWeather } | null = null;
  private drone: DroneController | null = null;
  private droneSavedAtmo: { time: DioramaTimeOfDay; weather: DioramaWeather } | null = null;
  private kart: KartController | null = null;
  private kartActiveTrack: KartTrackId | null = null;
  private kartSavedAtmo: { time: DioramaTimeOfDay; weather: DioramaWeather } | null = null;
  private readonly skyCoaster: SkyCoasterLandmark;
  private readonly kartShadowPos = new THREE.Vector3();
  private zombiePark: ZombieParkController;
  private zombieSavedAtmo: { time: DioramaTimeOfDay; weather: DioramaWeather } | null = null;
  private readonly towerLift: TowerSightseeingLift;
  private readonly stagingVehicle: StagingVehicleLandmark;
  private breakout: BreakoutController | null = null;
  private breakoutSavedAtmo: { time: DioramaTimeOfDay; weather: DioramaWeather } | null = null;
  private dailyLiftMode: 'ground' | 'riding_up' | 'roof' | 'riding_down' = 'ground';
  private roofPosX: number = TOWER_LIFT.boardRoofX;
  private roofPosZ: number = TOWER_LIFT.boardRoofZ - 1.2;
  private readonly zombieSpectatorBuf: Array<{ x: number; z: number }> = [];
  private arcadeBeacons: Array<{ ring: THREE.Mesh; sprite: THREE.Sprite; baseY: number }> = [];
  private colliderDebug: THREE.LineSegments | null = null;
  private timeOverride: DioramaTimeOfDay | 'auto' = 'auto';
  /** 顶部工具栏的「跟随时间 / 锁定白天 / 锁定夜晚」，实时同步时必须尊重它 */
  private lightingLock: 'auto' | 'day' | 'night' = 'auto';
  private activeTime: DioramaTimeOfDay = getAutoTimeOfDay();
  private activeWeather: DioramaWeather = 'clear';
  private baseBgColor = new THREE.Color(LIGHTING_PRESETS.day.bgTop);
  private readonly spaceBgColor = new THREE.Color('#020611');
  private readonly liveBgColor = new THREE.Color(LIGHTING_PRESETS.day.bgTop);
  private baseFogNear = LIGHTING_PRESETS.day.fogNear;
  private baseFogFar = LIGHTING_PRESETS.day.fogFar;
  private lastShadowTarget = new THREE.Vector3();
  private shadowDirty = true;
  private frameAvgMs = 16.7;
  private qualityStep = 0;
  private qualityTimer = 0;
  private slowChecks = 0;
  private stableChecks = 0;
  private upWait = 15;
  private upTrial = false;
  private fpsEl: HTMLDivElement | null = null;
  private fpsFrames = 0;
  private fpsLastAt = 0;
  private isInteracting = false;
  private interactSettleTimer = 0;
  private lastTimeCheck = 0;
  private clock = new THREE.Clock();
  private rafId = 0;
  private destroyed = false;

  private constructor(container: HTMLElement, map: TownMap, callbacks: StageCallbacks) {
    this.container = container;
    this.map = map;
    this.callbacks = callbacks;

    const w = Math.max(container.clientWidth, 320);
    const h = Math.max(container.clientHeight, 240);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.applyPixelRatio();
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    const fps = document.createElement('div');
    fps.style.cssText =
      'position:absolute;left:12px;top:62px;z-index:20;pointer-events:none;padding:2px 8px;border-radius:6px;background:rgba(15,23,42,.72);color:#e2e8f0;font:11px/1.5 ui-monospace,monospace;white-space:nowrap;';
    fps.textContent = '-- FPS';
    container.appendChild(fps);
    this.fpsEl = fps;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(LIGHTING_PRESETS.day.bgTop);
    this.scene.fog = new THREE.Fog(
      LIGHTING_PRESETS.day.fogColor,
      LIGHTING_PRESETS.day.fogNear,
      LIGHTING_PRESETS.day.fogFar,
    );

    this.camera = new THREE.PerspectiveCamera(34, w / h, 1.5, CAMERA_FAR);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    this.hemiLight = new THREE.HemisphereLight('#fffdf5', '#b8ad9c', 0.64);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff6e3', 3.05);
    this.sunLight.position.set(130, 175, 105);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 25;
    this.sunLight.shadow.camera.far = 520;
    this.sunLight.shadow.camera.left = -95;
    this.sunLight.shadow.camera.right = 95;
    this.sunLight.shadow.camera.top = 95;
    this.sunLight.shadow.camera.bottom = -95;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.045;
    this.scene.add(this.sunLight, this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight('#cce0f5', 0.34);
    this.fillLight.position.set(-130, 75, -110);
    this.scene.add(this.fillLight);

    // Mount curved Earth planet + all 300m handcrafted Diorama modules
    this.textures = createDioramaTextures();
    this.earth = buildEarthGlobe();
    this.infra = buildCityInfrastructure(this.textures);
    this.blocks = buildAllCityBlocks(this.textures);
    this.furniture = buildStreetFurniture(this.textures);
    this.life = buildVehiclesAndPeople(
      this.textures,
      this.infra.puddleSpots,
      this.infra.courtLampPositions,
    );
    this.scene.add(this.earth.group, this.infra.group, this.blocks.group, this.furniture.group, this.life.group);
    this.honor = new HonorCelebrationSystem();
    this.scene.add(this.honor.group);
    this.skyCoaster = createSkyCoasterLandmark();
    this.scene.add(this.skyCoaster.group);
    this.towerLift = new TowerSightseeingLift();
    this.scene.add(this.towerLift.group);
    this.stagingVehicle = createBreakoutStagingVehicle();
    this.scene.add(this.stagingVehicle.group);
    this.zombiePark = new ZombieParkController({
      scene: this.scene,
      camera: this.camera,
      domElement: this.renderer.domElement,
    });
    if (new URLSearchParams(window.location.search).has('colliders')) {
      this.colliderDebug = buildStaticColliderDebug();
      this.scene.add(this.colliderDebug);
    }

    this.scene.add(this.residentRoot, this.remoteRoot);

    // Navigation & interaction slots
    this.navigator = new MultiFloorNavigator(this.map);
    this.interactionSlots = deriveInteractionSlots(this.map);

    // Spawn self avatar in B5 Center Pocket Park
    const spawnLm = this.map.landmarks.find((l) => l.id === 'lm_plaza_center');
    this.playerX = spawnLm?.x ?? Math.round(this.map.meta.canvasWidth / 2);
    this.playerY = spawnLm?.y ?? Math.round(this.map.meta.canvasHeight / 2);

    this.selfAvatar = new Avatar3D({
      displayName: '我',
      outfitHex: 0x3b82f6,
      isResident: false,
    });
    const sp = this.mapToWorld(this.playerX, this.playerY);
    const spY = getDioramaGroundY(sp.x, sp.z);
    this.selfAvatar.root.position.set(sp.x, spY, sp.z);
    this.scene.add(this.selfAvatar.root);

    // Glowing self beacon ring & resident hover ring
    this.buildArcadeBeacons();

    this.selfRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.64, 24),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
    );
    this.selfRing.rotation.x = -Math.PI / 2;
    this.selfRing.position.set(sp.x, spY + 0.03, sp.z);
    this.scene.add(this.selfRing);

    this.hoverRing = new THREE.Mesh(
      new THREE.RingGeometry(0.52, 0.72, 24),
      new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.hoverRing.rotation.x = -Math.PI / 2;
    this.hoverRing.visible = false;
    this.scene.add(this.hoverRing);

    this.destMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.52, 20),
      new THREE.MeshBasicMaterial({ color: '#34d399', transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    this.destMarker.rotation.x = -Math.PI / 2;
    this.destMarker.visible = false;
    this.scene.add(this.destMarker);

    this.target.set(sp.x, 0.5, sp.z);
    this.desiredTarget.copy(this.target);

    this.applyAtmosphere(this.activeTime, this.activeWeather);
    this.syncCamera(1);
    this.renderer.shadowMap.needsUpdate = true;

    this.bindEvents();
    this.emitAvatarState();
    this.rafId = requestAnimationFrame(this.tick);
  }

  static async create(
    container: HTMLElement,
    map: TownMap,
    callbacks: StageCallbacks,
  ): Promise<BoutiqueDioramaStage> {
    return new BoutiqueDioramaStage(container, map, callbacks);
  }

  private mapToWorld(mx: number, my: number): { x: number; z: number } {
    const glb = this.map.meta.glbScene;
    if (!glb) return { x: 0, z: 0 };
    return glbMapToWorld(glb, mx, my);
  }

  private worldToMap(wx: number, wz: number): Point {
    const glb = this.map.meta.glbScene;
    if (!glb) return { x: 0, y: 0 };
    return glbWorldToMap(glb, wx, wz);
  }

  private getPxPerMeter(): number {
    return this.map.meta.glbScene?.pxPerMeter ?? 40;
  }

  private isWalkablePx(x: number, y: number): boolean {
    const wp = this.mapToWorld(x, y);
    if (Math.abs(wp.x) > DIORAMA_WALKABLE_HALF_M || Math.abs(wp.z) > DIORAMA_WALKABLE_HALF_M) {
      return false;
    }
    if (!this.breakout && isBlockedBySkyCoasterRampFootprint(wp.x, wp.z)) {
      return false;
    }
    if (Math.abs(wp.x - 139.0) < 2.75 && Math.abs(wp.z - 150.3) < 1.35) {
      return false;
    }
    const grid = this.navigator.getGrid(1);
    if (!grid) return true;
    const cell = grid.worldToCell(x, y);
    return grid.isCellWalkable(cell.c, cell.r);
  }

  private snapWalkablePx(x: number, y: number, maxRadiusPx = 600): Point {
    const grid = this.navigator.getGrid(1);
    if (!grid) return { x, y };
    const found = grid.findNearestWalkableCell(x, y, maxRadiusPx);
    return found ? grid.cellToWorld(found.c, found.r) : { x, y };
  }

  private applyAtmosphere(time: DioramaTimeOfDay, weather: DioramaWeather): void {
    this.activeTime = time;
    this.activeWeather = weather;
    const base = LIGHTING_PRESETS[time];
    const isRain = weather === 'rain';

    const skyTex = createSkyReflectionEquirect(time);
    const nextRT = this.pmrem.fromEquirectangular(skyTex);
    skyTex.dispose();
    if (this.envRT) this.envRT.dispose();
    this.envRT = nextRT;
    this.scene.environment = nextRT.texture;
    this.scene.environmentIntensity = base.envIntensity;

    const bgHex = isRain ? (time === 'night' ? '#0d1522' : '#7b8a9c') : base.bgTop;
    const fogHex = isRain ? (time === 'night' ? '#101928' : '#8593a3') : base.fogColor;
    this.baseBgColor.set(bgHex);
    this.baseFogNear = isRain ? base.fogNear * 0.72 : base.fogNear;
    this.baseFogFar = isRain ? base.fogFar * 0.78 : base.fogFar;
    this.scene.background = this.liveBgColor.copy(this.baseBgColor);
    this.scene.fog = new THREE.Fog(fogHex, this.baseFogNear, this.baseFogFar);
    this.renderer.toneMappingExposure = isRain ? base.exposure * 0.94 : base.exposure;

    this.sunLight.color.set(base.sunColor);
    this.sunLight.intensity = isRain ? base.sunIntensity * 0.56 : base.sunIntensity;
    this.sunLight.position.set(
      this.target.x + base.sunPos[0] * 1.4,
      base.sunPos[1] * 1.4,
      this.target.z + base.sunPos[2] * 1.4,
    );
    this.sunLight.target.position.set(this.target.x, 0, this.target.z);
    this.sunLight.target.updateMatrixWorld();

    this.hemiLight.color.set(base.hemiSky);
    this.hemiLight.groundColor.set(base.hemiGround);
    this.hemiLight.intensity = isRain ? base.hemiIntensity * 0.92 : base.hemiIntensity;
    this.fillLight.color.set(base.fillColor);
    this.fillLight.intensity = base.fillIntensity;

    this.infra.applyAtmosphere(base, weather);
    this.blocks.applyAtmosphere(base);
    this.life.applyAtmosphere(base, weather);
    this.syncSkyCoasterAppearance();
    this.renderer.shadowMap.needsUpdate = true;
  }

  private syncSkyCoasterAppearance(): void {
    // 空中轨道全环净空 ≥ 9m（发车台 12m），与地面道路/大风车零重叠，全天候常驻实景
    this.skyCoaster.group.visible = true;
    this.skyCoaster.applyAtmosphere(this.activeTime, this.kartActiveTrack === 'coaster');
  }

  // ── Public Diorama Preview Controls (live Time/Weather strip) ──
  setDioramaTime(mode: DioramaTimeOfDay | 'auto'): void {
    this.timeOverride = mode;
    if (mode === 'auto') this.lightingLock = 'auto';
    const next = mode === 'auto' ? this.resolveAutoTime() : mode;
    if (next !== this.activeTime) {
      this.applyAtmosphere(next, this.activeWeather);
    }
  }

  setDioramaWeather(weather: DioramaWeather): void {
    if (weather !== this.activeWeather) {
      this.applyAtmosphere(this.activeTime, weather);
    }
  }

  /** 顶部工具栏：跟随小镇时间 / 锁定白天 / 锁定夜晚（锁定后不再被 30s 实时同步覆盖） */
  setLightingLock(mode: 'auto' | 'day' | 'night'): void {
    this.lightingLock = mode;
    if (this.timeOverride !== 'auto') return;
    const next = this.resolveAutoTime();
    if (next !== this.activeTime) {
      this.applyAtmosphere(next, this.activeWeather);
    }
  }

  private resolveAutoTime(): DioramaTimeOfDay {
    if (this.lightingLock === 'day') return 'day';
    if (this.lightingLock === 'night') return 'night';
    return getAutoTimeOfDay();
  }

  // ── Standard TownStage / GlbTownStage Contract ──
  setMap(nextMap: TownMap): void {
    this.map = nextMap;
    this.navigator = new MultiFloorNavigator(nextMap);
    this.interactionSlots = deriveInteractionSlots(nextMap);
  }
  setNight(night: boolean): void {
    this.setLightingLock(night ? 'night' : 'auto');
  }

  setAudioOptions(muted: boolean, _volume: number): void {
    this.audioMuted = muted;
    this.honor.setSoundEnabled(!muted && this.selfArcadeVenue === null);
  }

  setRunMode(run: boolean): void {
    this.running = run;
    this.emitAvatarState();
  }

  resetCameraYaw(): void {
    if (this.viewMode === 'first_person') {
      const diff = Math.atan2(Math.sin(0 - this.fpYaw), Math.cos(0 - this.fpYaw));
      this.desiredFpYaw = this.fpYaw + diff;
      this.desiredFpPitch = 0.06;
      return;
    }
    this.desiredYaw = DEFAULT_YAW;
    this.desiredPitch = DEFAULT_PITCH;
    this.desiredDist = DEFAULT_DIST;
    this.followPlayer = true;
  }

  getViewMode(): CameraViewMode {
    return this.viewMode;
  }

  setViewMode(mode: CameraViewMode): void {
    if (this.viewMode === mode) return;
    if (this.viewMode === 'first_person') {
      this.exitFirstPersonPointerLock();
    }
    this.viewMode = mode;
    const inArcade = Boolean(
      this.basketball ||
        this.parkour ||
        this.drone ||
        this.kart ||
        this.breakout ||
        this.zombiePark.isDefenseActive(),
    );
    if (mode === 'first_person') {
      const initialYaw =
        Math.abs(this.playerYaw) > 0.001
          ? Math.atan2(-Math.sin(this.playerYaw), -Math.cos(this.playerYaw))
          : 0;
      this.fpYaw = initialYaw;
      this.desiredFpYaw = initialYaw;
      this.fpPitch = 0.06;
      this.desiredFpPitch = 0.06;
      this.fpEyeHeight = this.seatedSlotId ? FP_EYE_SEAT_M : FP_EYE_STAND_M;
      this.fpBobAmp = 0;
      if (!inArcade) {
        this.selfAvatar.root.visible = false;
        this.selfRing.visible = false;
        this.hoverRing.visible = false;
        this.destMarker.visible = false;
        this.syncCamera(1, 0);
      }
      this.emitFirstPersonHud(true);
    } else {
      this.desiredYaw = this.fpYaw;
      this.yaw = this.fpYaw;
      this.desiredPitch = DEFAULT_PITCH;
      this.desiredDist = DEFAULT_DIST;
      this.followPlayer = true;
      if (!inArcade) {
        this.selfAvatar.root.visible = true;
        this.selfRing.visible = true;
        this.syncCamera(1, 0);
      }
    }
    this.callbacks.onViewModeChange?.(mode);
  }

  requestFirstPersonPointerLock(): void {
    if (this.viewMode !== 'first_person' || this.selfArcadeVenue) return;
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Fallback gracefully to drag-look if browser declines pointer lock
    }
  }

  exitFirstPersonPointerLock(): void {
    if (document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
  }

  private emitFirstPersonHud(force = false): void {
    const headingDeg = (Math.round(((-this.fpYaw * 180) / Math.PI) % 360) + 360) % 360;
    if (!force && headingDeg === this.lastFpHeadingDeg && this.fpPointerLocked === this.lastFpPointerLocked) {
      return;
    }
    this.lastFpHeadingDeg = headingDeg;
    this.lastFpPointerLocked = this.fpPointerLocked;
    const hud: FirstPersonHudState = { headingDeg, pointerLocked: this.fpPointerLocked };
    this.callbacks.onFirstPersonHudChange?.(hud);
  }

  private getCurrentEyeOrigin(): { x: number; y: number; z: number } {
    if (this.dailyLiftMode === 'riding_up' || this.dailyLiftMode === 'riding_down') {
      return {
        x: TOWER_LIFT.shaftX,
        y: this.towerLift.getCarFloorWorldY() + FP_EYE_STAND_M,
        z: TOWER_LIFT.shaftZ,
      };
    }
    if (this.dailyLiftMode === 'roof') {
      const roofY = this.towerLift.getRoofWalkHeight(this.roofPosX, this.roofPosZ) ?? TOWER_LIFT.roofY;
      return { x: this.roofPosX, y: roofY + FP_EYE_STAND_M, z: this.roofPosZ };
    }
    const wp = this.mapToWorld(this.playerX, this.playerY);
    return { x: wp.x, y: getDioramaGroundY(wp.x, wp.z) + this.fpEyeHeight, z: wp.z };
  }

  private restoreRoamCameraView(): void {
    this.camera.far = CAMERA_FAR;
    this.camera.rotation.order = 'XYZ';
    this.camera.up.set(0, 1, 0);
    const isFp = this.viewMode === 'first_person';
    this.selfAvatar.root.visible = !isFp;
    this.selfRing.visible = !isFp;
    this.selfAvatar.setNameplateVisible(!isFp);
    const wp = this.mapToWorld(this.playerX, this.playerY);
    this.selfAvatar.root.position.set(wp.x, getDioramaGroundY(wp.x, wp.z), wp.z);
    this.desiredTarget.set(wp.x, 0.5, wp.z);
    if (!isFp) {
      this.camera.fov = 34;
      this.camera.near = 1.5;
      this.camera.updateProjectionMatrix();
    }
    this.syncCamera(1, 0);
  }

  setSelfProfile(accountId: string, displayName: string, outfitColor: string): void {
    this.selfAccountId = accountId;
    this.selfAvatar.setOutfitHex(hexStringToNumber(outfitColor));
    this.selfAvatar.setNameplate(displayName, null);
  }

  setCinemaMovies(_movies: NowShowingMovie[]): void {}

  hydrateHonorWorld(state: HonorWorldState): void {
    this.honor.hydrateWorldState(state);
  }

  syncHonorBoard(slots: HonorChampionSlot[]): void {
    this.honor.syncBoardSlots(slots);
  }

  triggerHonorCelebration(
    event: RecordCelebrationEvent,
    serverNowMs: number,
  ): void {
    this.honor.triggerCelebration(event, serverNowMs);
  }

  /** Smoothly frames both B2 MixC giant LED billboard and towering sky-high fireworks. */
  flyToHonorCelebration(): void {
    if (this.viewMode === 'first_person') {
      const eye = this.getCurrentEyeOrigin();
      const dx = -16 - eye.x;
      const dy = 25 - eye.y;
      const dz = -88.5 - eye.z;
      const horiz = Math.max(1, Math.hypot(dx, dz));
      const targetYaw = Math.atan2(-dx, -dz);
      const diff = Math.atan2(Math.sin(targetYaw - this.fpYaw), Math.cos(targetYaw - this.fpYaw));
      this.desiredFpYaw = this.fpYaw + diff;
      this.desiredFpPitch = THREE.MathUtils.clamp(Math.atan2(dy, horiz), FP_MIN_PITCH, FP_MAX_PITCH);
      return;
    }
    this.followPlayer = false;
    this.desiredTarget.set(-15, 18, -32);
    this.desiredYaw = 0.06;
    this.desiredPitch = 0.17;
    this.desiredDist = 98;
  }

  private upsertTrackedAvatar<TSnap extends { x: number; y: number; yawRad: number }>(
    store: Map<
      string,
      {
        snapshot: TSnap;
        avatar: Avatar3D;
        targetX: number;
        targetZ: number;
        curX: number;
        curZ: number;
        yawRad: number;
      }
    >,
    id: string,
    snap: TSnap,
    parent: THREE.Group,
    createAvatar: () => Avatar3D,
  ) {
    const wp = this.mapToWorld(snap.x, snap.y);
    let ent = store.get(id);
    if (!ent) {
      const avatar = createAvatar();
      avatar.root.position.set(wp.x, getDioramaGroundY(wp.x, wp.z), wp.z);
      parent.add(avatar.root);
      ent = {
        snapshot: snap,
        avatar,
        targetX: wp.x,
        targetZ: wp.z,
        curX: wp.x,
        curZ: wp.z,
        yawRad: snap.yawRad,
      };
      store.set(id, ent);
    } else {
      ent.snapshot = snap;
      ent.targetX = wp.x;
      ent.targetZ = wp.z;
      ent.yawRad = snap.yawRad;
    }
    return ent;
  }

  private pruneStaleAvatars<T extends { avatar: Avatar3D }>(
    store: Map<string, T>,
    activeIds: Set<string>,
    parent: THREE.Group,
  ): void {
    for (const [id, ent] of store) {
      if (!activeIds.has(id)) {
        parent.remove(ent.avatar.root);
        ent.avatar.dispose();
        store.delete(id);
      }
    }
  }

  syncStreetLife(snap: StreetLifeSnapshot): void {
    this.life.applyServerSnapshot(snap);
  }

  syncResidents(list: ResidentSnapshot[]): void {
    const activeIds = new Set<string>();
    for (const snap of list) {
      activeIds.add(snap.residentId);
      const ent = this.upsertTrackedAvatar(
        this.residents,
        snap.residentId,
        snap,
        this.residentRoot,
        () => {
          const avatar = new Avatar3D({
            displayName: snap.nickname,
            isResident: true,
            appearance: snap.appearance,
            residentId: snap.residentId,
          });
          avatar.root.userData.residentId = snap.residentId;
          return avatar;
        },
      );
      ent.avatar.root.visible = !snap.indoors;
      ent.avatar.setSeated(Boolean(snap.seatSlotId));
      ent.avatar.setThinking(snap.thinking);
      ent.avatar.setActionPose(snap.actionPose);
      ent.avatar.setGesture(snap.gesture ?? null);
      ent.avatar.setMoodCue(snap.moodCue);
      ent.avatar.setVehicle(snap.vehicle ?? null);
    }
    this.pruneStaleAvatars(this.residents, activeIds, this.residentRoot);
  }

  syncRemotePlayers(players: PlayerSnapshot[], occupiedSlots: Record<string, string>): void {
    this.occupiedSlots = { ...occupiedSlots };
    const seen = new Set<string>();
    for (const p of players) {
      if (p.accountId === this.selfAccountId) continue;
      seen.add(p.accountId);
      const ent = this.upsertTrackedAvatar(
        this.remotePlayers,
        p.accountId,
        p,
        this.remoteRoot,
        () =>
          new Avatar3D({
            displayName: p.displayName,
            outfitHex: hexStringToNumber(p.outfitColor),
            isResident: false,
            seed: [...p.accountId].reduce((h, c) => h + c.charCodeAt(0), 0),
          }),
      );
      ent.avatar.setSeated(Boolean(p.seatSlotId));
    }
    this.pruneStaleAvatars(this.remotePlayers, seen, this.remoteRoot);
  }

  removeRemotePlayer(accountId: string): void {
    const ent = this.remotePlayers.get(accountId);
    if (!ent) return;
    this.remoteRoot.remove(ent.avatar.root);
    ent.avatar.dispose();
    this.remotePlayers.delete(accountId);
  }

  showPlayerChatBubble(accountId: string, content: string): void {
    if (accountId === this.selfAccountId) {
      this.selfAvatar.showChatBubble(content);
      return;
    }
    const res = this.residents.get(accountId);
    if (res) {
      res.avatar.showChatBubble(content);
      return;
    }
    const rem = this.remotePlayers.get(accountId);
    if (rem) {
      rem.avatar.showChatBubble(content);
    }
  }

  confirmSeatedSlot(slot: InteractionSlot): void {
    this.seatedSlotId = slot.id;
    this.seatedSlotLabel = slot.label;
    this.playerX = slot.x;
    this.playerY = slot.y;
    this.playerYaw = slot.yawRad;
    this.route = [];
    this.waypoints = [];
    this.selfAvatar.setSeated(true, slot.yawRad);
    const wp = this.mapToWorld(slot.x, slot.y);
    const wpY = getDioramaGroundY(wp.x, wp.z);
    this.selfAvatar.root.position.set(wp.x, wpY, wp.z);
    this.selfRing.position.set(wp.x, wpY + 0.03, wp.z);
    this.emitAvatarState();
  }

  jumpTo(x: number, y: number, _floor = 1, emitMove = true): void {
    this.resetDailyLiftToGround();
    const safe = this.isWalkablePx(x, y) ? { x, y } : this.snapWalkablePx(x, y, 600);
    this.playerX = safe.x;
    this.playerY = safe.y;
    this.route = [];
    this.waypoints = [];
    this.onRouteArrive = null;
    if (this.seatedSlotId) {
      this.seatedSlotId = null;
      this.seatedSlotLabel = null;
      this.selfAvatar.setSeated(false);
      this.callbacks.onStandRequest?.();
    }
    const wp = this.mapToWorld(safe.x, safe.y);
    const wpY = getDioramaGroundY(wp.x, wp.z);
    this.selfAvatar.root.position.set(wp.x, wpY, wp.z);
    this.selfRing.position.set(wp.x, wpY + 0.03, wp.z);
    this.desiredTarget.set(wp.x, 0.5, wp.z);
    this.target.copy(this.desiredTarget);
    this.followPlayer = true;
    this.emitAvatarState();
    if (emitMove) {
      this.callbacks.onLocalMove?.({
        x: Math.round(safe.x),
        y: Math.round(safe.y),
        floor: 1,
        yawRad: this.playerYaw,
        moving: false,
        sprinting: false,
        teleport: true,
      });
    }
  }

  walkToTarget(x: number, y: number, _floor = 1): void {
    const safe = this.isWalkablePx(x, y) ? { x, y } : this.snapWalkablePx(x, y, 600);
    if (this.seatedSlotId) {
      this.seatedSlotId = null;
      this.seatedSlotLabel = null;
      this.selfAvatar.setSeated(false);
      this.callbacks.onStandRequest?.();
    }
    const steps = this.navigator.planRoute(
      { x: this.playerX, y: this.playerY, floor: 1 },
      { x: safe.x, y: safe.y, floor: 1 },
      600,
    );
    if (steps && steps.length > 0) {
      this.route = steps;
      this.waypoints = [];
      this.followPlayer = true;
      const wp = this.mapToWorld(safe.x, safe.y);
      this.destMarker.position.set(wp.x, getDioramaGroundY(wp.x, wp.z) + 0.04, wp.z);
      this.destMarker.visible = true;
      this.destMarkerTimer = 1.4;
    }
  }

  focusWorldPoint(x: number, y: number): void {
    const wp = this.mapToWorld(x, y);
    this.desiredTarget.set(wp.x, 0.5, wp.z);
    this.followPlayer = false;
  }

  approachPerson(
    x: number,
    y: number,
    _floor: number,
    opts?: {
      kind?: 'resident' | 'player';
      id?: string;
      autoSelectOnArrive?: boolean;
      onArrive?: () => void;
    },
  ): void {
    const finish = () => {
      opts?.onArrive?.();
      if (opts?.autoSelectOnArrive && opts.kind === 'resident' && opts.id) {
        const ent = this.residents.get(opts.id);
        if (ent) this.callbacks.onResidentInteract?.(ent.snapshot);
      }
    };
    const distPx = Math.hypot(x - this.playerX, y - this.playerY);
    if (distPx <= 2.6 * this.getPxPerMeter()) {
      finish();
      return;
    }
    this.onRouteArrive = finish;
    this.walkToTarget(x, y, 1);
  }

  setSelfArcadeVenue(venueId: ArcadeVenueId | null): void {
    const wasActive = this.selfArcadeVenue !== null;
    const wasBasketball = this.selfArcadeVenue === 'basketball';
    const wasParkour = this.selfArcadeVenue === 'parkour';
    const wasDrone = this.selfArcadeVenue === 'drone';
    const wasKart = this.selfArcadeVenue === 'kart';
    const wasZombie = this.selfArcadeVenue === 'zombie';
    const wasBreakout = this.selfArcadeVenue === 'breakout';
    this.selfArcadeVenue = venueId;
    const isLiveStage =
      venueId === 'basketball' ||
      venueId === 'parkour' ||
      venueId === 'drone' ||
      venueId === 'kart' ||
      venueId === 'zombie' ||
      venueId === 'breakout';
    this.honor.setSoundEnabled(!this.audioMuted && venueId === null);
    if (venueId) {
      this.exitFirstPersonPointerLock();
      this.resetDailyLiftToGround();
      this.keys.clear();
      this.route = [];
      this.waypoints = [];
      this.onRouteArrive = null;
      this.seatedSlotId = null;
      this.seatedSlotLabel = null;
      this.selfAvatar.setSeated(false);
      if (isLiveStage) {
        // Native 3D Real-Scene Arcade: keep 60fps WebGL running on the live Chengdu diorama!
        this.renderer.domElement.style.visibility = 'visible';
        if (this.fpsEl) this.fpsEl.style.display = 'none';
        if (venueId === 'basketball') this.setBasketballWorldIsolation(true);
        else if (venueId === 'parkour') this.setParkourWorldIsolation(true);
        else if (venueId === 'kart') this.setKartWorldIsolation(true);
        else if (venueId === 'zombie') this.setZombieWorldIsolation(true);
        else if (venueId === 'breakout') this.setBreakoutWorldIsolation(true);
        else this.setDroneWorldIsolation(true);
        this.clock.getDelta();
        if (!this.rafId && !this.destroyed) {
          this.rafId = requestAnimationFrame(this.tick);
        }
        return;
      }
      // Completely suspend 3D map/NPC/crowd rendering so 100% GPU/CPU goes to the 60fps 2D arcade game!
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      this.renderer.domElement.style.visibility = 'hidden';
      if (this.fpsEl) this.fpsEl.style.display = 'none';
    } else if (wasActive && !this.destroyed) {
      if (wasBasketball || this.basketball) {
        this.stopBasketballMode();
        this.setBasketballWorldIsolation(false);
      }
      if (wasParkour || this.parkour) {
        this.stopParkourMode();
        this.setParkourWorldIsolation(false);
      }
      if (wasDrone || this.drone) {
        this.stopDroneMode();
        this.setDroneWorldIsolation(false);
      }
      if (wasKart || this.kart) {
        this.stopKartMode();
        this.setKartWorldIsolation(false);
      }
      if (wasZombie || this.zombiePark.isDefenseActive()) {
        this.stopZombieDefenseMode();
        this.setZombieWorldIsolation(false);
      }
      if (wasBreakout || this.breakout) {
        this.stopBreakoutMode();
        this.setBreakoutWorldIsolation(false);
      }
      this.renderer.domElement.style.visibility = 'visible';
      if (this.fpsEl) this.fpsEl.style.display = '';
      this.clock.getDelta();
      if (!this.rafId) {
        this.rafId = requestAnimationFrame(this.tick);
      }
    }
  }

  private setBasketballWorldIsolation(active: boolean): void {
    this.selfAvatar.root.visible = !active;
    this.selfRing.visible = !active;
    this.hoverRing.visible = false;
    this.destMarker.visible = false;
    this.infra.setEastHoopVisible(!active);
    this.renderer.domElement.style.cursor = active ? 'crosshair' : 'grab';
    for (const ent of this.residents.values()) ent.avatar.setNameplateVisible(!active);
    for (const ent of this.remotePlayers.values()) ent.avatar.setNameplateVisible(!active);
    for (const b of this.arcadeBeacons) {
      b.ring.visible = !active;
      b.sprite.visible = !active;
    }
    if (!active) {
      this.restoreRoamCameraView();
    }
  }

  startBasketballMode(opts: {
    displayName: string;
    onHudUpdate: (hud: BasketballHudSnapshot) => void;
    onActivityUpdate: (label: string, streak?: number) => void;
    onCloseRequest: () => void;
  }): void {
    this.stopBasketballMode();
    this.basketballSavedAtmo = { time: this.activeTime, weather: this.activeWeather };
    this.setBasketballWorldIsolation(true);
    this.basketball = new BasketballController({
      scene: this.scene,
      camera: this.camera,
      domElement: this.renderer.domElement,
      displayName: opts.displayName,
      onHudUpdate: opts.onHudUpdate,
      onActivityUpdate: opts.onActivityUpdate,
      onCloseRequest: opts.onCloseRequest,
      onApplyAtmosphere: (time, weather) => {
        if (time !== this.activeTime || weather !== this.activeWeather) {
          this.applyAtmosphere(time, weather);
        }
      },
      getCommunityAtmosphere: () =>
        this.basketballSavedAtmo ?? { time: this.activeTime, weather: this.activeWeather },
    });
  }

  stopBasketballMode(): void {
    if (this.basketball) {
      this.basketball.dispose();
      this.basketball = null;
    }
    if (this.basketballSavedAtmo) {
      const saved = this.basketballSavedAtmo;
      this.basketballSavedAtmo = null;
      if (saved.time !== this.activeTime || saved.weather !== this.activeWeather) {
        this.applyAtmosphere(saved.time, saved.weather);
      }
    }
  }

  startBasketballGame(mode: StreetballMode, moneyRackIdx?: number): void {
    this.basketball?.startGame(mode, moneyRackIdx);
  }

  setBasketballPlayerVrm(id: VrmStreetballPlayerId): void {
    this.basketball?.setPlayerVrm(id);
  }

  setBasketballMoneyRack(rackIdx: number): void {
    this.basketball?.setMoneyRack(rackIdx);
  }

  previewBasketballMode(mode: StreetballMode): void {
    this.basketball?.previewLobbyMode(mode);
  }

  returnBasketballLobby(): void {
    this.basketball?.returnToLobby();
  }

  setBasketballSkyMode(mode: ArcadeTimeMode): void {
    this.basketball?.setSkyMode(mode);
  }

  toggleBasketballCamera(): void {
    this.basketball?.toggleCameraMode();
  }

  setBasketballMuted(muted: boolean): void {
    this.basketball?.setMuted(muted);
  }

  private setZombieWorldIsolation(active: boolean): void {
    this.selfAvatar.root.visible = !active;
    this.selfRing.visible = !active;
    this.hoverRing.visible = false;
    this.destMarker.visible = false;
    this.renderer.domElement.style.cursor = active ? 'crosshair' : 'grab';
    for (const b of this.arcadeBeacons) {
      b.ring.visible = !active;
      b.sprite.visible = !active;
    }
    if (!active) {
      this.restoreRoamCameraView();
    }
  }

  startZombieDefenseMode(onHudUpdate: (hud: ZombieDefenseHudSnapshot) => void): void {
    this.zombieSavedAtmo = { time: this.activeTime, weather: this.activeWeather };
    this.setZombieWorldIsolation(true);
    this.zombiePark.enterDefenseMode(onHudUpdate);
  }

  stopZombieDefenseMode(): void {
    this.zombiePark.exitDefenseMode();
    this.setZombieWorldIsolation(false);
    if (this.zombieSavedAtmo) {
      const saved = this.zombieSavedAtmo;
      this.zombieSavedAtmo = null;
      if (saved.time !== this.activeTime || saved.weather !== this.activeWeather) {
        this.applyAtmosphere(saved.time, saved.weather);
      }
    }
  }

  setZombieSkyMode(mode: ArcadeTimeMode): void {
    this.zombiePark.setSkyMode(mode);
    const target =
      mode === 'community'
        ? (this.zombieSavedAtmo ?? { time: this.activeTime, weather: this.activeWeather })
        : { time: mode, weather: 'clear' as DioramaWeather };
    if (target.time !== this.activeTime || target.weather !== this.activeWeather) {
      this.applyAtmosphere(target.time, target.weather);
    }
  }

  startZombieDefenseRun(): void {
    this.zombiePark.startDefenseRun();
  }

  toggleZombieDefensePause(): void {
    this.zombiePark.togglePause();
  }

  selectZombieWeapon(weapon: ZombieWeaponId): void {
    this.zombiePark.selectWeapon(weapon);
  }

  triggerZombieGatePulse(): void {
    this.zombiePark.triggerGatePulse();
  }

  setZombieMuted(muted: boolean): void {
    this.zombiePark.setMuted(muted);
  }

  triggerZombieTease(kind: ZombieTeaseKind): string {
    const wp = this.mapToWorld(this.playerX, this.playerY);
    return this.zombiePark.triggerTease(kind, wp.x, wp.z);
  }

  private setParkourWorldIsolation(active: boolean): void {
    this.residentRoot.visible = !active;
    this.remoteRoot.visible = !active;
    this.life.group.visible = !active;
    this.selfRing.visible = !active;
    this.hoverRing.visible = false;
    this.destMarker.visible = false;
    this.selfAvatar.setNameplateVisible(!active);
    for (const b of this.arcadeBeacons) {
      b.ring.visible = !active;
      b.sprite.visible = !active;
    }
    if (!active) {
      this.restoreRoamCameraView();
    }
  }

  startParkourMode(onHudUpdate: (hud: ParkourHudSnapshot) => void): void {
    this.stopParkourMode();
    this.parkourSavedAtmo = { time: this.activeTime, weather: this.activeWeather };
    this.setParkourWorldIsolation(true);
    this.parkour = new ParkourController({
      scene: this.scene,
      camera: this.camera,
      selfAvatar: this.selfAvatar,
      onHudUpdate,
      onApplyAtmosphere: (time, weather) => {
        if (time !== this.activeTime || weather !== this.activeWeather) {
          this.applyAtmosphere(time, weather);
        }
      },
      getCommunityAtmosphere: () =>
        this.parkourSavedAtmo ?? { time: this.activeTime, weather: this.activeWeather },
    });
  }

  stopParkourMode(): void {
    if (this.parkour) {
      this.parkour.dispose();
      this.parkour = null;
    }
    if (this.parkourSavedAtmo) {
      const saved = this.parkourSavedAtmo;
      this.parkourSavedAtmo = null;
      if (saved.time !== this.activeTime || saved.weather !== this.activeWeather) {
        this.applyAtmosphere(saved.time, saved.weather);
      }
    }
  }

  startParkourRun(): void {
    this.parkour?.startRun();
  }

  toggleParkourPause(): void {
    this.parkour?.togglePause();
  }

  setParkourSkyMode(mode: ArcadeTimeMode): void {
    this.parkour?.setSkyMode(mode);
  }

  setParkourRunner(id: VrmParkourRunnerId): void {
    this.parkour?.setRunner(id);
  }

  /** Q5=A: Keep the 20 AI residents & ambient traffic alive below while hiding cluttered aerial labels & beacons! */
  private setDroneWorldIsolation(active: boolean): void {
    this.residentRoot.visible = true;
    this.remoteRoot.visible = true;
    this.life.group.visible = true;
    this.selfAvatar.root.visible = !active;
    this.selfRing.visible = !active;
    this.hoverRing.visible = false;
    this.destMarker.visible = false;
    for (const ent of this.residents.values()) ent.avatar.setNameplateVisible(!active);
    for (const ent of this.remotePlayers.values()) ent.avatar.setNameplateVisible(!active);
    for (const b of this.arcadeBeacons) {
      b.ring.visible = !active;
      b.sprite.visible = !active;
    }
    if (!active) {
      this.restoreRoamCameraView();
    }
  }

  startDroneMode(onHudUpdate: (hud: DroneHudSnapshot) => void): void {
    this.stopDroneMode();
    this.droneSavedAtmo = { time: this.activeTime, weather: this.activeWeather };
    this.setDroneWorldIsolation(true);
    this.drone = new DroneController({
      scene: this.scene,
      camera: this.camera,
      domElement: this.renderer.domElement,
      onHudUpdate,
      onApplyAtmosphere: (time, weather) => {
        if (time !== this.activeTime || weather !== this.activeWeather) {
          this.applyAtmosphere(time, weather);
        }
      },
      getCommunityAtmosphere: () =>
        this.droneSavedAtmo ?? { time: this.activeTime, weather: this.activeWeather },
    });
  }

  stopDroneMode(): void {
    if (this.drone) {
      this.drone.dispose();
      this.drone = null;
    }
    if (this.droneSavedAtmo) {
      const saved = this.droneSavedAtmo;
      this.droneSavedAtmo = null;
      if (saved.time !== this.activeTime || saved.weather !== this.activeWeather) {
        this.applyAtmosphere(saved.time, saved.weather);
      }
    }
  }

  setDroneMode(mode: DroneMode): void {
    this.drone?.setMode(mode);
  }

  setDroneCourse(course: DroneCourseId): void {
    this.drone?.setCourse(course);
  }

  startDroneRun(mode: DroneMode): void {
    this.drone?.startRun(mode);
  }

  toggleDronePause(): void {
    this.drone?.togglePause();
  }

  setDroneSkyMode(mode: ArcadeTimeMode): void {
    this.drone?.setSkyMode(mode);
  }

  toggleDroneCameraView(): void {
    this.drone?.toggleCameraView();
  }

  requestDroneMouseControl(): void {
    this.drone?.requestMouseControl();
  }

  private setKartWorldIsolation(active: boolean): void {
    this.residentRoot.visible = !active;
    this.remoteRoot.visible = !active;
    this.life.group.visible = !active;
    this.selfRing.visible = !active;
    this.selfAvatar.root.visible = !active;
    this.selfAvatar.setNameplateVisible(!active);
    this.hoverRing.visible = false;
    this.destMarker.visible = false;
    for (const b of this.arcadeBeacons) {
      b.ring.visible = !active;
      b.sprite.visible = !active;
    }
    if (!active) {
      this.restoreRoamCameraView();
    }
  }

  startKartMode(onHudUpdate: (hud: KartHudSnapshot) => void): void {
    this.stopKartMode();
    this.kartSavedAtmo = { time: this.activeTime, weather: this.activeWeather };
    this.setKartWorldIsolation(true);
    this.kart = new KartController({
      scene: this.scene,
      camera: this.camera,
      onHudUpdate,
      onApplyAtmosphere: (time, weather) => {
        if (time !== this.activeTime || weather !== this.activeWeather) {
          this.applyAtmosphere(time, weather);
        }
      },
      getCommunityAtmosphere: () =>
        this.kartSavedAtmo ?? { time: this.activeTime, weather: this.activeWeather },
      onTrackChange: (trackId) => {
        this.kartActiveTrack = trackId;
        this.syncSkyCoasterAppearance();
      },
    });
  }

  stopKartMode(): void {
    if (this.kart) {
      this.kart.dispose();
      this.kart = null;
    }
    this.kartActiveTrack = null;
    this.syncSkyCoasterAppearance();
    if (this.kartSavedAtmo) {
      const saved = this.kartSavedAtmo;
      this.kartSavedAtmo = null;
      if (saved.time !== this.activeTime || saved.weather !== this.activeWeather) {
        this.applyAtmosphere(saved.time, saved.weather);
      }
    }
  }

  startKartRace(): void {
    this.kart?.startRace();
  }

  toggleKartPause(): void {
    this.kart?.togglePause();
  }

  setKartPreset(presetId: KartPresetId): void {
    this.kart?.setPreset(presetId);
  }

  setKartTrack(trackId: KartTrackId): void {
    this.kart?.setTrack(trackId);
  }

  setKartGhostReplay(ghost: KartGhostReplayData | null, label?: string, accentHex?: string): void {
    this.kart?.setGhostReplay(ghost, label, accentHex);
  }

  getKartRecordedGhostReplay(): KartGhostUploadPayload | undefined {
    return this.kart?.getRecordedGhostReplay();
  }

  setKartDriver(driverId: VrmKartDriverId): void {
    this.kart?.setDriver(driverId);
  }

  setKartSkyMode(mode: ArcadeTimeMode): void {
    this.kart?.setSkyMode(mode);
  }

  setKartAutoThrottle(enabled: boolean): void {
    this.kart?.setAutoThrottle(enabled);
  }

  setKartMuted(muted: boolean): void {
    this.kart?.setMuted(muted);
  }

  toggleKartCameraView(): void {
    this.kart?.toggleCameraView();
  }

  resetKartPosition(): void {
    this.kart?.manualReset();
  }

  setKartMultiplayerCallbacks(callbacks: KartMultiplayerCallbacks | null): void {
    this.kart?.setMultiplayerCallbacks(callbacks);
  }

  syncKartMultiplayerRoom(room: KartRoomSnapshot | null, selfAccountId: string): void {
    this.kart?.syncMultiplayerRoom(room, selfAccountId);
  }

  applyKartRemoteTelemetry(frames: KartTelemetryPacket[]): void {
    this.kart?.applyRemoteTelemetry(frames);
  }

  private setBreakoutWorldIsolation(active: boolean): void {
    // Full community pause: hide dynamic people/traffic & idle 30 caged zombies while keeping permanent city assets
    this.residentRoot.visible = !active;
    this.remoteRoot.visible = !active;
    this.life.group.visible = true;
    this.life.setDynamicActorsVisible(!active);
    this.life.setTreeShadowsEnabled(!active);
    this.life.setClearcoatEnabled(!active);
    this.blocks.setClearcoatEnabled(!active);
    this.furniture.setClearcoatEnabled(!active);
    this.skyCoaster.setRampBarriersVisible(!active);
    if (!active) {
      this.blocks.resetBreakoutCulling();
      this.life.resetTreeLod();
    }
    this.zombiePark.setAmbientActorsVisible(!active);
    this.selfAvatar.root.visible = !active;
    this.selfAvatar.setNameplateVisible(!active);
    this.selfRing.visible = !active;
    this.hoverRing.visible = false;
    this.destMarker.visible = false;
    this.renderer.domElement.style.cursor = active ? 'crosshair' : 'grab';
    for (const b of this.arcadeBeacons) {
      b.ring.visible = !active;
      b.sprite.visible = !active;
    }
    if (!active) {
      this.earth.group.visible = true;
      this.lowQualityVisuals = !this.lowQualityVisuals; // force applyPixelRatio to restore adaptive clearcoat/lights
      this.applyPixelRatio();
      this.restoreRoamCameraView();
      this.shadowDirty = true;
    }
  }

  startBreakoutMode(onHudUpdate: (hud: BreakoutHudSnapshot) => void): void {
    this.stopBreakoutMode();
    this.resetDailyLiftToGround();
    this.breakoutSavedAtmo = { time: this.activeTime, weather: this.activeWeather };
    this.setBreakoutWorldIsolation(true);
    this.breakout = new BreakoutController({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      sunLight: this.sunLight,
      earthGroup: this.earth.group,
      domElement: this.renderer.domElement,
      staticWorldRoots: [this.infra.group, this.blocks.group, this.furniture.group, this.stagingVehicle.group],
      towerLift: this.towerLift,
      onHudUpdate,
      onApplyAtmosphere: (time, weather) => {
        if (time !== this.activeTime || weather !== this.activeWeather) {
          this.applyAtmosphere(time, weather);
        }
      },
      getCommunityAtmosphere: () =>
        this.breakoutSavedAtmo ?? { time: this.activeTime, weather: this.activeWeather },
      onUpdateWorldLod: (px, pz, fwdX, fwdZ, highAlt) => {
        this.blocks.setBreakoutCulling(px, pz, fwdX, fwdZ, highAlt);
        this.life.updateTreeLod(px, pz);
      },
    });
  }

  stopBreakoutMode(): void {
    const hadBreakout = this.breakout !== null;
    if (this.breakout) {
      this.breakout.dispose();
      this.breakout = null;
    }
    if (hadBreakout) {
      this.setBreakoutWorldIsolation(false);
    }
    if (this.breakoutSavedAtmo) {
      const saved = this.breakoutSavedAtmo;
      this.breakoutSavedAtmo = null;
      if (saved.time !== this.activeTime || saved.weather !== this.activeWeather) {
        this.applyAtmosphere(saved.time, saved.weather);
      }
    }
  }

  startBreakoutRun(difficulty?: BreakoutDifficultyId): void {
    this.breakout?.startRun(difficulty);
  }

  setBreakoutDifficulty(difficulty: BreakoutDifficultyId): void {
    this.breakout?.setDifficulty(difficulty);
  }

  skipBreakoutScenicFlight(): void {
    this.breakout?.skipScenicFlight();
  }

  toggleBreakoutPause(): void {
    this.breakout?.togglePause();
  }

  setBreakoutSkyMode(mode: ArcadeTimeMode): void {
    this.breakout?.setSkyMode(mode);
  }

  setBreakoutMuted(muted: boolean): void {
    this.breakout?.setMuted(muted);
  }

  requestBreakoutPointerLock(): void {
    this.breakout?.requestPointerLock();
  }

  private resetDailyLiftToGround(): void {
    if (this.dailyLiftMode === 'ground') return;
    this.dailyLiftMode = 'ground';
    this.towerLift.resetToGround();
    const mp = this.worldToMap(TOWER_LIFT.boardGroundX, TOWER_LIFT.boardGroundZ);
    this.playerX = mp.x;
    this.playerY = mp.y;
  }

  private findNearbyDailyLift(): 'up' | 'down' | null {
    if (this.dailyLiftMode === 'ground') {
      const wp = this.mapToWorld(this.playerX, this.playerY);
      if (Math.hypot(wp.x - TOWER_LIFT.boardGroundX, wp.z - TOWER_LIFT.boardGroundZ) <= 5.4) {
        return 'up';
      }
    } else if (this.dailyLiftMode === 'roof') {
      if (Math.hypot(this.roofPosX - TOWER_LIFT.boardRoofX, this.roofPosZ - TOWER_LIFT.boardRoofZ) <= 4.6) {
        return 'down';
      }
    }
    return null;
  }

  private startDailyLiftRide(direction: 'up' | 'down'): void {
    this.route = [];
    this.waypoints = [];
    this.onRouteArrive = null;
    this.followPlayer = true;
    this.dailyLiftMode = direction === 'up' ? 'riding_up' : 'riding_down';
    this.towerLift.requestRide(direction);
    this.desiredDist = Math.min(this.desiredDist, 24);
    this.desiredPitch = THREE.MathUtils.clamp(this.desiredPitch, 0.28, 0.56);
    this.callbacks.onToast(
      direction === 'up'
        ? '天府观光电梯启动（2.2 m/s 真实梯速），可按住 Shift + 左键 360° 俯瞰全城风光'
        : '天府观光电梯下行中，即将返回一楼科创广场',
    );
    this.emitAvatarState();
  }

  getActiveAtmosphere(): { time: DioramaTimeOfDay; weather: DioramaWeather } {
    return { time: this.activeTime, weather: this.activeWeather };
  }

  private buildArcadeBeacons(): void {
    for (const venue of ARCADE_VENUES) {
      if (!venue.available) continue;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.85, 1.25, 32),
        new THREE.MeshBasicMaterial({
          color: venue.accentHex,
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      const venueY = getDioramaGroundY(venue.wx, venue.wz);
      ring.position.set(venue.wx, venueY + 0.04, venue.wz);
      ring.userData.arcadeVenueId = venue.id;
      this.scene.add(ring);

      const canvas = document.createElement('canvas');
      canvas.width = 360;
      canvas.height = 84;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.strokeStyle = venue.accentHex;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.roundRect(6, 8, 348, 68, 34);
        ctx.fill();
        ctx.stroke();
        ctx.font = 'bold 28px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#fef3c7';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${venue.icon} ${venue.shortName} · 按 E`, 180, 43);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }),
      );
      sprite.scale.set(4.5, 1.05, 1);
      const baseY = venueY + 2.35;
      sprite.position.set(venue.wx, baseY, venue.wz);
      sprite.userData.arcadeVenueId = venue.id;
      this.scene.add(sprite);
      this.arcadeBeacons.push({ ring, sprite, baseY });
    }
  }

  private findNearbyArcadeVenue(): ArcadeVenueSpec | null {
    const ppm = this.getPxPerMeter();
    let best: ArcadeVenueSpec | null = null;
    let bestDistM = Infinity;
    for (const v of ARCADE_VENUES) {
      if (!v.available) continue;
      const mp = getArcadeVenueMapPos(v);
      const distM = Math.hypot(mp.x - this.playerX, mp.y - this.playerY) / ppm;
      if (distM <= v.triggerRadiusM && distM < bestDistM) {
        bestDistM = distM;
        best = v;
      }
    }
    return best;
  }

  triggerNearAction(): void {
    if (this.selfArcadeVenue) return;
    if (this.seatedSlotId) {
      this.seatedSlotId = null;
      this.seatedSlotLabel = null;
      this.selfAvatar.setSeated(false);
      this.callbacks.onStandRequest?.();
      this.emitAvatarState();
      return;
    }
    const nearLift = this.findNearbyDailyLift();
    if (nearLift) {
      this.startDailyLiftRide(nearLift);
      return;
    }
    const nearVenue = this.findNearbyArcadeVenue();
    if (nearVenue) {
      this.callbacks.onOpenArcade?.(nearVenue.id);
      return;
    }
    if (this.isNearHonorPlaza()) {
      this.callbacks.onOpenHonorBoard?.();
      return;
    }
    const nearRes = this.findNearbyResident();
    if (nearRes) {
      this.callbacks.onResidentInteract?.(nearRes);
      return;
    }
    const nearSlot = this.findNearbyFreeSlot();
    if (nearSlot) {
      this.callbacks.onSitRequest?.(nearSlot.id);
    }
  }

  private isNearHonorPlaza(): boolean {
    const wp = this.mapToWorld(this.playerX, this.playerY);
    return (
      Math.hypot(wp.x - HONOR_PLAZA_INTERACT_WORLD.x, wp.z - HONOR_PLAZA_INTERACT_WORLD.z) <=
      HONOR_PLAZA_INTERACT_WORLD.radiusM
    );
  }

  private findNearbyResident(): ResidentSnapshot | null {
    const maxPx = 3.2 * this.getPxPerMeter();
    let best: ResidentSnapshot | null = null;
    let bestD = maxPx;
    for (const ent of this.residents.values()) {
      if (ent.snapshot.indoors) continue;
      const d = Math.hypot(ent.snapshot.x - this.playerX, ent.snapshot.y - this.playerY);
      if (d < bestD) {
        bestD = d;
        best = ent.snapshot;
      }
    }
    return best;
  }

  private findNearbyFreeSlot(): InteractionSlot | null {
    const maxPx = SEAT_NEAR_RADIUS_M * this.getPxPerMeter();
    let best: InteractionSlot | null = null;
    let bestD = maxPx;
    for (const s of this.interactionSlots) {
      if (this.occupiedSlots[s.id] && this.occupiedSlots[s.id] !== this.selfAccountId) continue;
      const d = Math.hypot(s.x - this.playerX, s.y - this.playerY);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  private emitAvatarState(): void {
    const state: AvatarState = {
      x: Math.round(this.playerX),
      y: Math.round(this.playerY),
      floor: 1,
      facing: yawToFacing(this.playerYaw),
    };
    this.callbacks.onAvatarChange(state);

    let nextAction: NearAction = null;
    if (this.seatedSlotId) {
      nextAction = { kind: 'stand', label: `离开 ${this.seatedSlotLabel ?? '座位'}` };
    } else if (this.dailyLiftMode === 'riding_up' || this.dailyLiftMode === 'riding_down') {
      nextAction = null;
    } else {
      const nearLift = this.findNearbyDailyLift();
      if (nearLift) {
        nextAction = {
          kind: 'lift',
          direction: nearLift,
          label:
            nearLift === 'up'
              ? '🛗 乘坐天府观光电梯 · 登顶 40m 停机坪观景'
              : '🛗 乘坐天府观光电梯 · 返回一楼地面',
        };
      } else {
        const nearVenue = this.findNearbyArcadeVenue();
        if (nearVenue) {
          nextAction = {
            kind: 'arcade',
            venueId: nearVenue.id,
            label: `${nearVenue.icon} ${nearVenue.actionLabel}`,
          };
        } else if (this.isNearHonorPlaza()) {
          nextAction = {
            kind: 'honor',
            label: '🏆 查看蓉城荣誉总榜',
          };
        } else {
          const nearRes = this.findNearbyResident();
          if (nearRes) {
            nextAction = { kind: 'resident', resident: nearRes, label: `和 ${nearRes.nickname} 聊两句` };
          } else {
            const nearSlot = this.findNearbyFreeSlot();
            if (nearSlot) {
              nextAction = { kind: 'slot', slot: nearSlot, label: `坐下歇脚（${nearSlot.label}）` };
            }
          }
        }
      }
    }
    const key = nextAction ? `${nextAction.kind}:${nextAction.label}` : '';
    if (key !== this.lastNearActionKey) {
      this.lastNearActionKey = key;
      this.callbacks.onNearActionChange(nextAction);
    }
  }

  private pickHonorBillboardAtClient(clientX: number, clientY: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster.intersectObject(this.honor.billboardHitMesh, false).length > 0;
  }

  private pickArcadeBeaconAtClient(clientX: number, clientY: number): ArcadeVenueSpec | null {
    if (this.arcadeBeacons.length === 0) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const targets: THREE.Object3D[] = [];
    for (const b of this.arcadeBeacons) {
      targets.push(b.sprite, b.ring);
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const h of hits) {
      const venueId = h.object.userData?.arcadeVenueId as ArcadeVenueId | undefined;
      if (venueId) {
        return ARCADE_VENUES.find((v) => v.id === venueId && v.available) ?? null;
      }
    }
    return null;
  }

  private pickResidentAtClient(clientX: number, clientY: number): ResidentEntity | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.residentRoot.children, true);
    for (const h of hits) {
      let cur: THREE.Object3D | null = h.object;
      while (cur) {
        const rid = cur.userData?.residentId as string | undefined;
        if (rid && this.residents.has(rid)) return this.residents.get(rid)!;
        cur = cur.parent;
      }
    }
    return null;
  }

  private pickGroundWorld(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }

  private interactAtClientPoint(clientX: number, clientY: number, allowGroundWalk: boolean): boolean {
    // 0. Click on an arcade venue beacon/ring -> enter immediately if nearby, otherwise walk there & open!
    const pickedVenue = this.pickArcadeBeaconAtClient(clientX, clientY);
    if (pickedVenue) {
      const mp = getArcadeVenueMapPos(pickedVenue);
      const distM = Math.hypot(mp.x - this.playerX, mp.y - this.playerY) / this.getPxPerMeter();
      if (distM <= pickedVenue.triggerRadiusM) {
        this.callbacks.onOpenArcade?.(pickedVenue.id);
      } else {
        this.onRouteArrive = () => {
          this.callbacks.onOpenArcade?.(pickedVenue.id);
        };
        this.walkToTarget(mp.x, mp.y, 1);
      }
      return true;
    }

    // 0.5 Click directly on the B2 MixC giant Honor Billboard -> open full Honor Board modal!
    if (this.pickHonorBillboardAtClient(clientX, clientY)) {
      this.callbacks.onOpenHonorBoard?.();
      return true;
    }

    // 1. Click on one of the 20 AI Residents -> approach & open chat!
    const picked = this.pickResidentAtClient(clientX, clientY);
    if (picked) {
      const snap = picked.snapshot;
      this.approachPerson(snap.x, snap.y, 1, {
        kind: 'resident',
        id: snap.residentId,
        autoSelectOnArrive: true,
      });
      return true;
    }

    // 2. Click ground -> A* walk across all walkable ground (Third-Person only; ignore while on rooftop/lift)
    if (!allowGroundWalk || this.dailyLiftMode !== 'ground') return false;
    const ground = this.pickGroundWorld(clientX, clientY);
    if (ground && Math.abs(ground.x) <= DIORAMA_HALF_M && Math.abs(ground.z) <= DIORAMA_HALF_M) {
      const mp = this.worldToMap(ground.x, ground.z);
      this.onRouteArrive = null;
      this.walkToTarget(mp.x, mp.y, 1);
      return true;
    }
    return false;
  }

  private interactAtCenterReticle(): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return this.interactAtClientPoint(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, false);
  }

  private bindEvents(): void {
    const el = this.renderer.domElement;

    const onContextMenu = (e: MouseEvent) => {
      if (this.viewMode === 'first_person') {
        e.preventDefault();
      }
    };

    const onDblClick = (e: MouseEvent) => {
      if (this.basketball || this.parkour || this.drone || this.kart || this.breakout || this.zombiePark.isDefenseActive()) return;
      if (this.viewMode !== 'first_person' || this.fpPointerLocked) return;
      if (
        this.pickArcadeBeaconAtClient(e.clientX, e.clientY) ||
        this.pickResidentAtClient(e.clientX, e.clientY) ||
        this.pickHonorBillboardAtClient(e.clientX, e.clientY)
      ) {
        return;
      }
      this.requestFirstPersonPointerLock();
    };

    const onPointerLockChange = () => {
      this.fpPointerLocked = document.pointerLockElement === el;
      this.draggingMode = 'none';
      this.emitFirstPersonHud(true);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (this.basketball || this.parkour || this.drone || this.kart || this.breakout || this.zombiePark.isDefenseActive()) return;
      if (this.viewMode === 'first_person') {
        if (this.fpPointerLocked) {
          if (e.button === 0 && !this.interactAtCenterReticle()) {
            this.triggerNearAction();
          }
          return;
        }
        if (e.button !== 0 && e.button !== 2) return;
        this.pointerDownPos = { x: e.clientX, y: e.clientY };
        this.lastPointer = { x: e.clientX, y: e.clientY };
        this.pointerMoved = false;
        this.draggingMode = 'orbit';
        el.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.pointerMoved = false;
      this.draggingMode = e.shiftKey ? 'orbit' : 'pan';
      el.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (this.basketball || this.parkour || this.drone || this.kart || this.breakout || this.zombiePark.isDefenseActive()) return;
      if (this.viewMode === 'first_person' && this.fpPointerLocked) {
        this.desiredFpYaw -= e.movementX * 0.0023;
        this.desiredFpPitch = THREE.MathUtils.clamp(
          this.desiredFpPitch - e.movementY * 0.0021,
          FP_MIN_PITCH,
          FP_MAX_PITCH,
        );
        return;
      }
      if (this.draggingMode === 'none') {
        const beacon = this.pickArcadeBeaconAtClient(e.clientX, e.clientY);
        if (beacon) {
          this.hoverResidentId = null;
          el.style.cursor = 'pointer';
          return;
        }
        if (this.pickHonorBillboardAtClient(e.clientX, e.clientY)) {
          this.hoverResidentId = null;
          el.style.cursor = 'pointer';
          return;
        }
        const picked = this.pickResidentAtClient(e.clientX, e.clientY);
        this.hoverResidentId = picked?.snapshot.residentId ?? null;
        el.style.cursor = picked ? 'pointer' : 'grab';
        return;
      }
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      if (Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 5) {
        this.pointerMoved = true;
        this.markInteracting();
      }
      if (this.viewMode === 'first_person') {
        this.desiredFpYaw -= dx * 0.0046;
        this.desiredFpPitch = THREE.MathUtils.clamp(
          this.desiredFpPitch - dy * 0.004,
          FP_MIN_PITCH,
          FP_MAX_PITCH,
        );
        return;
      }
      if (this.draggingMode === 'orbit') {
        this.desiredYaw -= dx * 0.0055;
        this.desiredPitch = THREE.MathUtils.clamp(this.desiredPitch + dy * 0.0045, MIN_PITCH, MAX_PITCH);
      } else if (this.draggingMode === 'pan' && this.pointerMoved) {
        this.followPlayer = false;
        const scale = this.dist * 0.00145;
        const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
        const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        this.desiredTarget.addScaledVector(right, -dx * scale);
        this.desiredTarget.addScaledVector(fwd, dy * scale);
        this.desiredTarget.x = THREE.MathUtils.clamp(this.desiredTarget.x, -DIORAMA_WALKABLE_HALF_M, DIORAMA_WALKABLE_HALF_M);
        this.desiredTarget.z = THREE.MathUtils.clamp(this.desiredTarget.z, -DIORAMA_WALKABLE_HALF_M, DIORAMA_WALKABLE_HALF_M);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (this.basketball || this.parkour || this.drone || this.kart || this.breakout || this.zombiePark.isDefenseActive()) return;
      if (this.viewMode === 'first_person' && this.fpPointerLocked) return;
      if (e.button !== 0 && !(this.viewMode === 'first_person' && e.button === 2)) return;
      const wasLeftClick = e.button === 0 && !this.pointerMoved;
      this.draggingMode = 'none';
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!wasLeftClick) return;
      this.interactAtClientPoint(e.clientX, e.clientY, this.viewMode !== 'first_person');
    };

    const onWheel = (e: WheelEvent) => {
      if (this.basketball || this.parkour || this.drone || this.kart || this.breakout || this.zombiePark.isDefenseActive()) return;
      if (this.viewMode === 'first_person') return;
      e.preventDefault();
      this.markInteracting();
      this.desiredDist = THREE.MathUtils.clamp(this.desiredDist * (1 + e.deltaY * 0.0011), MIN_DIST, MAX_DIST);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (this.selfArcadeVenue) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === 'v' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        this.setViewMode(this.viewMode === 'first_person' ? 'third_person' : 'first_person');
        return;
      }
      if (e.code === 'Tab' && this.viewMode === 'first_person' && !e.repeat) {
        e.preventDefault();
        if (this.fpPointerLocked) this.exitFirstPersonPointerLock();
        else this.requestFirstPersonPointerLock();
        return;
      }
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        this.keys.add(k);
        this.route = [];
        this.waypoints = [];
        this.onRouteArrive = null;
        this.followPlayer = true;
      } else if (k === 'e') {
        if (this.viewMode === 'first_person' && this.fpPointerLocked && this.interactAtCenterReticle()) {
          return;
        }
        this.triggerNearAction();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.key.toLowerCase());
    };

    const onResize = () => {
      const w = Math.max(this.container.clientWidth, 320);
      const h = Math.max(this.container.clientHeight, 240);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.breakout?.onResize(w, h);
    };

    el.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('dblclick', onDblClick);
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);

    this.unbindEvents = () => {
      this.exitFirstPersonPointerLock();
      el.removeEventListener('contextmenu', onContextMenu);
      el.removeEventListener('dblclick', onDblClick);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
    };
  }

  private unbindEvents: () => void = () => {};

  private applyPixelRatio(): void {
    const base = Math.min(window.devicePixelRatio || 1, QUALITY_STEPS[this.qualityStep]);
    this.renderer.setPixelRatio(this.isInteracting ? Math.min(base, 1.15) : base);
    if (!this.breakout && this.life && this.blocks && this.furniture) {
      const wantLow = this.qualityStep >= 2;
      if (wantLow !== this.lowQualityVisuals) {
        this.lowQualityVisuals = wantLow;
        this.life.setClearcoatEnabled(!wantLow);
        this.blocks.setClearcoatEnabled(!wantLow);
        this.furniture.setClearcoatEnabled(!wantLow);
        this.life.setNightLightsBudget(wantLow ? 2 : 4);
      }
    }
  }

  private markInteracting(): void {
    if (!this.isInteracting) {
      this.isInteracting = true;
      this.applyPixelRatio();
    }
    this.interactSettleTimer = 0.22;
  }

  private syncCamera(alpha: number, dt = 0.016): void {
    if (this.viewMode === 'first_person') {
      const lookAlpha = Math.min(1, alpha * 1.9);
      this.fpYaw += (this.desiredFpYaw - this.fpYaw) * lookAlpha;
      this.fpPitch += (this.desiredFpPitch - this.fpPitch) * lookAlpha;

      const targetEye = this.seatedSlotId ? FP_EYE_SEAT_M : FP_EYE_STAND_M;
      this.fpEyeHeight += (targetEye - this.fpEyeHeight) * Math.min(1, dt * 8 + (alpha >= 1 ? 1 : 0));

      const wantsBob = this.fpMoving && !this.seatedSlotId && this.dailyLiftMode !== 'riding_up' && this.dailyLiftMode !== 'riding_down';
      const targetBobAmp = wantsBob ? (this.running ? 0.036 : 0.022) : 0;
      this.fpBobAmp += (targetBobAmp - this.fpBobAmp) * Math.min(1, dt * 10);
      if (wantsBob) {
        this.fpBobPhase += dt * (this.running ? 13.5 : 9.2);
      }
      const bobY = Math.sin(this.fpBobPhase) * this.fpBobAmp;

      const targetFov = wantsBob && this.running ? FP_FOV_RUN : FP_FOV_WALK;
      const nextFov = this.camera.fov + (targetFov - this.camera.fov) * Math.min(1, dt * 7 + (alpha >= 1 ? 1 : 0));
      if (Math.abs(this.camera.fov - nextFov) > 0.03 || Math.abs(this.camera.near - FP_NEAR) > 0.01) {
        this.camera.fov = nextFov;
        this.camera.near = FP_NEAR;
        this.camera.updateProjectionMatrix();
      }

      const eye = this.getCurrentEyeOrigin();
      let shakeX = 0;
      let shakeY = 0;
      if (this.vehicleBumpShakeT > 0) {
        this.vehicleBumpShakeT = Math.max(0, this.vehicleBumpShakeT - dt);
        const k = Math.pow(this.vehicleBumpShakeT / 0.32, 1.5);
        shakeX = Math.sin(this.vehicleBumpShakeT * 58) * 0.075 * k;
        shakeY = Math.cos(this.vehicleBumpShakeT * 43) * 0.045 * k;
      }
      const eyeY = eye.y + bobY + shakeY;
      this.target.set(eye.x, 0.5, eye.z);
      this.desiredTarget.set(eye.x, 0.5, eye.z);

      const cp = Math.cos(this.fpPitch);
      const sp = Math.sin(this.fpPitch);
      this.camera.position.set(eye.x + shakeX, eyeY, eye.z);
      this.camera.lookAt(eye.x - Math.sin(this.fpYaw) * cp * 12, eyeY + sp * 12, eye.z - Math.cos(this.fpYaw) * cp * 12);
      this.emitFirstPersonHud();
      return;
    }

    this.target.lerp(this.desiredTarget, alpha);
    this.yaw += (this.desiredYaw - this.yaw) * alpha;
    this.pitch += (this.desiredPitch - this.pitch) * alpha;
    this.dist += (this.desiredDist - this.dist) * alpha;

    // Smoothly widen God-view FOV from 34° (street miniature) to 50° (high orbital Earth view) above dist=220m
    const zoomT = THREE.MathUtils.clamp((this.dist - 220) / (MAX_DIST - 220), 0, 1);
    const targetFov = 34 + zoomT * 16;
    const targetNear = 1.5 + THREE.MathUtils.clamp((this.dist - 450) / 1400, 0, 1) * 4.5;
    if (Math.abs(this.camera.fov - targetFov) > 0.05 || Math.abs(this.camera.near - targetNear) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.near = targetNear;
      this.camera.updateProjectionMatrix();
    }

    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    let shakeX = 0;
    let shakeZ = 0;
    if (this.vehicleBumpShakeT > 0) {
      this.vehicleBumpShakeT = Math.max(0, this.vehicleBumpShakeT - dt);
      const k = Math.pow(this.vehicleBumpShakeT / 0.32, 1.5);
      shakeX = Math.sin(this.vehicleBumpShakeT * 58) * 0.14 * k;
      shakeZ = Math.cos(this.vehicleBumpShakeT * 43) * 0.14 * k;
    }
    this.camera.position.set(
      this.target.x + this.dist * cp * Math.sin(this.yaw) + shakeX,
      this.target.y + this.dist * sp,
      this.target.z + this.dist * cp * Math.cos(this.yaw) + shakeZ,
    );
    this.camera.lookAt(this.target);
  }

  private updateAltitudeAtmosphere(elapsed: number): void {
    const camY = Math.max(0, this.camera.position.y);
    const altT = THREE.MathUtils.clamp((camY - 140) / 480, 0, 1);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = this.baseFogNear + altT * 4500;
      this.scene.fog.far = this.baseFogFar + altT * 9500;
    }
    this.liveBgColor.copy(this.baseBgColor).lerp(this.spaceBgColor, altT);
    this.scene.background = this.liveBgColor;
    this.earth.update(elapsed, camY, this.activeTime, this.activeWeather === 'rain');
  }

  private updatePlayer(dt: number, nowMs: number): void {
    // Handle daily panoramic sightseeing ride & 40m rooftop helipad strolling
    if (this.dailyLiftMode === 'riding_up' || this.dailyLiftMode === 'riding_down') {
      const carFloorY = this.towerLift.getCarFloorWorldY();
      this.selfAvatar.root.position.set(TOWER_LIFT.shaftX, carFloorY, TOWER_LIFT.shaftZ);
      this.selfRing.position.set(TOWER_LIFT.shaftX, carFloorY + 0.04, TOWER_LIFT.shaftZ);
      this.selfAvatar.setMoveDirection(0.45, 0.89); // Face SE overlooking the 300m city!
      this.selfAvatar.update(dt, false, false);
      if (this.followPlayer) {
        this.desiredTarget.set(TOWER_LIFT.shaftX, carFloorY + 1.5, TOWER_LIFT.shaftZ);
      }
      if (this.dailyLiftMode === 'riding_up' && this.towerLift.state === 'idle_roof') {
        this.dailyLiftMode = 'roof';
        this.roofPosX = TOWER_LIFT.boardRoofX;
        this.roofPosZ = TOWER_LIFT.boardRoofZ - 1.2;
        this.callbacks.onToast('已抵达 40m 天府科创中心停机坪！可用 WASD 在护栏内自由观景，回电梯口按 E 下楼');
        this.emitAvatarState();
      } else if (this.dailyLiftMode === 'riding_down' && this.towerLift.state === 'idle_ground') {
        this.dailyLiftMode = 'ground';
        const mp = this.worldToMap(TOWER_LIFT.boardGroundX, TOWER_LIFT.boardGroundZ);
        this.playerX = mp.x;
        this.playerY = mp.y;
        this.emitAvatarState();
      }
      return;
    }

    if (this.dailyLiftMode === 'roof') {
      let inX = 0;
      let inZ = 0;
      if (this.keys.has('w') || this.keys.has('arrowup')) inZ += 1;
      if (this.keys.has('s') || this.keys.has('arrowdown')) inZ -= 1;
      if (this.keys.has('a') || this.keys.has('arrowleft')) inX -= 1;
      if (this.keys.has('d') || this.keys.has('arrowright')) inX += 1;
      let movedRoof = false;
      if (inX !== 0 || inZ !== 0) {
        const len = Math.hypot(inX, inZ);
        inX /= len;
        inZ /= len;
        const moveYaw = this.viewMode === 'first_person' ? this.fpYaw : this.yaw;
        const fwdX = -Math.sin(moveYaw);
        const fwdZ = -Math.cos(moveYaw);
        const rightX = Math.cos(moveYaw);
        const rightZ = -Math.sin(moveYaw);
        const wx = fwdX * inZ + rightX * inX;
        const wz = fwdZ * inZ + rightZ * inX;
        const spd = this.running ? PLAYER_RUN_SPEED_MPS : ADULT_WALK_SPEED_MPS * 1.45;
        const next = this.towerLift.clampRoofPosition(this.roofPosX + wx * spd * dt, this.roofPosZ + wz * spd * dt);
        this.roofPosX = next.x;
        this.roofPosZ = next.z;
        this.playerYaw = Math.atan2(wx, wz);
        movedRoof = true;
      }
      this.fpMoving = movedRoof;
      const roofY = this.towerLift.getRoofWalkHeight(this.roofPosX, this.roofPosZ) ?? TOWER_LIFT.roofY;
      this.selfAvatar.root.position.set(this.roofPosX, roofY, this.roofPosZ);
      this.selfRing.position.set(this.roofPosX, roofY + 0.04, this.roofPosZ);
      this.selfAvatar.setMoveDirection(Math.sin(this.playerYaw), Math.cos(this.playerYaw));
      this.selfAvatar.update(dt, movedRoof, this.running);
      if (this.followPlayer) {
        this.desiredTarget.set(this.roofPosX, roofY + 1.1, this.roofPosZ);
      }
      if (movedRoof && nowMs - this.lastSyncAt >= MOVE_SYNC_INTERVAL_MS) {
        this.lastSyncAt = nowMs;
        this.emitAvatarState();
      }
      return;
    }

    const pxPerM = this.getPxPerMeter();
    const speedPx = (this.running ? PLAYER_RUN_SPEED_MPS : ADULT_WALK_SPEED_MPS * 1.45) * pxPerM;
    let moved = false;

    // 1. WASD camera-relative movement (unified walkable grid for 1st-person and 3rd-person)
    let inX = 0;
    let inZ = 0;
    if (this.keys.has('w') || this.keys.has('arrowup')) inZ += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) inZ -= 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) inX -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) inX += 1;

    if (inX !== 0 || inZ !== 0) {
      if (this.seatedSlotId) {
        this.seatedSlotId = null;
        this.seatedSlotLabel = null;
        this.selfAvatar.setSeated(false);
        this.callbacks.onStandRequest?.();
      }
      const len = Math.hypot(inX, inZ);
      inX /= len;
      inZ /= len;
      const moveYaw = this.viewMode === 'first_person' ? this.fpYaw : this.yaw;
      const fwdX = -Math.sin(moveYaw);
      const fwdZ = -Math.cos(moveYaw);
      const rightX = Math.cos(moveYaw);
      const rightZ = -Math.sin(moveYaw);
      const wx = fwdX * inZ + rightX * inX;
      const wz = fwdZ * inZ + rightZ * inX;
      const stepPx = speedPx * dt;
      const candX = this.playerX + wx * stepPx;
      const candY = this.playerY + wz * stepPx;
      if (this.isWalkablePx(candX, candY)) {
        this.playerX = candX;
        this.playerY = candY;
        moved = true;
      } else if (this.isWalkablePx(candX, this.playerY)) {
        this.playerX = candX;
        moved = true;
      } else if (this.isWalkablePx(this.playerX, candY)) {
        this.playerY = candY;
        moved = true;
      }
      this.playerYaw = Math.atan2(wx, wz);
    } else if (this.waypoints.length > 0 || this.route.length > 0) {
      // 2. Follow planned A* walkable path
      if (this.waypoints.length === 0 && this.route.length > 0) {
        const nextStep = this.route.shift()!;
        if (nextStep.type === 'walk') {
          this.waypoints = [...nextStep.waypoints];
        }
      }
      if (this.waypoints.length > 0) {
        const tgt = this.waypoints[0];
        const dx = tgt.x - this.playerX;
        const dy = tgt.y - this.playerY;
        const d = Math.hypot(dx, dy);
        const step = speedPx * dt;
        if (d <= step + 2) {
          this.playerX = tgt.x;
          this.playerY = tgt.y;
          this.waypoints.shift();
        } else {
          this.playerX += (dx / d) * step;
          this.playerY += (dy / d) * step;
        }
        if (d > 0.5) {
          this.playerYaw = Math.atan2(dx, dy);
          if (this.viewMode === 'first_person' && this.draggingMode === 'none' && !this.fpPointerLocked) {
            const walkFpYaw = Math.atan2(-dx, -dy);
            const diff = Math.atan2(Math.sin(walkFpYaw - this.desiredFpYaw), Math.cos(walkFpYaw - this.desiredFpYaw));
            this.desiredFpYaw += diff * Math.min(1, dt * 6);
          }
        }
        moved = true;
        if (this.waypoints.length === 0 && this.route.length === 0 && this.onRouteArrive) {
          const cb = this.onRouteArrive;
          this.onRouteArrive = null;
          cb();
        }
      }
    }

    if (this.resolveDynamicCollisions(dt, inX !== 0 || inZ !== 0 || this.waypoints.length > 0)) {
      moved = true;
    }

    this.fpMoving = moved;
    if (this.viewMode === 'first_person' && !moved) {
      this.playerYaw = Math.atan2(-Math.sin(this.fpYaw), -Math.cos(this.fpYaw));
    }

    const wp = this.mapToWorld(this.playerX, this.playerY);
    const wpY = getDioramaGroundY(wp.x, wp.z);
    this.selfAvatar.root.position.set(wp.x, wpY, wp.z);
    this.selfRing.position.set(wp.x, wpY + 0.03, wp.z);
    this.selfAvatar.setMoveDirection(Math.sin(this.playerYaw), Math.cos(this.playerYaw));
    this.selfAvatar.update(dt, moved, this.running);
    this.selfAvatar.setViewDistance(this.camera.position.distanceTo(this.selfAvatar.root.position));

    if (this.followPlayer) {
      this.desiredTarget.set(wp.x, 0.5, wp.z);
    }

    if (moved || nowMs - this.lastSyncAt > MOVE_SYNC_INTERVAL_MS * 4) {
      if (nowMs - this.lastSyncAt >= MOVE_SYNC_INTERVAL_MS) {
        this.lastSyncAt = nowMs;
        this.emitAvatarState();
        this.callbacks.onLocalMove?.({
          x: Math.round(this.playerX),
          y: Math.round(this.playerY),
          floor: 1,
          yawRad: this.playerYaw,
          moving: moved,
          sprinting: this.running,
        });
      }
    }
  }

  /**
   * Resolves dynamic collisions uniformly for both 1st-person and 3rd-person:
   * 1. Hard anti-clipping against all 15 live vehicles (lateral bump + shake if hit at speed, never drags forward).
   * 2. Elastic soft separation against players, AI residents, and ambient citizens (yields on sustained push so doors never deadlock).
   */
  private resolveDynamicCollisions(dt: number, tryingToMove: boolean): boolean {
    if (this.seatedSlotId || this.dailyLiftMode !== 'ground') return false;
    if (this.vehicleBumpCooldown > 0) this.vehicleBumpCooldown = Math.max(0, this.vehicleBumpCooldown - dt);

    let pushed = false;
    const tryStepWorld = (nx: number, nz: number): boolean => {
      const mp = this.worldToMap(nx, nz);
      if (this.isWalkablePx(mp.x, mp.y)) {
        this.playerX = mp.x;
        this.playerY = mp.y;
        return true;
      }
      if (this.isWalkablePx(mp.x, this.playerY)) {
        this.playerX = mp.x;
        return true;
      }
      if (this.isWalkablePx(this.playerX, mp.y)) {
        this.playerY = mp.y;
        return true;
      }
      return false;
    };

    // 1. Apply decaying lateral knockback from a recent vehicle bump
    if (Math.hypot(this.vehicleKnockVx, this.vehicleKnockVz) > 0.08) {
      const cur = this.mapToWorld(this.playerX, this.playerY);
      if (tryStepWorld(cur.x + this.vehicleKnockVx * dt, cur.z + this.vehicleKnockVz * dt)) {
        pushed = true;
      }
      const decay = Math.exp(-10.5 * dt);
      this.vehicleKnockVx *= decay;
      this.vehicleKnockVz *= decay;
    } else {
      this.vehicleKnockVx = 0;
      this.vehicleKnockVz = 0;
    }

    // 2. Hard vehicle collision boxes (anti-clipping + lateral eject if hit at speed)
    const PLAYER_VEH_RADIUS = 0.44;
    const vehicles = this.life.getVehicleColliders();
    for (let i = 0; i < vehicles.length; i++) {
      const mv = vehicles[i];
      const cur = this.mapToWorld(this.playerX, this.playerY);
      const hit = dioramaPushOutOfCollider(mv.box, cur.x, cur.z, PLAYER_VEH_RADIUS);
      if (!hit) continue;

      if (mv.curSpeed > 3.2 && this.vehicleBumpCooldown <= 0) {
        const laneCoord = mv.roadCenter + mv.laneOffset;
        const halfW = (mv.axis === 'x' ? mv.box.d : mv.box.w) * 0.5;
        const clearDist = halfW + PLAYER_VEH_RADIUS + 0.16;
        if (mv.axis === 'x') {
          let side = cur.z >= laneCoord ? 1 : -1;
          let targetZ = laneCoord + side * clearDist;
          const mp = this.worldToMap(cur.x, targetZ);
          if (!this.isWalkablePx(mp.x, mp.y)) {
            side = -side;
            targetZ = laneCoord + side * clearDist;
          }
          tryStepWorld(cur.x, targetZ);
          this.vehicleKnockVx = 0;
          this.vehicleKnockVz = side * 4.6;
        } else {
          let side = cur.x >= laneCoord ? 1 : -1;
          let targetX = laneCoord + side * clearDist;
          const mp = this.worldToMap(targetX, cur.z);
          if (!this.isWalkablePx(mp.x, mp.y)) {
            side = -side;
            targetX = laneCoord + side * clearDist;
          }
          tryStepWorld(targetX, cur.z);
          this.vehicleKnockVx = side * 4.6;
          this.vehicleKnockVz = 0;
        }
        this.vehicleBumpShakeT = 0.32;
        this.vehicleBumpCooldown = 0.45;
        pushed = true;
      } else {
        if (tryStepWorld(hit.x, hit.z)) pushed = true;
      }
    }

    // 3. Soft person-to-person separation (remote players, outdoor AI residents, ambient citizens)
    const SEP_RADIUS = 0.48;
    const cur = this.mapToWorld(this.playerX, this.playerY);
    let sepX = 0;
    let sepZ = 0;
    let overlapCount = 0;
    const accumSep = (hx: number, hz: number) => {
      const dx = cur.x - hx;
      const dz = cur.z - hz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= SEP_RADIUS * SEP_RADIUS) return;
      const d = Math.sqrt(d2);
      const ov = SEP_RADIUS - d;
      if (d > 1e-4) {
        sepX += (dx / d) * ov;
        sepZ += (dz / d) * ov;
      } else {
        sepX += ov;
      }
      overlapCount++;
    };

    for (const ent of this.remotePlayers.values()) {
      if (ent.snapshot.arcade || ent.snapshot.seatSlotId || ent.snapshot.floor !== 1) continue;
      accumSep(ent.curX, ent.curZ);
    }
    for (const ent of this.residents.values()) {
      if (ent.snapshot.indoors || ent.snapshot.seatSlotId || ent.snapshot.floor !== 1) continue;
      accumSep(ent.curX, ent.curZ);
    }
    const cits = this.life.getActiveCitizenPositions();
    for (let i = 0; i < cits.length; i++) {
      accumSep(cits[i].x, cits[i].z);
    }

    if (overlapCount > 0) {
      if (tryingToMove) {
        this.personPushT = Math.min(1.0, this.personPushT + dt);
      } else {
        this.personPushT = Math.max(0, this.personPushT - dt * 2.5);
      }
      const squeezeScale = 1 - Math.min(0.88, Math.max(0, (this.personPushT - 0.15) / 0.4) * 0.88);
      const gain = Math.min(1, dt * 11) * squeezeScale;
      let moveX = sepX * gain;
      let moveZ = sepZ * gain;
      const mag = Math.hypot(moveX, moveZ);
      if (mag > 0.18) {
        moveX = (moveX / mag) * 0.18;
        moveZ = (moveZ / mag) * 0.18;
      }
      if (mag > 1e-4) {
        const candX = cur.x + moveX;
        const candZ = cur.z + moveZ;
        // Never allow soft person separation to shove the player inside a moving vehicle
        let intoCar = false;
        for (let i = 0; i < vehicles.length; i++) {
          if (dioramaPushOutOfCollider(vehicles[i].box, candX, candZ, PLAYER_VEH_RADIUS)) {
            intoCar = true;
            break;
          }
        }
        if (!intoCar && tryStepWorld(candX, candZ)) {
          pushed = true;
        }
      }
    } else {
      this.personPushT = Math.max(0, this.personPushT - dt * 3.0);
    }

    return pushed;
  }

  private tick = (): void => {
    if (this.destroyed) return;
    this.rafId = requestAnimationFrame(this.tick);

    const rawMs = this.clock.getDelta() * 1000;
    const dt = Math.min(0.05, rawMs / 1000);
    const elapsed = this.clock.elapsedTime;
    const nowMs = performance.now();

    // Breakout owns its own adaptive render scale & 100% frame budget (avoid fighting QUALITY_STEPS!)
    if (this.breakout) {
      this.breakout.update(dt, elapsed);
      this.breakout.render();
      return;
    }

    // 动态分辨率：帧时间连续 2 秒超标降一档；稳定一段时间后试着升回去，升失败就拉长下次等待
    if (rawMs < 1000) this.frameAvgMs = this.frameAvgMs * 0.92 + rawMs * 0.08;
    this.qualityTimer += dt;
    if (this.qualityTimer >= 1) {
      this.qualityTimer = 0;
      if (this.frameAvgMs > 24) {
        this.slowChecks++;
        this.stableChecks = 0;
      } else {
        this.slowChecks = 0;
        this.stableChecks = this.frameAvgMs < 19 ? this.stableChecks + 1 : 0;
      }
      if (this.upTrial) {
        this.upTrial = false;
        if (this.frameAvgMs > 24) {
          this.qualityStep++;
          this.upWait = Math.min(300, this.upWait * 2);
          this.slowChecks = 0;
          this.applyPixelRatio();
        }
      }
      if (this.slowChecks >= 2 && this.qualityStep < QUALITY_STEPS.length - 1) {
        this.qualityStep++;
        this.slowChecks = 0;
        this.upWait = Math.min(300, this.upWait * 2);
        this.applyPixelRatio();
      } else if (this.stableChecks >= this.upWait && this.qualityStep > 0) {
        this.qualityStep--;
        this.stableChecks = 0;
        this.upTrial = true;
        this.applyPixelRatio();
      }
    }

    const nightFactor = this.activeTime === 'night' ? 1 : this.activeTime === 'dusk' ? 0.6 : this.activeTime === 'dawn' ? 0.25 : 0;

    if (this.basketball) {
      this.basketball.update(dt, elapsed, nightFactor);
      this.blocks.update(elapsed);
      this.honor.update(dt, elapsed);
      this.life.update({
        elapsed,
        dt,
        focusX: -10,
        focusZ: -22.5,
        camX: this.camera.position.x,
        camY: this.camera.position.y,
        camZ: this.camera.position.z,
        courtOccupied: true,
        courtLiveView: true,
        courtCheer: this.basketball.getCrowdCheer(),
      });

      // Keep crisp local shadow frustum over B5 east half-court (on-demand refresh only)
      const preset = LIGHTING_PRESETS[this.activeTime];
      const span = 28;
      if (Math.abs(this.sunLight.shadow.camera.right - span) > 4) {
        this.sunLight.shadow.camera.left = -span;
        this.sunLight.shadow.camera.right = span;
        this.sunLight.shadow.camera.top = span;
        this.sunLight.shadow.camera.bottom = -span;
        this.sunLight.shadow.camera.updateProjectionMatrix();
        this.shadowDirty = true;
      }
      this.sunLight.position.set(
        -10 + preset.sunPos[0] * 1.2,
        preset.sunPos[1] * 1.2,
        -22.5 + preset.sunPos[2] * 1.2,
      );
      this.sunLight.target.position.set(-10, 0, -22.5);
      this.sunLight.target.updateMatrixWorld();
      if (this.shadowDirty || this.lastShadowTarget.distanceTo(this.sunLight.target.position) > 6) {
        this.shadowDirty = false;
        this.lastShadowTarget.copy(this.sunLight.target.position);
        this.renderer.shadowMap.needsUpdate = true;
      }

      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.zombiePark.isDefenseActive()) {
      this.zombiePark.update(dt, elapsed, [], nightFactor);
      this.blocks.update(elapsed);
      this.honor.update(dt, elapsed);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.kart) {
      this.kart.update(dt, elapsed);
      this.zombiePark.update(dt, elapsed, [], nightFactor);
      this.blocks.update(elapsed);
      this.honor.update(dt, elapsed);

      const kp = this.kart.getPlayerWorldPos(this.kartShadowPos);
      const preset = LIGHTING_PRESETS[this.activeTime];
      this.sunLight.position.set(
        kp.x + preset.sunPos[0] * 1.4,
        preset.sunPos[1] * 1.4,
        kp.z + preset.sunPos[2] * 1.4,
      );
      this.sunLight.target.position.set(kp.x, 0, kp.z);
      this.sunLight.target.updateMatrixWorld();
      if (this.shadowDirty || kp.distanceTo(this.lastShadowTarget) > 18) {
        this.shadowDirty = false;
        this.lastShadowTarget.copy(kp);
        this.renderer.shadowMap.needsUpdate = true;
      }

      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.drone) {
      this.drone.update(dt, elapsed);
      this.blocks.update(elapsed);
      this.honor.update(dt, elapsed);
      this.life.update({
        elapsed,
        dt,
        focusX: this.target.x,
        focusZ: this.target.z,
        camX: this.camera.position.x,
        camY: this.camera.position.y,
        camZ: this.camera.position.z,
        courtOccupied: false,
      });

      // Keep the 20 AI residents strolling naturally below during aerial flight!
      const lerpK = Math.min(1, dt * 8.5);
      for (const ent of this.residents.values()) {
        ent.curX += (ent.targetX - ent.curX) * lerpK;
        ent.curZ += (ent.targetZ - ent.curZ) * lerpK;
        ent.avatar.root.position.set(ent.curX, getDioramaGroundY(ent.curX, ent.curZ), ent.curZ);
        ent.avatar.setMoveDirection(Math.sin(ent.yawRad), Math.cos(ent.yawRad));
        ent.avatar.update(dt, ent.snapshot.moving, false);
        ent.avatar.setViewDistance(90); // Force crisp low-cost lite skeleton while viewed from aerial altitude
      }

      // Full-city shadow frustum so high-altitude bird's-eye views stay crisp with zero flicker
      const span = 180;
      if (Math.abs(this.sunLight.shadow.camera.right - span) > 6) {
        this.sunLight.shadow.camera.left = -span;
        this.sunLight.shadow.camera.right = span;
        this.sunLight.shadow.camera.top = span;
        this.sunLight.shadow.camera.bottom = -span;
        this.sunLight.shadow.camera.updateProjectionMatrix();
        this.shadowDirty = true;
      }
      if (this.shadowDirty) {
        const preset = LIGHTING_PRESETS[this.activeTime];
        this.sunLight.position.set(preset.sunPos[0] * 1.4, preset.sunPos[1] * 1.4, preset.sunPos[2] * 1.4);
        this.sunLight.target.position.set(0, 0, 0);
        this.sunLight.target.updateMatrixWorld();
        this.shadowDirty = false;
        this.renderer.shadowMap.needsUpdate = true;
      }

      this.updateAltitudeAtmosphere(elapsed);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.parkour) {
      this.parkour.update(dt, elapsed);
      this.zombiePark.update(dt, elapsed, [], nightFactor);
      this.blocks.update(elapsed);
      this.honor.update(dt, elapsed);

      // Keep sun shadow frustum centered around the runner on the real avenue
      const rp = this.selfAvatar.root.position;
      const preset = LIGHTING_PRESETS[this.activeTime];
      this.sunLight.position.set(
        rp.x + preset.sunPos[0] * 1.4,
        preset.sunPos[1] * 1.4,
        rp.z + preset.sunPos[2] * 1.4,
      );
      this.sunLight.target.position.set(rp.x, 0, rp.z);
      this.sunLight.target.updateMatrixWorld();
      if (this.shadowDirty || rp.distanceTo(this.lastShadowTarget) > 18) {
        this.shadowDirty = false;
        this.lastShadowTarget.copy(rp);
        this.renderer.shadowMap.needsUpdate = true;
      }

      this.renderer.render(this.scene, this.camera);
      return;
    }

    // Auto-sync live 1:1 Chengdu real-time lighting every 30s when in 'auto' (skip while Zombie Defense manages its own time)
    if (this.timeOverride === 'auto' && !this.zombieSavedAtmo && nowMs - this.lastTimeCheck > 30_000) {
      this.lastTimeCheck = nowMs;
      const auto = this.resolveAutoTime();
      if (auto !== this.activeTime) this.applyAtmosphere(auto, this.activeWeather);
    }

    if (this.isInteracting) {
      this.interactSettleTimer -= dt;
      if (this.interactSettleTimer <= 0 && this.draggingMode === 'none') {
        this.isInteracting = false;
        this.applyPixelRatio();
      }
    }

    const courtOccupied =
      this.selfArcadeVenue === 'basketball' ||
      [...this.remotePlayers.values()].some((p) => p.snapshot.arcade?.venueId === 'basketball');

    // Advance vehicles, citizens, residents & remote players first so player collision uses exact same-frame boxes
    this.life.update({
      elapsed,
      dt,
      focusX: this.target.x,
      focusZ: this.target.z,
      camX: this.camera.position.x,
      camY: this.camera.position.y,
      camZ: this.camera.position.z,
      courtOccupied,
    });

    // Smoothly interpolate all 20 AI Residents & remote players
    const lerpK = Math.min(1, dt * 8.5);
    let hoverShown = false;
    for (const [rid, ent] of this.residents) {
      const dx = ent.targetX - ent.curX;
      const dz = ent.targetZ - ent.curZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 14) {
        ent.curX = ent.targetX;
        ent.curZ = ent.targetZ;
      } else {
        ent.curX += dx * lerpK;
        ent.curZ += dz * lerpK;
      }
      const entY = getDioramaGroundY(ent.curX, ent.curZ);
      ent.avatar.root.position.set(ent.curX, entY, ent.curZ);
      ent.avatar.setMoveDirection(Math.sin(ent.yawRad), Math.cos(ent.yawRad));
      ent.avatar.update(dt, ent.snapshot.moving || dist > 0.08, false);
      ent.avatar.setViewDistance(this.camera.position.distanceTo(ent.avatar.root.position));
      if (rid === this.hoverResidentId && ent.avatar.root.visible) {
        this.hoverRing.position.set(ent.curX, entY + 0.04, ent.curZ);
        this.hoverRing.visible = true;
        hoverShown = true;
      }
    }
    if (!hoverShown) this.hoverRing.visible = false;

    for (const ent of this.remotePlayers.values()) {
      const dx = ent.targetX - ent.curX;
      const dz = ent.targetZ - ent.curZ;
      if (Math.hypot(dx, dz) > 14) {
        ent.curX = ent.targetX;
        ent.curZ = ent.targetZ;
      } else {
        ent.curX += dx * lerpK;
        ent.curZ += dz * lerpK;
      }
      ent.avatar.root.position.set(ent.curX, getDioramaGroundY(ent.curX, ent.curZ), ent.curZ);
      ent.avatar.setMoveDirection(Math.sin(ent.yawRad), Math.cos(ent.yawRad));
      ent.avatar.update(dt, ent.snapshot.moving || Math.hypot(dx, dz) > 0.08, false);
      ent.avatar.setViewDistance(this.camera.position.distanceTo(ent.avatar.root.position));
    }

    this.updatePlayer(dt, nowMs);

    if (this.destMarkerTimer > 0) {
      this.destMarkerTimer -= dt;
      const s = 0.75 + Math.sin(elapsed * 8) * 0.15;
      this.destMarker.scale.set(s, s, 1);
      if (this.destMarkerTimer <= 0) this.destMarker.visible = false;
    }

    for (const b of this.arcadeBeacons) {
      const pulse = 0.9 + Math.sin(elapsed * 3.2) * 0.14;
      b.ring.scale.set(pulse, pulse, 1);
      b.sprite.position.y = b.baseY + Math.sin(elapsed * 2.4) * 0.16;
    }

    // Update animated world landmarks (barber pole, tower lift, honor plaza & zombie park)
    this.towerLift.update(dt, elapsed, nightFactor);
    this.stagingVehicle.update(elapsed);
    this.blocks.update(elapsed);
    this.honor.update(dt, elapsed);
    this.zombieSpectatorBuf.length = 0;
    const selfWp = this.mapToWorld(this.playerX, this.playerY);
    this.zombieSpectatorBuf.push({ x: selfWp.x, z: selfWp.z });
    for (const ent of this.residents.values()) {
      if (!ent.snapshot.indoors) this.zombieSpectatorBuf.push({ x: ent.curX, z: ent.curZ });
    }
    this.zombiePark.update(dt, elapsed, this.zombieSpectatorBuf, nightFactor);

    this.syncCamera(Math.min(1, dt * 10), dt);
    this.updateAltitudeAtmosphere(elapsed);

    // 阴影贴图按需刷新：只有阴影视锥真的移动/变化时才重渲染（动态角色改用脚下接触阴影）
    const preset = LIGHTING_PRESETS[this.activeTime];
    const span = this.viewMode === 'first_person' ? 68 : THREE.MathUtils.clamp(this.dist * 1.12, 55, 190);
    if (Math.abs(this.sunLight.shadow.camera.right - span) > 6) {
      this.sunLight.shadow.camera.left = -span;
      this.sunLight.shadow.camera.right = span;
      this.sunLight.shadow.camera.top = span;
      this.sunLight.shadow.camera.bottom = -span;
      this.sunLight.shadow.camera.updateProjectionMatrix();
      this.shadowDirty = true;
    }
    this.sunLight.position.set(
      this.target.x + preset.sunPos[0] * 1.4,
      preset.sunPos[1] * 1.4,
      this.target.z + preset.sunPos[2] * 1.4,
    );
    this.sunLight.target.position.set(this.target.x, 0, this.target.z);
    this.sunLight.target.updateMatrixWorld();

    if (this.shadowDirty || this.target.distanceTo(this.lastShadowTarget) > span * 0.2) {
      this.shadowDirty = false;
      this.lastShadowTarget.copy(this.target);
      this.renderer.shadowMap.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);

    // FPS 角标：每 0.5 秒刷新一次，不做逐帧 DOM 写入
    this.fpsFrames++;
    if (nowMs - this.fpsLastAt >= 500) {
      const fps = Math.round((this.fpsFrames * 1000) / Math.max(1, nowMs - this.fpsLastAt));
      if (this.fpsEl) {
        this.fpsEl.textContent = `${fps} FPS · ${this.renderer.getPixelRatio().toFixed(2)}x · ${this.renderer.info.render.calls} DC`;
      }
      this.fpsFrames = 0;
      this.fpsLastAt = nowMs;
    }
  };

  destroy(): void {
    this.destroyed = true;
    this.stopBasketballMode();
    this.stopParkourMode();
    this.stopDroneMode();
    this.stopKartMode();
    this.stopBreakoutMode();
    cancelAnimationFrame(this.rafId);
    this.unbindEvents();
    this.selfAvatar.dispose();
    for (const ent of this.residents.values()) ent.avatar.dispose();
    for (const ent of this.remotePlayers.values()) ent.avatar.dispose();
    for (const obj of [this.selfRing, this.hoverRing, this.destMarker, this.colliderDebug]) {
      if (!obj) continue;
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
    for (const b of this.arcadeBeacons) {
      b.ring.geometry.dispose();
      (b.ring.material as THREE.Material).dispose();
      b.sprite.material.map?.dispose();
      b.sprite.material.dispose();
    }
    this.earth.dispose();
    this.infra.dispose();
    this.blocks.dispose();
    this.furniture.dispose();
    this.life.dispose();
    this.honor.dispose();
    this.skyCoaster.dispose();
    this.towerLift.dispose();
    this.stagingVehicle.dispose();
    this.zombiePark.dispose();
    this.textures.dispose();
    this.sunLight.dispose();
    this.envRT?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.fpsEl?.remove();
    this.fpsEl = null;
  }
}
