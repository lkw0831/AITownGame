import rawManifest from './scenes/chengdu-community.manifest.json' with { type: 'json' };
import type {
  Building,
  BuildingCategory,
  BuildingPreset,
  Facing,
  GlbLightbox,
  GlbSceneMeta,
  InteractionType,
  Landmark,
  Point,
  Prop,
  TownMap,
  Zone,
} from './schema.js';

export interface GlbManifestBuilding {
  id: string;
  name: string;
  kind: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  centerX: number;
  centerZ: number;
  entranceX: number;
  entranceZ: number;
  entranceFacing: Facing;
}

export interface GlbManifestSeat {
  id: string;
  label: string;
  x: number;
  z: number;
  benchX: number;
  benchZ: number;
  facing: Facing;
}

export interface GlbSceneManifest {
  slug: string;
  modelUrl: string;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  cellSizeMeters: number;
  cols: number;
  rows: number;
  walkableBitsBase64: string;
  buildings: GlbManifestBuilding[];
  lightboxes: GlbLightbox[];
  seats: GlbManifestSeat[];
}

export const CHENGDU_GLB_MANIFEST = rawManifest as GlbSceneManifest;

/** 40 px/m matches legacy ISO_GRID.pxPerMeter (39.22) within 2%, keeping walk speeds and interaction radii identical. */
export const GLB_PX_PER_METER = 40;
export const GLB_MAP_VERSION = 'glb-0.2.0';

/** Landmarks where residents step inside closed building shells (室内隐身态) once arrived. */
export const GLB_INDOORS_LANDMARK_IDS = new Set<string>([
  'lm_apt3_1f_home',
  'lm_apt3_2f_home',
  'lm_guihua_1f_home',
  'lm_guihua_2f_home',
  'lm_wenxin_1f_home',
  'lm_wenxin_2f_home',
  'lm_highrise_2f_studio',
  'lm_office_2f_desk',
  'lm_bank_counter',
  'lm_hospital_clinic',
  'lm_mall_1f_supermarket',
]);

export function decodeWalkableBitset(base64: string, totalCells: number): Uint8Array {
  let bytes: Uint8Array;
  if (typeof Buffer !== 'undefined') {
    bytes = Buffer.from(base64, 'base64');
  } else {
    const binStr = atob(base64);
    bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  }
  const out = new Uint8Array(totalCells);
  for (let i = 0; i < totalCells; i++) {
    out[i] = (bytes[i >> 3] & (1 << (i & 7))) !== 0 ? 1 : 0;
  }
  return out;
}

export function glbWorldToMap(
  meta: Pick<GlbSceneMeta, 'bounds' | 'pxPerMeter'>,
  worldX: number,
  worldZ: number,
): Point {
  return {
    x: Math.round((worldX - meta.bounds.minX) * meta.pxPerMeter),
    y: Math.round((worldZ - meta.bounds.minZ) * meta.pxPerMeter),
  };
}

export function glbMapToWorld(
  meta: Pick<GlbSceneMeta, 'bounds' | 'pxPerMeter'>,
  mapX: number,
  mapY: number,
): { x: number; z: number } {
  return {
    x: meta.bounds.minX + mapX / meta.pxPerMeter,
    z: meta.bounds.minZ + mapY / meta.pxPerMeter,
  };
}

/**
 * Unified map-to-meters helper: uses exact linear coordinates in GLB mode,
 * or falls back to null when callers should use legacy `screenToIso`.
 */
export function mapToGlbMeters(
  map: Pick<TownMap, 'meta'>,
  mapX: number,
  mapY: number,
): { u: number; w: number } | null {
  const glb = map.meta.glbScene;
  if (!glb) return null;
  const p = glbMapToWorld(glb, mapX, mapY);
  return { u: p.x, w: p.z };
}

