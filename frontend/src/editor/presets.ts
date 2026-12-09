import type {
  Building,
  BuildingCategory,
  BuildingPreset,
  Prop,
  PropPreset,
} from '@aitown/shared';

export interface BuildingPresetDef {
  preset: BuildingPreset;
  name: string;
  category: BuildingCategory;
  group: string;
  width: number;
  height: number;
  floors: number[];
}

export interface PropPresetDef {
  preset: PropPreset;
  name: string;
  group: string;
  width: number;
  height: number;
}

export const BUILDING_PRESETS: BuildingPresetDef[] = [
  { preset: 'apt_old_3', name: '关爱苑（90年代砖混老院）', category: 'low_rise_residential', group: '居住区', width: 589, height: 820, floors: [1, 2] },
  { preset: 'apt_guihua', name: '桂花园（绿坡顶微更新小区）', category: 'low_rise_residential', group: '居住区', width: 589, height: 820, floors: [1, 2] },
  { preset: 'apt_wenxin', name: '温馨苑（红砖老小区）', category: 'low_rise_residential', group: '居住区', width: 589, height: 820, floors: [1, 2] },
  { preset: 'apt_highrise', name: '玉林东路电梯公寓（高层）', category: 'high_rise_residential', group: '居住区', width: 575, height: 842, floors: [1, 2] },
  { preset: 'office_tower', name: '玉林文创办公楼', category: 'office_building', group: '办公与商业', width: 620, height: 880, floors: [1, 2] },
  { preset: 'mall_complex', name: '玉林生活广场（永辉+太平洋影院）', category: 'commercial_complex', group: '办公与商业', width: 740, height: 406, floors: [1, 2] },
  { preset: 'yulin_market', name: '玉林综合市场（菜市场）', category: 'commercial_complex', group: '办公与商业', width: 680, height: 410, floors: [1] },
  { preset: 'yulin_tavern', name: '玉林西路小酒馆', category: 'commercial_complex', group: '办公与商业', width: 560, height: 355, floors: [1] },
  { preset: 'hotpot_restaurant', name: '玉林老火锅（两层独栋）', category: 'commercial_complex', group: '办公与商业', width: 540, height: 465, floors: [1, 2] },
  { preset: 'police_station', name: '玉林派出所', category: 'public_service', group: '公共服务', width: 413, height: 480, floors: [1] },
  { preset: 'bank', name: '成都农商银行玉林支行', category: 'public_service', group: '公共服务', width: 430, height: 410, floors: [1] },
  { preset: 'hospital', name: '玉林北路社区卫生服务站', category: 'public_service', group: '公共服务', width: 520, height: 450, floors: [1] },
  { preset: 'yulin_scenery_shops', name: '玉林四巷风貌小店（不可进入）', category: 'commercial_complex', group: '风貌建筑', width: 520, height: 430, floors: [1] },
  { preset: 'yulin_school', name: '成都市玉林小学教学楼（不可进入）', category: 'public_service', group: '风貌建筑', width: 640, height: 500, floors: [1] },
];

