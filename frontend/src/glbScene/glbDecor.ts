import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { TownMap } from '@aitown/shared';

export interface GlbDecorHandle {
  setNightFactor: (night: number) => void;
  dispose: () => void;
}

const MODELS_BASE = '/assets/models';
const PBR_BASE = '/assets/pbr';

interface ProtoSpec {
  key: string;
  file: string;
  targetHeightM: number;
}

const PROTOTYPE_SPECS: ReadonlyArray<ProtoSpec> = [
  { key: 'tree_plane', file: 'tree_plane.glb', targetHeightM: 6.8 },
  { key: 'tree_ginkgo', file: 'tree_ginkgo.glb', targetHeightM: 6.2 },
  { key: 'tree_ficus', file: 'tree_ficus.glb', targetHeightM: 5.8 },
  { key: 'park_bench', file: 'park_bench.glb', targetHeightM: 0.86 },
  { key: 'bike_meituan', file: 'bike_meituan.glb', targetHeightM: 1.02 },
  { key: 'bike_hellobike', file: 'bike_hellobike.glb', targetHeightM: 1.02 },
  { key: 'bike_qingju', file: 'bike_qingju.glb', targetHeightM: 1.02 },
  { key: 'bingfen_tricycle', file: 'bingfen_tricycle.glb', targetHeightM: 1.85 },
  { key: 'snack_cart', file: 'snack_cart.glb', targetHeightM: 2.0 },
  { key: 'teahouse_mahjong', file: 'teahouse_mahjong_set.glb', targetHeightM: 1.05 },
  { key: 'shrub_bougainvillea', file: 'shrub_bougainvillea.glb', targetHeightM: 0.9 },
  { key: 'shrub_boxwood', file: 'shrub_boxwood.glb', targetHeightM: 0.62 },
  { key: 'parcel_locker', file: 'parcel_locker.glb', targetHeightM: 2.0 },
  { key: 'bus_stop', file: 'bus_stop.glb', targetHeightM: 2.8 },
  { key: 'fitness_walker', file: 'fitness_walker.glb', targetHeightM: 1.65 },
  { key: 'police_car', file: 'police_car.glb', targetHeightM: 1.56 },
];

function hashIndex(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/** Normalize loaded GLB to exact metric height, resting flush at Y = 0, and lift overly dark materials cleanly. */
function normalizePrototype(scene: THREE.Object3D, targetHeightM: number, isTree: boolean): THREE.Group {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const scale = size.y > 1e-4 ? targetHeightM / size.y : 1;
  const wrapper = new THREE.Group();
  scene.scale.multiplyScalar(scale);
  scene.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          // Prevent overly metallic / crushed-black AI-baked textures
          m.metalness = Math.min(m.metalness, 0.28);
          m.roughness = Math.max(m.roughness, 0.45);
          if (isTree) {
            m.roughness = 0.85;
            m.metalness = 0.0;
          }
        }
      }
    }
  });
  wrapper.add(scene);
  return wrapper;
}

/**
 * Builds razor-sharp vector asphalt avenues, raised granite curbs, central stone plaza,
 * and crisp lane markings/crosswalks — completely eliminating low-res ground sawtooth edges!
 */
