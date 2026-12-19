import * as THREE from 'three';
import { dioramaCollidersOfKind } from '@aitown/shared';
import {
  DIORAMA_COLORS,
  type DioramaLightingPreset,
  type DioramaTextureSet,
  createSignTexture,
  disposeThreeGroup,
  mergeGroupByMaterial,
} from './dioramaPalette';
import { SIDEWALK_Y } from './dioramaInfrastructure';

interface BusStopAnchor {
  axis: 'x' | 'z';
  roadCenter: number;
  dir: 1 | -1;
  pos: number; // stop coordinate along travel axis
}

/** Exact bus-stop coordinates aligned with our 4 Glass Bus Shelters */
export const BUS_STOP_ANCHORS: BusStopAnchor[] = [
  { axis: 'x', roadCenter: -52, dir: -1, pos: -18 }, // B2 Mall North Ave Westbound
  { axis: 'x', roadCenter: 52, dir: 1, pos: 18 },    // B8 Residential South Ave Eastbound
  { axis: 'z', roadCenter: 52, dir: -1, pos: -22 },  // B6 Food Street East Ave Northbound
  { axis: 'z', roadCenter: -52, dir: 1, pos: 18 },   // B4 Market West Ave Southbound
];

export interface StreetFurnitureHandle {
  group: THREE.Group;
  applyAtmosphere: (preset: DioramaLightingPreset) => void;
  setClearcoatEnabled: (enabled: boolean) => void;
  dispose: () => void;
}

const GY = SIDEWALK_Y;

