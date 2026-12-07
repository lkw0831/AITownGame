import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  ISO_GRID,
  MultiFloorNavigator,
  findBuildingFloorAtPoint,
  getBuildingBounds,
  getPropBounds,
  getPropCollisionPolygon,
  isPointInCutaway,
  isoToScreenExact,
  pointInPolygon,
  resolveCircleMovement,
  screenToIso,
  translateBuildingWithDependents,
  type Point,
  type Portal,
  type Prop,
  type RouteStep,
  type TownMap,
} from '@aitown/shared';
import { Avatar3D } from './avatar3d.js';
import { buildChengduGround3D } from './ground3d.js';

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

export interface StageCallbacks {
  onAvatarChange: (state: AvatarState) => void;
  onNearPortalChange: (portal: Portal | null) => void;
  onSelect: (selection: SelectionTarget) => void;
  onMapCommit: (map: TownMap) => void;
  onToast: (message: string) => void;
  onDraftCountChange: (count: number) => void;
}

interface BuildingVisual {
  group: THREE.Group;
  extMat: THREE.MeshBasicMaterial;
  intMesh: THREE.Mesh | null;
  intMat: THREE.MeshBasicMaterial | null;
  extAlpha: number;
}

interface PropVisual {
  group: THREE.Group;
  cardMesh: THREE.Mesh;
  cardMat: THREE.MeshBasicMaterial;
  shadowMesh: THREE.Mesh;
  glbContainer: THREE.Group;
  loadedModelUrl: string | null;
  isRooftop: boolean;
  hostBuildingId: string | null;
}

const YAW_RAD = (ISO_GRID.yawDeg * Math.PI) / 180;
const PITCH_RAD = (ISO_GRID.pitchDeg * Math.PI) / 180;
const CAM_DIST = 260;
const CAM_DIR = new THREE.Vector3(
  Math.sin(YAW_RAD) * Math.cos(PITCH_RAD),
  Math.sin(PITCH_RAD),
  Math.cos(YAW_RAD) * Math.cos(PITCH_RAD),
).normalize();

const textureLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();
const textureCache = new Map<string, THREE.Texture>();
const glbCache = new Map<string, Promise<THREE.Group | null>>();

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
};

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

/**
 * Unified Three.js Orthographic Isometric 3D/2.5D Hybrid Engine for 《川渝幸福巷》.
 * - True 3D metric space `(X=u, Y=height_m, Z=w)` aligned 0.00px with `ISO_GRID`
 * - Automatic `.glb` 3D model hot-loading & 0–360° rotation with exact rotated collision
 * - Crisp camera-aligned vertical 2.5D cards for photorealistic buildings & flora
 * - True 3D articulated protagonist (auto-upgrades to `/assets/models/avatar_man.glb`)
 * - Full Explore (WASD + A* click-walk + left-drag free-camera + 2F cutaway) & Editor parity
 */
export class TownStage {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private resizeObserver: ResizeObserver;

  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;

  private groundGroup: THREE.Group | null = null;
  private entityGroup = new THREE.Group();
  private nightLightsGroup = new THREE.Group();
  private pathGroup = new THREE.Group();
  private overlayGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();

  private buildingVisuals = new Map<string, BuildingVisual>();
  private propVisuals = new Map<string, PropVisual>();
  private availableModels = new Set<string>();
  private softShadowTex = makeSoftShadowTexture();

  private map: TownMap;
  private navigator: MultiFloorNavigator;
  private callbacks: StageCallbacks;

  private mode: AppMode = 'explore';
  private editorTool: EditorTool = 'select';
  private editorFloor = 1;
  private selection: SelectionTarget = null;
  private isNight = false;
  private cutawayAll = false;
  private showGhost = true;
  private ghostSide: 'left' | 'right' = 'right';

  private avatar: Avatar3D;
  private avatarX = 0;
  private avatarY = 0;
  private avatarFloor = 1;
  private avatarFacing: AvatarState['facing'] = 'down';
  private nearPortal: Portal | null = null;

  private route: RouteStep[] = [];
  private currentWaypoints: Point[] = [];
  private activeCutawayIds = new Set<string>();

