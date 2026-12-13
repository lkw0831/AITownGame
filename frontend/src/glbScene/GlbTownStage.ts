import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  ADULT_WALK_SPEED_MPS,
  INTERACT_RADIUS_PX,
  MultiFloorNavigator,
  PLAYER_RUN_SPEED_MPS,
  deriveInteractionSlots,
  getOutfitHex,
  glbMapToWorld,
  glbWorldToMap,
  resolveCircleMovement,
  type InteractionSlot,
  type NowShowingMovie,
  type PlayerSnapshot,
  type Point,
  type ResidentSnapshot,
  type TownMap,
} from '@aitown/shared';
import { AmbientAudio } from '../engine/audio.js';
import { Avatar3D } from '../engine/avatar3d.js';
import type {
  AppMode,
  AvatarState,
  EditorTool,
  NearAction,
  SelectionTarget,
  StageCallbacks,
} from '../engine/TownStage.js';
import { applyChengduReskin, type GlbReskinHandle } from './glbMaterials.js';
import { decorateChengduScene, type GlbDecorHandle } from './glbDecor.js';

export interface GlbStageCallbacks extends StageCallbacks {
  onBuildingRosterClick?: (
    buildingId: string,
    buildingName: string,
    residents: ResidentSnapshot[],
  ) => void;
}

interface RemotePlayerVisual {
  avatar: Avatar3D;
  targetX: number;
  targetY: number;
  x: number;
  y: number;
  yawRad: number;
  moving: boolean;
  sprinting: boolean;
  seatSlotId: string | null;
}

interface ResidentVisual {
  avatar: Avatar3D;
  snapshot: ResidentSnapshot;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  yawRad: number;
}

interface DoorBadgeVisual {
  buildingId: string;
  buildingName: string;
  residents: ResidentSnapshot[];
  worldX: number;
  worldZ: number;
  sprite: THREE.Sprite;
  texture: THREE.CanvasTexture;
}

const DEFAULT_YAW_RAD = 0.55;
const DEFAULT_PITCH_RAD = 0.56;
const DEFAULT_DISTANCE_M = 34;
const MIN_PITCH_RAD = 0.14; // ~8 deg above ground — low street immersion without ground clipping
const MAX_PITCH_RAD = 1.28; // ~73 deg aerial overview
const MIN_DISTANCE_M = 6.5;
const MAX_DISTANCE_M = 150;