function buildCrispUrbanRoadsAndPlaza(
  parent: THREE.Group,
  ownedGeos: THREE.BufferGeometry[],
  ownedMats: THREE.Material[],
  ownedTex: THREE.Texture[],
): void {
  const loader = new THREE.TextureLoader();
  const makeTiled = (file: string, rx: number, ry: number, isColor = true) => {
    const t = loader.load(`${PBR_BASE}/${file}`);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = 4;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    ownedTex.push(t);
    return t;
  };

  const asphaltEWMat = new THREE.MeshStandardMaterial({
    color: 0x67707c,
    map: makeTiled('asphalt_diff.webp', 36, 3.2),
    normalMap: makeTiled('asphalt_nor.webp', 36, 3.2, false),
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.88,
    metalness: 0.02,
  });
  const asphaltNSMat = new THREE.MeshStandardMaterial({
    color: 0x67707c,
    map: makeTiled('asphalt_diff.webp', 2.4, 34),
    normalMap: makeTiled('asphalt_nor.webp', 2.4, 34, false),
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.88,
    metalness: 0.02,
  });
  const plazaMat = new THREE.MeshStandardMaterial({
    color: 0xc2b9ac,
    map: makeTiled('courtyard_diff.webp', 18, 10),
    normalMap: makeTiled('courtyard_nor.webp', 18, 10, false),
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughness: 0.84,
    metalness: 0.02,
  });
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0xd6d9de,
    roughness: 0.65,
    metalness: 0.04,
  });
  const whitePaintMat = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const yellowPaintMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  ownedMats.push(asphaltEWMat, asphaltNSMat, plazaMat, curbMat, whitePaintMat, yellowPaintMat);

  const addFlatRect = (
    x: number,
    z: number,
    w: number,
    l: number,
    y: number,
    mat: THREE.Material,
    receiveShadow = true,
  ) => {
    const geo = new THREE.PlaneGeometry(w, l);
    geo.rotateX(-Math.PI / 2);
    ownedGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.receiveShadow = receiveShadow;
    parent.add(m);
  };

  const addCurb = (x: number, z: number, w: number, l: number) => {
    const geo = new THREE.BoxGeometry(w, 0.14, l);
    ownedGeos.push(geo);
    const m = new THREE.Mesh(geo, curbMat);
    m.position.set(x, 0.07, z);
    m.receiveShadow = true;
    m.castShadow = true;
    parent.add(m);
  };

  // 1. Razor-sharp East-West Main Avenue (Z ∈ [-7.4, 9.4], X ∈ [-106, 106])
  addFlatRect(0, 1.0, 212, 16.8, 0.025, asphaltEWMat);

  // 2. Razor-sharp North-South Side Avenues (X = -48 & X = 48, width 10.8m)
  addFlatRect(-48, 0, 10.8, 204, 0.022, asphaltNSMat);
  addFlatRect(48, 0, 10.8, 204, 0.022, asphaltNSMat);

  // 3. Clean raised granite curbs flanking the Main Avenue (broken cleanly at N-S intersections)
  for (const [x0, x1] of [
    [-106, -53.6],
    [-42.4, 42.4],
    [53.6, 106],
  ]) {
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    addCurb(cx, -7.55, len, 0.34);
    addCurb(cx, 9.55, len, 0.34);
  }

  // 4. Clean warm stone Central Culture Plaza (X ∈ [-41.6, 41.6], Z ∈ [-51.4, -8.8])
  addFlatRect(0, -30.1, 83.2, 42.6, 0.03, plazaMat);
  // Subtle crisp granite plaza perimeter frame
  addCurb(0, -51.5, 83.6, 0.4);
  addCurb(0, -8.7, 83.6, 0.4);
  addCurb(-41.7, -30.1, 0.4, 42.8);
  addCurb(41.7, -30.1, 0.4, 42.8);

  // 5. Road lane markings & zebra crosswalks cleanly aligned to exact road ribbons
  for (const [x0, x1] of [
    [-104, -56],
    [-40, 40],
    [56, 104],
  ]) {
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    addFlatRect(cx, 0.78, len, 0.13, 0.042, yellowPaintMat, false);
    addFlatRect(cx, 1.22, len, 0.13, 0.042, yellowPaintMat, false);
    for (let x = x0 + 3.5; x < x1 - 3.5; x += 8.0) {
      addFlatRect(x, -3.1, 3.0, 0.12, 0.042, whitePaintMat, false);
      addFlatRect(x, 5.1, 3.0, 0.12, 0.042, whitePaintMat, false);
    }
  }

  const addZebraNS = (cx: number, cz: number, stripes = 7) => {
    for (let i = 0; i < stripes; i++) {
      const z = cz - ((stripes - 1) * 1.25) / 2 + i * 1.25;
      addFlatRect(cx, z, 3.2, 0.48, 0.043, whitePaintMat, false);
    }
  };
  const addZebraEW = (cx: number, cz: number, stripes = 5) => {
    for (let i = 0; i < stripes; i++) {
      const x = cx - ((stripes - 1) * 1.25) / 2 + i * 1.25;
      addFlatRect(x, cz, 0.48, 3.2, 0.043, whitePaintMat, false);
    }
  };

  for (const ix of [-48, 48]) {
    addZebraNS(ix - 7.6, 1.0, 7);
    addZebraNS(ix + 7.6, 1.0, 7);
    addZebraEW(ix, -9.2, 5);
    addZebraEW(ix, 11.2, 5);
  }
  addZebraNS(-6, 1.0, 7);
  addZebraNS(22, 1.0, 7);

  for (const ax of [-48, 48]) {
    for (let z = -96; z <= 96; z += 8.0) {
      if (z > -12 && z < 14) continue;
      addFlatRect(ax, z, 0.13, 3.0, 0.042, whitePaintMat, false);
    }
  }
}