export const PROP_PRESETS: PropPresetDef[] = [
  { preset: 'mahjong_table', name: '竹椅麻将桌伞组', group: '茶馆与市井', width: 96, height: 95 },
  { preset: 'tea_stall', name: '老王茶水台', group: '茶馆与市井', width: 126, height: 105 },
  { preset: 'snack_cart', name: '成都串串小吃摊', group: '茶馆与市井', width: 95, height: 116 },
  { preset: 'ice_jelly_tricycle', name: '手搓冰粉三轮车', group: '茶馆与市井', width: 64, height: 76 },
  { preset: 'plane_tree', name: '法国梧桐树', group: '成都植被', width: 276, height: 322 },
  { preset: 'ginkgo_tree', name: '成都银杏树', group: '成都植被', width: 175, height: 332 },
  { preset: 'ficus_tree', name: '老黄葛树', group: '成都植被', width: 300, height: 310 },
  { preset: 'bamboo_clump', name: '川西慈竹丛', group: '成都植被', width: 158, height: 156 },
  { preset: 'crape_myrtle', name: '紫薇花树', group: '成都植被', width: 195, height: 204 },
  { preset: 'shrub_boxwood', name: '冬青修剪绿篱', group: '成都植被', width: 62, height: 55 },
  { preset: 'shrub_photinia', name: '红叶石楠灌木', group: '成都植被', width: 64, height: 58 },
  { preset: 'shrub_bougainvillea', name: '三角梅花丛', group: '成都植被', width: 66, height: 61 },
  { preset: 'shrub_fern', name: '芒草肾蕨丛', group: '成都植被', width: 68, height: 50 },
  { preset: 'bike_qingju', name: '青桔共享单车（绿）', group: '共享单车与交通', width: 52, height: 50 },
  { preset: 'bike_meituan', name: '美团共享单车（黄）', group: '共享单车与交通', width: 52, height: 52 },
  { preset: 'bike_hellobike', name: '哈啰共享单车（蓝）', group: '共享单车与交通', width: 52, height: 49 },
  { preset: 'delivery_scooter', name: '外卖小电驴', group: '共享单车与交通', width: 70, height: 66 },
  { preset: 'bus_stop', name: '玉林公交候车亭', group: '市政与社区', width: 152, height: 144 },
  { preset: 'parcel_locker', name: '社区智能快递柜', group: '市政与社区', width: 88, height: 112 },
  { preset: 'trash_bin', name: '市政分类垃圾桶', group: '市政与社区', width: 42, height: 44 },
  { preset: 'utility_box', name: '街头配电箱', group: '市政与社区', width: 46, height: 62 },
  { preset: 'fire_hydrant', name: '红色消防栓', group: '市政与社区', width: 24, height: 44 },
  { preset: 'vending_machine', name: '自动贩卖机', group: '市政与社区', width: 54, height: 78 },
  { preset: 'bench', name: '广场防腐木长椅', group: '市政与社区', width: 78, height: 60 },
  { preset: 'fitness_walker', name: '社区漫步健身器', group: '市政与社区', width: 82, height: 74 },
  { preset: 'street_lamp', name: '街道路灯', group: '市政与社区', width: 38, height: 168 },
  { preset: 'police_car', name: '社区巡逻警车', group: '市政与社区', width: 168, height: 100 },
  { preset: 'bulletin_board', name: '街坊失信通报栏', group: '市政与社区', width: 72, height: 76 },
  { preset: 'rooftop_water_tank', name: '楼顶不锈钢水塔', group: '川渝楼顶', width: 62, height: 115 },
  { preset: 'rooftop_solar', name: '楼顶太阳能热水器', group: '川渝楼顶', width: 86, height: 104 },
  { preset: 'rooftop_veg_garden', name: '楼顶泡沫箱小菜园', group: '川渝楼顶', width: 92, height: 96 },
  { preset: 'rooftop_ac_units', name: '楼顶空调外机群', group: '川渝楼顶', width: 76, height: 70 },
];

export function createBuildingFromPreset(def: BuildingPresetDef, x: number, y: number): Building {
  const halfW = Math.round(def.width / 2);
  const floorBounds: Building['floorBounds'] = {
    '1': { offsetX: -(halfW - 35), offsetY: -175, w: def.width - 70, h: 165 },
  };
  if (def.floors.includes(2)) {
    floorBounds['2'] = { offsetX: -(halfW - 35), offsetY: -365, w: def.width - 70, h: 165 };
  }
  return {
    id: `bldg_${def.preset}_${Date.now().toString(36)}`,
    name: def.name,
    preset: def.preset,
    category: def.category,
    x: Math.round(x),
    y: Math.round(y),
    width: def.width,
    height: def.height,
    scale: 1,
    floors: [...def.floors],
    enterable: def.group !== '风貌建筑',
    occlusionBaselineOffsetY: -6,
    hasInteriorCutaway: true,
    cutawayTriggerRect: {
      offsetX: -(halfW - 10),
      offsetY: def.floors.includes(2) ? -430 : -240,
      w: def.width - 20,
      h: def.floors.includes(2) ? 495 : 305,
    },
    floorBounds,
    textures: { exterior: null, interior: null, nightGlow: null },
  };
}

export function createPropFromPreset(
  def: PropPresetDef,
  x: number,
  y: number,
  floor: number,
  textureUrl: string | null = null,
): Prop {
  return {
    id: `prop_${def.preset}_${Date.now().toString(36)}`,
    name: def.name,
    preset: def.preset,
    buildingId: null,
    floor,
    x: Math.round(x),
    y: Math.round(y),
    width: def.width,
    height: def.height,
    scale: 1,
    rotationDeg: 0,
    occlusionBaselineOffsetY: 0,
    texture: textureUrl,
    modelUrl: null,
  };
}
