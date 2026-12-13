import * as THREE from 'three';
import {
  LIGHTING_PRESETS,
  type DioramaCameraPreset,
  type DioramaTimeOfDay,
  type DioramaWeather,
  createDioramaTextures,
  createSkyReflectionEquirect,
} from './dioramaPalette';
import { buildCityInfrastructure } from './dioramaInfrastructure';
import { buildAllCityBlocks } from './dioramaBlockBuilders';
import { buildVehiclesAndPeople } from './dioramaVehiclesAndPeople';
import { buildStreetFurniture } from './dioramaStreetFurniture';
import { buildStaticColliderDebug } from './dioramaColliderDebug';

export interface DioramaStats {
  fps: number;
  drawCalls: number;
  triangles: number;
}

interface CameraGoal {
  target: THREE.Vector3;
  yaw: number;
  pitch: number;
  distance: number;
}

const CAMERA_PRESETS: Record<
  DioramaCameraPreset,
  { target: [number, number, number]; yaw: number; pitch: number; distance: number }
> = {
  overview: { target: [0, 6, 4], yaw: 0.72, pitch: 0.62, distance: 355 },
  court: { target: [-8, 2.5, -18], yaw: 0.44, pitch: 0.46, distance: 66 },
  mall: { target: [2, 6, -100], yaw: 0.22, pitch: 0.44, distance: 82 },
  concert: { target: [96, 6, -102], yaw: -0.26, pitch: 0.42, distance: 78 },
  market: { target: [-104, 3, 2], yaw: 0.48, pitch: 0.44, distance: 80 },
  food: { target: [102, 3, -4], yaw: -0.34, pitch: 0.44, distance: 80 },
  office: { target: [-108, 12, -102], yaw: 0.56, pitch: 0.42, distance: 92 },
  waterpark: { target: [104, 3, 102], yaw: -0.45, pitch: 0.48, distance: 82 },
};