function buildCollisionFreeStreetLamps(
  occupiedPoints: ReadonlyArray<{ x: number; z: number }>,
  parent: THREE.Group,
  ownedGeos: THREE.BufferGeometry[],
  ownedMats: THREE.Material[],
): THREE.MeshStandardMaterial[] {
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4, metalness: 0.58 });
  const headGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xffd79a),
    emissiveIntensity: 0.25,
    roughness: 0.2,
  });
  ownedMats.push(poleMat, headGlowMat);

  const poleGeo = new THREE.CylinderGeometry(0.06, 0.09, 5.8, 8);
  const armGeo = new THREE.BoxGeometry(1.15, 0.07, 0.07);
  const lampGeo = new THREE.BoxGeometry(0.54, 0.08, 0.24);
  const baseGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.3, 8);
  ownedGeos.push(poleGeo, armGeo, lampGeo, baseGeo);

  // Place neatly right on the raised avenue curbs (Z = -7.75 & Z = 9.75), skipping any spot near a tree or bike rack!
  const candidates: Array<[number, number, number]> = [];
  for (const x of [-92, -72, -32, -12, 12, 32, 72, 92]) {
    candidates.push([x, -7.75, 0]);
    candidates.push([x, 9.75, Math.PI]);
  }
  candidates.push([-32, -49.5, 0], [0, -49.5, 0], [32, -49.5, 0]);

  for (const [x, z, rotY] of candidates) {
    const blocked = occupiedPoints.some((p) => Math.hypot(p.x - x, p.z - z) < 3.2);
    if (blocked) continue;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    const base = new THREE.Mesh(baseGeo, poleMat);
    base.position.y = 0.15;
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 2.9;
    pole.castShadow = true;
    const arm = new THREE.Mesh(armGeo, poleMat);
    arm.position.set(0, 5.72, 0.52);
    const head = new THREE.Mesh(lampGeo, headGlowMat);
    head.position.set(0, 5.66, 0.94);
    g.add(base, pole, arm, head);
    parent.add(g);
  }
  return [headGlowMat];
}

