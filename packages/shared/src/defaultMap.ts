import { computeRenderedBuildingFootprint } from './geometry.js';
import { isoRect, isoToScreen, PLANTER_RECTS_METRIC, polygonBounds, screenToIso } from './iso.js';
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

/** Build true 3D-aligned isometric 1F walls with a centered front doorway, plus 2F cutaway bounds. */
function buildIsoInteriorWallPolygons(
  buildingId: string,
  ru0: number,
  rw0: number,
  ru1: number,
  rw1: number,
  bx: number,
  by: number,
  floorBounds: Record<string, { offsetX: number; offsetY: number; w: number; h: number }>,
  doorWidthM: number,
): CollisionPolygon[] {
  const polys: CollisionPolygon[] = [];
  const t = 0.6;
  const cu = (ru0 + ru1) / 2;
  const doorHalf = Math.min(doorWidthM / 2, Math.max(1.1, (ru1 - ru0) * 0.24));

  // 1F true isometric perimeter walls matching the 3D GLB mesh 1:1
  polys.push({ id: `col_${buildingId}_f1_north`, buildingId, floor: 1, points: isoRect(ru0, rw0, ru1, rw0 + t) });
  polys.push({ id: `col_${buildingId}_f1_west`, buildingId, floor: 1, points: isoRect(ru0, rw0, ru0 + t, rw1) });
  polys.push({ id: `col_${buildingId}_f1_east`, buildingId, floor: 1, points: isoRect(ru1 - t, rw0, ru1, rw1) });
  if (cu - doorHalf > ru0 + t) {
    polys.push({
      id: `col_${buildingId}_f1_south_l`,
      buildingId,
      floor: 1,
      points: isoRect(ru0, rw1 - t, cu - doorHalf, rw1),
    });
  }
  if (cu + doorHalf < ru1 - t) {
    polys.push({
      id: `col_${buildingId}_f1_south_r`,
      buildingId,
      floor: 1,
      points: isoRect(cu + doorHalf, rw1 - t, ru1, rw1),
    });
  }

  // 2F+ enclosed cutaway bounds
  const wallT = 14;
  for (const [floorKey, fb] of Object.entries(floorBounds)) {
    const floor = Number(floorKey);
    if (floor <= 1) continue;
    const left = bx + fb.offsetX;
    const top = by + fb.offsetY;
    const right = left + fb.w;
    const bottom = top + fb.h;
    polys.push({ id: `col_${buildingId}_f${floor}_top`, buildingId, floor, points: rectPoly(left, top, fb.w, wallT) });
    polys.push({ id: `col_${buildingId}_f${floor}_left`, buildingId, floor, points: rectPoly(left, top, wallT, fb.h) });
    polys.push({ id: `col_${buildingId}_f${floor}_right`, buildingId, floor, points: rectPoly(right - wallT, top, wallT, fb.h) });
    polys.push({ id: `col_${buildingId}_f${floor}_bot`, buildingId, floor, points: rectPoly(left, bottom - wallT, fb.w, wallT) });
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
  /** Exact 1:1 isometric ground footprint in meters [u0..u1, w0..w1]. */
  u0: number;
  w0: number;
  u1: number;
  w1: number;
  /** Number of stories (drives real 3D architectural height = stories * 3.1m + plinth/roof). */
  stories: number;
  floors: number[];
  enterable?: boolean;
  compoundId?: string | null;
  textures: Building['textures'];
}

function makeIsoBuilding(spec: BuildingPlacement): Building {
  const enterable = spec.enterable ?? true;
  const fp = computeRenderedBuildingFootprint(spec.u0, spec.w0, spec.u1, spec.w1, spec.preset);
  const cu = (fp.ru0 + fp.ru1) / 2;
  const cw = (fp.rw0 + fp.rw1) / 2;
  const doorScreen = isoToScreen(cu, fp.rw1);
  const centerScreen = isoToScreen(cu, cw);
  const widthPx = Math.round(fp.visU * 36);
  const heightPx = Math.round(spec.stories * 124);

  const x = doorScreen.x;
  const y = doorScreen.y;
  const f1W = Math.max(220, Math.min(540, Math.round(fp.visU * 24)));
  const f1H = 148;
  const centerDy = centerScreen.y - doorScreen.y; // negative (north of front door)
  const f1OffsetY = Math.round(Math.min(-148, centerDy - f1H / 2));

  const floorBounds: Building['floorBounds'] = {
    '1': { offsetX: -Math.round(f1W / 2), offsetY: f1OffsetY, w: f1W, h: f1H },
  };
  if (enterable && spec.floors.includes(2)) {
    floorBounds['2'] = { offsetX: -Math.round(f1W / 2), offsetY: f1OffsetY - 174, w: f1W, h: f1H };
  }
  return {
    id: spec.id,
    name: spec.name,
    preset: spec.preset,
    category: spec.category,
    x,
    y,
    width: widthPx,
    height: heightPx,
    scale: 1,
    floors: enterable ? spec.floors : [1],
    occlusionBaselineOffsetY: -10,
    hasInteriorCutaway: enterable,
    enterable,
    compoundId: spec.compoundId ?? null,
    cutawayTriggerRect: {
      offsetX: -Math.round(f1W / 2),
      offsetY: f1OffsetY,
      w: f1W,
      h: Math.abs(f1OffsetY) + 34,
    },
    floorBounds,
    basePolygon: isoRect(fp.ru0, fp.rw0, fp.ru1, fp.rw1),
    textures: spec.textures,
  };
}

/**
 * 1:1 real-scale Chengdu Yulin core neighborhood (`365m x 360m`, `v0.4.0` True 3D Urban Fabric):
 * - 4 main perimeter avenues + 8 interior Yulin alleys carving tight 55-90m Chengdu city blocks
 * - 56 true 3D buildings (12 enterable civic/commercial/compound buildings + 44 long realistic 1990s Yulin slabs & shops)
 * - Enclosed walled residential compounds, Yulin Primary School 200m track, Yulin Lane 7 Fitness Square, basketball court
 */
export function createDefaultTownMap(): TownMap {
  const zones: Zone[] = [
    // 4 real perimeter main avenues (10m asphalt + 3m raised granite sidewalks each side)
    makeIsoZone('zone_yulin_north_road', '玉林西路·玉林东路', 'road', -14, 10, 384, 20),
    makeIsoZone('zone_yulin_mid_road', '玉林中路', 'road', 8, -14, 18, 376),
    makeIsoZone('zone_yulin_east_road', '玉林街', 'road', 344, -14, 354, 376),
    makeIsoZone('zone_yulin_south_road', '玉林中横巷·玉林横街', 'road', -14, 340, 384, 350),

    // 8 interior Chengdu Yulin alleys (6m weathered asphalt + 1.8m sidewalks each side)
    makeIsoZone('zone_yulin_lane_7', '玉林七巷', 'lane', 94, 20, 100, 340),
    makeIsoZone('zone_yulin_west_st', '玉林西街', 'lane', 192, 20, 198, 340),
    makeIsoZone('zone_yulin_lane_4', '玉林四巷', 'lane', 272, 20, 278, 340),
    makeIsoZone('zone_yulin_north_cross_w', '玉林北横巷·西段', 'lane', 18, 84, 94, 90),
    makeIsoZone('zone_yulin_north_cross_e', '玉林北横巷·东段', 'lane', 198, 84, 344, 90),
    makeIsoZone('zone_yulin_upper_cross', '玉林上横巷', 'lane', 18, 136, 344, 142),
    makeIsoZone('zone_yulin_lower_cross', '玉林内横巷', 'lane', 18, 246, 344, 252),
    makeIsoZone('zone_yulin_south_cross_e', '玉林南横巷', 'lane', 198, 286, 344, 292),

    // 4 real Yulin signature outdoor micro-scenes
    makeIsoZone('zone_school_track', '成都市玉林小学操场', 'school_track', 126, 48, 184, 124),
    makeIsoZone('zone_yulin_plaza', '玉林七巷健身小广场（成都迪士尼）', 'fitness_square', 104, 168, 148, 208),
    makeIsoZone('zone_teahouse_yard', '关爱苑老茶馆院坝', 'teahouse_yard', 42, 168, 90, 208),
    makeIsoZone('zone_basketball_court', '玉林综合市场社区篮球场', 'basketball_court', 106, 280, 146, 314),

    // 4 enclosed residential compound courtyards
    makeIsoZone('zone_compound_guanai', '关爱苑院落', 'courtyard', 22, 146, 90, 242),
    makeIsoZone('zone_compound_guihua', '桂花园院落', 'courtyard', 202, 146, 268, 242),
    makeIsoZone('zone_compound_wenxin', '温馨苑院落', 'courtyard', 22, 256, 90, 336),
    makeIsoZone('zone_compound_highrise', '玉林东路电梯公寓院落', 'courtyard', 282, 146, 340, 242),
  ];

  // 12 Enterable Hero & Residential Compound Buildings (true 1:1 footprints)
  const enterableSpecs: BuildingPlacement[] = [
    {
      id: 'bldg_yulin_tavern',
      name: '玉林西路小酒馆',
      preset: 'yulin_tavern',
      category: 'commercial_complex',
      u0: 24, w0: 25, u1: 40, w1: 36,
      stories: 2,
      floors: [1],
      textures: { exterior: '/assets/realistic/yulin_tavern_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_hospital',
      name: '玉林北路社区卫生服务站',
      preset: 'hospital',
      category: 'public_service',
      u0: 24, w0: 56, u1: 42, w1: 68,
      stories: 3,
      floors: [1],
      textures: { exterior: '/assets/realistic/hospital_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_mall_complex',
      name: '玉林生活广场（1F 永辉超市 / 2F 太平洋电影院）',
      preset: 'mall_complex',
      category: 'commercial_complex',
      u0: 204, w0: 25, u1: 232, w1: 39,
      stories: 4,
      floors: [1, 2],
      textures: { exterior: '/assets/realistic/mall_complex_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_hotpot',
      name: '玉林老火锅（1F 九宫格大堂 / 2F 观景包间）',
      preset: 'hotpot_restaurant',
      category: 'commercial_complex',
      u0: 238, w0: 25, u1: 264, w1: 37,
      stories: 3,
      floors: [1, 2],
      textures: { exterior: '/assets/realistic/hotpot_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_office_tower',
      name: '玉林文创办公楼',
      preset: 'office_tower',
      category: 'office_building',
      u0: 286, w0: 25, u1: 314, w1: 38,
      stories: 7,
      floors: [1, 2],
      textures: { exterior: '/assets/realistic/office_tower_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_apt_old_3',
      name: '关爱苑 1栋（玉林七巷老步梯房）',
      preset: 'apt_old_3',
      category: 'low_rise_residential',
      u0: 25, w0: 150, u1: 54, w1: 162,
      stories: 6,
      floors: [1, 2],
      compoundId: 'compound_guanai',
      textures: { exterior: '/assets/realistic/apt_old_3_ext.webp', interior: '/assets/realistic/apt_old_3_int.webp', nightGlow: null },
    },
    {
      id: 'bldg_apt_guihua',
      name: '桂花园 1栋（玉林四巷微更新小区）',
      preset: 'apt_guihua',
      category: 'low_rise_residential',
      u0: 206, w0: 150, u1: 234, w1: 162,
      stories: 6,
      floors: [1, 2],
      compoundId: 'compound_guihua',
      textures: { exterior: '/assets/realistic/apt_guihua_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_apt_highrise',
      name: '玉林东路电梯公寓 1栋',
      preset: 'apt_highrise',
      category: 'high_rise_residential',
      u0: 286, w0: 150, u1: 310, w1: 164,
      stories: 11,
      floors: [1, 2],
      compoundId: 'compound_highrise',
      textures: { exterior: '/assets/realistic/apt_highrise_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_apt_wenxin',
      name: '温馨苑 1栋（综合市场旁宿舍楼）',
      preset: 'apt_wenxin',
      category: 'low_rise_residential',
      u0: 25, w0: 260, u1: 54, w1: 272,
      stories: 6,
      floors: [1, 2],
      compoundId: 'compound_wenxin',
      textures: { exterior: '/assets/realistic/apt_wenxin_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_yulin_market',
      name: '玉林综合市场',
      preset: 'yulin_market',
      category: 'commercial_complex',
      u0: 52, w0: 300, u1: 88, w1: 318,
      stories: 2,
      floors: [1],
      textures: { exterior: '/assets/realistic/yulin_market_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_police_station',
      name: '玉林派出所',
      preset: 'police_station',
      category: 'public_service',
      u0: 156, w0: 294, u1: 182, w1: 308,
      stories: 3,
      floors: [1],
      textures: { exterior: '/assets/realistic/police_station_ext.webp', interior: null, nightGlow: null },
    },
    {
      id: 'bldg_bank',
      name: '成都农商银行（玉林支行）',
      preset: 'bank',
      category: 'public_service',
      u0: 288, w0: 302, u1: 314, w1: 316,
      stories: 3,
      floors: [1],
      textures: { exterior: '/assets/realistic/bank_ext.webp', interior: null, nightGlow: null },
    },
  ];

  // 44 True-3D Scenery Slab Buildings & Streetfront Shops forming dense authentic Yulin city blocks
  const sc = (
    id: string,
    name: string,
    preset: Building['preset'],
    category: Building['category'],
    u0: number,
    w0: number,
    u1: number,
    w1: number,
    stories: number,
    compoundId: string | null = null,
  ): BuildingPlacement => ({
    id,
    name,
    preset,
    category,
    u0,
    w0,
    u1,
    w1,
    stories,
    floors: [1],
    enterable: false,
    compoundId,
    textures: { exterior: null, interior: null, nightGlow: null },
  });

  const scenerySpecs: BuildingPlacement[] = [
    // Col 1 North (玉林西路 / 互助苑 / 携手苑)
    sc('scenery_nw_wenxin', '玉林西路老街商住楼', 'apt_wenxin', 'low_rise_residential', 44, 25, 66, 36, 5),
    sc('scenery_nw_shop_2', '玉林西路临街住宅', 'apt_guihua', 'low_rise_residential', 70, 25, 89, 36, 6),
    sc('scenery_huzhu_1', '互助苑 1栋', 'apt_guihua', 'low_rise_residential', 48, 56, 88, 68, 6),
    sc('scenery_xieshou_1', '携手苑 1栋', 'apt_old_3', 'low_rise_residential', 24, 96, 54, 108, 6),
    sc('scenery_xieshou_2', '携手苑 2栋', 'apt_guihua', 'low_rise_residential', 58, 96, 88, 108, 6),
    sc('scenery_xieshou_3', '携手苑 3栋', 'apt_wenxin', 'low_rise_residential', 24, 118, 54, 130, 6),
    sc('scenery_xieshou_4', '携手苑 4栋', 'apt_old_3', 'low_rise_residential', 58, 118, 88, 130, 6),

    // Col 2 North (玉林东路沿街 & 成都市玉林小学)
    sc('scenery_north_shop_1', '玉林东路老街底商楼', 'apt_wenxin', 'low_rise_residential', 106, 25, 138, 36, 6),
    sc('scenery_yulin_school_2', '玉林小学实验楼', 'yulin_school', 'public_service', 144, 25, 186, 38, 4),
    sc('scenery_yulin_school_1', '成都市玉林小学教学楼', 'yulin_school', 'public_service', 105, 50, 121, 118, 4),

    // Col 3 North (枇杷园 & 玉林四巷文创街)
    sc('scenery_pipa_1', '枇杷园 1栋', 'apt_guihua', 'low_rise_residential', 204, 62, 234, 74, 6),
    sc('scenery_lane4_shops', '玉林四巷·长野书局与爱转角咖啡', 'yulin_scenery_shops', 'commercial_complex', 240, 62, 266, 74, 2),
    sc('scenery_pipa_2', '枇杷园 2栋', 'apt_old_3', 'low_rise_residential', 204, 102, 234, 114, 6),
    sc('scenery_lane4_res', '玉林四巷微更新居民楼', 'apt_guihua', 'low_rise_residential', 240, 102, 266, 114, 6),

    // Col 4 North (玉林街北段商住楼)
    sc('scenery_east_corner', '玉林东路转角商住楼', 'apt_wenxin', 'low_rise_residential', 320, 25, 338, 46, 6),
    sc('scenery_east_res_1', '玉林街北段商住楼', 'apt_wenxin', 'low_rise_residential', 286, 62, 336, 74, 6),
    sc('scenery_east_res_2', '玉林街中段老住宅', 'apt_guihua', 'low_rise_residential', 286, 102, 336, 114, 6),

    // Col 1 Mid (关爱苑 & 爱心苑围合院落)
    sc('scenery_guanai_north', '关爱苑 3栋', 'apt_guihua', 'low_rise_residential', 58, 150, 88, 162, 6, 'compound_guanai'),
    sc('scenery_guanai_west', '关爱苑西厢楼', 'apt_old_3', 'low_rise_residential', 24, 174, 36, 206, 6, 'compound_guanai'),
    sc('scenery_guanai_2', '关爱苑 2栋', 'apt_old_3', 'low_rise_residential', 25, 222, 54, 234, 6, 'compound_guanai'),
    sc('scenery_aixin_1', '爱心苑 1栋', 'apt_guihua', 'low_rise_residential', 58, 222, 88, 234, 6, 'compound_guanai'),

    // Col 2 Mid (玉林七巷健身小广场南北围合 & 玉林西街老宿舍，含熊猫壁画山墙)
    sc('scenery_plaza_north', '玉林七巷北院楼', 'apt_wenxin', 'low_rise_residential', 105, 148, 146, 160, 6),
    sc('scenery_plaza_south', '玉林七巷南院楼', 'apt_guihua', 'low_rise_residential', 105, 222, 146, 234, 6),
    sc('scenery_westst_1', '玉林西街老宿舍 1栋', 'apt_old_3', 'low_rise_residential', 156, 150, 186, 162, 6),
    sc('scenery_westst_panda', '玉林熊猫壁画楼', 'apt_old_3', 'low_rise_residential', 156, 182, 186, 196, 7),
    sc('scenery_westst_2', '玉林西街老宿舍 2栋', 'apt_wenxin', 'low_rise_residential', 156, 222, 186, 234, 6),

    // Col 3 Mid (桂花园小区)
    sc('scenery_guihua_2', '桂花园 2栋', 'apt_guihua', 'low_rise_residential', 240, 150, 266, 162, 6, 'compound_guihua'),
    sc('scenery_guihua_3', '桂花园 3栋', 'apt_wenxin', 'low_rise_residential', 206, 192, 234, 204, 6, 'compound_guihua'),
    sc('scenery_guihua_4', '桂花园 4栋', 'apt_old_3', 'low_rise_residential', 240, 192, 266, 204, 6, 'compound_guihua'),
    sc('scenery_guihua_5', '桂花园南院楼', 'apt_guihua', 'low_rise_residential', 206, 224, 266, 236, 6, 'compound_guihua'),

    // Col 4 Mid (玉林东路电梯公寓小区)
    sc('scenery_highrise_2', '玉林东路电梯公寓 2栋', 'apt_highrise', 'high_rise_residential', 318, 150, 338, 164, 11, 'compound_highrise'),
    sc('scenery_highrise_3', '玉林东路电梯公寓 3栋', 'apt_highrise', 'high_rise_residential', 286, 214, 310, 228, 10, 'compound_highrise'),
    sc('scenery_highrise_4', '玉林东路电梯公寓 4栋', 'apt_highrise', 'high_rise_residential', 318, 214, 338, 228, 10, 'compound_highrise'),

    // Col 1 South (温馨苑 & 玉林中横巷)
    sc('scenery_wenxin_2', '温馨苑 2栋', 'apt_guihua', 'low_rise_residential', 58, 260, 88, 272, 6, 'compound_wenxin'),
    sc('scenery_wenxin_3', '温馨苑 3栋', 'apt_old_3', 'low_rise_residential', 24, 294, 46, 306, 6, 'compound_wenxin'),
    sc('scenery_south_shop_w', '玉林中横巷临街楼', 'apt_wenxin', 'low_rise_residential', 24, 320, 46, 332, 5),

    // Col 2 South (篮球场周边 & 派出所北)
    sc('scenery_court_north', '玉林南巷居民楼 1栋', 'apt_old_3', 'low_rise_residential', 105, 258, 146, 270, 6),
    sc('scenery_police_north', '玉林南巷居民楼 2栋', 'apt_wenxin', 'low_rise_residential', 156, 258, 186, 270, 6),
    sc('scenery_south_mid', '玉林横街西段商住楼', 'apt_guihua', 'low_rise_residential', 106, 320, 146, 332, 5),

    // Col 3 South (樱花园 & 紫荆园)
    sc('scenery_south_e1', '樱花园 1栋', 'apt_guihua', 'low_rise_residential', 204, 260, 234, 272, 6),
    sc('scenery_south_e2', '樱花园 2栋', 'apt_old_3', 'low_rise_residential', 240, 260, 266, 272, 6),
    sc('scenery_south_e3', '紫荆园 1栋', 'apt_wenxin', 'low_rise_residential', 204, 304, 234, 316, 6),
    sc('scenery_south_e4', '紫荆园 2栋', 'apt_guihua', 'low_rise_residential', 240, 304, 266, 316, 6),

    // Col 4 South (玉林街南段)
    sc('scenery_bank_north', '玉林街南段住宅 1栋', 'apt_guihua', 'low_rise_residential', 286, 260, 336, 272, 6),
    sc('scenery_east_south', '玉林街转角商住楼', 'apt_wenxin', 'low_rise_residential', 320, 302, 338, 332, 6),
  ];

  const buildings: Building[] = [...enterableSpecs, ...scenerySpecs].map(makeIsoBuilding);
  const byId = new Map(buildings.map((b) => [b.id, b]));

  const makeProp = (
    id: string,
    name: string,
    preset: Prop['preset'],
    u: number,
    w: number,
    width: number,
    height: number,
    texture: string | null,
    occlusionBaselineOffsetY = -4,
    scale = 1,
    rotationDeg = 0,
  ): Prop => {
    const p = isoToScreen(u, w);
    return {
      id,
      name,
      preset,
      buildingId: null,
      floor: 1,
      x: p.x,
      y: p.y,
      width,
      height,
      scale,
      rotationDeg,
      occlusionBaselineOffsetY,
      texture,
    };
  };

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

  // Shared bikes parked along Yulin sidewalks
  const sharedBikes: Prop[] = [
    makeProp('prop_bike_1', '青桔单车（玉林东路）', 'bike_qingju', 201, 22.8, 48, 38, '/assets/realistic/bike_qingju.webp', -4),
    makeProp('prop_bike_2', '美团单车（玉林东路）', 'bike_meituan', 203, 22.8, 48, 38, '/assets/realistic/bike_meituan.webp', -4),
    makeProp('prop_bike_3', '哈啰单车（玉林中路）', 'bike_hellobike', 20.5, 81, 48, 38, '/assets/realistic/bike_hellobike.webp', -4),
    makeProp('prop_bike_4', '青桔单车（玉林四巷口）', 'bike_qingju', 270, 22.8, 48, 38, '/assets/realistic/bike_qingju.webp', -4),
    makeProp('prop_bike_5', '美团单车（综合市场外）', 'bike_meituan', 84, 336, 48, 38, '/assets/realistic/bike_meituan.webp', -4),
    makeProp('prop_bike_6', '哈啰单车（玉林街）', 'bike_hellobike', 341.5, 186, 48, 38, '/assets/realistic/bike_hellobike.webp', -4),
  ];

  // Note: 220+ tall 3D street/courtyard trees & streetlamps are batch-rendered via GPU InstancedMesh in streetscape3d.ts
  const props: Prop[] = [
    // === 1. Real Yulin Bus Stops ===
    makeProp('prop_bus_stop_west', '玉林中路公交站', 'bus_stop', 20.5, 118, 168, 108, '/assets/realistic/bus_stop.webp', -6, 1, 90),
    makeProp('prop_bus_stop_east', '玉林街公交站', 'bus_stop', 341.5, 126, 168, 108, '/assets/realistic/bus_stop.webp', -6, 1, 90),
    makeProp('prop_bus_stop_north', '玉林东路公交站', 'bus_stop', 186, 22.2, 168, 108, '/assets/realistic/bus_stop.webp', -6, 1, 0),

    // === 2. 关爱苑老茶馆院坝 ===
    makeProp('prop_tea_stall', '老王茶馆茶水摊', 'tea_stall', 64, 174, 134, 112, '/assets/realistic/tea_stall.webp', -8),
    makeProp('prop_mahjong_1', '老王茶馆1号麻将桌', 'mahjong_table', 62, 186, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),
    makeProp('prop_mahjong_2', '老王茶馆2号麻将桌', 'mahjong_table', 78, 186, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),
    makeProp('prop_mahjong_3', '老王茶馆3号麻将桌', 'mahjong_table', 62, 198, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),
    makeProp('prop_mahjong_4', '老王茶馆4号麻将桌', 'mahjong_table', 78, 198, 118, 86, '/assets/realistic/teahouse_mahjong_set.webp', -6),

    // === 3. 玉林七巷健身小广场（成都迪士尼）===
    makeProp('prop_fitness_1', '成都迪士尼漫步机·左', 'fitness_walker', 112, 178, 56, 72, '/assets/realistic/fitness_walker.webp', -4),
    makeProp('prop_fitness_2', '成都迪士尼漫步机·中', 'fitness_walker', 117, 178, 56, 72, '/assets/realistic/fitness_walker.webp', -4),
    makeProp('prop_fitness_3', '成都迪士尼漫步机·右', 'fitness_walker', 122, 178, 56, 72, '/assets/realistic/fitness_walker.webp', -4),
    makeProp('prop_bench_plaza_1', '健身小广场长椅·西', 'bench', 109, 192, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_bench_plaza_2', '健身小广场长椅·东', 'bench', 137, 192, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_stone_table_1', '象棋石桌·西', 'stone_table', 116, 196, 56, 46, null, -4),
    makeProp('prop_stone_table_2', '象棋石桌·东', 'stone_table', 130, 196, 56, 46, null, -4),
    makeProp('prop_dance_speaker', '广场舞移动音箱', 'dance_speaker', 138, 182, 42, 54, null, -4),
    makeProp('prop_bulletin_board', '玉林社区公告与失信通报栏', 'bulletin_board', 142, 202, 72, 76, null, -4),

    // === 4. 街边摊、快递柜与日常市政设施 ===
    makeProp('prop_bingfen_cart', '小宝手搓冰粉三轮车', 'ice_jelly_tricycle', 84, 326, 112, 88, '/assets/realistic/bingfen_tricycle.webp', -6),
    makeProp('prop_snack_market', '玉林综合市场口锅盔小吃车', 'snack_cart', 54, 328, 92, 78, '/assets/realistic/snack_cart.webp', -6),
    makeProp('prop_snack_lane4', '玉林四巷口冷锅串串车', 'snack_cart', 268, 44, 92, 78, '/assets/realistic/snack_cart.webp', -6),
    makeProp('prop_parcel_guanai', '关爱苑丰巢快递柜', 'parcel_locker', 48, 166, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_parcel_guihua', '桂花园丰巢快递柜', 'parcel_locker', 236, 168, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_parcel_highrise', '电梯公寓丰巢快递柜', 'parcel_locker', 312, 172, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_parcel_wenxin', '温馨苑丰巢快递柜', 'parcel_locker', 48, 278, 80, 66, '/assets/realistic/parcel_locker.webp', -5),
    makeProp('prop_vending_office', '办公楼自动贩卖机', 'vending_machine', 316, 42, 46, 68, '/assets/realistic/vending_machine.webp', -5),
    makeProp('prop_vending_market', '综合市场口饮品机', 'vending_machine', 86, 321, 46, 68, '/assets/realistic/vending_machine.webp', -5),
    makeProp('prop_police_car', '玉林派出所巡逻警车', 'police_car', 176, 314, 168, 100, '/assets/realistic/police_car.webp', -8, 1, 0),
    makeProp('prop_scooter_rider', '阿飞外卖电瓶车', 'delivery_scooter', 56, 278, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),
    makeProp('prop_scooter_hotpot', '火锅店门前电瓶车', 'delivery_scooter', 262, 42, 66, 62, '/assets/realistic/delivery_scooter.webp', -6),
    makeProp('prop_bench_tavern', '玉林西路长椅', 'bench', 42, 40, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_bench_court', '篮球场边休息长椅', 'bench', 108, 316, 68, 42, '/assets/realistic/park_bench.webp', -4),
    makeProp('prop_utility_1', '市政配电箱（玉林东路）', 'utility_box', 235, 23, 44, 60, '/assets/realistic/utility_box.webp', -5),
    makeProp('prop_hydrant_1', '消防栓（玉林七巷口）', 'fire_hydrant', 92, 23, 24, 42, '/assets/realistic/fire_hydrant.webp', -4),
    makeProp('prop_trash_1', '分类垃圾桶（玉林生活广场）', 'trash_bin', 233, 42, 38, 40, '/assets/realistic/trash_bin.webp', -4),
    makeProp('prop_trash_2', '分类垃圾桶（综合市场）', 'trash_bin', 56, 322, 38, 40, '/assets/realistic/trash_bin.webp', -4),

    ...planterShrubs,
    ...sharedBikes,
  ];

  const buildingIsoBox = (b: Building) => {
    let ru0 = Infinity;
    let ru1 = -Infinity;
    let rw0 = Infinity;
    let rw1 = -Infinity;
    for (const pt of b.basePolygon ?? []) {
      const i = screenToIso(pt.x, pt.y);
      if (i.u < ru0) ru0 = i.u;
      if (i.u > ru1) ru1 = i.u;
      if (i.w < rw0) rw0 = i.w;
      if (i.w > rw1) rw1 = i.w;
    }
    return { ru0, rw0, ru1, rw1 };
  };

  // Building collisions:
  // - Enterable Buildings: true 3D-aligned isometric 1F walls with front doorway + 2F cutaway bounds
  // - Scenery Buildings (enterable: false): solid 3D footprint polygon matching rendered GLB 1:1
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
    const { ru0, rw0, ru1, rw1 } = buildingIsoBox(b);
    const doorWidthM =
      b.id === 'bldg_mall_complex' ||
      b.id === 'bldg_office_tower' ||
      b.id === 'bldg_hotpot' ||
      b.id === 'bldg_yulin_market'
        ? 3.6
        : 3.0;
    collisionPolygons.push(
      ...buildIsoInteriorWallPolygons(b.id, ru0, rw0, ru1, rw1, b.x, b.y, b.floorBounds, doorWidthM),
    );
  }

  const propById = new Map(props.map((p) => [p.id, p]));

  // Paired bidirectional 1F <-> 2F Portals for all 7 two-story enterable buildings
  const makePortalPair = (
    prefix: string,
    buildingId: string,
    label1: string,
    label2: string,
  ): Portal[] => {
    const b = byId.get(buildingId)!;
    const { ru0, rw0, ru1, rw1 } = buildingIsoBox(b);
    const p1 = isoToScreen(ru0 + Math.min(2.6, (ru1 - ru0) * 0.28), (rw0 + rw1) / 2);
    const f2 = b.floorBounds['2'];
    const px2 = Math.round(b.x + f2.offsetX + 68);
    const y2 = Math.round(b.y + f2.offsetY + f2.h * 0.62);
    return [
      {
        id: `portal_${prefix}_1f`,
        name: label1,
        buildingId,
        floor: 1,
        x: p1.x,
        y: p1.y,
        radius: 36,
        targetPortalId: `portal_${prefix}_2f`,
      },
      {
        id: `portal_${prefix}_2f`,
        name: label2,
        buildingId,
        floor: 2,
        x: px2,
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
  const plazaCenter = isoToScreen(125, 188);
  const schoolGate = isoToScreen(132, 132);
  const lane4Corner = isoToScreen(268, 78);
  const courtCenter = isoToScreen(126, 297);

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

  const lmPos = (b: Building, floor: 1 | 2, dx = 36) => {
    if (floor === 1) {
      const { ru0, rw0, ru1, rw1 } = buildingIsoBox(b);
      const cu = (ru0 + ru1) / 2;
      const cw = (rw0 + rw1) / 2;
      const offsetU = Math.max(-(ru1 - ru0) * 0.22, Math.min((ru1 - ru0) * 0.22, dx / 36));
      return isoToScreen(cu + offsetU, cw);
    }
    const fb = b.floorBounds[String(floor)] ?? b.floorBounds['1'];
    return {
      x: Math.round(b.x + dx),
      y: Math.round(b.y + fb.offsetY + fb.h * 0.56),
    };
  };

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
    { id: 'lm_apt3_1f_home', name: '关爱苑 1栋 1F 院坝住户', buildingId: aptGuanai.id, floor: 1, ...lmPos(aptGuanai, 1, 44), facing: 'down', interactionType: 'seat', capacity: 6 },
    { id: 'lm_apt3_2f_home', name: '关爱苑 1栋 2F 201 室', buildingId: aptGuanai.id, floor: 2, ...lmPos(aptGuanai, 2, 44), facing: 'down', interactionType: 'bed', capacity: 6 },
    { id: 'lm_guihua_1f_home', name: '桂花园 1栋 1F 102 室', buildingId: aptGuihua.id, floor: 1, ...lmPos(aptGuihua, 1, 44), facing: 'down', interactionType: 'seat', capacity: 5 },
    { id: 'lm_guihua_2f_home', name: '桂花园 1栋 2F 202 室', buildingId: aptGuihua.id, floor: 2, ...lmPos(aptGuihua, 2, 44), facing: 'down', interactionType: 'bed', capacity: 5 },
    { id: 'lm_wenxin_1f_home', name: '温馨苑 1栋 1F 101 室', buildingId: aptWenxin.id, floor: 1, ...lmPos(aptWenxin, 1, 44), facing: 'down', interactionType: 'seat', capacity: 4 },
    { id: 'lm_wenxin_2f_home', name: '温馨苑 1栋 2F 203 室', buildingId: aptWenxin.id, floor: 2, ...lmPos(aptWenxin, 2, 44), facing: 'down', interactionType: 'bed', capacity: 4 },
    { id: 'lm_highrise_1f_lobby', name: '玉林东路电梯公寓 1F 入户大堂', buildingId: highrise.id, floor: 1, ...lmPos(highrise, 1, 40), facing: 'down', interactionType: 'seat', capacity: 5 },
    { id: 'lm_highrise_2f_studio', name: '玉林东路电梯公寓 2F 白领套间', buildingId: highrise.id, floor: 2, ...lmPos(highrise, 2, 40), facing: 'down', interactionType: 'bed', capacity: 6 },

    // 8 Enterable Civic & Commercial Landmarks
    { id: 'lm_office_2f_desk', name: '玉林文创办公楼 2F 创意工位', buildingId: office.id, floor: 2, ...lmPos(office, 2, 44), facing: 'up', interactionType: 'seat', capacity: 6 },
    { id: 'lm_mall_1f_supermarket', name: '玉林生活广场 1F 永辉超市生鲜区', buildingId: mall.id, floor: 1, ...lmPos(mall, 1, 44), facing: 'up', interactionType: 'counter', capacity: 6 },
    { id: 'lm_mall_2f_cinema', name: '玉林生活广场 2F 太平洋电影院', buildingId: mall.id, floor: 2, ...lmPos(mall, 2, 60), facing: 'right', interactionType: 'seat', capacity: 8 },
    { id: 'lm_hotpot_1f_hall', name: '玉林老火锅 1F 九宫格大堂', buildingId: hotpot.id, floor: 1, ...lmPos(hotpot, 1, 40), facing: 'up', interactionType: 'seat', capacity: 8 },
    { id: 'lm_hotpot_2f_vip', name: '玉林老火锅 2F 观景包间', buildingId: hotpot.id, floor: 2, ...lmPos(hotpot, 2, 48), facing: 'down', interactionType: 'seat', capacity: 8 },
    { id: 'lm_yulin_market_hall', name: '玉林综合市场 1F 鲜蔬卤菜摊区', buildingId: market.id, floor: 1, ...lmPos(market, 1, 36), facing: 'up', interactionType: 'counter', capacity: 10 },
    { id: 'lm_yulin_tavern_bar', name: '玉林西路小酒馆 1F 民谣吧台', buildingId: tavern.id, floor: 1, ...lmPos(tavern, 1, 32), facing: 'up', interactionType: 'seat', capacity: 8 },
    { id: 'lm_police_mediation', name: '玉林派出所 社区警务调解室', buildingId: police.id, floor: 1, ...lmPos(police, 1, 32), facing: 'down', interactionType: 'seat', capacity: 4 },
    { id: 'lm_bank_counter', name: '成都农商银行玉林支行 储蓄柜台', buildingId: bank.id, floor: 1, ...lmPos(bank, 1, 0), facing: 'up', interactionType: 'counter', capacity: 4 },
    { id: 'lm_hospital_clinic', name: '玉林北路社区卫生服务站 中医诊室', buildingId: hospital.id, floor: 1, ...lmPos(hospital, 1, 16), facing: 'up', interactionType: 'seat', capacity: 4 },
  ];

  return {
    meta: {
      townName: '成都·玉林社区',
      version: '0.4.1',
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