function createStudioSkyGradient(topHex: string, bottomHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, topHex);
  g.addColorStop(0.58, bottomHex);
  g.addColorStop(1, bottomHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class BoutiqueDioramaEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envTimeBuilt: DioramaTimeOfDay | null = null;
  private bgTex: THREE.CanvasTexture | null = null;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fillLight: THREE.DirectionalLight;

  private textures: ReturnType<typeof createDioramaTextures>;
  private infrastructure: ReturnType<typeof buildCityInfrastructure>;
  private blocks: ReturnType<typeof buildAllCityBlocks>;
  private furniture: ReturnType<typeof buildStreetFurniture>;
  private streetLife: ReturnType<typeof buildVehiclesAndPeople>;

  private target = new THREE.Vector3(0, 6, 4);
  private yaw = CAMERA_PRESETS.overview.yaw;
  private pitch = CAMERA_PRESETS.overview.pitch;
  private distance = CAMERA_PRESETS.overview.distance;
  private goal: CameraGoal | null = null;

  private draggingMode: 'none' | 'pan' | 'orbit' = 'none';
  private lastPointerX = 0;
  private lastPointerY = 0;
  private keys = new Set<string>();
  private interactiveCooldown = 0;
  private currentDpr = 1.5;

  private timeOfDay: DioramaTimeOfDay = 'day';
  private weather: DioramaWeather = 'clear';
  private sunOffset = new THREE.Vector3(122, 118, 92);
  private lastShadowSnapX = 9999;
  private lastShadowSnapZ = 9999;
  private lastShadowFrust = 0;

  private rafId = 0;
  private clock = new THREE.Clock();
  private disposed = false;
  private frames = 0;
  private fpsAccum = 0;
  private shadowFrameCounter = 0;
  private onStats?: (stats: DioramaStats) => void;

  constructor(container: HTMLElement, onStats?: (stats: DioramaStats) => void) {
    this.container = container;
    this.onStats = onStats;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.currentDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(34, aspect, 2.0, 1250);

    // ── Bright Sunlit Studio 3-Light Rig ──
    this.hemiLight = new THREE.HemisphereLight('#e6f2ff', '#a69a88', 0.64);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff2d9', 3.05);
    this.sunLight.position.set(122, 118, 92);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 15;
    this.sunLight.shadow.camera.far = 520;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.05;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight('#a3c1e0', 0.34);
    this.fillLight.position.set(-110, 68, -88);
    this.scene.add(this.fillLight);

    // ── Build 300m × 300m Zero-GLB Chengdu Urban Diorama ──
    this.textures = createDioramaTextures();
    this.infrastructure = buildCityInfrastructure(this.textures);
    this.scene.add(this.infrastructure.group);

    this.blocks = buildAllCityBlocks(this.textures);
    this.scene.add(this.blocks.group);

    this.furniture = buildStreetFurniture(this.textures);
    this.scene.add(this.furniture.group);

    this.streetLife = buildVehiclesAndPeople(
      this.textures,
      this.infrastructure.puddleSpots,
      this.infrastructure.courtLampPositions,
    );
    this.scene.add(this.streetLife.group);
    if (new URLSearchParams(window.location.search).has('colliders')) {
      this.scene.add(buildStaticColliderDebug());
    }

    this.applyAtmosphere();
    this.syncCamera();
    this.updateShadowFrustum(true);
    this.bindEvents();
    this.loop();
  }

  public setTimeOfDay(time: DioramaTimeOfDay): void {
    this.timeOfDay = time;
    this.applyAtmosphere();
  }

  public setWeather(weather: DioramaWeather): void {
    this.weather = weather;
    this.applyAtmosphere();
  }

  public flyToPreset(preset: DioramaCameraPreset): void {
    const p = CAMERA_PRESETS[preset];
    this.goal = {
      target: new THREE.Vector3(p.target[0], p.target[1], p.target[2]),
      yaw: p.yaw,
      pitch: p.pitch,
      distance: p.distance,
    };
  }

  private applyAtmosphere(): void {
    const preset = LIGHTING_PRESETS[this.timeOfDay];

    if (this.envTimeBuilt !== this.timeOfDay) {
      this.envTimeBuilt = this.timeOfDay;
      const skyEq = createSkyReflectionEquirect(this.timeOfDay);
      const nextEnv = this.pmrem.fromEquirectangular(skyEq);
      skyEq.dispose();
      if (this.envRT) this.envRT.dispose();
      this.envRT = nextEnv;
      this.scene.environment = nextEnv.texture;
    }

    if (this.bgTex) this.bgTex.dispose();
    this.bgTex = createStudioSkyGradient(preset.bgTop, preset.bgBottom);
    this.scene.background = this.bgTex;
    this.scene.fog = new THREE.Fog(preset.fogColor, preset.fogNear, preset.fogFar);

    this.sunLight.color.set(preset.sunColor);
    this.sunLight.intensity = this.weather === 'rain' ? preset.sunIntensity * 0.74 : preset.sunIntensity;
    this.sunOffset.set(preset.sunPos[0], preset.sunPos[1], preset.sunPos[2]);

    this.hemiLight.color.set(preset.hemiSky);
    this.hemiLight.groundColor.set(preset.hemiGround);
    this.hemiLight.intensity = preset.hemiIntensity;

    this.fillLight.color.set(preset.fillColor);
    this.fillLight.intensity = preset.fillIntensity;

    this.scene.environmentIntensity = preset.envIntensity;
    this.renderer.toneMappingExposure = preset.exposure;

    this.infrastructure.applyAtmosphere(preset, this.weather);
    this.blocks.applyAtmosphere(preset);
    this.furniture.applyAtmosphere(preset);
    this.streetLife.applyAtmosphere(preset, this.weather);
    this.updateShadowFrustum(true);
  }

  /**
   * Camera-Centered Adaptive Shadow Frustum:
   * - Tightens to ±50m when zoomed in close for razor-sharp car & citizen shadows
   * - Expands to ±175m in panoramic Overview to cover the entire 300m city!
   * - Snaps center to 4m grid to eliminate shadow edge crawling while panning.
   */
  private updateShadowFrustum(force = false): void {
    const snapX = Math.round(this.target.x / 4) * 4;
    const snapZ = Math.round(this.target.z / 4) * 4;
    const desiredFrust = Math.round(THREE.MathUtils.clamp(this.distance * 0.62, 52, 185) / 6) * 6;

    if (
      !force &&
      snapX === this.lastShadowSnapX &&
      snapZ === this.lastShadowSnapZ &&
      Math.abs(desiredFrust - this.lastShadowFrust) < 6
    ) {
      return;
    }

    this.lastShadowSnapX = snapX;
    this.lastShadowSnapZ = snapZ;
    this.lastShadowFrust = desiredFrust;

    this.sunLight.target.position.set(snapX, 0, snapZ);
    this.sunLight.position.set(
      snapX + this.sunOffset.x,
      this.sunOffset.y,
      snapZ + this.sunOffset.z,
    );
    this.sunLight.target.updateMatrixWorld();

    const cam = this.sunLight.shadow.camera;
    cam.left = -desiredFrust;
    cam.right = desiredFrust;
    cam.top = desiredFrust;
    cam.bottom = -desiredFrust;
    cam.updateProjectionMatrix();
    this.sunLight.shadow.needsUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  private markInteractive(): void {
    this.interactiveCooldown = 0.28;
    const lowDpr = Math.min(window.devicePixelRatio || 1, 1.15);
    if (Math.abs(this.currentDpr - lowDpr) > 0.05) {
      this.currentDpr = lowDpr;
      this.renderer.setPixelRatio(lowDpr);
    }
  }

  private syncCamera(): void {
    const horiz = Math.cos(this.pitch) * this.distance;
    const vert = Math.sin(this.pitch) * this.distance;
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * horiz,
      this.target.y + vert,
      this.target.z + Math.cos(this.yaw) * horiz,
    );
    this.camera.lookAt(this.target);
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return; // Never hijack right-click browser mouse gestures!
    this.goal = null;
    this.draggingMode = e.shiftKey ? 'orbit' : 'pan';
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.markInteractive();
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.draggingMode === 'none') return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.markInteractive();

    if (this.draggingMode === 'orbit') {
      this.yaw -= dx * 0.0068;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0055, 0.22, 1.24);
    } else {
      const panScale = this.distance * 0.00118;
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      this.target.x -= (rightX * dx - fwdX * dy) * panScale;
      this.target.z -= (rightZ * dx - fwdZ * dy) * panScale;
      this.target.x = THREE.MathUtils.clamp(this.target.x, -142, 142);
      this.target.z = THREE.MathUtils.clamp(this.target.z, -142, 142);
    }
    this.syncCamera();
    this.updateShadowFrustum(false);
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.draggingMode !== 'none') {
      this.draggingMode = 'none';
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) {
        this.renderer.domElement.releasePointerCapture(e.pointerId);
      }
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.goal = null;
    this.markInteractive();
    const factor = 1 + Math.sign(e.deltaY) * 0.095;
    this.distance = THREE.MathUtils.clamp(this.distance * factor, 24, 410);
    this.syncCamera();
    this.updateShadowFrustum(false);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd') {
      this.goal = null;
      this.keys.add(k);
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  private onResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointercancel', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
  }

  private loop = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    // Restore crisp DPR once dragging/zooming settles
    if (this.interactiveCooldown > 0) {
      this.interactiveCooldown -= dt;
      if (this.interactiveCooldown <= 0) {
        const hiDpr = Math.min(window.devicePixelRatio || 1, 1.5);
        if (Math.abs(this.currentDpr - hiDpr) > 0.05) {
          this.currentDpr = hiDpr;
          this.renderer.setPixelRatio(hiDpr);
        }
      }
    }

    if (this.goal) {
      const k = 1 - Math.exp(-dt * 5.2);
      this.target.lerp(this.goal.target, k);
      this.yaw = THREE.MathUtils.lerp(this.yaw, this.goal.yaw, k);
      this.pitch = THREE.MathUtils.lerp(this.pitch, this.goal.pitch, k);
      this.distance = THREE.MathUtils.lerp(this.distance, this.goal.distance, k);
      if (
        this.target.distanceTo(this.goal.target) < 0.12 &&
        Math.abs(this.distance - this.goal.distance) < 0.2
      ) {
        this.goal = null;
      }
      this.syncCamera();
      this.updateShadowFrustum(false);
    }

    if (this.keys.size > 0) {
      const moveSpeed = Math.max(20, this.distance * 0.36) * dt;
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const fwdX = -Math.sin(this.yaw);
      const fwdZ = -Math.cos(this.yaw);
      let mx = 0;
      let mz = 0;
      if (this.keys.has('w')) { mx += fwdX; mz += fwdZ; }
      if (this.keys.has('s')) { mx -= fwdX; mz -= fwdZ; }
      if (this.keys.has('d')) { mx += rightX; mz += rightZ; }
      if (this.keys.has('a')) { mx -= rightX; mz -= rightZ; }
      const len = Math.hypot(mx, mz);
      if (len > 0.001) {
        this.target.x = THREE.MathUtils.clamp(this.target.x + (mx / len) * moveSpeed, -142, 142);
        this.target.z = THREE.MathUtils.clamp(this.target.z + (mz / len) * moveSpeed, -142, 142);
        this.syncCamera();
        this.updateShadowFrustum(false);
      }
    }

    this.infrastructure.update(elapsed, dt);
    this.blocks.update(elapsed);
    this.streetLife.update({ elapsed, dt });

    // Throttled shadow update (~8Hz) for silky-smooth iGPU FPS while keeping moving traffic & citizens shadowed!
    this.shadowFrameCounter++;
    if (this.shadowFrameCounter % 8 === 0 && this.draggingMode === 'none') {
      this.renderer.shadowMap.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);

    this.frames++;
    this.fpsAccum += dt;
    if (this.fpsAccum >= 0.75) {
      const fps = Math.round(this.frames / this.fpsAccum);
      this.onStats?.({
        fps,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
      });
      this.frames = 0;
      this.fpsAccum = 0;
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointercancel', this.onPointerUp);
    dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);

    this.infrastructure.dispose();
    this.blocks.dispose();
    this.furniture.dispose();
    this.streetLife.dispose();
    this.textures.dispose();
    if (this.bgTex) this.bgTex.dispose();
    if (this.envRT) this.envRT.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    if (dom.parentElement) dom.parentElement.removeChild(dom);
  }
}