function buildModernRooftopUnits(
  sceneRoot: THREE.Object3D,
  parent: THREE.Group,
  ownedGeos: THREE.BufferGeometry[],
  ownedMats: THREE.Material[],
): void {
  const hvacMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.3 });
  const louverMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.45, metalness: 0.42 });
  const glassSkylightMat = new THREE.MeshStandardMaterial({ color: 0x8eb8dc, roughness: 0.14, metalness: 0.35 });
  ownedMats.push(hvacMat, louverMat, glassSkylightMat);

  const unitGeo = new THREE.BoxGeometry(1.35, 0.85, 0.95);
  const fanGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.08, 12);
  const screenGeo = new THREE.BoxGeometry(2.6, 1.0, 2.2);
  const skyGeo = new THREE.BoxGeometry(3.2, 0.42, 2.2);
  ownedGeos.push(unitGeo, fanGeo, screenGeo, skyGeo);

  const sceneGroup = sceneRoot.getObjectByName('场景') ?? sceneRoot;
  const flatRoofRe =
    /火锅|串串|冒菜|甜水面|蹄花|水饺|烧烤|卤味|豆花|烤鸭|豌豆面|兔头|凉粉|冷锅鱼|煎蛋面|杂货铺|便利店|生活广场|购物中心|超市|影院|银行|药房/;

  for (const child of sceneGroup.children) {
    if (!flatRoofRe.test(child.name)) continue;
    const box = new THREE.Box3().setFromObject(child);
    if (!isFinite(box.max.y) || box.max.y < 4.5 || box.max.y > 26) continue;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const roofY = box.max.y - 0.18;
    const h = hashIndex(child.name);

    if (size.x < 16 && size.z < 16) {
      const ox = (h % 2 === 0 ? -1 : 1) * Math.min(1.8, size.x * 0.2);
      const oz = (h % 3 === 0 ? -1 : 1) * Math.min(1.6, size.z * 0.18);
      const u1 = new THREE.Mesh(unitGeo, hvacMat);
      u1.position.set(center.x + ox, roofY + 0.4, center.z + oz);
      u1.castShadow = true;
      const f1 = new THREE.Mesh(fanGeo, louverMat);
      f1.position.set(center.x + ox, roofY + 0.86, center.z + oz);
      parent.add(u1, f1);
    } else {
      const pent = new THREE.Mesh(screenGeo, louverMat);
      pent.scale.set(1.7, 1.3, 1.5);
      pent.position.set(center.x - size.x * 0.18, roofY + 0.65, center.z - size.z * 0.15);
      pent.castShadow = true;
      const sky = new THREE.Mesh(skyGeo, glassSkylightMat);
      sky.scale.set(1.4, 1, 1.4);
      sky.position.set(center.x + size.x * 0.14, roofY + 0.18, center.z + size.z * 0.1);
      parent.add(pent, sky);
    }
  }
}

/**
 * Replaces low-poly whitebox blobs in `chengdu-community.glb` with clean high-detail local `.glb` assets,
 * razor-sharp vector roads & curbs, collision-free modern streetlamps, and modern plaza landscaping.
 */
