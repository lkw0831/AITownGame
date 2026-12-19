import * as THREE from 'three';
import {
  BASKETBALL_COURT_SPOTS,
  BUS_SURFACE_LOOPS,
  DIORAMA_COLLIDERS,
  DIORAMA_COURT,
  DIORAMA_WIRE_RUNS,
  GARAGE_TRIPS,
  JOGGER_RING_CCW,
  JOGGER_RING_CW,
  PASSERBY_ROUTES,
  STREET_CITIZEN_SPECS,
  STREET_VEHICLE_SPECS,
  UNDERGROUND_GARAGES,
  dioramaColliderAabb,
  dioramaCollidersOfKind,
  getTrafficSignals,
  isInB9LakeWater,
  isOnB9Boardwalk,
  sampleVehiclePath,
  type DioramaCollider,
  type StreetLifeSnapshot,
} from '@aitown/shared';
import {
  DIORAMA_COLORS,
  type DioramaLightingPreset,
  type DioramaTextureSet,
  createBranchedTrunkGeometry,
  createLeafFoliageTexture,
  createOrganicCanopyGeometry,
  disposeThreeGroup,
  mergeGroupByMaterial,
} from './dioramaPalette';
import { SIDEWALK_Y, getDioramaGroundY } from './dioramaInfrastructure';
import type { ShopLightAnchor } from './dioramaBlockBuilders';
import { buildHumanFigure, specForPasserby, type HumanFigure } from '../engine/humanFigure';
import { VrmFigure, VRM_PASSERBY_MODELS } from '../engine/vrmFigure';

export interface MovingVehicleCollider {
  box: DioramaCollider;
  /** True while vehicle is on surface / ramp crest (false while parked underground) */
  active: boolean;
  /** Unit forward heading X (sin(yaw)) */
  dirX: number;
  /** Unit forward heading Z (cos(yaw)) */
  dirZ: number;
  curSpeed: number;
}

export interface StreetLife300mHandle {
  group: THREE.Group;
  applyServerSnapshot: (snap: StreetLifeSnapshot) => void;
  getVehicleColliders: () => readonly MovingVehicleCollider[];
  getActiveCitizenPositions: () => ReadonlyArray<{ x: number; z: number }>;
  update: (t: {
    elapsed: number;
    dt: number;
    focusX: number;
    focusZ: number;
    camX?: number;
    camY?: number;
    camZ?: number;
    courtOccupied?: boolean;
    courtLiveView?: boolean;
    courtCheer?: number;
  }) => void;
  applyAtmosphere: (preset: DioramaLightingPreset) => void;
  setDynamicActorsVisible: (visible: boolean) => void;
  setNightLightsBudget: (maxLights: number) => void;
  setTreeShadowsEnabled: (enabled: boolean) => void;
  setClearcoatEnabled: (enabled: boolean) => void;
  updateTreeLod: (px: number, pz: number) => void;
  resetTreeLod: () => void;
  dispose: () => void;
}

const GY = SIDEWALK_Y;

function lerpAngle(cur: number, target: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
  return cur + diff * alpha;
}

let sharedHornCtx: AudioContext | null = null;
let lastHornPlayAt = 0;

function playSpatialCarHorn(isBus: boolean, distM: number): void {
  if (distM > 38) return;
  const now = performance.now();
  if (now - lastHornPlayAt < 450) return;
  lastHornPlayAt = now;
  const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    if (!sharedHornCtx) sharedHornCtx = new AudioCtx();
    if (sharedHornCtx.state === 'suspended') {
      void sharedHornCtx.resume();
      return;
    }
    const t0 = sharedHornCtx.currentTime;
    const dur = isBus ? 0.24 : 0.17;
    const vol = Math.min(0.14, 0.14 * Math.pow(Math.max(0, 1 - distM / 38), 1.4));
    const gain = sharedHornCtx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.setValueAtTime(vol * 0.88, t0 + dur - 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const filter = sharedHornCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = isBus ? 950 : 1450;
    filter.connect(gain);
    gain.connect(sharedHornCtx.destination);
    const freqs = isBus ? [255, 320] : [415, 520];
    for (const f of freqs) {
      const osc = sharedHornCtx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.connect(filter);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }
  } catch {
    /* ignore audio errors */
  }
}

interface MovingVehicle {
  group: THREE.Group;
  flashMesh: THREE.Group;
  length: number;
  width: number;
  isBus: boolean;
  visible: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  curSpeed: number;
  lastHornSeq: number;
  flashTimer: number;
  box: DioramaCollider;
  colliderView: MovingVehicleCollider;
  debugLine?: THREE.LineSegments;
}

interface GarageGateAnim {
  x: number;
  z: number;
  arm: THREE.Object3D;
  openSign: 1 | -1;
  angle: number;
}

interface WalkingCitizen {
  group: THREE.Group;
  /** 程序化小人，VRM 就绪后被替换掉 */
  figure: HumanFigure;
  vrm: VrmFigure | null;
  vrmUrl: string;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  role: 'passerby' | 'jogger' | 'basketball';
  active: boolean;
  x: number;
  z: number;
  yaw: number;
  moving: boolean;
  sprinting: boolean;
  jumpOffset: number;
  phase: number;
  baseY: number;
  /** Local sideline cheer jump timer (only used when player is in basketball live-view mini-game) */
  localJumpT: number;
}