function drawDoorRosterBadge(buildingName: string, residents: ResidentSnapshot[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 460;
  c.height = 96;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
  ctx.beginPath();
  ctx.roundRect(8, 8, c.width - 16, c.height - 16, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#fde68a';
  ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`🏠 ${buildingName.slice(0, 11)} · 屋内 ${residents.length} 人`, c.width / 2, 34);

  const names = residents
    .slice(0, 3)
    .map((r) => r.nickname)
    .join('、');
  const suffix = residents.length > 3 ? ' 等 · 点击敲门' : ' · 点击敲门/发微信';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 17px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(`${names}${suffix}`, c.width / 2, 66);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawBulletinTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 360;
  c.height = 240;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(0, 0, c.width, 46);
  ctx.fillStyle = '#fef3c7';
  ctx.font = '800 24px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('社区街坊公告栏', c.width / 2, 24);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(18, 60, 152, 156);
  ctx.fillStyle = '#fef9c3';
  ctx.fillRect(188, 60, 154, 156);
  ctx.fillStyle = '#334155';
  ctx.font = '600 15px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('• 街面新鲜事', 28, 92);
  ctx.fillText('• 反诈温馨提示', 28, 122);
  ctx.fillText('• 停水检修通知', 28, 152);
  ctx.fillText('• 按 E 查看详情', 28, 188);
  ctx.fillText('• 火锅夜宵营业', 198, 92);
  ctx.fillText('• 鹤鸣茶社摆茶', 198, 122);
  ctx.fillText('• 广场坝坝舞', 198, 152);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawCinemaFallbackTexture(movie?: NowShowingMovie): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 360;
  c.height = 480;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, '#1e3a8a');
  g.addColorStop(1, '#0f172a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, c.width - 16, c.height - 16);
  ctx.fillStyle = '#fcd34d';
  ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('锦城影院 · 今日热映', c.width / 2, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 32px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText((movie?.title ?? '精彩大片热映中').slice(0, 10), c.width / 2, 230);
  if (movie?.score) {
    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 26px sans-serif';
    ctx.fillText(`★ ${movie.score.toFixed(1)}`, c.width / 2, 290);
  }
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 18px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText((movie?.showInfo ?? '杜比全景声 · 每日多场').slice(0, 18), c.width / 2, 360);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Independent 360° Perspective 3D stage for Scene GLB Worlds (ADR-0013).
 * Completely decoupled from legacy TownStage.ts / buildings3d.ts / modularBuildings.ts.
 */
export class GlbTownStage {
  private container: HTMLElement;
  private map: TownMap;
  private callbacks: GlbStageCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private worldGroup = new THREE.Group();
  private signsGroup = new THREE.Group();
  private decorGroup = new THREE.Group();
  private facilitiesGroup = new THREE.Group();
  private avatarsGroup = new THREE.Group();
  private badgesGroup = new THREE.Group();

  private reskinHandle: GlbReskinHandle | null = null;
  private decorHandle: GlbDecorHandle | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private audio = new AmbientAudio();
  private navigator: MultiFloorNavigator;
  private slots: InteractionSlot[] = [];
  private occupiedSlots: Record<string, string> = {};

  // Lighting
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private nightLights: THREE.PointLight[] = [];
  private isNight = false;
  private nightFactor = 0;

  // Camera orbit state
  private camYaw = DEFAULT_YAW_RAD;
  private camPitch = DEFAULT_PITCH_RAD;
  private camDist = DEFAULT_DISTANCE_M;
  private camTarget = new THREE.Vector3(0, 1.2, -18);
  private camDetached = false;

  // Local player state (in TownMap 2D px coordinates)
  private selfAccountId: string | null = null;
  private selfAvatar: Avatar3D;
  private avatarX = 0;
  private avatarY = 0;
  private avatarFloor = 1;
  private avatarFacing: AvatarState['facing'] = 'down';
  private avatarYaw = 0;
  private runMode = false;
  private seatSlot: InteractionSlot | null = null;
  private walkWaypoints: Point[] = [];
  private onArriveCallback: (() => void) | null = null;
  private keys = new Set<string>();
  private lastMoveEmitAt = 0;
  private lastNearCheckAt = 0;
  private currentNearAction: NearAction = null;
  private currentNearDoor: DoorBadgeVisual | null = null;

  // Dynamic entities
  private remotePlayers = new Map<string, RemotePlayerVisual>();
  private residents = new Map<string, ResidentVisual>();
  private doorBadges = new Map<string, DoorBadgeVisual>();
  private residentClickHits: THREE.Object3D[] = [];

  // Cinema marquee & bulletin board & ground ripple
  private cinemaMovies: NowShowingMovie[] = [];
  private cinemaIdx = 0;
  private cinemaScreenMat: THREE.MeshStandardMaterial | null = null;
  private cinemaTimer: number | null = null;
  private bulletinMesh: THREE.Mesh | null = null;
  private clickRipple: THREE.Mesh;
  private clickRippleAge = 99;

  // Input drag state
  private draggingButton: number | null = null;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDownX = 0;
  private pointerDownY = 0;

  private rafId = 0;
  private lastFrameMs = performance.now();
  private disposed = false;

  private constructor(container: HTMLElement, initialMap: TownMap, callbacks: GlbStageCallbacks) {
    this.container = container;
    this.map = initialMap;
    this.callbacks = callbacks;
    this.navigator = new MultiFloorNavigator(initialMap);
    this.slots = deriveInteractionSlots(initialMap);

    // Spawn at central plaza
    const plaza = initialMap.landmarks.find((l) => l.id === 'lm_plaza_center');
    this.avatarX = plaza?.x ?? Math.round(initialMap.meta.canvasWidth / 2);
    this.avatarY = plaza?.y ?? Math.round(initialMap.meta.canvasHeight / 2);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    container.appendChild(this.renderer.domElement);

    // Real PMREM RoomEnvironment IBL eliminates pitch-black shadow faces while keeping crisp cast shadows
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRenderTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.46;
    pmrem.dispose();

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(45, aspect, 0.5, 650);

    // Bright sunny Chengdu sky & soft horizon haze
    this.scene.background = new THREE.Color(0xc8e1f5);
    this.scene.fog = new THREE.Fog(0xd6e6f3, 145, 310);

    this.hemiLight = new THREE.HemisphereLight(0xf2f8ff, 0xb8b0a4, 0.72);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff3de, 2.05);
    this.sunLight.position.set(58, 78, 46);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 240;
    const d = 48;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.045;
    this.sunLight.shadow.radius = 2.8;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.scene.add(this.worldGroup);
    this.scene.add(this.signsGroup);
    this.scene.add(this.decorGroup);
    this.scene.add(this.facilitiesGroup);
    this.scene.add(this.avatarsGroup);
    this.scene.add(this.badgesGroup);

    // Subtle ground click-to-walk ripple ring
    const ringGeo = new THREE.RingGeometry(0.28, 0.42, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.clickRipple = new THREE.Mesh(ringGeo, ringMat);
    this.clickRipple.position.y = 0.08;
    this.scene.add(this.clickRipple);

    // Local 1:1 3D avatar (1.74m baseline)
    this.selfAvatar = new Avatar3D({ outfitHex: getOutfitHex('olive'), displayName: '我' });
    this.avatarsGroup.add(this.selfAvatar.root);
    this.syncSelfWorldPosition();

    this.buildStreetFacilities();
    this.buildNightStreetLamps();
    this.bindEvents();
    this.updateCameraTransform();
    this.loop(performance.now());
  }

  static async create(
    container: HTMLElement,
    initialMap: TownMap,
    callbacks: GlbStageCallbacks,
  ): Promise<GlbTownStage> {
    const stage = new GlbTownStage(container, initialMap, callbacks);
    await stage.loadSceneGlb();
    return stage;
  }

  private mapToWorld(mapX: number, mapY: number): { x: number; z: number } {
    const glb = this.map.meta.glbScene;
    if (!glb) return { x: 0, z: 0 };
    return glbMapToWorld(glb, mapX, mapY);
  }

  private worldToMap(worldX: number, worldZ: number): Point {
    const glb = this.map.meta.glbScene;
    if (!glb) return { x: 0, y: 0 };
    return glbWorldToMap(glb, worldX, worldZ);
  }

  private async loadSceneGlb(): Promise<void> {
    const glb = this.map.meta.glbScene;
    if (!glb) return;
    const loader = new GLTFLoader();
    try {
      const loaded = await loader.loadAsync(glb.modelUrl);
      if (this.disposed) return;
      this.worldGroup.add(loaded.scene);
      this.reskinHandle = applyChengduReskin(loaded.scene, glb.lightboxes, this.signsGroup);
      this.reskinHandle.setNightFactor(this.isNight ? 1 : 0);
      // Async high-detail prop swap (real trees, benches, bikes, planters, road markings, streetlamps)
      void decorateChengduScene(loaded.scene, this.map, this.decorGroup).then((handle) => {
        if (this.disposed) {
          handle.dispose();
          return;
        }
        this.decorHandle = handle;
        handle.setNightFactor(this.isNight ? 1 : 0);
      });
    } catch (err) {
      console.error('[GlbTownStage] Failed to load scene GLB:', err);
      this.callbacks.onToast('3D 社区模型加载失败，请检查模型路径');
    }
  }

  private buildStreetFacilities(): void {
    // 1. Live Cinema Marquee outside 锦城影院
    const cinemaLm = this.map.landmarks.find((l) => l.id === 'lm_mall_2f_cinema');
    if (cinemaLm) {
      const wp = this.mapToWorld(cinemaLm.x, cinemaLm.y);
      const stand = new THREE.Group();
      stand.position.set(wp.x + 2.4, 0, wp.z - 1.2);
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 3.6, 0.28),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.5 }),
      );
      frame.position.y = 2.0;
      frame.castShadow = true;
      stand.add(frame);

      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.35, 0.7, 0.35),
        new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.4 }),
      );
      post.position.y = 0.35;
      stand.add(post);

      const tex = drawCinemaFallbackTexture();
      this.cinemaScreenMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.35,
        roughness: 0.25,
      });
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 3.3), this.cinemaScreenMat);
      screen.position.set(0, 2.0, 0.16);
      stand.add(screen);
      const screenBack = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 3.3), this.cinemaScreenMat);
      screenBack.position.set(0, 2.0, -0.16);
      screenBack.rotation.y = Math.PI;
      stand.add(screenBack);
      this.facilitiesGroup.add(stand);
    }

    // 2. Physical Community Bulletin Board beside 邻里亭
    const boardLm = this.map.landmarks.find((l) => l.id === 'lm_bulletin_board');
    if (boardLm) {
      const wp = this.mapToWorld(boardLm.x, boardLm.y);
      const group = new THREE.Group();
      group.position.set(wp.x + 1.2, 0, wp.z - 0.6);

      const legMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.5, metalness: 0.5 });
      for (const lx of [-1.0, 1.0]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.3, 8), legMat);
        leg.position.set(lx, 1.15, 0);
        leg.castShadow = true;
        group.add(leg);
      }
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(2.5, 0.14, 0.7),
        new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.6 }),
      );
      roof.position.set(0, 2.35, 0);
      roof.castShadow = true;
      group.add(roof);

      const bTex = drawBulletinTexture();
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(2.15, 1.35, 0.14),
        new THREE.MeshStandardMaterial({
          map: bTex,
          emissiveMap: bTex,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: 0.15,
          roughness: 0.45,
        }),
      );
      board.position.set(0, 1.55, 0);
      board.castShadow = true;
      board.userData.isBulletinBoard = true;
      this.bulletinMesh = board;
      group.add(board);
      this.facilitiesGroup.add(group);
    }
  }

  private buildNightStreetLamps(): void {
    // Warm pool lights along central plaza & hotpot food avenue (turned on cleanly at night)
    const spots: ReadonlyArray<[number, number]> = [
      [0, -24],
      [-22, -24],
      [22, -24],
      [0, 6],
      [-32, 6],
      [32, 6],
      [-50, -50],
      [50, -50],
    ];
    for (const [x, z] of spots) {
      const pt = new THREE.PointLight(0xffb86b, 0, 32, 1.6);
      pt.position.set(x, 6.2, z);
      this.scene.add(pt);
      this.nightLights.push(pt);
    }
  }

  private syncSelfWorldPosition(): void {
    const wp = this.mapToWorld(this.avatarX, this.avatarY);
    this.selfAvatar.root.position.set(wp.x, 0, wp.z);
    if (!this.camDetached) {
      this.camTarget.set(wp.x, 1.35, wp.z);
    }
  }

  private updateCameraTransform(): void {
    const horiz = Math.cos(this.camPitch) * this.camDist;
    const vert = Math.sin(this.camPitch) * this.camDist;
    const cx = this.camTarget.x + Math.sin(this.camYaw) * horiz;
    const cy = Math.max(1.2, this.camTarget.y + vert);
    const cz = this.camTarget.z + Math.cos(this.camYaw) * horiz;
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.camTarget);
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('contextmenu', this.onContextMenu);
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
  }

  private unbindEvents(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener('contextmenu', this.onContextMenu);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
  }

  private onContextMenu = (e: MouseEvent) => e.preventDefault();

  private onResize = () => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private onPointerDown = (e: PointerEvent) => {
    this.audio.unlock();
    this.draggingButton = e.button;
    this.dragMoved = false;
    this.pointerDownX = e.clientX;
    this.pointerDownY = e.clientY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.draggingButton === null) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY) > 5) {
      this.dragMoved = true;
    }

    // Shift + Left-drag (or middle-drag): 360° free orbit + pitch (never hijacks browser right-click gestures)
    if (this.draggingButton === 1 || (this.draggingButton === 0 && e.shiftKey)) {
      this.camYaw -= dx * 0.0065;
      this.camPitch = Math.max(MIN_PITCH_RAD, Math.min(MAX_PITCH_RAD, this.camPitch + dy * 0.0055));
      this.updateCameraTransform();
      return;
    }

    // Left-drag pan across the neighborhood
    if (this.draggingButton === 0 && this.dragMoved) {
      this.camDetached = true;
      const panScale = this.camDist * 0.0016;
      const rightX = Math.cos(this.camYaw);
      const rightZ = -Math.sin(this.camYaw);
      const fwdX = -Math.sin(this.camYaw);
      const fwdZ = -Math.cos(this.camYaw);
      this.camTarget.x += (-dx * rightX + dy * fwdX) * panScale;
      this.camTarget.z += (-dx * rightZ + dy * fwdZ) * panScale;
      const glb = this.map.meta.glbScene;
      if (glb) {
        this.camTarget.x = Math.max(glb.bounds.minX, Math.min(glb.bounds.maxX, this.camTarget.x));
        this.camTarget.z = Math.max(glb.bounds.minZ, Math.min(glb.bounds.maxZ, this.camTarget.z));
      }
      this.updateCameraTransform();
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    const wasLeftClick = this.draggingButton === 0 && !this.dragMoved && !e.shiftKey;
    this.draggingButton = null;
    if (wasLeftClick) {
      this.handleSceneClick(e);
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    this.camDist = Math.max(MIN_DISTANCE_M, Math.min(MAX_DISTANCE_M, this.camDist * factor));
    this.updateCameraTransform();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (k === 'e') {
      this.triggerNearAction();
      return;
    }
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
      this.keys.add(k);
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  private handleSceneClick(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    // 1. Check floating indoors door roster badges first
    const badgeSprites = [...this.doorBadges.values()].map((b) => b.sprite);
    if (badgeSprites.length > 0) {
      const badgeHits = this.raycaster.intersectObjects(badgeSprites, false);
      if (badgeHits.length > 0) {
        const bid = String(badgeHits[0].object.userData.buildingId ?? '');
        const badge = this.doorBadges.get(bid);
        if (badge) {
          this.callbacks.onBuildingRosterClick?.(badge.buildingId, badge.buildingName, badge.residents);
          return;
        }
      }
    }

    // 2. Check bulletin board click
    if (this.bulletinMesh) {
      const bHits = this.raycaster.intersectObject(this.bulletinMesh, false);
      if (bHits.length > 0) {
        this.callbacks.onOpenBulletinBoard?.();
        return;
      }
    }

    // 3. Check clicking on any visible AI resident
    if (this.residentClickHits.length > 0) {
      const rHits = this.raycaster.intersectObjects(this.residentClickHits, true);
      if (rHits.length > 0) {
        let cur: THREE.Object3D | null = rHits[0].object;
        while (cur && !cur.userData.residentId) cur = cur.parent;
        const rid = cur?.userData.residentId as string | undefined;
        const vis = rid ? this.residents.get(rid) : undefined;
        if (vis && !vis.snapshot.indoors) {
          this.approachPerson(vis.snapshot.x, vis.snapshot.y, vis.snapshot.floor, {
            onArrive: () => this.callbacks.onResidentInteract?.(vis.snapshot),
          });
          return;
        }
      }
    }

    // 4. Raycast to ground plane (Y = 0) and A* walk there
    const hitPt = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, hitPt)) {
      const mapPt = this.worldToMap(hitPt.x, hitPt.z);
      this.clickRipple.position.set(hitPt.x, 0.08, hitPt.z);
      this.clickRippleAge = 0;
      this.walkToTarget(mapPt.x, mapPt.y, 1);
    }
  }

  private loop = (nowMs: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.stepLighting(dt);
    this.stepLocalAvatar(dt, nowMs);
    this.stepRemoteEntities(dt);
    this.stepRipple(dt);

    if (nowMs - this.lastNearCheckAt >= 180) {
      this.lastNearCheckAt = nowMs;
      this.refreshNearAction();
    }

    // Keep directional shadow frustum centered around camera target for crisp street shadows
    this.sunLight.target.position.set(this.camTarget.x, 0, this.camTarget.z);
    this.sunLight.position.set(this.camTarget.x + 55, 88, this.camTarget.z + 42);
    this.sunLight.target.updateMatrixWorld();

    this.updateCameraTransform();
    this.renderer.render(this.scene, this.camera);
  };

  private stepLighting(dt: number): void {
    const targetNight = this.isNight ? 1 : 0;
    if (Math.abs(this.nightFactor - targetNight) > 0.002) {
      this.nightFactor += (targetNight - this.nightFactor) * Math.min(1, dt * 4);
      const n = this.nightFactor;
      const daySky = new THREE.Color(0xd2e7f8);
      const nightSky = new THREE.Color(0x0b1528);
      const sky = daySky.lerp(nightSky, n);
      this.scene.background = sky;
      if (this.scene.fog instanceof THREE.Fog) {
        this.scene.fog.color.copy(sky);
      }
      this.scene.environmentIntensity = 0.46 - n * 0.34;
      this.hemiLight.intensity = 0.72 - n * 0.42;
      this.hemiLight.color.setHex(n > 0.5 ? 0x6b87b5 : 0xf2f8ff);
      this.sunLight.intensity = 2.05 - n * 1.7;
      this.sunLight.color.setHex(n > 0.5 ? 0x9bb8e8 : 0xfff3de);
      for (const pl of this.nightLights) {
        pl.intensity = n * 28;
      }
      this.reskinHandle?.setNightFactor(n);
      this.decorHandle?.setNightFactor(n);
      if (this.cinemaScreenMat) {
        this.cinemaScreenMat.emissiveIntensity = 0.35 + n * 0.85;
      }
    }
  }

  private stepRipple(dt: number): void {
    if (this.clickRippleAge < 0.65) {
      this.clickRippleAge += dt;
      const t = this.clickRippleAge / 0.65;
      const scale = 0.7 + t * 2.2;
      this.clickRipple.scale.setScalar(scale);
      (this.clickRipple.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - t) * 0.75);
    } else {
      (this.clickRipple.material as THREE.MeshBasicMaterial).opacity = 0;
    }
  }

  private stepLocalAvatar(dt: number, nowMs: number): void {
    const pxPerMeter = this.map.meta.glbScene?.pxPerMeter ?? 40;
    let moveRight = 0;
    let moveFwd = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) moveRight -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) moveRight += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) moveFwd += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) moveFwd -= 1;

    const sprinting = this.runMode || this.keys.has('shift');
    const speedPx = (sprinting ? PLAYER_RUN_SPEED_MPS : ADULT_WALK_SPEED_MPS) * pxPerMeter;
    let moving = false;

    if (moveRight !== 0 || moveFwd !== 0) {
      if (this.seatSlot) {
        this.seatSlot = null;
        this.selfAvatar.setSeated(false);
        this.callbacks.onStandRequest?.();
      }
      this.walkWaypoints = [];
      this.onArriveCallback = null;
      this.camDetached = false;

      const len = Math.hypot(moveRight, moveFwd) || 1;
      const nr = moveRight / len;
      const nf = moveFwd / len;
      // Camera-relative horizontal basis in world (X, Z)
      const worldDx = nr * Math.cos(this.camYaw) - nf * Math.sin(this.camYaw);
      const worldDz = -nr * Math.sin(this.camYaw) - nf * Math.cos(this.camYaw);

      const next = resolveCircleMovement(
        this.avatarX,
        this.avatarY,
        this.avatarX + worldDx * speedPx * dt,
        this.avatarY + worldDz * speedPx * dt,
        this.map.meta.avatarRadiusPx,
        1,
        this.map,
      );
      if (Math.hypot(next.x - this.avatarX, next.y - this.avatarY) > 0.2) {
        this.avatarX = next.x;
        this.avatarY = next.y;
        this.avatarYaw = Math.atan2(worldDx, worldDz);
        this.selfAvatar.setTargetYawRad(this.avatarYaw);
        this.avatarFacing = this.yawToFacing(this.avatarYaw);
        moving = true;
      }
    } else if (this.walkWaypoints.length > 0) {
      this.camDetached = false;
      let rem = speedPx * dt;
      let dxLast = 0;
      let dyLast = 0;
      while (rem > 0 && this.walkWaypoints.length > 0) {
        const wp = this.walkWaypoints[0];
        const dx = wp.x - this.avatarX;
        const dy = wp.y - this.avatarY;
        const d = Math.hypot(dx, dy);
        if (d <= rem) {
          this.avatarX = wp.x;
          this.avatarY = wp.y;
          dxLast = dx;
          dyLast = dy;
          this.walkWaypoints.shift();
          rem -= d;
        } else {
          this.avatarX += (dx / d) * rem;
          this.avatarY += (dy / d) * rem;
          dxLast = dx;
          dyLast = dy;
          rem = 0;
        }
      }
      if (Math.hypot(dxLast, dyLast) > 0.01) {
        this.avatarYaw = Math.atan2(dxLast, dyLast);
        this.selfAvatar.setTargetYawRad(this.avatarYaw);
        this.avatarFacing = this.yawToFacing(this.avatarYaw);
      }
      moving = true;
      if (this.walkWaypoints.length === 0 && this.onArriveCallback) {
        const cb = this.onArriveCallback;
        this.onArriveCallback = null;
        cb();
      }
    }

    const wp = this.mapToWorld(this.avatarX, this.avatarY);
    this.selfAvatar.root.position.set(wp.x, 0, wp.z);
    this.selfAvatar.update(dt, moving, sprinting);
    this.audio.update(wp.x, wp.z, 1, this.isNight, nowMs);

    if (!this.camDetached) {
      this.camTarget.x += (wp.x - this.camTarget.x) * Math.min(1, dt * 8);
      this.camTarget.z += (wp.z - this.camTarget.z) * Math.min(1, dt * 8);
      this.camTarget.y = 1.35;
    }

    if (moving && nowMs - this.lastMoveEmitAt >= 90) {
      this.lastMoveEmitAt = nowMs;
      this.callbacks.onAvatarChange({
        x: Math.round(this.avatarX),
        y: Math.round(this.avatarY),
        floor: this.avatarFloor,
        facing: this.avatarFacing,
      });
      this.callbacks.onLocalMove?.({
        x: Math.round(this.avatarX),
        y: Math.round(this.avatarY),
        floor: this.avatarFloor,
        yawRad: this.avatarYaw,
        moving: true,
        sprinting,
      });
    } else if (!moving && nowMs - this.lastMoveEmitAt >= 300 && this.lastMoveEmitAt > 0) {
      // One idle update after stopping
      this.lastMoveEmitAt = 0;
      this.callbacks.onAvatarChange({
        x: Math.round(this.avatarX),
        y: Math.round(this.avatarY),
        floor: this.avatarFloor,
        facing: this.avatarFacing,
      });
      this.callbacks.onLocalMove?.({
        x: Math.round(this.avatarX),
        y: Math.round(this.avatarY),
        floor: this.avatarFloor,
        yawRad: this.avatarYaw,
        moving: false,
        sprinting: false,
      });
    }
  }

  private stepRemoteEntities(dt: number): void {
    const lerpAlpha = Math.min(1, dt * 10);
    for (const rp of this.remotePlayers.values()) {
      rp.x += (rp.targetX - rp.x) * lerpAlpha;
      rp.y += (rp.targetY - rp.y) * lerpAlpha;
      const wp = this.mapToWorld(rp.x, rp.y);
      rp.avatar.root.position.set(wp.x, 0, wp.z);
      rp.avatar.setTargetYawRad(rp.yawRad);
      rp.avatar.update(dt, rp.moving, rp.sprinting);
    }

    for (const rv of this.residents.values()) {
      rv.x += (rv.targetX - rv.x) * lerpAlpha;
      rv.y += (rv.targetY - rv.y) * lerpAlpha;
      const wp = this.mapToWorld(rv.x, rv.y);
      rv.avatar.root.position.set(wp.x, 0, wp.z);
      rv.avatar.root.visible = !rv.snapshot.indoors;
      if (!rv.snapshot.indoors) {
        rv.avatar.setTargetYawRad(rv.yawRad);
        rv.avatar.update(dt, rv.snapshot.moving, false);
      }
    }
  }

  private refreshNearAction(): void {
    this.currentNearDoor = null;
    if (this.seatSlot) {
      this.setNearAction({ kind: 'stand', label: `起身离开（${this.seatSlot.label}）` });
      return;
    }

    // 1. Check nearby visible resident
    let nearestRes: ResidentSnapshot | null = null;
    let nearestResDist = INTERACT_RADIUS_PX + 36;
    for (const rv of this.residents.values()) {
      if (rv.snapshot.indoors) continue;
      const d = Math.hypot(rv.snapshot.x - this.avatarX, rv.snapshot.y - this.avatarY);
      if (d < nearestResDist) {
        nearestResDist = d;
        nearestRes = rv.snapshot;
      }
    }
    if (nearestRes) {
      this.setNearAction({
        kind: 'resident',
        resident: nearestRes,
        label: `跟${nearestRes.nickname}搭话`,
      });
      return;
    }

    // 2. Check nearby building door with indoors residents
    const wpSelf = this.mapToWorld(this.avatarX, this.avatarY);
    for (const badge of this.doorBadges.values()) {
      if (Math.hypot(badge.worldX - wpSelf.x, badge.worldZ - wpSelf.z) <= 4.2) {
        this.currentNearDoor = badge;
        this.setNearAction({
          kind: 'bulletin',
          label: `敲门喊${badge.buildingName}里的街坊（${badge.residents.length}人）`,
        });
        return;
      }
    }

    // 3. Check nearby bulletin board
    const boardLm = this.map.landmarks.find((l) => l.id === 'lm_bulletin_board');
    if (boardLm && Math.hypot(boardLm.x - this.avatarX, boardLm.y - this.avatarY) <= INTERACT_RADIUS_PX + 40) {
      this.setNearAction({ kind: 'bulletin', label: '查看社区公告栏' });
      return;
    }

    // 4. Check nearby free outdoor seat slot
    let nearestSlot: InteractionSlot | null = null;
    let nearestSlotDist = INTERACT_RADIUS_PX + 12;
    for (const slot of this.slots) {
      const occ = this.occupiedSlots[slot.id];
      if (occ && occ !== this.selfAccountId) continue;
      const d = Math.hypot(slot.x - this.avatarX, slot.y - this.avatarY);
      if (d < nearestSlotDist) {
        nearestSlotDist = d;
        nearestSlot = slot;
      }
    }
    if (nearestSlot) {
      this.setNearAction({ kind: 'slot', slot: nearestSlot, label: `坐下 · ${nearestSlot.label}` });
      return;
    }

    this.setNearAction(null);
  }

  private setNearAction(next: NearAction): void {
    const prevKey = this.currentNearAction ? `${this.currentNearAction.kind}:${this.currentNearAction.label}` : '';
    const nextKey = next ? `${next.kind}:${next.label}` : '';
    if (prevKey !== nextKey) {
      this.currentNearAction = next;
      this.callbacks.onNearActionChange(next);
    }
  }

  private yawToFacing(yaw: number): AvatarState['facing'] {
    const ax = Math.sin(yaw);
    const az = Math.cos(yaw);
    if (Math.abs(ax) > Math.abs(az)) return ax >= 0 ? 'right' : 'left';
    return az >= 0 ? 'down' : 'up';
  }

  private rebuildDoorBadges(): void {
    const grouped = new Map<string, { name: string; list: ResidentSnapshot[] }>();
    for (const rv of this.residents.values()) {
      const snap = rv.snapshot;
      if (!snap.indoors || !snap.indoorsBuildingId) continue;
      let g = grouped.get(snap.indoorsBuildingId);
      if (!g) {
        g = { name: snap.indoorsBuildingName ?? '社区建筑', list: [] };
        grouped.set(snap.indoorsBuildingId, g);
      }
      g.list.push(snap);
    }

    // Remove obsolete badges
    for (const [bid, old] of this.doorBadges.entries()) {
      if (!grouped.has(bid)) {
        this.badgesGroup.remove(old.sprite);
        old.sprite.material.dispose();
        old.texture.dispose();
        this.doorBadges.delete(bid);
      }
    }

    // Create or update active badges
    const bldgById = new Map(this.map.buildings.map((b) => [b.id, b]));
    for (const [bid, info] of grouped.entries()) {
      const existing = this.doorBadges.get(bid);
      const sig = info.list.map((r) => r.residentId).sort().join(',');
      if (existing && existing.residents.map((r) => r.residentId).sort().join(',') === sig) {
        existing.residents = info.list;
        continue;
      }
      if (existing) {
        this.badgesGroup.remove(existing.sprite);
        existing.sprite.material.dispose();
        existing.texture.dispose();
      }
      const b = bldgById.get(bid);
      const sample = info.list[0];
      const wp = this.mapToWorld(b?.x ?? sample.x, b?.y ?? sample.y);
      const tex = drawDoorRosterBadge(info.name, info.list);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(wp.x, 4.4, wp.z);
      sprite.scale.set(5.4, 1.15, 1);
      sprite.renderOrder = 10;
      sprite.userData.buildingId = bid;
      this.badgesGroup.add(sprite);
      this.doorBadges.set(bid, {
        buildingId: bid,
        buildingName: info.name,
        residents: info.list,
        worldX: wp.x,
        worldZ: wp.z,
        sprite,
        texture: tex,
      });
    }
  }

  // ── Public stage contract matching TownStage ────────────────────────────────

  setMap(nextMap: TownMap): void {
    this.map = nextMap;
    this.navigator.rebuildAll(nextMap);
    this.slots = deriveInteractionSlots(nextMap);
  }

  setMode(_mode: AppMode): void {}
  setEditorTool(_tool: EditorTool): void {}
  setEditorFloor(_floor: number): void {}
  setSelection(_sel: SelectionTarget): void {}
  setCutawayAll(_cutaway: boolean): void {}
  setGhostOptions(_show: boolean, _side: 'left' | 'right'): void {}
  finishDraftPolygon(): void {}
  cancelDraftPolygon(): void {}

  setNight(night: boolean): void {
    this.isNight = night;
  }

  setAudioOptions(muted: boolean, volume: number): void {
    this.audio.setMuted(muted);
    this.audio.setVolume(volume);
  }

  setRunMode(run: boolean): void {
    this.runMode = run;
  }

  resetCameraYaw(): void {
    this.camYaw = DEFAULT_YAW_RAD;
    this.camPitch = DEFAULT_PITCH_RAD;
    this.camDist = DEFAULT_DISTANCE_M;
    this.camDetached = false;
    this.syncSelfWorldPosition();
    this.updateCameraTransform();
  }

  setSelfProfile(accountId: string, displayName: string, outfitColor: string): void {
    this.selfAccountId = accountId;
    this.selfAvatar.setOutfitHex(getOutfitHex(outfitColor));
    this.selfAvatar.setNameplate(displayName, this.seatSlot?.statusText ?? null);
  }

  setCinemaMovies(movies: NowShowingMovie[]): void {
    this.cinemaMovies = movies;
    this.cinemaIdx = 0;
    const renderCur = () => {
      if (!this.cinemaScreenMat || this.cinemaMovies.length === 0) return;
      const movie = this.cinemaMovies[this.cinemaIdx % this.cinemaMovies.length];
      this.cinemaIdx++;
      const applyTex = (tex: THREE.Texture) => {
        if (!this.cinemaScreenMat) return;
        this.cinemaScreenMat.map?.dispose();
        this.cinemaScreenMat.map = tex;
        this.cinemaScreenMat.emissiveMap = tex;
        this.cinemaScreenMat.needsUpdate = true;
      };
      if (movie.posterPath) {
        new THREE.TextureLoader().load(
          movie.posterPath,
          (t) => {
            t.colorSpace = THREE.SRGBColorSpace;
            applyTex(t);
          },
          undefined,
          () => applyTex(drawCinemaFallbackTexture(movie)),
        );
      } else {
        applyTex(drawCinemaFallbackTexture(movie));
      }
    };
    renderCur();
    if (this.cinemaTimer !== null) window.clearInterval(this.cinemaTimer);
    if (movies.length > 1) {
      this.cinemaTimer = window.setInterval(renderCur, 9000);
    }
  }

  syncResidents(list: ResidentSnapshot[]): void {
    const activeIds = new Set<string>();
    for (const snap of list) {
      activeIds.add(snap.residentId);
      let vis = this.residents.get(snap.residentId);
      if (!vis) {
        const av = new Avatar3D({
          displayName: snap.nickname,
          isResident: true,
          appearance: snap.appearance,
          residentId: snap.residentId,
        });
        av.root.userData.residentId = snap.residentId;
        this.avatarsGroup.add(av.root);
        vis = {
          avatar: av,
          snapshot: snap,
          x: snap.x,
          y: snap.y,
          targetX: snap.x,
          targetY: snap.y,
          yawRad: snap.yawRad,
        };
        const wp = this.mapToWorld(snap.x, snap.y);
        av.root.position.set(wp.x, 0, wp.z);
        this.residents.set(snap.residentId, vis);
      }
      vis.snapshot = snap;
      vis.targetX = snap.x;
      vis.targetY = snap.y;
      vis.yawRad = snap.yawRad;
      vis.avatar.setNameplate(snap.nickname, snap.activityLabel);
      vis.avatar.setThinking(snap.thinking);
      vis.avatar.setSeated(Boolean(snap.seatSlotId), snap.yawRad);
      vis.avatar.setActionPose(snap.actionPose);
      vis.avatar.setMoodCue(snap.moodCue);
      vis.avatar.setVehicle(snap.vehicle ?? null);
    }

    for (const [id, vis] of this.residents.entries()) {
      if (!activeIds.has(id)) {
        this.avatarsGroup.remove(vis.avatar.root);
        vis.avatar.dispose();
        this.residents.delete(id);
      }
    }

    this.residentClickHits = [...this.residents.values()]
      .filter((v) => !v.snapshot.indoors)
      .map((v) => v.avatar.root);
    this.rebuildDoorBadges();
  }

  syncRemotePlayers(players: PlayerSnapshot[], occupiedSlots: Record<string, string>): void {
    this.occupiedSlots = { ...occupiedSlots };
    const seen = new Set<string>();
    for (const p of players) {
      if (p.accountId === this.selfAccountId) continue;
      seen.add(p.accountId);
      let rp = this.remotePlayers.get(p.accountId);
      if (!rp) {
        const av = new Avatar3D({
          outfitHex: getOutfitHex(p.outfitColor),
          displayName: p.displayName,
          seed: [...p.accountId].reduce((h, c) => h + c.charCodeAt(0), 0),
        });
        this.avatarsGroup.add(av.root);
        rp = {
          avatar: av,
          x: p.x,
          y: p.y,
          targetX: p.x,
          targetY: p.y,
          yawRad: p.yawRad,
          moving: p.moving,
          sprinting: Boolean(p.sprinting),
          seatSlotId: p.seatSlotId,
        };
        const wp = this.mapToWorld(p.x, p.y);
        av.root.position.set(wp.x, 0, wp.z);
        this.remotePlayers.set(p.accountId, rp);
      }
      rp.targetX = p.x;
      rp.targetY = p.y;
      rp.yawRad = p.yawRad;
      rp.moving = p.moving;
      rp.sprinting = Boolean(p.sprinting);
      rp.seatSlotId = p.seatSlotId;
      rp.avatar.setOutfitHex(getOutfitHex(p.outfitColor));
      rp.avatar.setNameplate(p.displayName, p.seatSlotId ? '歇脚中' : null);
      rp.avatar.setSeated(Boolean(p.seatSlotId), p.yawRad);
    }

    for (const [id, rp] of this.remotePlayers.entries()) {
      if (!seen.has(id)) {
        this.avatarsGroup.remove(rp.avatar.root);
        rp.avatar.dispose();
        this.remotePlayers.delete(id);
      }
    }
  }

  removeRemotePlayer(accountId: string): void {
    const rp = this.remotePlayers.get(accountId);
    if (!rp) return;
    this.avatarsGroup.remove(rp.avatar.root);
    rp.avatar.dispose();
    this.remotePlayers.delete(accountId);
  }

  showPlayerChatBubble(accountId: string, content: string): void {
    if (accountId === this.selfAccountId) {
      this.selfAvatar.showChatBubble(content);
      return;
    }
    const rp = this.remotePlayers.get(accountId);
    if (rp) {
      rp.avatar.showChatBubble(content);
      return;
    }
    const rv = this.residents.get(accountId);
    if (rv) {
      rv.avatar.showChatBubble(content);
    }
  }

  confirmSeatedSlot(slot: InteractionSlot): void {
    this.seatSlot = slot;
    this.walkWaypoints = [];
    this.avatarX = slot.x;
    this.avatarY = slot.y;
    this.avatarYaw = slot.yawRad;
    this.selfAvatar.setSeated(true, slot.yawRad);
    this.syncSelfWorldPosition();
    this.callbacks.onAvatarChange({
      x: Math.round(this.avatarX),
      y: Math.round(this.avatarY),
      floor: 1,
      facing: this.yawToFacing(slot.yawRad),
    });
  }

  jumpTo(x: number, y: number, _floor = 1, emitMove = true): void {
    const grid = this.navigator.getGrid(1);
    const snapped = grid?.findNearestWalkableCell(x, y, 360);
    const pt = snapped && grid ? grid.cellToWorld(snapped.c, snapped.r) : { x, y };
    this.seatSlot = null;
    this.selfAvatar.setSeated(false);
    this.walkWaypoints = [];
    this.onArriveCallback = null;
    this.avatarX = pt.x;
    this.avatarY = pt.y;
    this.camDetached = false;
    this.syncSelfWorldPosition();
    this.callbacks.onAvatarChange({
      x: Math.round(this.avatarX),
      y: Math.round(this.avatarY),
      floor: 1,
      facing: this.avatarFacing,
    });
    if (emitMove) {
      this.callbacks.onLocalMove?.({
        x: Math.round(this.avatarX),
        y: Math.round(this.avatarY),
        floor: 1,
        yawRad: this.avatarYaw,
        moving: false,
        sprinting: false,
        teleport: true,
      });
    }
  }

  walkToTarget(x: number, y: number, _floor = 1): void {
    if (this.seatSlot) {
      this.seatSlot = null;
      this.selfAvatar.setSeated(false);
      this.callbacks.onStandRequest?.();
    }
    const steps = this.navigator.planRoute(
      { x: this.avatarX, y: this.avatarY, floor: 1 },
      { x, y, floor: 1 },
      280,
    );
    if (!steps || steps.length === 0) {
      this.callbacks.onToast('这个位置有建筑或障碍挡路，走不过去');
      return;
    }
    const pts: Point[] = [];
    for (const s of steps) {
      if (s.type === 'walk') pts.push(...s.waypoints);
    }
    this.walkWaypoints = pts;
    this.onArriveCallback = null;
    this.camDetached = false;
  }

  focusWorldPoint(x: number, y: number): void {
    const wp = this.mapToWorld(x, y);
    this.camTarget.set(wp.x, 1.35, wp.z);
    this.camDetached = true;
    this.updateCameraTransform();
  }

  approachPerson(x: number, y: number, _floor: number, opts?: { onArrive?: () => void }): void {
    const pxPerMeter = this.map.meta.glbScene?.pxPerMeter ?? 40;
    const dist = Math.hypot(x - this.avatarX, y - this.avatarY);
    if (dist <= 1.5 * pxPerMeter) {
      this.avatarYaw = Math.atan2(x - this.avatarX, y - this.avatarY);
      this.selfAvatar.setTargetYawRad(this.avatarYaw);
      opts?.onArrive?.();
      return;
    }
    const stopPx = 1.0 * pxPerMeter;
    const tx = x - ((x - this.avatarX) / dist) * stopPx;
    const ty = y - ((y - this.avatarY) / dist) * stopPx;
    this.walkToTarget(tx, ty, 1);
    this.onArriveCallback = opts?.onArrive ?? null;
  }

  triggerNearAction(): void {
    const act = this.currentNearAction;
    if (!act) return;
    if (act.kind === 'stand') {
      this.seatSlot = null;
      this.selfAvatar.setSeated(false);
      this.callbacks.onStandRequest?.();
      return;
    }
    if (act.kind === 'resident') {
      this.callbacks.onResidentInteract?.(act.resident);
      return;
    }
    if (act.kind === 'slot') {
      this.callbacks.onSitRequest?.(act.slot.id);
      return;
    }
    if (act.kind === 'bulletin') {
      if (this.currentNearDoor) {
        this.callbacks.onBuildingRosterClick?.(
          this.currentNearDoor.buildingId,
          this.currentNearDoor.buildingName,
          this.currentNearDoor.residents,
        );
      } else {
        this.callbacks.onOpenBulletinBoard?.();
      }
    }
  }

  destroy(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    if (this.cinemaTimer !== null) window.clearInterval(this.cinemaTimer);
    this.unbindEvents();
    this.reskinHandle?.dispose();
    this.decorHandle?.dispose();
    this.envRenderTarget?.dispose();
    this.selfAvatar.dispose();
    this.remotePlayers.forEach((rp) => rp.avatar.dispose());
    this.residents.forEach((rv) => rv.avatar.dispose());
    this.doorBadges.forEach((b) => {
      b.sprite.material.dispose();
      b.texture.dispose();
    });
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