export async function decorateChengduScene(
  sceneRoot: THREE.Object3D,
  _map: TownMap,
  decorGroup: THREE.Group,
): Promise<GlbDecorHandle> {
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTex: THREE.Texture[] = [];

  // 1. Razor-sharp vector roads, curbs, plaza stone & markings
  buildCrispUrbanRoadsAndPlaza(decorGroup, ownedGeos, ownedMats, ownedTex);
  buildModernRooftopUnits(sceneRoot, decorGroup, ownedGeos, ownedMats);

  // Collect all trees, bike racks, benches & cinemap street stalls so streetlamps/extra props NEVER clip into them
  const sceneGroup = sceneRoot.getObjectByName('场景') ?? sceneRoot;
  sceneGroup.updateMatrixWorld(true);
  const occupiedSpots: Array<{ x: number; z: number }> = [];
  for (const child of sceneGroup.children) {
    const nm = child.name || '';
    if (/^(树|非机动车停放区|长椅|烧烤摊|面摊|流动小吃车|蛋烘糕车|集市摊位|变电箱|老公房楼)/.test(nm)) {
      const b = new THREE.Box3().setFromObject(child);
      if (isFinite(b.min.x)) {
        occupiedSpots.push({ x: (b.min.x + b.max.x) / 2, z: (b.min.z + b.max.z) / 2 });
      }
    }
  }
  const nightGlowMats = buildCollisionFreeStreetLamps(occupiedSpots, decorGroup, ownedGeos, ownedMats);

  const curbMat = new THREE.MeshStandardMaterial({ color: 0xc8c5be, roughness: 0.7, metalness: 0.04 });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x5c4938, roughness: 0.94, metalness: 0.0 });
  const binBodyMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.38, metalness: 0.55 });
  const binBlueMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45, metalness: 0.15 });
  const binGreenMat = new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.45, metalness: 0.15 });
  const planterRimGeo = new THREE.BoxGeometry(1.75, 0.24, 1.75);
  const planterSoilGeo = new THREE.BoxGeometry(1.45, 0.26, 1.45);
  const longPlanterGeo = new THREE.BoxGeometry(3.2, 0.48, 1.12);
  const binBaseGeo = new THREE.BoxGeometry(0.86, 0.86, 0.44);
  const binCapGeo = new THREE.BoxGeometry(0.38, 0.14, 0.42);
  ownedMats.push(curbMat, soilMat, binBodyMat, binBlueMat, binGreenMat);
  ownedGeos.push(planterRimGeo, planterSoilGeo, longPlanterGeo, binBaseGeo, binCapGeo);

  // 2. Load high-detail local GLB prototypes in parallel
  const loader = new GLTFLoader();
  const protos = new Map<string, THREE.Group>();
  await Promise.allSettled(
    PROTOTYPE_SPECS.map(async (spec) => {
      try {
        const gltf = await loader.loadAsync(`${MODELS_BASE}/${spec.file}`);
        protos.set(spec.key, normalizePrototype(gltf.scene, spec.targetHeightM, spec.key.startsWith('tree_')));
      } catch {
        // Optional model missing
      }
    }),
  );

  const spawn = (key: string, x: number, z: number, rotY = 0, scaleMul = 1, yOffset = 0): boolean => {
    const proto = protos.get(key);
    if (!proto) return false;
    const inst = proto.clone(true);
    inst.position.set(x, yOffset, z);
    inst.rotation.y = rotY;
    if (scaleMul !== 1) inst.scale.multiplyScalar(scaleMul);
    decorGroup.add(inst);
    return true;
  };

  // 3. Replace low-poly blobs in-place
  // Prefer lush green plane & ficus trees with occasional golden ginkgo accents
  const treeKeys = ['tree_plane', 'tree_ficus', 'tree_plane', 'tree_ginkgo'];
  const bikeKeys = ['bike_meituan', 'bike_hellobike', 'bike_qingju'];

  for (const child of sceneGroup.children) {
    const name = child.name || '';
    const box = new THREE.Box3().setFromObject(child);
    if (!isFinite(box.min.x)) continue;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const h = hashIndex(name);

    if (name.startsWith('树')) {
      const key = treeKeys[h % treeKeys.length];
      if (spawn(key, center.x, center.z, (h % 628) / 100, 0.92 + (h % 18) * 0.01)) {
        child.visible = false;
        const rim = new THREE.Mesh(planterRimGeo, curbMat);
        rim.position.set(center.x, 0.12, center.z);
        rim.receiveShadow = true;
        rim.castShadow = true;
        const soil = new THREE.Mesh(planterSoilGeo, soilMat);
        soil.position.set(center.x, 0.135, center.z);
        decorGroup.add(rim, soil);
      }
    } else if (name.startsWith('长椅')) {
      const rotY = size.x >= size.z ? 0 : Math.PI / 2;
      if (spawn('park_bench', center.x, center.z, rotY, 1.05)) {
        child.visible = false;
      }
    } else if (name.startsWith('垃圾桶')) {
      child.visible = false;
      // Sleek modern dual-sorting urban bin (no noisy AI-baked texture artifacts)
      const binGroup = new THREE.Group();
      binGroup.position.set(center.x, 0, center.z);
      binGroup.rotation.y = (h % 2) * (Math.PI / 2);
      const body = new THREE.Mesh(binBaseGeo, binBodyMat);
      body.position.y = 0.43;
      body.castShadow = true;
      body.receiveShadow = true;
      const capL = new THREE.Mesh(binCapGeo, binBlueMat);
      capL.position.set(-0.21, 0.92, 0);
      const capR = new THREE.Mesh(binCapGeo, binGreenMat);
      capR.position.set(0.21, 0.92, 0);
      binGroup.add(body, capL, capR);
      decorGroup.add(binGroup);
    } else if (name.startsWith('非机动车停放区')) {
      // Tidy, well-spaced row of 3 upright shared bikes (zero overlapping or clipping)
      const alongX = size.x >= size.z;
      const count = 3;
      const spacing = 1.05;
      for (let i = 0; i < count; i++) {
        const offset = (i - (count - 1) / 2) * spacing;
        const bx = alongX ? center.x + offset : center.x;
        const bz = alongX ? center.z : center.z + offset;
        const bKey = bikeKeys[(h + i) % bikeKeys.length];
        spawn(bKey, bx, bz, alongX ? Math.PI / 2 : 0, 0.95);
      }
    } else if (name === '伤心凉粉三轮车') {
      if (spawn('bingfen_tricycle', center.x, center.z, 0.4, 1.0)) {
        child.visible = false;
      }
    } else if (/小车|推车/.test(name)) {
      if (spawn('snack_cart', center.x, center.z, (h % 4) * 0.5, 0.95)) {
        child.visible = false;
      }
    }
  }

  // 4. Clean curated plaza & street life accents
  spawn('teahouse_mahjong', -50, -51.5, 0.15, 1.05);
  spawn('teahouse_mahjong', -45.5, -51.5, 0.4, 1.05);
  spawn('teahouse_mahjong', 50, -51.5, -0.15, 1.05);
  spawn('teahouse_mahjong', 45.5, -51.5, -0.4, 1.05);

  const plazaPlanters: ReadonlyArray<[number, number, number]> = [
    [-16, -15, 0],
    [16, -15, 0],
    [-16, -42, 0],
    [16, -42, 0],
    [-34, -27, Math.PI / 2],
    [34, -27, Math.PI / 2],
  ];
  for (const [px, pz, rotY] of plazaPlanters) {
    const boxMesh = new THREE.Mesh(longPlanterGeo, curbMat);
    boxMesh.position.set(px, 0.24, pz);
    boxMesh.rotation.y = rotY;
    boxMesh.castShadow = true;
    boxMesh.receiveShadow = true;
    decorGroup.add(boxMesh);
    const dx = Math.cos(rotY) * 0.85;
    const dz = -Math.sin(rotY) * 0.85;
    spawn('shrub_bougainvillea', px, pz, rotY, 0.95, 0.42);
    spawn('shrub_boxwood', px - dx, pz - dz, rotY, 0.9, 0.4);
    spawn('shrub_boxwood', px + dx, pz + dz, rotY, 0.9, 0.4);
  }

  spawn('fitness_walker', 25, -31, 0, 1.0);
  spawn('fitness_walker', 28.5, -31, Math.PI, 1.0);

  const isClear = (x: number, z: number, minDist = 3.6) =>
    !occupiedSpots.some((p) => Math.hypot(p.x - x, p.z - z) < minDist);

  if (isClear(-24, -8.5)) spawn('bus_stop', -24, -8.5, 0, 1.0);
  if (isClear(24, 10.6)) spawn('bus_stop', 24, 10.6, Math.PI, 1.0);
  if (isClear(-41.5, -56)) spawn('parcel_locker', -41.5, -56, Math.PI / 2, 1.0);
  if (isClear(41.5, -56)) spawn('parcel_locker', 41.5, -56, -Math.PI / 2, 1.0);
  if (isClear(56, 22, 4.2)) spawn('police_car', 56, 22, 0, 1.05);

  return {
    setNightFactor(night: number) {
      const clamped = Math.max(0, Math.min(1, night));
      for (const m of nightGlowMats) {
        m.emissiveIntensity = 0.25 + clamped * 2.2;
      }
    },
    dispose() {
      ownedGeos.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
      ownedTex.forEach((t) => t.dispose());
    },
  };
}
