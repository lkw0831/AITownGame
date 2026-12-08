import { isoRect, isoToScreen, polygonBounds } from './iso.js';
import type {
  Building,
  CollisionPolygon,
  Landmark,
  Point,
  Portal,
  Prop,
  TownMap,
  Zone,
} from './schema.js';

function rectPoly(x: number, y: number, w: number, h: number): Point[] {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

function buildInteriorWallPolygons(
  buildingId: string,
  bx: number,
  by: number,
  floorBounds: Record<string, { offsetX: number; offsetY: number; w: number; h: number }>,
  doorHalfWidth: number,
): CollisionPolygon[] {
  const polys: CollisionPolygon[] = [];
  const wallT = 14;

  for (const [floorKey, fb] of Object.entries(floorBounds)) {
    const floor = Number(floorKey);
    const left = bx + fb.offsetX;
    const top = by + fb.offsetY;
    const right = left + fb.w;
    const bottom = top + fb.h;

    polys.push({
      id: `col_${buildingId}_f${floor}_top`,
      buildingId,
      floor,
      points: rectPoly(left, top, fb.w, wallT),
    });
    polys.push({
      id: `col_${buildingId}_f${floor}_left`,
      buildingId,
      floor,
      points: rectPoly(left, top, wallT, fb.h),
    });
    polys.push({
      id: `col_${buildingId}_f${floor}_right`,
      buildingId,
      floor,
      points: rectPoly(right - wallT, top, wallT, fb.h),
    });

    if (floor === 1) {
      const doorLeft = bx - doorHalfWidth;
      const doorRight = bx + doorHalfWidth;
      if (doorLeft > left + wallT) {
        polys.push({
          id: `col_${buildingId}_f1_bot_l`,
          buildingId,
          floor: 1,
          points: rectPoly(left, bottom - wallT, doorLeft - left, wallT),
        });
      }
      if (doorRight < right - wallT) {
        polys.push({
          id: `col_${buildingId}_f1_bot_r`,
          buildingId,
          floor: 1,
          points: rectPoly(doorRight, bottom - wallT, right - doorRight, wallT),
        });
      }
    } else {
      polys.push({
        id: `col_${buildingId}_f${floor}_bot`,
        buildingId,
        floor,
        points: rectPoly(left, bottom - wallT, fb.w, wallT),
      });
    }
  }
  return polys;
}

function makeIsoZone(
  id: string,
  name: string,
  kind: Zone['kind'],
  u0: number,
  w0: number,
  u1: number,
  w1: number,
): Zone {
  const polygon = isoRect(u0, w0, u1, w1);
  const b = polygonBounds(polygon);
  return { id, name, kind, x: b.x, y: b.y, w: b.w, h: b.h, polygon };
}

interface BuildingPlacement {
  id: string;
  name: string;
  preset: Building['preset'];
  category: Building['category'];
  /** Exact isometric ground footprint in meters: front-bottom corner sits at (u1, w1). */
  u0: number;
  w0: number;
  u1: number;
  w1: number;
  width: number;
  height: number;
  /** Exact horizontal fraction [0..1] of the building's front-bottom corner inside the sprite. */
  fcRatio: number;
  floors: number[];
  textures: Building['textures'];
}

function makeIsoBuilding(spec: BuildingPlacement): Building {
  const fc = isoToScreen(spec.u1, spec.w1);
  const x = Math.round(fc.x - (spec.fcRatio - 0.5) * spec.width);
  const y = fc.y;
  const f1W = Math.round(spec.width * 0.84);
  const f1H = 148;
  const floorBounds: Building['floorBounds'] = {
    '1': { offsetX: -Math.round(f1W / 2), offsetY: -158, w: f1W, h: f1H },
  };
  if (spec.floors.includes(2)) {
    floorBounds['2'] = { offsetX: -Math.round(f1W / 2), offsetY: -332, w: f1W, h: f1H };
  }
  return {
    id: spec.id,
    name: spec.name,
    preset: spec.preset,
    category: spec.category,
    x,
    y,
    width: spec.width,
    height: spec.height,
    scale: 1,
    floors: spec.floors,
    occlusionBaselineOffsetY: -10,
    hasInteriorCutaway: true,
    // Strictly 1F interior + 34px front doorway apron so walking behind the building on 1F NEVER opens cutaway.
    // (When avatar is on 2F, isPointInCutaway checks floorBounds['2'] automatically.)
    cutawayTriggerRect: {
      offsetX: -Math.round(f1W / 2),
      offsetY: -158,
      w: f1W,
      h: 192,
    },
    floorBounds,
    basePolygon: isoRect(spec.u0, spec.w0, spec.u1, spec.w1),
    textures: spec.textures,
  };
}

/**
 * Compact, true-proportion 3/4 isometric Chengdu Yulin neighborhood
 * (`3600 x 2600`, `1 meter = 35 px`, `1.71m adult human = 60 px`, `2.2m doorway = 77 px`).
 */
export function createDefaultTownMap(): TownMap {
  const zones: Zone[] = [
    makeIsoZone('zone_main_road', '幸福路·城市主干道', 'road', -28, 22, 98, 30.5),
    makeIsoZone('zone_old_lane', '老街梧桐巷', 'lane', -28, 69, 98, 75.0),
    makeIsoZone('zone_yulin_plaza', '玉林街心文化小广场', 'plaza', 30, 35.5, 56, 66.5),
    makeIsoZone('zone_teahouse_yard', '老王茶馆院坝', 'teahouse_yard', 6.5, 55, 24.5, 66.5),
  ];

  // All 8 photorealistic buildings aligned to exact Three.js orthographic projection (yaw=36.5°, pitch=21.5°)
  const buildingSpecs: BuildingPlacement[] = [
    {
      id: 'bldg_office_tower',
      name: '数码大厦·甲级写字楼',
      preset: 'office_tower',
      category: 'office_building',
      u0: -4.6,
      w0: 12.0,
      u1: 8.0,
      w1: 20,
      width: 630,
      height: 466,
      fcRatio: 0.726,
      floors: [1, 2],
      textures: {
        exterior: '/assets/realistic/office_tower_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_mall_complex',
      name: '时代天街（1F 永辉超市 / 2F 太平洋电影院）',
      preset: 'mall_complex',
      category: 'commercial_complex',
      u0: 13.4,
      w0: 11.0,
      u1: 28.6,
      w1: 20,
      width: 740,
      height: 406,
      fcRatio: 0.683,
      floors: [1, 2],
      textures: {
        exterior: '/assets/realistic/mall_complex_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_hotpot',
      name: '小明重庆老火锅（1F 九宫格大堂 / 2F 豪华观景包间）',
      preset: 'hotpot_restaurant',
      category: 'commercial_complex',
      u0: 36.2,
      w0: 12.0,
      u1: 46.4,
      w1: 20,
      width: 540,
      height: 465,
      fcRatio: 0.657,
      floors: [1, 2],
      textures: {
        exterior: '/assets/realistic/hotpot_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_hospital',
      name: '华西协和社区医院',
      preset: 'hospital',
      category: 'public_service',
      u0: 52.0,
      w0: 12.5,
      u1: 61.6,
      w1: 20,
      width: 500,
      height: 387,
      fcRatio: 0.618,
      floors: [1],
      textures: {
        exterior: '/assets/realistic/hospital_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_apt_old_3',
      name: '幸福巷3号院·老步梯房',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 5.0,
      w0: 49.5,
      u1: 14.5,
      w1: 55,
      width: 603,
      height: 840,
      fcRatio: 0.674,
      floors: [1, 2],
      textures: {
        exterior: '/assets/realistic/apt_old_3_ext.webp',
        interior: '/assets/realistic/apt_old_3_int.webp',
        nightGlow: null,
      },
    },
    {
      id: 'bldg_apt_highrise',
      name: '锦江国际·高层电梯公寓',
      preset: 'apt_highrise',
      category: 'high_rise_residential',
      u0: 63.0,
      w0: 57.5,
      u1: 71.0,
      w1: 63,
      width: 464,
      height: 680,
      fcRatio: 0.628,
      floors: [1, 2],
      textures: {
        exterior: '/assets/realistic/apt_highrise_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_police_station',
      name: '幸福路派出所',
      preset: 'police_station',
      category: 'public_service',
      u0: 35.5,
      w0: 87,
      u1: 43.0,
      w1: 92,
      width: 429,
      height: 498,
      fcRatio: 0.691,
      floors: [1],
      textures: {
        exterior: '/assets/realistic/police_station_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_bank',
      name: '成都农商银行',
      preset: 'bank',
      category: 'public_service',
      u0: 57.5,
      w0: 86.0,
      u1: 68.0,
      w1: 92,
      width: 538,
      height: 432,
      fcRatio: 0.71,
      floors: [1],
      textures: {
        exterior: '/assets/realistic/bank_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
  ];

  const buildings: Building[] = buildingSpecs.map(makeIsoBuilding);
  const byId = new Map(buildings.map((b) => [b.id, b]));

  /** Optional 3D GLB model URLs automatically hot-loaded when user places `.glb` in `frontend/public/assets/models/`. */
  const DEFAULT_MODEL_URL: Partial<Record<Prop['preset'], string>> = {
    bus_stop: '/assets/models/bus_stop.glb',
    police_car: '/assets/models/police_car.glb',
    bench: '/assets/models/park_bench.glb',
    snack_cart: '/assets/models/snack_cart.glb',
    parcel_locker: '/assets/models/parcel_locker.glb',
    tea_stall: '/assets/models/tea_stall.glb',
    delivery_scooter: '/assets/models/delivery_scooter.glb',
    bike_qingju: '/assets/models/bike_qingju.glb',
    bike_meituan: '/assets/models/bike_meituan.glb',
    bike_hellobike: '/assets/models/bike_hellobike.glb',
  };

  const makeProp = (
    id: string,
    name: string,
    preset: Prop['preset'],
    u: number,
    wCoord: number,
    width: number,
    height: number,
    texture: string | null = null,
    occlusionBaselineOffsetY = -6,
    scale = 1,
    rotationDeg = 0,
  ): Prop => {
    const pt = isoToScreen(u, wCoord);
    return {
      id,
      name,
      preset,
      buildingId: null,
      floor: 1,
      x: pt.x,
      y: pt.y,
      width,
      height,
      scale,
      rotationDeg,
      occlusionBaselineOffsetY,
      texture,
      modelUrl: DEFAULT_MODEL_URL[preset] ?? null,
    };
  };

  /** Place a rooftop prop directly on a host building's roof so it sorts above the roof and hides on cutaway. */
  const makeRoofProp = (
    id: string,
    name: string,
    preset: Prop['preset'],
    buildingId: string,
    offsetX: number,
    offsetYFromBase: number,
    width: number,
    height: number,
    texture: string,
  ): Prop => {
    const host = byId.get(buildingId)!;
    const x = Math.round(host.x + offsetX);
    const y = Math.round(host.y + offsetYFromBase);
    // zIndex = y + occlusionBaselineOffsetY -> strictly above host building's occlusion baseline
    const occlusionBaselineOffsetY = Math.round(host.y - y + 36);
    return {
      id,
      name,
      preset,
      buildingId,
      floor: 1,
      x,
      y,
      width,
      height,
      scale: 1,
      rotationDeg: 0,
      occlusionBaselineOffsetY,
      texture,
      modelUrl: null,
    };
  };

  // Deterministic PRNG for organic shrub variety & random Qingju/Meituan/HelloBike shared-bike distribution
  let rngState = 20260407;
  const rand = (): number => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const SHRUB_CATALOG: ReadonlyArray<{
    preset: Prop['preset'];
    name: string;
    w: number;
    h: number;
    tex: string;
  }> = [
    { preset: 'shrub_boxwood', name: '冬青修剪绿篱', w: 58, h: 52, tex: '/assets/realistic/shrub_boxwood.webp' },
    { preset: 'shrub_photinia', name: '红叶石楠灌木', w: 60, h: 54, tex: '/assets/realistic/shrub_photinia.webp' },
    { preset: 'shrub_bougainvillea', name: '三角梅花丛', w: 62, h: 56, tex: '/assets/realistic/shrub_bougainvillea.webp' },
    { preset: 'shrub_fern', name: '芒草肾蕨丛', w: 62, h: 46, tex: '/assets/realistic/shrub_fern.webp' },
  ];

  const BIKE_CATALOG: ReadonlyArray<{
    preset: Prop['preset'];
    name: string;
    w: number;
    h: number;
    tex: string;
  }> = [
    { preset: 'bike_qingju', name: '青桔共享单车', w: 48, h: 46, tex: '/assets/realistic/bike_qingju.webp' },
    { preset: 'bike_meituan', name: '美团共享单车', w: 48, h: 48, tex: '/assets/realistic/bike_meituan.webp' },
    { preset: 'bike_hellobike', name: '哈啰共享单车', w: 48, h: 45, tex: '/assets/realistic/bike_hellobike.webp' },
  ];

  const planterShrubs: Prop[] = [];
  let shrubSeq = 1;
  const fillPlanterWithShrubs = (
    u0: number,
    w0: number,
    u1: number,
    w1: number,
    stepU: number,
    fixedIndices?: number[],
  ): void => {
    const midW = (w0 + w1) / 2 + 0.15;
    let idx = 0;
    for (let u = u0 + 1.05; u <= u1 - 0.85; u += stepU) {
      const pick = fixedIndices
        ? SHRUB_CATALOG[fixedIndices[idx % fixedIndices.length]]
        : SHRUB_CATALOG[Math.floor(rand() * SHRUB_CATALOG.length)];
      const jitterW = (rand() - 0.5) * 0.35;
      const sc = 0.88 + rand() * 0.22;
      planterShrubs.push(
        makeProp(
          `prop_shrub_${shrubSeq++}`,
          pick.name,
          pick.preset,
          u,
          midW + jitterW,
          pick.w,
          pick.h,
          pick.tex,
          -4,
          Number(sc.toFixed(2)),
        ),
      );
      idx++;
    }
  };

  // Fill all 4 玉林广场 corner planters + all 4 roadside hedge strips densely with mixed photorealistic Chengdu shrubs!
  fillPlanterWithShrubs(31.2, 36.8, 37.0, 39.2, 1.38, [0, 2, 1, 3]);
  fillPlanterWithShrubs(49.0, 36.8, 54.8, 39.2, 1.38, [1, 0, 2, 0]);
  fillPlanterWithShrubs(31.2, 63.0, 37.0, 65.4, 1.38, [2, 3, 1, 0]);
  fillPlanterWithShrubs(49.0, 63.0, 54.8, 65.4, 1.38, [0, 1, 3, 2]);
  fillPlanterWithShrubs(10.0, 32.8, 23.0, 34.6, 1.55, [0, 1, 2, 0, 3, 1, 2, 0]);
  fillPlanterWithShrubs(59.5, 32.8, 72.0, 34.6, 1.55, [1, 0, 3, 2, 0, 1, 3, 0]);
  fillPlanterWithShrubs(18.0, 76.6, 30.0, 78.4, 1.55, [0, 2, 1, 3, 0, 2, 1]);
  fillPlanterWithShrubs(50.0, 76.6, 61.0, 78.4, 1.55, [3, 0, 2, 1, 0, 3, 1]);

  // Spawn randomly mixed Qingju (green) / Meituan (yellow) / HelloBike (blue) shared bikes across 5 sidewalk bays!
  const sharedBikes: Prop[] = [];
  let bikeSeq = 1;
  const spawnBikeBay = (uStart: number, wCenter: number, count: number, stepU = 1.25): void => {
    for (let i = 0; i < count; i++) {
      const pick = BIKE_CATALOG[Math.floor(rand() * BIKE_CATALOG.length)];
      const u = uStart + i * stepU + (rand() - 0.5) * 0.22;
      const w = wCenter + (rand() - 0.5) * 0.35;
      sharedBikes.push(
        makeProp(
          `prop_bike_${bikeSeq++}`,
          pick.name,
          pick.preset,
          u,
          w,
          pick.w,
          pick.h,
          pick.tex,
          -5,
          Number((0.95 + rand() * 0.1).toFixed(2)),
        ),
      );
    }
  };
  spawnBikeBay(8.6, 20.4, 3); // 数码大厦东侧共享单车区
  spawnBikeBay(47.2, 20.4, 3); // 小明火锅东侧共享单车区
  spawnBikeBay(24.6, 33.1, 4); // 玉林广场北口共享单车区
  spawnBikeBay(62.2, 62.7, 3); // 锦江国际楼下共享单车区
  spawnBikeBay(53.4, 87.4, 3); // 农商银行/派出所间共享单车区

  // All street props strictly calibrated to 1m = 35px (adult human = 68px)
  const props: Prop[] = [
    // === 1. 老王茶馆院坝 & 幸福巷3号院门口 ===
    makeProp('prop_tea_stall', '老王茶馆茶水台', 'tea_stall', 8.8, 58.5, 126, 105, '/assets/realistic/tea_stall.webp', -8),
    makeProp('prop_mahjong_1', '老王茶馆·1号竹椅麻将桌伞', 'mahjong_table', 13.6, 59.0, 96, 95, '/assets/realistic/teahouse_mahjong_set.webp', -8),
    makeProp('prop_mahjong_2', '老王茶馆·2号竹椅麻将桌伞', 'mahjong_table', 19.8, 59.0, 96, 95, '/assets/realistic/teahouse_mahjong_set.webp', -8),
    makeProp('prop_mahjong_3', '老王茶馆·3号竹椅麻将桌伞', 'mahjong_table', 13.6, 64.2, 96, 95, '/assets/realistic/teahouse_mahjong_set.webp', -8),
    makeProp('prop_mahjong_4', '老王茶馆·4号竹椅麻将桌伞', 'mahjong_table', 19.8, 64.2, 96, 95, '/assets/realistic/teahouse_mahjong_set.webp', -8),
    makeProp('prop_parcel_apt', '幸福巷3号院·智能快递柜', 'parcel_locker', 22.8, 53.8, 84, 108, '/assets/realistic/parcel_locker.webp', -8),
    makeProp('prop_scooter_apt', '茶馆口外卖小电驴', 'delivery_scooter', 25.8, 63.5, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),

    // === 2. 幸福路主干道商业带 & 公交生活带 ===
    makeProp('prop_vending_office', '数码大厦饮料自动售货机', 'vending_machine', 6.8, 20.6, 50, 74, '/assets/realistic/vending_machine.webp', -6),
    makeProp('prop_scooter_office', '数码大厦外卖小电驴', 'delivery_scooter', 9.4, 20.8, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),
    makeProp('prop_bus_stop_n', '幸福路公交候车亭（北站）', 'bus_stop', 31.8, 21.0, 148, 140, '/assets/realistic/bus_stop.webp', -8, 1, 0),
    makeProp('prop_trash_north_w', '市政分类垃圾桶（商业街西）', 'trash_bin', 12.6, 21.1, 38, 40, '/assets/realistic/trash_bin.webp', 12),
    makeProp('prop_snack_mall', '时代天街·成都串串小吃摊', 'snack_cart', 14.5, 21.4, 92, 112, '/assets/realistic/snack_cart.webp', 110),
    makeProp('prop_trash_bus_n', '市政分类垃圾桶（火锅店西口）', 'trash_bin', 34.6, 21.2, 38, 40, '/assets/realistic/trash_bin.webp', -4),
    makeProp('prop_vending_hosp', '医院门口自动贩卖机', 'vending_machine', 62.4, 20.6, 50, 74, '/assets/realistic/vending_machine.webp', -6),
    makeProp('prop_bench_hosp', '医院门口休息长椅', 'bench', 64.8, 20.8, 72, 55, '/assets/realistic/park_bench.webp', -5, 1, 0),
    makeProp('prop_bus_stop_s', '幸福路公交候车亭（南站）', 'bus_stop', 35.8, 32.8, 148, 140, '/assets/realistic/bus_stop.webp', -8, 1, 180),
    makeProp('prop_utility_main', '街头市政配电箱（主干道）', 'utility_box', 28.8, 33.4, 44, 60, '/assets/realistic/utility_box.webp', -5),
    makeProp('prop_hydrant_main', '红色消防栓（主干道）', 'fire_hydrant', 30.2, 33.6, 24, 42, '/assets/realistic/fire_hydrant.webp', -4),

    // === 3. 玉林广场北侧林荫漫步道 & 玉林街心文化小广场 ===
    makeProp('prop_snack_promenade', '玉林街口·成都小吃串串摊', 'snack_cart', 26.8, 42.6, 94, 114, '/assets/realistic/snack_cart.webp', -8),
    makeProp('prop_bench_prom', '林荫步道木长椅', 'bench', 19.5, 41.2, 74, 56, '/assets/realistic/park_bench.webp', -5),
    makeProp('prop_bench_plaza_n', '广场防腐木长椅（北）', 'bench', 43.0, 39.2, 74, 56, '/assets/realistic/park_bench.webp', -5, 1, 0),
    makeProp('prop_bench_plaza_s', '广场防腐木长椅（南）', 'bench', 43.0, 63.8, 74, 56, '/assets/realistic/park_bench.webp', -5, 1, 180),
    makeProp('prop_bench_plaza_w', '广场防腐木长椅（西）', 'bench', 33.8, 51.2, 74, 56, '/assets/realistic/park_bench.webp', -5, 1, 90),
    makeProp('prop_fitness_1', '社区漫步健身器（1号）', 'fitness_walker', 50.8, 47.2, 82, 74, '/assets/realistic/fitness_walker.webp', -6),
    makeProp('prop_fitness_2', '社区漫步健身器（2号）', 'fitness_walker', 51.8, 52.2, 82, 74, '/assets/realistic/fitness_walker.webp', -6),
    makeProp('prop_stone_table_1', '象棋石桌（西）', 'stone_table', 36.8, 52.8, 48, 30, null, -4),
    makeProp('prop_dance_speaker', '广场舞移动大音响', 'dance_speaker', 43.2, 57.5, 18, 28, null, -2),
    makeProp('prop_bingfen_cart', '手搓冰粉三轮车', 'ice_jelly_tricycle', 34.0, 61.2, 64, 76, '/assets/realistic/bingfen_tricycle.webp', -6),
    makeProp('prop_trash_plaza_nw', '市政分类垃圾桶（广场北）', 'trash_bin', 38.2, 38.4, 38, 40, '/assets/realistic/trash_bin.webp', -4),
    makeProp('prop_trash_plaza_se', '市政分类垃圾桶（广场南）', 'trash_bin', 47.6, 64.2, 38, 40, '/assets/realistic/trash_bin.webp', -4),

    // === 4. 锦江国际楼下生活配套 ===
    makeProp('prop_parcel_highrise', '锦江国际·智能快递柜', 'parcel_locker', 62.2, 56.2, 84, 108, '/assets/realistic/parcel_locker.webp', -8),
    makeProp('prop_scooter_highrise', '锦江国际外卖小电驴', 'delivery_scooter', 64.8, 60.2, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),

    // === 5. 5种不重样成都特色植被（法国梧桐 + 金黄银杏 + 老黄葛树 + 紫薇花树 + 川西慈竹） ===
    // 法国梧桐 (Plane Trees)
    makeProp('prop_tree_plane_yard', '老院坝法国梧桐', 'plane_tree', 8.2, 65.0, 268, 312, '/assets/realistic/plane_tree.webp', -10),
    makeProp('prop_tree_plane_plaza', '玉林广场法国梧桐', 'plane_tree', 53.5, 57.8, 268, 312, '/assets/realistic/plane_tree.webp', -10),
    makeProp('prop_tree_plane_lane', '梧桐巷南法国梧桐', 'plane_tree', 15.8, 77.6, 268, 312, '/assets/realistic/plane_tree.webp', -10),

    // 成都金黄银杏树 (Golden Ginkgo Trees)
    makeProp('prop_tree_ginkgo_prom', '幸福大道金黄银杏', 'ginkgo_tree', 13.5, 41.0, 172, 326, '/assets/realistic/ginkgo_tree.webp', -10),
    makeProp('prop_tree_ginkgo_plaza', '玉林广场金黄银杏', 'ginkgo_tree', 38.4, 41.2, 172, 326, '/assets/realistic/ginkgo_tree.webp', -10),
    makeProp('prop_tree_ginkgo_hosp', '医院旁金黄银杏', 'ginkgo_tree', 66.8, 20.0, 172, 326, '/assets/realistic/ginkgo_tree.webp', -10),
    makeProp('prop_tree_ginkgo_south', '南街金黄银杏', 'ginkgo_tree', 64.5, 77.6, 172, 326, '/assets/realistic/ginkgo_tree.webp', -10),

    // 成都老黄葛树 / 大香樟 (Old Gnarled Ficus Trees)
    makeProp('prop_tree_ficus_prom', '巷口老黄葛树', 'ficus_tree', 24.0, 48.2, 286, 296, '/assets/realistic/ficus_tree.webp', -10),
    makeProp('prop_tree_ficus_east', '广场东北老黄葛树', 'ficus_tree', 57.2, 38.8, 286, 296, '/assets/realistic/ficus_tree.webp', -10),
    makeProp('prop_tree_ficus_south', '派出所旁老黄葛树', 'ficus_tree', 33.8, 86.2, 286, 296, '/assets/realistic/ficus_tree.webp', -10),

    // 成都紫薇/桂花开花小乔木 (Blooming Crape Myrtle Trees)
    makeProp('prop_tree_myrtle_mall', '天街口紫薇花树', 'crape_myrtle', 47.6, 33.6, 176, 184, '/assets/realistic/crape_myrtle.webp', -8),
    makeProp('prop_tree_myrtle_plaza', '玉林广场紫薇花树', 'crape_myrtle', 47.2, 60.6, 176, 184, '/assets/realistic/crape_myrtle.webp', -8),
    makeProp('prop_tree_myrtle_bank', '农商银行旁紫薇花树', 'crape_myrtle', 74.2, 88.2, 176, 184, '/assets/realistic/crape_myrtle.webp', -8),

    // 川西慈竹丛 (Sichuan Cizhu Bamboo Clumps)
    makeProp('prop_bamboo_tea', '茶馆墙角川西慈竹', 'bamboo_clump', 6.8, 56.8, 138, 136, '/assets/realistic/bamboo_clump.webp', -8),
    makeProp('prop_bamboo_apt', '幸福巷3号院竹丛', 'bamboo_clump', 20.5, 49.0, 138, 136, '/assets/realistic/bamboo_clump.webp', -8),
    makeProp('prop_bamboo_highrise', '锦江国际庭院竹丛', 'bamboo_clump', 64.0, 52.8, 138, 136, '/assets/realistic/bamboo_clump.webp', -8),
    makeProp('prop_bamboo_plaza', '广场西侧竹丛', 'bamboo_clump', 31.2, 45.2, 138, 136, '/assets/realistic/bamboo_clump.webp', -8),

    // === 6. 幸福路派出所 & 成都农商银行公共带 ===
    makeProp('prop_police_car', '社区巡逻警车', 'police_car', 47.6, 86.2, 168, 100, '/assets/realistic/police_car.webp', -8, 1, 0),
    makeProp('prop_bulletin_board', '社区失信通报栏', 'bulletin_board', 58.2, 90.2, 72, 76, null, -4),
    makeProp('prop_utility_south', '街头市政配电箱（南街）', 'utility_box', 35.8, 77.4, 44, 60, '/assets/realistic/utility_box.webp', -5),
    makeProp('prop_hydrant_south', '红色消防栓（南街）', 'fire_hydrant', 37.3, 77.6, 24, 42, '/assets/realistic/fire_hydrant.webp', -4),
    makeProp('prop_trash_south', '市政分类垃圾桶（派出所口）', 'trash_bin', 46.8, 89.6, 38, 40, '/assets/realistic/trash_bin.webp', -4),
    makeProp('prop_scooter_bank', '农商行门前外卖车', 'delivery_scooter', 72.5, 90.2, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),

    // === 7. 街道路灯 (4.8m = 168px) ===
    makeProp('prop_lamp_1', '主干道路灯·西', 'street_lamp', 15.0, 32.0, 38, 168, null, -4),
    makeProp('prop_lamp_2', '主干道路灯·中', 'street_lamp', 42.0, 32.0, 38, 168, null, -4),
    makeProp('prop_lamp_3', '主干道路灯·东', 'street_lamp', 66.0, 32.0, 38, 168, null, -4),
    makeProp('prop_lamp_4', '梧桐巷路灯·西', 'street_lamp', 27.5, 68.0, 38, 168, null, -4),
    makeProp('prop_lamp_5', '梧桐巷路灯·东', 'street_lamp', 58.0, 68.0, 38, 168, null, -4),

    // === 8. 川渝楼顶生活烟火气套件（随主建筑切面自动隐显，不产生地面黑影） ===
    makeRoofProp('prop_roof_apt_tank', '3号院楼顶不锈钢水塔', 'rooftop_water_tank', 'bldg_apt_old_3', -68, -748, 54, 100, '/assets/realistic/rooftop_water_tank.webp'),
    makeRoofProp('prop_roof_apt_veg', '3号院楼顶泡沫箱小菜园', 'rooftop_veg_garden', 'bldg_apt_old_3', 28, -714, 92, 96, '/assets/realistic/rooftop_veg_garden.webp'),
    makeRoofProp('prop_roof_police_solar', '派出所楼顶太阳能热水器', 'rooftop_solar', 'bldg_police_station', 22, -412, 74, 88, '/assets/realistic/rooftop_solar.webp'),
    makeRoofProp('prop_roof_bank_veg', '农商行楼顶盆栽小菜园', 'rooftop_veg_garden', 'bldg_bank', -48, -356, 86, 90, '/assets/realistic/rooftop_veg_garden.webp'),
    makeRoofProp('prop_roof_bank_ac', '农商行楼顶空调外机', 'rooftop_ac_units', 'bldg_bank', 52, -346, 70, 64, '/assets/realistic/rooftop_ac_units.webp'),

    // === 9. 全街区花坛写实灌木丛 + 随机停放的青桔/美团/哈啰共享单车 ===
    ...planterShrubs,
    ...sharedBikes,
  ];

  // Building cutaway interior walls
  const collisionPolygons: CollisionPolygon[] = [];
  for (const b of buildings) {
    const doorHalf =
      b.id === 'bldg_mall_complex' || b.id === 'bldg_office_tower' || b.id === 'bldg_hotpot'
        ? 68
        : 54;
    collisionPolygons.push(...buildInteriorWallPolygons(b.id, b.x, b.y, b.floorBounds, doorHalf));
  }

  // Outdoor prop collision footprints (calibrated to 1m = 35px)
  const propColliders: Array<{ propId: string; hw: number; hh: number }> = [
    { propId: 'prop_tea_stall', hw: 34, hh: 18 },
    { propId: 'prop_mahjong_1', hw: 34, hh: 22 },
    { propId: 'prop_mahjong_2', hw: 34, hh: 22 },
    { propId: 'prop_mahjong_3', hw: 34, hh: 22 },
    { propId: 'prop_mahjong_4', hw: 34, hh: 22 },
    { propId: 'prop_bench_n1', hw: 28, hh: 10 },
    { propId: 'prop_bench_n2', hw: 28, hh: 10 },
    { propId: 'prop_stone_table_1', hw: 20, hh: 12 },
    { propId: 'prop_stone_table_2', hw: 20, hh: 12 },
    { propId: 'prop_bingfen_cart', hw: 26, hh: 16 },
    { propId: 'prop_police_car', hw: 64, hh: 24 },
    { propId: 'prop_bulletin_board', hw: 30, hh: 10 },
    { propId: 'prop_tree_yard', hw: 18, hh: 12 },
    { propId: 'prop_tree_plaza_nw', hw: 18, hh: 12 },
    { propId: 'prop_tree_plaza_se', hw: 18, hh: 12 },
    { propId: 'prop_tree_lane_w', hw: 18, hh: 12 },
    { propId: 'prop_tree_lane_e', hw: 18, hh: 12 },
  ];
  const propById = new Map(props.map((p) => [p.id, p]));
  for (const c of propColliders) {
    const p = propById.get(c.propId);
    if (!p) continue;
    collisionPolygons.push({
      id: `col_${p.id}`,
      buildingId: null,
      floor: 1,
      points: rectPoly(p.x - c.hw, p.y - c.hh, c.hw * 2, c.hh),
    });
  }

  // Paired bidirectional 1F <-> 2F Portals
  const makePortalPair = (
    prefix: string,
    buildingId: string,
    label1: string,
    label2: string,
  ): Portal[] => {
    const b = byId.get(buildingId)!;
    const f1 = b.floorBounds['1'];
    const f2 = b.floorBounds['2'];
    const px = Math.round(b.x + f1.offsetX + 68);
    const y1 = Math.round(b.y + f1.offsetY + f1.h * 0.62);
    const y2 = Math.round(b.y + f2.offsetY + f2.h * 0.62);
    return [
      {
        id: `portal_${prefix}_1f`,
        name: label1,
        buildingId,
        floor: 1,
        x: px,
        y: y1,
        radius: 36,
        targetPortalId: `portal_${prefix}_2f`,
      },
      {
        id: `portal_${prefix}_2f`,
        name: label2,
        buildingId,
        floor: 2,
        x: px,
        y: y2,
        radius: 36,
        targetPortalId: `portal_${prefix}_1f`,
      },
    ];
  };

  const portals: Portal[] = [
    ...makePortalPair('apt3', 'bldg_apt_old_3', '3号院步梯 1F→2F', '3号院步梯 2F→1F'),
    ...makePortalPair('highrise', 'bldg_apt_highrise', '锦江国际电梯 1F→2F', '锦江国际电梯 2F→1F'),
    ...makePortalPair('office', 'bldg_office_tower', '数码大厦电梯 1F→2F', '数码大厦电梯 2F→1F'),
    ...makePortalPair('mall', 'bldg_mall_complex', '时代天街扶梯 1F→2F', '时代天街扶梯 2F→1F'),
    ...makePortalPair('hotpot', 'bldg_hotpot', '小明火锅雕花木梯 1F→2F', '小明火锅雕花木梯 2F→1F'),
  ];

  const plazaCenter = isoToScreen(43, 51);
  const apt3 = byId.get('bldg_apt_old_3')!;
  const highrise = byId.get('bldg_apt_highrise')!;
  const office = byId.get('bldg_office_tower')!;
  const mall = byId.get('bldg_mall_complex')!;
  const hotpot = byId.get('bldg_hotpot')!;
  const police = byId.get('bldg_police_station')!;
  const bank = byId.get('bldg_bank')!;
  const hospital = byId.get('bldg_hospital')!;
  const mj1 = propById.get('prop_mahjong_1')!;
  const mj2 = propById.get('prop_mahjong_2')!;
  const bf = propById.get('prop_bingfen_cart')!;
  const bb = propById.get('prop_bulletin_board')!;

  const landmarks: Landmark[] = [
    { id: 'lm_plaza_center', name: '玉林广场中心', buildingId: null, floor: 1, x: plazaCenter.x, y: plazaCenter.y, facing: 'down', interactionType: 'walk', capacity: 12 },
    { id: 'lm_teahouse_mj1', name: '老王茶馆1号麻将桌', buildingId: null, floor: 1, x: mj1.x, y: mj1.y + 18, facing: 'up', interactionType: 'mahjong', capacity: 4 },
    { id: 'lm_teahouse_mj2', name: '老王茶馆2号麻将桌', buildingId: null, floor: 1, x: mj2.x, y: mj2.y + 18, facing: 'up', interactionType: 'mahjong', capacity: 4 },
    { id: 'lm_bingfen_stall', name: '冰粉摊前', buildingId: null, floor: 1, x: bf.x, y: bf.y + 22, facing: 'up', interactionType: 'counter', capacity: 3 },
    { id: 'lm_apt3_1f_home', name: '幸福巷3号院 1F 合租厅', buildingId: apt3.id, floor: 1, x: apt3.x + 60, y: apt3.y - 72, facing: 'down', interactionType: 'seat', capacity: 3 },
    { id: 'lm_apt3_2f_home', name: '幸福巷3号院 2F 201 室', buildingId: apt3.id, floor: 2, x: apt3.x + 60, y: apt3.y - 246, facing: 'down', interactionType: 'bed', capacity: 3 },
    { id: 'lm_highrise_2f_studio', name: '锦江国际 2F 白领公寓', buildingId: highrise.id, floor: 2, x: highrise.x + 60, y: highrise.y - 246, facing: 'down', interactionType: 'bed', capacity: 2 },
    { id: 'lm_office_2f_desk', name: '数码大厦 2F 互联网工位', buildingId: office.id, floor: 2, x: office.x + 50, y: office.y - 246, facing: 'up', interactionType: 'seat', capacity: 6 },
    { id: 'lm_mall_1f_supermarket', name: '永辉超市 1F 特价鸡蛋区', buildingId: mall.id, floor: 1, x: mall.x + 50, y: mall.y - 72, facing: 'up', interactionType: 'counter', capacity: 6 },
    { id: 'lm_mall_2f_cinema', name: '太平洋电影院 2F 放映厅', buildingId: mall.id, floor: 2, x: mall.x + 80, y: mall.y - 246, facing: 'right', interactionType: 'seat', capacity: 8 },
    { id: 'lm_hotpot_1f_hall', name: '小明重庆老火锅 1F 大堂九宫格卡座', buildingId: hotpot.id, floor: 1, x: hotpot.x + 48, y: hotpot.y - 72, facing: 'up', interactionType: 'seat', capacity: 6 },
    { id: 'lm_hotpot_2f_vip', name: '小明重庆老火锅 2F 豪华观景包间', buildingId: hotpot.id, floor: 2, x: hotpot.x + 56, y: hotpot.y - 246, facing: 'down', interactionType: 'seat', capacity: 6 },
    { id: 'lm_police_mediation', name: '幸福路派出所 调解室', buildingId: police.id, floor: 1, x: police.x + 40, y: police.y - 72, facing: 'down', interactionType: 'seat', capacity: 4 },
    { id: 'lm_bulletin_board', name: '社区失信通报栏', buildingId: null, floor: 1, x: bb.x, y: bb.y + 22, facing: 'up', interactionType: 'walk', capacity: 4 },
    { id: 'lm_bank_counter', name: '成都农商银行 储蓄柜台', buildingId: bank.id, floor: 1, x: bank.x, y: bank.y - 72, facing: 'up', interactionType: 'counter', capacity: 4 },
    { id: 'lm_hospital_clinic', name: '华西协和社区医院 老中医诊室', buildingId: hospital.id, floor: 1, x: hospital.x + 20, y: hospital.y - 72, facing: 'up', interactionType: 'seat', capacity: 4 },
  ];

  return {
    meta: {
      townName: '川渝幸福巷·玉林微缩街区',
      version: '0.2.0',
      canvasWidth: 3600,
      canvasHeight: 2600,
      humanReferenceHeightPx: 68,
      navGridSizePx: 24,
      avatarRadiusPx: 12,
    },
    zones,
    buildings,
    props,
    collisionPolygons,
    landmarks,
    portals,
  };
}

/**
 * Non-destructive startup upgrade: if an existing saved `town_map.json` does not yet contain
 * `bldg_hotpot` (小明重庆老火锅), merge it and realign the north commercial strip buildings,
 * portals, landmarks, walls, and sidewalk props cleanly with zero visual overlap.
 */
export function ensureHotpotBuildingInMap(existing: TownMap): { map: TownMap; changed: boolean } {
  if (existing.buildings.some((b) => b.id === 'bldg_hotpot')) {
    return { map: existing, changed: false };
  }
  const canonical = createDefaultTownMap();
  const northStripIds = new Set([
    'bldg_office_tower',
    'bldg_mall_complex',
    'bldg_hotpot',
    'bldg_hospital',
  ]);
  const canonicalById = new Map(canonical.buildings.map((b) => [b.id, b]));
  const hotpot = canonicalById.get('bldg_hotpot');
  if (!hotpot) return { map: existing, changed: false };

  const buildings = [
    ...existing.buildings.map((b) => (northStripIds.has(b.id) ? (canonicalById.get(b.id) ?? b) : b)),
    hotpot,
  ];

  const replacedPropIds = new Set([
    'prop_vending_office',
    'prop_scooter_office',
    'prop_bus_stop_n',
    'prop_trash_north_w',
    'prop_snack_mall',
    'prop_trash_bus_n',
    'prop_vending_hosp',
    'prop_bench_hosp',
    'prop_tree_ginkgo_hosp',
  ]);
  const canonicalPropsById = new Map(canonical.props.map((p) => [p.id, p]));
  const props = existing.props.map((p) =>
    replacedPropIds.has(p.id) && canonicalPropsById.has(p.id) ? canonicalPropsById.get(p.id)! : p,
  );

  const collisionPolygons = [
    ...existing.collisionPolygons.filter((c) => !c.buildingId || !northStripIds.has(c.buildingId)),
    ...canonical.collisionPolygons.filter((c) => c.buildingId && northStripIds.has(c.buildingId)),
  ];

  const portals = [
    ...existing.portals.filter((p) => !p.buildingId || !northStripIds.has(p.buildingId)),
    ...canonical.portals.filter((p) => p.buildingId && northStripIds.has(p.buildingId)),
  ];

  const landmarks = [
    ...existing.landmarks.filter((l) => !l.buildingId || !northStripIds.has(l.buildingId)),
    ...canonical.landmarks.filter((l) => l.buildingId && northStripIds.has(l.buildingId)),
  ];

  return {
    changed: true,
    map: {
      ...existing,
      buildings,
      props,
      collisionPolygons,
      portals,
      landmarks,
    },
  };
}