  // Camera state in 2D map space (exact 1:1 with screenToIso!)
  private camX = 1800;
  private camY = 1400;
  private zoom = 1.15;
  private cameraFree = false;

  // Input state
  private keys = new Set<string>();
  private isPanning = false;
  private isLeftDragChecking = false;
  private leftDownScreen = { x: 0, y: 0 };
  private panStartScreen = { x: 0, y: 0 };
  private panStartCam = { x: 0, y: 0 };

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
  private destroyed = false;

  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private constructor(container: HTMLElement, map: TownMap, callbacks: StageCallbacks) {
    this.container = container;
    this.map = map;
    this.callbacks = callbacks;
    this.navigator = new MultiFloorNavigator(map);

    const spawn = map.landmarks.find((l) => l.id === 'lm_plaza_center') ?? { x: 1960, y: 1580, floor: 1 };
    this.avatarX = spawn.x;
    this.avatarY = spawn.y;
    this.avatarFloor = spawn.floor;
    this.camX = this.avatarX;
    this.camY = this.avatarY - 40;

    // WebGLRenderer with crisp shadows & ACES tone mapping
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9ca79d);

    this.camera = new THREE.OrthographicCamera(-20, 20, 12, -12, -400, 900);
    this.updateCameraProjection();

    // Realistic Chengdu overcast-warm daylight lighting + soft shadow rig
    this.hemiLight = new THREE.HemisphereLight(0xf3f6fc, 0x7b756a, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 1.55);
    this.sunLight.position.set(110, 120, 15);
    this.sunLight.target.position.set(38, 0, 50);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.left = -82;
    this.sunLight.shadow.camera.right = 82;
    this.sunLight.shadow.camera.top = 82;
    this.sunLight.shadow.camera.bottom = -82;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 360;
    this.sunLight.shadow.bias = -0.0004;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0xc8dcf2, 0.35);
    this.fillLight.position.set(-60, 55, 95);
    this.scene.add(this.fillLight);

    // Scene hierarchy
    this.scene.add(this.entityGroup);
    this.scene.add(this.nightLightsGroup);
    this.scene.add(this.pathGroup);
    this.scene.add(this.overlayGroup);
    this.scene.add(this.ghostGroup);

    // Protagonist 3D Avatar (auto-upgrades if /assets/models/avatar_man.glb is present)
    this.avatar = new Avatar3D(this.availableModels);
    this.scene.add(this.avatar.root);
    this.syncAvatarTransform();

    // Scale ghost (exact 1.74m cyan silhouette for editor scale reference)
    this.buildScaleGhost();

    // Build ground & entities
    this.rebuildGround();
    this.rebuildScene();
    this.rebuildNightLights();
    this.applyLighting();

    // Fetch available .glb models silently (zero 404 console spam!)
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
      this.upgradeAvailablePropModels();
    } catch {
      // Offline or static-only mode
    }
  }

  private upgradeAvailablePropModels(): void {
    for (const prop of this.map.props) {
      if (!prop.modelUrl || !this.availableModels.has(prop.modelUrl)) continue;
      const vis = this.propVisuals.get(prop.id);
      if (!vis || vis.loadedModelUrl === prop.modelUrl) continue;
      vis.loadedModelUrl = prop.modelUrl;
      void this.attachGlbToProp(prop, vis);
    }
  }

  private async attachGlbToProp(prop: Prop, vis: PropVisual): Promise<void> {
    if (!prop.modelUrl) return;
    const model = await loadCachedGlb(prop.modelUrl);
    if (!model || this.destroyed) return;
    // Normalize bottom-center to Y = 0 and scale cleanly to prop's real-world metric height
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
    vis.shadowMesh.visible = false; // Real 3D directional shadow replaces 2D card shadow!
  }

  private handleResize(): void {
    if (this.destroyed) return;
    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    this.renderer.setSize(w, h);
    this.updateCameraProjection();
  }

  private updateCameraProjection(): void {
    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    const pxPerM = ISO_GRID.orthoScalePxPerMeter * this.zoom;
    const halfW = w / 2 / pxPerM;
    const halfH = h / 2 / pxPerM;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();

    const iso = screenToIso(this.camX, this.camY);
    const target = new THREE.Vector3(iso.u, 0, iso.w);
    this.camera.position.copy(target).addScaledVector(CAM_DIR, CAM_DIST);
    this.camera.lookAt(target);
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
      wireframe: false,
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
    if (this.groundGroup) {
      this.scene.remove(this.groundGroup);
    }
    const maxAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    this.groundGroup = buildChengduGround3D(this.map, maxAniso);
    this.scene.add(this.groundGroup);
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

      // Subtle glowing pool disc on ground
      const glow = new THREE.Mesh(
        new THREE.CircleGeometry(p.preset === 'street_lamp' ? 3.2 : 2.0, 20),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.2,
          depthWrite: false,
        }),
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(u, 0.05, w);
      this.nightLightsGroup.add(glow);
    }
    this.nightLightsGroup.visible = this.isNight;
  }

  private applyLighting(): void {
    if (this.isNight) {
      this.scene.background = new THREE.Color(0x162033);
      this.hemiLight.color.setHex(0x3a5280);
      this.hemiLight.groundColor.setHex(0x1b2434);
      this.hemiLight.intensity = 0.62;
      this.sunLight.color.setHex(0x88aee6);
      this.sunLight.intensity = 0.52;
      this.fillLight.intensity = 0.14;
      this.renderer.toneMappingExposure = 0.96;
    } else {
      this.scene.background = new THREE.Color(0xa6b0a6);
      this.hemiLight.color.setHex(0xf3f6fc);
      this.hemiLight.groundColor.setHex(0x7c766b);
      this.hemiLight.intensity = 1.05;
      this.sunLight.color.setHex(0xfff5e4);
      this.sunLight.intensity = 1.55;
      this.fillLight.intensity = 0.35;
      this.renderer.toneMappingExposure = 1.05;
    }
    this.nightLightsGroup.visible = this.isNight;
    // Tint 2.5D cards subtly at night so they harmonize with 3D moonlight
    const tint = this.isNight ? new THREE.Color(0x7d92b8) : new THREE.Color(0xffffff);
    for (const vis of this.buildingVisuals.values()) {
      vis.extMat.color.copy(tint);
      if (vis.intMat) vis.intMat.color.setHex(this.isNight ? 0xffe4bd : 0xffffff);
    }
    for (const vis of this.propVisuals.values()) {
      vis.cardMat.color.copy(tint);
    }
  }

  private rebuildScene(): void {
    this.entityGroup.clear();
    this.buildingVisuals.clear();
    this.propVisuals.clear();

    // 1. Buildings (crisp vertical Y-billboard planes shifted along CAM_DIR to SW-NE separating depth!)
    for (const b of this.map.buildings) {
      const group = new THREE.Group();
      const iso = screenToIso(b.x, b.y);
      const wM = (b.width * b.scale) / ISO_GRID.orthoScalePxPerMeter;
      const hM = (b.height * b.scale) / ISO_GRID.pxPerMeter;

      // Exact SW-NE depth separation along CAM_DIR so avatar walks cleanly in front of SW/SE/NE AND behind NW!
      let depthShift = 0;
      if (b.basePolygon && b.basePolygon.length >= 4) {
        const ne = screenToIso(b.basePolygon[1].x, b.basePolygon[1].y);
        const sw = screenToIso(b.basePolygon[3].x, b.basePolygon[3].y);
        const midU = (ne.u + sw.u) / 2;
        const midW = (ne.w + sw.w) / 2;
        const anchorVec = new THREE.Vector3(iso.u, 0, iso.w);
        const midVec = new THREE.Vector3(midU, 0, midW);
        depthShift = midVec.sub(anchorVec).dot(CAM_DIR);
      }

      group.position.set(iso.u, 0.02, iso.w).addScaledVector(CAM_DIR, depthShift);

      const extUrl = b.textures.exterior ?? '/assets/realistic/apt_old_3_ext.webp';
      const extTex = getCachedTexture(extUrl);
      const extGeo = new THREE.PlaneGeometry(wM, hM);
      extGeo.translate(0, hM / 2, 0);
      const extMat = new THREE.MeshBasicMaterial({
        map: extTex,
        transparent: true,
        alphaTest: 0.08,
        side: THREE.DoubleSide,
      });
      const extMesh = new THREE.Mesh(extGeo, extMat);
      extMesh.rotation.y = YAW_RAD;
      group.add(extMesh);

      let intMesh: THREE.Mesh | null = null;
      let intMat: THREE.MeshBasicMaterial | null = null;
      if (b.textures.interior) {
        const intTex = getCachedTexture(b.textures.interior);
        const intGeo = new THREE.PlaneGeometry(wM * 1.04, hM * 0.86);
        intGeo.translate(0, (hM * 0.86) / 2, 0);
        intMat = new THREE.MeshBasicMaterial({
          map: intTex,
          transparent: true,
          alphaTest: 0.08,
          side: THREE.DoubleSide,
        });
        intMesh = new THREE.Mesh(intGeo, intMat);
        intMesh.rotation.y = YAW_RAD;
        // Place interior backdrop cleanly behind the walkable 1F/2F floor so 3D avatar renders inside rooms!
        intMesh.position.addScaledVector(CAM_DIR, -6.5);
        intMesh.visible = false;
        group.add(intMesh);
      }

      this.entityGroup.add(group);
      this.buildingVisuals.set(b.id, { group, extMat, intMesh, intMat, extAlpha: 1 });
    }

    // 2. Street & Rooftop Props (auto-upgrades to rotatable 3D .glb when file exists on disk!)
    for (const p of this.map.props) {
      const group = new THREE.Group();
      const iso = screenToIso(p.x, p.y);
      const isRooftop = p.preset.startsWith('rooftop_');

      // Place shrubs cleanly on top of the 0.34m raised granite flowerbed soil, and plaza/yard props on their slab!
      const isShrub = p.preset.startsWith('shrub_');
      let propY = isRooftop ? 0.06 : isShrub ? 0.35 : 0.02;
      if (!isRooftop && !isShrub) {
        if (iso.u >= 30 && iso.u <= 56 && iso.w >= 35.5 && iso.w <= 66.5) propY = 0.23;
        else if (iso.u >= 6.5 && iso.u <= 24.5 && iso.w >= 55 && iso.w <= 66.5) propY = 0.16;
        else if (iso.u >= 7.5 && iso.u <= 29 && iso.w >= 35.5 && iso.w <= 48.5) propY = 0.12;
      }

      // Rooftop props sit in front of their host building roof along +CAM_DIR
      group.position.set(iso.u, propY, iso.w);
      if (isRooftop) {
        group.position.addScaledVector(CAM_DIR, 14);
      }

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

      // Grounded soft contact shadow for 2.5D card (auto-hidden when real 3D .glb or procedural 3D mesh is active!)
      const shadowMesh = new THREE.Mesh(
        new THREE.CircleGeometry(Math.max(0.45, wM * 0.42), 20),
        new THREE.MeshBasicMaterial({
          map: this.softShadowTex,
          transparent: true,
          depthWrite: false,
        }),
      );
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.scale.set(1.15, 0.72, 1);
      shadowMesh.position.set(0.12, 0.03, 0.08);
      shadowMesh.visible = !isRooftop && !procedural3D;
      group.add(shadowMesh);

      const glbContainer = new THREE.Group();
      glbContainer.rotation.y = ((p.rotationDeg ?? 0) * Math.PI) / 180;
      if (procedural3D) {
        glbContainer.add(procedural3D);
      }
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
        hostBuildingId: p.buildingId,
      };
      this.propVisuals.set(p.id, vis);

      if (p.modelUrl && this.availableModels.has(p.modelUrl)) {
        vis.loadedModelUrl = p.modelUrl;
        void this.attachGlbToProp(p, vis);
      }
    }

    this.applyLighting();
    this.rebuildEditorOverlays();
  }

  private rebuildEditorOverlays(): void {
    this.overlayGroup.clear();
    const showOverlays = this.mode === 'editor';

    // Always draw crisp portal markers when inside a cutaway building or in editor mode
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
      const geo = new THREE.BufferGeometry().setFromPoints(verts);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color, depthTest: false }),
      );
      this.overlayGroup.add(line);
    };

    // Explicit building/manual collision polygons (red)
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

    // Auto-derived rotated prop collision polygons (cyan, bright yellow on selected prop!)
    for (const p of this.map.props) {
      if (p.floor !== this.editorFloor) continue;
      const poly = getPropCollisionPolygon(p);
      if (!poly) continue;
      const isSel = this.selection?.kind === 'prop' && this.selection.id === p.id;
      addPolygonOutline(poly, isSel ? 0x22d3ee : 0x0e7490, isSel ? 0.26 : 0.14);
    }

    // Draft polygon vertices
    if (this.draftPolygon.length > 0) {
      addPolygonOutline(this.draftPolygon, 0x34d399, 0.25);
    }

    // Landmark pins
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

    // 1.74m Human Scale Ghost next to selected building or prop
    if (this.showGhost && (this.selection?.kind === 'building' || this.selection?.kind === 'prop')) {
      const target =
        this.selection.kind === 'building'
          ? this.map.buildings.find((b) => b.id === this.selection!.id)
          : this.map.props.find((p) => p.id === this.selection!.id);
      if (target) {
        const halfW = (target.width * target.scale) / 2;
        const gx = target.x + (this.ghostSide === 'right' ? halfW + 42 : -(halfW + 42));
        const gy = target.y;
        const iso = screenToIso(gx, gy);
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
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, depthTest: false }),
    );
    this.pathGroup.add(line);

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
    // Raise slightly on plaza / tea yard slabs so shoes never sink into the 3D stone slab!
    let groundY = 0.02;
    if (this.avatarFloor === 1) {
      if (iso.u >= 30 && iso.u <= 56 && iso.w >= 35.5 && iso.w <= 66.5) groundY = 0.23;
      else if (iso.u >= 6.5 && iso.u <= 24.5 && iso.w >= 55 && iso.w <= 66.5) groundY = 0.16;
      else if (iso.u >= 7.5 && iso.u <= 29 && iso.w >= 35.5 && iso.w <= 48.5) groundY = 0.12;
    }
    this.avatar.root.position.set(iso.u, groundY, iso.w);
  }

  private updateCutawayAndPortals(dt: number): void {
    const nextActive = new Set<string>();
    for (const b of this.map.buildings) {
      if (this.cutawayAll || isPointInCutaway(this.avatarX, this.avatarY, this.avatarFloor, b)) {
        nextActive.add(b.id);
      }
      const vis = this.buildingVisuals.get(b.id);
      if (!vis) continue;
      const open = nextActive.has(b.id) && b.hasInteriorCutaway;
      const targetAlpha = open ? (vis.intMesh ? 0.08 : 0.35) : 1.0;
      vis.extAlpha += (targetAlpha - vis.extAlpha) * Math.min(1, dt * 8);
      vis.extMat.opacity = vis.extAlpha;
      vis.extMat.depthWrite = vis.extAlpha > 0.6;
      if (vis.intMesh) {
        vis.intMesh.visible = open;
      }
    }

    // Fade rooftop clutter cleanly when its host building opens cutaway
    for (const vis of this.propVisuals.values()) {
      if (!vis.isRooftop || !vis.hostBuildingId) continue;
      const hostOpen = nextActive.has(vis.hostBuildingId);
      vis.group.visible = !hostOpen;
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

    // Nearest portal within 54px on current floor
    let best: Portal | null = null;
    let bestDist = 54;
    for (const pt of this.map.portals) {
      if (pt.floor !== this.avatarFloor) continue;
      const d = Math.hypot(pt.x - this.avatarX, pt.y - this.avatarY);
      if (d < bestDist) {
        bestDist = d;
        best = pt;
      }
    }
    if (best?.id !== this.nearPortal?.id) {
      this.nearPortal = best;
      this.callbacks.onNearPortalChange(best);
    }
  }

  private tick = (now: number): void => {
    if (this.destroyed) return;
    this.rafId = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    let moving = false;
    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (this.mode === 'explore') {
      // WASD / Arrows move along screen-aligned directions
      let sx = 0;
      let sy = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) sy -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) sy += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) sx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) sx += 1;

      if (sx !== 0 || sy !== 0) {
        this.route = [];
        this.currentWaypoints = [];
        this.pathGroup.clear();
        this.cameraFree = false;
        const len = Math.hypot(sx, sy);
        const speed = sprinting ? 230 : 148;
        const dx = (sx / len) * speed * dt;
        const dy = (sy / len) * speed * dt;
        const resolved = resolveCircleMovement(
          this.avatarX,
          this.avatarY,
          this.avatarX + dx,
          this.avatarY + dy,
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
    this.updateCutawayAndPortals(dt);
    this.updateCameraProjection();

    if (now - this.lastUiSync > 90) {
      this.lastUiSync = now;
      this.emitAvatarState();
    }

    this.renderer.render(this.scene, this.camera);
  };

  private stepRoute(dt: number, sprinting: boolean): boolean {
    if (this.currentWaypoints.length === 0) {
      const nextStep = this.route.shift();
      if (!nextStep) {
        this.pathGroup.clear();
        return false;
      }
      if (nextStep.type === 'portal') {
        this.avatarFloor = nextStep.toFloor;
        this.avatarX = nextStep.toX;
        this.avatarY = nextStep.toY;
        this.emitAvatarState();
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
    const speed = sprinting ? 230 : 152;
    const step = speed * dt;

    if (dist <= step + 2) {
      this.avatarX = target.x;
      this.avatarY = target.y;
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
    const prevIso = screenToIso(this.avatarX, this.avatarY);
    const nextIso = screenToIso(resolved.x, resolved.y);
    this.avatar.setMoveDirection(nextIso.u - prevIso.u, nextIso.w - prevIso.w);
    this.avatarX = resolved.x;
    this.avatarY = resolved.y;
    this.updateFacing(dx, dy);
    return true;
  }

  private updateFacing(dx: number, dy: number): void {
    if (Math.abs(dx) > Math.abs(dy)) {
      this.avatarFacing = dx >= 0 ? 'right' : 'left';
    } else {
      this.avatarFacing = dy >= 0 ? 'down' : 'up';
    }
  }

  private emitAvatarState(): void {
    this.callbacks.onAvatarChange({
      x: Math.round(this.avatarX),
      y: Math.round(this.avatarY),
      floor: this.avatarFloor,
      facing: this.avatarFacing,
    });
  }

  private handleExploreClick(world: Point): void {
    this.cameraFree = false;
    const floorHit = findBuildingFloorAtPoint(world.x, world.y, this.map, this.activeCutawayIds);
    const targetFloor = floorHit ? floorHit.floor : 1;
    const steps = this.navigator.planRoute(
      { x: this.avatarX, y: this.avatarY, floor: this.avatarFloor },
      { x: world.x, y: world.y, floor: targetFloor },
    );
    if (!steps || steps.length === 0) {
      this.callbacks.onToast('目标位置被阻挡或无法到达');
      return;
    }
    this.route = [...steps];
    this.currentWaypoints = [];
    const first = this.route.shift();
    if (first?.type === 'walk') {
      this.currentWaypoints = [...first.waypoints];
    } else if (first?.type === 'portal') {
      this.route.unshift(first);
    }
    this.renderPathMarkers();
  }

  private hitTestEditor(world: Point): SelectionTarget {
    // 1. Portals
    for (const pt of this.map.portals) {
      if (Math.hypot(pt.x - world.x, pt.y - world.y) <= 26) {
        return { kind: 'portal', id: pt.id };
      }
    }
    // 2. Landmarks
    for (const lm of this.map.landmarks) {
      if (Math.hypot(lm.x - world.x, lm.y - world.y) <= 26) {
        return { kind: 'landmark', id: lm.id };
      }
    }
    // 3. Props (top-most first)
    for (let i = this.map.props.length - 1; i >= 0; i--) {
      const p = this.map.props[i];
      if (p.floor !== this.editorFloor) continue;
      const b = getPropBounds(p);
      if (world.x >= b.left && world.x <= b.right && world.y >= b.top && world.y <= b.bottom) {
        return { kind: 'prop', id: p.id };
      }
    }
    // 4. Polygons
    for (let i = this.map.collisionPolygons.length - 1; i >= 0; i--) {
      const poly = this.map.collisionPolygons[i];
      if (poly.floor !== this.editorFloor) continue;
      if (pointInPolygon(world.x, world.y, poly.points)) {
        return { kind: 'polygon', id: poly.id };
      }
    }
    // 5. Buildings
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
    const canvas = this.renderer.domElement;
    canvas.setPointerCapture(e.pointerId);

    // Middle or right drag ALWAYS pans freely
    if (e.button === 1 || e.button === 2) {
      this.isPanning = true;
      this.cameraFree = true;
      this.panStartScreen = { x: e.clientX, y: e.clientY };
      this.panStartCam = { x: this.camX, y: this.camY };
      return;
    }

    if (e.button !== 0) return;

    if (this.mode === 'explore') {
      this.isLeftDragChecking = true;
      this.leftDownScreen = { x: e.clientX, y: e.clientY };
      this.panStartScreen = { x: e.clientX, y: e.clientY };
      this.panStartCam = { x: this.camX, y: this.camY };
      return;
    }

    // Editor tools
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

    // Select or drag polygon vertex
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
      // Drag empty space in editor pans camera
      this.isPanning = true;
      this.panStartScreen = { x: e.clientX, y: e.clientY };
      this.panStartCam = { x: this.camX, y: this.camY };
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.isLeftDragChecking) {
      const dist = Math.hypot(e.clientX - this.leftDownScreen.x, e.clientY - this.leftDownScreen.y);
      if (dist > 6) {
        this.isLeftDragChecking = false;
        this.isPanning = true;
        this.cameraFree = true;
      }
    }

    if (this.isPanning) {
      const dx = (e.clientX - this.panStartScreen.x) / this.zoom;
      const dy = (e.clientY - this.panStartScreen.y) / this.zoom;
      this.camX = this.panStartCam.x - dx;
      this.camY = this.panStartCam.y - dy;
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
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (this.isLeftDragChecking) {
      this.isLeftDragChecking = false;
      const world = this.screenClientToWorld2D(e.clientX, e.clientY);
      this.handleExploreClick(world);
    }

    this.isPanning = false;

    if (this.draggingEntity) {
      const moved = this.draggingEntity.moved;
      this.draggingEntity = null;
      if (moved) {
        this.navigator.rebuildAll(this.map);
        this.callbacks.onMapCommit(this.map);
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.zoom = Math.max(0.45, Math.min(2.2, this.zoom * factor));
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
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
        this.triggerNearPortal();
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

  // === Public API (100% compatible with App.tsx) ===

  setMap(map: TownMap, rebuildNav = true): void {
    this.map = map;
    if (rebuildNav) this.navigator.rebuildAll(map);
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

  triggerNearPortal(): void {
    if (!this.nearPortal || !this.nearPortal.targetPortalId) return;
    const dest = this.map.portals.find((p) => p.id === this.nearPortal!.targetPortalId);
    if (!dest) return;
    this.avatarFloor = dest.floor;
    this.avatarX = dest.x;
    this.avatarY = dest.y;
    this.route = [];
    this.currentWaypoints = [];
    this.pathGroup.clear();
    this.cameraFree = false;
    this.emitAvatarState();
    this.callbacks.onToast(`已切换至 ${dest.floor}F · ${dest.name}`);
  }

  jumpTo(x: number, y: number, floor = 1): void {
    this.avatarFloor = floor;
    this.avatarX = x;
    this.avatarY = y;
    this.camX = x;
    this.camY = y - 36;
    this.cameraFree = false;
    this.route = [];
    this.currentWaypoints = [];
    this.pathGroup.clear();
    this.emitAvatarState();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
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
