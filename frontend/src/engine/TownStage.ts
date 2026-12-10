import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  ADULT_WALK_SPEED_MPS,
  CHAT_APPROACH_MAX_METERS,
  CHAT_WHISPER_RADIUS_PX,
  INTERACT_RADIUS_PX,
  ISO_GRID,
  MultiFloorNavigator,
  PLAYER_RUN_SPEED_MPS,
  computeApproachPoint,
  deriveInteractionSlots,
  findBuildingFloorAtPoint,
  getBuildingBounds,
  getOutfitHex,
  getPropBounds,
  getPropCollisionPolygon,
  isPointInCutaway,
  isoToScreenExact,
  pointInPolygon,
  resolveCircleMovement,
  screenToIso,
  translateBuildingWithDependents,
  type InteractionSlot,
  type NowShowingMovie,
  type PlayerSnapshot,
  type Point,
  type Portal,
  type Prop,
  type ResidentSnapshot,
  type RouteStep,
  type TownMap,
} from '@aitown/shared';
import { AmbientAudio } from './audio.js';
import { Avatar3D } from './avatar3d.js';
import { buildChengduBuilding3D, type Building3DHandle } from './buildings3d.js';
import { buildChengduGround3D } from './ground3d.js';
import { buildChengduStreetscape3D } from './streetscape3d.js';

export type AppMode = 'explore' | 'editor';
export type EditorTool = 'select' | 'draw_polygon' | 'add_landmark' | 'add_portal';

export type SelectionTarget =
  | { kind: 'building'; id: string }
  | { kind: 'prop'; id: string }
  | { kind: 'polygon'; id: string }
  | { kind: 'landmark'; id: string }
  | { kind: 'portal'; id: string }
  | null;

export interface AvatarState {
  x: number;
  y: number;
  floor: number;
  facing: 'down' | 'up' | 'left' | 'right';
}

export type NearAction =
  | { kind: 'portal'; portal: Portal; label: string }
  | { kind: 'slot'; slot: InteractionSlot; label: string }
  | { kind: 'resident'; resident: ResidentSnapshot; label: string }
  | { kind: 'bulletin'; label: string }
  | { kind: 'stand'; label: string }
  | null;

interface LocalMoveEvent {
  x: number;
  y: number;
  floor: number;
  yawRad: number;
  moving: boolean;
  sprinting: boolean;
  teleport?: boolean;
}

export interface StageCallbacks {
  onAvatarChange: (state: AvatarState) => void;
  onNearActionChange: (action: NearAction) => void;
  onSelect: (selection: SelectionTarget) => void;
  onMapCommit: (map: TownMap) => void;
  onToast: (message: string) => void;
  onDraftCountChange: (count: number) => void;
  onLocalMove?: (move: LocalMoveEvent) => void;
  onPortalUse?: (portal: Portal) => void;
  onSitRequest?: (slotId: string) => void;
  onStandRequest?: () => void;
  onResidentInteract?: (resident: ResidentSnapshot) => void;
  onOpenBulletinBoard?: () => void;
}

type BuildingVisual = Building3DHandle;

interface PropVisual {
  group: THREE.Group;
  cardMesh: THREE.Mesh;
  cardMat: THREE.MeshBasicMaterial;
  shadowMesh: THREE.Mesh;
  glbContainer: THREE.Group;
  loadedModelUrl: string | null;
  isRooftop: boolean;
  isSmallDetail: boolean;
  hostBuildingId: string | null;
}

const SMALL_DETAIL_PROP_PRESETS = new Set<Prop['preset']>([
  'shrub_boxwood',
  'shrub_photinia',
  'shrub_bougainvillea',
  'shrub_fern',
  'bike_qingju',
  'bike_meituan',
  'bike_hellobike',
  'trash_bin',
  'fire_hydrant',
  'utility_box',
  'fitness_walker',
  'bench',
  'stone_table',
  'dance_speaker',
  'delivery_scooter',
]);

function freezeStaticGroup(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
  });
}

interface RemoteAvatarVisual {
  avatar: Avatar3D;
  curX: number;
  curY: number;
  targetX: number;
  targetY: number;
  floor: number;
  moving: boolean;
  sprinting: boolean;
  displayName: string;
  outfitColor: string;
  seatSlotId: string | null;
  seatStatus: string | null;
}

interface ResidentAvatarVisual {
  avatar: Avatar3D;
  snapshot: ResidentSnapshot;
  curX: number;
  curY: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  interpElapsedMs: number;
  interpDurationMs: number;
  lastMoveSnapAt: number;
  labelKey: string;
}

const YAW_RAD = (ISO_GRID.yawDeg * Math.PI) / 180;
const DEFAULT_PERSP_PITCH_RAD = 0.46;
const MIN_PERSP_PITCH_RAD = 0.14;
const MAX_PERSP_PITCH_RAD = 1.24;
const PITCH_RAD = (ISO_GRID.pitchDeg * Math.PI) / 180;
const CAM_DIR = new THREE.Vector3(
  Math.sin(YAW_RAD) * Math.cos(PITCH_RAD),
  Math.sin(PITCH_RAD),
  Math.cos(YAW_RAD) * Math.cos(PITCH_RAD),
).normalize();

const textureLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();
const textureCache = new Map<string, THREE.Texture>();
const glbCache = new Map<string, Promise<THREE.Group | null>>();

const PROP_REAL_HEIGHT_METERS: Partial<Record<Prop['preset'], number>> = {
  bus_stop: 2.55,
  bench: 0.92,
  police_car: 1.58,
  snack_cart: 2.25,
  parcel_locker: 2.15,
  tea_stall: 2.45,
  delivery_scooter: 1.18,
  bike_qingju: 1.05,
  bike_meituan: 1.05,
  bike_hellobike: 1.05,
  ice_jelly_tricycle: 1.95,
  vending_machine: 1.95,
  fitness_walker: 1.48,
  mahjong_table: 0.85,
  trash_bin: 1.02,
  utility_box: 1.55,
  fire_hydrant: 0.85,
  plane_tree: 8.8,
  ficus_tree: 8.0,
  ginkgo_tree: 9.2,
  bamboo_clump: 4.5,
  shrub_boxwood: 0.72,
  shrub_photinia: 0.82,
  shrub_bougainvillea: 0.9,
  shrub_fern: 0.38,
};

const PRESET_MODEL_ALIAS: Partial<Record<Prop['preset'], string>> = {
  bench: '/assets/models/park_bench.glb',
  ice_jelly_tricycle: '/assets/models/bingfen_tricycle.glb',
  mahjong_table: '/assets/models/teahouse_mahjong_set.glb',
  plane_tree: '/assets/models/tree_plane.glb',
  ficus_tree: '/assets/models/tree_ficus.glb',
  ginkgo_tree: '/assets/models/tree_ginkgo.glb',
};

function resolvePropModelUrl(prop: Prop): string {
  return prop.modelUrl ?? PRESET_MODEL_ALIAS[prop.preset] ?? `/assets/models/${prop.preset}.glb`;
}

function getCachedTexture(url: string): THREE.Texture {
  const cached = textureCache.get(url);
  if (cached) return cached;
  const tex = textureLoader.load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  textureCache.set(url, tex);
  return tex;
}

function loadCachedGlb(url: string): Promise<THREE.Group | null> {
  let p = glbCache.get(url);
  if (!p) {
    p = gltfLoader
      .loadAsync(url)
      .then((gltf) => gltf.scene)
      .catch(() => null);
    glbCache.set(url, p);
  }
  return p.then((scene) => (scene ? scene.clone(true) : null));
}

function makeBadgeTexture(text: string, bg: string, border: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 56;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(6, 6, 244, 44, 14);
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.slice(0, 10), 128, 29);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFallbackPropTexture(name: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
  ctx.beginPath();
  ctx.roundRect(14, 24, 132, 118, 16);
  ctx.fill();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 20px "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 6), 80, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildProcedural3DProp(prop: Prop): THREE.Group | null {
  if (prop.preset === 'stone_table') {
    const g = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xc2bcb2, roughness: 0.85 });
    const topMat = new THREE.MeshStandardMaterial({ color: 0xd6d0c4, roughness: 0.78 });
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.66, 12), stoneMat);
    ped.position.y = 0.33;
    ped.castShadow = true;
    ped.receiveShadow = true;
    g.add(ped);
    const tabletop = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.54, 0.1, 16), topMat);
    tabletop.position.y = 0.71;
    tabletop.castShadow = true;
    tabletop.receiveShadow = true;
    g.add(tabletop);
    // Subtle carved Xiangqi grid border on tabletop
    const grid = new THREE.Mesh(
      new THREE.PlaneGeometry(0.56, 0.56),
      new THREE.MeshBasicMaterial({ color: 0x6b6257, wireframe: true }),
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = 0.765;
    g.add(grid);
    for (const [sx, sz] of [[-0.86, 0], [0.86, 0], [0, -0.86], [0, 0.86]] as const) {
      const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.42, 10), stoneMat);
      stool.position.set(sx, 0.21, sz);
      stool.castShadow = true;
      stool.receiveShadow = true;
      g.add(stool);
    }
    return g;
  }
  if (prop.preset === 'street_lamp') {
    const g = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2f3640, roughness: 0.45, metalness: 0.65 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.55, 10), poleMat);
    base.position.y = 0.275;
    base.castShadow = true;
    g.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 4.1, 10), poleMat);
    pole.position.y = 2.3;
    pole.castShadow = true;
    g.add(pole);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1.15, 8), poleMat);
    arm.rotation.z = Math.PI / 2.4;
    arm.position.set(0.45, 4.35, 0);
    arm.castShadow = true;
    g.add(arm);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.24), poleMat);
    head.position.set(0.95, 4.46, 0);
    head.castShadow = true;
    g.add(head);
    const bulb = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.05, 0.18),
      new THREE.MeshBasicMaterial({ color: 0xfff3cf }),
    );
    bulb.position.set(0.95, 4.38, 0);
    g.add(bulb);
    return g;
  }
  if (prop.preset === 'bulletin_board') {
    const g = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e40af, roughness: 0.45, metalness: 0.3 });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.55 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.65 });
    for (const sx of [-0.72, 0.72]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.05, 8), postMat);
      post.position.set(sx, 1.025, 0);
      post.castShadow = true;
      g.add(post);
    }
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.56, 1.02, 0.14), frameMat);
    board.position.set(0, 1.38, 0);
    board.castShadow = true;
    g.add(board);
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 160);
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(0, 0, 256, 36);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('幸福社区公示栏', 128, 25);
    ctx.fillStyle = '#334155';
    ctx.fillRect(18, 52, 102, 86);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(132, 52, 106, 86);
    const boardTex = new THREE.CanvasTexture(c);
    boardTex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.88), new THREE.MeshBasicMaterial({ map: boardTex }));
    face.position.set(0, 1.38, 0.075);
    g.add(face);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.1, 0.56), roofMat);
    roof.position.set(0, 2.04, 0);
    roof.castShadow = true;
    g.add(roof);
    return g;
  }
  if (prop.preset === 'dance_speaker') {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.3 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.68, 0.34), bodyMat);
    box.position.y = 0.38;
    box.castShadow = true;
    g.add(box);
    const woofer = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.14, 18),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide }),
    );
    woofer.position.set(0, 0.34, 0.175);
    g.add(woofer);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.04), bodyMat);
    handle.position.set(0, 0.84, -0.1);
    g.add(handle);
    return g;
  }
  return null;
}

function makeSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(12, 16, 24, 0.42)');
  grad.addColorStop(0.55, 'rgba(12, 16, 24, 0.18)');
  grad.addColorStop(1, 'rgba(12, 16, 24, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function groundHeightAt(u: number, w: number, floor: number): number {
  if (floor !== 1) return 0.02;
  // 玉林七巷健身小广场 (0.08m raised granite)
  if (u >= 105 && u <= 146 && w >= 170 && w <= 208) return 0.09;
  // 玉林综合市场社区篮球场 & 玉林小学操场 (0.06m)
  if (u >= 104 && u <= 148 && w >= 280 && w <= 314) return 0.07;
  if (u >= 123 && u <= 186 && w >= 48 && w <= 126) return 0.07;
  return 0.02;
}

export class TownStage {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private resizeObserver: ResizeObserver;

  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;

  private groundGroup: THREE.Group | null = null;
  private streetscapeGroup: THREE.Group | null = null;
  private entityGroup = new THREE.Group();
  private remoteGroup = new THREE.Group();
  private nightLightsGroup = new THREE.Group();
  private pathGroup = new THREE.Group();
  private overlayGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();

  private buildingVisuals = new Map<string, BuildingVisual>();
  private propVisuals = new Map<string, PropVisual>();
  private remoteAvatars = new Map<string, RemoteAvatarVisual>();
  private residentAvatars = new Map<string, ResidentAvatarVisual>();
  private availableModels = new Set<string>();
  private softShadowTex = makeSoftShadowTexture();

  private map: TownMap;
  private navigator: MultiFloorNavigator;
  private interactionSlots: InteractionSlot[] = [];
  private occupiedSlots = new Map<string, string>(); // slotId -> accountId
  private callbacks: StageCallbacks;
  private audio = new AmbientAudio();

  private mode: AppMode = 'explore';
  private editorTool: EditorTool = 'select';
  private editorFloor = 1;
  private selection: SelectionTarget = null;
  private isNight = false;
  private cutawayAll = false;
  private runMode = false;
  private showGhost = true;
  private ghostSide: 'left' | 'right' = 'right';

  private selfAccountId: string | null = null;
  private selfDisplayName = '';
  private avatar: Avatar3D;
  private avatarX = 0;
  private avatarY = 0;
  private avatarFloor = 1;
  private avatarFacing: AvatarState['facing'] = 'down';
  private seatedSlot: InteractionSlot | null = null;
  private pendingSitSlotId: string | null = null;
  private approachTarget: {
    x: number;
    y: number;
    floor: number;
    track?: { kind: 'resident' | 'player'; id: string; autoSelectOnArrive?: boolean };
  } | null = null;
  private nearAction: NearAction = null;

  private route: RouteStep[] = [];
  private currentWaypoints: Point[] = [];
  private routeStuckSec = 0;
  private activeCutawayIds = new Set<string>();

  private camX = 1800;
  private camY = 1400;
  private zoom = 1.0;
  private cameraYawRad = YAW_RAD;
  private cameraPitchRad = DEFAULT_PERSP_PITCH_RAD;
  private cameraFree = false;

  private keys = new Set<string>();
  private isPanning = false;
  private isOrbiting = false;
  private orbitStartX = 0;
  private orbitStartY = 0;
  private orbitStartYaw = YAW_RAD;
  private orbitStartPitch = DEFAULT_PERSP_PITCH_RAD;
  private isLeftDragChecking = false;
  private leftDownScreen = { x: 0, y: 0 };
  private panStartScreen = { x: 0, y: 0 };
  private panStartCamIso = { u: 0, w: 0 };

  private draggingEntity: {
    kind: 'building' | 'prop' | 'landmark' | 'portal' | 'vertex';
    id: string;
    vertexIndex?: number;
    lastWorld: Point;
    moved: boolean;
  } | null = null;
  private draftPolygon: Point[] = [];

  private rafId = 0;
  private lastTime = 0;
  private lastUiSync = 0;
  private lastUiKey = '';
  private smallDetailsHidden = false;

  private cinemaMovies: NowShowingMovie[] = [];
  private cinemaPosterImages = new Map<string, HTMLImageElement>();
  private cinemaCanvas: HTMLCanvasElement | null = null;
  private cinemaTexture: THREE.CanvasTexture | null = null;
  private cinemaSlideIndex = 0;
  private cinemaLastRotateAt = 0;
  private lastNetSync = 0;
  private lastNetKey = '';
  private lastShadowSnapU = -9999;
  private lastShadowSnapW = -9999;
  private shadowFrameCounter = 0;
  private destroyed = false;

  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private constructor(container: HTMLElement, map: TownMap, callbacks: StageCallbacks) {
    this.container = container;
    this.map = map;
    this.callbacks = callbacks;
    this.navigator = new MultiFloorNavigator(map);
    this.interactionSlots = deriveInteractionSlots(map);

    const spawn = map.landmarks.find((l) => l.id === 'lm_plaza_center') ?? { x: 1998, y: 1649, floor: 1 };
    this.avatarX = spawn.x;
    this.avatarY = spawn.y;
    this.avatarFloor = spawn.floor;
    this.camX = this.avatarX;
    this.camY = this.avatarY - 40;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    // Cap pixelRatio at 1.25 so high-DPI Windows scaling stays crisp without overloading Intel UHD iGPUs
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    this.renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    // Crisp architectural shadows with throttled on-demand updates (zero stutter during smooth 360° orbit/pan)
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xcde2f4);
    this.scene.fog = new THREE.Fog(0xd7e6f2, 175, 430);