export function buildStreetFurniture(textures: DioramaTextureSet): StreetFurnitureHandle {
  const root = new THREE.Group();
  root.name = 'CityStreetFurniture300m';
  const staticRaw = new THREE.Group();
  const glassRaw = new THREE.Group();
  const passthrough: THREE.Object3D[] = [];

  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];
  const glowingSigns: THREE.MeshStandardMaterial[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  const woodMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.woodBench, map: textures.wood, roughness: 0.78 }));
  const metalDark = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.metalDark, roughness: 0.45, metalness: 0.58 }));
  const stoneMat = trackMat(new THREE.MeshStandardMaterial({ color: '#c4bdb0', map: textures.stucco, roughness: 0.82 }));
  const binBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3374b5', roughness: 0.46, metalness: 0.18 }));
  const binGreyMat = trackMat(new THREE.MeshStandardMaterial({ color: '#5b636e', roughness: 0.52, metalness: 0.22 }));
  const hydrantRed = trackMat(new THREE.MeshStandardMaterial({ color: '#cf342b', roughness: 0.38, metalness: 0.28 }));
  const powerBoxMat = trackMat(new THREE.MeshStandardMaterial({ color: '#7b877d', roughness: 0.62, metalness: 0.25 }));
  const yellowAccent = trackMat(new THREE.MeshStandardMaterial({ color: '#e6b835', roughness: 0.5 }));
  const lockerOrange = trackMat(new THREE.MeshStandardMaterial({ color: '#d9843b', roughness: 0.48, metalness: 0.2 }));
  const lockerBody = trackMat(new THREE.MeshStandardMaterial({ color: '#d8d5ce', roughness: 0.55, metalness: 0.2 }));
  const planterBrick = trackMat(new THREE.MeshStandardMaterial({ color: '#9c7d63', map: textures.stucco, roughness: 0.86 }));
  const foliageMat = trackMat(new THREE.MeshStandardMaterial({ color: DIORAMA_COLORS.foliageMid, roughness: 0.88, flatShading: true }));
  const flowerPink = trackMat(new THREE.MeshStandardMaterial({ color: '#e67c95', roughness: 0.82, flatShading: true }));
  const flowerGold = trackMat(new THREE.MeshStandardMaterial({ color: '#f0c546', roughness: 0.82, flatShading: true }));
  const signBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: '#245896', roughness: 0.42 }));
  const shelterGlass = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#6ca4cc',
      roughness: 0.04,
      metalness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.48,
      envMapIntensity: 2.5,
    }),
  );

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotY = 0,
    cast = true,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rotY) m.rotation.y = rotY;
    m.castShadow = cast;
    m.receiveShadow = true;
    staticRaw.add(m);
    return m;
  };

  // =========================================================================
  // 1. 4 MODERN GLASS-ROOF BUS SHELTERS (公交候车亭 + 发光广告牌 + 站牌)
  // =========================================================================
  const addBusShelter = (x: number, z: number, rotY: number, stopName: string) => {
    const g = new THREE.Group();
    g.position.set(x, GY, z);
    g.rotation.y = rotY;

    const localBox = (w: number, h: number, d: number, lx: number, ly: number, lz: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(lx, ly, lz);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    };
    // Steel posts & cantilevered glass canopy
    localBox(0.14, 2.75, 0.14, -2.5, 1.38, -0.55, metalDark);
    localBox(0.14, 2.75, 0.14, 0.6, 1.38, -0.55, metalDark);
    localBox(0.14, 2.75, 0.14, 2.5, 1.38, -0.55, metalDark);
    localBox(5.6, 0.14, 1.85, 0, 2.8, 0.12, metalDark);
    const roofGlass = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.06, 1.6), shelterGlass);
    roofGlass.position.set(0, 2.86, 0.12);
    roofGlass.userData.noMerge = true;
    g.add(roofGlass);

    // Back reflective glass + illuminated Chengdu transit ad/route panel
    const backGlass = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.2, 0.06), shelterGlass);
    backGlass.position.set(-0.95, 1.45, -0.55);
    backGlass.userData.noMerge = true;
    g.add(backGlass);

    localBox(1.85, 2.35, 0.22, 1.55, 1.42, -0.55, metalDark);
    const adTex = createSignTexture(stopName, 'K1路 · 16路 · 社区微巴', '#1a3652', '#fff4d6', '#5eb3e6', 1.66 / 1.95);
    ownedTextures.push(adTex);
    const adMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: adTex,
        emissiveMap: adTex,
        emissive: '#ffe9c4',
        emissiveIntensity: 0.35,
        roughness: 0.32,
      }),
    );
    glowingSigns.push(adMat);
    const adPanel = new THREE.Mesh(new THREE.BoxGeometry(1.66, 1.95, 0.06), adMat);
    adPanel.position.set(1.55, 1.45, -0.42);
    adPanel.userData.noMerge = true;
    g.add(adPanel);

    // Integrated waiting bench
    localBox(2.6, 0.08, 0.46, -0.95, 0.56, -0.18, woodMat);
    localBox(0.08, 0.52, 0.38, -2.0, 0.28, -0.18, metalDark);
    localBox(0.08, 0.52, 0.38, 0.1, 0.28, -0.18, metalDark);

    // Bus stop pole beside shelter
    localBox(0.1, 2.85, 0.1, 3.2, 1.42, 0.1, metalDark);
    localBox(0.55, 0.82, 0.08, 3.2, 2.35, 0.1, signBlueMat);

    // Move non-merged transparent/ad parts to root world coords and keep opaque parts in staticRaw
    g.updateMatrixWorld(true);
    const toExtract: THREE.Object3D[] = [];
    g.traverse((o) => {
      if (o instanceof THREE.Mesh && o.userData.noMerge) toExtract.push(o);
    });
    for (const o of toExtract) {
      o.applyMatrix4(g.matrixWorld);
      if (o instanceof THREE.Mesh && o.material === shelterGlass) {
        glassRaw.add(o);
      } else {
        passthrough.push(o);
      }
      g.remove(o);
    }
    staticRaw.add(g);
  };

  const SHELTER_STOP_NAMES = ['万象汇广场站', '幸福院落南站', '成都美食街站', '农贸市场站'];
  for (const c of dioramaCollidersOfKind('busShelter')) {
    addBusShelter(c.x, c.z, c.rotY, SHELTER_STOP_NAMES[c.variant]);
  }

  const addShadowBox = (
    parent: THREE.Group,
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    m: THREE.Material,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(lx, ly, lz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };

  // =========================================================================
  // 2. DETERMINISTIC COLLISION-SAFE WOOD & IRON BENCHES (靠背长椅)
  // =========================================================================
  const addBench = (x: number, z: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(x, GY, z);
    g.rotation.y = rotY;
    addShadowBox(g, 2.1, 0.08, 0.48, 0, 0.48, 0, woodMat);
    addShadowBox(g, 2.1, 0.08, 0.36, 0, 0.82, -0.22, woodMat);
    addShadowBox(g, 0.08, 0.46, 0.44, -0.88, 0.24, 0, metalDark);
    addShadowBox(g, 0.08, 0.46, 0.44, 0.88, 0.24, 0, metalDark);
    addShadowBox(g, 0.07, 0.42, 0.07, -0.88, 0.68, -0.22, metalDark);
    addShadowBox(g, 0.07, 0.42, 0.07, 0.88, 0.68, -0.22, metalDark);
    staticRaw.add(g);
  };

  // 坐标来自 shared 碰撞清单（ADR 0015），这里只管造型
  for (const c of dioramaCollidersOfKind('bench')) addBench(c.x, c.z, c.rotY);

  // =========================================================================
  // 3. DUAL-COLOR SORTING TRASH BINS (蓝灰双色分类垃圾桶)
  // =========================================================================
  const addTrashBin = (x: number, z: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(x, GY, z);
    g.rotation.y = rotY;
    addShadowBox(g, 0.42, 0.86, 0.38, -0.23, 0.43, 0, binBlueMat);
    addShadowBox(g, 0.42, 0.86, 0.38, 0.23, 0.43, 0, binGreyMat);
    addShadowBox(g, 0.92, 0.08, 0.44, 0, 0.9, 0, metalDark);
    staticRaw.add(g);
  };

  for (const c of dioramaCollidersOfKind('trashBin')) addTrashBin(c.x, c.z, c.rotY);

  // =========================================================================
  // 4. CLASSIC RED FIRE HYDRANTS (红色消防栓)
  // =========================================================================
  const addHydrant = (x: number, z: number) => {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.72, 10), hydrantRed);
    body.position.set(x, GY + 0.36, z);
    body.castShadow = true;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), hydrantRed);
    cap.position.set(x, GY + 0.74, z);
    const sidePipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.38, 8), hydrantRed);
    sidePipe.rotation.z = Math.PI / 2;
    sidePipe.position.set(x, GY + 0.52, z);
    staticRaw.add(body, cap, sidePipe);
  };
  for (const c of dioramaCollidersOfKind('hydrant')) addHydrant(c.x, c.z);

  // =========================================================================
  // 5. STONE ANTI-VEHICLE BOLLARDS (阻车石球) AT ALL 4 INTERSECTIONS & PLAZAS
  // =========================================================================
  const bollardColliders = dioramaCollidersOfKind('bollard');

  const sphGeo = new THREE.SphereGeometry(0.32, 10, 8);
  const imBollards = new THREE.InstancedMesh(sphGeo, stoneMat, bollardColliders.length);
  imBollards.castShadow = true;
  imBollards.receiveShadow = true;
  const dummy = new THREE.Object3D();
  bollardColliders.forEach((b, i) => {
    dummy.position.set(b.x, GY + 0.28, b.z);
    dummy.updateMatrix();
    imBollards.setMatrixAt(i, dummy.matrix);
  });
  imBollards.instanceMatrix.needsUpdate = true;
  root.add(imBollards);

  // =========================================================================
  // 6. UTILITY POWER BOXES (配电箱), SMART PARCEL LOCKERS (快递柜) & CORNER FLOWER PLANTERS
  // =========================================================================
  for (const c of dioramaCollidersOfKind('powerBox')) {
    const g = new THREE.Group();
    g.position.set(c.x, GY, c.z);
    g.rotation.y = c.rotY;
    addShadowBox(g, 1.35, 1.55, 0.72, 0, 0.78, 0, powerBoxMat);
    addShadowBox(g, 1.45, 0.14, 0.82, 0, 1.58, 0, metalDark);
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.04), yellowAccent);
    badge.position.set(0, 1.05, 0.37);
    g.add(badge);
    staticRaw.add(g);
  }

  // Smart Express Parcel Lockers (丰巢快递柜) near B5 Convenience Store & B8 Community Shops
  for (const c of dioramaCollidersOfKind('parcelLocker')) {
    const g = new THREE.Group();
    g.position.set(c.x, GY, c.z);
    g.rotation.y = c.rotY;
    addShadowBox(g, 3.4, 2.05, 0.75, 0, 1.03, 0, lockerBody);
    addShadowBox(g, 3.52, 0.16, 0.92, 0, 2.1, 0, lockerOrange);
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.75, 0.06), yellowAccent);
    screen.position.set(0, 1.25, 0.39);
    g.add(screen);
    staticRaw.add(g);
  }

  // Street Corner Flower Planters (组合花箱) adding rich pops of color across plazas!
  dioramaCollidersOfKind('planter').forEach((c) => {
    const { x: fx, z: fz, variant: idx } = c;
    addBox(2.0, 0.56, 0.86, fx, GY + 0.28, fz, planterBrick);
    addBox(1.8, 0.34, 0.68, fx, GY + 0.68, fz, foliageMat);
    const fl = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), idx % 2 === 0 ? flowerPink : flowerGold);
    fl.position.set(fx - 0.45, GY + 0.92, fz);
    const fl2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), idx % 2 === 0 ? flowerGold : flowerPink);
    fl2.position.set(fx + 0.45, GY + 0.9, fz);
    staticRaw.add(fl, fl2);
  });

  // =========================================================================
  // 7. STREET NAME SIGNPOSTS (蓝白路名牌) & COMMUNITY NOTICE BOARDS
  // =========================================================================
  // 顺序同 shared 清单：(-52,-52) (-52,52) (52,-52) (52,52)
  const SIGNPOST_NAMES: Array<[string, string]> = [
    ['天府大道', '锦官北街'],
    ['幸福南路', '农贸西街'],
    ['天府大道', '音乐厅东路'],
    ['幸福南路', '成都美食街'],
  ];
  for (const c of dioramaCollidersOfKind('signpost')) {
    const [nameA, nameB] = SIGNPOST_NAMES[c.variant];
    const px = c.x;
    const pz = c.z;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 3.2, 8), metalDark);
    pole.position.set(px, GY + 1.6, pz);
    pole.castShadow = true;
    staticRaw.add(pole);

    const tA = createSignTexture(nameA, 'EAST-WEST AVE', '#1f5494', '#ffffff', '#c7e0fa', 1.45 / 0.4);
    const tB = createSignTexture(nameB, 'NORTH-SOUTH ST', '#1f5494', '#ffffff', '#c7e0fa', 1.45 / 0.4);
    ownedTextures.push(tA, tB);
    const mA = trackMat(new THREE.MeshStandardMaterial({ map: tA, roughness: 0.4 }));
    const mB = trackMat(new THREE.MeshStandardMaterial({ map: tB, roughness: 0.4 }));
    const plateA = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.4, 0.06), mA);
    plateA.position.set(px + 0.65, GY + 2.95, pz);
    const plateB = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 1.45), mB);
    plateB.position.set(px, GY + 2.52, pz + 0.65);
    passthrough.push(plateA, plateB);
  }

  // Community Directory / Map Kiosks (社区导览栏)
  for (const c of dioramaCollidersOfKind('kiosk')) {
    const { x: kx, z: kz, rotY: rot } = c;
    const g = new THREE.Group();
    g.position.set(kx, GY, kz);
    g.rotation.y = rot;
    addShadowBox(g, 0.1, 2.35, 0.1, -1.1, 1.18, 0, metalDark);
    addShadowBox(g, 0.1, 2.35, 0.1, 1.1, 1.18, 0, metalDark);
    addShadowBox(g, 2.4, 0.16, 0.42, 0, 2.4, 0, metalDark);
    staticRaw.add(g);
    const mapTex = createSignTexture('成都烟火社区导览', '商圈 · 音乐厅 · 美食街 · 公园', '#243547', '#f7e9c8', '#d9a959', 2.1 / 1.35);
    ownedTextures.push(mapTex);
    const mapMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: mapTex,
        emissiveMap: mapTex,
        emissive: '#ffe9c4',
        emissiveIntensity: 0.25,
        roughness: 0.35,
      }),
    );
    glowingSigns.push(mapMat);
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.35, 0.1), mapMat);
    board.position.set(kx, GY + 1.52, kz);
    board.rotation.y = rot;
    passthrough.push(board);
  }

  root.add(mergeGroupByMaterial(staticRaw));
  if (glassRaw.children.length > 0) root.add(mergeGroupByMaterial(glassRaw));
  for (const obj of passthrough) root.add(obj);

  return {
    group: root,
    applyAtmosphere: (preset: DioramaLightingPreset) => {
      shelterGlass.envMapIntensity = preset.glassEnvIntensity;
      for (const sm of glowingSigns) {
        sm.emissiveIntensity = 0.28 + preset.lampGlow * 1.15;
      }
    },
    setClearcoatEnabled: (enabled: boolean) => {
      const val = enabled ? 1.0 : 0.0;
      if (shelterGlass.clearcoat !== val) {
        shelterGlass.clearcoat = val;
        shelterGlass.needsUpdate = true;
      }
      imBollards.castShadow = enabled;
    },
    dispose: () => disposeThreeGroup(root, ownedMaterials, ownedTextures),
  };
}
