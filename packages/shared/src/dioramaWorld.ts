import type {
  Building,
  BuildingCategory,
  BuildingPreset,
  Facing,
  GlbSceneMeta,
  InteractionType,
  Landmark,
  Point,
  Prop,
  TownMap,
  Zone,
  ZoneKind,
} from './schema.js';
import {
  DIORAMA_COLLIDERS,
  DIORAMA_WALKABLE_HALF_M,
  dioramaColliderAabb,
  isInB9LakeWater,
} from './dioramaColliders.js';

export const DIORAMA_PX_PER_METER = 40;
const DIORAMA_CELL_SIZE_M = 1.0;
const DIORAMA_SIZE_M = 332;
export const DIORAMA_HALF_M = 166;
export const DIORAMA_MAP_VERSION = 'diorama-0.3.0';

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

export function mapToGlbMeters(
  map: TownMap,
  mapX: number,
  mapY: number,
): { u: number; w: number } {
  const glb = map.meta.glbScene;
  if (glb) {
    const p = glbMapToWorld(glb, mapX, mapY);
    return { u: p.x, w: p.z };
  }
  return {
    u: -DIORAMA_HALF_M + mapX / DIORAMA_PX_PER_METER,
    w: -DIORAMA_HALF_M + mapY / DIORAMA_PX_PER_METER,
  };
}

/** Landmarks where residents step inside closed residential/office towers (室内隐身态) upon arrival. */
export const DIORAMA_INDOORS_LANDMARK_IDS = new Set<string>([
  'lm_apt3_1f_home',
  'lm_apt3_2f_home',
  'lm_guihua_1f_home',
  'lm_guihua_2f_home',
  'lm_wenxin_1f_home',
  'lm_wenxin_2f_home',
  'lm_highrise_2f_studio',
  'lm_office_2f_desk',
  'lm_bank_counter',
  'lm_mall_2f_cinema',
  'lm_mixc_mall',
]);

function encodeBitsetBase64(bits: Uint8Array): string {
  const byteLen = Math.ceil(bits.length / 8);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) bytes[i >> 3] |= 1 << (i & 7);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Bake deterministic 1.0m Diorama NavGrid (332×332 cells):
 * - Open across sidewalks, plazas, grass lawns, greenery, all 4 main avenues, and the outer ring boulevard
 *   up to `±DIORAMA_WALKABLE_HALF_M` (flush inside the outer perimeter wall curb).
 * - Blocks B9 lake water (except timber boardwalk & viewing deck) and every solid blocking collider in
 *   `DIORAMA_COLLIDERS` (buildings, B1 water pool, B5 pond, high fences, zombiePark, vehicles, shelters, tree trunks).
 * - Re-opens the 20 hollow-shop doorway corridors, then BFS flood-fills from B5 plaza (0, 0)
 *   so disconnected pockets are culled.
 */
