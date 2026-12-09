import { isoRect, isoToScreen, PLANTER_RECTS_METRIC, polygonBounds } from './iso.js';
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
  enterable?: boolean;
  compoundId?: string | null;
  textures: Building['textures'];
}

function makeIsoBuilding(spec: BuildingPlacement): Building {
  const enterable = spec.enterable ?? true;
  const fc = isoToScreen(spec.u1, spec.w1);
  const x = Math.round(fc.x - (spec.fcRatio - 0.5) * spec.width);
  const y = fc.y;
  const f1W = Math.round(spec.width * 0.84);
  const f1H = 148;
  const floorBounds: Building['floorBounds'] = {
    '1': { offsetX: -Math.round(f1W / 2), offsetY: -158, w: f1W, h: f1H },
  };
  if (enterable && spec.floors.includes(2)) {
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
    floors: enterable ? spec.floors : [1],
    occlusionBaselineOffsetY: -10,
    hasInteriorCutaway: enterable,
    enterable,
    compoundId: spec.compoundId ?? null,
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
 * 1:1 real-scale Chengdu Yulin core neighborhood (`365m x 360m`, `u in [0..365]`, `w in [0..360]`),
 * anchored to real OpenStreetMap roads & ESRI satellite morphology:
 * - Perimeter roads: 玉林西路/玉林东路 (north), 玉林中路 (west), 玉林街 (east), 玉林中横巷/玉林横街 (south)
 * - Interior alleys: 玉林七巷, 玉林西街, 玉林四巷, 玉林上横巷, 玉林内横巷
 * - 12 enterable Buildings (4 residential compounds + 8 civic/commercial landmarks) + 26 Scenery Buildings
 */
export function createDefaultTownMap(): TownMap {
  const zones: Zone[] = [
    // 4 real perimeter main roads
    makeIsoZone('zone_yulin_north_road', '玉林西路·玉林东路', 'road', -14, 12, 384, 22),
    makeIsoZone('zone_yulin_mid_road', '玉林中路', 'road', 10, -14, 20, 376),
    makeIsoZone('zone_yulin_east_road', '玉林街', 'road', 344, -14, 354, 376),
    makeIsoZone('zone_yulin_south_road', '玉林中横巷·玉林横街', 'road', -14, 338, 384, 348),
    // 5 real interior lanes
    makeIsoZone('zone_yulin_lane_7', '玉林七巷', 'lane', 94, 22, 101, 338),
    makeIsoZone('zone_yulin_west_st', '玉林西街', 'lane', 196, 22, 203, 338),
    makeIsoZone('zone_yulin_lane_4', '玉林四巷', 'lane', 274, 22, 281, 338),
    makeIsoZone('zone_yulin_upper_cross', '玉林上横巷', 'lane', 20, 138, 344, 144),
    makeIsoZone('zone_yulin_lower_cross', '玉林内横巷', 'lane', 20, 244, 344, 250),
    // 4 real Yulin signature outdoor micro-scenes
    makeIsoZone('zone_school_track', '成都市玉林小学操场', 'school_track', 128, 48, 178, 124),
    makeIsoZone('zone_yulin_plaza', '玉林七巷健身小广场（成都迪士尼）', 'fitness_square', 103, 168, 144, 206),
    makeIsoZone('zone_teahouse_yard', '关爱苑老茶馆院坝', 'teahouse_yard', 54, 168, 92, 206),
    makeIsoZone('zone_basketball_court', '玉林综合市场社区篮球场', 'basketball_court', 106, 284, 148, 318),
    // 4 real residential compound courtyards
    makeIsoZone('zone_compound_guanai', '关爱苑院落', 'courtyard', 24, 148, 92, 240),
    makeIsoZone('zone_compound_guihua', '桂花园院落', 'courtyard', 206, 148, 272, 240),
    makeIsoZone('zone_compound_wenxin', '温馨苑院落', 'courtyard', 24, 252, 92, 334),
    makeIsoZone('zone_compound_highrise', '玉林东路电梯公寓院落', 'courtyard', 284, 148, 342, 240),
  ];

  // 12 Enterable Buildings (4 residential compound main buildings + 8 civic/commercial landmarks)
  const enterableSpecs: BuildingPlacement[] = [
    {
      id: 'bldg_yulin_tavern',
      name: '玉林西路小酒馆',
      preset: 'yulin_tavern',
      category: 'commercial_complex',
      u0: 26,
      w0: 27,
      u1: 37,
      w1: 35,
      width: 560,
      height: 355,
      fcRatio: 0.61,
      floors: [1],
      textures: {
        exterior: '/assets/realistic/yulin_tavern_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_hospital',
      name: '玉林北路社区卫生服务站',
      preset: 'hospital',
      category: 'public_service',
      u0: 26,
      w0: 72,
      u1: 36,
      w1: 80,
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
      id: 'bldg_mall_complex',
      name: '玉林生活广场（1F 永辉超市 / 2F 太平洋电影院）',
      preset: 'mall_complex',
      category: 'commercial_complex',
      u0: 208,
      w0: 26,
      u1: 224,
      w1: 35,
      width: 740,
      height: 416,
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
      name: '玉林老火锅（1F 九宫格大堂 / 2F 观景包间）',
      preset: 'hotpot_restaurant',
      category: 'commercial_complex',
      u0: 244,
      w0: 27,
      u1: 255,
      w1: 35,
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
      id: 'bldg_office_tower',
      name: '玉林文创办公楼',
      preset: 'office_tower',
      category: 'office_building',
      u0: 292,
      w0: 26,
      u1: 305,
      w1: 35,
      width: 620,
      height: 466,
      fcRatio: 0.7,
      floors: [1, 2],
      textures: {
        exterior: '/assets/realistic/office_tower_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_apt_old_3',
      name: '关爱苑 1栋（玉林七巷老步梯房）',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 32,
      w0: 168,
      u1: 42,
      w1: 174,
      width: 603,
      height: 840,
      fcRatio: 0.674,
      floors: [1, 2],
      compoundId: 'compound_guanai',
      textures: {
        exterior: '/assets/realistic/apt_old_3_ext.webp',
        interior: '/assets/realistic/apt_old_3_int.webp',
        nightGlow: null,
      },
    },
    {
      id: 'bldg_apt_guihua',
      name: '桂花园 1栋（玉林四巷微更新小区）',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 214,
      w0: 168,
      u1: 226,
      w1: 175,
      width: 590,
      height: 760,
      fcRatio: 0.66,
      floors: [1, 2],
      compoundId: 'compound_guihua',
      textures: {
        exterior: '/assets/realistic/apt_guihua_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_apt_highrise',
      name: '玉林东路电梯公寓 1栋',
      preset: 'apt_highrise',
      category: 'high_rise_residential',
      u0: 292,
      w0: 170,
      u1: 301,
      w1: 176,
      width: 464,
      height: 680,
      fcRatio: 0.628,
      floors: [1, 2],
      compoundId: 'compound_highrise',
      textures: {
        exterior: '/assets/realistic/apt_highrise_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_apt_wenxin',
      name: '温馨苑 1栋（综合市场旁宿舍楼）',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 30,
      w0: 262,
      u1: 42,
      w1: 269,
      width: 590,
      height: 760,
      fcRatio: 0.66,
      floors: [1, 2],
      compoundId: 'compound_wenxin',
      textures: {
        exterior: '/assets/realistic/apt_wenxin_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_yulin_market',
      name: '玉林综合市场',
      preset: 'yulin_market',
      category: 'commercial_complex',
      u0: 58,
      w0: 308,
      u1: 76,
      w1: 319,
      width: 720,
      height: 410,
      fcRatio: 0.67,
      floors: [1],
      textures: {
        exterior: '/assets/realistic/yulin_market_ext.webp',
        interior: null,
        nightGlow: null,
      },
    },
    {
      id: 'bldg_police_station',
      name: '玉林派出所',
      preset: 'police_station',
      category: 'public_service',
      u0: 162,
      w0: 296,
      u1: 170,
      w1: 302,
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
      name: '成都农商银行（玉林支行）',
      preset: 'bank',
      category: 'public_service',
      u0: 306,
      w0: 298,
      u1: 317,
      w1: 305,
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

  // 26 Scenery Buildings (风貌建筑, enterable: false) matching real OSM parallel east-west Yulin blocks
  const scenerySpecs: BuildingPlacement[] = [
    // NW block (玉林西路 / 互助苑 / 携手苑)
    {
      id: 'scenery_nw_wenxin',
      name: '玉林西路临街商住楼',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 62, w0: 27, u1: 74, w1: 34,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_wenxin_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_huzhu_1',
      name: '互助苑 1栋',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 62, w0: 70, u1: 74, w1: 77,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_xieshou_1',
      name: '携手苑 1栋',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 30, w0: 112, u1: 40, w1: 118,
      width: 570, height: 780, fcRatio: 0.674, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_old_3_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_xieshou_2',
      name: '携手苑 2栋',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 62, w0: 112, u1: 74, w1: 119,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    // North-Center: 成都市玉林小学教学楼 & 玉林东路北沿街
    {
      id: 'scenery_yulin_school_1',
      name: '成都市玉林小学教学楼',
      preset: 'yulin_school',
      category: 'public_service',
      u0: 106, w0: 66, u1: 120, w1: 74,
      width: 600, height: 470, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/yulin_school_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_north_shop_1',
      name: '玉林东路老街底商楼',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 122, w0: 27, u1: 134, w1: 34,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_wenxin_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_yulin_school_2',
      name: '玉林小学实验楼',
      preset: 'yulin_school',
      category: 'public_service',
      u0: 162, w0: 27, u1: 176, w1: 35,
      width: 590, height: 460, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/yulin_school_ext.webp', interior: null, nightGlow: null },
    },
    // NE block: 枇杷园 & 玉林四巷文创街
    {
      id: 'scenery_pipa_1',
      name: '枇杷园 1栋',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 212, w0: 74, u1: 224, w1: 81,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_lane4_shops',
      name: '玉林四巷·长野书局与爱转角咖啡',
      preset: 'yulin_scenery_shops',
      category: 'commercial_complex',
      u0: 252, w0: 74, u1: 264, w1: 81,
      width: 540, height: 400, fcRatio: 0.67, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/yulin_scenery_shops_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_pipa_2',
      name: '枇杷园 2栋',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 212, w0: 114, u1: 222, w1: 120,
      width: 570, height: 780, fcRatio: 0.674, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_old_3_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_lane4_res',
      name: '玉林四巷微更新居民楼',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 250, w0: 114, u1: 262, w1: 121,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_east_res_1',
      name: '玉林街北段商住楼',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 294, w0: 74, u1: 306, w1: 81,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_wenxin_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_east_res_2',
      name: '玉林街中段老住宅',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 294, w0: 114, u1: 306, w1: 121,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    // Center-West: 关爱苑 & 爱心苑围合楼
    {
      id: 'scenery_guanai_2',
      name: '关爱苑 2栋',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 32, w0: 218, u1: 42, w1: 224,
      width: 570, height: 780, fcRatio: 0.674, floors: [1], enterable: false, compoundId: 'compound_guanai',
      textures: { exterior: '/assets/realistic/apt_old_3_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_aixin_1',
      name: '爱心苑 1栋',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 66, w0: 218, u1: 78, w1: 225,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false, compoundId: 'compound_guanai',
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    // Center: 玉林西街老单位宿舍
    {
      id: 'scenery_westst_1',
      name: '玉林西街老宿舍 1栋',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 162, w0: 168, u1: 172, w1: 174,
      width: 570, height: 780, fcRatio: 0.674, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_old_3_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_westst_2',
      name: '玉林西街老宿舍 2栋',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 162, w0: 216, u1: 174, w1: 223,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_wenxin_ext.webp', interior: null, nightGlow: null },
    },
    // Center-East: 桂花园 / 樱花园 / 紫荆园围合院落
    {
      id: 'scenery_guihua_2',
      name: '桂花园 2栋',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 250, w0: 168, u1: 262, w1: 175,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false, compoundId: 'compound_guihua',
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_yinghua_1',
      name: '樱花园 1栋',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 214, w0: 218, u1: 224, w1: 224,
      width: 570, height: 780, fcRatio: 0.674, floors: [1], enterable: false, compoundId: 'compound_guihua',
      textures: { exterior: '/assets/realistic/apt_old_3_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_zijing_1',
      name: '紫荆园 1栋',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 250, w0: 218, u1: 262, w1: 225,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false, compoundId: 'compound_guihua',
      textures: { exterior: '/assets/realistic/apt_wenxin_ext.webp', interior: null, nightGlow: null },
    },
    // East: 玉林东路电梯公寓 2栋 & 玉林街牛肉面底商
    {
      id: 'scenery_highrise_2',
      name: '玉林东路电梯公寓 2栋',
      preset: 'apt_highrise',
      category: 'high_rise_residential',
      u0: 292, w0: 218, u1: 301, w1: 224,
      width: 464, height: 680, fcRatio: 0.628, floors: [1], enterable: false, compoundId: 'compound_highrise',
      textures: { exterior: '/assets/realistic/apt_highrise_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_east_noodle_shop',
      name: '玉林街·皇城坝坝牛肉面与咖啡馆',
      preset: 'yulin_scenery_shops',
      category: 'commercial_complex',
      u0: 322, w0: 174, u1: 334, w1: 181,
      width: 520, height: 390, fcRatio: 0.67, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/yulin_scenery_shops_ext.webp', interior: null, nightGlow: null },
    },
    // SW: 温馨苑 2栋 & 亲和苑
    {
      id: 'scenery_wenxin_2',
      name: '温馨苑 2栋',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 66, w0: 262, u1: 78, w1: 269,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false, compoundId: 'compound_wenxin',
      textures: { exterior: '/assets/realistic/apt_wenxin_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_qinhe_1',
      name: '亲和苑 1栋',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 28, w0: 310, u1: 38, w1: 316,
      width: 570, height: 780, fcRatio: 0.674, floors: [1], enterable: false, compoundId: 'compound_wenxin',
      textures: { exterior: '/assets/realistic/apt_old_3_ext.webp', interior: null, nightGlow: null },
    },
    // SE: 玉林横街 & 玉林四巷南口
    {
      id: 'scenery_se_guihua',
      name: '玉林横街老居民楼',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 216, w0: 274, u1: 228, w1: 281,
      width: 570, height: 730, fcRatio: 0.66, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'scenery_se_shops',
      name: '玉林四巷南口文创小铺',
      preset: 'yulin_scenery_shops',
      category: 'commercial_complex',
      u0: 254, w0: 298, u1: 266, w1: 305,
      width: 520, height: 390, fcRatio: 0.67, floors: [1], enterable: false,
      textures: { exterior: '/assets/realistic/yulin_scenery_shops_ext.webp', interior: null, nightGlow: null },
    },
  ];

  const buildings: Building[] = [...enterableSpecs, ...scenerySpecs].map(makeIsoBuilding);
  const byId = new Map(buildings.map((b) => [b.id, b]));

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
    return {
      id,
      name,
      preset,
      buildingId,
      floor: 2,
      x: Math.round(host.x + offsetX),
      y: Math.round(host.y + offsetYFromBase),
      width,
      height,
      scale: 1,
      rotationDeg: 0,
      occlusionBaselineOffsetY: 0,
      texture,
    };
  };

  // Lush continuous plane / ginkgo / ficus street tree canopy along real Yulin roads & alleys
  const streetTrees: Prop[] = [];
  let treeIdx = 0;
  const addTree = (
    preset: 'plane_tree' | 'ginkgo_tree' | 'ficus_tree' | 'crape_myrtle' | 'bamboo_clump',
    label: string,
    u: number,
    w: number,
  ) => {
    treeIdx += 1;
    const texMap = {
      plane_tree: ['/assets/realistic/plane_tree.webp', 210, 224],
      ginkgo_tree: ['/assets/realistic/ginkgo_tree.webp', 202, 224],
      ficus_tree: ['/assets/realistic/ficus_tree.webp', 216, 206],
      crape_myrtle: ['/assets/realistic/crape_myrtle.webp', 176, 184],
      bamboo_clump: ['/assets/realistic/bamboo_clump.webp', 138, 136],
    } as const;
    const [tex, wPx, hPx] = texMap[preset];
    streetTrees.push(makeProp(`prop_tree_${treeIdx}`, label, preset, u, w, wPx, hPx, tex, -10));
  };

  // North road (玉林西路/东路) plane & ginkgo canopy
  for (const u of [18, 48, 86, 112, 152, 192, 234, 272, 318, 358]) {
    addTree(u % 4 === 0 ? 'ginkgo_tree' : 'plane_tree', '玉林东路法国梧桐', u, 10.5);
  }
  for (const u of [44, 88, 148, 190, 234, 270, 326]) {
    addTree('plane_tree', '玉林东路林荫梧桐', u, 24.0);
  }
  // West road (玉林中路) & East road (玉林街)
  for (const w of [48, 96, 150, 202, 256, 308]) {
    addTree('plane_tree', '玉林中路行道梧桐', 8.5, w);
    addTree(w > 180 ? 'ginkgo_tree' : 'plane_tree', '玉林街行道树', 356.0, w);
  }
  // South road (玉林中横巷 / 玉林横街)
  for (const u of [46, 90, 152, 196, 242, 290, 336]) {
    addTree('ficus_tree', '玉林中横巷黄葛树', u, 350.0);
  }
  // Interior alleys (玉林七巷、玉林西街、玉林四巷) & courtyards
  for (const w of [54, 128, 162, 236, 292]) {
    addTree('plane_tree', '玉林七巷梧桐树', 92.5, w);
    addTree('ginkgo_tree', '玉林四巷银杏树', 283.0, w);
  }
  for (const w of [90, 188, 274]) {
    addTree('ficus_tree', '玉林西街黄葛树', 194.5, w);
  }
  // Courtyard accents (bamboo & crape myrtle)
  addTree('bamboo_clump', '关爱苑墙角慈竹', 53, 174);
  addTree('bamboo_clump', '桂花园庭院慈竹', 209, 188);
  addTree('bamboo_clump', '电梯公寓庭院竹丛', 287, 192);
  addTree('crape_myrtle', '健身小广场紫薇花树', 142, 174);
  addTree('crape_myrtle', '玉林四巷紫薇花树', 272, 92);

  // Planter shrubs along PLANTER_RECTS_METRIC
  const shrubSpecs: ReadonlyArray<{ preset: Prop['preset']; tex: string; w: number; h: number }> = [
    { preset: 'shrub_boxwood', tex: '/assets/realistic/shrub_boxwood.webp', w: 54, h: 42 },
    { preset: 'shrub_photinia', tex: '/assets/realistic/shrub_photinia.webp', w: 56, h: 46 },
    { preset: 'shrub_bougainvillea', tex: '/assets/realistic/shrub_bougainvillea.webp', w: 60, h: 48 },
    { preset: 'shrub_fern', tex: '/assets/realistic/shrub_fern.webp', w: 52, h: 40 },
  ];
  const planterShrubs: Prop[] = [];
  let shrubIdx = 0;
  PLANTER_RECTS_METRIC.forEach(([u0, w0, u1, w1], pIdx) => {
    const count = Math.max(2, Math.floor((u1 - u0) / 5.5));
    for (let i = 0; i < count; i++) {
      const frac = (i + 0.5) / count;
      const su = u0 + (u1 - u0) * frac;
      const sw = (w0 + w1) * 0.5;
      const sp = shrubSpecs[(pIdx + i) % shrubSpecs.length];
      shrubIdx += 1;
      planterShrubs.push(makeProp(`prop_shrub_${shrubIdx}`, '花坛灌木', sp.preset, su, sw, sp.w, sp.h, sp.tex, -2));
    }
  });

  // Shared bikes parked along Yulin roads (props only; riding deferred)
  const sharedBikes: Prop[] = [
    makeProp('prop_bike_1', '青桔单车（玉林东路）', 'bike_qingju', 202, 24.5, 48, 38, '/assets/realistic/bike_qingju.webp', -4),
    makeProp('prop_bike_2', '美团单车（玉林东路）', 'bike_meituan', 204, 24.8, 48, 38, '/assets/realistic/bike_meituan.webp', -4),
    makeProp('prop_bike_3', '哈啰单车（玉林中路）', 'bike_hellobike', 22.5, 84, 48, 38, '/assets/realistic/bike_hellobike.webp', -4),
    makeProp('prop_bike_4', '青桔单车（玉林四巷口）', 'bike_qingju', 272, 24.8, 48, 38, '/assets/realistic/bike_qingju.webp', -4),
    makeProp('prop_bike_5', '美团单车（综合市场外）', 'bike_meituan', 84, 336, 48, 38, '/assets/realistic/bike_meituan.webp', -4),
    makeProp('prop_bike_6', '哈啰单车（玉林街）', 'bike_hellobike', 341, 186, 48, 38, '/assets/realistic/bike_hellobike.webp', -4),
  ];

  const props: Prop[] = [
    // === 1. Real Yulin Bus Stops (玉林中路站 & 玉林街站) ===
    makeProp('prop_bus_stop_west', '玉林中路公交站', 'bus_stop', 22.5, 118, 168, 108, '/assets/realistic/bus_stop.webp', -6, 1, 90),
    makeProp('prop_bus_stop_east', '玉林街公交站', 'bus_stop', 341.5, 126, 168, 108, '/assets/realistic/bus_stop.webp', -6, 1, 90),
    makeProp('prop_bus_stop_north', '玉林东路公交站', 'bus_stop', 186, 23.8, 168, 108, '/assets/realistic/bus_stop.webp', -6, 1, 0),

    // === 2. 关爱苑老茶馆院坝 (老王茶馆 + 4 桌露天麻将) ===
    makeProp('prop_tea_stall', '老王茶馆茶水摊', 'tea_stall', 64, 174, 134, 112, '/assets/realistic/tea_stall.webp', -8),
    makeProp('prop_mahjong_1', '老王茶馆1号麻将桌', 'mahjong_table', 64, 186, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),
    makeProp('prop_mahjong_2', '老王茶馆2号麻将桌', 'mahjong_table', 79, 186, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),
    makeProp('prop_mahjong_3', '老王茶馆3号麻将桌', 'mahjong_table', 64, 198, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),
    makeProp('prop_mahjong_4', '老王茶馆4号麻将桌', 'mahjong_table', 79, 198, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),

    // === 3. 玉林七巷健身小广场（成都迪士尼）===
    makeProp('prop_fitness_1', '成都迪士尼漫步机·左', 'fitness_walker', 112, 178, 56, 72, '/assets/realistic/fitness_walker.webp', -4),
    makeProp('prop_fitness_2', '成都迪士尼漫步机·中', 'fitness_walker', 117, 178, 56, 72, '/assets/realistic/fitness_walker.webp', -4),
    makeProp('prop_fitness_3', '成都迪士尼漫步机·右', 'fitness_walker', 122, 178, 56, 72, '/assets/realistic/fitness_walker.webp', -4),
    makeProp('prop_bench_plaza_1', '健身小广场长椅·西', 'bench', 109, 192, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_bench_plaza_2', '健身小广场长椅·东', 'bench', 135, 192, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_stone_table_1', '象棋石桌·西', 'stone_table', 115, 196, 56, 46, null, -4),
    makeProp('prop_stone_table_2', '象棋石桌·东', 'stone_table', 129, 196, 56, 46, null, -4),
    makeProp('prop_dance_speaker', '广场舞移动音箱', 'dance_speaker', 136, 182, 42, 54, null, -4),
    makeProp('prop_bulletin_board', '玉林社区公告与失信通报栏', 'bulletin_board', 138, 202, 72, 76, null, -4),

    // === 4. 玉林烟火街边摊、快递柜与日常市政设施 ===
    makeProp('prop_bingfen_cart', '小宝手搓冰粉三轮车', 'ice_jelly_tricycle', 86, 326, 112, 88, '/assets/realistic/bingfen_tricycle.webp', -6),
    makeProp('prop_snack_market', '玉林综合市场口锅盔小吃车', 'snack_cart', 50, 328, 92, 78, '/assets/realistic/snack_cart.webp', -6),
    makeProp('prop_snack_lane4', '玉林四巷口冷锅串串车', 'snack_cart', 268, 42, 92, 78, '/assets/realistic/snack_cart.webp', -6),
    makeProp('prop_parcel_guanai', '关爱苑丰巢快递柜', 'parcel_locker', 46, 176, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_parcel_guihua', '桂花园丰巢快递柜', 'parcel_locker', 234, 178, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_parcel_highrise', '电梯公寓丰巢快递柜', 'parcel_locker', 308, 180, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_parcel_wenxin', '温馨苑丰巢快递柜', 'parcel_locker', 48, 272, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_vending_office', '办公楼自动贩卖机', 'vending_machine', 312, 38, 46, 68, '/assets/realistic/vending_machine.webp', -5),
    makeProp('prop_vending_market', '综合市场口饮品机', 'vending_machine', 82, 320, 46, 68, '/assets/realistic/vending_machine.webp', -5),
    makeProp('prop_police_car', '玉林派出所巡逻警车', 'police_car', 178, 304, 168, 100, '/assets/realistic/police_car.webp', -8, 1, 0),
    makeProp('prop_scooter_rider', '阿飞外卖电瓶车', 'delivery_scooter', 52, 274, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),
    makeProp('prop_scooter_hotpot', '火锅店门前电瓶车', 'delivery_scooter', 260, 38, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),
    makeProp('prop_bench_tavern', '玉林西路长椅', 'bench', 44, 38, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_bench_court', '篮球场边休息长椅', 'bench', 108, 322, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_utility_1', '市政配电箱（玉林东路）', 'utility_box', 236, 25, 44, 60, '/assets/realistic/utility_box.webp', -5),
    makeProp('prop_hydrant_1', '消防栓（玉林七巷口）', 'fire_hydrant', 93, 25, 24, 42, '/assets/realistic/fire_hydrant.webp', -4),
    makeProp('prop_trash_1', '分类垃圾桶（玉林生活广场）', 'trash_bin', 230, 38, 38, 40, '/assets/realistic/trash_bin.webp', -4),
    makeProp('prop_trash_2', '分类垃圾桶（综合市场）', 'trash_bin', 56, 326, 38, 40, '/assets/realistic/trash_bin.webp', -4),

    // === 5. Street lamps ===
    makeProp('prop_lamp_1', '玉林西路路灯', 'street_lamp', 42, 23, 38, 168, null, -4),
    makeProp('prop_lamp_2', '玉林东路路灯·西', 'street_lamp', 150, 23, 38, 168, null, -4),
    makeProp('prop_lamp_3', '玉林东路路灯·东', 'street_lamp', 264, 23, 38, 168, null, -4),
    makeProp('prop_lamp_4', '玉林七巷路灯', 'street_lamp', 102, 162, 38, 168, null, -4),
    makeProp('prop_lamp_5', '玉林四巷路灯', 'street_lamp', 273, 162, 38, 168, null, -4),
    makeProp('prop_lamp_6', '玉林中横巷路灯', 'street_lamp', 156, 336, 38, 168, null, -4),

    // === 6. Rooftop life props on enterable buildings ===
    makeRoofProp('prop_roof_guanai_tank', '关爱苑楼顶水塔', 'rooftop_water_tank', 'bldg_apt_old_3', -68, -748, 54, 100, '/assets/realistic/rooftop_water_tank.webp'),
    makeRoofProp('prop_roof_guanai_veg', '关爱苑楼顶小菜园', 'rooftop_veg_garden', 'bldg_apt_old_3', 28, -714, 92, 96, '/assets/realistic/rooftop_veg_garden.webp'),
    makeRoofProp('prop_roof_police_solar', '玉林派出所太阳能', 'rooftop_solar', 'bldg_police_station', 22, -412, 74, 88, '/assets/realistic/rooftop_solar.webp'),
    makeRoofProp('prop_roof_bank_ac', '农商行楼顶外机', 'rooftop_ac_units', 'bldg_bank', 52, -346, 70, 64, '/assets/realistic/rooftop_ac_units.webp'),

    ...streetTrees,
    ...planterShrubs,
    ...sharedBikes,
  ];

  // Building collisions:
  // - Enterable Buildings: cutaway interior walls with front doorway gap
  // - Scenery Buildings (enterable: false): solid footprint polygon so avatars walk cleanly around them
  const collisionPolygons: CollisionPolygon[] = [];
  for (const b of buildings) {
    if (b.enterable === false) {
      if (b.basePolygon && b.basePolygon.length >= 3) {
        collisionPolygons.push({
          id: `col_${b.id}_solid`,
          buildingId: b.id,
          floor: 1,
          points: b.basePolygon,
        });
      }
      continue;
    }
    const doorHalf =
      b.id === 'bldg_mall_complex' ||
      b.id === 'bldg_office_tower' ||
      b.id === 'bldg_hotpot' ||
      b.id === 'bldg_yulin_market'
        ? 68
        : 54;
    collisionPolygons.push(...buildInteriorWallPolygons(b.id, b.x, b.y, b.floorBounds, doorHalf));
  }

  // Outdoor prop collision footprints
  const propColliders: Array<{ propId: string; hw: number; hh: number }> = [
    { propId: 'prop_tea_stall', hw: 34, hh: 18 },
    { propId: 'prop_mahjong_1', hw: 34, hh: 22 },
    { propId: 'prop_mahjong_2', hw: 34, hh: 22 },
    { propId: 'prop_mahjong_3', hw: 34, hh: 22 },
    { propId: 'prop_mahjong_4', hw: 34, hh: 22 },
    { propId: 'prop_bench_plaza_1', hw: 28, hh: 10 },
    { propId: 'prop_bench_plaza_2', hw: 28, hh: 10 },
    { propId: 'prop_stone_table_1', hw: 20, hh: 12 },
    { propId: 'prop_stone_table_2', hw: 20, hh: 12 },
    { propId: 'prop_bingfen_cart', hw: 26, hh: 16 },
    { propId: 'prop_police_car', hw: 64, hh: 24 },
    { propId: 'prop_bulletin_board', hw: 30, hh: 10 },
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

  // Paired bidirectional 1F <-> 2F Portals for all 7 two-story enterable buildings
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
    ...makePortalPair('apt3', 'bldg_apt_old_3', '关爱苑步梯 1F→2F', '关爱苑步梯 2F→1F'),
    ...makePortalPair('guihua', 'bldg_apt_guihua', '桂花园步梯 1F→2F', '桂花园步梯 2F→1F'),
    ...makePortalPair('wenxin', 'bldg_apt_wenxin', '温馨苑步梯 1F→2F', '温馨苑步梯 2F→1F'),
    ...makePortalPair('highrise', 'bldg_apt_highrise', '电梯公寓电梯 1F→2F', '电梯公寓电梯 2F→1F'),
    ...makePortalPair('office', 'bldg_office_tower', '玉林文创楼电梯 1F→2F', '玉林文创楼电梯 2F→1F'),
    ...makePortalPair('mall', 'bldg_mall_complex', '玉林生活广场扶梯 1F→2F', '玉林生活广场扶梯 2F→1F'),
    ...makePortalPair('hotpot', 'bldg_hotpot', '玉林老火锅木梯 1F→2F', '玉林老火锅木梯 2F→1F'),
  ];

  // Landmarks: all outdoor Yulin icons + all 4 residential compounds (1F/2F) + all 8 commercial/civic buildings
  const plazaCenter = isoToScreen(123, 188);
  const schoolGate = isoToScreen(142, 130);
  const lane4Corner = isoToScreen(266, 86);
  const courtCenter = isoToScreen(127, 301);

  const aptGuanai = byId.get('bldg_apt_old_3')!;
  const aptGuihua = byId.get('bldg_apt_guihua')!;
  const aptWenxin = byId.get('bldg_apt_wenxin')!;
  const highrise = byId.get('bldg_apt_highrise')!;
  const office = byId.get('bldg_office_tower')!;
  const mall = byId.get('bldg_mall_complex')!;
  const hotpot = byId.get('bldg_hotpot')!;
  const market = byId.get('bldg_yulin_market')!;
  const tavern = byId.get('bldg_yulin_tavern')!;
  const police = byId.get('bldg_police_station')!;
  const bank = byId.get('bldg_bank')!;
  const hospital = byId.get('bldg_hospital')!;
  const mj1 = propById.get('prop_mahjong_1')!;
  const mj2 = propById.get('prop_mahjong_2')!;
  const bf = propById.get('prop_bingfen_cart')!;
  const bb = propById.get('prop_bulletin_board')!;

  const landmarks: Landmark[] = [
    // Outdoor Yulin landmarks
    { id: 'lm_plaza_center', name: '玉林七巷健身小广场（成都迪士尼）', buildingId: null, floor: 1, x: plazaCenter.x, y: plazaCenter.y, facing: 'down', interactionType: 'walk', capacity: 14 },
    { id: 'lm_teahouse_mj1', name: '关爱苑老王茶馆1号麻将桌', buildingId: null, floor: 1, x: mj1.x, y: mj1.y + 18, facing: 'up', interactionType: 'mahjong', capacity: 4 },
    { id: 'lm_teahouse_mj2', name: '关爱苑老王茶馆2号麻将桌', buildingId: null, floor: 1, x: mj2.x, y: mj2.y + 18, facing: 'up', interactionType: 'mahjong', capacity: 4 },
    { id: 'lm_bingfen_stall', name: '玉林综合市场口冰粉摊', buildingId: null, floor: 1, x: bf.x, y: bf.y + 22, facing: 'up', interactionType: 'counter', capacity: 4 },
    { id: 'lm_bulletin_board', name: '玉林社区公告与失信通报栏', buildingId: null, floor: 1, x: bb.x, y: bb.y + 22, facing: 'up', interactionType: 'walk', capacity: 4 },
    { id: 'lm_school_gate', name: '成都市玉林小学操场门口', buildingId: null, floor: 1, x: schoolGate.x, y: schoolGate.y, facing: 'down', interactionType: 'walk', capacity: 8 },
    { id: 'lm_lane4_corner', name: '玉林四巷·长野书局与爱转角咖啡', buildingId: null, floor: 1, x: lane4Corner.x, y: lane4Corner.y, facing: 'down', interactionType: 'seat', capacity: 6 },
    { id: 'lm_basketball_court', name: '玉林综合市场社区篮球场', buildingId: null, floor: 1, x: courtCenter.x, y: courtCenter.y, facing: 'down', interactionType: 'walk', capacity: 8 },

    // 4 Enterable Residential Compounds (8 home floor landmarks housing all 20 residents)
    { id: 'lm_apt3_1f_home', name: '关爱苑 1栋 1F 院坝住户', buildingId: aptGuanai.id, floor: 1, x: aptGuanai.x + 56, y: aptGuanai.y - 72, facing: 'down', interactionType: 'seat', capacity: 6 },
    { id: 'lm_apt3_2f_home', name: '关爱苑 1栋 2F 201 室', buildingId: aptGuanai.id, floor: 2, x: aptGuanai.x + 56, y: aptGuanai.y - 246, facing: 'down', interactionType: 'bed', capacity: 6 },
    { id: 'lm_guihua_1f_home', name: '桂花园 1栋 1F 102 室', buildingId: aptGuihua.id, floor: 1, x: aptGuihua.x + 54, y: aptGuihua.y - 72, facing: 'down', interactionType: 'seat', capacity: 5 },
    { id: 'lm_guihua_2f_home', name: '桂花园 1栋 2F 202 室', buildingId: aptGuihua.id, floor: 2, x: aptGuihua.x + 54, y: aptGuihua.y - 246, facing: 'down', interactionType: 'bed', capacity: 5 },
    { id: 'lm_wenxin_1f_home', name: '温馨苑 1栋 1F 101 室', buildingId: aptWenxin.id, floor: 1, x: aptWenxin.x + 54, y: aptWenxin.y - 72, facing: 'down', interactionType: 'seat', capacity: 4 },
    { id: 'lm_wenxin_2f_home', name: '温馨苑 1栋 2F 203 室', buildingId: aptWenxin.id, floor: 2, x: aptWenxin.x + 54, y: aptWenxin.y - 246, facing: 'down', interactionType: 'bed', capacity: 4 },
    { id: 'lm_highrise_1f_lobby', name: '玉林东路电梯公寓 1F 入户大堂', buildingId: highrise.id, floor: 1, x: highrise.x + 48, y: highrise.y - 72, facing: 'down', interactionType: 'seat', capacity: 5 },
    { id: 'lm_highrise_2f_studio', name: '玉林东路电梯公寓 2F 白领套间', buildingId: highrise.id, floor: 2, x: highrise.x + 48, y: highrise.y - 246, facing: 'down', interactionType: 'bed', capacity: 6 },

    // 8 Enterable Civic & Commercial Landmarks
    { id: 'lm_office_2f_desk', name: '玉林文创办公楼 2F 创意工位', buildingId: office.id, floor: 2, x: office.x + 50, y: office.y - 246, facing: 'up', interactionType: 'seat', capacity: 6 },
    { id: 'lm_mall_1f_supermarket', name: '玉林生活广场 1F 永辉超市生鲜区', buildingId: mall.id, floor: 1, x: mall.x + 50, y: mall.y - 72, facing: 'up', interactionType: 'counter', capacity: 6 },
    { id: 'lm_mall_2f_cinema', name: '玉林生活广场 2F 太平洋电影院', buildingId: mall.id, floor: 2, x: mall.x + 80, y: mall.y - 246, facing: 'right', interactionType: 'seat', capacity: 8 },
    { id: 'lm_hotpot_1f_hall', name: '玉林老火锅 1F 九宫格大堂', buildingId: hotpot.id, floor: 1, x: hotpot.x + 48, y: hotpot.y - 72, facing: 'up', interactionType: 'seat', capacity: 8 },
    { id: 'lm_hotpot_2f_vip', name: '玉林老火锅 2F 观景包间', buildingId: hotpot.id, floor: 2, x: hotpot.x + 56, y: hotpot.y - 246, facing: 'down', interactionType: 'seat', capacity: 8 },
    { id: 'lm_yulin_market_hall', name: '玉林综合市场 1F 鲜蔬卤菜摊区', buildingId: market.id, floor: 1, x: market.x + 40, y: market.y - 72, facing: 'up', interactionType: 'counter', capacity: 10 },
    { id: 'lm_yulin_tavern_bar', name: '玉林西路小酒馆 1F 民谣吧台', buildingId: tavern.id, floor: 1, x: tavern.x + 40, y: tavern.y - 72, facing: 'up', interactionType: 'seat', capacity: 8 },
    { id: 'lm_police_mediation', name: '玉林派出所 社区警务调解室', buildingId: police.id, floor: 1, x: police.x + 40, y: police.y - 72, facing: 'down', interactionType: 'seat', capacity: 4 },
    { id: 'lm_bank_counter', name: '成都农商银行玉林支行 储蓄柜台', buildingId: bank.id, floor: 1, x: bank.x, y: bank.y - 72, facing: 'up', interactionType: 'counter', capacity: 4 },
    { id: 'lm_hospital_clinic', name: '玉林北路社区卫生服务站 中医诊室', buildingId: hospital.id, floor: 1, x: hospital.x + 20, y: hospital.y - 72, facing: 'up', interactionType: 'seat', capacity: 4 },
  ];

  return {
    meta: {
      townName: '成都·玉林社区',
      version: '0.3.0',
      canvasWidth: 24200,
      canvasHeight: 9800,
      humanReferenceHeightPx: 68,
      navGridSizePx: 32,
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
