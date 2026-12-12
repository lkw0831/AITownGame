import * as THREE from 'three';
import {
  DIORAMA_COLORS,
  type DioramaLightingPreset,
  type DioramaTextureSet,
  createSignTexture,
  mergeGroupByMaterial,
} from './dioramaPalette';
import { ROAD_CENTERS, SIDEWALK_Y } from './dioramaInfrastructure';

export interface BusStopAnchor {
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
  dispose: () => void;
}

const GY = SIDEWALK_Y;

export function buildStreetFurniture(textures: DioramaTextureSet): StreetFurnitureHandle {
  const root = new THREE.Group();
  root.name = 'CityStreetFurniture300m';
  const staticRaw = new THREE.Group();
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
    const adTex = createSignTexture(stopName, 'K1路 · 16路 · 社区微巴', '#1a3652', '#fff4d6', '#5eb3e6');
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
      passthrough.push(o);
      g.remove(o);
    }
    staticRaw.add(g);
  };

  addBusShelter(-18, -59.8, 0, '万象汇广场站');
  addBusShelter(18, 59.8, Math.PI, '幸福院落南站');
  addBusShelter(59.8, -22, -Math.PI / 2, '玉林美食街站');
  addBusShelter(-59.8, 18, Math.PI / 2, '农贸市场站');

  // =========================================================================
  // 2. DETERMINISTIC COLLISION-SAFE WOOD & IRON BENCHES (靠背长椅)
  // =========================================================================
  const addBench = (x: number, z: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(x, GY, z);
    g.rotation.y = rotY;
    const mk = (w: number, h: number, d: number, lx: number, ly: number, lz: number, m: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(lx, ly, lz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    };
    mk(2.1, 0.08, 0.48, 0, 0.48, 0, woodMat);
    mk(2.1, 0.08, 0.36, 0, 0.82, -0.22, woodMat);
    mk(0.08, 0.46, 0.44, -0.88, 0.24, 0, metalDark);
    mk(0.08, 0.46, 0.44, 0.88, 0.24, 0, metalDark);
    mk(0.07, 0.42, 0.07, -0.88, 0.68, -0.22, metalDark);
    mk(0.07, 0.42, 0.07, 0.88, 0.68, -0.22, metalDark);
    staticRaw.add(g);
  };

  // Curated sidewalk & plaza bench placements (avoiding intersections ±52, bus stops & doors!)
  const benchSpecs: Array<[number, number, number]> = [
    // Along North Avenue (z = -52)
    [-92, -44.2, Math.PI], [-126, -60.2, 0], [-6, -44.2, Math.PI], [24, -44.2, Math.PI],
    [12, -60.2, 0], [84, -60.2, 0], [116, -44.2, Math.PI],
    // Along South Avenue (z = +52)
    [-122, 44.2, 0], [-84, 60.2, Math.PI], [-22, 44.2, 0], [6, 44.2, 0],
    [-16, 60.2, Math.PI], [86, 44.2, 0], [118, 60.2, Math.PI],
    // Along West Avenue (x = -52)
    [-44.2, -120, -Math.PI / 2], [-60.2, -82, Math.PI / 2], [-44.2, -22, -Math.PI / 2],
    [-44.2, 22, -Math.PI / 2], [-60.2, -20, Math.PI / 2], [-44.2, 86, -Math.PI / 2],
    // Along East Avenue (x = +52)
    [44.2, -118, Math.PI / 2], [60.2, -80, -Math.PI / 2], [44.2, -18, Math.PI / 2],
    [44.2, 22, Math.PI / 2], [60.2, 24, -Math.PI / 2], [44.2, 88, Math.PI / 2],
    // Plazas (B1 Office Plaza, B2 Mall Square, B5 Court/Cafe Plaza)
    [-92, -76, -Math.PI / 2], [-116, -76, Math.PI / 2], [2, -72, 0], [6, -12, Math.PI / 2],
  ];
  for (const [bx, bz, rot] of benchSpecs) addBench(bx, bz, rot);

  // =========================================================================
  // 3. DUAL-COLOR SORTING TRASH BINS (蓝灰双色分类垃圾桶)
  // =========================================================================
  const addTrashBin = (x: number, z: number, rotY: number) => {
    const g = new THREE.Group();
    g.position.set(x, GY, z);
    g.rotation.y = rotY;
    const mk = (w: number, h: number, d: number, lx: number, ly: number, lz: number, m: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(lx, ly, lz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    };
    mk(0.42, 0.86, 0.38, -0.23, 0.43, 0, binBlueMat);
    mk(0.42, 0.86, 0.38, 0.23, 0.43, 0, binGreyMat);
    mk(0.92, 0.08, 0.44, 0, 0.9, 0, metalDark);
    staticRaw.add(g);
  };

  const binSpecs: Array<[number, number, number]> = [
    // Next to bus stops & key benches + crosswalk corners
    [-14.2, -59.8, 0], [21.8, 59.8, Math.PI], [59.8, -18.2, -Math.PI / 2], [-59.8, 21.8, Math.PI / 2],
    [-89.5, -44.2, Math.PI], [-3.5, -44.2, Math.PI], [26.5, -44.2, Math.PI], [86.5, -60.2, 0],
    [118.5, -44.2, Math.PI], [-119.5, 44.2, 0], [-19.5, 44.2, 0], [8.5, 44.2, 0],
    [88.5, 44.2, 0], [-44.2, -117.5, -Math.PI / 2], [-44.2, -19.5, -Math.PI / 2], [-44.2, 24.5, -Math.PI / 2],
    [44.2, -15.5, Math.PI / 2], [44.2, 24.5, Math.PI / 2], [60.2, 26.5, -Math.PI / 2], [44.2, 90.5, Math.PI / 2],
    // Near B5 Basketball Court, Corner Café, B2 Mall, B6 Food Street & B4 Wet Market
    [-2, -22, Math.PI / 2], [9, -12, 0], [16, -65, 0], [-86, 10, 0],
    [98, -6, 0], [102, 4, 0], [-102, 74, Math.PI / 2], [-22, 118, 0],
    [76, 68, 0], [128, 72, Math.PI / 2], [-66, -66, 0], [66, -66, 0],
  ];
  for (const [tx, tz, rot] of binSpecs) addTrashBin(tx, tz, rot);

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
  for (const [hx, hz] of [
    [-72, -45.2], [-28, -45.2], [32, -45.2], [72, -45.2], [124, -45.2],
    [-72, 45.2], [-28, 45.2], [32, 45.2], [72, 45.2], [124, 45.2],
    [-45.2, -76], [-45.2, 6], [-45.2, 74], [45.2, -76], [45.2, 6], [45.2, 74],
    [-60.5, -110], [60.5, 110],
  ]) {
    addHydrant(hx, hz);
  }

  // =========================================================================
  // 5. STONE ANTI-VEHICLE BOLLARDS (阻车石球) AT ALL 4 INTERSECTIONS & PLAZAS
  // =========================================================================
  const bollardCoords: Array<[number, number]> = [];
  for (const ix of ROAD_CENTERS) {
    for (const iz of ROAD_CENTERS) {
      // 3 stone spheres neatly guarding each of the 4 rounded street corners
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          bollardCoords.push([ix + sx * 7.2, iz + sz * 11.4]);
          bollardCoords.push([ix + sx * 11.4, iz + sz * 7.2]);
          bollardCoords.push([ix + sx * 7.8, iz + sz * 7.8]);
        }
      }
    }
  }
  // Extra bollards framing B2 Mall Plaza & B1 Office Plaza entrances
  for (let bx = -12; bx <= 12; bx += 6) bollardCoords.push([bx, -61.5]);
  for (let bx = -114; bx <= -94; bx += 5) bollardCoords.push([bx, -61.5]);

  const sphGeo = new THREE.SphereGeometry(0.32, 10, 8);
  const imBollards = new THREE.InstancedMesh(sphGeo, stoneMat, bollardCoords.length);
  imBollards.castShadow = true;
  imBollards.receiveShadow = true;
  const dummy = new THREE.Object3D();
  bollardCoords.forEach(([bx, bz], i) => {
    dummy.position.set(bx, GY + 0.28, bz);
    dummy.updateMatrix();
    imBollards.setMatrixAt(i, dummy.matrix);
  });
  imBollards.instanceMatrix.needsUpdate = true;
  root.add(imBollards);

  // =========================================================================
  // 6. UTILITY POWER BOXES (配电箱), SMART PARCEL LOCKERS (快递柜) & CORNER FLOWER PLANTERS
  // =========================================================================
  for (const [px, pz, rot] of [
    [-62.5, -138, 0], [-142, -62.5, Math.PI / 2], [41.5, -138, 0], [62.5, -62.5, Math.PI / 2],
    [-142, 41.5, Math.PI / 2], [142, -41.5, -Math.PI / 2], [-62.5, 138, Math.PI], [41.5, 138, Math.PI],
  ]) {
    addBox(1.35, 1.55, 0.72, px, GY + 0.78, pz, powerBoxMat, rot);
    addBox(1.45, 0.14, 0.82, px, GY + 1.58, pz, metalDark, rot);
    addBox(0.32, 0.28, 0.04, px, GY + 1.05, pz + (rot === 0 ? 0.37 : -0.37), yellowAccent, rot, false);
  }

  // Smart Express Parcel Lockers (丰巢快递柜) near B5 Convenience Store & B8 Community Shops
  for (const [lx, lz, rot] of [[40.5, 40.2, 0], [41.8, 118, -Math.PI / 2]]) {
    addBox(3.4, 2.05, 0.75, lx, GY + 1.03, lz, lockerBody, rot);
    addBox(3.52, 0.16, 0.92, lx, GY + 2.1, lz, lockerOrange, rot);
    addBox(0.56, 0.75, 0.06, lx, GY + 1.25, lz + (rot === 0 ? 0.38 : 0), yellowAccent, rot, false);
  }

  // Street Corner Flower Planters (组合花箱) adding rich pops of color across plazas!
  const planterSpots: Array<[number, number]> = [
    [-10, -64], [14, -64], [66, -92], [110, -92],
    [-66, -40], [-66, 12], [66, -40], [66, 12],
    [10, -34], [10, -10], [-36, -6], [10, 6],
    [-108, 66], [-40, 66], [40, 66], [66, 66],
  ];
  planterSpots.forEach(([fx, fz], idx) => {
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
  for (const [ix, iz, nameA, nameB] of [
    [-52, -52, '天府大道', '玉林北街'],
    [52, -52, '天府大道', '音乐厅东路'],
    [-52, 52, '幸福南路', '农贸西街'],
    [52, 52, '幸福南路', '玉林美食街'],
  ] as Array<[number, number, string, string]>) {
    const px = ix - 7.6;
    const pz = iz - 12.6;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 3.2, 8), metalDark);
    pole.position.set(px, GY + 1.6, pz);
    pole.castShadow = true;
    staticRaw.add(pole);

    const tA = createSignTexture(nameA, 'EAST-WEST AVE', '#1f5494', '#ffffff', '#c7e0fa');
    const tB = createSignTexture(nameB, 'NORTH-SOUTH ST', '#1f5494', '#ffffff', '#c7e0fa');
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
  for (const [kx, kz, rot] of [[-4, 4, 0], [-104, -64, 0], [88, -64, 0], [-20, 114, 0]]) {
    addBox(0.1, 2.35, 0.1, kx - 1.1, GY + 1.18, kz, metalDark, rot);
    addBox(0.1, 2.35, 0.1, kx + 1.1, GY + 1.18, kz, metalDark, rot);
    addBox(2.4, 0.16, 0.42, kx, GY + 2.4, kz, metalDark, rot);
    const mapTex = createSignTexture('成都玉林社区导览', '商圈 · 音乐厅 · 美食街 · 公园', '#243547', '#f7e9c8', '#d9a959');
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
  for (const obj of passthrough) root.add(obj);

  return {
    group: root,
    applyAtmosphere: (preset: DioramaLightingPreset) => {
      shelterGlass.envMapIntensity = preset.glassEnvIntensity;
      for (const sm of glowingSigns) {
        sm.emissiveIntensity = 0.28 + preset.lampGlow * 1.15;
      }
    },
    dispose: () => {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      for (const m of ownedMaterials) m.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}