/** BFS flood-fill from the central plaza so every landmark snaps onto the main connected road/plaza network. */
function computeReachableMask(
  manifest: GlbSceneManifest,
  walkable: Uint8Array,
  seedX: number,
  seedZ: number,
): Uint8Array {
  const { bounds, cellSizeMeters, cols, rows } = manifest;
  const total = cols * rows;
  const visited = new Uint8Array(total);
  const start = findNearestWalkableWorld(manifest, walkable, seedX, seedZ, 30);
  const sc = Math.max(0, Math.min(cols - 1, Math.floor((start.x - bounds.minX) / cellSizeMeters)));
  const sr = Math.max(0, Math.min(rows - 1, Math.floor((start.z - bounds.minZ) / cellSizeMeters)));
  const startIdx = sr * cols + sc;
  if (walkable[startIdx] !== 1) return walkable;

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  while (head < tail) {
    const idx = queue[head++];
    const r = Math.floor(idx / cols);
    const c = idx - r * cols;
    if (c + 1 < cols && walkable[idx + 1] === 1 && !visited[idx + 1]) {
      visited[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (c > 0 && walkable[idx - 1] === 1 && !visited[idx - 1]) {
      visited[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (r + 1 < rows && walkable[idx + cols] === 1 && !visited[idx + cols]) {
      visited[idx + cols] = 1;
      queue[tail++] = idx + cols;
    }
    if (r > 0 && walkable[idx - cols] === 1 && !visited[idx - cols]) {
      visited[idx - cols] = 1;
      queue[tail++] = idx - cols;
    }
  }
  return visited;
}

function findNearestWalkableWorld(
  manifest: GlbSceneManifest,
  walkable: Uint8Array,
  worldX: number,
  worldZ: number,
  maxRadiusM = 28,
): { x: number; z: number } {
  const { bounds, cellSizeMeters, cols, rows } = manifest;
  const sc = Math.max(0, Math.min(cols - 1, Math.floor((worldX - bounds.minX) / cellSizeMeters)));
  const sr = Math.max(0, Math.min(rows - 1, Math.floor((worldZ - bounds.minZ) / cellSizeMeters)));
  if (walkable[sr * cols + sc] === 1) return { x: worldX, z: worldZ };
  const maxRing = Math.ceil(maxRadiusM / cellSizeMeters);
  for (let ring = 1; ring <= maxRing; ring++) {
    let best: { x: number; z: number } | null = null;
    let bestD = Infinity;
    for (let dr = -ring; dr <= ring; dr++) {
      for (let dc = -ring; dc <= ring; dc++) {
        if (Math.abs(dr) !== ring && Math.abs(dc) !== ring) continue;
        const nc = sc + dc;
        const nr = sr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        if (walkable[nr * cols + nc] !== 1) continue;
        const wx = bounds.minX + (nc + 0.5) * cellSizeMeters;
        const wz = bounds.minZ + (nr + 0.5) * cellSizeMeters;
        const d = Math.hypot(wx - worldX, wz - worldZ);
        if (d < bestD) {
          bestD = d;
          best = { x: wx, z: wz };
        }
      }
    }
    if (best) return best;
  }
  return { x: worldX, z: worldZ };
}

function mapKindToPreset(kind: string): { preset: BuildingPreset; category: BuildingCategory } {
  switch (kind) {
    case 'office':
      return { preset: 'office_tower', category: 'office_building' };
    case 'cinema':
    case 'retail':
      return { preset: 'mall_complex', category: 'commercial_complex' };
    case 'food':
      return { preset: 'hotpot_restaurant', category: 'commercial_complex' };
    case 'civic':
      return { preset: 'bank', category: 'public_service' };
    default:
      return { preset: 'yulin_scenery_shops', category: 'low_rise_residential' };
  }
}

function facingToDeg(facing: Facing): number {
  if (facing === 'down') return 0;
  if (facing === 'up') return 180;
  if (facing === 'right') return 90;
  return -90;
}

export function createGlbTownMap(manifest: GlbSceneManifest = CHENGDU_GLB_MANIFEST): TownMap {
  const pxPerMeter = GLB_PX_PER_METER;
  const navGridSizePx = Math.round(manifest.cellSizeMeters * pxPerMeter); // 20px = 0.5m exact
  const canvasWidth = manifest.cols * navGridSizePx;
  const canvasHeight = manifest.rows * navGridSizePx;

  const glbScene: GlbSceneMeta = {
    slug: manifest.slug,
    modelUrl: manifest.modelUrl,
    pxPerMeter,
    bounds: manifest.bounds,
    cellSizeMeters: manifest.cellSizeMeters,
    cols: manifest.cols,
    rows: manifest.rows,
    walkableBitsBase64: manifest.walkableBitsBase64,
    lightboxes: manifest.lightboxes,
  };

  const rawWalkable = decodeWalkableBitset(manifest.walkableBitsBase64, manifest.cols * manifest.rows);
  const walkable = computeReachableMask(manifest, rawWalkable, 0, -20);
  const toMap = (x: number, z: number) => glbWorldToMap(glbScene, x, z);
  const snapMap = (x: number, z: number) => {
    const s = findNearestWalkableWorld(manifest, walkable, x, z, 36);
    return toMap(s.x, s.z);
  };

  // Convert all manifest buildings into TownMap buildings (top-down footprint for Minimap & door rosters)
  const buildings: Building[] = manifest.buildings.map((b) => {
    const { preset, category } = mapKindToPreset(b.kind);
    const tl = toMap(b.minX, b.minZ);
    const tr = toMap(b.maxX, b.minZ);
    const br = toMap(b.maxX, b.maxZ);
    const bl = toMap(b.minX, b.maxZ);
    const ent = toMap(b.entranceX, b.entranceZ);
    const w = Math.max(40, Math.round((b.maxX - b.minX) * pxPerMeter));
    const h = Math.max(40, Math.round((b.maxZ - b.minZ) * pxPerMeter));
    return {
      id: b.id,
      name: b.name,
      preset,
      category,
      x: ent.x,
      y: ent.y,
      width: w,
      height: h,
      scale: 1,
      floors: [1],
      occlusionBaselineOffsetY: 0,
      hasInteriorCutaway: false,
      enterable: false,
      compoundId: b.kind === 'residential' ? 'glb_residential' : null,
      cutawayTriggerRect: { offsetX: -w / 2, offsetY: -h / 2, w, h },
      floorBounds: { '1': { offsetX: -w / 2, offsetY: -h / 2, w, h } },
      basePolygon: [tl, tr, br, bl],
      textures: { exterior: null, interior: null, nightGlow: null },
    };
  });

  const byExactName = (needle: string) =>
    manifest.buildings.find((b) => b.name === needle) ??
    manifest.buildings.find((b) => b.name.includes(needle));

  const houses = manifest.buildings
    .filter((b) => b.kind === 'residential')
    .sort((a, b) => a.centerZ - b.centerZ || a.centerX - b.centerX);

  const pickHouse = (idx: number) => houses[idx % Math.max(1, houses.length)];

  const makeLm = (
    id: string,
    name: string,
    source: GlbManifestBuilding | undefined,
    fallbackWorld: [number, number],
    interactionType: InteractionType,
    capacity: number,
    options?: { facing?: Facing; attachBuilding?: boolean; offset?: [number, number] },
  ): Landmark => {
    const wx = (source ? source.entranceX : fallbackWorld[0]) + (options?.offset?.[0] ?? 0);
    const wz = (source ? source.entranceZ : fallbackWorld[1]) + (options?.offset?.[1] ?? 0);
    const pos = snapMap(wx, wz);
    return {
      id,
      name,
      buildingId: options?.attachBuilding && source ? source.id : null,
      floor: 1,
      x: pos.x,
      y: pos.y,
      facing: options?.facing ?? source?.entranceFacing ?? 'down',
      interactionType,
      capacity,
    };
  };

  const heming = byExactName('鹤鸣茶社');
  const yuelai = byExactName('悦来老茶馆');
  const pavilion = byExactName('邻里亭');
  const avenueHotpots = manifest.buildings
    .filter((b) => b.name.includes('火锅店') && b.centerZ > 10)
    .sort((a, b) => a.centerX - b.centerX);
  const hotpot1 = byExactName('玉林路老火锅') ?? avenueHotpots[0];
  const hotpot2 = byExactName('府南河老火锅') ?? avenueHotpots[1] ?? avenueHotpots[0];
  const chuanchuan = byExactName('冒椒火辣手提串串') ?? avenueHotpots[2] ?? byExactName('九眼桥手提串串');
  const cinema = byExactName('锦城影院');
  const supermarket = byExactName('锦江惠民超市');
  const bank = byExactName('蓉城银行玉林社区支行');
  const pharmacy = byExactName('芙蓉大药房');
  const mall = byExactName('锦里汇购物中心');
  const lifePlaza = byExactName('玉林生活广场');
  const bbq = byExactName('何师傅烧烤');
  const office3 = byExactName('美式市中心办公高楼 3');
  const office4 = byExactName('美式市中心办公高楼 4');
  const office2 = byExactName('美式市中心办公高楼 2');
  const bingfenCart = byExactName('伤心凉粉三轮车');
  const eggWaffleCart = byExactName('蛋烘糕小车') ?? byExactName('蛋烘糕车');
  const oldApts = manifest.buildings
    .filter((b) => b.name.startsWith('老公房楼'))
    .sort((a, b) => a.centerZ - b.centerZ || a.centerX - b.centerX);
  const pickHome = (idx: number) =>
    oldApts.length >= 6 ? oldApts[idx % oldApts.length] : pickHouse(idx * 9);

  // Map all 26 resident-referenced landmarks onto real named Chengdu GLB locations (floor = 1 outdoor-first)
  const landmarks: Landmark[] = [
    makeLm('lm_plaza_center', '社区中心广场', pavilion, [0, -18], 'walk', 12, { offset: [0, 6] }),
    makeLm('lm_bulletin_board', '邻里亭社区公告栏', pavilion, [6, -24], 'walk', 6, { offset: [5.5, 1.5] }),
    makeLm('lm_bingfen_stall', '广场冰粉凉粉三轮车', bingfenCart, [-16, -34], 'counter', 4),
    makeLm('lm_teahouse_mj1', '鹤鸣茶社外摆麻将桌', heming, [-50, -51], 'mahjong', 4, { offset: [0, 1.5] }),
    makeLm('lm_teahouse_mj2', '悦来老茶馆外摆茶座', yuelai, [50, -51], 'mahjong', 4, { offset: [0, 1.5] }),
    makeLm('lm_hotpot_1f_hall', '玉林路老火锅坝坝桌', hotpot1, [8, 15], 'seat', 4, { offset: [0, -1.2] }),
    makeLm('lm_hotpot_2f_vip', '府南河老火锅外摆雅座', hotpot2, [22, 15], 'seat', 4, { offset: [0, -1.2] }),
    makeLm('lm_mall_2f_cinema', '锦城影院大屏广场', cinema, [-28, 14], 'seat', 4),
    makeLm('lm_mall_1f_supermarket', '锦江惠民超市', supermarket, [75, 58], 'counter', 4, { attachBuilding: true }),
    makeLm('lm_bank_counter', '蓉城银行玉林支行', bank, [-86, 15], 'counter', 3, { attachBuilding: true }),
    makeLm('lm_hospital_clinic', '芙蓉大药房社区诊所', pharmacy, [-68, 22], 'counter', 3, { attachBuilding: true }),
    makeLm('lm_police_mediation', '玉林生活广场警务站', lifePlaza, [58, 30], 'seat', 4),
    makeLm('lm_office_2f_desk', '中心商务写字楼', office3, [-88, 52], 'seat', 4, { attachBuilding: true }),
    makeLm('lm_highrise_1f_lobby', '高层公寓一楼大厅', office4, [-64, 52], 'walk', 6),
    makeLm('lm_highrise_2f_studio', '高层公寓工作室', office2, [-64, 76], 'bed', 4, { attachBuilding: true }),
    makeLm('lm_yulin_market_hall', '锦里汇购物中心门前', mall, [0, 52], 'walk', 8),
    makeLm('lm_yulin_tavern_bar', '玉林夜宵烧烤小酒馆', bbq, [-85, -36], 'seat', 4),
    makeLm('lm_lane4_corner', '美食街串串转角', chuanchuan, [36, 15], 'walk', 6),
    makeLm('lm_school_gate', '社区文体活动角', lifePlaza, [56, 16], 'walk', 6, { offset: [-2, -12] }),
    makeLm('lm_basketball_court', '广场东侧健身空地', pavilion, [24, -32], 'walk', 8, { offset: [22, -4] }),
    // 6 residential home landmarks distributed across the new 老公房楼 & villa courtyards
    makeLm('lm_apt3_1f_home', '幸福小区1栋老公房', pickHome(0), [-60, -64], 'bed', 4, { attachBuilding: true }),
    makeLm('lm_apt3_2f_home', '幸福小区2栋老公房', pickHome(1), [-22, -64], 'bed', 4, { attachBuilding: true }),
    makeLm('lm_guihua_1f_home', '西院3栋老公房', pickHome(2), [-118, -20], 'bed', 4, { attachBuilding: true }),
    makeLm('lm_guihua_2f_home', '西院4栋老公房', pickHome(3), [-118, 20], 'bed', 4, { attachBuilding: true }),
    makeLm('lm_wenxin_1f_home', '南院5栋老公房', pickHome(4), [-70, 114], 'bed', 4, { attachBuilding: true }),
    makeLm('lm_wenxin_2f_home', '南院6栋老公房', pickHome(5), [20, 114], 'bed', 4, { attachBuilding: true }),
  ];

  // Interactive props: 2 delivery snack pickup points + plaza bulletin board + 28 GLB benches
  const props: Prop[] = [];
  const eggPos = snapMap(eggWaffleCart?.entranceX ?? -10, eggWaffleCart?.entranceZ ?? -20);
  props.push({
    id: 'prop_snack_market',
    name: '广场蛋烘糕小车',
    preset: 'snack_cart',
    buildingId: null,
    floor: 1,
    x: eggPos.x,
    y: eggPos.y,
    width: 80,
    height: 50,
    scale: 1,
    rotationDeg: 0,
    occlusionBaselineOffsetY: 0,
    texture: null,
  });

  const chuanPos = snapMap(chuanchuan?.entranceX ?? 36, chuanchuan?.entranceZ ?? 15);
  props.push({
    id: 'prop_snack_lane4',
    name: '冒椒火辣串串摊',
    preset: 'snack_cart',
    buildingId: null,
    floor: 1,
    x: chuanPos.x,
    y: chuanPos.y,
    width: 80,
    height: 50,
    scale: 1,
    rotationDeg: 0,
    occlusionBaselineOffsetY: 0,
    texture: null,
  });

  const boardLm = landmarks.find((l) => l.id === 'lm_bulletin_board')!;
  props.push({
    id: 'prop_bulletin_board',
    name: '社区公告栏',
    preset: 'bulletin_board',
    buildingId: null,
    floor: 1,
    x: boardLm.x,
    y: boardLm.y,
    width: 88,
    height: 76,
    scale: 1,
    rotationDeg: 0,
    occlusionBaselineOffsetY: 0,
    texture: null,
  });

  for (const s of manifest.seats) {
    const p = snapMap(s.x, s.z);
    props.push({
      id: s.id,
      name: s.label,
      preset: 'bench',
      buildingId: null,
      floor: 1,
      x: p.x,
      y: p.y,
      width: 64,
      height: 32,
      scale: 1,
      rotationDeg: facingToDeg(s.facing),
      occlusionBaselineOffsetY: 0,
      texture: null,
    });
  }

  // Minimap visual zones (central plaza & main cross avenues)
  const rectZone = (
    id: string,
    name: string,
    kind: Zone['kind'],
    x0: number,
    z0: number,
    x1: number,
    z1: number,
  ): Zone => {
    const p0 = toMap(x0, z0);
    const p1 = toMap(x1, z1);
    return {
      id,
      name,
      kind,
      x: p0.x,
      y: p0.y,
      w: Math.max(10, p1.x - p0.x),
      h: Math.max(10, p1.y - p0.y),
    };
  };

  const zones: Zone[] = [
    rectZone('z_glb_plaza', '中心文化广场', 'plaza', -44, -52, 44, -8),
    rectZone('z_glb_ave_ew', '社区东西主街', 'road', -108, -8, 108, 14),
    rectZone('z_glb_ave_ns_w', '西侧商业通道', 'lane', -54, -104, -42, 102),
    rectZone('z_glb_ave_ns_e', '东侧商业通道', 'lane', 42, -104, 54, 102),
  ];

  return {
    meta: {
      townName: '成都生活社区（3D 实景版）',
      version: GLB_MAP_VERSION,
      canvasWidth,
      canvasHeight,
      humanReferenceHeightPx: Math.round(1.7 * pxPerMeter),
      navGridSizePx,
      avatarRadiusPx: 14,
      sceneMode: 'glb',
      glbScene,
    },
    zones,
    buildings,
    props,
    collisionPolygons: [],
    landmarks,
    portals: [],
  };
}