    // Bright HDR-range procedural Sky-Ground IBL so ACES Filmic yields crisp, luminous daylight vibrancy
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(20, 16, 12),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        uniforms: {},
        vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec3 vPos; void main() {
          float h = clamp(normalize(vPos).y * 0.5 + 0.5, 0.0, 1.0);
          vec3 ground = vec3(0.68, 0.70, 0.72);
          vec3 horizon = vec3(1.14, 1.16, 1.20);
          vec3 zenith = vec3(0.86, 1.00, 1.20);
          vec3 col = h < 0.48 ? mix(ground, horizon, h / 0.48) : mix(horizon, zenith, (h - 0.48) / 0.52);
          gl_FragColor = vec4(col, 1.0);
        }`,
      }),
    );
    envScene.add(skyDome);
    this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    skyDome.geometry.dispose();
    (skyDome.material as THREE.Material).dispose();
    pmrem.dispose();

    const initW = container.clientWidth || 1280;
    const initH = Math.max(1, container.clientHeight || 720);
    this.camera = new THREE.PerspectiveCamera(44, initW / initH, 0.5, 850);

    this.hemiLight = new THREE.HemisphereLight(0xf6faff, 0xb8b1a5, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4e0, 1.95);
    this.sunLight.position.set(85, 130, 55);
    this.sunLight.target.position.set(38, 0, 50);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.left = -44;
    this.sunLight.shadow.camera.right = 44;
    this.sunLight.shadow.camera.top = 44;
    this.sunLight.shadow.camera.bottom = -44;
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 260;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.sunLight.shadow.radius = 2.4;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.updateCameraProjection();

    this.fillLight = new THREE.DirectionalLight(0xdcebff, 0.34);
    this.fillLight.position.set(-80, 55, -50);
    this.scene.add(this.fillLight);

    this.scene.add(this.entityGroup);
    this.scene.add(this.remoteGroup);
    this.scene.add(this.nightLightsGroup);
    this.scene.add(this.pathGroup);
    this.scene.add(this.overlayGroup);
    this.scene.add(this.ghostGroup);

    this.avatar = new Avatar3D(this.availableModels);
    this.scene.add(this.avatar.root);
    this.syncAvatarTransform();

    this.buildScaleGhost();
    this.rebuildGround();
    this.rebuildScene();
    this.rebuildNightLights();
    this.applyLighting();

    void this.fetchAvailableModels();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    this.bindEvents();

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    this.emitAvatarState();
  }

  static async create(
    container: HTMLElement,
    map: TownMap,
    callbacks: StageCallbacks,
  ): Promise<TownStage> {
    return new TownStage(container, map, callbacks);
  }

  private async fetchAvailableModels(): Promise<void> {
    try {
      const res = await fetch('/api/models');
      if (!res.ok) return;
      const data = (await res.json()) as { models?: string[] };
      if (!data.models || this.destroyed) return;
      this.availableModels = new Set(data.models);
      this.avatar.loadIfAvailable(this.availableModels);
      for (const remote of this.remoteAvatars.values()) {
        remote.avatar.loadIfAvailable(this.availableModels);
      }
      for (const resident of this.residentAvatars.values()) {
        resident.avatar.loadIfAvailable(this.availableModels);
      }
      this.upgradeAvailablePropModels();
      const hasWorldGlb = data.models.some((m) => m.includes('/bldg_') || m.includes('/tree_'));
      if (hasWorldGlb) {
        this.rebuildGround();
        this.rebuildScene();
      }
    } catch {
      // Offline or static-only mode
    }
  }

  private upgradeAvailablePropModels(): void {
    for (const prop of this.map.props) {
      const modelUrl = resolvePropModelUrl(prop);
      if (!this.availableModels.has(modelUrl)) continue;
      const vis = this.propVisuals.get(prop.id);
      if (!vis || vis.loadedModelUrl === modelUrl) continue;
      vis.loadedModelUrl = modelUrl;
      void this.attachGlbToProp(prop, vis, modelUrl);
    }
  }

  private async attachGlbToProp(prop: Prop, vis: PropVisual, modelUrl: string): Promise<void> {
    const model = await loadCachedGlb(modelUrl);
    if (!model || this.destroyed) return;
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const baseH = PROP_REAL_HEIGHT_METERS[prop.preset] ?? prop.height / ISO_GRID.pxPerMeter;
    const targetH = baseH * prop.scale;
    const s = targetH / Math.max(0.05, size.y);
    model.scale.setScalar(s);
    model.position.set(-center.x * s, -box.min.y * s, -center.z * s);
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    vis.glbContainer.clear();
    vis.glbContainer.add(model);
    vis.glbContainer.rotation.y = ((prop.rotationDeg ?? 0) * Math.PI) / 180;
    vis.cardMesh.visible = false;
    vis.shadowMesh.visible = false;
  }

  private handleResize(): void {
    if (this.destroyed) return;
    const w = this.container.clientWidth || 1280;
    const h = Math.max(1, this.container.clientHeight || 720);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateCameraProjection();
  }

  private updateCameraProjection(): void {
    this.syncZoomLod();

    const iso = screenToIso(this.camX, this.camY);
    const target = new THREE.Vector3(iso.u, 1.35, iso.w);
    const camDist = Math.max(7.5, Math.min(185, 36 / this.zoom));
    const cosP = Math.cos(this.cameraPitchRad);
    const camDir = new THREE.Vector3(
      Math.sin(this.cameraYawRad) * cosP,
      Math.sin(this.cameraPitchRad),
      Math.cos(this.cameraYawRad) * cosP,
    ).normalize();
    this.camera.position.copy(target).addScaledVector(camDir, camDist);
    if (this.camera.position.y < 1.3) this.camera.position.y = 1.3;
    this.camera.lookAt(target);

    // Keep sun fixed to world compass (shadows stay rock-steady during 360° orbit!) & refresh shadow map only when shifted > 4m or periodically
    if (this.sunLight) {
      const snapU = Math.round(iso.u / 4) * 4;
      const snapW = Math.round(iso.w / 4) * 4;
      this.shadowFrameCounter++;
      if (snapU !== this.lastShadowSnapU || snapW !== this.lastShadowSnapW) {
        this.lastShadowSnapU = snapU;
        this.lastShadowSnapW = snapW;
        this.sunLight.target.position.set(snapU, 0, snapW);
        this.sunLight.position.set(snapU + 56, 108, snapW + 48);
        this.sunLight.target.updateMatrixWorld();
        this.renderer.shadowMap.needsUpdate = true;
      } else if (!this.isOrbiting && !this.isPanning && this.shadowFrameCounter % 4 === 0) {
        // Gentle 15Hz shadow refresh for walking avatars without stuttering orbit/pan!
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
  }

  private screenClientToWorld2D(clientX: number, clientY: number): Point {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1);
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, hit)) {
      return isoToScreenExact(hit.x, hit.z);
    }
    return { x: this.camX, y: this.camY };
  }

  private buildScaleGhost(): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.45,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 1.4, 12), mat);
    body.position.y = 0.7;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), mat);
    head.position.y = 1.58;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.42, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    this.ghostGroup.add(body, head, ring);
    this.ghostGroup.visible = false;
  }

  private rebuildGround(): void {
    if (this.groundGroup) this.scene.remove(this.groundGroup);
    if (this.streetscapeGroup) this.scene.remove(this.streetscapeGroup);
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.groundGroup = buildChengduGround3D(this.map, maxAniso);
    this.groundGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.receiveShadow = true;
    });
    this.streetscapeGroup = buildChengduStreetscape3D(this.map, this.availableModels);
    freezeStaticGroup(this.groundGroup);
    freezeStaticGroup(this.streetscapeGroup);
    this.scene.add(this.groundGroup);
    this.scene.add(this.streetscapeGroup);
    this.applyZoomLodVisibility(this.zoom < 0.62);
    this.renderer.shadowMap.needsUpdate = true;
  }

  private syncZoomLod(): void {
    const shouldHide = this.zoom < 0.62;
    if (shouldHide === this.smallDetailsHidden) return;
    this.applyZoomLodVisibility(shouldHide);
  }

  private applyZoomLodVisibility(hide: boolean): void {
    this.smallDetailsHidden = hide;
    if (this.streetscapeGroup) {
      this.streetscapeGroup.traverse((obj) => {
        if (obj.userData.smallDetail) obj.visible = !hide;
      });
    }
    for (const vis of this.propVisuals.values()) {
      if (vis.isSmallDetail) vis.group.visible = !hide;
    }
  }

  private rebuildNightLights(): void {
    this.nightLightsGroup.clear();
    const lampPresets = new Set(['street_lamp', 'bus_stop', 'snack_cart', 'tea_stall', 'vending_machine', 'police_car']);
    for (const p of this.map.props) {
      if (!lampPresets.has(p.preset)) continue;
      const { u, w } = screenToIso(p.x, p.y);
      const isPolice = p.preset === 'police_car';
      const isCool = p.preset === 'bus_stop' || p.preset === 'vending_machine';
      const color = isPolice ? 0x38bdf8 : isCool ? 0xdbeafe : 0xffb85c;
      const intensity = p.preset === 'street_lamp' ? 10 : 6;
      const light = new THREE.PointLight(color, intensity, 15, 1.8);
      light.position.set(u, p.preset === 'street_lamp' ? 4.2 : 2.1, w);
      this.nightLightsGroup.add(light);

      const glow = new THREE.Mesh(
        new THREE.CircleGeometry(p.preset === 'street_lamp' ? 3.2 : 2.0, 20),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false }),
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(u, 0.05, w);
      this.nightLightsGroup.add(glow);
    }
    this.nightLightsGroup.visible = this.isNight;
  }

  private applyLighting(): void {
    if (this.isNight) {
      this.scene.background = new THREE.Color(0x111c30);
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(0x111c30);
      this.scene.environmentIntensity = 0.22;
      this.renderer.toneMappingExposure = 1.02;
      this.hemiLight.color.setHex(0x4b689c);
      this.hemiLight.groundColor.setHex(0x1f2b3d);
      this.hemiLight.intensity = 0.62;
      this.sunLight.color.setHex(0x9bc0f0);
      this.sunLight.intensity = 0.55;
      this.fillLight.intensity = 0.2;
    } else {
      this.scene.background = new THREE.Color(0xcde2f4);
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(0xd7e6f2);
      this.scene.environmentIntensity = 0.72;
      this.renderer.toneMappingExposure = 1.06;
      this.hemiLight.color.setHex(0xf2f8ff);
      this.hemiLight.groundColor.setHex(0xb4aca0);
      this.hemiLight.intensity = 0.96;
      this.sunLight.color.setHex(0xfff4e0);
      this.sunLight.intensity = 1.92;
      this.fillLight.intensity = 0.28;
    }
    this.nightLightsGroup.visible = this.isNight;
    const tint = this.isNight ? new THREE.Color(0x7d92b8) : new THREE.Color(0xffffff);
    for (const vis of this.buildingVisuals.values()) {
      vis.setNight(this.isNight);
    }
    for (const vis of this.propVisuals.values()) {
      vis.cardMat.color.copy(tint);
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private rebuildScene(): void {
    this.entityGroup.clear();
    this.buildingVisuals.clear();
    this.propVisuals.clear();
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    for (const b of this.map.buildings) {
      const handle = buildChengduBuilding3D(b, maxAniso, this.availableModels);
      handle.setNight(this.isNight);
      this.entityGroup.add(handle.group);
      this.buildingVisuals.set(b.id, handle);
    }

    for (const p of this.map.props) {
      const group = new THREE.Group();
      const iso = screenToIso(p.x, p.y);
      const isRooftop = p.preset.startsWith('rooftop_');
      const isShrub = p.preset.startsWith('shrub_');
      const propY = isRooftop ? 0.06 : isShrub ? 0.24 : groundHeightAt(iso.u, iso.w, p.floor);

      group.position.set(iso.u, propY, iso.w);
      if (isRooftop) group.position.addScaledVector(CAM_DIR, 14);

      const wM = (p.width * p.scale) / ISO_GRID.orthoScalePxPerMeter;
      const hM = (p.height * p.scale) / ISO_GRID.pxPerMeter;
      const procedural3D = !p.texture ? buildProcedural3DProp(p) : null;
      const tex = p.texture ? getCachedTexture(p.texture) : makeFallbackPropTexture(p.name);

      const cardGeo = new THREE.PlaneGeometry(wM, hM);
      cardGeo.translate(0, hM / 2, 0);
      const cardMat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        alphaTest: 0.1,
        side: THREE.DoubleSide,
      });
      const cardMesh = new THREE.Mesh(cardGeo, cardMat);
      cardMesh.rotation.y = YAW_RAD;
      cardMesh.visible = !procedural3D;
      group.add(cardMesh);

      const shadowMesh = new THREE.Mesh(
        new THREE.CircleGeometry(Math.max(0.35, wM * 0.28), 20),
        new THREE.MeshBasicMaterial({
          map: this.softShadowTex,
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
        }),
      );
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.scale.set(1.05, 0.68, 1);
      shadowMesh.position.set(0, 0.018, 0);
      shadowMesh.visible = !isRooftop && !isShrub && !procedural3D;
      group.add(shadowMesh);

      const glbContainer = new THREE.Group();
      glbContainer.rotation.y = ((p.rotationDeg ?? 0) * Math.PI) / 180;
      if (procedural3D) glbContainer.add(procedural3D);
      group.add(glbContainer);

      this.entityGroup.add(group);
      const vis: PropVisual = {
        group,
        cardMesh,
        cardMat,
        shadowMesh,
        glbContainer,
        loadedModelUrl: null,
        isRooftop,
        isSmallDetail: SMALL_DETAIL_PROP_PRESETS.has(p.preset),
        hostBuildingId: p.buildingId,
      };
      if (vis.isSmallDetail && this.smallDetailsHidden) {
        group.visible = false;
      }
      this.propVisuals.set(p.id, vis);

      const modelUrl = resolvePropModelUrl(p);
      if (this.availableModels.has(modelUrl)) {
        vis.loadedModelUrl = modelUrl;
        void this.attachGlbToProp(p, vis, modelUrl);
      }
    }

    this.buildCinemaPosterStand();
    this.applyLighting();
    this.rebuildEditorOverlays();
  }

  private buildCinemaPosterStand(): void {
    const mall = this.map.buildings.find((b) => b.id === 'bldg_mall_complex');
    if (!mall) return;

    if (!this.cinemaCanvas) {
      this.cinemaCanvas = document.createElement('canvas');
      this.cinemaCanvas.width = 328;
      this.cinemaCanvas.height = 504;
      this.cinemaTexture = new THREE.CanvasTexture(this.cinemaCanvas);
      this.cinemaTexture.colorSpace = THREE.SRGBColorSpace;
      this.cinemaTexture.minFilter = THREE.LinearFilter;
      this.cinemaTexture.magFilter = THREE.LinearFilter;
    }

    const stand = new THREE.Group();
    const mallSe = mall.basePolygon?.[2];
    const mallSeIso = mallSe ? screenToIso(mallSe.x, mallSe.y) : { u: 340, w: 86 };
    const standU = mallSeIso.u + 1.8;
    const standW = mallSeIso.w + 1.4;
    stand.position.set(standU, groundHeightAt(standU, standW, 1), standW);

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e2430,
      roughness: 0.45,
      metalness: 0.35,
    });
    const crownMat = new THREE.MeshStandardMaterial({
      color: 0x9f1239,
      roughness: 0.35,
      metalness: 0.2,
    });

    const base = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.16, 0.56), frameMat);
    base.position.y = 0.08;
    base.castShadow = true;
    base.receiveShadow = true;
    stand.add(base);

    const body = new THREE.Mesh(new THREE.BoxGeometry(1.82, 2.76, 0.24), frameMat);
    body.position.y = 1.54;
    body.castShadow = true;
    body.receiveShadow = true;
    stand.add(body);

    const crown = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.14, 0.3), crownMat);
    crown.position.y = 2.97;
    crown.castShadow = true;
    stand.add(crown);

    const screenMat = new THREE.MeshBasicMaterial({ map: this.cinemaTexture });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 2.55), screenMat);
    screen.position.set(0, 1.55, 0.128);
    stand.add(screen);

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.15, 20),
      new THREE.MeshBasicMaterial({ map: this.softShadowTex, transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(1.25, 0.65, 1);
    shadow.position.set(0.14, 0.03, 0.1);
    stand.add(shadow);

    this.entityGroup.add(stand);
    this.redrawCinemaPosterCanvas();
  }

  private redrawCinemaPosterCanvas(): void {
    const canvas = this.cinemaCanvas;
    const tex = this.cinemaTexture;
    if (!canvas || !tex) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);

    // Top marquee header
    const headerGrad = ctx.createLinearGradient(0, 0, W, 0);
    headerGrad.addColorStop(0, '#881337');
    headerGrad.addColorStop(1, '#be123c');
    ctx.fillStyle = headerGrad;
    ctx.fillRect(0, 0, W, 46);

    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(20, 23, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fff7ed';
    ctx.font = 'bold 20px "Noto Sans SC", "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('太平洋电影院 · 正在热映', 34, 24);

    const movie = this.cinemaMovies[this.cinemaSlideIndex % Math.max(1, this.cinemaMovies.length)];
    const posterY = 50;
    const posterH = 356;

    if (!movie) {
      const bg = ctx.createLinearGradient(0, posterY, W, H);
      bg.addColorStop(0, '#1e293b');
      bg.addColorStop(1, '#0f172a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, posterY, W, H - posterY);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 22px "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('实时片单同步中…', W / 2, posterY + posterH / 2);
      tex.needsUpdate = true;
      return;
    }

    const img = movie.posterPath ? this.cinemaPosterImages.get(movie.id) : undefined;
    if (img && img.complete && img.naturalWidth > 0) {
      // Aspect-fill cover crop into poster viewport
      const imgAspect = img.naturalWidth / img.naturalHeight;
      const boxAspect = W / posterH;
      let sx = 0;
      let sy = 0;
      let sw = img.naturalWidth;
      let sh = img.naturalHeight;
      if (imgAspect > boxAspect) {
        sw = img.naturalHeight * boxAspect;
        sx = (img.naturalWidth - sw) / 2;
      } else {
        sh = img.naturalWidth / boxAspect;
        sy = (img.naturalHeight - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, posterY, W, posterH);
    } else {
      const cardGrad = ctx.createLinearGradient(0, posterY, W, posterY + posterH);
      cardGrad.addColorStop(0, '#312e81');
      cardGrad.addColorStop(0.55, '#1e1b4b');
      cardGrad.addColorStop(1, '#4c0519');
      ctx.fillStyle = cardGrad;
      ctx.fillRect(0, posterY, W, posterH);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.16)';
      ctx.fillRect(18, posterY + 22, W - 36, 4);
      ctx.fillRect(18, posterY + posterH - 26, W - 36, 4);
      ctx.fillStyle = '#fef3c7';
      ctx.font = 'bold 34px "Noto Sans SC", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(movie.title.slice(0, 8), W / 2, posterY + posterH / 2 - 12);
      ctx.fillStyle = '#fda4af';
      ctx.font = '16px "Noto Sans SC", sans-serif';
      ctx.fillText('NOW SHOWING', W / 2, posterY + posterH / 2 + 32);
    }

    // Bottom info panel
    const footerY = posterY + posterH;
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, footerY, W, H - footerY);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 23px "Noto Sans SC", "PingFang SC", sans-serif';
    const titleText = movie.title.length > 10 ? `${movie.title.slice(0, 10)}…` : movie.title;
    ctx.fillText(titleText, 14, footerY + 28);

    if (movie.score !== null) {
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(W - 76, footerY + 14, 62, 26);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${movie.score.toFixed(1)}分`, W - 45, footerY + 27);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px "Noto Sans SC", sans-serif';
    const sub = (movie.cast || movie.showInfo || '今日热映').slice(0, 20);
    ctx.fillText(sub, 14, footerY + 58);

    // Carousel indicator dots
    const total = this.cinemaMovies.length;
    if (total > 1) {
      const dotGap = 16;
      const startX = W / 2 - ((total - 1) * dotGap) / 2;
      for (let i = 0; i < total; i++) {
        ctx.fillStyle = i === this.cinemaSlideIndex ? '#fbbf24' : '#475569';
        ctx.beginPath();
        ctx.arc(startX + i * dotGap, H - 14, i === this.cinemaSlideIndex ? 4.5 : 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    tex.needsUpdate = true;
  }

  setCinemaMovies(movies: NowShowingMovie[]): void {
    const same =
      movies.length === this.cinemaMovies.length &&
      movies.every(
        (m, i) =>
          m.id === this.cinemaMovies[i]?.id &&
          m.title === this.cinemaMovies[i]?.title &&
          m.posterPath === this.cinemaMovies[i]?.posterPath,
      );
    if (same) return;

    this.cinemaMovies = movies.slice(0, 3);
    this.cinemaSlideIndex = 0;
    this.cinemaLastRotateAt = performance.now();

    for (const m of this.cinemaMovies) {
      if (!m.posterPath || this.cinemaPosterImages.has(m.id)) continue;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (!this.destroyed) this.redrawCinemaPosterCanvas();
      };
      img.src = m.posterPath;
      this.cinemaPosterImages.set(m.id, img);
    }
    this.redrawCinemaPosterCanvas();
  }

  private rebuildEditorOverlays(): void {
    this.overlayGroup.clear();
    const showOverlays = this.mode === 'editor';

    for (const pt of this.map.portals) {
      const visible =
        showOverlays || (pt.buildingId !== null && this.activeCutawayIds.has(pt.buildingId));
      if (!visible) continue;
      const iso = screenToIso(pt.x, pt.y);
      const isSelected = this.selection?.kind === 'portal' && this.selection.id === pt.id;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.45, 0.72, 24),
        new THREE.MeshBasicMaterial({
          color: isSelected ? 0xfbbf24 : pt.floor === 1 ? 0x38bdf8 : 0xa78bfa,
          side: THREE.DoubleSide,
          depthTest: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(iso.u, 0.14, iso.w);
      this.overlayGroup.add(ring);

      const badge = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: makeBadgeTexture(`${pt.floor}F ${pt.name}`, 'rgba(15,23,42,0.88)', '#38bdf8'),
          depthTest: false,
        }),
      );
      badge.scale.set(3.4, 0.76, 1);
      badge.position.set(iso.u, 1.3, iso.w);
      this.overlayGroup.add(badge);
    }

    if (!showOverlays) {
      this.ghostGroup.visible = false;
      return;
    }

    const addPolygonOutline = (pts: Point[], color: number, yLift: number) => {
      if (pts.length < 2) return;
      const verts: THREE.Vector3[] = pts.map((p) => {
        const i = screenToIso(p.x, p.y);
        return new THREE.Vector3(i.u, yLift, i.w);
      });
      if (pts.length >= 3) verts.push(verts[0].clone());
      this.overlayGroup.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(verts),
          new THREE.LineBasicMaterial({ color, depthTest: false }),
        ),
      );
    };

    for (const poly of this.map.collisionPolygons) {
      if (poly.floor !== this.editorFloor) continue;
      const isSel = this.selection?.kind === 'polygon' && this.selection.id === poly.id;
      addPolygonOutline(poly.points, isSel ? 0xfbbf24 : 0xf43f5e, 0.18);
      if (isSel) {
        for (const pt of poly.points) {
          const i = screenToIso(pt.x, pt.y);
          const dot = new THREE.Mesh(
            new THREE.CircleGeometry(0.28, 12),
            new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide, depthTest: false }),
          );
          dot.rotation.x = -Math.PI / 2;
          dot.position.set(i.u, 0.22, i.w);
          this.overlayGroup.add(dot);
        }
      }
    }

    for (const p of this.map.props) {
      if (p.floor !== this.editorFloor) continue;
      const poly = getPropCollisionPolygon(p);
      if (!poly) continue;
      const isSel = this.selection?.kind === 'prop' && this.selection.id === p.id;
      addPolygonOutline(poly, isSel ? 0x22d3ee : 0x0e7490, isSel ? 0.26 : 0.14);
    }

    if (this.draftPolygon.length > 0) addPolygonOutline(this.draftPolygon, 0x34d399, 0.25);

    for (const lm of this.map.landmarks) {
      const iso = screenToIso(lm.x, lm.y);
      const isSel = this.selection?.kind === 'landmark' && this.selection.id === lm.id;
      const pin = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: makeBadgeTexture(lm.name, 'rgba(15,23,42,0.88)', isSel ? '#fbbf24' : '#34d399'),
          depthTest: false,
        }),
      );
      pin.scale.set(3.2, 0.72, 1);
      pin.position.set(iso.u, 1.4, iso.w);
      this.overlayGroup.add(pin);
    }

    if (this.showGhost && (this.selection?.kind === 'building' || this.selection?.kind === 'prop')) {
      const target =
        this.selection.kind === 'building'
          ? this.map.buildings.find((b) => b.id === this.selection!.id)
          : this.map.props.find((p) => p.id === this.selection!.id);
      if (target) {
        const halfW = (target.width * target.scale) / 2;
        const gx = target.x + (this.ghostSide === 'right' ? halfW + 42 : -(halfW + 42));
        const iso = screenToIso(gx, target.y);
        this.ghostGroup.position.set(iso.u, 0.05, iso.w);
        this.ghostGroup.visible = true;
      } else {
        this.ghostGroup.visible = false;
      }
    } else {
      this.ghostGroup.visible = false;
    }
  }

  private renderPathMarkers(): void {
    this.pathGroup.clear();
    if (this.currentWaypoints.length === 0) return;
    const pts: THREE.Vector3[] = [];
    const cur = screenToIso(this.avatarX, this.avatarY);
    pts.push(new THREE.Vector3(cur.u, 0.16, cur.w));
    for (const wp of this.currentWaypoints) {
      const i = screenToIso(wp.x, wp.y);
      pts.push(new THREE.Vector3(i.u, 0.16, i.w));
    }
    this.pathGroup.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, depthTest: false }),
      ),
    );
    const last = this.currentWaypoints[this.currentWaypoints.length - 1];
    const dest = screenToIso(last.x, last.y);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.48, 20),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, depthTest: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(dest.u, 0.18, dest.w);
    this.pathGroup.add(ring);
  }

  private syncAvatarTransform(): void {
    const iso = screenToIso(this.avatarX, this.avatarY);
    this.avatar.root.position.set(iso.u, groundHeightAt(iso.u, iso.w, this.avatarFloor), iso.w);
  }

  private updateRemoteAvatars(dt: number): void {
    const lerp = 1 - Math.exp(-12 * dt);
    const isFloorVisible = (x: number, y: number, floor: number) => {
      const inside = findBuildingFloorAtPoint(x, y, this.map);
      const insideBldg = inside
        ? this.map.buildings.find((item) => item.id === inside.buildingId)
        : undefined;
      if (insideBldg && insideBldg.enterable !== false && insideBldg.hasInteriorCutaway) {
        return (
          this.activeCutawayIds.has(insideBldg.id) &&
          (floor === this.avatarFloor || this.cutawayAll)
        );
      }
      return (
        floor === this.avatarFloor ||
        Array.from(this.activeCutawayIds).some((bid) => {
          const b = this.map.buildings.find((item) => item.id === bid);
          return b ? isPointInCutaway(x, y, floor, b) : false;
        })
      );
    };

    for (const remote of this.remoteAvatars.values()) {
      const dx = remote.targetX - remote.curX;
      const dy = remote.targetY - remote.curY;
      if (Math.hypot(dx, dy) > 260) {
        remote.curX = remote.targetX;
        remote.curY = remote.targetY;
      } else {
        remote.curX += dx * lerp;
        remote.curY += dy * lerp;
      }
      const iso = screenToIso(remote.curX, remote.curY);
      remote.avatar.root.position.set(iso.u, groundHeightAt(iso.u, iso.w, remote.floor), iso.w);
      remote.avatar.update(dt, remote.moving && !remote.seatSlotId, remote.sprinting);
      remote.avatar.root.visible = isFloorVisible(remote.curX, remote.curY, remote.floor);
    }

    for (const res of this.residentAvatars.values()) {
      const s = res.snapshot;
      const prevX = res.curX;
      const prevY = res.curY;
      res.interpElapsedMs = Math.min(res.interpDurationMs, res.interpElapsedMs + dt * 1000);
      const alpha = res.interpDurationMs > 0 ? res.interpElapsedMs / res.interpDurationMs : 1;
      res.curX = res.fromX + (res.toX - res.fromX) * alpha;
      res.curY = res.fromY + (res.toY - res.fromY) * alpha;
      const iso = screenToIso(res.curX, res.curY);
      const stepMoved = Math.hypot(res.curX - prevX, res.curY - prevY) > 0.05;
      if (stepMoved && !s.seatSlotId) {
        const prevIso = screenToIso(prevX, prevY);
        res.avatar.setMoveDirection(iso.u - prevIso.u, iso.w - prevIso.w);
      }
      res.avatar.root.position.set(iso.u, groundHeightAt(iso.u, iso.w, s.floor), iso.w);
      res.avatar.update(dt, (s.moving || stepMoved) && !s.seatSlotId, false);
      res.avatar.root.visible = isFloorVisible(res.curX, res.curY, s.floor);
    }
  }

  private updateCutawayAndInteractions(_dt: number): void {
    const nextActive = new Set<string>();
    for (const b of this.map.buildings) {
      if (this.cutawayAll || isPointInCutaway(this.avatarX, this.avatarY, this.avatarFloor, b)) {
        nextActive.add(b.id);
      }
      const vis = this.buildingVisuals.get(b.id);
      if (!vis) continue;
      const open = nextActive.has(b.id) && b.enterable !== false && b.hasInteriorCutaway;
      vis.setCutaway(open);
    }

    for (const vis of this.propVisuals.values()) {
      if (!vis.isRooftop || !vis.hostBuildingId) continue;
      vis.group.visible = !nextActive.has(vis.hostBuildingId);
    }

    let changed = nextActive.size !== this.activeCutawayIds.size;
    if (!changed) {
      for (const id of nextActive) {
        if (!this.activeCutawayIds.has(id)) changed = true;
      }
    }
    if (changed) {
      this.activeCutawayIds = nextActive;
      this.rebuildEditorOverlays();
    }

    // Unified single closest action eliminates dual-E conflict between Portal and InteractionSlot
    let nextAction: NearAction = null;
    if (this.seatedSlot) {
      nextAction = { kind: 'stand', label: `起身离开 · ${this.seatedSlot.label}` };
    } else {
      let bestDist = Infinity;
      for (const pt of this.map.portals) {
        if (pt.floor !== this.avatarFloor) continue;
        const d = Math.hypot(pt.x - this.avatarX, pt.y - this.avatarY);
        if (d <= 58 && d < bestDist) {
          bestDist = d;
          nextAction = { kind: 'portal', portal: pt, label: `切换楼层 · ${pt.name}` };
        }
      }
      for (const slot of this.interactionSlots) {
        if (slot.floor !== this.avatarFloor) continue;
        const occupant = this.occupiedSlots.get(slot.id);
        if (occupant && occupant !== this.selfAccountId) continue;
        const d = Math.hypot(slot.x - this.avatarX, slot.y - this.avatarY);
        if (d <= INTERACT_RADIUS_PX && d < bestDist) {
          bestDist = d;
          nextAction = { kind: 'slot', slot, label: `坐下/互动 · ${slot.label}` };
        }
      }
      for (const res of this.residentAvatars.values()) {
        const s = res.snapshot;
        if (s.floor !== this.avatarFloor) continue;
        const d = Math.hypot(res.curX - this.avatarX, res.curY - this.avatarY);
        if (d <= 112 && d < bestDist) {
          bestDist = d;
          nextAction = { kind: 'resident', resident: s, label: `摆龙门阵 · ${s.nickname}` };
        }
      }
      for (const prop of this.map.props) {
        if (prop.preset !== 'bulletin_board' || prop.floor !== this.avatarFloor) continue;
        const d = Math.hypot(prop.x - this.avatarX, prop.y - this.avatarY);
        if (d <= 92 && d < bestDist) {
          bestDist = d;
          nextAction = { kind: 'bulletin', label: '查看社区今日街面通报栏' };
        }
      }
    }

    const actionKey = (a: NearAction) =>
      !a
        ? ''
        : a.kind === 'portal'
          ? `p:${a.portal.id}`
          : a.kind === 'slot'
            ? `s:${a.slot.id}`
            : a.kind === 'resident'
              ? `r:${a.resident.residentId}`
              : a.kind === 'bulletin'
                ? 'bulletin'
                : 'stand';

    if (actionKey(this.nearAction) !== actionKey(nextAction)) {
      this.nearAction = nextAction;
      this.callbacks.onNearActionChange(nextAction);
    }
  }

  private standUpLocally(notifyServer = true): void {
    if (!this.seatedSlot) return;
    this.seatedSlot = null;
    this.avatar.setSeated(false);
    if (this.selfDisplayName) this.avatar.setNameplate(this.selfDisplayName, null);
    if (notifyServer) this.callbacks.onStandRequest?.();
  }

  private tick = (now: number): void => {
    if (this.destroyed) return;
    this.rafId = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    let moving = false;
    const sprinting = this.runMode || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (this.mode === 'explore') {
      let sx = 0;
      let sy = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) sy -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) sy += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) sx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) sx += 1;

      if (sx !== 0 || sy !== 0) {
        if (this.seatedSlot) this.standUpLocally(true);
        this.pendingSitSlotId = null;
        this.approachTarget = null;
        this.route = [];
        this.currentWaypoints = [];
        this.pathGroup.clear();
        this.cameraFree = false;
        const speedMps = sprinting ? PLAYER_RUN_SPEED_MPS : ADULT_WALK_SPEED_MPS;
        const cosY = Math.cos(this.cameraYawRad);
        const sinY = Math.sin(this.cameraYawRad);
        const up = -sy;
        const dirU = sx * cosY - up * sinY;
        const dirW = -sx * sinY - up * cosY;
        const dLen = Math.hypot(dirU, dirW) || 1;
        const curIso = screenToIso(this.avatarX, this.avatarY);
        const targetPt = isoToScreenExact(
          curIso.u + (dirU / dLen) * speedMps * dt,
          curIso.w + (dirW / dLen) * speedMps * dt,
        );
        const resolved = resolveCircleMovement(
          this.avatarX,
          this.avatarY,
          targetPt.x,
          targetPt.y,
          this.map.meta.avatarRadiusPx,
          this.avatarFloor,
          this.map,
        );
        const mdx = resolved.x - this.avatarX;
        const mdy = resolved.y - this.avatarY;
        if (Math.hypot(mdx, mdy) > 0.1) {
          const prevIso = screenToIso(this.avatarX, this.avatarY);
          const nextIso = screenToIso(resolved.x, resolved.y);
          this.avatar.setMoveDirection(nextIso.u - prevIso.u, nextIso.w - prevIso.w);
          this.avatarX = resolved.x;
          this.avatarY = resolved.y;
          this.updateFacing(mdx, mdy);
          moving = true;
        }
      } else if (this.currentWaypoints.length > 0 || this.route.length > 0) {
        moving = this.stepRoute(dt, sprinting);
      }

      if (!this.cameraFree) {
        const lerp = 1 - Math.exp(-7.5 * dt);
        this.camX += (this.avatarX - this.camX) * lerp;
        this.camY += (this.avatarY - 36 - this.camY) * lerp;
      }
    }

    this.avatar.update(dt, moving, sprinting);
    this.syncAvatarTransform();
    this.updateRemoteAvatars(dt);
    this.updateCutawayAndInteractions(dt);
    this.updateCameraProjection();

    // Rotate cinema entrance poster marquee every 7s when 2+ live movies are loaded
    if (this.cinemaMovies.length > 1 && now - this.cinemaLastRotateAt >= 7000) {
      this.cinemaLastRotateAt = now;
      this.cinemaSlideIndex = (this.cinemaSlideIndex + 1) % this.cinemaMovies.length;
      this.redrawCinemaPosterCanvas();
    }

    // Update subtle 2-zone ambient audio bound to protagonist ears
    const isoSelf = screenToIso(this.avatarX, this.avatarY);
    this.audio.update(isoSelf.u, isoSelf.w, this.avatarFloor, this.isNight, now);

    // 15Hz local state emission to Socket.io when changed
    if (this.callbacks.onLocalMove && now - this.lastNetSync >= 66) {
      const key = `${Math.round(this.avatarX)},${Math.round(this.avatarY)},${this.avatarFloor},${Math.round(this.avatar.getYawRad() * 10)},${moving ? 1 : 0},${sprinting ? 1 : 0}`;
      if (key !== this.lastNetKey) {
        this.lastNetKey = key;
        this.lastNetSync = now;
        this.callbacks.onLocalMove({
          x: this.avatarX,
          y: this.avatarY,
          floor: this.avatarFloor,
          yawRad: this.avatar.getYawRad(),
          moving,
          sprinting,
        });
      }
    }

    if (now - this.lastUiSync > 90) {
      const uiKey = `${Math.round(this.avatarX)},${Math.round(this.avatarY)},${this.avatarFloor},${this.avatarFacing}`;
      if (uiKey !== this.lastUiKey) {
        this.lastUiKey = uiKey;
        this.lastUiSync = now;
        this.emitAvatarState();
      }
    }

    this.renderer.render(this.scene, this.camera);
  };

  private resolveApproachCoords(): { x: number; y: number; floor: number } | null {
    if (!this.approachTarget) return null;
    const tr = this.approachTarget.track;
    if (tr?.kind === 'resident') {
      const res = this.residentAvatars.get(tr.id);
      if (res) return { x: res.curX, y: res.curY, floor: res.snapshot.floor };
    } else if (tr?.kind === 'player') {
      const pl = this.remoteAvatars.get(tr.id);
      if (pl) return { x: pl.curX, y: pl.curY, floor: pl.floor };
    }
    return { x: this.approachTarget.x, y: this.approachTarget.y, floor: this.approachTarget.floor };
  }

  private faceWorldPoint(x: number, y: number): void {
    const isoSelf = screenToIso(this.avatarX, this.avatarY);
    const isoTarget = screenToIso(x, y);
    const du = isoTarget.u - isoSelf.u;
    const dw = isoTarget.w - isoSelf.w;
    if (Math.hypot(du, dw) > 1e-4) {
      this.avatar.setMoveDirection(du, dw);
      this.updateFacing(x - this.avatarX, y - this.avatarY);
    }
  }

  private finishApproachIfPresent(): void {
    if (!this.approachTarget) return;
    const target = this.approachTarget;
    const live = this.resolveApproachCoords();
    this.approachTarget = null;
    if (live && live.floor === this.avatarFloor) {
      this.faceWorldPoint(live.x, live.y);
    }
    if (target.track?.kind === 'resident' && target.track.autoSelectOnArrive) {
      const res = this.residentAvatars.get(target.track.id);
      if (res) this.callbacks.onResidentInteract?.(res.snapshot);
    }
  }

  private stepRoute(dt: number, sprinting: boolean): boolean {
    if (this.approachTarget) {
      const live = this.resolveApproachCoords();
      if (live && live.floor === this.avatarFloor) {
        const isoSelf = screenToIso(this.avatarX, this.avatarY);
        const isoLive = screenToIso(live.x, live.y);
        if (Math.hypot(isoLive.u - isoSelf.u, isoLive.w - isoSelf.w) <= 0.95) {
          this.route = [];
          this.currentWaypoints = [];
          this.pathGroup.clear();
          this.finishApproachIfPresent();
          return false;
        }
      }
    }

    if (this.currentWaypoints.length === 0) {
      const nextStep = this.route.shift();
      if (!nextStep) {
        this.pathGroup.clear();
        if (this.pendingSitSlotId) {
          const slotId = this.pendingSitSlotId;
          this.pendingSitSlotId = null;
          this.requestSitOnSlot(slotId);
        }
        this.finishApproachIfPresent();
        return false;
      }
      if (nextStep.type === 'portal') {
        this.avatarFloor = nextStep.toFloor;
        this.avatarX = nextStep.toX;
        this.avatarY = nextStep.toY;
        this.emitAvatarState();
        this.callbacks.onLocalMove?.({
          x: this.avatarX,
          y: this.avatarY,
          floor: this.avatarFloor,
          yawRad: this.avatar.getYawRad(),
          moving: false,
          sprinting: false,
          teleport: true,
        });
        return true;
      }
      this.currentWaypoints = [...nextStep.waypoints];
      this.renderPathMarkers();
    }

    const target = this.currentWaypoints[0];
    if (!target) return false;
    const dx = target.x - this.avatarX;
    const dy = target.y - this.avatarY;
    const dist = Math.hypot(dx, dy);
    const speed = (sprinting ? PLAYER_RUN_SPEED_MPS : ADULT_WALK_SPEED_MPS) * ISO_GRID.pxPerMeter;
    const step = speed * dt;

    if (dist <= step + 2) {
      this.avatarX = target.x;
      this.avatarY = target.y;
      this.routeStuckSec = 0;
      this.currentWaypoints.shift();
      this.renderPathMarkers();
      return true;
    }

    const nx = this.avatarX + (dx / dist) * step;
    const ny = this.avatarY + (dy / dist) * step;
    const resolved = resolveCircleMovement(
      this.avatarX,
      this.avatarY,
      nx,
      ny,
      this.map.meta.avatarRadiusPx,
      this.avatarFloor,
      this.map,
    );
    const movedPx = Math.hypot(resolved.x - this.avatarX, resolved.y - this.avatarY);
    if (movedPx < step * 0.15) {
      this.routeStuckSec += dt;
      if (this.routeStuckSec >= 0.45) {
        this.routeStuckSec = 0;
        const lastWp = this.currentWaypoints[this.currentWaypoints.length - 1];
        this.route = [];
        this.currentWaypoints = [];
        this.pathGroup.clear();
        if (lastWp && Math.hypot(lastWp.x - this.avatarX, lastWp.y - this.avatarY) > 24) {
          const replanned = this.navigator.planRoute(
            { x: this.avatarX, y: this.avatarY, floor: this.avatarFloor },
            { x: lastWp.x, y: lastWp.y, floor: this.avatarFloor },
          );
          if (replanned && replanned.length > 0) {
            this.route = replanned;
            return true;
          }
        }
        return false;
      }
    } else {
      this.routeStuckSec = 0;
    }
    const prevIso = screenToIso(this.avatarX, this.avatarY);
    const nextIso = screenToIso(resolved.x, resolved.y);
    this.avatar.setMoveDirection(nextIso.u - prevIso.u, nextIso.w - prevIso.w);
    this.avatarX = resolved.x;
    this.avatarY = resolved.y;
    this.updateFacing(dx, dy);
    return true;
  }

  private updateFacing(dx: number, dy: number): void {
    if (Math.abs(dx) > Math.abs(dy)) this.avatarFacing = dx >= 0 ? 'right' : 'left';
    else this.avatarFacing = dy >= 0 ? 'down' : 'up';
  }

  private emitAvatarState(): void {
    this.callbacks.onAvatarChange({
      x: Math.round(this.avatarX),
      y: Math.round(this.avatarY),
      floor: this.avatarFloor,
      facing: this.avatarFacing,
    });
  }

  private findFreeSlotNearPoint(world: Point, floor: number): InteractionSlot | null {
    let best: InteractionSlot | null = null;
    let bestDist = 48;
    for (const slot of this.interactionSlots) {
      if (slot.floor !== floor) continue;
      const occupant = this.occupiedSlots.get(slot.id);
      if (occupant && occupant !== this.selfAccountId) continue;
      const d = Math.hypot(slot.x - world.x, slot.y - world.y);
      if (d < bestDist) {
        bestDist = d;
        best = slot;
      }
    }
    return best;
  }

  private handleExploreClick(world: Point): void {
    this.cameraFree = false;
    if (this.seatedSlot) this.standUpLocally(true);

    // Click directly on a visible AI resident to talk (or walk over if slightly far)
    let clickedResident: ResidentAvatarVisual | null = null;
    let bestResDist = 46;
    for (const res of this.residentAvatars.values()) {
      if (!res.avatar.root.visible) continue;
      const d = Math.hypot(res.curX - world.x, res.curY - world.y);
      if (d < bestResDist) {
        bestResDist = d;
        clickedResident = res;
      }
    }
    if (clickedResident) {
      const s = clickedResident.snapshot;
      if (
        s.floor === this.avatarFloor &&
        Math.hypot(s.x - this.avatarX, s.y - this.avatarY) <= CHAT_WHISPER_RADIUS_PX
      ) {
        this.approachPerson(s.x, s.y, s.floor, { kind: 'resident', id: s.residentId });
        this.callbacks.onResidentInteract?.(s);
        return;
      }
      this.approachPerson(s.x, s.y, s.floor, {
        kind: 'resident',
        id: s.residentId,
        autoSelectOnArrive: true,
      });
      this.callbacks.onToast(`正走过去找 ${s.nickname}`);
      return;
    }

    this.approachTarget = null;

    const floorHit = findBuildingFloorAtPoint(world.x, world.y, this.map, this.activeCutawayIds);
    const targetFloor = floorHit ? floorHit.floor : 1;

    // Click directly on an empty bench / mahjong chair / interactive landmark -> walk & auto-sit!
    const clickedSlot = this.findFreeSlotNearPoint(world, targetFloor);
    if (clickedSlot) {
      if (
        clickedSlot.floor === this.avatarFloor &&
        Math.hypot(clickedSlot.x - this.avatarX, clickedSlot.y - this.avatarY) <= INTERACT_RADIUS_PX
      ) {
        this.requestSitOnSlot(clickedSlot.id);
        return;
      }
      this.pendingSitSlotId = clickedSlot.id;
    } else {
      this.pendingSitSlotId = null;
    }

    const destX = clickedSlot ? clickedSlot.x : world.x;
    const destY = clickedSlot ? clickedSlot.y : world.y;
    const steps = this.navigator.planRoute(
      { x: this.avatarX, y: this.avatarY, floor: this.avatarFloor },
      { x: destX, y: destY, floor: targetFloor },
    );
    if (!steps || steps.length === 0) {
      this.pendingSitSlotId = null;
      this.callbacks.onToast('目标位置被阻挡或无法到达');
      return;
    }
    this.beginRoute(steps);
  }

  private requestSitOnSlot(slotId: string): void {
    if (this.callbacks.onSitRequest) {
      this.callbacks.onSitRequest(slotId);
    } else {
      // Offline / local fallback
      const slot = this.interactionSlots.find((s) => s.id === slotId);
      if (slot) this.confirmSeatedSlot(slot);
    }
  }

  private hitTestEditor(world: Point): SelectionTarget {
    for (const pt of this.map.portals) {
      if (Math.hypot(pt.x - world.x, pt.y - world.y) <= 26) return { kind: 'portal', id: pt.id };
    }
    for (const lm of this.map.landmarks) {
      if (Math.hypot(lm.x - world.x, lm.y - world.y) <= 26) return { kind: 'landmark', id: lm.id };
    }
    for (let i = this.map.props.length - 1; i >= 0; i--) {
      const p = this.map.props[i];
      if (p.floor !== this.editorFloor) continue;
      const b = getPropBounds(p);
      if (world.x >= b.left && world.x <= b.right && world.y >= b.top && world.y <= b.bottom) {
        return { kind: 'prop', id: p.id };
      }
    }
    for (let i = this.map.collisionPolygons.length - 1; i >= 0; i--) {
      const poly = this.map.collisionPolygons[i];
      if (poly.floor !== this.editorFloor) continue;
      if (pointInPolygon(world.x, world.y, poly.points)) return { kind: 'polygon', id: poly.id };
    }
    for (let i = this.map.buildings.length - 1; i >= 0; i--) {
      const b = this.map.buildings[i];
      const box = getBuildingBounds(b);
      if (world.x >= box.left && world.x <= box.right && world.y >= box.top && world.y <= box.bottom) {
        return { kind: 'building', id: b.id };
      }
    }
    return null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.audio.unlock();
    if (e.button !== 0 && e.button !== 1) return;
    const canvas = this.renderer.domElement;
    canvas.setPointerCapture(e.pointerId);

    if (e.button === 1) {
      this.isPanning = true;
      this.cameraFree = true;
      this.panStartScreen = { x: e.clientX, y: e.clientY };
      this.panStartCamIso = screenToIso(this.camX, this.camY);
      return;
    }

    if (e.button !== 0) return;

    // Shift + Left-drag: 360° orbit rotation & pitch (avoids triggering browser right-click mouse gestures)
    if (e.shiftKey) {
      this.isOrbiting = true;
      this.orbitStartX = e.clientX;
      this.orbitStartY = e.clientY;
      this.orbitStartYaw = this.cameraYawRad;
      this.orbitStartPitch = this.cameraPitchRad;
      return;
    }

    if (this.mode === 'explore') {
      this.isLeftDragChecking = true;
      this.leftDownScreen = { x: e.clientX, y: e.clientY };
      this.panStartScreen = { x: e.clientX, y: e.clientY };
      this.panStartCamIso = screenToIso(this.camX, this.camY);
      return;
    }

    const world = this.screenClientToWorld2D(e.clientX, e.clientY);
    if (this.editorTool === 'draw_polygon') {
      this.draftPolygon.push({ x: Math.round(world.x), y: Math.round(world.y) });
      this.callbacks.onDraftCountChange(this.draftPolygon.length);
      this.rebuildEditorOverlays();
      return;
    }
    if (this.editorTool === 'add_landmark') {
      const lm = {
        id: `lm_${Date.now().toString(36)}`,
        name: `新地标 ${this.map.landmarks.length + 1}`,
        buildingId: null,
        floor: this.editorFloor,
        x: Math.round(world.x),
        y: Math.round(world.y),
        facing: 'down' as const,
        interactionType: 'walk' as const,
        capacity: 1,
      };
      this.callbacks.onMapCommit({ ...this.map, landmarks: [...this.map.landmarks, lm] });
      this.callbacks.onSelect({ kind: 'landmark', id: lm.id });
      return;
    }
    if (this.editorTool === 'add_portal') {
      const nearestBldg = this.map.buildings[0]?.id ?? 'bldg_apt_old_3';
      const pt: Portal = {
        id: `portal_${Date.now().toString(36)}`,
        name: `${this.editorFloor}F 楼梯口`,
        buildingId: nearestBldg,
        floor: this.editorFloor,
        x: Math.round(world.x),
        y: Math.round(world.y),
        radius: 36,
        targetPortalId: this.map.portals[0]?.id ?? 'portal_apt_old_1f',
      };
      this.callbacks.onMapCommit({ ...this.map, portals: [...this.map.portals, pt] });
      this.callbacks.onSelect({ kind: 'portal', id: pt.id });
      return;
    }

    if (this.selection?.kind === 'polygon') {
      const poly = this.map.collisionPolygons.find((p) => p.id === this.selection!.id);
      if (poly) {
        const idx = poly.points.findIndex((pt) => Math.hypot(pt.x - world.x, pt.y - world.y) <= 18);
        if (idx >= 0) {
          this.draggingEntity = { kind: 'vertex', id: poly.id, vertexIndex: idx, lastWorld: world, moved: false };
          return;
        }
      }
    }

    const hit = this.hitTestEditor(world);
    this.callbacks.onSelect(hit);
    if (hit && hit.kind !== 'polygon') {
      this.draggingEntity = { kind: hit.kind, id: hit.id, lastWorld: world, moved: false };
    } else {
      this.isPanning = true;
      this.panStartScreen = { x: e.clientX, y: e.clientY };
      this.panStartCamIso = screenToIso(this.camX, this.camY);
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.isOrbiting) {
      this.cameraYawRad = this.orbitStartYaw - (e.clientX - this.orbitStartX) * 0.0065;
      this.cameraPitchRad = Math.max(
        MIN_PERSP_PITCH_RAD,
        Math.min(MAX_PERSP_PITCH_RAD, this.orbitStartPitch + (e.clientY - this.orbitStartY) * 0.0055),
      );
      return;
    }

    if (this.isLeftDragChecking) {
      const dist = Math.hypot(e.clientX - this.leftDownScreen.x, e.clientY - this.leftDownScreen.y);
      if (dist > 6) {
        this.isLeftDragChecking = false;
        this.isPanning = true;
        this.cameraFree = true;
      }
    }

    if (this.isPanning) {
      const camDist = Math.max(7.5, Math.min(185, 36 / this.zoom));
      const panScale = camDist * 0.0014;
      const mRight = -(e.clientX - this.panStartScreen.x) * panScale;
      const mUp = (e.clientY - this.panStartScreen.y) * panScale / Math.max(0.32, Math.sin(this.cameraPitchRad));
      const cosY = Math.cos(this.cameraYawRad);
      const sinY = Math.sin(this.cameraYawRad);
      const nextU = this.panStartCamIso.u + mRight * cosY - mUp * sinY;
      const nextW = this.panStartCamIso.w - mRight * sinY - mUp * cosY;
      const nextCam = isoToScreenExact(nextU, nextW);
      this.camX = nextCam.x;
      this.camY = nextCam.y;
      return;
    }

    if (this.draggingEntity) {
      const world = this.screenClientToWorld2D(e.clientX, e.clientY);
      const dx = Math.round(world.x - this.draggingEntity.lastWorld.x);
      const dy = Math.round(world.y - this.draggingEntity.lastWorld.y);
      if (dx === 0 && dy === 0) return;
      this.draggingEntity.lastWorld = world;
      this.draggingEntity.moved = true;

      if (this.draggingEntity.kind === 'building') {
        this.map = translateBuildingWithDependents(this.map, this.draggingEntity.id, dx, dy);
      } else if (this.draggingEntity.kind === 'prop') {
        this.map = {
          ...this.map,
          props: this.map.props.map((p) =>
            p.id === this.draggingEntity!.id ? { ...p, x: p.x + dx, y: p.y + dy } : p,
          ),
        };
      } else if (this.draggingEntity.kind === 'landmark') {
        this.map = {
          ...this.map,
          landmarks: this.map.landmarks.map((l) =>
            l.id === this.draggingEntity!.id ? { ...l, x: l.x + dx, y: l.y + dy } : l,
          ),
        };
      } else if (this.draggingEntity.kind === 'portal') {
        this.map = {
          ...this.map,
          portals: this.map.portals.map((pt) =>
            pt.id === this.draggingEntity!.id ? { ...pt, x: pt.x + dx, y: pt.y + dy } : pt,
          ),
        };
      } else if (this.draggingEntity.kind === 'vertex' && this.draggingEntity.vertexIndex !== undefined) {
        const vIdx = this.draggingEntity.vertexIndex;
        this.map = {
          ...this.map,
          collisionPolygons: this.map.collisionPolygons.map((c) =>
            c.id === this.draggingEntity!.id
              ? {
                  ...c,
                  points: c.points.map((pt, i) => (i === vIdx ? { x: pt.x + dx, y: pt.y + dy } : pt)),
                }
              : c,
          ),
        };
      }
      this.rebuildScene();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const canvas = this.renderer.domElement;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);

    if (this.isLeftDragChecking) {
      this.isLeftDragChecking = false;
      const world = this.screenClientToWorld2D(e.clientX, e.clientY);
      this.handleExploreClick(world);
    }

    this.isPanning = false;
    this.isOrbiting = false;

    if (this.draggingEntity) {
      const moved = this.draggingEntity.moved;
      this.draggingEntity = null;
      if (moved) {
        this.navigator.rebuildAll(this.map);
        this.interactionSlots = deriveInteractionSlots(this.map);
        this.callbacks.onMapCommit(this.map);
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    this.zoom = Math.max(0.22, Math.min(4.2, this.zoom * factor));
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.audio.unlock();
    if (
      e.target instanceof HTMLElement &&
      (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)
    ) {
      return;
    }
    this.keys.add(e.code);
    if (this.mode === 'explore') {
      if (e.code === 'Space') {
        e.preventDefault();
        this.cameraFree = false;
      } else if (e.code === 'KeyE') {
        this.triggerNearAction();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private bindEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  // === Public API ===

  setSelfProfile(accountId: string, displayName: string, outfitColor: string): void {
    this.selfAccountId = accountId;
    this.selfDisplayName = displayName;
    this.avatar.setOutfitHex(getOutfitHex(outfitColor));
    this.avatar.setNameplate(displayName, this.seatedSlot?.statusText ?? null);
  }

  syncRemotePlayers(players: PlayerSnapshot[], occupiedSlots: Record<string, string>): void {
    this.occupiedSlots = new Map(Object.entries(occupiedSlots));
    const seen = new Set<string>();

    for (const p of players) {
      if (p.accountId === this.selfAccountId) continue;
      seen.add(p.accountId);
      let vis = this.remoteAvatars.get(p.accountId);
      if (!vis) {
        const av = new Avatar3D(this.availableModels, {
          outfitHex: getOutfitHex(p.outfitColor),
          displayName: p.displayName,
        });
        const iso = screenToIso(p.x, p.y);
        av.root.position.set(iso.u, groundHeightAt(iso.u, iso.w, p.floor), iso.w);
        this.remoteGroup.add(av.root);
        vis = {
          avatar: av,
          curX: p.x,
          curY: p.y,
          targetX: p.x,
          targetY: p.y,
          floor: p.floor,
          moving: p.moving,
          sprinting: p.sprinting,
          displayName: p.displayName,
          outfitColor: p.outfitColor,
          seatSlotId: p.seatSlotId,
          seatStatus: p.seatStatus,
        };
        this.remoteAvatars.set(p.accountId, vis);
      }

      if (vis.outfitColor !== p.outfitColor) {
        vis.outfitColor = p.outfitColor;
        vis.avatar.setOutfitHex(getOutfitHex(p.outfitColor));
      }
      if (vis.displayName !== p.displayName || vis.seatStatus !== p.seatStatus) {
        vis.displayName = p.displayName;
        vis.seatStatus = p.seatStatus;
        vis.avatar.setNameplate(p.displayName, p.seatStatus);
      }
      vis.targetX = p.x;
      vis.targetY = p.y;
      vis.floor = p.floor;
      vis.moving = p.moving;
      vis.sprinting = p.sprinting;
      vis.seatSlotId = p.seatSlotId;
      vis.avatar.setSeated(Boolean(p.seatSlotId), p.yawRad);
      if (!p.seatSlotId) vis.avatar.setTargetYawRad(p.yawRad);
    }

    for (const [accId, vis] of this.remoteAvatars) {
      if (!seen.has(accId)) {
        this.remoteGroup.remove(vis.avatar.root);
        vis.avatar.dispose();
        this.remoteAvatars.delete(accId);
      }
    }
  }

  removeRemotePlayer(accountId: string): void {
    const vis = this.remoteAvatars.get(accountId);
    if (!vis) return;
    this.remoteGroup.remove(vis.avatar.root);
    vis.avatar.dispose();
    this.remoteAvatars.delete(accountId);
  }

  syncResidents(residents: ResidentSnapshot[]): void {
    const now = performance.now();
    const seen = new Set<string>();
    const MOOD_ICON: Record<string, string> = {
      injured: '🩹 ',
      angry: '😤 ',
      annoyed: '😒 ',
      upset: '😔 ',
      exhausted: '😮‍💨 ',
      happy: '😄 ',
    };

    for (const s of residents) {
      seen.add(s.residentId);
      let vis = this.residentAvatars.get(s.residentId);
      const moodPrefix = s.moodCue ? (MOOD_ICON[s.moodCue] ?? '') : '';
      const subText =
        s.actionPose === 'phone'
          ? '低头看手机查资料…'
          : s.actionPose === 'think'
            ? '正琢磨着…'
            : s.talkingToName
              ? `与${s.talkingToName}聊天`
              : `${moodPrefix}${s.activityLabel}`;
      const labelKey = `${s.nickname}|${subText}`;
      if (!vis) {
        const av = new Avatar3D(this.availableModels, {
          displayName: s.nickname,
          isResident: true,
          appearance: s.appearance,
          modelUrl: `/assets/models/residents/${s.residentId}.glb`,
        });
        av.setNameplate(s.nickname, subText);
        const iso = screenToIso(s.x, s.y);
        av.root.position.set(iso.u, groundHeightAt(iso.u, iso.w, s.floor), iso.w);
        this.remoteGroup.add(av.root);
        vis = {
          avatar: av,
          snapshot: s,
          curX: s.x,
          curY: s.y,
          fromX: s.x,
          fromY: s.y,
          toX: s.x,
          toY: s.y,
          interpElapsedMs: 60,
          interpDurationMs: 60,
          lastMoveSnapAt: now,
          labelKey,
        };
        this.residentAvatars.set(s.residentId, vis);
      } else {
        if (vis.labelKey !== labelKey) {
          vis.labelKey = labelKey;
          vis.avatar.setNameplate(s.nickname, subText);
        }
        const floorChanged = s.floor !== vis.snapshot.floor;
        const jumpDist = Math.hypot(s.x - vis.curX, s.y - vis.curY);
        if (floorChanged || jumpDist > 280) {
          vis.curX = s.x;
          vis.curY = s.y;
          vis.fromX = s.x;
          vis.fromY = s.y;
          vis.toX = s.x;
          vis.toY = s.y;
          vis.interpElapsedMs = vis.interpDurationMs;
          vis.lastMoveSnapAt = now;
        } else if (s.x !== vis.toX || s.y !== vis.toY) {
          // Pad snapshot interval slightly (~1.12x) so the next 20Hz packet arrives before alpha hits 1
          const rawInterval = now - vis.lastMoveSnapAt;
          if (rawInterval >= 25 && rawInterval <= 240) {
            const targetDur = Math.min(140, Math.max(52, rawInterval * 1.12));
            vis.interpDurationMs = vis.interpDurationMs * 0.75 + targetDur * 0.25;
          } else {
            vis.interpDurationMs = 60;
          }
          vis.fromX = vis.curX;
          vis.fromY = vis.curY;
          vis.toX = s.x;
          vis.toY = s.y;
          vis.interpElapsedMs = 0;
          vis.lastMoveSnapAt = now;
        }
      }
      vis.snapshot = s;
      vis.avatar.setActionPose(s.actionPose ?? null);
      vis.avatar.setMoodCue(s.moodCue ?? null);
      vis.avatar.setVehicle(s.vehicle ?? null);
      vis.avatar.setThinking(s.thinking && !s.actionPose);
      vis.avatar.setSeated(Boolean(s.seatSlotId), s.yawRad);
      if (!s.seatSlotId && !s.moving) vis.avatar.setTargetYawRad(s.yawRad);
    }

    for (const [id, vis] of this.residentAvatars) {
      if (!seen.has(id)) {
        this.remoteGroup.remove(vis.avatar.root);
        vis.avatar.dispose();
        this.residentAvatars.delete(id);
      }
    }
  }

  showPlayerChatBubble(accountId: string, content: string): void {
    if (accountId === this.selfAccountId) {
      this.avatar.showChatBubble(content, 6000);
      return;
    }
    const remote = this.remoteAvatars.get(accountId);
    if (remote) {
      remote.avatar.showChatBubble(content, 6000);
      return;
    }
    const resident = this.residentAvatars.get(accountId);
    resident?.avatar.showChatBubble(content, 7000);
  }

  focusWorldPoint(x: number, y: number): void {
    this.cameraFree = true;
    this.camX = x;
    this.camY = y - 36;
  }

  walkToTarget(x: number, y: number, floor: number, keepApproach = false): void {
    this.cameraFree = false;
    if (this.seatedSlot) this.standUpLocally(true);
    this.pendingSitSlotId = null;
    if (!keepApproach) this.approachTarget = null;
    const steps = this.navigator.planRoute(
      { x: this.avatarX, y: this.avatarY, floor: this.avatarFloor },
      { x, y, floor },
    );
    if (!steps || steps.length === 0) {
      if (!keepApproach) this.callbacks.onToast('暂时无法规划过去的路径');
      else this.finishApproachIfPresent();
      return;
    }
    this.beginRoute(steps);
  }

  private beginRoute(steps: RouteStep[]): void {
    this.route = [...steps];
    this.currentWaypoints = [];
    const first = this.route.shift();
    if (first?.type === 'walk') this.currentWaypoints = [...first.waypoints];
    else if (first?.type === 'portal') this.route.unshift(first);
    this.renderPathMarkers();
  }

  /** Walk naturally to within 1 meter of a selected person and turn to face them. */
  approachPerson(
    x: number,
    y: number,
    floor: number,
    track?: { kind: 'resident' | 'player'; id: string; autoSelectOnArrive?: boolean },
  ): void {
    const approach = computeApproachPoint({ x: this.avatarX, y: this.avatarY }, { x, y });
    if (floor === this.avatarFloor && approach.distMeters <= CHAT_APPROACH_MAX_METERS) {
      this.route = [];
      this.currentWaypoints = [];
      this.pathGroup.clear();
      this.approachTarget = null;
      this.faceWorldPoint(x, y);
      return;
    }
    this.approachTarget = { x, y, floor, track };
    this.walkToTarget(approach.point.x, approach.point.y, floor, true);
  }

  confirmSeatedSlot(slot: InteractionSlot): void {
    this.seatedSlot = slot;
    this.pendingSitSlotId = null;
    this.approachTarget = null;
    this.route = [];
    this.currentWaypoints = [];
    this.pathGroup.clear();
    this.avatarX = slot.x;
    this.avatarY = slot.y;
    this.avatarFloor = slot.floor;
    this.avatar.setSeated(true, slot.yawRad);
    if (this.selfDisplayName) {
      this.avatar.setNameplate(this.selfDisplayName, slot.statusText);
    }
    this.syncAvatarTransform();
    this.emitAvatarState();
  }

  setAudioOptions(muted: boolean, volume: number): void {
    this.audio.setMuted(muted);
    this.audio.setVolume(volume);
  }

  setMap(map: TownMap, rebuildNav = true): void {
    this.map = map;
    if (rebuildNav) this.navigator.rebuildAll(map);
    this.interactionSlots = deriveInteractionSlots(map);
    this.rebuildScene();
    this.rebuildNightLights();
  }

  setMode(mode: AppMode): void {
    this.mode = mode;
    if (mode === 'explore') {
      this.draftPolygon = [];
      this.callbacks.onDraftCountChange(0);
    }
    this.rebuildEditorOverlays();
  }

  setEditorTool(tool: EditorTool): void {
    this.editorTool = tool;
    if (tool !== 'draw_polygon' && this.draftPolygon.length > 0) {
      this.draftPolygon = [];
      this.callbacks.onDraftCountChange(0);
      this.rebuildEditorOverlays();
    }
  }

  setEditorFloor(floor: number): void {
    this.editorFloor = floor;
    this.rebuildEditorOverlays();
  }

  setSelection(selection: SelectionTarget): void {
    this.selection = selection;
    this.rebuildEditorOverlays();
  }

  setNight(isNight: boolean): void {
    this.isNight = isNight;
    this.applyLighting();
  }

  setCutawayAll(cutawayAll: boolean): void {
    this.cutawayAll = cutawayAll;
  }

  setRunMode(running: boolean): void {
    this.runMode = running;
  }

  resetCameraYaw(): void {
    this.cameraYawRad = YAW_RAD;
    this.cameraPitchRad = DEFAULT_PERSP_PITCH_RAD;
    this.zoom = 1.0;
    this.cameraFree = false;
  }

  setGhostOptions(show: boolean, side: 'left' | 'right'): void {
    this.showGhost = show;
    this.ghostSide = side;
    this.rebuildEditorOverlays();
  }

  finishDraftPolygon(): void {
    if (this.draftPolygon.length < 3) {
      this.callbacks.onToast('碰撞多边形至少需要 3 个顶点');
      return;
    }
    const poly = {
      id: `col_${Date.now().toString(36)}`,
      name: `自定义碰撞区 ${this.map.collisionPolygons.length + 1}`,
      buildingId: null,
      floor: this.editorFloor,
      points: [...this.draftPolygon],
    };
    this.draftPolygon = [];
    this.callbacks.onDraftCountChange(0);
    this.callbacks.onMapCommit({
      ...this.map,
      collisionPolygons: [...this.map.collisionPolygons, poly],
    });
    this.callbacks.onSelect({ kind: 'polygon', id: poly.id });
  }

  cancelDraftPolygon(): void {
    this.draftPolygon = [];
    this.callbacks.onDraftCountChange(0);
    this.rebuildEditorOverlays();
  }

  triggerNearAction(): void {
    if (!this.nearAction) return;
    if (this.nearAction.kind === 'stand') {
      this.standUpLocally(true);
      return;
    }
    if (this.nearAction.kind === 'slot') {
      this.requestSitOnSlot(this.nearAction.slot.id);
      return;
    }
    if (this.nearAction.kind === 'resident') {
      const r = this.nearAction.resident;
      this.approachPerson(r.x, r.y, r.floor, { kind: 'resident', id: r.residentId });
      this.callbacks.onResidentInteract?.(r);
      return;
    }
    if (this.nearAction.kind === 'bulletin') {
      this.callbacks.onOpenBulletinBoard?.();
      return;
    }
    const portal = this.nearAction.portal;
    if (!portal.targetPortalId) return;
    const dest = this.map.portals.find((p) => p.id === portal.targetPortalId);
    if (!dest) return;
    this.standUpLocally(false);
    this.avatarFloor = dest.floor;
    this.avatarX = dest.x;
    this.avatarY = dest.y;
    this.approachTarget = null;
    this.route = [];
    this.currentWaypoints = [];
    this.pathGroup.clear();
    this.cameraFree = false;
    this.callbacks.onPortalUse?.(portal);
    this.emitAvatarState();
    this.callbacks.onToast(`已切换至 ${dest.floor}F · ${dest.name}`);
  }

  jumpTo(x: number, y: number, floor = 1, notifyServer = true): void {
    if (this.seatedSlot) this.standUpLocally(notifyServer);
    this.avatarFloor = floor;
    this.avatarX = x;
    this.avatarY = y;
    this.camX = x;
    this.camY = y - 36;
    this.cameraFree = false;
    this.approachTarget = null;
    this.route = [];
    this.currentWaypoints = [];
    this.pathGroup.clear();
    this.syncAvatarTransform();
    this.emitAvatarState();
    if (notifyServer) {
      this.callbacks.onLocalMove?.({
        x: this.avatarX,
        y: this.avatarY,
        floor: this.avatarFloor,
        yawRad: this.avatar.getYawRad(),
        moving: false,
        sprinting: false,
        teleport: true,
      });
    }
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.audio.dispose();
    this.avatar.dispose();
    this.cinemaTexture?.dispose();
    for (const vis of this.remoteAvatars.values()) vis.avatar.dispose();
    for (const vis of this.residentAvatars.values()) vis.avatar.dispose();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('pointercancel', this.onPointerUp);
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.renderer.dispose();
  }
}
