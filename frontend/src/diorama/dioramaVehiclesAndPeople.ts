import * as THREE from 'three';
import {
  DIORAMA_COLLIDERS,
  DIORAMA_WIRE_RUNS,
  dioramaColliderAabb,
  dioramaCollidersOfKind,
  dioramaPushOutOfCollider,
  type DioramaCollider,
} from '@aitown/shared';
import {
  DIORAMA_COLORS,
  type DioramaLightingPreset,
  type DioramaTextureSet,
  type DioramaWeather,
  createBranchedTrunkGeometry,
  createLeafFoliageTexture,
  createOrganicCanopyGeometry,
  disposeThreeGroup,
  mergeGroupByMaterial,
  chengduHour,
} from './dioramaPalette';
import { ROAD_CENTERS, SIDEWALK_Y, getDioramaGroundY } from './dioramaInfrastructure';
import { buildHumanFigure, specForPasserby, type HumanFigure } from '../engine/humanFigure';
import { VrmFigure, VRM_PASSERBY_MODELS } from '../engine/vrmFigure';
import { BUS_STOP_ANCHORS } from './dioramaStreetFurniture';

export interface StreetLife300mHandle {
  group: THREE.Group;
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
  applyAtmosphere: (preset: DioramaLightingPreset, weather: DioramaWeather) => void;
  setDynamicActorsVisible: (visible: boolean) => void;
  setTreeShadowsEnabled: (enabled: boolean) => void;
  setClearcoatEnabled: (enabled: boolean) => void;
  updateTreeLod: (px: number, pz: number) => void;
  resetTreeLod: () => void;
  dispose: () => void;
}

const GY = SIDEWALK_Y;
const SIGNAL_HALF_CYCLE = 15.0; // 15s per axis: 12s green + 3s yellow
const SIGNAL_GREEN_LEN = 12.0;

type AxisLightState = 'green' | 'yellow' | 'red';

function getSignalStates(elapsed: number): { ns: AxisLightState; ew: AxisLightState } {
  const t = elapsed % (SIGNAL_HALF_CYCLE * 2);
  if (t < SIGNAL_GREEN_LEN) return { ns: 'green', ew: 'red' };
  if (t < SIGNAL_HALF_CYCLE) return { ns: 'yellow', ew: 'red' };
  if (t < SIGNAL_HALF_CYCLE + SIGNAL_GREEN_LEN) return { ns: 'red', ew: 'green' };
  return { ns: 'red', ew: 'yellow' };
}

interface MovingVehicle {
  group: THREE.Group;
  axis: 'x' | 'z';
  dir: 1 | -1;
  roadCenter: number;
  laneOffset: number;
  maxSpeed: number;
  curSpeed: number;
  length: number;
  isBus: boolean;
  pos: number;
  busDwellTimer: number;
  busCooldown: number;
  /** 随行盒：每帧按车道位置更新的轴对齐盒，只参与路人推挤，不进静态网格 */
  box: DioramaCollider;
  width: number;
  debugLine?: THREE.LineSegments;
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
  umbrella: THREE.Object3D;
  role: 'passerby' | 'jogger' | 'basketball';
  active: boolean;
  alwaysActive: boolean;
  cooldown: number;
  waypoints: Array<[number, number]>;
  segIdx: number;
  t: number;
  speed: number;
  phase: number;
  baseY: number;
  courtTargetX: number;
  courtTargetZ: number;
  courtRetargetIn: number;
  jumpT: number;
  /** 相对路线的持久侧向偏移（被碰撞盒顶开后保留，否则会被迎面顶死在树干后） */
  offX: number;
  offZ: number;
  /** 迎面受阻时的侧滑方向（±1） */
  slide: number;
  /** 连续迎面受阻的时长，超过 1.5s 换侧 */
  blockT: number;
  /** 累计被卡时长，超过 2.5s 允许从示意盒之间挤过去（否则石球+杆件窄缝会永久卡死） */
  stuckT: number;
}