export function buildVehiclesAndPeople(
  textures: DioramaTextureSet,
  courtLampPositions: Array<[number, number, number]>,
  shopLightAnchors: ShopLightAnchor[] = [],
): StreetLife300mHandle {
  const root = new THREE.Group();
  root.name = 'StreetLife300m';
  const staticBatch = new THREE.Group();

  const ownedMaterials: THREE.Material[] = [];
  const ownedGeoms: THREE.BufferGeometry[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeoms.push(g);
    return g;
  };

  // ── Shared materials ──
  const metalDark = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.metalDark, roughness: 0.45, metalness: 0.55 }));
  const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1b1e24', roughness: 0.86, metalness: 0.08 }));
  const alloyMat = trackMat(new THREE.MeshStandardMaterial({ color: '#d8dfe8', roughness: 0.24, metalness: 0.85 }));
  const cabinInteriorMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.85 }));
  const seatMat = trackMat(new THREE.MeshStandardMaterial({ color: '#454a54', roughness: 0.8 }));
  const carGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#1b3854',
      map: textures.glassSheen,
      transparent: true,
      opacity: 0.68,
      roughness: 0.03,
      metalness: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      envMapIntensity: 2.6,
    }),
  );
  const plateBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2c68b8', roughness: 0.4 }));
  const plateGreenMat = trackMat(new THREE.MeshStandardMaterial({ color: '#45b874', roughness: 0.4 }));
  const wireMat = trackMat(new THREE.MeshBasicMaterial({ color: '#272c35' }));
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.foliageTrunk, map: textures.stucco, roughness: 0.92 }));
  const pitMat = trackMat(new THREE.MeshStandardMaterial({ color: '#5b544c', roughness: 0.92 }));
  const contactMat = trackMat(new THREE.MeshBasicMaterial({ map: textures.contactShadow, transparent: true, opacity: 0.46, depthWrite: false }));
  const lampBulbMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fff5dc', emissive: '#ffbe61', emissiveIntensity: 0.0, roughness: 0.25 }));
  const festiveLampMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffdfc0', emissive: '#ff8a3d', emissiveIntensity: 0.0, roughness: 0.3 }));
  const lampPoolMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.lampPool,
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const headLightMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fff8e3', emissive: '#ffe6ab', emissiveIntensity: 0.15, roughness: 0.18 }));
  const tailLightMat = trackMat(new THREE.MeshStandardMaterial({ color: '#d93226', emissive: '#ff3624', emissiveIntensity: 0.2, roughness: 0.25 }));
  const busLedMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffcf66', emissive: '#ffb838', emissiveIntensity: 0.85, roughness: 0.3 }));

  // =========================================================================
  // 1. MULTI-PART SCULPTED AUTOMOTIVE VEHICLES (Tapered Glasshouse, Visible Seats, Wheel Wells & 5-Spoke Rims!)
  // =========================================================================
  const addWheelAssembly = (parent: THREE.Group, x: number, y: number, z: number, r = 0.34, w = 0.24) => {
    const wellGeo = new THREE.CylinderGeometry(r + 0.06, r + 0.06, w + 0.06, 14, 1, false, 0, Math.PI);
    wellGeo.rotateZ(Math.PI / 2);
    const well = new THREE.Mesh(wellGeo, tireMat);
    well.position.set(x * 0.94, y + 0.03, z);
    parent.add(well);

    const tireGeo = new THREE.CylinderGeometry(r, r, w, 16);
    tireGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(x, y, z);
    tire.castShadow = true;
    parent.add(tire);

    const rimGeo = new THREE.CylinderGeometry(r * 0.64, r * 0.64, w + 0.025, 14);
    rimGeo.rotateZ(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, alloyMat);
    rim.position.set(x, y, z);
    parent.add(rim);

    const sideSign = x >= 0 ? 1 : -1;
    for (let s = 0; s < 5; s++) {
      const ang = (s * Math.PI * 2) / 5;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.03, r * 0.56, 0.045), metalDark);
      spoke.position.set(x + sideSign * (w * 0.5 + 0.015), y + Math.cos(ang) * r * 0.28, z + Math.sin(ang) * r * 0.28);
      spoke.rotation.x = ang;
      parent.add(spoke);
    }
    const hubGeo = new THREE.CylinderGeometry(r * 0.18, r * 0.18, w + 0.045, 8);
    hubGeo.rotateZ(Math.PI / 2);
    const hub = new THREE.Mesh(hubGeo, alloyMat);
    hub.position.set(x, y, z);
    parent.add(hub);
  };

  /** 行驶车辆的实时阴影会跟着阴影贴图的刷新节奏一顿一顿，干脆不投影，只留车底的接触阴影 */
  const dropCastShadow = (g: THREE.Group) => {
    g.traverse((o) => {
      o.castShadow = false;
    });
    return g;
  };

  const makeBoxPlacer =
    (g: THREE.Group) =>
    (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      m: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0,
      cast = true,
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      if (rx) mesh.rotation.x = rx;
      if (ry) mesh.rotation.y = ry;
      if (rz) mesh.rotation.z = rz;
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      g.add(mesh);
    };

  const carPaintCache = new Map<string, THREE.MeshPhysicalMaterial>();
  const getCarPaintMat = (paintHex: string, clearcoat = 0.88): THREE.MeshPhysicalMaterial => {
    let mat = carPaintCache.get(paintHex);
    if (!mat) {
      mat = trackMat(
        new THREE.MeshPhysicalMaterial({
          color: paintHex,
          roughness: 0.27,
          metalness: 0.3,
          clearcoat,
          clearcoatRoughness: 0.08,
        }),
      );
      carPaintCache.set(paintHex, mat);
    }
    return mat;
  };

  /** Sculpted Modern City Sedan (Tapered glasshouse cabin, visible seats, sloped hood, 5-spoke alloys!) */
  const buildDetailedSedan = (paintHex: string, isEV = false): THREE.Group => {
    const g = new THREE.Group();
    const paintMat = getCarPaintMat(paintHex, 0.9);
    const put = makeBoxPlacer(g);

    put(1.78, 0.14, 4.28, 0, 0.34, 0, metalDark);
    put(1.80, 0.44, 4.24, 0, 0.62, 0, paintMat);
    put(1.68, 0.16, 1.38, 0, 0.87, 1.42, paintMat, 0.09);
    put(1.68, 0.15, 0.96, 0, 0.89, -1.62, paintMat, -0.05);
    put(1.62, 0.08, 0.18, 0, 0.98, -2.06, metalDark, 0.22);
    put(1.82, 0.24, 0.20, 0, 0.44, 2.14, metalDark);
    put(1.06, 0.22, 0.12, 0, 0.62, 2.16, metalDark);
    put(0.92, 0.04, 0.14, 0, 0.64, 2.17, alloyMat);
    put(1.82, 0.24, 0.18, 0, 0.44, -2.12, metalDark);
    put(0.22, 0.08, 0.10, -0.58, 0.36, -2.20, alloyMat);
    put(0.22, 0.08, 0.10, 0.58, 0.36, -2.20, alloyMat);

    // Visible cabin interior seats & dashboard
    put(1.36, 0.24, 0.34, 0, 0.94, 0.56, cabinInteriorMat, 0, 0, 0, false);
    put(0.32, 0.36, 0.14, -0.34, 1.06, 0.02, seatMat, -0.18, 0, 0, false);
    put(0.32, 0.36, 0.14, 0.34, 1.06, 0.02, seatMat, -0.18, 0, 0, false);
    put(1.18, 0.34, 0.14, 0, 1.05, -0.78, seatMat, -0.15, 0, 0, false);

    // Tapered Trapezoidal Roof Cap + Shark-Fin Antenna + 6 Crisp Pillars + Mirrors & Handles
    put(1.36, 0.08, 1.54, 0, 1.44, -0.22, paintMat);
    put(0.05, 0.13, 0.22, 0, 1.53, -0.76, paintMat, -0.3);
    for (const sx of [-1, 1]) {
      put(0.08, 0.72, 0.09, sx * 0.72, 1.14, 0.74, metalDark, -0.72, 0, sx * 0.24);
      put(0.07, 0.58, 0.10, sx * 0.74, 1.15, -0.16, metalDark, 0, 0, sx * 0.24);
      put(0.11, 0.76, 0.14, sx * 0.72, 1.14, -1.16, paintMat, 0.78, 0, sx * 0.24);
      put(0.05, 0.04, 0.20, sx * 0.91, 0.78, 0.12, alloyMat, 0, 0, 0, false);
      put(0.05, 0.04, 0.20, sx * 0.91, 0.78, -0.68, alloyMat, 0, 0, 0, false);
      put(0.22, 0.12, 0.14, sx * 0.98, 0.96, 0.56, paintMat);
    }

    // Proud glossy windshield, rear glass & tapered side windows (all share carGlassMat so they batch into 1 DC!)
    const windGlass = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.04, 0.88), carGlassMat);
    windGlass.position.set(0, 1.15, 0.78);
    windGlass.rotation.x = 0.66;
    g.add(windGlass);

    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.40, 0.04, 0.92), carGlassMat);
    rearGlass.position.set(0, 1.15, -1.20);
    rearGlass.rotation.x = -0.62;
    g.add(rearGlass);

    for (const sx of [-1, 1]) {
      const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.54, 1.62), carGlassMat);
      sideGlass.position.set(sx * 0.76, 1.15, -0.22);
      sideGlass.rotation.z = sx * 0.24;
      g.add(sideGlass);
    }

    for (const lx of [-0.64, 0.64]) put(0.42, 0.13, 0.10, lx, 0.72, 2.13, headLightMat, 0, 0, 0, false);
    put(1.66, 0.11, 0.09, 0, 0.76, -2.14, tailLightMat, 0, 0, 0, false);
    const plateMat = isEV ? plateGreenMat : plateBlueMat;
    put(0.46, 0.14, 0.04, 0, 0.46, 2.25, plateMat, 0, 0, 0, false);
    put(0.46, 0.14, 0.04, 0, 0.56, -2.21, plateMat, 0, 0, 0, false);

    for (const [wx, wz] of [[-0.90, 1.32], [0.90, 1.32], [-0.90, -1.32], [0.90, -1.32]]) {
      addWheelAssembly(g, wx, 0.34, wz, 0.34, 0.24);
    }

    const sh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.1), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    sh.userData.noMerge = true;
    g.add(sh);
    return mergeGroupByMaterial(dropCastShadow(g));
  };

  /** Sculpted Modern Urban SUV (Muscular stance, tapered 3-window cabin, roof rails, skid plates!) */
  const buildDetailedSUV = (paintHex: string): THREE.Group => {
    const g = new THREE.Group();
    const paintMat = getCarPaintMat(paintHex, 0.85);
    const put = makeBoxPlacer(g);

    put(1.94, 0.22, 4.48, 0, 0.44, 0, metalDark);
    put(1.90, 0.56, 4.42, 0, 0.82, 0, paintMat);
    put(1.78, 0.14, 1.38, 0, 1.13, 1.48, paintMat, 0.06);
    put(1.02, 0.14, 0.16, 0, 0.42, 2.26, alloyMat);
    put(1.14, 0.30, 0.12, 0, 0.78, 2.23, metalDark);
    put(1.02, 0.05, 0.14, 0, 0.80, 2.25, alloyMat);

    put(1.42, 0.26, 0.36, 0, 1.18, 0.62, cabinInteriorMat, 0, 0, 0, false);
    put(0.36, 0.42, 0.16, -0.38, 1.32, 0.08, seatMat, -0.15, 0, 0, false);
    put(0.36, 0.42, 0.16, 0.38, 1.32, 0.08, seatMat, -0.15, 0, 0, false);
    put(1.28, 0.40, 0.16, 0, 1.30, -0.88, seatMat, -0.12, 0, 0, false);

    put(1.48, 0.10, 2.38, 0, 1.74, -0.58, paintMat);
    put(0.06, 0.14, 0.22, 0, 1.84, -1.48, paintMat, -0.25);
    for (const sx of [-1, 1]) {
      put(0.08, 0.09, 2.12, sx * 0.62, 1.83, -0.58, alloyMat);
      put(0.09, 0.76, 0.10, sx * 0.79, 1.42, 0.80, metalDark, -0.52, 0, sx * 0.2);
      put(0.08, 0.64, 0.10, sx * 0.82, 1.42, 0.0, metalDark, 0, 0, sx * 0.2);
      put(0.08, 0.64, 0.10, sx * 0.82, 1.42, -0.92, metalDark, 0, 0, sx * 0.2);
      put(0.12, 0.70, 0.16, sx * 0.79, 1.42, -1.92, paintMat, 0.35, 0, sx * 0.2);
      put(0.22, 0.14, 0.16, sx * 1.04, 1.20, 0.62, paintMat);
      put(0.05, 0.04, 0.22, sx * 0.96, 0.98, 0.15, alloyMat, 0, 0, 0, false);
    }

    const windGlass = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.04, 0.82), carGlassMat);
    windGlass.position.set(0, 1.44, 0.84);
    windGlass.rotation.x = 0.88;
    g.add(windGlass);

    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.04, 0.72), carGlassMat);
    rearGlass.position.set(0, 1.44, -1.98);
    rearGlass.rotation.x = -1.18;
    g.add(rearGlass);

    for (const sx of [-1, 1]) {
      const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.58, 2.52), carGlassMat);
      sideGlass.position.set(sx * 0.83, 1.42, -0.58);
      sideGlass.rotation.z = sx * 0.2;
      g.add(sideGlass);
    }

    for (const lx of [-0.68, 0.68]) {
      put(0.42, 0.16, 0.10, lx, 0.92, 2.24, headLightMat, 0, 0, 0, false);
      put(0.38, 0.24, 0.10, lx, 0.98, -2.23, tailLightMat, 0, 0, 0, false);
    }
    put(0.48, 0.15, 0.04, 0, 0.56, 2.28, plateBlueMat, 0, 0, 0, false);
    put(0.48, 0.15, 0.04, 0, 0.68, -2.25, plateBlueMat, 0, 0, 0, false);

    for (const [wx, wz] of [[-0.96, 1.42], [0.96, 1.42], [-0.96, -1.42], [0.96, -1.42]]) {
      addWheelAssembly(g, wx, 0.40, wz, 0.40, 0.28);
    }
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 5.4), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    sh.userData.noMerge = true;
    g.add(sh);
    return mergeGroupByMaterial(dropCastShadow(g));
  };

  /** Modern Chengdu Electric Transit Bus (Hollow panoramic cabin with visible rows of passenger seats inside!) */
  const buildDetailedEVBus = (): THREE.Group => {
    const g = new THREE.Group();
    const whitePaint = trackMat(new THREE.MeshPhysicalMaterial({ color: '#eef2f5', roughness: 0.3, metalness: 0.15, clearcoat: 0.7 }));
    const mintAccent = trackMat(new THREE.MeshPhysicalMaterial({ color: '#45a37e', roughness: 0.34, metalness: 0.18, clearcoat: 0.7 }));
    const busSeatMat = trackMat(new THREE.MeshStandardMaterial({ color: '#397aa3', roughness: 0.78 }));

    const lowerDeck = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.98, 9.16), mintAccent);
    lowerDeck.position.set(0, 0.98, 0);
    lowerDeck.castShadow = true;
    lowerDeck.receiveShadow = true;
    g.add(lowerDeck);

    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(2.44, 0.38, 9.10), whitePaint);
    roofSlab.position.set(0, 2.86, 0);
    roofSlab.castShadow = true;
    g.add(roofSlab);

    const rearWall = new THREE.Mesh(new THREE.BoxGeometry(2.46, 1.38, 0.24), whitePaint);
    rearWall.position.set(0, 2.04, -4.46);
    g.add(rearWall);

    for (let rz = -3.4; rz <= 3.0; rz += 1.25) {
      const sL = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.56, 0.26), busSeatMat);
      sL.position.set(-0.74, 1.72, rz);
      const sR = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.56, 0.26), busSeatMat);
      sR.position.set(0.74, 1.72, rz);
      g.add(sL, sR);
    }
    for (let mz = -4.2; mz <= 4.3; mz += 1.7) {
      const pL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.24, 0.10), metalDark);
      pL.position.set(-1.21, 2.06, mz);
      const pR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.24, 0.10), metalDark);
      pR.position.set(1.21, 2.06, mz);
      g.add(pL, pR);
    }

    const glassL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.24, 8.7), carGlassMat);
    glassL.position.set(-1.24, 2.06, 0.08);
    glassL.userData.noMerge = true;
    const glassR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.24, 8.7), carGlassMat);
    glassR.position.set(1.24, 2.06, 0.08);
    glassR.userData.noMerge = true;
    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(2.36, 1.38, 0.06), carGlassMat);
    frontGlass.position.set(0, 2.04, 4.56);
    frontGlass.userData.noMerge = true;
    g.add(glassL, glassR, frontGlass);

    const led = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.26, 0.08), busLedMat);
    led.position.set(0, 2.78, 4.58);
    g.add(led);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.05, 0.28), metalDark);
      arm.position.set(sx * 1.32, 2.25, 4.48);
      const mir = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.36, 0.16), metalDark);
      mir.position.set(sx * 1.44, 2.12, 4.58);
      g.add(arm, mir);
    }
    const pod = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.38, 5.4), whitePaint);
    pod.position.set(0, 3.22, -0.4);
    pod.castShadow = true;
    g.add(pod);

    for (const lx of [-0.9, 0.9]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.2, 0.08), headLightMat);
      hl.position.set(lx, 0.88, 4.62);
      g.add(hl);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.56, 0.08), tailLightMat);
      tl.position.set(lx, 1.18, -4.60);
      g.add(tl);
    }
    for (const [wx, wz] of [[-1.20, 2.75], [1.20, 2.75], [-1.20, -2.65], [1.20, -2.65]]) {
      addWheelAssembly(g, wx, 0.48, wz, 0.48, 0.32);
    }
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 10.2), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    sh.userData.noMerge = true;
    g.add(sh);
    return mergeGroupByMaterial(dropCastShadow(g));
  };

  /** Wet-Market Electric Produce Trike with colorful veggie crates! */
  const buildProduceTrike = (x: number, z: number, rotY: number) => {
    const g = new THREE.Group();
    const cabMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3973a8', roughness: 0.45 }));
    const cargo = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.58, 1.75), cabMat);
    cargo.position.set(0, 0.64, -0.45);
    cargo.castShadow = true;
    g.add(cargo);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.38, 0.92), cabMat);
    cab.position.set(0, 1.04, 0.86);
    cab.castShadow = true;
    g.add(cab);
    const wind = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.62, 0.1), carGlassMat);
    wind.position.set(0, 1.34, 1.33);
    g.add(wind);
    // Colorful veggie crates in back
    const cColors = ['#5cb85c', '#e67e22', '#d9534f'];
    for (let i = 0; i < 3; i++) {
      const cm = trackMat(new THREE.MeshStandardMaterial({ color: cColors[i], roughness: 0.8 }));
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.36, 0.62), cm);
      box.position.set((i - 1) * 0.38, 1.06, -0.42 + (i % 2) * 0.25);
      box.castShadow = true;
      g.add(box);
    }
    addWheelAssembly(g, 0, 0.28, 1.25, 0.28, 0.18);
    addWheelAssembly(g, -0.68, 0.28, -0.68, 0.28, 0.18);
    addWheelAssembly(g, 0.68, 0.28, -0.68, 0.28, 0.18);
    const merged = mergeGroupByMaterial(g);
    merged.position.set(x, GY, z);
    merged.rotation.y = rotY;
    root.add(merged);
  };

  /** Refined Shared Bicycle */
  const bikeTeal = trackMat(new THREE.MeshStandardMaterial({ color: '#429aa6', roughness: 0.42, metalness: 0.3 }));
  const bikeGold = trackMat(new THREE.MeshStandardMaterial({ color: '#e0ad38', roughness: 0.42, metalness: 0.3 }));
  const addDetailedBike = (x: number, z: number, rotY: number, frameMat: THREE.Material) => {
    const g = new THREE.Group();
    g.position.set(x, GY, z);
    g.rotation.y = rotY;
    const wGeo = new THREE.TorusGeometry(0.32, 0.04, 6, 14);
    for (const wx of [-0.54, 0.54]) {
      const w = new THREE.Mesh(wGeo, tireMat);
      w.position.set(wx, 0.34, 0);
      w.castShadow = true;
      g.add(w);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 8), alloyMat);
      hub.rotation.x = Math.PI / 2;
      hub.position.set(wx, 0.34, 0);
      g.add(hub);
    }
    const topTube = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.055, 0.055), frameMat);
    topTube.position.set(0, 0.58, 0);
    topTube.rotation.z = 0.22;
    const fork = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.68, 0.055), frameMat);
    fork.position.set(0.45, 0.62, 0);
    fork.rotation.z = 0.22;
    const basket = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.32), metalDark);
    basket.position.set(0.62, 0.82, 0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.52), metalDark);
    bar.position.set(0.36, 0.96, 0);
    const seatPost = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.32, 0.05), frameMat);
    seatPost.position.set(-0.24, 0.70, 0);
    seatPost.rotation.z = -0.15;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.14), metalDark);
    seat.position.set(-0.24, 0.86, 0);
    g.add(topTube, fork, basket, bar, seatPost, seat);
    staticBatch.add(g);
  };

  // Spawn 15 vehicles in deterministic STREET_VEHICLE_SPECS order (driven by server StreetLifeSnapshot)
  const flashMat = trackMat(
    new THREE.MeshBasicMaterial({ color: '#fff8c8', transparent: true, opacity: 0.94, depthWrite: false }),
  );
  const flashGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.2, 0.08));
  const movingVehicles: MovingVehicle[] = STREET_VEHICLE_SPECS.map((sp) => {
    const group =
      sp.kind === 'bus'
        ? buildDetailedEVBus()
        : sp.kind === 'suv'
          ? buildDetailedSUV(sp.paintHex)
          : buildDetailedSedan(sp.paintHex, sp.isEV);
    const flashMesh = new THREE.Group();
    const flY = sp.kind === 'bus' ? 0.88 : sp.kind === 'suv' ? 0.92 : 0.72;
    const flZ = sp.kind === 'bus' ? 4.68 : sp.kind === 'suv' ? 2.3 : 2.2;
    const flX = sp.kind === 'bus' ? 0.9 : sp.kind === 'suv' ? 0.68 : 0.64;
    for (const sx of [-flX, flX]) {
      const m = new THREE.Mesh(flashGeo, flashMat);
      m.position.set(sx, flY, flZ);
      flashMesh.add(m);
    }
    flashMesh.visible = false;
    group.add(flashMesh);

    const path =
      sp.kind === 'bus'
        ? BUS_SURFACE_LOOPS[sp.initPathIndex % BUS_SURFACE_LOOPS.length]
        : GARAGE_TRIPS[sp.initPathIndex % GARAGE_TRIPS.length];
    const initPose = sampleVehiclePath(path, sp.initProgress * path.totalLen);
    group.rotation.order = 'YXZ';
    group.position.set(initPose.x, initPose.y, initPose.z);
    group.rotation.set(initPose.pitch, initPose.yaw, 0);
    root.add(group);

    const box: DioramaCollider = {
      kind: 'parkedCar',
      x: initPose.x,
      z: initPose.z,
      w: sp.width,
      d: sp.length,
      h: sp.height,
      rotY: initPose.yaw,
      blocking: true,
      variant: 0,
    };
    const colliderView: MovingVehicleCollider = {
      box,
      active: true,
      dirX: initPose.dirX,
      dirZ: initPose.dirZ,
      curSpeed: 0,
    };
    return {
      group,
      flashMesh,
      length: sp.length,
      width: sp.width,
      isBus: sp.kind === 'bus',
      visible: true,
      x: initPose.x,
      y: initPose.y,
      z: initPose.z,
      yaw: initPose.yaw,
      pitch: initPose.pitch,
      curSpeed: 0,
      lastHornSeq: 0,
      flashTimer: 0,
      box,
      colliderView,
    };
  });
  const vehicleColliderList: MovingVehicleCollider[] = movingVehicles.map((mv) => mv.colliderView);

  // =========================================================================
  // 1A. 4 PERMANENT UNDERGROUND GARAGES (Static-Batched Portals + 8 Animated Barrier Arms)
  // =========================================================================
  const garageConcreteMat = trackMat(new THREE.MeshStandardMaterial({ color: '#c4bfb4', roughness: 0.82, metalness: 0.05 }));
  const garageDarkAsphaltMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.92, metalness: 0.04 }));
  const garageVoidMat = trackMat(new THREE.MeshBasicMaterial({ color: '#0b0e14' }));
  const garageCanopyMat = trackMat(new THREE.MeshStandardMaterial({ color: '#233245', roughness: 0.42, metalness: 0.35 }));
  const garageHazardMat = trackMat(new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.55 }));
  const garageSignMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#0f2744', emissive: '#38bdf8', emissiveIntensity: 0.65, roughness: 0.3 }),
  );
  const garageArmRedMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e11d48', roughness: 0.45 }));
  const garageArmWhiteMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 }));
  const garageGates: GarageGateAnim[] = [];

  for (const g of UNDERGROUND_GARAGES) {
    const dir = g.inDirZ; // +1 = descends +Z, -1 = descends -Z
    const gateZ = g.curbZ + dir * 2.5;
    const endZ = gateZ + dir * g.rampLen;
    const halfW = g.width * 0.5;
    const apronLen = 3.2;

    // 1. Flush dark driveway apron bridging road edge -> barrier gate
    const apron = new THREE.Mesh(new THREE.BoxGeometry(g.width - 0.3, 0.04, apronLen), garageDarkAsphaltMat);
    apron.position.set(g.x, GY + 0.015, g.curbZ + dir * (apronLen * 0.5 - 0.35));
    apron.receiveShadow = true;
    staticBatch.add(apron);

    // 2. Descending asphalt ramp slab (y: +0.04 -> -2.45)
    const dropH = 2.49;
    const slopeLen = Math.hypot(g.rampLen, dropH);
    const slopeAngle = Math.atan2(dropH, g.rampLen);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(g.width - 0.6, 0.14, slopeLen), garageDarkAsphaltMat);
    ramp.position.set(g.x, (0.04 - 2.45) * 0.5 - 0.07, (gateZ + endZ) * 0.5);
    ramp.rotation.x = dir > 0 ? slopeAngle : -slopeAngle;
    ramp.receiveShadow = true;
    staticBatch.add(ramp);

    // 3. Left & Right concrete retaining walls + yellow safety curb trim
    for (const sx of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.35, g.rampLen + 0.6), garageConcreteMat);
      wall.position.set(g.x + sx * (halfW - 0.15), GY + 0.55, (gateZ + endZ) * 0.5);
      wall.castShadow = true;
      wall.receiveShadow = true;
      staticBatch.add(wall);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.18, g.rampLen + 0.4), garageHazardMat);
      stripe.position.set(g.x + sx * (halfW - 0.15), GY + 0.12, (gateZ + endZ) * 0.5);
      staticBatch.add(stripe);
    }

    // 4. Center divider median island separating entry & exit lanes
    const median = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, g.rampLen * 0.85), garageConcreteMat);
    median.position.set(g.x, GY + 0.08, gateZ + dir * (g.rampLen * 0.44));
    staticBatch.add(median);

    // 5. Overhead concrete tunnel hood + dark subterranean void box at the deep end
    const hoodLen = g.rampLen * 0.58;
    const hoodCenterZ = endZ - dir * (hoodLen * 0.5);
    const hoodRoof = new THREE.Mesh(new THREE.BoxGeometry(g.width + 0.6, 0.42, hoodLen + 0.4), garageCanopyMat);
    hoodRoof.position.set(g.x, GY + 3.15, hoodCenterZ);
    hoodRoof.castShadow = true;
    hoodRoof.receiveShadow = true;
    staticBatch.add(hoodRoof);

    // Side structural pillars supporting portal hood
    for (const sx of [-1, 1]) {
      const hoodWall = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.15, hoodLen + 0.2), garageConcreteMat);
      hoodWall.position.set(g.x + sx * (halfW - 0.05), GY + 1.55, hoodCenterZ);
      hoodWall.castShadow = true;
      staticBatch.add(hoodWall);
    }
    // Back bulkhead wall closing the underground tunnel cleanly
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(g.width + 0.4, 3.4, 0.45), garageConcreteMat);
    backWall.position.set(g.x, GY + 1.65, endZ + dir * 0.15);
    backWall.castShadow = true;
    staticBatch.add(backWall);

    // Deep blackout screen inside the tunnel mouth so descending cars vanish into realistic darkness
    const voidScreen = new THREE.Mesh(new THREE.BoxGeometry(g.width - 0.9, 3.1, 0.2), garageVoidMat);
    voidScreen.position.set(g.x, GY + 1.0, endZ - dir * 0.35);
    staticBatch.add(voidScreen);

    // Backlit architectural "P 地下车库" fascia sign facing the road
    const fasciaZ = hoodCenterZ - dir * (hoodLen * 0.5 + 0.24);
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(g.width + 0.4, 0.62, 0.18), garageSignMat);
    fascia.position.set(g.x, GY + 3.18, fasciaZ);
    staticBatch.add(fascia);

    // Glowing overhead portal tube strip underneath the canopy lip
    const portalStrip = new THREE.Mesh(new THREE.BoxGeometry(g.width - 1.2, 0.12, 0.24), lampBulbMat);
    portalStrip.position.set(g.x, GY + 2.9, fasciaZ + dir * 0.35);
    staticBatch.add(portalStrip);

    // 6. Two automatic barrier gate pedestals + animated red/white boom arms (left & right lanes)
    for (const sx of [-1, 1] as const) {
      const pedX = g.x + sx * (halfW - 0.55);
      const ped = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.02, 0.36), garageHazardMat);
      ped.position.set(pedX, GY + 0.51, gateZ);
      staticBatch.add(ped);

      const pivot = new THREE.Group();
      pivot.position.set(pedX, GY + 0.92, gateZ);
      const armLen = g.width * 0.42;
      const armDirX = -sx;
      for (let seg = 0; seg < 4; seg++) {
        const segLen = armLen / 4;
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(segLen, 0.085, 0.07),
          seg % 2 === 0 ? garageArmRedMat : garageArmWhiteMat,
        );
        bar.position.set(armDirX * (seg * segLen + segLen * 0.5), 0, 0);
        pivot.add(bar);
      }
      root.add(pivot);
      garageGates.push({
        x: g.x,
        z: gateZ,
        arm: pivot,
        openSign: sx === -1 ? 1 : -1,
        angle: 0,
      });
    }
  }

  // =========================================================================
  // 1B. 4 MAJOR INTERSECTION TRAFFIC LIGHTS (16 L-Arm Gantries + Vehicle & Pedestrian Signals!)
  // =========================================================================
  const makeLensMat = (offHex: string, onHex: string) =>
    trackMat(new THREE.MeshStandardMaterial({ color: offHex, emissive: onHex, emissiveIntensity: 0.0, roughness: 0.22 }));

  const matNsRed = makeLensMat('#4d1614', '#ff2e24');
  const matNsYel = makeLensMat('#4f3c10', '#ffc426');
  const matNsGrn = makeLensMat('#104726', '#24e66e');
  const matEwRed = makeLensMat('#4d1614', '#ff2e24');
  const matEwYel = makeLensMat('#4f3c10', '#ffc426');
  const matEwGrn = makeLensMat('#104726', '#24e66e');

  const tlNsRedRaw = new THREE.Group();
  const tlNsYelRaw = new THREE.Group();
  const tlNsGrnRaw = new THREE.Group();
  const tlEwRedRaw = new THREE.Group();
  const tlEwYelRaw = new THREE.Group();
  const tlEwGrnRaw = new THREE.Group();

  const addTrafficGantry = (
    px: number,
    pz: number,
    armDirX: number,
    armDirZ: number,
    controlsAxis: 'ns' | 'ew',
  ) => {
    // Tall steel corner post + cantilevered horizontal arm over incoming traffic lanes
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.8, 8), metalDark);
    post.position.set(px, GY + 2.9, pz);
    post.castShadow = true;
    staticBatch.add(post);

    const armLen = 4.6;
    const armX = px + armDirX * (armLen / 2);
    const armZ = pz + armDirZ * (armLen / 2);
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(armDirX !== 0 ? armLen : 0.14, 0.14, armDirZ !== 0 ? armLen : 0.14),
      metalDark,
    );
    arm.position.set(armX, GY + 5.65, armZ);
    arm.castShadow = true;
    staticBatch.add(arm);

    // Overhead Vehicle 3-lens Signal Housing facing incoming direction
    const hx = px + armDirX * 3.4;
    const hz = pz + armDirZ * 3.4;
    const isNs = controlsAxis === 'ns';
    const housing = new THREE.Mesh(
      new THREE.BoxGeometry(isNs ? 1.55 : 0.34, 0.56, isNs ? 0.34 : 1.55),
      metalDark,
    );
    housing.position.set(hx, GY + 5.45, hz);
    housing.castShadow = true;
    staticBatch.add(housing);

    const addLens = (targetGroup: THREE.Group, mat: THREE.Material, lx: number, ly: number, lz: number, r = 0.14) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), mat);
      m.position.set(lx, ly, lz);
      targetGroup.add(m);
    };
    const [rG, yG, gG] = isNs ? [tlNsRedRaw, tlNsYelRaw, tlNsGrnRaw] : [tlEwRedRaw, tlEwYelRaw, tlEwGrnRaw];
    const [rM, yM, gM] = isNs ? [matNsRed, matNsYel, matNsGrn] : [matEwRed, matEwYel, matEwGrn];

    // Put lenses on BOTH sides of housing so traffic & viewer see them clearly from 360°!
    for (const faceOff of [-0.17, 0.17]) {
      if (isNs) {
        addLens(rG, rM, hx - 0.45, GY + 5.45, hz + faceOff);
        addLens(yG, yM, hx, GY + 5.45, hz + faceOff);
        addLens(gG, gM, hx + 0.45, GY + 5.45, hz + faceOff);
      } else {
        addLens(rG, rM, hx + faceOff, GY + 5.45, hz - 0.45);
        addLens(yG, yM, hx + faceOff, GY + 5.45, hz);
        addLens(gG, gM, hx + faceOff, GY + 5.45, hz + 0.45);
      }
    }

    // Lower Pedestrian Crosswalk 2-lens Signal Box on post (y = 2.65m)
    const pedBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.62, 0.28), metalDark);
    pedBox.position.set(px + armDirX * 0.22, GY + 2.65, pz + armDirZ * 0.22);
    staticBatch.add(pedBox);
    // Pedestrian crossing parallel to controlsAxis moves when controlsAxis is green!
    addLens(rG, rM, px + armDirX * 0.34, GY + 2.8, pz + armDirZ * 0.34, 0.09);
    addLens(gG, gM, px + armDirX * 0.34, GY + 2.5, pz + armDirZ * 0.34, 0.09);
  };

  // 顺序同 shared 清单：每个路口 4 根，依次为 NW(ns) / SE(ns) / NE(ew) / SW(ew)
  dioramaCollidersOfKind('signalPost').forEach((p, i) => {
    const k = i % 4;
    addTrafficGantry(p.x, p.z, k === 0 ? 1 : k === 1 ? -1 : 0, k === 2 ? 1 : k === 3 ? -1 : 0, k < 2 ? 'ns' : 'ew');
  });
  root.add(
    mergeGroupByMaterial(tlNsRedRaw),
    mergeGroupByMaterial(tlNsYelRaw),
    mergeGroupByMaterial(tlNsGrnRaw),
    mergeGroupByMaterial(tlEwRedRaw),
    mergeGroupByMaterial(tlEwYelRaw),
    mergeGroupByMaterial(tlEwGrnRaw),
  );

  // Parked vehicles + Wet-Market produce trikes + Shared bike racks!（坐标来自 shared 清单）
  const PARKED_LOOKS = [
    () => buildDetailedSedan('#e6e2da', true),
    () => buildDetailedSUV('#4a6680'),
    () => buildDetailedSedan('#c75644', false),
    () => buildDetailedSUV('#d4a950'),
  ];
  for (const c of dioramaCollidersOfKind('parkedCar')) {
    const car = PARKED_LOOKS[c.variant]();
    car.position.set(c.x, GY + 0.02, c.z);
    car.rotation.y = c.rotY;
    // Merge all parked cars into staticBatch (~192 DC -> ~12 DC!)
    staticBatch.add(car);
  }
  // Wet-market & supermarket electric produce trikes!
  for (const c of dioramaCollidersOfKind('trike')) buildProduceTrike(c.x, c.z, c.rotY);

  // Shared bike docks at B5 Court, B1 Office Plaza & B2 Mall
  const BIKE_GOLD = [false, true, false, true, false, true, false, true];
  for (const c of dioramaCollidersOfKind('bike')) {
    addDetailedBike(c.x, c.z, c.rotY, BIKE_GOLD[c.variant] ? bikeGold : bikeTeal);
  }

  // =========================================================================
  // 2. AMBIENT CROWD (36 citizens in STREET_CITIZEN_SPECS order, driven by server snapshots)
  // =========================================================================
  const citizens: WalkingCitizen[] = STREET_CITIZEN_SPECS.map((sp) => {
    const idx = sp.visualIdx;
    const baseY = sp.role === 'basketball' ? GY + 0.04 : sp.role === 'jogger' ? 0.54 : 0.18;
    const initPt =
      sp.role === 'basketball'
        ? BASKETBALL_COURT_SPOTS[sp.routeIndex]
        : sp.role === 'jogger'
          ? (sp.routeIndex === 0 ? JOGGER_RING_CW : JOGGER_RING_CCW)[0]
          : PASSERBY_ROUTES[sp.routeIndex][0];

    const fig = buildHumanFigure(specForPasserby(idx, sp.shirtHex, sp.pantsHex, sp.hairStyle, sp.propType, sp.role));
    const g = new THREE.Group();
    g.add(fig.root);
    const female = idx % 2 === 1;
    const pool = female ? VRM_PASSERBY_MODELS.female : VRM_PASSERBY_MODELS.male;
    const vrmUrl = pool[(idx >> 1) % pool.length];

    if (sp.propType === 'coffee') {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.036, 0.14, 8), alloyMat);
      cup.position.set(0, 0, 0.07);
      fig.rightHand.add(cup);
    }

    const sh = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.88), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.025;
    g.add(sh);

    g.position.set(initPt[0], baseY, initPt[1]);
    g.visible = sp.initialActive;
    root.add(g);

    return {
      group: g,
      figure: fig,
      vrm: null,
      vrmUrl,
      leftLeg: fig.leftLeg,
      rightLeg: fig.rightLeg,
      leftArm: fig.leftArm,
      rightArm: fig.rightArm,
      role: sp.role,
      active: sp.initialActive,
      x: initPt[0],
      z: initPt[1],
      yaw: 0,
      moving: sp.initialActive,
      sprinting: sp.speed > 2.2,
      jumpOffset: 0,
      phase: idx * 1.17,
      baseY,
      localJumpT: 0,
    };
  });

  // Real 3D Bouncing / Passing / Shooting Basketball on B5 Court (synced from server)
  const bballMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e86a24', roughness: 0.62, metalness: 0.04 }));
  const bballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), bballMat);
  bballMesh.castShadow = false;
  bballMesh.position.set(-21, GY + 1.0, -22);
  root.add(bballMesh);
  let ballServerVisible = true;

  // =========================================================================
  // 3. 130+ MULTI-LOBE FACETED TREES VIA 5 INSTANCED MESHES (ONLY 5 DRAW CALLS TOTAL!!)
  // =========================================================================
  interface TreeSpot { x: number; z: number; s: number; color: string; yBase: number; pit: boolean }
  const treeSpots: TreeSpot[] = [];
  const paletteCycle = [DIORAMA_COLORS.foliageMid, DIORAMA_COLORS.foliageDeep, DIORAMA_COLORS.foliageLight, DIORAMA_COLORS.foliageOchre];
  // 公园树的缩放与配色（按 shared 清单的 group + variant 取）
  const PARK5_LOOKS: Array<[number, string]> = [
    [1.25, DIORAMA_COLORS.foliageDeep], [1.15, DIORAMA_COLORS.foliageOchre], [1.18, DIORAMA_COLORS.foliageSakura],
    [1.22, DIORAMA_COLORS.foliageMid], [1.05, DIORAMA_COLORS.foliageLight], [1.12, DIORAMA_COLORS.foliageSakura],
  ];
  const PARK9_LOOKS: Array<[number, string]> = [
    [1.35, DIORAMA_COLORS.foliageDeep], [1.2, DIORAMA_COLORS.foliageOchre], [1.25, DIORAMA_COLORS.foliageMid],
    [1.18, DIORAMA_COLORS.foliageSakura], [1.32, DIORAMA_COLORS.foliageDeep], [1.22, DIORAMA_COLORS.foliageLight],
    [1.28, DIORAMA_COLORS.foliageOchre], [1.35, DIORAMA_COLORS.foliageMid], [1.22, DIORAMA_COLORS.foliageSakura],
    [1.15, DIORAMA_COLORS.foliageDeep], [1.1, DIORAMA_COLORS.foliageMid], [1.12, DIORAMA_COLORS.foliageLight],
  ];
  let tIdx = 0;
  for (const c of dioramaCollidersOfKind('tree')) {
    const look = c.group === 'park5' ? PARK5_LOOKS[c.variant] : c.group === 'park9' ? PARK9_LOOKS[c.variant] : null;
    treeSpots.push({
      x: c.x,
      z: c.z,
      s: look ? look[0] : 0.96 + (tIdx % 3) * 0.08,
      color: look ? look[1] : paletteCycle[tIdx % paletteCycle.length],
      yBase: c.group === 'park5' ? 0.5 : c.group === 'park9' ? 0.48 : GY,
      pit: !look,
    });
    tIdx++;
  }

  // Build InstancedMeshes (5 draw calls TOTAL for ALL ~130 lush organic trees!)
  const nTrees = treeSpots.length;
  const leafMaps = createLeafFoliageTexture();
  const trunkGeo = trackGeo(createBranchedTrunkGeometry(0.15, 0.25, 2.55));
  const lobe1Geo = trackGeo(createOrganicCanopyGeometry(1.05, 2, 1.3));
  const lobe2Geo = trackGeo(createOrganicCanopyGeometry(0.84, 2, 2.9));
  // Ultra-light LOD1 canopy (detail=0, 20 faces vs 960 faces across 3 lobes) for >65m distant trees in Breakout
  const farCrownGeo = trackGeo(createOrganicCanopyGeometry(1.12, 0, 1.7));
  const shadowPlaneGeo = trackGeo(new THREE.PlaneGeometry(4.4, 4.4));
  shadowPlaneGeo.rotateX(-Math.PI / 2);

  const instFoliageMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: leafMaps.map,
      bumpMap: leafMaps.bumpMap,
      bumpScale: 0.14,
      roughness: 0.85,
    }),
  );
  const imTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, nTrees);
  imTrunks.castShadow = true;
  imTrunks.receiveShadow = true;
  const imLobe1 = new THREE.InstancedMesh(lobe1Geo, instFoliageMat, nTrees);
  imLobe1.castShadow = true;
  imLobe1.receiveShadow = true;
  const imLobe2 = new THREE.InstancedMesh(lobe2Geo, instFoliageMat, nTrees);
  imLobe2.castShadow = true;
  imLobe2.receiveShadow = true;
  const imLobe3 = new THREE.InstancedMesh(lobe2Geo, instFoliageMat, nTrees);
  imLobe3.castShadow = true;
  imLobe3.receiveShadow = true;
  const imFarCrown = new THREE.InstancedMesh(farCrownGeo, instFoliageMat, nTrees);
  imFarCrown.visible = false;
  const imTreeShadows = new THREE.InstancedMesh(shadowPlaneGeo, contactMat, nTrees);

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const lobe1Mats: THREE.Matrix4[] = [];
  const lobe2Mats: THREE.Matrix4[] = [];
  const lobe3Mats: THREE.Matrix4[] = [];
  const farCrownMats: THREE.Matrix4[] = [];
  const treeIsFar = new Uint8Array(nTrees);

  treeSpots.forEach((sp, i) => {
    const s = sp.s;
    const trunkH = 2.35 * s;
    const baseY = sp.yBase + trunkH * 0.92;
    tmpColor.set(sp.color);

    dummy.position.set(sp.x, sp.yBase, sp.z);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    imTrunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(sp.x, baseY + 1.05 * s, sp.z);
    dummy.rotation.set(i * 0.5, i * 1.1, 0);
    dummy.scale.set(1.42 * s, 1.24 * s, 1.38 * s);
    dummy.updateMatrix();
    lobe1Mats.push(dummy.matrix.clone());
    imLobe1.setMatrixAt(i, dummy.matrix);
    imLobe1.setColorAt(i, tmpColor);

    dummy.position.set(sp.x, baseY + 0.98 * s, sp.z);
    dummy.rotation.set(0, i * 1.1, 0);
    dummy.scale.set(1.68 * s, 1.38 * s, 1.64 * s);
    dummy.updateMatrix();
    farCrownMats.push(dummy.matrix.clone());
    imFarCrown.setMatrixAt(i, zeroMat);
    imFarCrown.setColorAt(i, tmpColor);

    dummy.position.set(sp.x + 0.72 * s, baseY + 0.72 * s, sp.z + 0.45 * s);
    dummy.rotation.set(0, i * 0.9, 0);
    dummy.scale.set(1.12 * s, 0.96 * s, 1.1 * s);
    dummy.updateMatrix();
    lobe2Mats.push(dummy.matrix.clone());
    imLobe2.setMatrixAt(i, dummy.matrix);
    imLobe2.setColorAt(i, tmpColor.clone().multiplyScalar(1.06));

    dummy.position.set(sp.x - 0.65 * s, baseY + 0.82 * s, sp.z - 0.42 * s);
    dummy.rotation.set(i * 0.4, 0, 0);
    dummy.scale.set(1.0 * s, 0.86 * s, 1.04 * s);
    dummy.updateMatrix();
    lobe3Mats.push(dummy.matrix.clone());
    imLobe3.setMatrixAt(i, dummy.matrix);
    imLobe3.setColorAt(i, tmpColor.clone().multiplyScalar(0.92));

    dummy.position.set(sp.x, sp.yBase + 0.015, sp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(s, 1, s);
    dummy.updateMatrix();
    imTreeShadows.setMatrixAt(i, dummy.matrix);

    if (sp.pit) {
      const pit = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.06, 1.65), pitMat);
      pit.position.set(sp.x, sp.yBase + 0.03, sp.z);
      pit.receiveShadow = true;
      staticBatch.add(pit);
    }
  });
  imTrunks.instanceMatrix.needsUpdate = true;
  imLobe1.instanceMatrix.needsUpdate = true;
  imLobe2.instanceMatrix.needsUpdate = true;
  imLobe3.instanceMatrix.needsUpdate = true;
  imFarCrown.instanceMatrix.needsUpdate = true;
  imTreeShadows.instanceMatrix.needsUpdate = true;
  if (imLobe1.instanceColor) imLobe1.instanceColor.needsUpdate = true;
  if (imLobe2.instanceColor) imLobe2.instanceColor.needsUpdate = true;
  if (imLobe3.instanceColor) imLobe3.instanceColor.needsUpdate = true;
  if (imFarCrown.instanceColor) imFarCrown.instanceColor.needsUpdate = true;
  root.add(imTrunks, imLobe1, imLobe2, imLobe3, imFarCrown, imTreeShadows);

  // =========================================================================
  // 4. OVERHEAD UTILITY POLES + SAGGING CATENARY WIRES (Court, Wet Market & Food Street!)
  // =========================================================================
  const wireRuns = DIORAMA_WIRE_RUNS;
  for (const run of wireRuns) {
    const tops: THREE.Vector3[] = [];
    for (let i = 0; i < run.length; i++) {
      const [px, pz] = run[i];
      const isLoopEnd = i === run.length - 1 && run[0][0] === px && run[0][1] === pz;
      const poleH = 8.4;
      if (!isLoopEnd) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, poleH, 8), metalDark);
        pole.position.set(px, GY + poleH / 2, pz);
        pole.castShadow = true;
        staticBatch.add(pole);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.12, 0.12), metalDark);
        bar.position.set(px, GY + poleH - 0.65, pz);
        staticBatch.add(bar);
      }
      tops.push(new THREE.Vector3(px, GY + poleH - 0.65, pz));
    }
    for (let i = 0; i < tops.length - 1; i++) {
      const pA = tops[i];
      const pB = tops[i + 1];
      const dist = pA.distanceTo(pB);
      const dir = new THREE.Vector3().subVectors(pB, pA).normalize();
      const side = new THREE.Vector3(-dir.z, 0, dir.x);
      for (const off of [-0.58, 0, 0.58]) {
        const s = pA.clone().addScaledVector(side, off);
        const e = pB.clone().addScaledVector(side, off);
        const mid = s.clone().lerp(e, 0.5);
        mid.y -= Math.min(1.75, dist * 0.055) + Math.abs(off) * 0.14;
        const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(s, mid, e), 12, 0.024, 4, false), wireMat);
        staticBatch.add(tube);
      }
    }
  }

  // =========================================================================
  // 5. CURVED STREETLAMPS + STRICT VERTICAL TERRAIN-HUGGING LIGHT POOLS + NIGHT POINT LIGHTS
  // =========================================================================
  const lampBulbsRaw = new THREE.Group();
  const festiveBulbsRaw = new THREE.Group();
  const lampPoolsRaw = new THREE.Group();

  // Solid building / garage / zombiePark footprints used to mask out light-pool bleed inside walls
  const poolOpaqueBoxes = DIORAMA_COLLIDERS.filter(
    (c) => c.kind === 'building' || c.kind === 'zombiePark' || c.kind === 'garageRamp',
  ).map((c) => dioramaColliderAabb(c));

  const isInsideOpaqueStructure = (wx: number, wz: number): boolean => {
    for (let i = 0; i < poolOpaqueBoxes.length; i++) {
      const b = poolOpaqueBoxes[i];
      if (wx >= b.minX - 0.1 && wx <= b.maxX + 0.1 && wz >= b.minZ - 0.1 && wz <= b.maxZ + 0.1) {
        return true;
      }
    }
    return false;
  };

  interface GroundPoolOptions {
    clipRect?: readonly [number, number, number, number];
    boardwalkOnly?: boolean;
    intensity?: number;
  }

  /**
   * Builds a subdivided terrain-hugging circular light pool centered strictly under its fixture (cx, cz).
   * Every vertex samples exact ground elevation (sidewalk vs road vs boardwalk) and masks to black (0,0,0)
   * over buildings, lake water, or outside optional clip bounds — 0 extra draw calls after static merge!
   */
  const addGroundPool = (cx: number, cz: number, diameter: number, opts?: GroundPoolOptions) => {
    const segs = diameter >= 12 ? 6 : 4;
    const geo = new THREE.PlaneGeometry(diameter, diameter, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const gain = opts?.intensity ?? 1.0;
    const clip = opts?.clipRect;
    let anyLit = false;

    for (let i = 0; i < pos.count; i++) {
      const wx = cx + pos.getX(i);
      const wz = cz + pos.getZ(i);
      const onDeck = isOnB9Boardwalk(wx, wz);
      const gy = getDioramaGroundY(wx, wz) + (onDeck ? 0.045 : 0.036);
      pos.setXYZ(i, wx, gy, wz);

      let mask = gain;
      if (opts?.boardwalkOnly) {
        if (!onDeck) mask = 0;
      } else {
        if (isInB9LakeWater(wx, wz, 0.15) || isInsideOpaqueStructure(wx, wz)) mask = 0;
      }
      if (clip && (wx < clip[0] || wx > clip[1] || wz < clip[2] || wz > clip[3])) {
        mask = 0;
      }
      if (mask > 0) anyLit = true;
      colors[i * 3] = mask;
      colors[i * 3 + 1] = mask;
      colors[i * 3 + 2] = mask;
    }
    if (!anyLit) {
      geo.dispose();
      return;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const pool = new THREE.Mesh(geo, lampPoolMat);
    lampPoolsRaw.add(pool);
  };

  const addStreetLamp = (lx: number, lz: number, rotY: number) => {
    const baseY = getDioramaGroundY(lx, lz);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.0, 8), metalDark);
    pole.position.set(lx, baseY + 3.0, lz);
    staticBatch.add(pole);
    const dx = Math.sin(rotY);
    const dz = Math.cos(rotY);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.65), metalDark);
    arm.position.set(lx + dx * 0.78, baseY + 5.95, lz + dz * 0.78);
    arm.rotation.y = rotY;
    staticBatch.add(arm);
    const bulbX = lx + dx * 1.55;
    const bulbZ = lz + dz * 1.55;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.64), metalDark);
    head.position.set(bulbX, baseY + 5.94, bulbZ);
    head.rotation.y = rotY;
    staticBatch.add(head);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.54), lampBulbMat);
    bulb.position.set(bulbX, baseY + 5.82, bulbZ);
    bulb.rotation.y = rotY;
    lampBulbsRaw.add(bulb);
    // Strict vertical drop directly underneath LED head (diameter 11.5m, never clamped or skewed)
    addGroundPool(bulbX, bulbZ, 11.5);
  };
  for (const c of dioramaCollidersOfKind('streetLamp')) addStreetLamp(c.x, c.z, c.rotY);

  // High-mast cantilever lamps lighting all 4 main crossroads, 8 outer-ring T-junctions & 4 outer corners
  const addCrossroadMast = (px: number, pz: number, aimX: number, aimZ: number, poolDiam: number) => {
    const baseY = getDioramaGroundY(px, pz);
    const dx = aimX - px;
    const dz = aimZ - pz;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const rotY = Math.atan2(nx, nz);
    const poleH = 8.0;
    const boomLen = Math.min(4.6, len * 0.55);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, poleH, 8), metalDark);
    pole.position.set(px, baseY + poleH / 2, pz);
    staticBatch.add(pole);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, boomLen), metalDark);
    arm.position.set(px + nx * (boomLen * 0.5), baseY + poleH - 0.08, pz + nz * (boomLen * 0.5));
    arm.rotation.y = rotY;
    staticBatch.add(arm);

    const hx = px + nx * boomLen;
    const hz = pz + nz * boomLen;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.18, 0.88), metalDark);
    head.position.set(hx, baseY + poleH - 0.1, hz);
    head.rotation.y = rotY;
    staticBatch.add(head);

    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.14, 0.76), lampBulbMat);
    bulb.position.set(hx, baseY + poleH - 0.24, hz);
    bulb.rotation.y = rotY;
    lampBulbsRaw.add(bulb);

    // Wide vertical flood pool directly beneath overhanging intersection LED head
    addGroundPool(hx, hz, poolDiam, { intensity: 0.96 });
  };

  // 4 major crossroads: twin diagonal high-mast cantilevers bathing each intersection center
  for (const ix of [-52, 52]) {
    for (const iz of [-52, 52]) {
      addCrossroadMast(ix - 7.4, iz - 7.4, ix, iz, 20.0);
      addCrossroadMast(ix + 7.4, iz + 7.4, ix, iz, 20.0);
    }
  }
  // 8 outer-ring T-junctions
  for (const ix of [-52, 52]) {
    addCrossroadMast(ix - 7.4, -148.6, ix, -156, 17.5);
    addCrossroadMast(ix + 7.4, 148.6, ix, 156, 17.5);
  }
  for (const iz of [-52, 52]) {
    addCrossroadMast(-148.6, iz + 7.4, -156, iz, 17.5);
    addCrossroadMast(148.6, iz - 7.4, 156, iz, 17.5);
  }
  // 4 outer-ring corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addCrossroadMast(sx * 148.6, sz * 148.6, sx * 156, sz * 156, 17.0);
    }
  }

  // Storefront sidewalk spillover pools right beneath every shop's under-awning warm LED bar
  for (const sh of shopLightAnchors) {
    addGroundPool(sh.x, sh.z, Math.max(10.0, sh.span), { intensity: 0.9 });
  }

  // B5 Basketball court corner floodlamps: projected inward strictly inside the fenced court bounds
  const courtClip: readonly [number, number, number, number] = [
    DIORAMA_COURT.cx - DIORAMA_COURT.w / 2 + 0.1,
    DIORAMA_COURT.cx + DIORAMA_COURT.w / 2 - 0.1,
    DIORAMA_COURT.cz - DIORAMA_COURT.d / 2 + 0.1,
    DIORAMA_COURT.cz + DIORAMA_COURT.d / 2 - 0.1,
  ];
  for (const [cx, , cz] of courtLampPositions) {
    const inX = Math.sign(DIORAMA_COURT.cx - cx);
    const inZ = Math.sign(DIORAMA_COURT.cz - cz);
    addGroundPool(cx + inX * 3.8, cz + inZ * 3.2, 15.0, { clipRect: courtClip, intensity: 0.92 });
  }

  // B9 滨水木栈桥与观景台暖琥珀栏杆柱灯（每个柱灯正下方 3.6m 垂直光斑，严禁溢出湖面）
  for (const [px, pz] of [
    [71, 108.5], [71, 111.5], [82, 108.5], [82, 111.5],
    [90.2, 106.3], [97.8, 106.3], [90.2, 113.7], [97.8, 113.7],
    [111, 108.5], [111, 111.5],
  ] as Array<[number, number]>) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), festiveLampMat);
    cap.position.set(px, 1.62, pz);
    festiveBulbsRaw.add(cap);
    addGroundPool(px, pz, 3.6, { boardwalkOnly: true, intensity: 0.85 });
  }

  // 4 座地下车库入口雨棚正下方暖光斑
  for (const g of UNDERGROUND_GARAGES) {
    addGroundPool(g.x, g.curbZ + g.inDirZ * 2.2, 8.2, { intensity: 0.85 });
  }

  // 烟火夜市/文化/住宅小巷高空暖光串灯 + 正下方连续地面暖光带（全静态合批零额外开销）
  const addFestoonRun = (x1: number, z1: number, x2: number, z2: number, count: number) => {
    const y0 = Math.max(getDioramaGroundY(x1, z1), getDioramaGroundY(x2, z2)) + 4.5;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const sag = Math.sin(t * Math.PI) * 0.55;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), i % 2 === 0 ? festiveLampMat : lampBulbMat);
      bulb.position.set(x1 + (x2 - x1) * t, y0 - sag, z1 + (z2 - z1) * t);
      festiveBulbsRaw.add(bulb);
    }
    const poolCount = Math.max(4, Math.round(Math.hypot(x2 - x1, z2 - z1) / 11));
    for (let i = 0; i < poolCount; i++) {
      const t = (i + 0.5) / poolCount;
      addGroundPool(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t, 11.5, { intensity: 0.86 });
    }
  };
  addFestoonRun(-136, 13, -70, 13, 14); // B4 农贸烟火巷
  addFestoonRun(70, -3, 138, -3, 14); // B6 火锅美食巷
  addFestoonRun(-105, 72, -105, 136, 12); // B7 住宅补习巷
  addFestoonRun(118, -134, 118, -74, 12); // B3 文化茶社巷
  addFestoonRun(-38, 113.5, 36, 113.5, 14); // B8 底商前广场

  // 公园步道/小区中庭/广场暗角低矮庭院灯柱 + 垂直暖光斑（全静态合批 0 新增 DC）
  const addBollardLamp = (bx: number, bz: number) => {
    if (isInsideOpaqueStructure(bx, bz) || isInB9LakeWater(bx, bz, 0.8)) return;
    const baseY = getDioramaGroundY(bx, bz);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.92, 6), metalDark);
    post.position.set(bx, baseY + 0.46, bz);
    staticBatch.add(post);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.24, 6), festiveLampMat);
    cap.position.set(bx, baseY + 0.98, bz);
    festiveBulbsRaw.add(cap);
    addGroundPool(bx, bz, 10.5, { intensity: 0.82 });
  };
  for (const [bx, bz] of [
    // B5 中心公园 & 喷泉广场
    [-30, 8], [-14, 8], [-32, 24], [-14, 24], [-30, 38], [-14, 38], [4, 24], [4, 8],
    // B9 滨水公园草坪与跑道四角
    [72, 74], [92, 74], [114, 74], [134, 74], [72, 94], [134, 94], [72, 128], [94, 136], [118, 132], [136, 126],
    // B7 小区院落与通道
    [-105, 84], [-105, 118], [-64, 84], [-64, 116],
    // B8 住宅双子楼与洋房中庭
    [0, 74], [0, 96], [0, 112], [-28, 113], [26, 113], [42, 86],
    // B1 写字楼雕塑广场与西侧院落
    [-126, -74], [-88, -74], [-104, -64],
    // B2 万象汇前广场与影院侧广场
    [-36, -84], [4, -84], [42, -96],
    // B3 音乐厅广场与茶社小院
    [68, -94], [108, -94], [132, -92],
    // B4 农贸市场 & B6 美食广场内侧
    [-78, -22], [-78, 30], [96, -34], [136, -6],
  ] as Array<[number, number]>) {
    addBollardLamp(bx, bz);
  }

  root.add(mergeGroupByMaterial(lampBulbsRaw));
  root.add(mergeGroupByMaterial(festiveBulbsRaw));
  const lampPoolsMesh = mergeGroupByMaterial(lampPoolsRaw);
  lampPoolsMesh.visible = false;
  root.add(lampPoolsMesh);

  // 10 Hero Night PointLights (0 intensity in daytime, cozy warm glow at dusk/night!)
  const nightPointLights: THREE.PointLight[] = [];
  for (const [x, y, z, dist, col] of [
    [-21.5, 8.5, -22.5, 52, '#ffbe66'], // B5 Basketball Court
    [6.0, 9.0, -80.0, 56, '#ffca7a'], // B2 Mall & Cinema Square
    [98.0, 9.0, -106.0, 66, '#ffd28a'], // B3 Concert Hall & NE Corner
    [-110.0, 8.0, 13.0, 56, '#ffbd66'], // B4 Market & Street Shops
    [98.0, 7.5, -6.0, 58, '#ff7f47'], // B6 Hotpot & Food Street
    [-108.0, 8.5, -96.0, 66, '#ffd28a'], // B1 Office Plaza & NW Corner
    [-14.5, 7.5, 24.0, 52, '#ffc978'], // B5 Pocket Park
    [104.0, 9.0, 108.0, 68, '#ffd494'], // B9 Waterfront Park & SE Corner
    [-108.0, 8.5, 108.0, 66, '#ffca7a'], // B7 Apartments & SW Corner
    [6.0, 8.5, 108.0, 58, '#ffca7a'], // B8 Apartments & South Shops
  ] as Array<[number, number, number, number, string]>) {
    const pl = new THREE.PointLight(col, 0, dist, 1.3);
    pl.position.set(x, y, z);
    root.add(pl);
    nightPointLights.push(pl);
  }
  // 点光源每像素都要算一遍，10 盏全开会拖垮填充率：白天全部关闭，夜晚按画质档保留离焦点最近的 2~4 盏
  let nightLightBase = 0;
  let nightLightsBudget = 4;
  const lightOrder = nightPointLights.map((_, i) => i);
  const lightDist = new Float32Array(nightPointLights.length);

  // 夜晚气氛探照灯：仅保留 2 处核心地标屋顶（音乐厅、万象汇）的柔和扫动光柱，不再喧宾夺主
  const BEAM_LEN = 76;
  const beamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#dbeafe',
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  const beamLensMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#f0f9ff',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  const beamGeo = trackGeo(new THREE.ConeGeometry(6.2, BEAM_LEN, 20, 1, true));
  beamGeo.rotateX(Math.PI); // 锥尖朝下
  beamGeo.translate(0, BEAM_LEN / 2, 0); // 锥尖落在原点，光柱沿 +Y
  const beamPos = beamGeo.getAttribute('position');
  const beamColors = new Float32Array(beamPos.count * 3);
  for (let i = 0; i < beamPos.count; i++) {
    const t = THREE.MathUtils.clamp(beamPos.getY(i) / BEAM_LEN, 0, 1);
    const b = Math.pow(1 - t, 1.85); // 越远越暗，加色混合下黑色即不可见
    beamColors[i * 3] = b;
    beamColors[i * 3 + 1] = b;
    beamColors[i * 3 + 2] = b;
  }
  beamGeo.setAttribute('color', new THREE.BufferAttribute(beamColors, 3));
  const beamLensGeo = trackGeo(new THREE.SphereGeometry(0.45, 10, 8));
  const beams: Array<{ pivot: THREE.Group; yaw0: number; phase: number; speed: number }> = [];
  for (const [x, y, z, yaw0, phase, speed] of [
    [88, 19, -100, 0.6, 0.0, 0.2], // B3 音乐厅屋顶
    [-16, 19, -96, 2.4, 1.7, 0.16], // B2 万象汇屋顶
  ] as Array<[number, number, number, number, number, number]>) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    pivot.rotation.order = 'YXZ'; // 先倾斜再绕 Y 扫动，光柱才不会只朝一个方向摆
    pivot.add(new THREE.Mesh(beamGeo, beamMat));
    pivot.add(new THREE.Mesh(beamLensGeo, beamLensMat));
    root.add(pivot);
    beams.push({ pivot, yaw0, phase, speed });
  }

  root.add(mergeGroupByMaterial(staticBatch));

  // 行驶车辆随行盒调试线框（?colliders）
  if (new URLSearchParams(window.location.search).has('colliders')) {
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const edges = trackGeo(new THREE.EdgesGeometry(unitBox));
    unitBox.dispose();
    const lineMat = trackMat(new THREE.LineBasicMaterial({ color: '#00e5ff', depthTest: false, transparent: true }));
    for (const mv of movingVehicles) {
      mv.debugLine = new THREE.LineSegments(edges, lineMat);
      mv.debugLine.renderOrder = 999;
      root.add(mv.debugLine);
    }
  }

  // Server snapshot interpolation buffer (strictly monotonic playback ~125ms behind 10Hz server stream)
  const STREET_INTERP_DELAY_S = 0.125;
  const streetBuffer: StreetLifeSnapshot[] = [];
  let renderServerTime = 0;
  let serverHydrated = false;
  let dynamicActorsVisible = true;
  let lastFocusX = 0;
  let lastFocusZ = 0;
  const activeCitizenPosBuf: Array<{ x: number; z: number }> = [];

  // 路人换成 VRM：模型资产就绪后逐个替换（同一帧只换 1 个，避免卡顿），失败就保留程序化小人
  const vrmPending = citizens.slice();
  let vrmBusy = false;
  let disposed = false;
  const upgradeNextCitizen = () => {
    const c = vrmPending.shift();
    if (!c) return;
    vrmBusy = true;
    VrmFigure.load(c.vrmUrl, c.figure.heightM)
      .then((fig) => {
        if (disposed) {
          fig.dispose();
          return;
        }
        c.group.remove(c.figure.root);
        c.figure.dispose();
        c.vrm = fig;
        c.group.add(fig.root);
      })
      .catch(() => {
        /* 模型加载失败：沿用程序化小人 */
      })
      .finally(() => {
        vrmBusy = false;
      });
  };

  /** 按真实 3D 相机距离分层降级：>16m 关描边/弹簧骨；>70m 整组暂隐极小装饰路人（含阴影片） */
  const VRM_FULL_DIST = 16;
  const VRM_HIDE_DIST = 70;
  const VRM_HIDE_DIST_SQ = VRM_HIDE_DIST * VRM_HIDE_DIST;
  /** 已换成 VRM 的路人：驱动骨骼并按真实 3D 相机距离降级；还是程序化小人时返回 false */
  const poseVrm = (
    c: WalkingCitizen,
    dt: number,
    refX: number,
    refY: number,
    refZ: number,
    moving: boolean,
    sprinting: boolean,
    armsUp = false,
  ): boolean => {
    const vrm = c.vrm;
    if (!vrm) return false;
    const dx = c.group.position.x - refX;
    const dy = c.group.position.y - refY;
    const dz = c.group.position.z - refZ;
    const distSq = dx * dx + dy * dy + dz * dz;
    vrm.root.visible = true;
    vrm.setDetail(distSq > VRM_FULL_DIST * VRM_FULL_DIST ? 'lite' : 'full');
    vrm.update(dt, { moving, sprinting, seated: false, actionPose: null, moodCue: null, vehicle: null, armsUp });
    return true;
  };

  return {
    group: root,
    applyServerSnapshot: (snap: StreetLifeSnapshot) => {
      const firstSync = !serverHydrated;
      serverHydrated = true;

      // Reset buffer on first sync or server clock discontinuity
      if (firstSync || (streetBuffer.length > 0 && snap.t < streetBuffer[streetBuffer.length - 1].t - 1.0)) {
        streetBuffer.length = 0;
        renderServerTime = Math.max(0, snap.t - STREET_INTERP_DELAY_S);
      }

      // Immediate one-shot events (horn audio + headlight double-flash)
      const nVeh = Math.min(movingVehicles.length, snap.v.length);
      for (let i = 0; i < nVeh; i++) {
        const mv = movingVehicles[i];
        const sv = snap.v[i];
        if (firstSync) {
          mv.lastHornSeq = sv.h;
        } else if (sv.h > mv.lastHornSeq) {
          mv.lastHornSeq = sv.h;
          mv.flashTimer = 0.45;
          if (dynamicActorsVisible && sv.v === 1) {
            const dist = Math.hypot(sv.x - lastFocusX, sv.z - lastFocusZ);
            playSpatialCarHorn(mv.isBus, dist);
          }
        }
      }

      // Keep snapshots monotonically ordered by server timestamp
      if (streetBuffer.length === 0 || snap.t > streetBuffer[streetBuffer.length - 1].t + 1e-4) {
        streetBuffer.push(snap);
        if (streetBuffer.length > 8) streetBuffer.shift();
      } else {
        streetBuffer[streetBuffer.length - 1] = snap;
      }

      if (firstSync) {
        for (let i = 0; i < nVeh; i++) {
          const mv = movingVehicles[i];
          const sv = snap.v[i];
          mv.visible = sv.v === 1;
          mv.x = sv.x;
          mv.y = sv.y;
          mv.z = sv.z;
          mv.yaw = sv.r;
          mv.pitch = sv.p ?? 0;
          mv.curSpeed = sv.s;
          mv.colliderView.curSpeed = sv.s;
          mv.colliderView.active = mv.visible && sv.y > -0.8;
          mv.group.visible = dynamicActorsVisible && mv.visible;
        }
        const nCit = Math.min(citizens.length, snap.c.length);
        for (let i = 0; i < nCit; i++) {
          const c = citizens[i];
          const sc = snap.c[i];
          c.active = sc.a === 1;
          c.x = sc.x;
          c.z = sc.z;
          c.yaw = sc.r;
          c.moving = sc.m === 1;
          c.sprinting = sc.f === 1;
          c.jumpOffset = sc.j ?? 0;
          c.group.visible = dynamicActorsVisible && c.active;
        }
        ballServerVisible = snap.b.v === 1;
        bballMesh.position.set(snap.b.x, snap.b.y, snap.b.z);
      }
    },
    getVehicleColliders: () => (dynamicActorsVisible ? vehicleColliderList : []),
    getActiveCitizenPositions: () => {
      activeCitizenPosBuf.length = 0;
      if (!dynamicActorsVisible) return activeCitizenPosBuf;
      for (const c of citizens) {
        if (c.active) activeCitizenPosBuf.push({ x: c.x, z: c.z });
      }
      return activeCitizenPosBuf;
    },
    update: ({ elapsed, dt, focusX, focusZ, camX, camY, camZ, courtOccupied, courtLiveView, courtCheer = 0 }) => {
      lastFocusX = focusX;
      lastFocusZ = focusZ;
      const vrmRefX = camX ?? focusX;
      const vrmRefY = camY ?? 22;
      const vrmRefZ = camZ ?? focusZ;
      if (!vrmBusy && vrmPending.length > 0) upgradeNextCitizen();
      // 0. 夜晚点光源只保留离镜头焦点最近的 2~4 盏（远处由灯下光斑承担）
      if (nightLightBase > 0.01) {
        for (let i = 0; i < nightPointLights.length; i++) {
          const p = nightPointLights[i].position;
          lightDist[i] = (p.x - focusX) ** 2 + (p.z - focusZ) ** 2;
          lightOrder[i] = i;
        }
        lightOrder.sort((a, b) => lightDist[a] - lightDist[b]);
        const budget = Math.max(0, Math.min(nightPointLights.length, nightLightsBudget));
        const cutoff = lightOrder.length > budget ? Math.sqrt(lightDist[lightOrder[budget]]) : Infinity;
        for (let k = 0; k < lightOrder.length; k++) {
          const pl = nightPointLights[lightOrder[k]];
          if (k < budget) {
            const d = Math.sqrt(lightDist[lightOrder[k]]);
            pl.visible = true;
            pl.intensity = nightLightBase * Math.min(1, Math.max(0, (cutoff - d) / 14));
          } else {
            pl.visible = false;
          }
        }
      }

      // 1. Advance monotonic snapshot playback clock (gently tracks latestServerT - 125ms)
      let snapA: StreetLifeSnapshot | null = null;
      let snapB: StreetLifeSnapshot | null = null;
      let interpAlpha = 0;
      let extrapSec = 0;
      if (streetBuffer.length > 0) {
        const latestT = streetBuffer[streetBuffer.length - 1].t;
        const targetT = Math.max(streetBuffer[0].t, latestT - STREET_INTERP_DELAY_S);
        const drift = targetT - (renderServerTime + dt);
        if (Math.abs(drift) > 0.45) {
          renderServerTime = targetT;
        } else {
          // Gentle monotonic clock-rate trim (±25% max) — never reverses playback time
          const stepRate = THREE.MathUtils.clamp(1 + drift * 2.4, 0.75, 1.25);
          renderServerTime += dt * stepRate;
        }
        while (streetBuffer.length > 2 && streetBuffer[1].t <= renderServerTime) {
          streetBuffer.shift();
        }
        if (streetBuffer.length >= 2 && renderServerTime <= streetBuffer[streetBuffer.length - 1].t) {
          let idx = 0;
          while (idx + 1 < streetBuffer.length - 1 && streetBuffer[idx + 1].t < renderServerTime) idx++;
          snapA = streetBuffer[idx];
          snapB = streetBuffer[idx + 1];
          const span = Math.max(0.001, snapB.t - snapA.t);
          interpAlpha = THREE.MathUtils.clamp((renderServerTime - snapA.t) / span, 0, 1);
        } else {
          snapB = streetBuffer[streetBuffer.length - 1];
          snapA = streetBuffer.length >= 2 ? streetBuffer[streetBuffer.length - 2] : snapB;
          interpAlpha = 1;
          extrapSec = THREE.MathUtils.clamp(renderServerTime - snapB.t, 0, 0.16);
        }
      }

      const sig = getTrafficSignals(serverHydrated ? renderServerTime : elapsed);
      const lensGlow = 2.6;
      matNsRed.emissiveIntensity = sig.ns === 'red' ? lensGlow : 0.0;
      matNsYel.emissiveIntensity = sig.ns === 'yellow' ? lensGlow : 0.0;
      matNsGrn.emissiveIntensity = sig.ns === 'green' ? lensGlow : 0.0;
      matEwRed.emissiveIntensity = sig.ew === 'red' ? lensGlow : 0.0;
      matEwYel.emissiveIntensity = sig.ew === 'yellow' ? lensGlow : 0.0;
      matEwGrn.emissiveIntensity = sig.ew === 'green' ? lensGlow : 0.0;

      // 2. Strictly monotonic 60/120fps snapshot interpolation for all 15 server-driven vehicles
      for (let i = 0; i < movingVehicles.length; i++) {
        const mv = movingVehicles[i];
        if (snapA && snapB && i < snapA.v.length && i < snapB.v.length) {
          const vA = snapA.v[i];
          const vB = snapB.v[i];
          const visA = vA.v === 1;
          const visB = vB.v === 1;
          mv.visible = extrapSec > 0 ? visB : visA || visB;
          if (mv.visible) {
            const jump = !visA || !visB || Math.hypot(vB.x - vA.x, vB.z - vA.z) > 18;
            if (jump) {
              const pick = visB ? vB : vA;
              mv.x = pick.x;
              mv.y = pick.y;
              mv.z = pick.z;
              mv.yaw = pick.r;
              mv.pitch = pick.p ?? 0;
              mv.curSpeed = pick.s;
            } else {
              mv.x = vA.x + (vB.x - vA.x) * interpAlpha;
              mv.y = vA.y + (vB.y - vA.y) * interpAlpha;
              mv.z = vA.z + (vB.z - vA.z) * interpAlpha;
              mv.yaw = lerpAngle(vA.r, vB.r, interpAlpha);
              mv.pitch = (vA.p ?? 0) + ((vB.p ?? 0) - (vA.p ?? 0)) * interpAlpha;
              mv.curSpeed = vA.s + (vB.s - vA.s) * interpAlpha;
              if (extrapSec > 0 && mv.curSpeed > 0.05) {
                mv.x += Math.sin(mv.yaw) * mv.curSpeed * extrapSec;
                mv.z += Math.cos(mv.yaw) * mv.curSpeed * extrapSec;
              }
            }
          }
          mv.colliderView.curSpeed = mv.curSpeed;
        }
        if (!mv.visible) {
          mv.group.visible = false;
          mv.colliderView.active = false;
          if (mv.debugLine) mv.debugLine.visible = false;
          continue;
        }
        mv.group.visible = dynamicActorsVisible;
        mv.group.position.set(mv.x, mv.y, mv.z);
        mv.group.rotation.set(mv.pitch, mv.yaw, 0);
        mv.box.x = mv.x;
        mv.box.z = mv.z;
        mv.box.w = mv.width;
        mv.box.d = mv.length;
        mv.box.rotY = mv.yaw;
        mv.colliderView.active = mv.y > -0.8;
        mv.colliderView.dirX = Math.sin(mv.yaw);
        mv.colliderView.dirZ = Math.cos(mv.yaw);
        if (mv.flashTimer > 0) {
          mv.flashTimer = Math.max(0, mv.flashTimer - dt);
          mv.flashMesh.visible = mv.flashTimer > 0 && Math.floor(mv.flashTimer * 12) % 2 === 0;
        } else if (mv.flashMesh.visible) {
          mv.flashMesh.visible = false;
        }
        if (mv.debugLine) {
          mv.debugLine.visible = dynamicActorsVisible && mv.y > -0.8;
          mv.debugLine.position.set(mv.box.x, mv.y + mv.box.h / 2, mv.box.z);
          mv.debugLine.rotation.y = mv.box.rotY;
          mv.debugLine.scale.set(mv.box.w, mv.box.h, mv.box.d);
        }
      }

      // Automatic barrier arms on all 4 underground garages raise smoothly for approaching vehicles
      const gateK = 1 - Math.exp(-9 * dt);
      for (const gate of garageGates) {
        let carNear = false;
        for (const mv of movingVehicles) {
          if (!mv.visible) continue;
          if (Math.hypot(mv.x - gate.x, mv.z - gate.z) < 8.8) {
            carNear = true;
            break;
          }
        }
        const targetAng = carNear ? gate.openSign * 1.38 : 0;
        gate.angle += (targetAng - gate.angle) * gateK;
        gate.arm.rotation.z = gate.angle;
      }

      // 3. Monotonic snapshot interpolation of B5 Basketball & 36 Server-Driven Citizens
      if (snapA && snapB) {
        ballServerVisible = snapB.b.v === 1;
        if (ballServerVisible) {
          bballMesh.position.set(
            snapA.b.x + (snapB.b.x - snapA.b.x) * interpAlpha,
            snapA.b.y + (snapB.b.y - snapA.b.y) * interpAlpha,
            snapA.b.z + (snapB.b.z - snapA.b.z) * interpAlpha,
          );
        }
      }
      bballMesh.visible = dynamicActorsVisible && !courtOccupied && ballServerVisible;

      const pairSpan = snapA && snapB ? Math.max(0.05, snapB.t - snapA.t) : 0.1;
      let ballerSlotIdx = 0;
      for (let i = 0; i < citizens.length; i++) {
        const c = citizens[i];
        if (snapA && snapB && i < snapA.c.length && i < snapB.c.length) {
          const cA = snapA.c[i];
          const cB = snapB.c[i];
          const actA = cA.a === 1;
          const actB = cB.a === 1;
          c.active = actB;
          c.moving = cB.m === 1;
          c.sprinting = cB.f === 1;
          if (c.active && !(c.role === 'basketball' && courtOccupied && courtLiveView)) {
            const jump = !actA || Math.hypot(cB.x - cA.x, cB.z - cA.z) > 6.5;
            if (jump) {
              c.x = cB.x;
              c.z = cB.z;
              c.yaw = cB.r;
              c.jumpOffset = cB.j ?? 0;
            } else {
              c.x = cA.x + (cB.x - cA.x) * interpAlpha;
              c.z = cA.z + (cB.z - cA.z) * interpAlpha;
              c.yaw = lerpAngle(cA.r, cB.r, interpAlpha);
              c.jumpOffset = (cA.j ?? 0) + ((cB.j ?? 0) - (cA.j ?? 0)) * interpAlpha;
              if (extrapSec > 0 && c.moving) {
                c.x += ((cB.x - cA.x) / pairSpan) * extrapSec;
                c.z += ((cB.z - cA.z) / pairSpan) * extrapSec;
              }
            }
          }
        }
        if (!c.active) {
          c.group.visible = false;
          continue;
        }

        // Basketball mini-game live-view: local sideline cheering overrides server pickup positions
        if (c.role === 'basketball' && courtOccupied && courtLiveView) {
          const mySlot = ballerSlotIdx++;
          const tx = -15.4 + mySlot * 2.45;
          const tz = -33.75;
          const dx = tx - c.x;
          const dz = tz - c.z;
          const dist = Math.hypot(dx, dz);
          const running = dist > 0.35;
          if (running) {
            const step = Math.min(dist, 2.6 * dt);
            c.x += (dx / dist) * step;
            c.z += (dz / dist) * step;
            c.yaw = Math.atan2(dx, dz);
          } else {
            c.yaw = 0;
          }
          if (courtCheer > 0.2 && c.localJumpT <= 0 && Math.random() < 0.25) {
            c.localJumpT = 0.45;
          }
          const jumping = c.localJumpT > 0;
          if (jumping) c.localJumpT = Math.max(0, c.localJumpT - dt);
          const jumpY = jumping ? Math.sin((c.localJumpT / 0.45) * Math.PI) * 0.58 : 0;
          c.group.position.set(c.x, c.baseY + jumpY, c.z);
          c.group.rotation.y = c.yaw;
          const cheering = courtCheer > 0.15;
          if (poseVrm(c, dt, vrmRefX, vrmRefY, vrmRefZ, running, true, jumping || cheering)) continue;
          if (running) {
            const swing = Math.sin(elapsed * 9.0 + c.phase) * 0.65;
            c.leftLeg.rotation.x = swing;
            c.rightLeg.rotation.x = -swing;
            c.leftArm.rotation.x = -swing * 0.8;
            c.rightArm.rotation.x = swing * 0.8;
          } else {
            c.leftLeg.rotation.x *= 0.82;
            c.rightLeg.rotation.x *= 0.82;
            c.leftArm.rotation.x = -0.35;
            c.rightArm.rotation.x = -0.35;
          }
          if (jumping) {
            c.rightArm.rotation.x = -2.4;
            c.leftArm.rotation.x = -1.9;
          }
          continue;
        }

        const fy = c.role === 'passerby' ? getDioramaGroundY(c.x, c.z) : c.baseY + c.jumpOffset;
        const ddx = c.x - vrmRefX;
        const ddy = fy - vrmRefY;
        const ddz = c.z - vrmRefZ;
        if (ddx * ddx + ddy * ddy + ddz * ddz > VRM_HIDE_DIST_SQ) {
          c.group.visible = false;
          continue;
        }
        c.group.visible = dynamicActorsVisible;
        c.group.position.set(c.x, fy, c.z);
        c.group.rotation.y = c.yaw;

        const jumping = c.jumpOffset > 0.05;
        if (poseVrm(c, dt, vrmRefX, vrmRefY, vrmRefZ, c.moving, c.sprinting, jumping)) continue;

        if (!c.moving) {
          c.leftLeg.rotation.x *= 0.85;
          c.rightLeg.rotation.x *= 0.85;
          c.leftArm.rotation.x *= 0.85;
          c.rightArm.rotation.x *= 0.85;
        } else {
          const freq = c.sprinting ? 9.5 : 6.4;
          const swing = Math.sin(elapsed * freq + c.phase) * (c.sprinting ? 0.72 : 0.52);
          c.leftLeg.rotation.x = swing;
          c.rightLeg.rotation.x = -swing;
          c.leftArm.rotation.x = -swing * 0.75;
          c.rightArm.rotation.x = swing * 0.75;
        }
        if (jumping) {
          c.rightArm.rotation.x = -2.4;
          c.leftArm.rotation.x = -1.9;
        }
      }

      // 探照灯：倾斜角小幅呼吸 + 水平大幅扫动
      for (const b of beams) {
        const sway = Math.sin(elapsed * b.speed + b.phase);
        const sweep = Math.cos(elapsed * b.speed * 0.63 + b.phase * 1.7);
        b.pivot.rotation.set(0.44 + sway * 0.15, b.yaw0 + sweep * 0.9, 0);
      }
    },
    applyAtmosphere: (preset: DioramaLightingPreset) => {
      const lightsOn = preset.lampGlow > 0.01;
      lampPoolsMesh.visible = lightsOn;
      lampBulbMat.emissiveIntensity = lightsOn ? preset.lampGlow * 3.8 : 0;
      festiveLampMat.emissiveIntensity = lightsOn ? preset.lampGlow * 3.5 : 0;
      lampPoolMat.opacity = lightsOn ? Math.min(0.95, preset.lampGlow * 0.62) : 0;
      headLightMat.emissiveIntensity = lightsOn ? preset.lampGlow * 2.8 : 0;
      tailLightMat.emissiveIntensity = lightsOn ? preset.lampGlow * 2.5 : 0;
      busLedMat.emissiveIntensity = lightsOn ? preset.lampGlow * 1.4 : 0;
      carGlassMat.envMapIntensity = preset.glassEnvIntensity;
      garageSignMat.emissiveIntensity = lightsOn ? preset.lampGlow * 1.65 : 0;
      nightLightBase = lightsOn ? preset.lampGlow * 22 : 0;
      for (const pl of nightPointLights) {
        pl.intensity = nightLightBase;
        pl.visible = nightLightBase > 0.01;
      }

      const beamOn = preset.lampGlow > 0.25;
      beamMat.opacity = beamOn ? Math.min(0.15, preset.lampGlow * 0.11) : 0;
      beamLensMat.opacity = beamOn ? Math.min(0.65, preset.lampGlow * 0.45) : 0;
      for (const b of beams) b.pivot.visible = beamOn;
    },
    setDynamicActorsVisible: (visible: boolean) => {
      dynamicActorsVisible = visible;
      for (const v of movingVehicles) v.group.visible = visible && v.visible;
      for (const c of citizens) c.group.visible = visible ? c.active : false;
      bballMesh.visible = visible && ballServerVisible;
    },
    setNightLightsBudget: (maxLights: number) => {
      nightLightsBudget = Math.max(0, Math.min(nightPointLights.length, maxLights));
    },
    setTreeShadowsEnabled: (enabled: boolean) => {
      imTrunks.castShadow = enabled;
      imLobe1.castShadow = enabled;
      imLobe2.castShadow = enabled;
      imLobe3.castShadow = enabled;
      imTreeShadows.visible = enabled;
    },
    setClearcoatEnabled: (enabled: boolean) => {
      const glassVal = enabled ? 1.0 : 0.0;
      if (carGlassMat.clearcoat !== glassVal) {
        carGlassMat.clearcoat = glassVal;
        carGlassMat.needsUpdate = true;
      }
      const paintVal = enabled ? 0.88 : 0.0;
      for (const m of carPaintCache.values()) {
        if (m.clearcoat !== paintVal) {
          m.clearcoat = paintVal;
          m.needsUpdate = true;
        }
      }
    },
    updateTreeLod: (px: number, pz: number) => {
      imFarCrown.visible = true;
      let dirty = false;
      const farR2 = 65 * 65;
      for (let i = 0; i < nTrees; i++) {
        const sp = treeSpots[i];
        const dx = sp.x - px;
        const dz = sp.z - pz;
        const wantFar = dx * dx + dz * dz > farR2 ? 1 : 0;
        if (wantFar !== treeIsFar[i]) {
          treeIsFar[i] = wantFar;
          dirty = true;
          if (wantFar) {
            imLobe1.setMatrixAt(i, zeroMat);
            imLobe2.setMatrixAt(i, zeroMat);
            imLobe3.setMatrixAt(i, zeroMat);
            imFarCrown.setMatrixAt(i, farCrownMats[i]);
          } else {
            imLobe1.setMatrixAt(i, lobe1Mats[i]);
            imLobe2.setMatrixAt(i, lobe2Mats[i]);
            imLobe3.setMatrixAt(i, lobe3Mats[i]);
            imFarCrown.setMatrixAt(i, zeroMat);
          }
        }
      }
      if (dirty) {
        imLobe1.instanceMatrix.needsUpdate = true;
        imLobe2.instanceMatrix.needsUpdate = true;
        imLobe3.instanceMatrix.needsUpdate = true;
        imFarCrown.instanceMatrix.needsUpdate = true;
      }
    },
    resetTreeLod: () => {
      imFarCrown.visible = false;
      let dirty = false;
      for (let i = 0; i < nTrees; i++) {
        if (treeIsFar[i]) {
          treeIsFar[i] = 0;
          dirty = true;
          imLobe1.setMatrixAt(i, lobe1Mats[i]);
          imLobe2.setMatrixAt(i, lobe2Mats[i]);
          imLobe3.setMatrixAt(i, lobe3Mats[i]);
          imFarCrown.setMatrixAt(i, zeroMat);
        }
      }
      if (dirty) {
        imLobe1.instanceMatrix.needsUpdate = true;
        imLobe2.instanceMatrix.needsUpdate = true;
        imLobe3.instanceMatrix.needsUpdate = true;
        imFarCrown.instanceMatrix.needsUpdate = true;
      }
    },
    dispose: () => {
      disposed = true;
      // VRM 与程序化小人分别持有共享资产 / 全局接触阴影单例，先摘出再按各自规则释放，避免被 disposeThreeGroup 误伤
      for (const c of citizens) {
        if (c.vrm) {
          c.group.remove(c.vrm.root);
          c.vrm.dispose();
        } else {
          c.group.remove(c.figure.root);
          c.figure.dispose();
        }
      }
      disposeThreeGroup(root, ownedMaterials, undefined, ownedGeoms);
    },
  };
}