function bakeDioramaWalkableGrid(): Uint8Array {
  const cols = DIORAMA_SIZE_M;
  const rows = DIORAMA_SIZE_M;
  const raw = new Uint8Array(cols * rows);

  const blockers = DIORAMA_COLLIDERS.filter((c) => c.blocking).map((c) => {
    const box = dioramaColliderAabb(c);
    const pad = c.kind === 'building' ? 0.35 : 0.25;
    return { ...box, pad, round: c.round === true, cx: c.x, cz: c.z, r: c.w / 2 + pad };
  });

  for (let r = 0; r < rows; r++) {
    const wz = -DIORAMA_HALF_M + r + 0.5;
    for (let c = 0; c < cols; c++) {
      const wx = -DIORAMA_HALF_M + c + 0.5;

      // Stay cleanly inside the outer perimeter garden wall & raised flowerbed curb (±161.0m)
      if (Math.abs(wx) > DIORAMA_WALKABLE_HALF_M || Math.abs(wz) > DIORAMA_WALKABLE_HALF_M) continue;

      // Block B9 Waterfront Lake water (keep bank-to-bank timber boardwalk & viewing deck walkable)
      if (isInB9LakeWater(wx, wz)) continue;

      // Block solid physical obstacles (buildings, water pools, high fences, zombiePark, vehicles, shelters, tree trunks)
      let blocked = false;
      for (const b of blockers) {
        if (b.round) {
          if (Math.hypot(wx - b.cx, wz - b.cz) <= b.r) {
            blocked = true;
            break;
          }
        } else if (
          wx >= b.minX - b.pad &&
          wx <= b.maxX + b.pad &&
          wz >= b.minZ - b.pad &&
          wz <= b.maxZ + b.pad
        ) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        raw[r * cols + c] = 1;
      }
    }
  }

  // 门洞走廊：阻挡之后再重新置为可走，让玩家与居民能走进 20 间真掏空商铺
  for (const c of DIORAMA_COLLIDERS) {
    if (c.kind !== 'doorway') continue;
    const box = dioramaColliderAabb(c);
    const c0 = Math.max(0, Math.floor(box.minX + DIORAMA_HALF_M));
    const c1 = Math.min(cols - 1, Math.ceil(box.maxX + DIORAMA_HALF_M) - 1);
    const r0 = Math.max(0, Math.floor(box.minZ + DIORAMA_HALF_M));
    const r1 = Math.min(rows - 1, Math.ceil(box.maxZ + DIORAMA_HALF_M) - 1);
    for (let r = r0; r <= r1; r++) {
      for (let cc = c0; cc <= c1; cc++) {
        const wx = -DIORAMA_HALF_M + cc + 0.5;
        const wz = -DIORAMA_HALF_M + r + 0.5;
        if (wx >= box.minX && wx <= box.maxX && wz >= box.minZ && wz <= box.maxZ) raw[r * cols + cc] = 1;
      }
    }
  }

  // BFS flood-fill from B5 center (0, 0) to guarantee 1 single connected navigation graph
  const reachable = new Uint8Array(cols * rows);
  const startC = DIORAMA_HALF_M;
  const startR = DIORAMA_HALF_M;
  const startIdx = startR * cols + startC;
  const queue = new Int32Array(cols * rows);
  let head = 0;
  let tail = 0;
  if (raw[startIdx] === 1) {
    reachable[startIdx] = 1;
    queue[tail++] = startIdx;
  }
  while (head < tail) {
    const idx = queue[head++];
    const r = Math.floor(idx / cols);
    const c = idx - r * cols;
    if (c + 1 < cols && raw[idx + 1] === 1 && !reachable[idx + 1]) {
      reachable[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (c > 0 && raw[idx - 1] === 1 && !reachable[idx - 1]) {
      reachable[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (r + 1 < rows && raw[idx + cols] === 1 && !reachable[idx + cols]) {
      reachable[idx + cols] = 1;
      queue[tail++] = idx + cols;
    }
    if (r > 0 && raw[idx - cols] === 1 && !reachable[idx - cols]) {
      reachable[idx - cols] = 1;
      queue[tail++] = idx - cols;
    }
  }
  return reachable;
}

function snapToWalkableWorld(
  walkable: Uint8Array,
  wx: number,
  wz: number,
  maxRadiusM = 20,
): { x: number; z: number } {
  const cols = DIORAMA_SIZE_M;
  const rows = DIORAMA_SIZE_M;
  const sc = Math.max(0, Math.min(cols - 1, Math.floor(wx + DIORAMA_HALF_M)));
  const sr = Math.max(0, Math.min(rows - 1, Math.floor(wz + DIORAMA_HALF_M)));
  if (walkable[sr * cols + sc] === 1) return { x: wx, z: wz };
  for (let ring = 1; ring <= maxRadiusM; ring++) {
    let best: { x: number; z: number } | null = null;
    let bestD = Infinity;
    for (let dr = -ring; dr <= ring; dr++) {
      for (let dc = -ring; dc <= ring; dc++) {
        if (Math.abs(dr) !== ring && Math.abs(dc) !== ring) continue;
        const nc = sc + dc;
        const nr = sr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        if (walkable[nr * cols + nc] !== 1) continue;
        const cx = -DIORAMA_HALF_M + nc + 0.5;
        const cz = -DIORAMA_HALF_M + nr + 0.5;
        const d = Math.hypot(cx - wx, cz - wz);
        if (d < bestD) {
          bestD = d;
          best = { x: cx, z: cz };
        }
      }
    }
    if (best) return best;
  }
  return { x: 0, z: 0 };
}

interface DioramaBuildingSpec {
  id: string;
  name: string;
  preset: BuildingPreset;
  category: BuildingCategory;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  facing: Facing;
  doorX: number;
  doorZ: number;
  enterable?: boolean;
}

const DIORAMA_BUILDINGS: DioramaBuildingSpec[] = [
  // 4 Residential Compounds (Housing all 20 AI residents!)
  { id: 'bldg_nanxiang_1', name: '南巷一号院（红砖洋房）', preset: 'street_shops', category: 'low_rise_residential', minX: 6, maxX: 40, minZ: 68, maxZ: 82, height: 12, facing: 'up', doorX: 23, doorZ: 64.5 },
  { id: 'bldg_nanxiang_2', name: '南巷二号院（米白洋房）', preset: 'street_shops', category: 'low_rise_residential', minX: 6, maxX: 40, minZ: 91, maxZ: 105, height: 12, facing: 'up', doorX: 23, doorZ: 87.5 },
  { id: 'bldg_wutong_apt', name: '梧桐公寓（7F双子楼）', preset: 'apt_highrise', category: 'high_rise_residential', minX: -40, maxX: -4, minZ: 67, maxZ: 106, height: 24, facing: 'up', doorX: -12, doorZ: 63.5 },
  { id: 'bldg_xiangyang_apt', name: '向阳退台花园公寓', preset: 'street_shops', category: 'low_rise_residential', minX: -97, maxX: -67, minZ: 67, maxZ: 139, height: 17, facing: 'right', doorX: -63.5, doorZ: 102 },
  // B1 Office & Print
  { id: 'bldg_office', name: '天府科创中心', preset: 'office_tower', category: 'office_building', minX: -140, maxX: -98, minZ: -136, maxZ: -98, height: 39, facing: 'down', doorX: -119, doorZ: -94.5 },
  { id: 'bldg_print', name: '极速图文打印', preset: 'street_shops', category: 'commercial_complex', minX: -89, maxX: -65, minZ: -137, maxZ: -119, height: 8, facing: 'right', doorX: -62.5, doorZ: -128 },
  // B2 Mall, IMAX Cinema, Cake Shop
  { id: 'bldg_mixc', name: '锦城万象汇商场', preset: 'mall_complex', category: 'commercial_complex', minX: -41, maxX: 9, minZ: -138, maxZ: -90, height: 18, facing: 'down', doorX: -6, doorZ: -86.5 },
  { id: 'bldg_cinema', name: '太平洋IMAX影城', preset: 'mall_complex', category: 'commercial_complex', minX: 15, maxX: 41, minZ: -137, maxZ: -91, height: 16, facing: 'down', doorX: 28, doorZ: -86.5 },
  { id: 'bldg_bakery', name: '甜心法式蛋糕坊', preset: 'street_shops', category: 'commercial_complex', minX: -40, maxX: -8, minZ: -79, maxZ: -65, height: 8, facing: 'down', doorX: -24, doorZ: -62.5 },
  // B3 Concert Hall, Teahouse, Bookstore, Flower Shop
  { id: 'bldg_concert', name: '蓉城现代音乐厅', preset: 'mall_complex', category: 'public_service', minX: 63, maxX: 113, minZ: -139, maxZ: -95, height: 18, facing: 'down', doorX: 88, doorZ: -91.5 },
  { id: 'bldg_teahouse', name: '竹韵茶社', preset: 'street_shops', category: 'commercial_complex', minX: 124, maxX: 142, minZ: -135, maxZ: -101, height: 6, facing: 'down', doorX: 133, doorZ: -97.5 },
  { id: 'bldg_bookstore', name: '知行独立书店', preset: 'street_shops', category: 'commercial_complex', minX: 70, maxX: 114, minZ: -82, maxZ: -66, height: 9, facing: 'down', doorX: 92, doorZ: -62.5 },
  { id: 'bldg_flower', name: '四季阳光花店', preset: 'street_shops', category: 'commercial_complex', minX: 117, maxX: 139, minZ: -81, maxZ: -67, height: 6, facing: 'down', doorX: 128, doorZ: -62.5 },
  // B4 Wet Market & Street Shops
  { id: 'bldg_market', name: '成都综合农贸市场', preset: 'street_shops', category: 'commercial_complex', minX: -142, maxX: -88, minZ: -36, maxZ: 6, height: 13, facing: 'down', doorX: -115, doorZ: 10.5 },
  { id: 'bldg_barber', name: '老街理发店', preset: 'street_shops', category: 'commercial_complex', minX: -82, maxX: -64, minZ: -37, maxZ: -19, height: 8, facing: 'right', doorX: -61.5, doorZ: -28 },
  { id: 'bldg_baby', name: '暖心母婴生活馆', preset: 'street_shops', category: 'commercial_complex', minX: -82, maxX: -64, minZ: -13, maxZ: 5, height: 8, facing: 'right', doorX: -61.5, doorZ: -4 },
  { id: 'bldg_hardware', name: '老张五金建材', preset: 'street_shops', category: 'commercial_complex', minX: -143, maxX: -119, minZ: 19, maxZ: 39, height: 8, facing: 'down', doorX: -131, doorZ: 42.5 },
  { id: 'bldg_lottery', name: '中国福利彩票店', preset: 'street_shops', category: 'commercial_complex', minX: -114, maxX: -92, minZ: 19, maxZ: 39, height: 8, facing: 'down', doorX: -103, doorZ: 42.5 },
  { id: 'bldg_pawn', name: '聚宝斋典当行', preset: 'street_shops', category: 'commercial_complex', minX: -87, maxX: -65, minZ: 19, maxZ: 39, height: 8, facing: 'down', doorX: -76, doorZ: 42.5 },
  // B5 Center Café & 24H Store
  { id: 'bldg_cafe', name: '云朵咖啡烘焙', preset: 'street_shops', category: 'commercial_complex', minX: 14, maxX: 38, minZ: -33, maxZ: -11, height: 9, facing: 'down', doorX: 26, doorZ: -7.5 },
  { id: 'bldg_conv24', name: '24H邻里便利店', preset: 'street_shops', category: 'commercial_complex', minX: 19, maxX: 40, minZ: 11, maxZ: 38, height: 9, facing: 'left', doorX: 15.5, doorZ: 24.5 },
  // B6 Chengdu Food Street & Supermarket
  { id: 'bldg_hotpot', name: '老成都火锅', preset: 'hotpot_restaurant', category: 'commercial_complex', minX: 67, maxX: 95, minZ: -34, maxZ: -12, height: 13, facing: 'down', doorX: 81, doorZ: -8.5 },
  { id: 'bldg_ranmian', name: '正宗宜宾燃面', preset: 'street_shops', category: 'commercial_complex', minX: 103, maxX: 121, minZ: -35, maxZ: -11, height: 8, facing: 'down', doorX: 112, doorZ: -7.5 },
  { id: 'bldg_qiaojiao', name: '乐山跷脚牛肉', preset: 'street_shops', category: 'commercial_complex', minX: 126, maxX: 144, minZ: -35, maxZ: -11, height: 8, facing: 'down', doorX: 135, doorZ: -7.5 },
  { id: 'bldg_snacks', name: '冰粉糖水·锅盔·冷锅串串', preset: 'street_shops', category: 'commercial_complex', minX: 67, maxX: 95, minZ: 5, maxZ: 39.5, height: 8, facing: 'left', doorX: 63.5, doorZ: 12 },
  { id: 'bldg_supermarket', name: '惠民大型生鲜超市', preset: 'mall_complex', category: 'commercial_complex', minX: 104.5, maxX: 142.5, minZ: 5.5, maxZ: 37.5, height: 10, facing: 'up', doorX: 123.5, doorZ: 2.0 },
  // B7 Tutoring & Starlight Music Courtyard
  { id: 'bldg_tutor', name: '启明星综合教培中心', preset: 'street_shops', category: 'public_service', minX: -141, maxX: -111, minZ: 66, maxZ: 98, height: 15, facing: 'right', doorX: -107.5, doorZ: 82 },
  { id: 'bldg_music_courtyard', name: '拾光音乐小院', preset: 'street_shops', category: 'public_service', minX: -140.5, maxX: -111.5, minZ: 106.5, maxZ: 140.5, height: 6, facing: 'right', doorX: -111.5, doorZ: 123.5 },
  // B8 Bottom Shops
  { id: 'bldg_pharmacy', name: '惠民大药房（中医角）', preset: 'hospital', category: 'public_service', minX: -41.5, maxX: -22.5, minZ: 121, maxZ: 139, height: 8, facing: 'down', doorX: -32, doorZ: 142.5 },
  { id: 'bldg_pet', name: '萌宠生活馆', preset: 'street_shops', category: 'commercial_complex', minX: -20.5, maxX: -1.5, minZ: 121, maxZ: 139, height: 8, facing: 'down', doorX: -11, doorZ: 142.5 },
  { id: 'bldg_laundry', name: '洁净干洗店', preset: 'street_shops', category: 'commercial_complex', minX: 1.5, maxX: 20.5, minZ: 121, maxZ: 139, height: 8, facing: 'down', doorX: 11, doorZ: 142.5 },
  { id: 'bldg_express', name: '幸福快递驿站', preset: 'street_shops', category: 'commercial_complex', minX: 22.5, maxX: 41.5, minZ: 121, maxZ: 139, height: 8, facing: 'down', doorX: 32, doorZ: 142.5 },
];

const DIORAMA_BENCH_SEATS: Array<{ id: string; label: string; x: number; z: number; rotDeg: number }> = [
  { id: 'seat_park_w', label: '口袋公园木长椅', x: -26, z: 21.4, rotDeg: 0 },
  { id: 'seat_park_e', label: '口袋公园东侧长椅', x: 6, z: 22, rotDeg: 180 },
  { id: 'seat_court_s', label: '街角篮球场观赛长椅', x: -20, z: -2.5, rotDeg: 180 },
  { id: 'seat_cafe_out', label: '云朵咖啡外摆座', x: 22, z: -6.5, rotDeg: 0 },
  { id: 'seat_mall_plaza', label: '万象汇广场休闲椅', x: -10, z: -85, rotDeg: 0 },
  { id: 'seat_cinema_plaza', label: '太平洋影城广场椅', x: 26, z: -85, rotDeg: 0 },
  { id: 'seat_concert_plaza', label: '音乐厅广场休闲椅', x: 88, z: -88, rotDeg: 0 },
  { id: 'seat_teahouse_out', label: '竹韵茶社竹椅', x: 132, z: -96, rotDeg: 0 },
  { id: 'seat_food_street', label: '美食街休息长椅', x: 96, z: -4, rotDeg: 0 },
  { id: 'seat_waterfront_w', label: '滨水公园湖畔长椅', x: 74, z: 105, rotDeg: 90 },
  { id: 'seat_waterfront_n', label: '滨水跑道北岸长椅', x: 96, z: 74, rotDeg: 0 },
  { id: 'seat_nanxiang_yard', label: '南巷洋房院落长椅', x: 16, z: 64, rotDeg: 0 },
  // 拾光音乐小院院内卡座（朝西面向驻唱主舞台）
  { id: 'seat_courtyard_1', label: '拾光小院前排听歌座', x: -121, z: 118.5, rotDeg: -90 },
  { id: 'seat_courtyard_2', label: '拾光小院前排C位座', x: -121, z: 123.5, rotDeg: -90 },
  { id: 'seat_courtyard_3', label: '拾光小院前排暖灯座', x: -121, z: 128.5, rotDeg: -90 },
  { id: 'seat_courtyard_4', label: '拾光小院后排听歌座', x: -116.5, z: 118.5, rotDeg: -90 },
  { id: 'seat_courtyard_5', label: '拾光小院后排休闲座', x: -116.5, z: 123.5, rotDeg: -90 },
  { id: 'seat_courtyard_6', label: '拾光小院后排角座', x: -116.5, z: 128.5, rotDeg: -90 },
];

/**
 * Spatial & neighborhood flavor guide injected into every NPC's LLM prompt in `diorama` mode
 * so all 20 residents naturally know every block, street, shop, park & neighbor compound.
 */
export const DIORAMA_NEIGHBORHOOD_GUIDE = [
  '【成都烟火九宫格社区实景风貌（东西南北 332m×332m，由两条横向大道、两条纵向大道与四周外环大道围成九大街区，道路、广场、草地与绿化皆可自由穿行）】：',
  '- 正中核心（B5 街角活力区）：西侧是露天街角篮球场和绿树成荫的口袋公园（夜市坝坝舞、高空穿越机起降坪），北沿北大街设有街区跑酷起点与蓉城卡丁车发车区，东侧是云朵咖啡烘焙与 24H 邻里便利店。',
  '- 正北商圈（B2 万象影城商圈）：锦城万象汇商场、太平洋 IMAX 影城（免费放映大片）、甜心法式蛋糕坊；紧贴影城南侧与蛋糕坊东侧还圈建着社区猎奇地标「远古丧尸园」（30×19m 双层高墙倒刺铁网封闭区，里头关着 30 只跑不出来的古蜀远古丧尸，门口可隔栏敲门/扔生肉/火锅底料/鞭炮逗尸，东南角建有 4.8 米开放式木质守园瞭望台供街坊登台 3D 实景打丧尸守铁门）。',
  '- 西北办公（B1 科创办公区）：12 层天府科创中心写字楼（1 楼含金融网点）、极速图文打印、轻食小吃与雕塑水景广场。',
  '- 东北文艺（B3 音乐人文广场）：蓉城现代音乐厅、竹韵茶社、知行独立书店和四季阳光花店。',
  '- 正西便民（B4 农贸便民街）：拱顶成都综合农贸市场，以及老街理发店、暖心母婴生活馆、老张五金建材、中国福利彩票店、聚宝斋典当行。',
  '- 正东美食（B6 成都美食与超市街）：老成都火锅、正宗宜宾燃面、乐山跷脚牛肉、冰粉糖水铺、军屯锅盔、冷锅串串，东南角是惠民大型生鲜超市。',
  '- 西南学区公寓（B7 教培退台住区）：北侧是启明星综合教培中心，西南角是全天有男女驻场歌手一首接一首唱歌、三五街坊围坐听歌的半开放庭院地标「拾光音乐小院」（带露天雨棚舞台、暖光吧台与院内木卡座），东侧是 5 层向阳退台花园公寓（住着骑手阿飞、冰粉小宝、廖老板、老谭）。',
  '- 正南居住院落（B8 院落住宅区）：西侧 7 层梧桐公寓双子楼（住着程序员小陈、晓雨、小孙柜员、唐糖、沈薇），东侧是南巷一号院红砖洋房（张嬢嬢、乐乐、王老板、刘大爷、陈二姐、吴婆婆）和南巷二号院米白洋房（周片警、李大夫、赵姐、赵小满、何老师），南沿街带惠民大药房中医角、萌宠生活馆、洁净干洗店与幸福快递驿站。',
  '- 东南公园（B9 滨水慢跑公园）：环湖红色塑胶慢跑道、木栈桥、垂柳湖面与大拱顶体育馆。',
].join('\n');

let cachedDioramaMap: TownMap | null = null;

export function createDioramaTownMap(): TownMap {
  if (cachedDioramaMap) {
    return structuredClone(cachedDioramaMap);
  }

  const pxPerMeter = DIORAMA_PX_PER_METER;
  const cols = DIORAMA_SIZE_M;
  const rows = DIORAMA_SIZE_M;
  const navGridSizePx = Math.round(DIORAMA_CELL_SIZE_M * pxPerMeter); // 40px = 1.0m
  const canvasWidth = cols * navGridSizePx;
  const canvasHeight = rows * navGridSizePx;

  const walkable = bakeDioramaWalkableGrid();
  const walkableBitsBase64 = encodeBitsetBase64(walkable);

  const glbScene: GlbSceneMeta = {
    slug: 'chengdu-diorama-300m',
    modelUrl: 'procedural://diorama-300m',
    pxPerMeter,
    bounds: {
      minX: -DIORAMA_HALF_M,
      maxX: DIORAMA_HALF_M,
      minZ: -DIORAMA_HALF_M,
      maxZ: DIORAMA_HALF_M,
    },
    cellSizeMeters: DIORAMA_CELL_SIZE_M,
    cols,
    rows,
    walkableBitsBase64,
    lightboxes: [],
  };

  const toMap = (wx: number, wz: number) => glbWorldToMap(glbScene, wx, wz);
  const toSafeMap = (wx: number, wz: number) => {
    const snapped = snapToWalkableWorld(walkable, wx, wz, 22);
    return toMap(snapped.x, snapped.z);
  };

  // 烘焙自检：原始坐标必须落在可走格，否则 toSafeMap 会把它们静默挪走（只告警，不 throw）
  const rawCheck: Array<{ id: string; wx: number; wz: number }> = [];
  const checkRaw = (id: string, wx: number, wz: number) => {
    const c = Math.floor(wx + DIORAMA_HALF_M);
    const r = Math.floor(wz + DIORAMA_HALF_M);
    const ok = c >= 0 && c < cols && r >= 0 && r < rows && walkable[r * cols + c] === 1;
    if (!ok) rawCheck.push({ id, wx, wz });
  };

  const makeZone = (id: string, name: string, kind: ZoneKind, x1: number, z1: number, x2: number, z2: number): Zone => {
    const tl = toMap(x1, z1);
    const br = toMap(x2, z2);
    return {
      id,
      name,
      kind,
      x: tl.x,
      y: tl.y,
      w: Math.max(40, br.x - tl.x),
      h: Math.max(40, br.y - tl.y),
    };
  };

  const zones: Zone[] = [
    // Main 4 avenues + outer perimeter ring boulevard on minimap
    makeZone('zone_ring_n', '北外环大道', 'road', -162, -162, 162, -150),
    makeZone('zone_ring_s', '南外环大道', 'road', -162, 150, 162, 162),
    makeZone('zone_ring_w', '西外环大道', 'road', -162, -162, -150, 162),
    makeZone('zone_ring_e', '东外环大道', 'road', 150, -162, 162, 162),
    makeZone('zone_road_n', '北纬大道', 'road', -162, -58, 162, -46),
    makeZone('zone_road_s', '南纬大道', 'road', -162, 46, 162, 58),
    makeZone('zone_road_w', '西经大道', 'road', -58, -162, -46, 162),
    makeZone('zone_road_e', '东经大道', 'road', 46, -162, 58, 162),
    // 9 named districts
    makeZone('zone_b1', 'B1 科创办公区', 'plaza', -146, -146, -60, -60),
    makeZone('zone_b2', 'B2 万象影城商圈', 'plaza', -44, -146, 44, -60),
    makeZone('zone_b3', 'B3 音乐人文广场', 'teahouse_yard', 60, -146, 146, -60),
    makeZone('zone_b4', 'B4 农贸便民街', 'sidewalk', -146, -44, -60, 44),
    makeZone('zone_b5_court', '街角篮球场', 'basketball_court', -38, -38, -4, -6),
    makeZone('zone_b5', 'B5 中心街角广场', 'fitness_square', -44, 6, 44, 44),
    makeZone('zone_b6', 'B6 成都美食与超市街', 'sidewalk', 60, -44, 146, 44),
    makeZone('zone_b7', 'B7 教培与向阳退台公寓', 'courtyard', -146, 60, -60, 146),
    makeZone('zone_b8', 'B8 梧桐公寓与南巷洋房区', 'courtyard', -44, 60, 44, 146),
    makeZone('zone_b9', 'B9 滨水慢跑公园', 'school_track', 64, 64, 144, 144),
  ];

  const buildings: Building[] = DIORAMA_BUILDINGS.map((b) => {
    const tl = toMap(b.minX, b.minZ);
    const br = toMap(b.maxX, b.maxZ);
    const width = Math.max(40, br.x - tl.x);
    const height = Math.max(40, br.y - tl.y);
    const center = toMap((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2);
    const relRect = {
      offsetX: Math.round(-width / 2),
      offsetY: Math.round(-height / 2),
      w: width,
      h: height,
    };
    return {
      id: b.id,
      name: b.name,
      category: b.category,
      preset: b.preset,
      x: center.x,
      y: center.y,
      width,
      height,
      scale: 1,
      floors: [1],
      occlusionBaselineOffsetY: 0,
      hasInteriorCutaway: false,
      enterable: b.enterable ?? true,
      cutawayTriggerRect: relRect,
      floorBounds: { '1': relRect },
      basePolygon: [
        { x: tl.x, y: tl.y },
        { x: br.x, y: tl.y },
        { x: br.x, y: br.y },
        { x: tl.x, y: br.y },
      ],
      textures: { exterior: null, interior: null, nightGlow: null },
    };
  });

  const props: Prop[] = DIORAMA_BENCH_SEATS.map((s) => {
    checkRaw(s.id, s.x, s.z);
    const p = toSafeMap(s.x, s.z);
    return {
      id: `prop_${s.id}`,
      name: s.label,
      preset: 'bench',
      buildingId: null,
      floor: 1,
      x: p.x,
      y: p.y,
      width: 64,
      height: 28,
      scale: 1,
      rotationDeg: s.rotDeg,
      occlusionBaselineOffsetY: 0,
      texture: null,
    };
  });

  const addLm = (
    id: string,
    name: string,
    wx: number,
    wz: number,
    buildingId: string | null = null,
    facing: Facing = 'down',
    interactionType: InteractionType = 'walk',
    capacity = 6,
  ): Landmark => {
    checkRaw(id, wx, wz);
    const p = toSafeMap(wx, wz);
    return { id, name, buildingId, floor: 1, x: p.x, y: p.y, facing, interactionType, capacity };
  };

  // All 25 existing resident schedule/director IDs mapped seamlessly to 300m real locations
  // + 17 brand-new 300m Diorama venue landmarks = 42 fully reachable landmarks!
  const landmarks: Landmark[] = [
    // ── 4 Residential Compounds (exact doors!) ──
    addLm('lm_apt3_1f_home', '南巷一号院（红砖洋房）', 23, 64.5, 'bldg_nanxiang_1', 'up', 'bed', 8),
    addLm('lm_apt3_2f_home', '南巷一号院二楼', 28, 64.5, 'bldg_nanxiang_1', 'up', 'bed', 8),
    addLm('lm_guihua_1f_home', '南巷二号院（米白洋房）', 23, 87.5, 'bldg_nanxiang_2', 'up', 'bed', 8),
    addLm('lm_guihua_2f_home', '南巷二号院二楼', 28, 87.5, 'bldg_nanxiang_2', 'up', 'bed', 8),
    addLm('lm_highrise_1f_lobby', '梧桐公寓大堂', -12, 63.5, 'bldg_wutong_apt', 'up', 'walk', 8),
    addLm('lm_highrise_2f_studio', '梧桐公寓高层住户', -16, 63.5, 'bldg_wutong_apt', 'up', 'bed', 8),
    addLm('lm_wenxin_1f_home', '向阳退台公寓一层', -63.5, 96, 'bldg_xiangyang_apt', 'right', 'bed', 8),
    addLm('lm_wenxin_2f_home', '向阳退台公寓露台层', -63.5, 112, 'bldg_xiangyang_apt', 'right', 'bed', 8),

    // ── Core Civic, Office, Commercial & Cultural Venues ──
    addLm('lm_office_2f_desk', '天府科创中心', -119, -94.5, 'bldg_office', 'down', 'counter', 8),
    addLm('lm_bank_counter', '天府科创中心金融网点', -106, -94.5, 'bldg_office', 'down', 'counter', 6),
    addLm('lm_mixc_mall', '锦城万象汇商场', -6, -86.5, 'bldg_mixc', 'down', 'walk', 10),
    addLm('lm_mall_2f_cinema', '太平洋IMAX影城', 28, -86.5, 'bldg_cinema', 'down', 'seat', 10),
    addLm('lm_zombie_park', '远古丧尸园正门', 23, -60.5, null, 'down', 'walk', 8),
    addLm('lm_bakery_shop', '甜心法式蛋糕坊', -24, -62.5, 'bldg_bakery', 'down', 'counter', 6),
    addLm('lm_concert_tavern_bar', '蓉城现代音乐厅', 88, -91.5, 'bldg_concert', 'down', 'seat', 10),
    addLm('lm_teahouse_mj1', '竹韵茶社', 133, -97.5, 'bldg_teahouse', 'down', 'mahjong', 8),
    addLm('lm_teahouse_mj2', '竹韵茶社院落茶座', 127, -97.5, 'bldg_teahouse', 'down', 'mahjong', 8),
    addLm('lm_bookstore', '知行独立书店', 92, -62.5, 'bldg_bookstore', 'down', 'walk', 6),
    addLm('lm_flower_shop', '四季阳光花店', 128, -62.5, 'bldg_flower', 'down', 'walk', 6),
    addLm('lm_wet_market_hall', '成都综合农贸市场', -115, 10.5, 'bldg_market', 'down', 'counter', 10),
    addLm('lm_barber_shop', '老街理发店', -61.5, -28, 'bldg_barber', 'right', 'seat', 6),
    addLm('lm_baby_shop', '暖心母婴生活馆', -61.5, -4, 'bldg_baby', 'right', 'counter', 6),
    addLm('lm_hardware_shop', '老张五金建材', -131, 42.5, 'bldg_hardware', 'down', 'counter', 6),
    addLm('lm_lottery_shop', '中国福利彩票店', -103, 42.5, 'bldg_lottery', 'down', 'counter', 6),
    addLm('lm_pawn_shop', '聚宝斋典当行', -76, 42.5, 'bldg_pawn', 'down', 'counter', 6),
    addLm('lm_lane4_corner', '云朵咖啡烘焙', 26, -7.5, 'bldg_cafe', 'down', 'seat', 8),
    addLm('lm_conv_24h', '24H邻里便利店', 15.5, 24.5, 'bldg_conv24', 'left', 'counter', 6),
    addLm('lm_basketball_court', '街角篮球场', -21, -22, null, 'down', 'walk', 10),
    addLm('lm_plaza_center', '中心口袋公园', -12, 13.5, null, 'down', 'walk', 12),
    addLm('lm_police_mediation', '社区警务巡逻点', 4, 4, null, 'down', 'walk', 6),
    addLm('lm_bulletin_board', '社区公告与热议栏', -2, 12, null, 'down', 'walk', 6),
    addLm('lm_hotpot_1f_hall', '老成都火锅', 81, -8.5, 'bldg_hotpot', 'down', 'seat', 10),
    addLm('lm_hotpot_2f_vip', '老成都火锅观景雅座', 86, -8.5, 'bldg_hotpot', 'down', 'seat', 8),
    addLm('lm_ranmian_shop', '正宗宜宾燃面', 112, -7.5, 'bldg_ranmian', 'down', 'seat', 6),
    addLm('lm_qiaojiao_beef', '乐山跷脚牛肉', 135, -7.5, 'bldg_qiaojiao', 'down', 'seat', 6),
    addLm('lm_bingfen_stall', '冰粉糖水·小吃街', 63.5, 12, 'bldg_snacks', 'left', 'counter', 8),
    addLm('lm_mall_1f_supermarket', '惠民大型生鲜超市', 123.5, 2.0, 'bldg_supermarket', 'up', 'counter', 10),
    addLm('lm_school_gate', '启明星综合教培中心', -107.5, 82, 'bldg_tutor', 'right', 'walk', 8),
    addLm('lm_music_courtyard', '拾光音乐小院', -124.5, 123.5, 'bldg_music_courtyard', 'left', 'seat', 12),
    addLm('lm_print_shop', '极速图文打印', -62.5, -128, 'bldg_print', 'right', 'counter', 6),
    addLm('lm_hospital_clinic', '惠民大药房·中医角', -32, 142.5, 'bldg_pharmacy', 'down', 'counter', 6),
    addLm('lm_pet_shop', '萌宠生活馆', -11, 142.5, 'bldg_pet', 'down', 'counter', 6),
    addLm('lm_laundry_shop', '洁净干洗店', 11, 142.5, 'bldg_laundry', 'down', 'counter', 6),
    addLm('lm_express_station', '幸福快递驿站', 32, 142.5, 'bldg_express', 'down', 'counter', 6),
    addLm('lm_waterfront_park', '滨水慢跑公园', 72, 108, null, 'down', 'walk', 10),
    addLm('lm_breakout_start', '社畜突围应急集合点', 139, 147, null, 'up', 'walk', 8),
  ];

  cachedDioramaMap = {
    meta: {
      townName: '成都烟火九宫格社区',
      version: DIORAMA_MAP_VERSION,
      canvasWidth,
      canvasHeight,
      humanReferenceHeightPx: Math.round(1.72 * pxPerMeter),
      navGridSizePx,
      avatarRadiusPx: Math.round(0.45 * pxPerMeter),
      sceneMode: 'diorama',
      glbScene,
    },
    zones,
    buildings,
    props,
    collisionPolygons: [],
    landmarks,
    portals: [],
  };

  if (rawCheck.length > 0) {
    console.error(
      `[diorama] 碰撞烘焙切断了 ${rawCheck.length} 个地标/座位的原始坐标（已被吸附到最近可走格）：`,
      rawCheck.map((p) => `${p.id}@(${p.wx},${p.wz})`).join(' '),
    );
  }

  return structuredClone(cachedDioramaMap);
}