export function buildVehiclesAndPeople(
  textures: DioramaTextureSet,
  puddleSpots: Array<{ x: number; z: number; rx: number; rz: number }>,
  courtLampPositions: Array<[number, number, number]>,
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
  const lampPoolMat = trackMat(new THREE.MeshBasicMaterial({ map: textures.lampPool, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false }));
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

  // Spawn 15 diverse detailed vehicles cruising in ordered traffic along the 2x2 Main Avenue Grid!
  const mkVeh = (
    group: THREE.Group,
    axis: 'x' | 'z',
    dir: 1 | -1,
    roadCenter: number,
    laneOffset: number,
    maxSpeed: number,
    pos: number,
    isBus = false,
  ): MovingVehicle => ({
    group,
    axis,
    dir,
    roadCenter,
    laneOffset,
    maxSpeed,
    curSpeed: maxSpeed,
    length: isBus ? 9.4 : 4.5,
    isBus,
    pos,
    busDwellTimer: 0,
    busCooldown: 0,
    width: isBus ? 2.48 : 1.9,
    box: {
      kind: 'parkedCar',
      x: 0,
      z: 0,
      w: isBus ? 9.4 : 4.5,
      d: isBus ? 2.48 : 1.9,
      h: isBus ? 3.2 : 1.5,
      rotY: 0,
      blocking: false,
      variant: 0,
    },
  });

  const movingVehicles: MovingVehicle[] = [
    // East–West North Avenue (z = -52)
    mkVeh(buildDetailedSedan('#d45d48', false), 'x', 1, -52, 2.8, 10.5, -125),
    mkVeh(buildDetailedSUV('#527c9c'), 'x', 1, -52, 2.8, 9.6, 18),
    mkVeh(buildDetailedEVBus(), 'x', -1, -52, -2.8, 8.2, 95, true),
    mkVeh(buildDetailedSedan('#e8e4dc', true), 'x', -1, -52, -2.8, 10.8, -32),
    // East–West South Avenue (z = +52)
    mkVeh(buildDetailedSUV('#6d8770'), 'x', 1, 52, 2.8, 9.4, -85),
    mkVeh(buildDetailedEVBus(), 'x', 1, 52, 2.8, 8.0, 35, true),
    mkVeh(buildDetailedSedan('#dfa845', false), 'x', -1, 52, -2.8, 10.6, 110),
    mkVeh(buildDetailedSedan('#425166', true), 'x', -1, 52, -2.8, 10.0, -45),
    // North–South West Avenue (x = -52)
    mkVeh(buildDetailedEVBus(), 'z', 1, -52, -2.8, 8.0, -115, true),
    mkVeh(buildDetailedSedan('#ebe5da', false), 'z', 1, -52, -2.8, 10.2, 20),
    mkVeh(buildDetailedSUV('#c97059'), 'z', -1, -52, 2.8, 9.6, 82),
    // North–South East Avenue (x = +52)
    mkVeh(buildDetailedSUV('#3f4c5e'), 'z', 1, 52, -2.8, 9.5, -90),
    mkVeh(buildDetailedSedan('#d98448', false), 'z', 1, 52, -2.8, 10.4, 45),
    mkVeh(buildDetailedEVBus(), 'z', -1, 52, 2.8, 8.0, 60, true),
    mkVeh(buildDetailedSedan('#7da38a', true), 'z', -1, 52, 2.8, 10.2, -35),
  ];
  for (const mv of movingVehicles) {
    mv.group.rotation.y = mv.axis === 'x' ? (mv.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : mv.dir > 0 ? 0 : Math.PI;
    root.add(mv.group);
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
  // 2. AMBIENT CROWD TIDE: Recurring Passersby Pool (5-16) + 3-5 Basketball Players w/ 3D Ball + 2-5 Joggers!
  //    (All unlabelled so the 20 named AI Residents stand out unmistakably!)
  // =========================================================================
  const umbrellaColors = ['#d9534f', '#4a8ec2', '#f0b849', '#67a677', '#c97ba8'];

  // 18 Realistic Transit & Edge/Park/Alley Stroll Routes (覆盖十字主干道 + 四周外环、边角广场、木栈桥与烟火巷)
  const PASSERBY_ROUTES: Array<Array<[number, number]>> = [
    [[-144, -60.2], [-60.2, -60.2], [-43.8, -60.2], [43.8, -60.2], [60.2, -60.2], [144, -60.2]],
    [[144, -43.8], [60.2, -43.8], [43.8, -43.8], [-43.8, -43.8], [-60.2, -43.8], [-144, -43.8]],
    [[-144, 43.8], [-60.2, 43.8], [-43.8, 43.8], [43.8, 43.8], [60.2, 43.8], [144, 43.8]],
    [[144, 60.2], [60.2, 60.2], [43.8, 60.2], [-43.8, 60.2], [-60.2, 60.2], [-144, 60.2]],
    [[-60.2, -144], [-60.2, -60.2], [-60.2, -43.8], [-60.2, 43.8], [-60.2, 60.2], [-60.2, 144]],
    [[-43.8, 144], [-43.8, 60.2], [-43.8, 43.8], [-43.8, -43.8], [-43.8, -60.2], [-43.8, -144]],
    [[43.8, -144], [43.8, -60.2], [43.8, -43.8], [43.8, 43.8], [43.8, 60.2], [43.8, 144]],
    [[60.2, 144], [60.2, 60.2], [60.2, 43.8], [60.2, -43.8], [60.2, -60.2], [60.2, -144]],
    [[-144, -43.8], [-60.2, -43.8], [-60.2, 43.8], [-43.8, 43.8], [-43.8, 60.2], [43.8, 60.2], [43.8, 144]],
    [[144, -60.2], [60.2, -60.2], [60.2, -43.8], [43.8, -43.8], [43.8, 43.8], [60.2, 43.8], [60.2, 144]],
    // B9 滨水公园木栈桥与南岸跑道散步线
    [[66, 110], [74, 110], [94, 110], [112, 110], [139.5, 110], [139.5, 139.5], [104, 139.5], [68.5, 139.5], [66, 110]],
    // B9 滨水公园外环线（文体馆前 → 东南边角）
    [[62, 66], [104, 66], [142, 66], [144.5, 104], [144.5, 144.5], [104, 144.5], [64, 144.5], [62, 104], [62, 66]],
    // B7 西南住宅补习巷与西南外边界
    [[-105, 62], [-105, 104], [-105, 144.5], [-145, 144.5], [-145, 104], [-145, 62], [-105, 62]],
    // B8 南部底商夜市与梧桐庭院
    [[-43.8, 113.5], [-10, 113.5], [43.8, 113.5], [43.8, 144.5], [0, 144.5], [-43.8, 144.5], [-43.8, 113.5]],
    // B4 农贸市场烟火巷与西外环
    [[-60.2, 13], [-104, 13], [-145.5, 13], [-145.5, 43.8], [-104, 43.8], [-60.2, 43.8], [-60.2, 13]],
    // B6 火锅美食烟火巷与东外环
    [[60.2, -3], [100, -3], [145.5, -3], [145.5, 42.5], [100, 42.5], [60.2, 42.5], [60.2, -3]],
    // B1 西北办公广场与西北外环
    [[-60.2, -89], [-104, -89], [-145, -89], [-145, -144.5], [-100, -144.5], [-60.2, -144.5], [-60.2, -89]],
    // B3 东北音乐厅文化巷与东北外环
    [[60.2, -88], [118, -88], [118, -144.5], [145.5, -144.5], [145.5, -88], [145.5, -60.2], [60.2, -60.2], [60.2, -88]],
  ];

  const citizens: WalkingCitizen[] = [];
  const createDetailedCitizen = (
    idx: number,
    shirtHex: string,
    pantsHex: string,
    hairStyle: number,
    propType: 'none' | 'bag' | 'backpack' | 'coffee',
    waypoints: Array<[number, number]>,
    speed: number,
    role: 'passerby' | 'jogger' | 'basketball',
    alwaysActive: boolean,
    initialActive: boolean,
    baseY = GY,
  ) => {
    const fig = buildHumanFigure(specForPasserby(idx, shirtHex, pantsHex, hairStyle, propType, role));
    // 外层 Group 承载位置与朝向，程序化人物和 VRM 都挂在它下面，方便整体替换
    const g = new THREE.Group();
    g.add(fig.root);
    const female = idx % 2 === 1;
    const pool = female ? VRM_PASSERBY_MODELS.female : VRM_PASSERBY_MODELS.male;
    const vrmUrl = pool[(idx >> 1) % pool.length];

    if (propType === 'coffee') {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.036, 0.14, 8), alloyMat);
      cup.position.set(0, 0, 0.07);
      fig.rightHand.add(cup);
    }

    // Pop-up colorful rain umbrella (auto-shows in rain mode!)
    const umbrella = new THREE.Group();
    const uPole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.95, 6), metalDark);
    uPole.position.set(0.22, 1.52, 0.08);
    const uMat = trackMat(new THREE.MeshStandardMaterial({ color: umbrellaColors[idx % umbrellaColors.length], roughness: 0.55, side: THREE.DoubleSide }));
    const uCanopy = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.22, 10, 1, true), uMat);
    uCanopy.position.set(0.22, 2.02, 0.08);
    uCanopy.castShadow = false;
    umbrella.add(uPole, uCanopy);
    umbrella.visible = false;
    g.add(umbrella);

    const sh = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.88), contactMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.025;
    g.add(sh);

    g.position.set(waypoints[0][0], baseY, waypoints[0][1]);
    g.visible = initialActive;
    root.add(g);
    citizens.push({
      group: g,
      figure: fig,
      vrm: null,
      vrmUrl,
      leftLeg: fig.leftLeg,
      rightLeg: fig.rightLeg,
      leftArm: fig.leftArm,
      rightArm: fig.rightArm,
      umbrella,
      role,
      active: initialActive,
      alwaysActive,
      cooldown: initialActive ? 0 : 6 + (idx * 7) % 35,
      waypoints,
      segIdx: role === 'passerby' ? idx % Math.max(1, waypoints.length - 1) : 0,
      t: (idx * 0.23) % 1,
      speed,
      phase: idx * 1.17,
      baseY,
      courtTargetX: -21 + ((idx % 3) - 1) * 7,
      courtTargetZ: -22 + ((idx % 2) * 2 - 1) * 5,
      courtRetargetIn: 1.5 + (idx % 4) * 0.8,
      jumpT: 0,
      offX: 0,
      offZ: 0,
      slide: idx % 2 === 0 ? 1 : -1,
      blockT: 0,
      stuckT: 0,
    });
  };

  // A. 5 Pickup Basketball Players on B5 Corner Court (indices 0..2 ALWAYS on court >= 3; 3..4 rotate randomly!)
  const courtSpots: Array<[number, number]> = [
    [-28, -24],
    [-14, -20],
    [-22, -16],
    [-16, -26],
    [-26, -18],
  ];
  const ballerSpecs: Array<[string, string, number]> = [
    ['#d9483b', '#222831', 3],
    ['#3b7ac7', '#1f2630', 4],
    ['#e6b33c', '#262d36', 3],
    ['#3d9968', '#222933', 4],
    ['#edf1f5', '#2b333d', 0],
  ];
  ballerSpecs.forEach(([shirt, pants, hair], i) => {
    createDetailedCitizen(
      i,
      shirt,
      pants,
      hair,
      'none',
      [courtSpots[i], courtSpots[(i + 2) % courtSpots.length]],
      2.4 + (i % 3) * 0.25,
      'basketball',
      i < 3,
      i < 4,
      GY + 0.04,
    );
  });

  // Real 3D Bouncing / Passing / Shooting Basketball on B5 Court!
  const bballMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e86a24', roughness: 0.62, metalness: 0.04 }));
  const bballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), bballMat);
  bballMesh.castShadow = false;
  bballMesh.position.set(-21, GY + 1.0, -22);
  root.add(bballMesh);
  let ballHolderIdx = 0;
  let ballMode: 'dribble' | 'pass' | 'shoot' = 'dribble';
  let ballTimer = 2.6;
  let ballFlightT = 0;
  let ballFlightDur = 0.7;
  const ballFrom = new THREE.Vector3(-21, GY + 1.1, -22);
  const ballTo = new THREE.Vector3(-14, GY + 1.1, -20);
  let ballNextHolder = 1;
  const HOOP_WEST = new THREE.Vector3(-36.81, 3.26, -22.5);
  const HOOP_EAST = new THREE.Vector3(-6.19, 3.26, -22.5);

  // B. 5 Random Athletic Joggers on B9 Waterfront Red Track (2 always active, 3 rotate organically!)
  const jogRingCW: Array<[number, number]> = [[68.5, 68.5], [139.5, 68.5], [139.5, 139.5], [68.5, 139.5]];
  const jogRingCCW: Array<[number, number]> = [[139.5, 139.5], [68.5, 139.5], [68.5, 68.5], [139.5, 68.5]];
  const joggerSpecs: Array<[string, string, number, boolean, number]> = [
    ['#e65c40', '#232a33', 3, true, 2.75],
    ['#47a387', '#262e38', 0, false, 2.45],
    ['#5490d1', '#232a33', 4, true, 2.6],
    ['#e8b848', '#2a3340', 1, false, 2.25],
    ['#c96b98', '#242c36', 2, true, 2.5],
  ];
  joggerSpecs.forEach(([shirt, pants, hair, cw, spd], i) => {
    createDetailedCitizen(
      10 + i,
      shirt,
      pants,
      hair,
      'none',
      cw ? jogRingCW : jogRingCCW,
      spd,
      'jogger',
      i < 2,
      i < 3,
      0.54,
    );
  });

  // C. 26 Recurring Neighborhood Passersby (前 10 人沿十字大道，后 16 人专攻四周外环、边角街区、木栈桥与烟火小巷)
  const passerbyPool: Array<[string, string, number, 'none' | 'bag' | 'backpack' | 'coffee', number]> = [
    ['#e05f75', '#2c3540', 0, 'bag', 1.42],
    ['#4f8ec9', '#2b313a', 4, 'coffee', 1.38],
    ['#e6b64c', '#344152', 1, 'bag', 1.32],
    ['#59a377', '#2d3640', 2, 'coffee', 1.4],
    ['#c97b9e', '#323a45', 1, 'bag', 1.35],
    ['#3d6a8a', '#262d36', 3, 'backpack', 1.48],
    ['#e08951', '#2e3845', 5, 'bag', 1.18],
    ['#7f6bb3', '#2d333d', 0, 'coffee', 1.44],
    ['#d9d2c5', '#344152', 1, 'coffee', 1.34],
    ['#61768c', '#2e3540', 0, 'backpack', 1.46],
    ['#cf6a48', '#3c4552', 5, 'bag', 1.16],
    ['#e06e7c', '#2e3845', 1, 'bag', 1.36],
    ['#4b7ca3', '#303945', 4, 'bag', 1.28],
    ['#f0d8a8', '#524943', 2, 'coffee', 1.22],
    ['#58859c', '#303945', 5, 'none', 1.15],
    ['#d98762', '#353e4a', 1, 'bag', 1.3],
    // 新增 10 名边角与外环夜游路人
    ['#eb9458', '#2a323d', 2, 'coffee', 1.26],
    ['#6db892', '#262e38', 0, 'bag', 1.34],
    ['#d4739a', '#2e3642', 1, 'none', 1.24],
    ['#5a99cf', '#2b333e', 3, 'backpack', 1.38],
    ['#e3c05b', '#333d4a', 4, 'coffee', 1.28],
    ['#907cc4', '#2c3440', 0, 'bag', 1.32],
    ['#e07060', '#2b333f', 2, 'none', 1.22],
    ['#4ca6a8', '#28303b', 5, 'bag', 1.36],
    ['#e8a87c', '#343c48', 1, 'coffee', 1.25],
    ['#7aa6d6', '#2a323e', 4, 'backpack', 1.4],
  ];
  const EDGE_ROUTE_START = 10;
  const EDGE_ROUTE_COUNT = PASSERBY_ROUTES.length - EDGE_ROUTE_START;
  passerbyPool.forEach(([shirt, pants, hair, prop, spd], i) => {
    const route =
      i < 10
        ? PASSERBY_ROUTES[i]
        : PASSERBY_ROUTES[EDGE_ROUTE_START + ((i - 10) % EDGE_ROUTE_COUNT)];
    createDetailedCitizen(
      20 + i,
      shirt,
      pants,
      hair,
      prop,
      route,
      spd,
      'passerby',
      false,
      i < 18,
      0.18,
    );
  });

  // Crowd Tide State (organic ebb & flow every 3-6 min + real-world hour density curve)
  let crowdWaveTarget = 0.72;
  let crowdWaveCurrent = 0.72;
  let crowdWaveTimer = 18;
  const computeDesiredPasserbyCount = (): number => {
    const cdtHour = chengduHour();
    const hourFactor =
      cdtHour >= 7 && cdtHour < 10
        ? 0.85
        : cdtHour >= 11 && cdtHour < 14
          ? 0.92
          : cdtHour >= 17 && cdtHour < 23
            ? 1.0
            : cdtHour < 6
              ? 0.45
              : 0.76;
    const blend = Math.max(0.35, Math.min(1.0, hourFactor * 0.65 + crowdWaveCurrent * 0.35));
    return Math.max(10, Math.min(passerbyPool.length, Math.round(8 + blend * (passerbyPool.length - 8))));
  };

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
  // 5. CURVED STREETLAMPS + WARM NIGHT POOLS + FESTIVE AMBIENT LIGHTS + NIGHT POINT LIGHTS
  // =========================================================================
  const lampBulbsRaw = new THREE.Group();
  const festiveBulbsRaw = new THREE.Group();
  const lampPoolsRaw = new THREE.Group();
  const addGroundPool = (x: number, z: number, size: number) => {
    const half = size / 2;
    const px = THREE.MathUtils.clamp(x, -149.5 + half, 149.5 - half);
    const pz = THREE.MathUtils.clamp(z, -149.5 + half, 149.5 - half);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(size, size), lampPoolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(px, getDioramaGroundY(px, pz) + 0.03, pz);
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
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.64), metalDark);
    head.position.set(lx + dx * 1.55, baseY + 5.94, lz + dz * 1.55);
    head.rotation.y = rotY;
    staticBatch.add(head);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.54), lampBulbMat);
    bulb.position.set(lx + dx * 1.55, baseY + 5.82, lz + dz * 1.55);
    bulb.rotation.y = rotY;
    lampBulbsRaw.add(bulb);
    addGroundPool(lx + dx * 2.1, lz + dz * 2.1, 20);
  };
  for (const c of dioramaCollidersOfKind('streetLamp')) addStreetLamp(c.x, c.z, c.rotY);
  for (const [cx, , cz] of courtLampPositions) addGroundPool(cx, cz, 18);

  // B9 滨水木栈桥与观景台暖琥珀栏杆柱灯
  for (const [px, pz] of [
    [71, 108.5], [71, 111.5], [82, 108.5], [82, 111.5],
    [90.2, 106.3], [97.8, 106.3], [90.2, 113.7], [97.8, 113.7],
    [111, 108.5], [111, 111.5],
  ] as Array<[number, number]>) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), festiveLampMat);
    cap.position.set(px, 1.62, pz);
    festiveBulbsRaw.add(cap);
  }
  for (const bx of [74, 84, 94, 106]) addGroundPool(bx, 110, 14);

  // 烟火夜市/文化/住宅小巷高空暖光串灯（合批零额外开销）
  const addFestoonRun = (x1: number, z1: number, x2: number, z2: number, count: number) => {
    const y0 = Math.max(getDioramaGroundY(x1, z1), getDioramaGroundY(x2, z2)) + 4.5;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const sag = Math.sin(t * Math.PI) * 0.55;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), i % 2 === 0 ? festiveLampMat : lampBulbMat);
      bulb.position.set(x1 + (x2 - x1) * t, y0 - sag, z1 + (z2 - z1) * t);
      festiveBulbsRaw.add(bulb);
    }
  };
  addFestoonRun(-136, 13, -70, 13, 14); // B4 农贸烟火巷
  addFestoonRun(70, -3, 138, -3, 14); // B6 火锅美食巷
  addFestoonRun(-105, 72, -105, 136, 12); // B7 住宅补习巷
  addFestoonRun(118, -134, 118, -74, 12); // B3 文化茶社巷
  addFestoonRun(-38, 113.5, 36, 113.5, 14); // B8 底商前广场

  root.add(mergeGroupByMaterial(lampBulbsRaw));
  root.add(mergeGroupByMaterial(festiveBulbsRaw));
  root.add(mergeGroupByMaterial(lampPoolsRaw));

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
  // 点光源每像素都要算一遍，10 盏全开会拖垮填充率：白天全部关闭，夜晚只留离镜头焦点最近的 4 盏
  let nightLightBase = 0;
  const NIGHT_LIGHTS_ON = 4;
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

  // =========================================================================
  // 6. DIAGONAL RAIN STREAKS & EXPANDING PUDDLE RIPPLES (300m Coverage!)
  // =========================================================================
  const rainCount = 1650;
  const rainPositions = new Float32Array(rainCount * 6);
  const rainSeeds: Array<{ x: number; y: number; z: number; speed: number }> = [];
  for (let i = 0; i < rainCount; i++) {
    rainSeeds.push({
      x: (Math.random() - 0.5) * 304,
      y: Math.random() * 58,
      z: (Math.random() - 0.5) * 304,
      speed: 28 + Math.random() * 16,
    });
  }
  const rainGeo = trackGeo(new THREE.BufferGeometry());
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = trackMat(new THREE.LineBasicMaterial({ color: '#dceeff', transparent: true, opacity: 0.56 }));
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.visible = false;
  root.add(rainLines);

  const rippleGroup = new THREE.Group();
  const rippleGeo = trackGeo(new THREE.RingGeometry(0.18, 0.25, 16));
  rippleGeo.rotateX(-Math.PI / 2);
  const ripples: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; speed: number }> = [];
  for (let i = 0; i < 28; i++) {
    const rMat = trackMat(new THREE.MeshBasicMaterial({ color: '#e0f0ff', transparent: true, opacity: 0, depthWrite: false }));
    const m = new THREE.Mesh(rippleGeo, rMat);
    const sp = puddleSpots[i % Math.max(1, puddleSpots.length)] ?? { x: -20, z: -22, rx: 3, rz: 3 };
    m.position.set(
      sp.x + (Math.random() - 0.5) * sp.rx * 1.4,
      sp.x > -42 && sp.x < 0 && sp.z > -38 && sp.z < -8 ? 0.232 : 0.065,
      sp.z + (Math.random() - 0.5) * sp.rz * 1.4,
    );
    rippleGroup.add(m);
    ripples.push({ mesh: m, mat: rMat, phase: Math.random(), speed: 0.65 + Math.random() * 0.5 });
  }
  rippleGroup.visible = false;
  root.add(rippleGroup);

  let isRaining = false;
  root.add(mergeGroupByMaterial(staticBatch));

  // =========================================================================
  // 7. 碰撞推挤（ADR 0015）：路人对全部静态碰撞盒 + 行驶车辆随行盒做圆-盒最小穿透推挤
  // =========================================================================
  const PUSH_RADIUS = 0.32;
  const PUSH_SLIDE_SPEED = 1.8;
  const buildPushSet = (list: DioramaCollider[]) => {
    const aabb = new Float32Array(list.length * 4);
    list.forEach((c, i) => {
      const b = dioramaColliderAabb(c);
      aabb.set([b.minX, b.maxX, b.minZ, b.maxZ], i * 4);
    });
    return { list, aabb };
  };
  // 挡路盒（建筑/树/长椅/围网…）始终推挤；示意盒（石球/杆件/垃圾桶…）在被卡住时允许挤过去
  const BLOCK_SET = buildPushSet(DIORAMA_COLLIDERS.filter((c) => c.blocking && c.kind !== 'doorway'));
  const MINOR_SET = buildPushSet(DIORAMA_COLLIDERS.filter((c) => !c.blocking && c.kind !== 'doorway'));
  const vehicleBoxes = movingVehicles.map((mv) => mv.box);
  const pushOutOf = (set: { list: DioramaCollider[]; aabb: Float32Array }, px: number, pz: number) => {
    let x = px;
    let z = pz;
    let hit = false;
    for (let i = 0; i < set.list.length; i++) {
      const o = i * 4;
      if (
        x < set.aabb[o] - PUSH_RADIUS ||
        x > set.aabb[o + 1] + PUSH_RADIUS ||
        z < set.aabb[o + 2] - PUSH_RADIUS ||
        z > set.aabb[o + 3] + PUSH_RADIUS
      ) {
        continue;
      }
      const res = dioramaPushOutOfCollider(set.list[i], x, z, PUSH_RADIUS);
      if (res) {
        x = res.x;
        z = res.z;
        hit = true;
      }
    }
    return hit ? { x, z } : null;
  };
  const pushOut = (px: number, pz: number, squeeze: boolean): { x: number; z: number } | null => {
    let x = px;
    let z = pz;
    let hit = false;
    const a = pushOutOf(BLOCK_SET, x, z);
    if (a) {
      x = a.x;
      z = a.z;
      hit = true;
    }
    if (!squeeze) {
      const b = pushOutOf(MINOR_SET, x, z);
      if (b) {
        x = b.x;
        z = b.z;
        hit = true;
      }
    }
    for (const vb of vehicleBoxes) {
      const res = dioramaPushOutOfCollider(vb, x, z, PUSH_RADIUS);
      if (res) {
        x = res.x;
        z = res.z;
        hit = true;
      }
    }
    return hit ? { x, z } : null;
  };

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

  /** 按真实 3D 相机距离分层降级：>30m 关描边/弹簧骨；>115m 暂隐极小装饰路人（拉远俯瞰全城立省 600+ DC！） */
  const VRM_FULL_DIST = 30;
  const VRM_HIDE_DIST = 115;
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
    if (distSq > VRM_HIDE_DIST * VRM_HIDE_DIST) {
      vrm.root.visible = false;
      return true;
    }
    vrm.root.visible = true;
    vrm.setDetail(distSq > VRM_FULL_DIST * VRM_FULL_DIST ? 'lite' : 'full');
    vrm.update(dt, { moving, sprinting, seated: false, actionPose: null, moodCue: null, vehicle: null, armsUp });
    return true;
  };

  return {
    group: root,
    update: ({ elapsed, dt, focusX, focusZ, camX, camY, camZ, courtOccupied, courtLiveView, courtCheer = 0 }) => {
      const vrmRefX = camX ?? focusX;
      const vrmRefY = camY ?? 22;
      const vrmRefZ = camZ ?? focusZ;
      if (!vrmBusy && vrmPending.length > 0) upgradeNextCitizen();
      // 0. 夜晚点光源只保留离镜头焦点最近的 3 盏（数量恒定，避免着色器重编译；远处由灯下光斑承担）
      if (nightLightBase > 0.01) {
        for (let i = 0; i < nightPointLights.length; i++) {
          const p = nightPointLights[i].position;
          lightDist[i] = (p.x - focusX) ** 2 + (p.z - focusZ) ** 2;
          lightOrder[i] = i;
        }
        lightOrder.sort((a, b) => lightDist[a] - lightDist[b]);
        const cutoff =
          lightOrder.length > NIGHT_LIGHTS_ON ? Math.sqrt(lightDist[lightOrder[NIGHT_LIGHTS_ON]]) : Infinity;
        for (let k = 0; k < lightOrder.length; k++) {
          const pl = nightPointLights[lightOrder[k]];
          if (k < NIGHT_LIGHTS_ON) {
            const d = Math.sqrt(lightDist[lightOrder[k]]);
            pl.visible = true;
            // 接近第 4 盏的距离时淡出，换灯时不会跳变
            pl.intensity = nightLightBase * Math.min(1, Math.max(0, (cutoff - d) / 14));
          } else {
            pl.visible = false;
          }
        }
      }
      // 1. Update 15s Fixed-Cycle Traffic Lights (12s Green + 3s Yellow per axis)
      const sig = getSignalStates(elapsed);
      const lensGlow = 2.6;
      matNsRed.emissiveIntensity = sig.ns === 'red' ? lensGlow : 0.0;
      matNsYel.emissiveIntensity = sig.ns === 'yellow' ? lensGlow : 0.0;
      matNsGrn.emissiveIntensity = sig.ns === 'green' ? lensGlow : 0.0;
      matEwRed.emissiveIntensity = sig.ew === 'red' ? lensGlow : 0.0;
      matEwYel.emissiveIntensity = sig.ew === 'yellow' ? lensGlow : 0.0;
      matEwGrn.emissiveIntensity = sig.ew === 'green' ? lensGlow : 0.0;

      // 2. Ordered Traffic & Queue-Following AI + EV Bus 3s Bus-Stop Halts
      const LOOP_SPAN = 288; // [-144 .. +144]
      for (const mv of movingVehicles) {
        let targetSpeed = mv.maxSpeed;
        const axisLight = mv.axis === 'x' ? sig.ew : sig.ns;

        // (a) Check approaching intersection stop lines (±52) when signal is Red or Yellow
        if (axisLight !== 'green') {
          for (const ic of ROAD_CENTERS) {
            const stopLine = ic - mv.dir * (10.8 + mv.length * 0.5);
            const distToStop = (stopLine - mv.pos) * mv.dir;
            if (distToStop >= -0.3 && distToStop < 18.0) {
              const allowed = Math.max(0, (distToStop - 0.35) * 0.85);
              targetSpeed = Math.min(targetSpeed, allowed);
            }
          }
        }

        // (b) Check headway distance to vehicle ahead in exact same lane (wrap-aware!)
        for (const other of movingVehicles) {
          if (other === mv) continue;
          if (other.axis !== mv.axis || other.roadCenter !== mv.roadCenter || other.dir !== mv.dir) continue;
          let gap = (other.pos - mv.pos) * mv.dir;
          if (gap < 0) gap += LOOP_SPAN;
          const minCenterDist = (mv.length + other.length) * 0.5 + 3.2;
          if (gap < minCenterDist + 14.0) {
            const safeSpeed = Math.max(0, (gap - minCenterDist) * 0.9);
            targetSpeed = Math.min(targetSpeed, safeSpeed);
          }
        }

        // (c) EV Bus 3-second stop at Glass Bus Shelters
        if (mv.isBus) {
          if (mv.busCooldown > 0) mv.busCooldown -= dt;
          if (mv.busDwellTimer > 0) {
            mv.busDwellTimer -= dt;
            targetSpeed = 0;
          } else if (mv.busCooldown <= 0) {
            for (const bs of BUS_STOP_ANCHORS) {
              if (bs.axis === mv.axis && bs.roadCenter === mv.roadCenter && bs.dir === mv.dir) {
                const dStop = (bs.pos - mv.pos) * mv.dir;
                if (dStop >= -0.6 && dStop < 9.0) {
                  if (dStop < 0.7) {
                    mv.busDwellTimer = 3.0;
                    mv.busCooldown = 14.0;
                    targetSpeed = 0;
                  } else {
                    targetSpeed = Math.min(targetSpeed, dStop * 1.15);
                  }
                }
              }
            }
          }
        }

        // Smooth acceleration & braking
        const accel = targetSpeed < mv.curSpeed ? 14.0 : 5.5;
        mv.curSpeed += (targetSpeed - mv.curSpeed) * Math.min(1, dt * accel);
        if (mv.curSpeed < 0.04) mv.curSpeed = 0;

        mv.pos += mv.dir * mv.curSpeed * dt;
        if (mv.pos > 144) mv.pos -= LOOP_SPAN;
        if (mv.pos < -144) mv.pos += LOOP_SPAN;
        if (mv.axis === 'x') {
          mv.group.position.set(mv.pos, 0.04, mv.roadCenter + mv.laneOffset);
          mv.box.x = mv.pos;
          mv.box.z = mv.roadCenter + mv.laneOffset;
          mv.box.w = mv.length;
          mv.box.d = mv.width;
        } else {
          mv.group.position.set(mv.roadCenter + mv.laneOffset, 0.04, mv.pos);
          mv.box.x = mv.roadCenter + mv.laneOffset;
          mv.box.z = mv.pos;
          mv.box.w = mv.width;
          mv.box.d = mv.length;
        }
        if (mv.debugLine) {
          mv.debugLine.position.set(mv.box.x, mv.box.h / 2, mv.box.z);
          mv.debugLine.scale.set(mv.box.w, mv.box.h, mv.box.d);
        }
      }

      // 3. Ambient Crowd Tide (Dynamic Passerby Pool + >=3 Live Basketball Pickup + Random Joggers!)
      crowdWaveTimer -= dt;
      if (crowdWaveTimer <= 0) {
        crowdWaveTimer = 45 + Math.random() * 90;
        crowdWaveTarget = 0.15 + Math.random() * 0.85;
      }
      crowdWaveCurrent += (crowdWaveTarget - crowdWaveCurrent) * Math.min(1, dt * 0.08);
      const desiredPassers = computeDesiredPasserbyCount();
      let activePassers = 0;
      const activeBallers: WalkingCitizen[] = [];
      for (const c of citizens) {
        if (c.role === 'passerby' && c.active) activePassers++;
        if (c.role === 'basketball' && c.active) activeBallers.push(c);
      }

      // Live Basketball Flight & Dribble Physics (yields cleanly to sideline when a real player uses the court!)
      bballMesh.visible = !courtOccupied && activeBallers.length >= 3;
      if (!courtOccupied && activeBallers.length >= 3) {
        const holder = activeBallers[ballHolderIdx % activeBallers.length];
        if (ballMode === 'dribble') {
          ballTimer -= dt;
          const bx = holder.group.position.x + Math.sin(holder.group.rotation.y) * 0.36;
          const bz = holder.group.position.z + Math.cos(holder.group.rotation.y) * 0.36;
          const bounce = Math.abs(Math.sin(elapsed * 8.5));
          bballMesh.position.set(bx, GY + 0.18 + bounce * 0.85, bz);
          if (ballTimer <= 0) {
            ballFrom.copy(bballMesh.position);
            ballFlightT = 0;
            if (Math.random() < 0.42) {
              // Jump shot toward nearest hoop!
              ballMode = 'shoot';
              ballFlightDur = 0.95;
              const hoop = holder.group.position.x < -21 ? HOOP_WEST : HOOP_EAST;
              ballTo.copy(hoop);
              holder.jumpT = 0.45;
              ballNextHolder = (ballHolderIdx + 1) % activeBallers.length;
            } else {
              // Crisp chest pass to a random teammate!
              ballMode = 'pass';
              ballFlightDur = 0.55;
              ballNextHolder = (ballHolderIdx + 1 + Math.floor(Math.random() * (activeBallers.length - 1))) % activeBallers.length;
              const target = activeBallers[ballNextHolder];
              ballTo.set(target.group.position.x, GY + 1.15, target.group.position.z);
            }
          }
        } else {
          ballFlightT += dt / ballFlightDur;
          const u = Math.min(1, ballFlightT);
          const arcH = ballMode === 'shoot' ? 2.4 : 0.85;
          bballMesh.position.lerpVectors(ballFrom, ballTo, u);
          bballMesh.position.y += Math.sin(u * Math.PI) * arcH;
          if (u >= 1) {
            ballHolderIdx = ballNextHolder;
            ballMode = 'dribble';
            ballTimer = 1.6 + Math.random() * 2.2;
          }
        }
      }

      let ballerSlotIdx = 0;
      for (const c of citizens) {
        if (c.role === 'basketball') {
          // Rotate optional 4th/5th players occasionally while keeping >= 3 ALWAYS playing!
          if (!c.alwaysActive) {
            c.cooldown -= dt;
            if (c.cooldown <= 0) {
              c.active = !c.active;
              c.group.visible = c.active;
              c.cooldown = 35 + Math.random() * 65;
            }
          }
          if (!c.active) continue;
          const myBallerSlot = ballerSlotIdx++;
          if (courtOccupied) {
            if (courtLiveView) {
              // Line up along north outer apron outside the white court sideline facing south
              c.courtTargetX = -15.4 + myBallerSlot * 2.45;
              c.courtTargetZ = -33.75;
              if (courtCheer > 0.2 && c.jumpT <= 0 && Math.random() < 0.25) {
                c.jumpT = 0.45;
              }
            } else {
              // Step cleanly to the south sideline and watch the player's game
              c.courtTargetX = -29 + myBallerSlot * 4.2;
              c.courtTargetZ = -6.8;
            }
          } else {
            c.courtRetargetIn -= dt;
            if (c.courtRetargetIn <= 0) {
              c.courtTargetX = -33.5 + Math.random() * 25.0;
              c.courtTargetZ = -32.0 + Math.random() * 20.0;
              c.courtRetargetIn = 1.6 + Math.random() * 2.4;
            }
          }
          const dx = c.courtTargetX - c.group.position.x;
          const dz = c.courtTargetZ - c.group.position.z;
          const dist = Math.hypot(dx, dz);
          const running = dist > 0.35;
          if (running) {
            const step = Math.min(dist, c.speed * dt);
            c.group.position.x += (dx / dist) * step;
            c.group.position.z += (dz / dist) * step;
            c.group.rotation.y = Math.atan2(dx, dz);
          } else if (courtOccupied) {
            c.group.rotation.y = courtLiveView ? 0 : Math.PI;
          } else {
            // Face the basketball!
            c.group.rotation.y = Math.atan2(
              bballMesh.position.x - c.group.position.x,
              bballMesh.position.z - c.group.position.z,
            );
          }
          // 球员只在场内跑动，直接对当前位置做推挤（场边长椅、篮球架、围网）
          const pushedBall = pushOut(c.group.position.x, c.group.position.z, false);
          if (pushedBall) {
            c.group.position.x = pushedBall.x;
            c.group.position.z = pushedBall.z;
          }
          const jumping = c.jumpT > 0;
          if (jumping) {
            c.jumpT = Math.max(0, c.jumpT - dt);
            c.group.position.y = c.baseY + Math.sin((c.jumpT / 0.45) * Math.PI) * 0.58;
          } else {
            c.group.position.y = c.baseY;
          }

          const cheering = Boolean(courtLiveView && courtCheer > 0.15);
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

        if (c.role === 'jogger') {
          if (!c.alwaysActive) {
            c.cooldown -= dt;
            if (c.cooldown <= 0) {
              c.active = !c.active;
              c.group.visible = c.active;
              c.cooldown = 40 + Math.random() * 80;
            }
          }
          if (!c.active) continue;
        }

        if (c.role === 'passerby') {
          if (!c.active) {
            c.cooldown -= dt;
            if (c.cooldown <= 0 && activePassers < desiredPassers) {
              // 60% 优先派往边角/外环/木栈桥/烟火巷，保持社区四周热闹
              const pickEdge = Math.random() < 0.6;
              c.waypoints = pickEdge
                ? PASSERBY_ROUTES[EDGE_ROUTE_START + Math.floor(Math.random() * EDGE_ROUTE_COUNT)]
                : PASSERBY_ROUTES[Math.floor(Math.random() * EDGE_ROUTE_START)];
              c.segIdx = 0;
              c.t = 0;
              c.offX = 0;
              c.offZ = 0;
              c.active = true;
              c.group.visible = true;
              activePassers++;
            } else {
              continue;
            }
          }
        }

        const curA = c.waypoints[c.segIdx];
        const curB = c.waypoints[(c.segIdx + 1) % c.waypoints.length];
        const segDx = curB[0] - curA[0];
        const segDz = curB[1] - curA[1];
        const segLen = Math.max(0.5, Math.hypot(segDx, segDz));
        const px = curA[0] + segDx * c.t;
        const pz = curA[1] + segDz * c.t;

        // Check if passerby is right at a road curb about to enter a crosswalk on a Red pedestrian signal
        let waitingAtSignal = false;
        if (c.role === 'passerby') {
          const movingAlongX = Math.abs(segDx) > Math.abs(segDz);
          const dirSign = movingAlongX ? Math.sign(segDx) : Math.sign(segDz);
          const coord = movingAlongX ? px : pz;
          const pedGreen = movingAlongX ? sig.ew === 'green' : sig.ns === 'green';
          if (!pedGreen) {
            for (const rc of ROAD_CENTERS) {
              const curb = rc - dirSign * 6.9;
              const distToCurb = (curb - coord) * dirSign;
              if (distToCurb >= -0.25 && distToCurb <= 1.25) {
                waitingAtSignal = true;
                break;
              }
            }
          }
        }

        const tBefore = c.t;
        let segSwitched = false;
        if (!waitingAtSignal) {
          const moveSpeed = c.role === 'jogger' && isRaining ? c.speed * 0.58 : c.speed;
          c.t += (moveSpeed * dt) / segLen;
          if (c.t >= 1) {
            c.t -= 1;
            segSwitched = true;
            if (c.role === 'passerby' && c.segIdx + 1 >= c.waypoints.length - 1) {
              // Exited block perimeter — leave cleanly and return later today!
              c.active = false;
              c.group.visible = false;
              c.cooldown = 18 + Math.random() * 68;
              activePassers = Math.max(0, activePassers - 1);
              continue;
            }
            c.segIdx = (c.segIdx + 1) % c.waypoints.length;
          }
        }

        const nA = c.waypoints[c.segIdx];
        const nB = c.waypoints[(c.segIdx + 1) % c.waypoints.length];
        const nLen = Math.max(0.5, Math.hypot(nB[0] - nA[0], nB[1] - nA[1]));
        const dirX = (nB[0] - nA[0]) / nLen;
        const dirZ = (nB[1] - nA[1]) / nLen;
        let nx = nA[0] + (nB[0] - nA[0]) * c.t;
        let nz = nA[1] + (nB[1] - nA[1]) * c.t;

        // 圆-盒推挤：路线位置 + 持久侧向偏移；迎面被顶住时路线原地等一下，人侧滑绕开树干/长椅
        const squeeze = c.stuckT > 2.5;
        let wantX = nx + c.offX;
        let wantZ = nz + c.offZ;
        let pushed = pushOut(wantX, wantZ, squeeze);
        if (pushed && (pushed.x - wantX) * dirX + (pushed.z - wantZ) * dirZ < -1e-4) {
          if (!segSwitched) c.t = tBefore;
          nx = nA[0] + (nB[0] - nA[0]) * c.t;
          nz = nA[1] + (nB[1] - nA[1]) * c.t;
          c.stuckT += dt;
          // 同一处被顶超过 1.5s 说明这一侧是死路（石球+信号灯柱窄缝），换另一侧
          c.blockT += dt;
          if (c.blockT > 1.5) {
            c.slide = -c.slide;
            c.blockT = 0;
          }
          c.offX += -dirZ * c.slide * PUSH_SLIDE_SPEED * dt;
          c.offZ += dirX * c.slide * PUSH_SLIDE_SPEED * dt;
          wantX = nx + c.offX;
          wantZ = nz + c.offZ;
          pushed = pushOut(wantX, wantZ, squeeze) ?? { x: wantX, z: wantZ };
        } else {
          c.blockT = 0;
          c.stuckT = Math.max(0, c.stuckT - dt);
        }
        if (pushed) {
          c.offX = pushed.x - nx;
          c.offZ = pushed.z - nz;
        } else {
          // 无阻挡时缓慢回到路线，避免侧移后一路偏下去
          const decay = 1 - Math.min(1, 0.5 * dt);
          c.offX *= decay;
          c.offZ *= decay;
        }
        const fx = nx + c.offX;
        const fz = nz + c.offZ;
        const fy = c.role === 'passerby' ? getDioramaGroundY(fx, fz) : c.baseY;
        c.group.position.set(fx, fy, fz);
        c.group.rotation.y = Math.atan2(nB[0] - nA[0], nB[1] - nA[1]);

        const sprinting = c.speed > 2.2;
        if (poseVrm(c, dt, vrmRefX, vrmRefY, vrmRefZ, !waitingAtSignal, sprinting)) continue;

        if (waitingAtSignal) {
          c.leftLeg.rotation.x *= 0.85;
          c.rightLeg.rotation.x *= 0.85;
          c.leftArm.rotation.x *= 0.85;
          c.rightArm.rotation.x = isRaining ? -0.42 : c.rightArm.rotation.x * 0.85;
        } else {
          const freq = c.speed > 2.2 ? 9.5 : 6.4;
          const swing = Math.sin(elapsed * freq + c.phase) * (c.speed > 2.2 ? 0.72 : 0.52);
          c.leftLeg.rotation.x = swing;
          c.rightLeg.rotation.x = -swing;
          c.leftArm.rotation.x = -swing * 0.75;
          c.rightArm.rotation.x = isRaining ? -0.42 : swing * 0.75;
        }
      }

      if (isRaining) {
        const attr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        for (let i = 0; i < rainCount; i++) {
          const s = rainSeeds[i];
          s.y -= s.speed * dt;
          s.x -= s.speed * 0.16 * dt;
          if (s.y < 0) {
            s.y = 54 + Math.random() * 6;
            s.x = (Math.random() - 0.5) * 304;
          }
          const o = i * 6;
          arr[o] = s.x;
          arr[o + 1] = s.y;
          arr[o + 2] = s.z;
          arr[o + 3] = s.x + 0.5;
          arr[o + 4] = s.y + 2.4;
          arr[o + 5] = s.z;
        }
        attr.needsUpdate = true;
        for (const r of ripples) {
          r.phase = (r.phase + dt * r.speed) % 1;
          const sc = 0.5 + r.phase * 4.4;
          r.mesh.scale.set(sc, 1, sc);
          r.mat.opacity = (1 - r.phase) * 0.56;
        }
      }

      // 探照灯：倾斜角小幅呼吸 + 水平大幅扫动
      for (const b of beams) {
        const sway = Math.sin(elapsed * b.speed + b.phase);
        const sweep = Math.cos(elapsed * b.speed * 0.63 + b.phase * 1.7);
        b.pivot.rotation.set(0.44 + sway * 0.15, b.yaw0 + sweep * 0.9, 0);
      }
    },
    applyAtmosphere: (preset: DioramaLightingPreset, weather: DioramaWeather) => {
      isRaining = weather === 'rain';
      rainLines.visible = isRaining;
      rippleGroup.visible = isRaining;
      for (const c of citizens) c.umbrella.visible = isRaining;

      lampBulbMat.emissiveIntensity = preset.lampGlow * 3.6;
      festiveLampMat.emissiveIntensity = preset.lampGlow * 3.2;
      lampPoolMat.opacity = Math.min(0.92, preset.lampGlow * 0.78);
      headLightMat.emissiveIntensity = 0.2 + preset.lampGlow * 2.5;
      tailLightMat.emissiveIntensity = 0.25 + preset.lampGlow * 2.3;
      carGlassMat.envMapIntensity = preset.glassEnvIntensity;
      nightLightBase = preset.lampGlow * 32;
      for (const pl of nightPointLights) {
        pl.intensity = nightLightBase;
        pl.visible = nightLightBase > 0.01;
      }

      const beamOn = preset.lampGlow > 0.25 && !isRaining;
      beamMat.opacity = beamOn ? Math.min(0.15, preset.lampGlow * 0.11) : 0;
      beamLensMat.opacity = beamOn ? Math.min(0.65, preset.lampGlow * 0.45) : 0;
      for (const b of beams) b.pivot.visible = beamOn;
    },
    setDynamicActorsVisible: (visible: boolean) => {
      for (const v of movingVehicles) v.group.visible = visible;
      for (const c of citizens) c.group.visible = visible ? c.active : false;
      bballMesh.visible = visible;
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
