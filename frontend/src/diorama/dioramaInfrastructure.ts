import * as THREE from 'three';
import { DIORAMA_COURT, DIORAMA_PARK, dioramaColliderAabb, dioramaCollidersOfKind } from '@aitown/shared';
import {
  DIORAMA_COLORS,
  type DioramaLightingPreset,
  type DioramaTextureSet,
  type DioramaWeather,
  createBranchedTrunkGeometry,
  createLeafFoliageTexture,
  createOrganicCanopyGeometry,
  createSignTexture,
  disposeThreeGroup,
  mergeGroupByMaterial,
} from './dioramaPalette';

export interface InfrastructureHandle {
  group: THREE.Group;
  puddleSpots: Array<{ x: number; z: number; rx: number; rz: number }>;
  courtLampPositions: Array<[number, number, number]>;
  setEastHoopVisible: (visible: boolean) => void;
  update: (elapsed: number, dt: number) => void;
  applyAtmosphere: (preset: DioramaLightingPreset, weather: DioramaWeather) => void;
  dispose: () => void;
}

const PLINTH_SIZE = 300; // [-150 .. +150]
export const SIDEWALK_Y = 0.16;

// Main 2x2 cross-avenue centerlines: x = -52, +52 and z = -52, +52 (width = 12m, asphalt spans ±6m)
export const ROAD_CENTERS = [-52, 52] as const;

const BLOCK_RANGES: ReadonlyArray<readonly [number, number]> = [
  [-149.5, -58.2],
  [-45.8, 45.8],
  [58.2, 149.5],
];

const ALLEYS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-104, 13, 91, 3.8], // B4 alley separating Market/Barber from Hardware/Lottery/Pawnshop
  [104, -3, 91, 3.8], // B6 food-street alley between Hotpot/Ranmian/Qiaojiao and Snacks/Supermarket
  [0, 1.5, 91, 3.6], // B5 central promenade between Court/Cafe and Park/24H Store
  [-105, 104, 3.6, 91], // B7 alley between Tutoring/Print and Stepped Apt
  [118, -104, 3.6, 91], // B3 cultural walk between Concert Hall and Teahouse
];

const BUILDING_INTERIOR_AABBS = dioramaCollidersOfKind('building').map(dioramaColliderAabb);

/** 沙盘各区域实际可行走表面顶面高度（米），与下方建模几何一一对应 */
export function getDioramaGroundY(x: number, z: number): number {
  // B9 滨水木栈桥观景台 (0.76) 与主栈桥 (0.73)
  if (Math.abs(x - 94) <= 4.0 && Math.abs(z - 110) <= 3.8) return 0.76;
  if (x >= 70 && x <= 112 && Math.abs(z - 110) <= 1.6) return 0.73;

  // B5 口袋公园十字步道 (0.55) 与草坪 (0.50)
  const pkDx = Math.abs(x - DIORAMA_PARK.cx);
  const pkDz = Math.abs(z - DIORAMA_PARK.cz);
  if (pkDx <= DIORAMA_PARK.w / 2 && pkDz <= DIORAMA_PARK.d / 2) {
    if (
      (pkDx <= (DIORAMA_PARK.w - 1.2) / 2 && pkDz <= 1.8) ||
      (pkDx <= 1.8 && pkDz <= (DIORAMA_PARK.d - 1.2) / 2)
    ) {
      return 0.55;
    }
    return 0.5;
  }

  // B9 滨水慢跑公园红色塑胶跑道 (0.53) 与草坪 (0.48)
  const wpDx = Math.abs(x - 104);
  const wpDz = Math.abs(z - 104);
  if (wpDx <= 41 && wpDz <= 41) {
    if (
      (wpDx <= 37 && Math.abs(wpDz - 35.5) <= 1.6) ||
      (wpDz <= 37 && Math.abs(wpDx - 35.5) <= 1.6)
    ) {
      return 0.53;
    }
    return 0.48;
  }

  // 掏空商铺 1F 室内地板 (SIDEWALK_Y + 0.14 = 0.30)
  for (const b of BUILDING_INTERIOR_AABBS) {
    if (x >= b.minX + 0.2 && x <= b.maxX - 0.2 && z >= b.minZ + 0.2 && z <= b.maxZ - 0.2) {
      return SIDEWALK_Y + 0.14;
    }
  }

  // B5 街角篮球场 (0.21)
  if (
    Math.abs(x - DIORAMA_COURT.cx) <= DIORAMA_COURT.w / 2 &&
    Math.abs(z - DIORAMA_COURT.cz) <= DIORAMA_COURT.d / 2
  ) {
    return 0.21;
  }

  // 判断是否在 9 大街区地台内（否则在主干道柏油/斑马线上: 0.06）
  const rx = BLOCK_RANGES.find(([a, b]) => x >= a && x <= b);
  const rz = BLOCK_RANGES.find(([a, b]) => z >= a && z <= b);
  if (!rx || !rz) return 0.06;

  // 街区内小巷 (0.183) 与临街 3.2m 人行道带 (0.18~0.193)
  for (const [ax, az, aw, ad] of ALLEYS) {
    if (Math.abs(x - ax) <= aw / 2 && Math.abs(z - az) <= ad / 2) return 0.185;
  }
  if (
    (rx[0] > -140 && x - rx[0] <= 3.2) ||
    (rx[1] < 140 && rx[1] - x <= 3.2) ||
    (rz[0] > -140 && z - rz[0] <= 3.2) ||
    (rz[1] < 140 && rz[1] - z <= 3.2)
  ) {
    return 0.185;
  }

  return SIDEWALK_Y;
}

function createBasketballCourtTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 680;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = DIORAMA_COLORS.courtApron;
  ctx.fillRect(0, 0, w, h);

  const padX = 48;
  const padY = 44;
  const cw = w - padX * 2;
  const ch = h - padY * 2;
  ctx.fillStyle = DIORAMA_COLORS.courtBlue;
  ctx.fillRect(padX, padY, cw, ch);

  let seed = 777;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) | 0;
    return ((seed >>> 0) % 10000) / 10000;
  };
  for (let i = 0; i < 4200; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.032)' : 'rgba(18,28,42,0.04)';
    ctx.fillRect(padX + rand() * cw, padY + rand() * ch, 2.5, 2.5);
  }

  // Real-scale FIBA markings aligned to the 3D hoop center (HERO_RIM_X = -6.22m on 36m x 24m slab)
  const pxPerMX = w / DIORAMA_COURT.w;
  const pxPerMZ = h / DIORAMA_COURT.d;
  const hoopInset = 1.03 * pxPerMX; // aligns hoopX directly underneath 3D east hoop
  const keyW = hoopInset + 4.18 * pxPerMX; // free-throw line exactly 4.18m from hoop center
  const keyH = 4.66 * pxPerMZ;
  const keyY = padY + (ch - keyH) / 2;
  ctx.fillStyle = DIORAMA_COLORS.courtTerracotta;
  ctx.fillRect(padX, keyY, keyW, keyH);
  ctx.fillRect(padX + cw - keyW, keyY, keyW, keyH);

  const cx = w / 2;
  const cy = h / 2;
  const centerR = 2.1 * pxPerMZ;
  ctx.beginPath();
  ctx.arc(cx, cy, centerR, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = DIORAMA_COLORS.courtLine;
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.strokeRect(padX, padY, cw, ch);
  ctx.beginPath();
  ctx.moveTo(cx, padY);
  ctx.lineTo(cx, padY + ch);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, centerR, 0, Math.PI * 2);
  ctx.stroke();

  // Symmetric FIBA-scale keys, free-throw circles, restricted arcs & 3-point arc (5.80m radius / 5.15m corner)
  const ftR = keyH / 2;
  const threeR = 5.8 * pxPerMX;
  const threeDy = 5.15 * pxPerMZ;
  const threeDx = Math.sqrt(threeR * threeR - threeDy * threeDy);
  const threeAlpha = Math.asin(threeDy / threeR);
  const raR = 1.25 * pxPerMZ;

  for (const side of [-1, 1] as const) {
    const isLeft = side === -1;
    const baseX = isLeft ? padX : padX + cw;
    const keyEdgeX = isLeft ? padX + keyW : padX + cw - keyW;
    const hoopX = baseX - side * hoopInset;

    // Painted key rectangle
    ctx.strokeRect(isLeft ? padX : padX + cw - keyW, keyY, keyW, keyH);

    // Free-throw circle: solid outer half + dashed inner half inside key
    ctx.beginPath();
    ctx.arc(keyEdgeX, cy, ftR, isLeft ? -Math.PI / 2 : Math.PI / 2, isLeft ? Math.PI / 2 : Math.PI * 1.5);
    ctx.stroke();
    ctx.save();
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.arc(keyEdgeX, cy, ftR, isLeft ? Math.PI / 2 : -Math.PI / 2, isLeft ? Math.PI * 1.5 : Math.PI / 2);
    ctx.stroke();
    ctx.restore();

    // Restricted-area semicircle under the basket
    ctx.beginPath();
    ctx.arc(hoopX, cy, raR, isLeft ? -Math.PI / 2 : Math.PI / 2, isLeft ? Math.PI / 2 : Math.PI * 1.5);
    ctx.stroke();

    // Seamless 3-point line: top corner -> tangent arc -> bottom corner (exact trig match)
    ctx.beginPath();
    ctx.moveTo(baseX, cy - threeDy);
    ctx.lineTo(hoopX - side * threeDx, cy - threeDy);
    if (isLeft) {
      ctx.arc(hoopX, cy, threeR, -threeAlpha, threeAlpha, false);
    } else {
      ctx.arc(hoopX, cy, threeR, Math.PI + threeAlpha, Math.PI - threeAlpha, true);
    }
    ctx.lineTo(baseX, cy + threeDy);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function buildCityInfrastructure(textures: DioramaTextureSet): InfrastructureHandle {
  const root = new THREE.Group();
  root.name = 'CityInfrastructure300m';
  const staticRaw = new THREE.Group();

  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  // Shared materials
  const plinthRimMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.plinthRim, map: textures.stucco, roughness: 0.86 }));
  const plinthTopMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.plinthRockTop, map: textures.stucco, roughness: 0.92 }));
  const plinthBotMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.plinthRockBottom, roughness: 0.95 }));
  const plinthBaseMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.plinthBase, roughness: 0.92 }));
  const sidewalkMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.sidewalkStone, map: textures.sidewalk, roughness: 0.86 }));
  const walkwayMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.sidewalkWalkway, map: textures.walkwaySlate, roughness: 0.82 }));
  const tactileMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.tactileYellow, roughness: 0.72 }));
  const curbMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.curbStone, map: textures.stucco, roughness: 0.84 }));
  const grateMat = trackMat(new THREE.MeshStandardMaterial({ color: '#39404a', roughness: 0.52, metalness: 0.62 }));
  const asphaltMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.asphalt, map: textures.asphalt, roughness: 0.82, metalness: 0.04 }));
  const alleyMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.alleyStone, map: textures.sidewalk, roughness: 0.86 }));
  const roadLineMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.roadLine, roughness: 0.75 }));
  const grassMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.parkGrass, map: textures.stucco, roughness: 0.92 }));
  const trackMatRed = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.trackRed, map: textures.stucco, roughness: 0.85 }));
  const hedgeMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.foliageDeep, roughness: 0.9, flatShading: true }));
  const parkPathMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.parkPath, map: textures.sidewalk, roughness: 0.84 }));
  const woodMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.woodBench, map: textures.wood, roughness: 0.8 }));
  const metalDarkMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.metalDark, roughness: 0.45, metalness: 0.55 }));
  const orangeRimMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e0572b', roughness: 0.42, metalness: 0.25 }));
  const whiteMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f2eee6', roughness: 0.72 }));
  const sportsWallMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e6dfd1', map: textures.stucco, roughness: 0.84 }));
  const sportsRoofMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4c6d85', roughness: 0.58, metalness: 0.22 }));
  const glassHallMat = trackMat(new THREE.MeshPhysicalMaterial({ color: '#2e587a', emissive: '#ffcf7d', emissiveIntensity: 0.2, roughness: 0.06, metalness: 0.16, clearcoat: 1.0, clearcoatRoughness: 0.03, reflectivity: 1.0, envMapIntensity: 2.3 }));
  const pondWaterMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.pondWater, roughness: 0.08, metalness: 0.52 }));
  const bulbMat = trackMat(new THREE.MeshStandardMaterial({ color: '#fff4da', emissive: '#ffc266', emissiveIntensity: 0.0, roughness: 0.25 }));

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    cast = true,
    recv = true,
    rotY = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rotY) m.rotation.y = rotY;
    m.castShadow = cast;
    m.receiveShadow = recv;
    staticRaw.add(m);
    return m;
  };

  // =========================================================================
  // 1. 332m × 332m ARCHITECTURAL PLINTH + OUTER RING BOULEVARD + GARDEN WALLS
  // =========================================================================
  // Inner 9 blocks stay strictly in [-150..+150]; outer perimeter ring boulevard
  // spans [±150..±162] (center ±156m), enclosed on all 4 sides by Sichuan red-brick
  // walls + tiered blooming flowerbeds at ±163.5m (zero map-edge void from any angle!).
  const OUTER_SIZE = PLINTH_SIZE + 32; // 332m ([-166..+166])
  const OUTER_HALF = OUTER_SIZE / 2; // 166m
  addBox(OUTER_SIZE, 0.5, OUTER_SIZE, 0, -0.25, 0, asphaltMat, false, true);
  // Crisp outer chamfer rim framing all 332m
  const rimT = 1.6;
  const rimH = 0.85;
  addBox(OUTER_SIZE + rimT * 2, rimH, rimT, 0, -0.15, -OUTER_HALF - rimT / 2, plinthRimMat, true, true);
  addBox(OUTER_SIZE + rimT * 2, rimH, rimT, 0, -0.15, OUTER_HALF + rimT / 2, plinthRimMat, true, true);
  addBox(rimT, rimH, OUTER_SIZE, -OUTER_HALF - rimT / 2, -0.15, 0, plinthRimMat, true, true);
  addBox(rimT, rimH, OUTER_SIZE, OUTER_HALF + rimT / 2, -0.15, 0, plinthRimMat, true, true);

  // Stratified dark architectural stone cut-section underneath
  addBox(OUTER_SIZE + 2.0, 5.5, OUTER_SIZE + 2.0, 0, -3.3, 0, plinthTopMat, false, true);
  addBox(OUTER_SIZE + 0.6, 4.5, OUTER_SIZE + 0.6, 0, -8.3, 0, plinthBotMat, false, false);
  addBox(OUTER_SIZE - 4.0, 1.8, OUTER_SIZE - 4.0, 0, -11.4, 0, plinthBaseMat, false, false);

  const plinthShadowMat = trackMat(
    new THREE.MeshBasicMaterial({ map: textures.plinthShadow, transparent: true, opacity: 0.68, depthWrite: false }),
  );
  const plinthShadow = new THREE.Mesh(new THREE.PlaneGeometry(430, 430), plinthShadowMat);
  plinthShadow.rotation.x = -Math.PI / 2;
  plinthShadow.position.y = -15.5;
  plinthShadow.userData.noMerge = true;
  root.add(plinthShadow);

  // Outer Perimeter Ring Boulevard (x = ±156, z = ±156, 12m asphalt + dashed center lines)
  const RING_C = 156;
  addBox(OUTER_SIZE - 6, 0.04, 12.4, 0, 0.02, -RING_C, asphaltMat, false, true);
  addBox(OUTER_SIZE - 6, 0.04, 12.4, 0, 0.02, RING_C, asphaltMat, false, true);
  addBox(12.4, 0.04, OUTER_SIZE - 6, -RING_C, 0.02, 0, asphaltMat, false, true);
  addBox(12.4, 0.04, OUTER_SIZE - 6, RING_C, 0.02, 0, asphaltMat, false, true);
  for (let p = -148; p <= 148; p += 7.5) {
    addBox(3.4, 0.015, 0.22, p, 0.045, -RING_C, roadLineMat, false, false);
    addBox(3.4, 0.015, 0.22, p, 0.045, RING_C, roadLineMat, false, false);
    addBox(0.22, 0.015, 3.4, -RING_C, 0.045, p, roadLineMat, false, false);
    addBox(0.22, 0.015, 3.4, RING_C, 0.045, p, roadLineMat, false, false);
  }

  // Sichuan Red-Brick Courtyard Wall + Tiered Blooming Flowerbeds around all 4 outer edges (±162.8..±165.4)
  const wallBrickMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#a84a38', map: textures.stucco, roughness: 0.86 }),
  );
  const wallStuccoMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#f1ebe0', map: textures.stucco, roughness: 0.84 }),
  );
  const wallTileMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#3b424c', roughness: 0.62, metalness: 0.18 }),
  );
  const flowerMats = [
    trackMat(new THREE.MeshStandardMaterial({ color: '#f43f5e', roughness: 0.72 })),
    trackMat(new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.72 })),
    trackMat(new THREE.MeshStandardMaterial({ color: '#ec4899', roughness: 0.72 })),
    trackMat(new THREE.MeshStandardMaterial({ color: '#a855f7', roughness: 0.72 })),
  ];
  const leafMaps = createLeafFoliageTexture();
  const shrubGeo = createOrganicCanopyGeometry(0.95, 2, 0.9);
  const flowerGeo = new THREE.IcosahedronGeometry(0.30, 1);
  const crownMainGeo = createOrganicCanopyGeometry(2.15, 2, 1.4);
  const crownSideGeo = createOrganicCanopyGeometry(1.55, 2, 3.1);
  const trunkGeo = createBranchedTrunkGeometry(0.20, 0.29, 3.55);
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#6b4c35', map: textures.stucco, roughness: 0.92 }));
  const leafLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#539e5d',
      map: leafMaps.map,
      bumpMap: leafMaps.bumpMap,
      bumpScale: 0.14,
      roughness: 0.84,
    }),
  );
  const leafGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#dcb044',
      map: leafMaps.map,
      bumpMap: leafMaps.bumpMap,
      bumpScale: 0.14,
      roughness: 0.84,
    }),
  );

  const buildGardenWallEdge = (axis: 'x' | 'z', sign: -1 | 1) => {
    const wallCoord = sign * 164.6;
    const bedCoord = sign * 162.85;
    const span = OUTER_SIZE - 1.6;
    if (axis === 'z') {
      // Raised stone flowerbed curb + soil + continuous hedge base + red-brick wall + grey tile coping
      addBox(span, 0.56, 2.2, 0, 0.28, bedCoord, curbMat, true, true);
      addBox(span - 1.0, 0.65, 1.5, 0, 0.72, bedCoord, hedgeMat, true, true);
      addBox(span, 2.85, 0.58, 0, 1.425, wallCoord, wallBrickMat, true, true);
      addBox(span + 0.3, 0.26, 0.96, 0, 2.94, wallCoord, wallTileMat, true, true);
      addBox(span, 0.42, 0.72, 0, 0.21, wallCoord, wallStuccoMat, false, true);
    } else {
      addBox(2.2, 0.56, span, bedCoord, 0.28, 0, curbMat, true, true);
      addBox(1.5, 0.65, span - 1.0, bedCoord, 0.72, 0, hedgeMat, true, true);
      addBox(0.58, 2.85, span, wallCoord, 1.425, 0, wallBrickMat, true, true);
      addBox(0.96, 0.26, span + 0.3, wallCoord, 2.94, 0, wallTileMat, true, true);
      addBox(0.72, 0.42, span, wallCoord, 0.21, 0, wallStuccoMat, false, true);
    }

    // Pilasters every 16m + sculpted blooming flower clusters + ginkgo/camphor shade trees behind wall
    for (let u = -160; u <= 160; u += 16) {
      const px = axis === 'z' ? u : wallCoord;
      const pz = axis === 'z' ? wallCoord : u;
      addBox(1.05, 3.35, 1.05, px, 1.675, pz, wallStuccoMat, true, true);
      addBox(1.32, 0.26, 1.32, px, 3.46, pz, wallTileMat, true, true);

      // Colorful sculpted shrubs & flowers every 8m along the flowerbed
      for (const du of [-4, 4]) {
        const fu = u + du;
        if (Math.abs(fu) > 161) continue;
        const bx = axis === 'z' ? fu : bedCoord;
        const bz = axis === 'z' ? bedCoord : fu;
        const bush = new THREE.Mesh(shrubGeo, (Math.abs(fu) % 16 === 4) ? leafLightMat : hedgeMat);
        bush.scale.set(1.25, 0.72, 1.25);
        bush.position.set(bx, 1.05, bz);
        staticRaw.add(bush);
        for (let k = -1; k <= 1; k++) {
          const fl = new THREE.Mesh(flowerGeo, flowerMats[Math.abs(Math.round(fu + k)) % flowerMats.length]);
          fl.position.set(
            bx + (axis === 'z' ? k * 0.72 : (k % 2) * 0.25),
            1.36 + (k === 0 ? 0.12 : 0),
            bz + (axis === 'z' ? (k % 2) * 0.25 : k * 0.72),
          );
          staticRaw.add(fl);
        }
      }

      // Tall lush multi-cluster courtyard trees every 32m rising gracefully above the red-brick wall!
      if (Math.abs(u) <= 144 && (u + 160) % 32 === 0) {
        const tx = axis === 'z' ? u : sign * 163.4;
        const tz = axis === 'z' ? sign * 163.4 : u;
        const mat = ((u + 160) / 32) % 3 === 0 ? leafGoldMat : leafLightMat;
        const trunk = new THREE.Mesh(trunkGeo, trunkMat);
        trunk.position.set(tx, 0.06, tz);
        trunk.rotation.y = (u * 0.13) % (Math.PI * 2);
        const c1 = new THREE.Mesh(crownMainGeo, mat);
        c1.scale.set(1.16, 0.95, 1.16);
        c1.position.set(tx, 5.0, tz);
        c1.rotation.y = u * 0.21;
        c1.castShadow = true;
        const c2 = new THREE.Mesh(crownSideGeo, mat);
        c2.position.set(tx + 1.25, 4.35, tz + 0.85);
        c2.rotation.y = u * 0.37;
        const c3 = new THREE.Mesh(crownSideGeo, mat);
        c3.position.set(tx - 1.15, 4.5, tz - 0.78);
        c3.rotation.y = u * 0.53;
        staticRaw.add(trunk, c1, c2, c3);
      }
    }
  };
  buildGardenWallEdge('z', -1);
  buildGardenWallEdge('z', 1);
  buildGardenWallEdge('x', -1);
  buildGardenWallEdge('x', 1);

  // =========================================================================
  // 2. 9 RAISED SIDEWALK BLOCKS (B1~B9) + CURBS + 2×2 AVENUES + ALLEYS
  // =========================================================================
  // 3 ranges along X and Z: [-149.5..-58.2], [-45.8..+45.8], [+58.2..+149.5]
  for (const [x0, x1] of BLOCK_RANGES) {
    for (const [z0, z1] of BLOCK_RANGES) {
      const w = x1 - x0;
      const d = z1 - z0;
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;
      // Raised inner plaza slab (y = 0.16 top)
      addBox(w, 0.16, d, cx, 0.08, cz, sidewalkMat, false, true);
      // Distinct 3.2m-wide cool-slate roadside sidewalk bands + continuous yellow tactile strip (盲道) + granite curb!
      const cw = 0.42;
      const walkW = 3.2;
      const tacW = 0.38;
      if (x0 > -140) {
        addBox(walkW, 0.03, d, x0 + walkW / 2, 0.165, cz, walkwayMat, false, true);
        addBox(tacW, 0.018, d - 1.2, x0 + 1.25, 0.184, cz, tactileMat, false, true);
        addBox(cw, 0.19, d, x0 + cw / 2, 0.095, cz, curbMat, true, true);
      }
      if (x1 < 140) {
        addBox(walkW, 0.03, d, x1 - walkW / 2, 0.165, cz, walkwayMat, false, true);
        addBox(tacW, 0.018, d - 1.2, x1 - 1.25, 0.184, cz, tactileMat, false, true);
        addBox(cw, 0.19, d, x1 - cw / 2, 0.095, cz, curbMat, true, true);
      }
      if (z0 > -140) {
        addBox(w, 0.03, walkW, cx, 0.165, z0 + walkW / 2, walkwayMat, false, true);
        addBox(w - 1.2, 0.018, tacW, cx, 0.184, z0 + 1.25, tactileMat, false, true);
        addBox(w, 0.19, cw, cx, 0.095, z0 + cw / 2, curbMat, true, true);
      }
      if (z1 < 140) {
        addBox(w, 0.03, walkW, cx, 0.165, z1 - walkW / 2, walkwayMat, false, true);
        addBox(w - 1.2, 0.018, tacW, cx, 0.184, z1 - 1.25, tactileMat, false, true);
        addBox(w, 0.19, cw, cx, 0.095, z1 - cw / 2, curbMat, true, true);
      }
    }
  }

  // Main 12m Asphalt Road Strips (4 strips spanning all the way into the outer perimeter ring!)
  for (const rc of ROAD_CENTERS) {
    addBox(OUTER_SIZE - 8, 0.04, 12.4, 0, 0.02, rc, asphaltMat, false, true);
    addBox(12.4, 0.04, OUTER_SIZE - 8, rc, 0.02, 0, asphaltMat, false, true);
  }

  // Intimate 4m Chengdu Lifestyle Alleys cutting through dense blocks
  for (const [ax, az, aw, ad] of ALLEYS) {
    addBox(aw, 0.03, ad, ax, 0.168, az, alleyMat, false, true);
  }

  // Road Markings: Dashed centerlines, 4×4 Zebra Crosswalks, Stop Lines & Manholes
  const isNearIntersection = (v: number) => Math.abs(v + 52) < 11.5 || Math.abs(v - 52) < 11.5;
  for (const rc of ROAD_CENTERS) {
    for (let d = -144; d <= 144; d += 7.5) {
      if (isNearIntersection(d)) continue;
      addBox(3.4, 0.02, 0.2, d, 0.05, rc, roadLineMat, false, true);
      addBox(0.2, 0.02, 3.4, rc, 0.05, d, roadLineMat, false, true);
    }
  }
  // 4 Major Intersections: (±52, ±52)
  for (const ix of ROAD_CENTERS) {
    for (const iz of ROAD_CENTERS) {
      for (let s = -4.6; s <= 4.6; s += 1.15) {
        addBox(2.8, 0.02, 0.52, ix - 8.2, 0.05, iz + s, roadLineMat, false, true);
        addBox(2.8, 0.02, 0.52, ix + 8.2, 0.05, iz + s, roadLineMat, false, true);
        addBox(0.52, 0.02, 2.8, ix + s, 0.05, iz - 8.2, roadLineMat, false, true);
        addBox(0.52, 0.02, 2.8, ix + s, 0.05, iz + 8.2, roadLineMat, false, true);
      }
      // Stop bars
      addBox(0.36, 0.02, 5.2, ix - 10.6, 0.05, iz + 2.9, roadLineMat, false, true);
      addBox(0.36, 0.02, 5.2, ix + 10.6, 0.05, iz - 2.9, roadLineMat, false, true);
      addBox(5.2, 0.02, 0.36, ix - 2.9, 0.05, iz - 10.6, roadLineMat, false, true);
      addBox(5.2, 0.02, 0.36, ix + 2.9, 0.05, iz + 10.6, roadLineMat, false, true);
    }
  }
  // Cast-iron round manhole covers (roads & sidewalks) + rectangular curbside rainwater grates (雨水篦子)
  const addManhole = (mx: number, my: number, mz: number) => {
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.035, 14), curbMat);
    rim.position.set(mx, my, mz);
    rim.receiveShadow = true;
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.045, 14), grateMat);
    lid.position.set(mx, my + 0.008, mz);
    lid.receiveShadow = true;
    staticRaw.add(rim, lid);
  };
  for (const [mx, mz] of [
    [-54.5, -18], [-49.5, 22], [49.5, -24], [54.5, 18],
    [-16, -49.5], [22, -54.5], [-22, 54.5], [18, 49.5],
    [-98, -49.5], [96, -54.5], [-92, 54.5], [98, 49.5],
    [-54.5, -102], [49.5, -96], [-49.5, 98], [54.5, 106],
  ]) {
    addManhole(mx, 0.044, mz);
  }
  // Sidewalk utility manholes + curbside stormwater drainage grates
  for (const rc of ROAD_CENTERS) {
    for (let d = -132; d <= 132; d += 28) {
      if (isNearIntersection(d)) continue;
      // Gutter grates along both sides of road
      addBox(0.82, 0.025, 0.46, d, 0.048, rc - 5.65, grateMat, false, true);
      addBox(0.82, 0.025, 0.46, d + 12, 0.048, rc + 5.65, grateMat, false, true);
      addBox(0.46, 0.025, 0.82, rc - 5.65, 0.048, d, grateMat, false, true);
      addBox(0.46, 0.025, 0.82, rc + 5.65, 0.048, d + 12, grateMat, false, true);
      if (Math.abs(d) % 56 < 28) {
        addManhole(d + 5, 0.178, rc - 7.8);
        addManhole(rc + 7.8, 0.178, d - 6);
      }
    }
  }

  // =========================================================================
  // 3. B5 HERO CORNER BASKETBALL COURT (x: -41..-3, z: -38..-7)
  // =========================================================================
  const { cx: courtCx, cz: courtCz, w: courtW, d: courtD } = DIORAMA_COURT;
  const courtTex = createBasketballCourtTexture();
  ownedTextures.push(courtTex);
  const courtMat = trackMat(new THREE.MeshStandardMaterial({ map: courtTex, roughness: 0.76, metalness: 0.04 }));
  const courtSlab = new THREE.Mesh(new THREE.BoxGeometry(courtW, 0.06, courtD), courtMat);
  courtSlab.position.set(courtCx, 0.18, courtCz);
  courtSlab.receiveShadow = true;
  courtSlab.userData.noMerge = true;
  root.add(courtSlab);

  const cX0 = courtCx - courtW / 2;
  const cX1 = courtCx + courtW / 2;
  const cZ0 = courtCz - courtD / 2;
  const cZ1 = courtCz + courtD / 2;
  addBox(courtW + 0.5, 0.14, 0.36, courtCx, 0.21, cZ0 - 0.15, curbMat);
  addBox(courtW + 0.5, 0.14, 0.36, courtCx, 0.21, cZ1 + 0.15, curbMat);
  addBox(0.36, 0.14, courtD, cX0 - 0.15, 0.21, courtCz, curbMat);
  addBox(0.36, 0.14, courtD, cX1 + 0.15, 0.21, courtCz, curbMat);

  // Full 3.4m Chain-Link Fence with clean corner entrances
  const fenceH = 3.4;
  const addFenceRun = (xA: number, zA: number, xB: number, zB: number) => {
    const dx = xB - xA;
    const dz = zB - zA;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const mx = (xA + xB) / 2;
    const mz = (zA + zB) / 2;
    const count = Math.max(2, Math.round(len / 3.8) + 1);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, fenceH, 8), metalDarkMat);
      post.position.set(xA + dx * t, 0.2 + fenceH / 2, zA + dz * t);
      post.castShadow = true;
      staticRaw.add(post);
    }
    for (const ry of [0.32, 1.9, fenceH + 0.18]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, len), metalDarkMat);
      rail.position.set(mx, ry, mz);
      rail.rotation.y = angle;
      rail.castShadow = true;
      staticRaw.add(rail);
    }
    const pTex = textures.chainLink.clone();
    pTex.needsUpdate = true;
    pTex.repeat.set(Math.max(1, Math.round(len * 1.3)), 4.6);
    ownedTextures.push(pTex);
    const pMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: pTex,
        transparent: true,
        opacity: 0.84,
        roughness: 0.55,
        metalness: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, fenceH - 0.14), pMat);
    panel.position.set(mx, 0.22 + fenceH / 2, mz);
    panel.rotation.y = angle + Math.PI / 2;
    panel.userData.noMerge = true;
    root.add(panel);
  };
  // 围网坐标来自 shared 碰撞清单
  for (const f of dioramaCollidersOfKind('fence')) {
    const hx = f.w / 2;
    const hz = f.d / 2;
    if (f.w > f.d) addFenceRun(f.x - hx, f.z, f.x + hx, f.z);
    else addFenceRun(f.x, f.z - hz, f.x, f.z + hz);
  }

  // Two Sculpted Basketball Hoops + Acrylic Backboards + Nets (avoid `transmission` — it doubles all opaque draw calls!)
  const acrylicMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#dcebf7', roughness: 0.08, metalness: 0.12, transparent: true, opacity: 0.48 }),
  );
  const netMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f5f2ea', roughness: 0.85, wireframe: true }));
  const hoopXs = dioramaCollidersOfKind('hoop').map((c) => c.x);
  // Keep east hoop in its own toggleable group so Live-World 3D Streetball can swap in the interactive hero hoop seamlessly
  const eastHoopRaw = new THREE.Group();
  const eastHoopGroup = new THREE.Group();
  eastHoopGroup.userData.noMerge = true;
  root.add(eastHoopGroup);
  for (const side of [-1, 1] as const) {
    const baseX = hoopXs[side === -1 ? 0 : 1];
    const dir = -side;
    const targetStatic = side === 1 ? eastHoopRaw : staticRaw;
    const targetRoot = side === 1 ? eastHoopGroup : root;
    const addHoopBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      targetStatic.add(m);
    };
    addHoopBox(0.58, 0.95, 0.58, baseX, 0.68, courtCz, metalDarkMat);
    addHoopBox(0.18, 3.7, 0.18, baseX, 2.05, courtCz, metalDarkMat);
    addHoopBox(1.5, 0.16, 0.16, baseX + dir * 0.75, 3.66, courtCz, metalDarkMat);
    const brace = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.08, 0.08), metalDarkMat);
    brace.position.set(baseX + dir * 0.48, 3.22, courtCz);
    brace.rotation.z = dir * 0.65;
    brace.castShadow = true;
    targetStatic.add(brace);

    const boardX = baseX + dir * 1.48;
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.18, 1.9), acrylicMat);
    board.position.set(boardX, 3.66, courtCz);
    board.castShadow = true;
    board.userData.noMerge = true;
    targetRoot.add(board);
    addHoopBox(0.08, 0.07, 1.94, boardX, 4.25, courtCz, whiteMat);
    addHoopBox(0.08, 0.07, 1.94, boardX, 3.07, courtCz, whiteMat);
    addHoopBox(0.08, 1.22, 0.07, boardX, 3.66, courtCz - 0.94, whiteMat);
    addHoopBox(0.08, 1.22, 0.07, boardX, 3.66, courtCz + 0.94, whiteMat);

    const rimX = boardX + dir * 0.36;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.025, 8, 18), orangeRimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(rimX, 3.26, courtCz);
    rim.castShadow = true;
    targetStatic.add(rim);
    const net = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.13, 0.44, 10, 3, true), netMat);
    net.position.set(rimX, 3.02, courtCz);
    net.userData.noMerge = true;
    targetRoot.add(net);
  }
  eastHoopGroup.add(mergeGroupByMaterial(eastHoopRaw));
  // Court benches
  for (const b of dioramaCollidersOfKind('courtBench')) {
    const bx = b.x;
    const bz = b.z;
    addBox(3.0, 0.09, 0.56, bx, 0.64, bz, woodMat);
    addBox(3.0, 0.08, 0.34, bx, 0.96, bz + 0.24, woodMat);
    addBox(0.1, 0.44, 0.48, bx - 1.25, 0.42, bz, metalDarkMat);
    addBox(0.1, 0.44, 0.48, bx + 1.25, 0.42, bz, metalDarkMat);
  }
  // (Basketball is dynamically dribbled/passed/shot by the pickup players in dioramaVehiclesAndPeople.ts)

  // Four corner court floodlamps
  const courtLampPositions: Array<[number, number, number]> = [];
  const courtBulbRaw = new THREE.Group();
  // 灯位来自 shared 清单；rot 按四角朝向（NW/NE/SW/SE）
  const COURT_LAMP_ROTS = [Math.PI * 0.25, -Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.75];
  dioramaCollidersOfKind('courtLamp').forEach((lamp, i) => {
    const lx = lamp.x;
    const lz = lamp.z;
    const rot = COURT_LAMP_ROTS[i];
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 6.4, 8), metalDarkMat);
    pole.position.set(lx, 3.4, lz);
    pole.castShadow = true;
    staticRaw.add(pole);
    addBox(0.68, 0.16, 0.34, lx, 6.62, lz, metalDarkMat, true, true, rot);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.26), bulbMat);
    bulb.position.set(lx, 6.52, lz);
    bulb.rotation.y = rot;
    courtBulbRaw.add(bulb);
    courtLampPositions.push([lx, 6.52, lz]);
  });
  root.add(mergeGroupByMaterial(courtBulbRaw));

  // =========================================================================
  // 4. B5 SUNKEN POCKET PARK & CIRCULAR FOUNTAIN POND (x: -41..12, z: 6..42)
  // =========================================================================
  const { cx: pkCx, cz: pkCz, w: pkW, d: pkD, pondR } = DIORAMA_PARK;
  addBox(pkW, 0.34, pkD, pkCx, 0.33, pkCz, grassMat, false, true);
  // Retaining stone walls with clean openings
  for (const wall of dioramaCollidersOfKind('parkWall')) {
    addBox(wall.w, 0.48, wall.d, wall.x, 0.4, wall.z, curbMat);
  }
  // Promenade paths
  addBox(pkW - 1.2, 0.06, 3.6, pkCx, 0.52, pkCz, parkPathMat, false, true);
  addBox(3.6, 0.06, pkD - 1.2, pkCx, 0.52, pkCz, parkPathMat, false, true);
  // Circular reflecting pool + tiered stone fountain + arched wooden bridge
  const pRing = new THREE.Mesh(new THREE.TorusGeometry(pondR, 0.36, 8, 28), curbMat);
  pRing.rotation.x = Math.PI / 2;
  pRing.position.set(pkCx, 0.68, pkCz);
  pRing.castShadow = true;
  pRing.receiveShadow = true;
  staticRaw.add(pRing);
  const pondDisc = new THREE.Mesh(new THREE.CylinderGeometry(pondR - 0.12, pondR - 0.12, 0.1, 28), pondWaterMat);
  pondDisc.position.set(pkCx, 0.57, pkCz);
  pondDisc.receiveShadow = true;
  pondDisc.userData.noMerge = true;
  root.add(pondDisc);
  const fBase = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.5, 0.5, 12), curbMat);
  fBase.position.set(pkCx, 0.82, pkCz);
  fBase.castShadow = true;
  staticRaw.add(fBase);
  const fStem = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.48, 1.1, 10), curbMat);
  fStem.position.set(pkCx, 1.45, pkCz);
  fStem.castShadow = true;
  staticRaw.add(fStem);
  const fBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.48, 0.32, 12), curbMat);
  fBowl.position.set(pkCx, 2.02, pkCz);
  fBowl.castShadow = true;
  staticRaw.add(fBowl);
  // Boxwood hedges & park benches
  for (const h of dioramaCollidersOfKind('hedge')) {
    addBox(h.w, 0.78, h.d, h.x, 0.88, h.z, hedgeMat);
  }
  for (const b of dioramaCollidersOfKind('parkBench')) {
    addBox(2.5, 0.09, 0.56, b.x, 0.92, b.z, woodMat);
    addBox(0.1, 0.38, 0.48, b.x - 1.0, 0.7, b.z, metalDarkMat);
    addBox(0.1, 0.38, 0.48, b.x + 1.0, 0.7, b.z, metalDarkMat);
  }

  // =========================================================================
  // 5. B9 WATERFRONT JOGGING PARK & COMMUNITY SPORTS HALL (SE: x 62..146, z 62..146)
  // =========================================================================
  const wpCx = 104.0;
  const wpCz = 104.0;
  addBox(82.0, 0.32, 82.0, wpCx, 0.32, wpCz, grassMat, false, true);
  // Red rubberized jogging track ring around the park!
  addBox(74.0, 0.06, 3.2, wpCx, 0.5, wpCz - 35.5, trackMatRed, false, true);
  addBox(74.0, 0.06, 3.2, wpCx, 0.5, wpCz + 35.5, trackMatRed, false, true);
  addBox(3.2, 0.06, 74.0, wpCx - 35.5, 0.5, wpCz, trackMatRed, false, true);
  addBox(3.2, 0.06, 74.0, wpCx + 35.5, 0.5, wpCz, trackMatRed, false, true);

  // Sculpted Ecological Waterfront Lake (scaled clear of B9 Sports Pavilion & red jogging track) + Bank-to-Bank Boardwalk!
  const lakeShape = new THREE.Shape();
  lakeShape.moveTo(-24, -10);
  lakeShape.bezierCurveTo(-18, -26, 8, -28, 16, -12);
  lakeShape.bezierCurveTo(26, 2, 18, 22, -4, 24);
  lakeShape.bezierCurveTo(-24, 24, -30, 6, -24, -10);
  const lakeGeo = new THREE.ExtrudeGeometry(lakeShape, { depth: 0.14, bevelEnabled: false });
  lakeGeo.rotateX(Math.PI / 2);
  lakeGeo.scale(0.8, 1, 0.8);
  const lakeMesh = new THREE.Mesh(lakeGeo, pondWaterMat);
  lakeMesh.position.set(93, 0.56, 113);
  lakeMesh.receiveShadow = true;
  lakeMesh.userData.noMerge = true;
  root.add(lakeMesh);
  // Bank-to-bank wooden boardwalk (x = 70..112, z = 110) with centered viewing deck (x = 90..98)
  const bwZ = 110;
  addBox(42.0, 0.14, 3.2, 91, 0.66, bwZ, woodMat);
  addBox(8.0, 0.16, 7.6, 94, 0.68, bwZ, woodMat);
  // Railings along west & east bridge approaches only (never slicing across the viewing deck!)
  for (const [segStart, segEnd] of [[71, 89.8], [98.2, 111]] as const) {
    const segLen = segEnd - segStart;
    const segMid = (segStart + segEnd) / 2;
    for (let px = segStart; px <= segEnd + 0.1; px += 3.0) {
      addBox(0.12, 0.85, 0.12, Math.min(px, segEnd), 1.05, bwZ - 1.5, woodMat);
      addBox(0.12, 0.85, 0.12, Math.min(px, segEnd), 1.05, bwZ + 1.5, woodMat);
    }
    addBox(segLen, 0.08, 0.08, segMid, 1.48, bwZ - 1.5, woodMat);
    addBox(segLen, 0.08, 0.08, segMid, 1.48, bwZ + 1.5, woodMat);
  }
  // North & south perimeter railings of the viewing deck
  for (const dz of [-3.7, 3.7]) {
    for (const px of [90.2, 94.0, 97.8]) addBox(0.12, 0.85, 0.12, px, 1.05, bwZ + dz, woodMat);
    addBox(7.8, 0.08, 0.08, 94, 1.48, bwZ + dz, woodMat);
  }

  // Arched-Roof Community Sports Pavilion (羽毛球/乒乓球文体馆) in NE corner of B9!
  const spX = wpCx + 18;
  const spZ = wpCz - 18;
  addBox(24.0, 6.2, 18.0, spX, 0.48 + 3.1, spZ, sportsWallMat);
  addBox(20.0, 3.8, 0.2, spX, 0.48 + 2.4, spZ + 9.08, glassHallMat, false, false);
  addBox(0.2, 3.8, 13.0, spX - 12.08, 0.48 + 2.4, spZ, glassHallMat, false, false);
  // Curved barrel-vault sports roof!
  const vaultGeo = new THREE.CylinderGeometry(9.6, 9.6, 25.2, 18, 1, false, 0, Math.PI);
  vaultGeo.rotateZ(Math.PI / 2);
  vaultGeo.scale(1, 0.38, 1);
  const vaultMesh = new THREE.Mesh(vaultGeo, sportsRoofMat);
  vaultMesh.position.set(spX, 0.48 + 6.1, spZ);
  vaultMesh.castShadow = true;
  vaultMesh.receiveShadow = true;
  staticRaw.add(vaultMesh);

  const spSignTex = createSignTexture('社区文体馆', '羽毛球 · 乒乓球 · 健身', '#23445c', '#f5f2ea', '#74b5db');
  ownedTextures.push(spSignTex);
  const spSignMat = trackMat(new THREE.MeshStandardMaterial({ map: spSignTex, emissiveMap: spSignTex, emissive: '#ffe9c4', emissiveIntensity: 0.22, roughness: 0.45 }));
  const spSign = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.5, 0.16), spSignMat);
  spSign.position.set(spX, 0.48 + 5.5, spZ + 9.25);
  spSign.userData.noMerge = true;
  root.add(spSign);

  // =========================================================================
  // 6. CRISP ORGANIC REFLECTIVE PUDDLES (Batched into 1 Single Draw Call!)
  // =========================================================================
  const puddleGroup = new THREE.Group();
  const puddleMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#5a82a6',
      alphaMap: textures.puddleAlpha,
      transparent: true,
      opacity: 0.52,
      roughness: 0.035,
      metalness: 0.78,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const puddleSpecs: Array<{ x: number; y: number; z: number; rx: number; rz: number; rot: number }> = [
    // Basketball court hero puddles
    { x: courtCx + 9.5, y: 0.222, z: courtCz + 5.2, rx: 9.8, rz: 6.6, rot: 0.35 },
    { x: courtCx - 8.2, y: 0.222, z: courtCz - 4.5, rx: 8.0, rz: 5.2, rot: -0.26 },
    // Main avenues & intersections
    { x: -50.2, y: 0.055, z: -22, rx: 6.2, rz: 9.4, rot: 0.14 },
    { x: 54.0, y: 0.055, z: -18, rx: 6.4, rz: 9.2, rot: -0.18 },
    { x: -16, y: 0.055, z: -50.2, rx: 9.6, rz: 5.4, rot: 0.08 },
    { x: 24, y: 0.055, z: 54.0, rx: 9.2, rz: 5.6, rot: -0.12 },
    { x: -84, y: 0.055, z: -54.0, rx: 8.8, rz: 5.2, rot: 0.22 },
    { x: 88, y: 0.055, z: 50.2, rx: 8.4, rz: 5.2, rot: -0.15 },
    { x: 50.2, y: 0.055, z: 22, rx: 5.8, rz: 8.8, rot: 0.18 },
    { x: -54.0, y: 0.055, z: 26, rx: 5.8, rz: 8.6, rot: -0.22 },
  ];
  const puddleSpots: Array<{ x: number; z: number; rx: number; rz: number }> = [];
  const puddlesRaw = new THREE.Group();
  for (const p of puddleSpecs) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.rx, p.rz), puddleMat);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = p.rot;
    m.position.set(p.x, p.y, p.z);
    m.receiveShadow = true;
    puddlesRaw.add(m);
    puddleSpots.push({ x: p.x, z: p.z, rx: p.rx * 0.36, rz: p.rz * 0.36 });
  }
  puddleGroup.add(mergeGroupByMaterial(puddlesRaw));
  root.add(puddleGroup);

  root.add(mergeGroupByMaterial(staticRaw));

  return {
    group: root,
    puddleSpots,
    courtLampPositions,
    setEastHoopVisible: (visible: boolean) => {
      eastHoopGroup.visible = visible;
    },
    update: (_elapsed: number, _dt: number) => {},
    applyAtmosphere: (preset: DioramaLightingPreset, weather: DioramaWeather) => {
      const wet = weather === 'puddles' || weather === 'rain';
      puddleGroup.visible = wet;
      puddleMat.color.set(preset.puddleTint);
      puddleMat.opacity = weather === 'rain' ? Math.min(0.9, preset.puddleOpacity + 0.12) : preset.puddleOpacity;
      puddleMat.roughness = preset.puddleRoughness;
      asphaltMat.roughness = weather === 'rain' ? 0.34 : weather === 'puddles' ? 0.62 : 0.82;
      courtMat.roughness = weather === 'rain' ? 0.42 : weather === 'puddles' ? 0.62 : 0.76;
      pondWaterMat.color.set(preset.lampGlow > 0.6 ? '#224557' : DIORAMA_COLORS.pondWater);
      bulbMat.emissiveIntensity = preset.lampGlow * 2.8;
      glassHallMat.emissiveIntensity = 0.2 + preset.interiorGlow * 1.1;
      glassHallMat.envMapIntensity = preset.glassEnvIntensity;
      spSignMat.emissiveIntensity = 0.2 + preset.lampGlow * 1.1;
    },
    dispose: () => disposeThreeGroup(root, ownedMaterials, ownedTextures),
  };
}
