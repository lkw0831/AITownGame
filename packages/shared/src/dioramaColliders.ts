/**
 * 沙盘世界全实体碰撞清单（ADR 0015）。
 * shared 烘焙寻路网格、frontend 建模与路人推挤读同一份数据；纯数据 + 纯几何，不依赖 three。
 * 坐标单位 = 米，1 单位 = 1m；rotY 与 three 的 `rotation.y` 同义。
 * 颜色、材质、造型等视觉参数留在 frontend，按 `kind` + `group` + `variant` 取。
 */

type DioramaColliderKind =
  | 'building'
  | 'doorway'
  | 'tree'
  | 'busShelter'
  | 'shelterWall'
  | 'shelterBench'
  | 'stopPole'
  | 'bench'
  | 'trashBin'
  | 'hydrant'
  | 'bollard'
  | 'powerBox'
  | 'parcelLocker'
  | 'planter'
  | 'signpost'
  | 'kiosk'
  | 'signalPost'
  | 'parkedCar'
  | 'trike'
  | 'bike'
  | 'streetLamp'
  | 'crossroadMast'
  | 'bollardLamp'
  | 'utilityPole'
  | 'courtLamp'
  | 'fence'
  | 'courtBench'
  | 'hoop'
  | 'hedge'
  | 'parkBench'
  | 'parkWall'
  | 'pond'
  | 'zombiePark'
  | 'garageRamp'
  | 'streetProp';

export interface CrossroadMastSpec {
  x: number;
  z: number;
  aimX: number;
  aimZ: number;
  poolDiam: number;
}

export interface DioramaCollider {
  kind: DioramaColliderKind;
  x: number;
  z: number;
  /** 本地 X 向占地（round 时为直径） */
  w: number;
  /** 本地 Z 向占地 */
  d: number;
  h: number;
  rotY: number;
  /** 是否烘焙进 1m 粗粒寻路网格（宏观 A* 绕行大物体，避免细杆堵死窄人行道） */
  blocking: boolean;
  /** 是否为实体碰撞盒（默认 true；仅 doorway/busShelter 容器锚点/hedge/parkWall 为 false） */
  solid?: boolean;
  round?: boolean;
  /** 造型分组（仅树需要：avenue / park5 / park9） */
  group?: string;
  /** 组内序号，frontend 据此取颜色、缩放、站名等视觉参数 */
  variant: number;
}

export interface UndergroundGarageSpec {
  id: string;
  label: string;
  subtitle: string;
  /** Driveway centerline X (m) */
  x: number;
  /** Sidewalk curb Z where apron meets road (m) */
  curbZ: number;
  /** +1 if entering drives +Z (southward into block); -1 if entering drives -Z (northward into block) */
  inDirZ: 1 | -1;
  /** Connected horizontal road centerline Z (-156, -52, +52, or +156) */
  roadZ: number;
  /** Total portal width (m), split into right-hand entry & exit lanes */
  width: number;
  /** Descending ramp length behind the barrier gate (m) */
  rampLen: number;
}

/** 4 permanent underground garages integrated into NW/NE/SW/S blocks for realistic surface-to-basement traffic loops. */
export const UNDERGROUND_GARAGES: readonly UndergroundGarageSpec[] = [
  {
    id: 'garage_b1',
    label: 'B1 科创中心地下车库',
    subtitle: 'P 负一层入口 · 限高 2.2m',
    x: -78,
    curbZ: -58.5,
    inDirZ: -1,
    roadZ: -52,
    width: 9.6,
    rampLen: 11.5,
  },
  {
    id: 'garage_b3',
    label: 'B3 蓉城音乐厅地下车库',
    subtitle: 'P 演出泊车 · 24H 开放',
    x: 128,
    curbZ: -149.2,
    inDirZ: 1,
    roadZ: -156,
    width: 9.6,
    rampLen: 11.5,
  },
  {
    id: 'garage_b7',
    label: 'B7 南苑住宅地下车库',
    subtitle: 'P 业主专属 · 慢行礼让',
    x: -104,
    curbZ: 149.2,
    inDirZ: -1,
    roadZ: 156,
    width: 9.2,
    rampLen: 11.5,
  },
  {
    id: 'garage_b8',
    label: 'B8 锦里南街地下车库',
    subtitle: 'P 社区公共泊车 · 负一层',
    x: -2,
    curbZ: 58.5,
    inDirZ: 1,
    roadZ: 52,
    width: 9.6,
    rampLen: 11.5,
  },
];

function isNearUndergroundGarage(wx: number, wz: number, pad = 1.6): boolean {
  for (const g of UNDERGROUND_GARAGES) {
    const z0 = g.curbZ - g.inDirZ * 1.2;
    const z1 = g.curbZ + g.inDirZ * (2.5 + g.rampLen);
    const minZ = Math.min(z0, z1) - pad;
    const maxZ = Math.max(z0, z1) + pad;
    if (Math.abs(wx - g.x) <= g.width * 0.5 + pad && wz >= minZ && wz <= maxZ) {
      return true;
    }
  }
  return false;
}

const ROAD_CENTERS = [-52, 52] as const;

/** 建筑 footprint [minX, maxX, minZ, maxZ, 高度]，与 frontend `dioramaBlockBuilders.ts` / `dioramaInfrastructure.ts` 逐栋对应 */
const BUILDING_RECTS: Array<[number, number, number, number, number]> = [
  // B1: 12F 写字楼、极速图文打印、轻食小吃、雕塑水景
  [-140.5, -97.5, -136.5, -97.5, 39],
  [-89.5, -64.5, -137.5, -118.5, 8],
  [-89.5, -64.5, -113.5, -94.5, 8],
  [-116.5, -91.5, -82.5, -69.5, 1],
  // B2: 万象汇、IMAX 影城、法式蛋糕坊
  [-41.5, 9.5, -138.5, -89.5, 18],
  [14.5, 41.5, -137.5, -90.5, 16],
  [-40.5, -7.5, -79.5, -64.5, 8],
  // B3: 音乐厅、竹韵茶社、独立书店、花店
  [62.5, 113.5, -139.5, -94.5, 18],
  [123.5, 142.5, -135.5, -100.5, 6],
  [69.5, 114.5, -82.5, -65.5, 9],
  [116.5, 139.5, -81.5, -66.5, 6],
  // B4: 农贸市场、理发店、母婴馆、五金、彩票、典当
  [-142.5, -87.5, -36.5, 6.5, 13],
  [-82.5, -63.5, -37.5, -18.5, 8],
  [-82.5, -63.5, -13.5, 5.5, 8],
  [-143.5, -118.5, 18.5, 39.5, 8],
  [-114.5, -91.5, 18.5, 39.5, 8],
  [-87.5, -64.5, 18.5, 39.5, 8],
  // B5: 云朵咖啡、24H 便利店
  [13.5, 38.5, -33.5, -10.5, 9],
  [18.5, 40.5, 10.5, 38.5, 9],
  // B6: 老火锅、燃面、跷脚牛肉、小吃街、生鲜超市
  [66.5, 95.5, -34.5, -11.5, 13],
  [102.5, 121.5, -35.5, -10.5, 8],
  [125.5, 144.5, -35.5, -10.5, 8],
  [66.5, 95.5, 4.5, 40.0, 8],
  [104.0, 143.0, 5.0, 38.0, 10],
  // B7: 教培中心、拾光音乐小院（原晨光文具+哆啦蛋糕屋拆建，含主舞台与音乐吧台）、向阳退台公寓
  [-141.5, -110.5, 65.5, 98.5, 15],
  [-139.2, -131.0, 116.5, 130.5, 5.8],
  [-136.0, -121.0, 107.2, 110.2, 3.2],
  [-97.5, -66.5, 66.5, 139.5, 17],
  // B8: 梧桐公寓双子楼、南巷一号院/二号院、4 间底商
  [-40.5, -19.5, 66.5, 89.5, 24],
  [-26.5, -3.5, 81.5, 106.5, 24],
  [5.5, 40.5, 67.5, 82.5, 12],
  [5.5, 40.5, 90.5, 105.5, 12],
  [-42.0, -22.0, 120.5, 139.5, 8],
  [-21.0, -1.0, 120.5, 139.5, 8],
  [1.0, 21.0, 120.5, 139.5, 8],
  [22.0, 42.0, 120.5, 139.5, 8],
  // B9: 拱顶文体馆（24×18，位于 (122, 86)）
  [110.0, 134.0, 77.0, 95.0, 6.7],
];

/** 20 间真掏空商铺 [cx, cz, w, d, 朝向]，门洞中心在立面正中、宽 2.4m、进深 5.2m */
const HOLLOW_SHOPS: Array<[number, number, number, number, 'N' | 'S' | 'E' | 'W']> = [
  [-77, -128, 24, 18, 'E'],
  [-77, -104, 24, 18, 'E'],
  [-24, -72, 32, 14, 'S'],
  [92, -74, 44, 16, 'S'],
  [-73, -28, 18, 18, 'E'],
  [-73, -4, 18, 18, 'E'],
  [-131, 29, 24, 20, 'S'],
  [-103, 29, 22, 20, 'S'],
  [-76, 29, 22, 20, 'S'],
  [112, -23, 18, 24, 'S'],
  [135, -23, 18, 24, 'S'],
  [81, 10, 28, 10.5, 'W'],
  [81, 22, 28, 10.5, 'W'],
  [81, 34, 28, 10.5, 'W'],
  [-32, 130, 19, 18, 'S'],
  [-11, 130, 19, 18, 'S'],
  [11, 130, 19, 18, 'S'],
  [32, 130, 19, 18, 'S'],
];

const DIORAMA_DOOR_WIDTH_M = 2.4;
const DOOR_DEPTH_IN_M = 5.2;
const DOOR_DEPTH_OUT_M = 3.0;

/** 行道树沿四条大道的位置（避开路口 ±13m），与 frontend 原生成顺序一致 */
const AVENUE_TREE_POSITIONS = [-140, -118, -96, -74, -30, -8, 14, 36, 80, 102, 124];

/** 4 个公交候车亭 [x, z, rotY] */
const BUS_SHELTERS: Array<[number, number, number]> = [
  [-18, -59.8, 0],
  [18, 59.8, Math.PI],
  [59.8, -22, -Math.PI / 2],
  [-59.8, 18, Math.PI / 2],
];

/** 靠背长椅 [x, z, rotY] */
const BENCHES: Array<[number, number, number]> = [
  [-92, -44.2, Math.PI], [-126, -60.2, 0], [-6, -44.2, Math.PI], [24, -44.2, Math.PI],
  [12, -60.2, 0], [84, -60.2, 0], [116, -44.2, Math.PI],
  [-122, 44.2, 0], [-84, 60.2, Math.PI], [-22, 44.2, 0], [6, 44.2, 0],
  [-16, 60.2, Math.PI], [86, 44.2, 0], [118, 60.2, Math.PI],
  [-44.2, -120, -Math.PI / 2], [-60.2, -82, Math.PI / 2], [-44.2, -22, -Math.PI / 2],
  [-44.2, 22, -Math.PI / 2], [-60.2, -20, Math.PI / 2], [-44.2, 86, -Math.PI / 2],
  [44.2, -112, Math.PI / 2], [60.2, -80, -Math.PI / 2], [44.2, -18, Math.PI / 2],
  [44.2, 22, Math.PI / 2], [60.2, 24, -Math.PI / 2], [44.2, 88, Math.PI / 2],
  [-89.8, -76, -Math.PI / 2], [-118.2, -76, Math.PI / 2], [2, -72, 0], [6, -12, Math.PI / 2],
];

/** 分类垃圾桶 [x, z, rotY] */
const TRASH_BINS: Array<[number, number, number]> = [
  [-14.2, -59.8, 0], [21.8, 59.8, Math.PI], [59.8, -18.2, -Math.PI / 2], [-59.8, 21.8, Math.PI / 2],
  [-89.5, -44.2, Math.PI], [-3.5, -44.2, Math.PI], [26.5, -44.2, Math.PI], [86.5, -60.2, 0],
  [118.5, -44.2, Math.PI], [-119.5, 44.2, 0], [-19.5, 44.2, 0], [8.5, 44.2, 0],
  [88.5, 44.2, 0], [-44.2, -114.5, -Math.PI / 2], [-44.2, -19.5, -Math.PI / 2], [-44.2, 24.5, -Math.PI / 2],
  [44.2, -15.5, Math.PI / 2], [44.2, 24.5, Math.PI / 2], [60.2, 26.5, -Math.PI / 2], [44.2, 90.5, Math.PI / 2],
  [-2, -22, Math.PI / 2], [9, -12, 0], [4.5, -65, 0], [-86, 10, 0],
  [98, -6, 0], [102, 4, 0], [-102, 74, Math.PI / 2], [-22, 118, 0],
  [76, 68, 0], [128, 72, Math.PI / 2], [-66, -66, 0], [66, -66, 0],
];

const HYDRANTS: Array<[number, number]> = [
  [-72, -45.2], [-28, -45.2], [32, -45.2], [72, -45.2], [124, -45.2],
  [-72, 45.2], [-28, 45.2], [32, 45.2], [72, 45.2], [124, 45.2],
  [-45.2, -76], [-45.2, 6], [-45.2, 74], [45.2, -76], [45.2, 6], [45.2, 74],
  [-60.5, -110], [60.5, 110],
];

/** 配电箱 [x, z, rotY] */
const POWER_BOXES: Array<[number, number, number]> = [
  [-62.5, -138, 0], [-142, -62.5, Math.PI / 2], [41.5, -138, 0], [62.5, -62.5, Math.PI / 2],
  [-142, 41.5, Math.PI / 2], [142, -41.5, -Math.PI / 2], [-62.5, 138, Math.PI], [43.2, 138, Math.PI],
];

/** 丰巢快递柜 [x, z, rotY] */
const PARCEL_LOCKERS: Array<[number, number, number]> = [
  [40.5, 40.2, 0],
  [41.8, 118, -Math.PI / 2],
];

const PLANTERS: Array<[number, number]> = [
  [-10, -64], [4.5, -72], [66, -92], [110, -92],
  [-66, -40], [-66, 12], [66, -40], [64.5, 15.2],
  [10, -34], [10, -10], [-36, -6], [10, 6],
  [-108, 66], [-40, 66], [40, 66], [66, 66],
];

/** 社区导览栏 [x, z, rotY] */
const KIOSKS: Array<[number, number, number]> = [
  [-4, 4, 0],
  [-104, -64, 0],
  [88, -64, 0],
  [-20, 114, 0],
];

/** 停放车辆 [x, z, rotY] */
const PARKED_CARS: Array<[number, number, number]> = [
  [-63.5, -85, 0],
  [42, -72, 0],
  [62, 16, Math.PI],
  [-114, 62, Math.PI / 2],
];

/** 农贸市场/超市电动三轮 [x, z, rotY] */
const TRIKES: Array<[number, number, number]> = [
  [-84, 8.5, Math.PI * 0.15],
  [-96, 9.2, -Math.PI * 0.45],
  [100, 1.5, Math.PI * 0.5],
];

/** 共享单车（垂直路缘并排停放，避免前后轮重叠） [x, z, rotY] */
const BIKES: Array<[number, number, number]> = [
  [-33.0, -35.8, Math.PI / 2 + 0.06], [-31.8, -35.8, Math.PI / 2 - 0.05], [-30.6, -35.8, Math.PI / 2 + 0.08],
  [-128.0, -66.5, Math.PI / 2 + 0.04], [-126.8, -66.5, Math.PI / 2 - 0.05], [-125.6, -66.5, Math.PI / 2 + 0.07],
  [2.0, -64.5, Math.PI / 2 + 0.04], [3.2, -64.5, Math.PI / 2 - 0.06],
];

/** 路灯沿四条大道的位置（避开路口 ±13m） */
const LAMP_POSITIONS = [-126, -108, -90, -18, 0, 18, 90, 108, 126];
/** 社区四条外边界的大路灯位置（照亮四周内侧步道） */
const PERIMETER_LAMP_POSITIONS = [-136, -110, -84, -34, -10, 14, 38, 80, 108, 136];
/** 外环大道外缘路灯位置（±161.6m，悬臂朝向 ±156m 外环大道） */
const OUTER_RING_LAMP_POSITIONS = [-136, -104, -72, -32, 0, 32, 72, 104, 136];
/** 边角街区内部广场、公园跑道与烟火小巷的大路灯 [x, z, rotY] */
const CORNER_AREA_LAMPS: Array<[number, number, number]> = [
  // B9 滨水慢跑公园外环跑道（四角 + 四边中点，避开公园树木与文体馆）
  [66, 66, Math.PI * 0.25], [104, 65.5, 0], [142, 66, -Math.PI * 0.25],
  [142.5, 104, -Math.PI / 2], [142, 142, -Math.PI * 0.75],
  [104, 142.5, Math.PI], [66, 142, Math.PI * 0.75], [65.5, 104, Math.PI / 2],
  // B1 西北办公广场
  [-124, -89, 0], [-92, -89, 0], [-76, -86, Math.PI],
  // B3 东北音乐厅文化巷与茶社广场
  [118.5, -126, -Math.PI / 2], [118.5, -94, -Math.PI / 2], [90, -88, 0],
  // B4 农贸市场烟火小巷
  [-128, 10.5, 0], [-104, 15.5, Math.PI], [-78, 10.5, 0],
  // B6 火锅美食小巷
  [78, -5.5, 0], [104, -0.5, Math.PI], [130, -5.5, 0],
  // B7 西南住宅补习巷
  [-107.5, 80, Math.PI / 2], [-102.5, 112, -Math.PI / 2], [-107.5, 134, Math.PI / 2],
  // B8 梧桐公寓庭院与南排底商前
  [-32, 113, 0], [-4, 113, Math.PI], [24, 113, 0], [22, 86.5, Math.PI],
  // B5 口袋公园东西入口
  [-39, 24, Math.PI / 2], [10, 24, -Math.PI / 2],
];

/** 电线杆走线（首尾重合表示闭合环，闭合点不立杆） */
export const DIORAMA_WIRE_RUNS: Array<Array<[number, number]>> = [
  [[-40.5, -36.5], [-21.5, -36.5], [-2.5, -36.5], [-2.5, -8.5], [-21.5, -8.5], [-40.5, -8.5], [-40.5, -36.5]],
  [[-142, 13], [-115, 13], [-88, 13], [-62, 13]],
  [[64, -3], [92, -3], [118, -3], [142, -3]],
];

/** 十字路口、外环丁字口及四角高杆悬臂灯清单（视觉建模与实体碰撞唯一数据源） */
export const CROSSROAD_MASTS: readonly CrossroadMastSpec[] = (() => {
  const list: CrossroadMastSpec[] = [];
  for (const ix of ROAD_CENTERS) {
    for (const iz of ROAD_CENTERS) {
      list.push({ x: ix - 7.4, z: iz - 7.4, aimX: ix, aimZ: iz, poolDiam: 20.0 });
      list.push({ x: ix + 7.4, z: iz + 7.4, aimX: ix, aimZ: iz, poolDiam: 20.0 });
    }
  }
  for (const ix of ROAD_CENTERS) {
    list.push({ x: ix - 7.4, z: -148.6, aimX: ix, aimZ: -156, poolDiam: 17.5 });
    list.push({ x: ix + 7.4, z: 148.6, aimX: ix, aimZ: 156, poolDiam: 17.5 });
  }
  for (const iz of ROAD_CENTERS) {
    list.push({ x: -148.6, z: iz + 7.4, aimX: -156, aimZ: iz, poolDiam: 17.5 });
    list.push({ x: 148.6, z: iz - 7.4, aimX: 156, aimZ: iz, poolDiam: 17.5 });
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      list.push({ x: sx * 148.6, z: sz * 148.6, aimX: sx * 156, aimZ: sz * 156, poolDiam: 17.0 });
    }
  }
  return list;
})();

/** 公园步道/小区中庭/广场暗角低矮庭院灯柱清单（视觉建模与实体碰撞唯一数据源） */
export const COURTYARD_BOLLARD_LAMPS: ReadonlyArray<readonly [number, number]> = [
  // B5 中心公园 & 喷泉广场外圈（避开中央水池）
  [-30, 8], [-14, 8], [-32, 24], [-30, 38], [-14, 38], [4, 24], [4, 8],
  // B9 滨水公园草坪与跑道四角
  [72, 74], [92, 74], [114, 74], [134, 74], [72, 94], [134, 94], [72, 128], [94, 136], [118, 132], [136, 126],
  // B7 小区院落与通道
  [-105, 84], [-105, 118], [-64, 84], [-64, 116],
  // B8 住宅双子楼与洋房中庭
  [0, 74], [0, 96], [0, 112], [-28, 113], [26, 113], [42, 86],
  // B1 写字楼雕塑广场与西侧院落
  [-126, -74], [-88, -74], [-104, -64],
  // B2 万象汇前广场与影院侧广场
  [-36, -84], [4, -84], [42, -96],
  // B3 音乐厅广场与茶社小院
  [68, -94], [108, -94], [132, -92],
  // B4 农贸市场 & B6 美食广场内侧
  [-78, -22], [-78, 30], [96, -34], [136, -6],
];

/** 沙盘可行走外边界半宽（米）：紧贴外环大道外缘石砌花坛内侧（±161.75m） */
export const DIORAMA_WALKABLE_HALF_M = 161.0;
/** B9 滨水公园生态湖椭圆（米） */
export const DIORAMA_B9_LAKE = { cx: 93, cz: 113, rx: 18.5, rz: 18.5 } as const;

/** 是否落在 B9 滨水木栈桥或观景台之上 */
export function isOnB9Boardwalk(wx: number, wz: number): boolean {
  if (wx >= 70 && wx <= 112 && Math.abs(wz - 110) <= 1.5) return true;
  if (Math.abs(wx - 94) <= 3.8 && Math.abs(wz - 110) <= 3.5) return true;
  return false;
}

/** 是否落在 B9 滨水湖水面内（不含木栈桥与观景台） */
export function isInB9LakeWater(wx: number, wz: number, pad = 0): boolean {
  if (isOnB9Boardwalk(wx, wz)) return false;
  const lx = (wx - DIORAMA_B9_LAKE.cx) / (DIORAMA_B9_LAKE.rx + pad);
  const lz = (wz - DIORAMA_B9_LAKE.cz) / (DIORAMA_B9_LAKE.rz + pad);
  return lx * lx + lz * lz < 1.0;
}

/** 连续移动遇 B9 湖水时的推回（栈桥/观景台边缘回栏内，其余沿椭圆径向推回岸边） */
export function pushOutOfB9Lake(px: number, pz: number, radius: number): { x: number; z: number } | null {
  if (!isInB9LakeWater(px, pz, radius)) return null;
  if (px >= 69.5 && px <= 112.5 && Math.abs(pz - 110) <= 4.6) {
    const halfZ = Math.abs(px - 94) <= 3.8 ? 3.5 : 1.5;
    return { x: px, z: Math.max(110 - halfZ, Math.min(110 + halfZ, pz)) };
  }
  const dx = px - DIORAMA_B9_LAKE.cx;
  const dz = pz - DIORAMA_B9_LAKE.cz;
  const dist = Math.hypot(dx, dz);
  const minR = DIORAMA_B9_LAKE.rx + radius;
  if (dist < 1e-6) return { x: DIORAMA_B9_LAKE.cx - minR, z: DIORAMA_B9_LAKE.cz };
  return {
    x: DIORAMA_B9_LAKE.cx + (dx / dist) * minR,
    z: DIORAMA_B9_LAKE.cz + (dz / dist) * minR,
  };
}

/** 街角篮球场（中心 (-21.5, -22.5)，36×24） */
export const DIORAMA_COURT = { cx: -21.5, cz: -22.5, w: 36, d: 24 };
/** B5 下沉口袋公园（中心 (-14.5, 24)，52×34），中央圆形水池模型半径 6.6 + 0.36 池沿 */
export const DIORAMA_PARK = { cx: -14.5, cz: 24, w: 52, d: 34, pondR: 6.6 };
/** B2 商圈远古丧尸园（中心 (23, -73)，30×19m 封闭古墓围合园区，南面紧邻北主干道、北靠 IMAX 影城、西邻蛋糕坊、斜对老火锅楼） */
export const DIORAMA_ZOMBIE_PARK = {
  cx: 23,
  cz: -73,
  w: 30,
  d: 19,
  minX: 8,
  maxX: 38,
  minZ: -82.5,
  maxZ: -63.5,
  gateX: 23,
  gateZ: -63.5,
  towerX: 6.3,
  towerZ: -73,
} as const;
const POND_RIM_M = 0.36;

function build(): DioramaCollider[] {
  const out: DioramaCollider[] = [];
  const add = (
    kind: DioramaColliderKind,
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    rotY = 0,
    blocking = Math.min(w, d) >= 0.8,
    extra: Partial<DioramaCollider> = {},
  ) => {
    out.push({ kind, x, z, w, d, h, rotY, blocking, variant: 0, ...extra });
  };
  const addList = <T>(
    kind: DioramaColliderKind,
    list: T[],
    w: number,
    d: number,
    h: number,
    toXZ: (item: T) => [number, number, number],
    blocking = Math.min(w, d) >= 0.8,
  ) => {
    list.forEach((item, i) => {
      const [x, z, rotY] = toXZ(item);
      add(kind, x, z, w, d, h, rotY, blocking, { variant: i });
    });
  };

  BUILDING_RECTS.forEach(([minX, maxX, minZ, maxZ, h], i) => {
    add('building', (minX + maxX) / 2, (minZ + maxZ) / 2, maxX - minX, maxZ - minZ, h, 0, true, { variant: i });
  });

  // 门洞走廊：阻挡烘焙之后重新置为可走
  HOLLOW_SHOPS.forEach(([cx, cz, w, d, facing], i) => {
    const s = facing === 'S' || facing === 'E' ? 1 : -1;
    const span = DOOR_DEPTH_IN_M + DOOR_DEPTH_OUT_M;
    const offset = (DOOR_DEPTH_IN_M - DOOR_DEPTH_OUT_M) / 2;
    const isZ = facing === 'N' || facing === 'S';
    const x = isZ ? cx : cx + s * (w / 2 - offset);
    const z = isZ ? cz + s * (d / 2 - offset) : cz;
    add('doorway', x, z, isZ ? DIORAMA_DOOR_WIDTH_M : span, isZ ? span : DIORAMA_DOOR_WIDTH_M, 3.45, 0, false, { variant: i, solid: false });
  });

  // 行道树（仅树干圆碰撞 0.7m，树池平整可踩，避开公交候车亭与站牌）
  let tIdx = 0;
  for (const d of AVENUE_TREE_POSITIONS) {
    for (const rc of ROAD_CENTERS) {
      for (const [tx, tz] of [
        [rc - 8.2, d],
        [rc + 8.2, d],
        [d, rc - 8.2],
        [d, rc + 8.2],
      ]) {
        const nearShelter = BUS_SHELTERS.some(([sx, sz]) => Math.hypot(tx - sx, tz - sz) < 5.2);
        if (nearShelter || isNearUndergroundGarage(tx, tz, 1.4)) continue;
        add('tree', tx, tz, 0.7, 0.7, 5.4, 0, true, { group: 'avenue', variant: tIdx++, round: true });
      }
    }
  }
  // B5 口袋公园树（落在开阔草坪，仅树干阻挡）
  [[-34, 17], [-28, 30.5], [-4, 17], [4, 30.5], [-35, 30.5], [5, 17]].forEach(([tx, tz], i) => {
    add('tree', tx, tz, 0.7, 0.7, 6, 0, true, { group: 'park5', variant: i, round: true });
  });
  // B9 滨水公园树（全部位于岸边草地，仅树干阻挡）
  [
    [74, 76], [86, 74], [98, 76], [73, 92], [73, 134], [114, 134],
    [104, 134.5], [126, 126], [132, 108], [116, 118], [73, 84], [94, 86],
  ].forEach(([tx, tz], i) => {
    add('tree', tx, tz, 0.7, 0.7, 6, 0, true, { group: 'park9', variant: i, round: true });
  });

  // 公交候车亭：保留 busShelter 视觉定位锚点（非实体，顶棚 2.8m 高开放可走），
  // 按真实物理结构拆分为 3 个精确实体盒：背板广告墙 + 候车长椅 + 站牌杆（任何角度走入雨棚都一致且不穿模）
  const localToWorld = (ox: number, oz: number, rotY: number, lx: number, lz: number): [number, number] => [
    ox + lx * Math.cos(rotY) + lz * Math.sin(rotY),
    oz - lx * Math.sin(rotY) + lz * Math.cos(rotY),
  ];
  BUS_SHELTERS.forEach(([x, z, rotY], i) => {
    add('busShelter', x, z, 5.6, 2.1, 2.9, rotY, false, { variant: i, solid: false });
    const [wx, wz] = localToWorld(x, z, rotY, 0, -0.55);
    add('shelterWall', wx, wz, 5.2, 0.32, 2.75, rotY, true, { variant: i });
    const [bx, bz] = localToWorld(x, z, rotY, -0.95, -0.18);
    add('shelterBench', bx, bz, 2.6, 0.48, 0.56, rotY, false, { variant: i });
    const [px, pz] = localToWorld(x, z, rotY, 3.2, 0.1);
    add('stopPole', px, pz, 0.22, 0.22, 2.85, rotY, false, { variant: i, round: true });
  });

  addList('bench', BENCHES, 2.1, 0.62, 0.9, (b) => b, true);
  addList('trashBin', TRASH_BINS, 0.92, 0.44, 0.94, (b) => b, false);
  HYDRANTS.forEach(([x, z], i) => add('hydrant', x, z, 0.34, 0.34, 0.8, 0, false, { variant: i, round: true }));

  // 阻车石球：4 个路口 × 4 个转角 × 3 颗 + 万象汇/写字楼广场入口
  const bollards: Array<[number, number]> = [];
  for (const ix of ROAD_CENTERS) {
    for (const iz of ROAD_CENTERS) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          bollards.push([ix + sx * 7.2, iz + sz * 11.4]);
          bollards.push([ix + sx * 11.4, iz + sz * 7.2]);
          bollards.push([ix + sx * 7.8, iz + sz * 7.8]);
        }
      }
    }
  }
  for (let bx = -12; bx <= 12; bx += 6) bollards.push([bx, -61.5]);
  for (let bx = -114; bx <= -94; bx += 5) bollards.push([bx, -61.5]);
  bollards.forEach(([x, z], i) => add('bollard', x, z, 0.64, 0.64, 0.6, 0, false, { variant: i, round: true }));

  addList('powerBox', POWER_BOXES, 1.4, 0.78, 1.65, (b) => b, true);
  addList('parcelLocker', PARCEL_LOCKERS, 3.45, 0.82, 2.1, (b) => b, true);
  addList('planter', PLANTERS, 2.0, 0.86, 0.95, ([x, z]) => [x, z, 0], true);
  addList('kiosk', KIOSKS, 2.4, 0.42, 2.5, (b) => b, true);

  // 路名牌杆：每个路口一根，位于 (ix-7.6, iz-12.6)
  ROAD_CENTERS.forEach((ix, i) => {
    ROAD_CENTERS.forEach((iz, j) => {
      add('signpost', ix - 7.6, iz - 12.6, 0.2, 0.2, 3.2, 0, false, { variant: i * 2 + j, round: true });
    });
  });

  // 红绿灯立柱：每个路口 4 根（±7.1m）
  for (const ix of ROAD_CENTERS) {
    for (const iz of ROAD_CENTERS) {
      for (const [sx, sz] of [[-1, -1], [1, 1], [1, -1], [-1, 1]]) {
        add('signalPost', ix + sx * 7.1, iz + sz * 7.1, 0.32, 0.32, 5.8, 0, false, { round: true });
      }
    }
  }

  addList('parkedCar', PARKED_CARS, 1.9, 4.5, 1.5, (b) => b);
  addList('trike', TRIKES, 1.4, 2.7, 1.7, (b) => b);
  addList('bike', BIKES, 1.75, 0.5, 1.0, (b) => b, false);

  // 路灯：四条大道两侧各一排，悬臂朝向车道（自动避让公交候车亭，避免灯杆刺穿顶棚）
  let lampIdx = 0;
  const addLamp = (lx: number, lz: number, rotY: number) => {
    if (BUS_SHELTERS.some(([sx, sz]) => Math.hypot(lx - sx, lz - sz) < 4.5)) return;
    if (isNearUndergroundGarage(lx, lz, 1.2)) return;
    add('streetLamp', lx, lz, 0.26, 0.26, 6.0, rotY, false, { variant: lampIdx++, round: true });
  };
  LAMP_POSITIONS.forEach((d) => {
    addLamp(-59.0, d, Math.PI / 2);
    addLamp(-45.0, d, -Math.PI / 2);
    addLamp(45.0, d, Math.PI / 2);
    addLamp(59.0, d, -Math.PI / 2);
    addLamp(d, -59.0, 0);
    addLamp(d, -45.0, Math.PI);
    addLamp(d, 45.0, 0);
    addLamp(d, 59.0, Math.PI);
  });
  // 四条外边界大路灯（悬臂朝向社区内侧）
  PERIMETER_LAMP_POSITIONS.forEach((d) => {
    addLamp(-147.2, d, Math.PI / 2);
    addLamp(147.2, d, -Math.PI / 2);
    addLamp(d, -147.2, 0);
    addLamp(d, 147.2, Math.PI);
  });
  // 外环大道外侧路灯（悬臂朝向 ±156m 外环沥青车道）
  OUTER_RING_LAMP_POSITIONS.forEach((d) => {
    addLamp(-161.6, d, Math.PI / 2);
    addLamp(161.6, d, -Math.PI / 2);
    addLamp(d, -161.6, 0);
    addLamp(d, 161.6, Math.PI);
  });
  // 边角街区广场、公园跑道与小巷大路灯
  CORNER_AREA_LAMPS.forEach(([lx, lz, rotY]) => addLamp(lx, lz, rotY));

  // 十字路口/外环丁字口高杆灯柱 & 庭院低矮灯柱
  CROSSROAD_MASTS.forEach((m, i) => {
    add('crossroadMast', m.x, m.z, 0.36, 0.36, 8.0, 0, false, { variant: i, round: true });
  });
  COURTYARD_BOLLARD_LAMPS.forEach(([bx, bz], i) => {
    const insideBldg = BUILDING_RECTS.some(([x0, x1, z0, z1]) => bx >= x0 && bx <= x1 && bz >= z0 && bz <= z1);
    if (insideBldg || isInB9LakeWater(bx, bz, 0.8)) return;
    add('bollardLamp', bx, bz, 0.26, 0.26, 1.1, 0, false, { variant: i, round: true });
  });

  // 电线杆
  let poleIdx = 0;
  for (const run of DIORAMA_WIRE_RUNS) {
    run.forEach(([px, pz], i) => {
      const isLoopEnd = i === run.length - 1 && run[0][0] === px && run[0][1] === pz;
      if (isLoopEnd) return;
      add('utilityPole', px, pz, 0.34, 0.34, 8.4, 0, false, { variant: poleIdx++, round: true });
    });
  }

  // 篮球场：四角照明灯、铁丝网、场边长椅、篮球架底座
  const cX0 = DIORAMA_COURT.cx - DIORAMA_COURT.w / 2;
  const cX1 = DIORAMA_COURT.cx + DIORAMA_COURT.w / 2;
  const cZ0 = DIORAMA_COURT.cz - DIORAMA_COURT.d / 2;
  const cZ1 = DIORAMA_COURT.cz + DIORAMA_COURT.d / 2;
  [[cX0 + 0.6, cZ0 + 0.6], [cX1 - 0.6, cZ0 + 0.6], [cX0 + 0.6, cZ1 - 0.6], [cX1 - 0.6, cZ1 - 0.6]].forEach(([x, z], i) => {
    add('courtLamp', x, z, 0.26, 0.26, 6.4, 0, false, { variant: i, round: true });
  });
  const fences: Array<[number, number, number, number]> = [
    [cX0 + 3.8, cZ0, cX1, cZ0],
    [cX1, cZ0, cX1, cZ1 - 3.6],
    [cX0, cZ1, DIORAMA_COURT.cx - 2.2, cZ1],
    [DIORAMA_COURT.cx + 2.2, cZ1, cX1, cZ1],
    [cX0, cZ0 + 3.8, cX0, cZ1],
  ];
  fences.forEach(([xA, zA, xB, zB], i) => {
    const alongX = Math.abs(xB - xA) > Math.abs(zB - zA);
    const len = alongX ? Math.abs(xB - xA) : Math.abs(zB - zA);
    add('fence', (xA + xB) / 2, (zA + zB) / 2, alongX ? len : 0.14, alongX ? 0.14 : len, 3.4, 0, true, { variant: i });
  });
  [DIORAMA_COURT.cx - 6.5, DIORAMA_COURT.cx + 6.5].forEach((bx, i) => {
    add('courtBench', bx, cZ1 - 1.1, 3.0, 0.6, 1.0, 0, false, { variant: i });
  });
  [-1, 1].forEach((side, i) => {
    // 底座退到底线外的缓冲灰区，不再压在底线与三秒区上
    add('hoop', DIORAMA_COURT.cx + side * (DIORAMA_COURT.w / 2 - 0.85), DIORAMA_COURT.cz, 0.6, 0.6, 3.7, 0, false, { variant: i });
  });

  // 口袋公园：矮台边沿与绿篱允许翻越通行，长椅与中央水池为实体
  const pkX0 = DIORAMA_PARK.cx - DIORAMA_PARK.w / 2;
  const pkX1 = DIORAMA_PARK.cx + DIORAMA_PARK.w / 2;
  const pkZ0 = DIORAMA_PARK.cz - DIORAMA_PARK.d / 2;
  const pkZ1 = DIORAMA_PARK.cz + DIORAMA_PARK.d / 2;
  for (const z of [pkZ0, pkZ1]) {
    for (const off of [-16.2, 16.2]) {
      add('parkWall', DIORAMA_PARK.cx + off, z, 19.5, 0.55, 0.48, 0, false, { solid: false });
    }
  }
  for (const x of [pkX0, pkX1]) {
    for (const off of [-11, 11]) {
      add('parkWall', x, DIORAMA_PARK.cz + off, 0.55, 12, 0.48, 0, false, { solid: false });
    }
  }
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      add('hedge', DIORAMA_PARK.cx + sx * 16.5, DIORAMA_PARK.cz + sz * 10.5, 12, 1.2, 0.8, 0, false, { solid: false });
      add('parkBench', DIORAMA_PARK.cx + sx * 11.5, DIORAMA_PARK.cz + sz * 2.6, 2.5, 0.6, 0.95, 0, false);
    }
  }
  add('pond', DIORAMA_PARK.cx, DIORAMA_PARK.cz, (DIORAMA_PARK.pondR + POND_RIM_M) * 2, (DIORAMA_PARK.pondR + POND_RIM_M) * 2, 0.9, 0, true, { round: true });

  // B7 西南角「拾光音乐小院」半开放矮围墙（留东侧 10m 主门头 z=118.5..128.5 与南侧 8m 侧门 x=-125..-117）
  add('streetProp', -140.0, 123.5, 1.0, 34.0, 2.4, 0, true);
  add('streetProp', -125.5, 106.9, 28.0, 0.8, 1.4, 0, true);
  add('streetProp', -132.25, 140.1, 14.5, 0.8, 1.4, 0, true);
  add('streetProp', -114.25, 140.1, 5.5, 0.8, 1.4, 0, true);
  add('streetProp', -111.9, 112.9, 0.8, 11.2, 1.4, 0, true);
  add('streetProp', -111.9, 134.1, 0.8, 11.2, 1.4, 0, true);

  // 远古丧尸园封闭围合区 + 守园瞭望台底座（彻底封死寻路网格，路人与玩家绝不误入、丧尸绝不越界）
  add('zombiePark', DIORAMA_ZOMBIE_PARK.cx, DIORAMA_ZOMBIE_PARK.cz, DIORAMA_ZOMBIE_PARK.w, DIORAMA_ZOMBIE_PARK.d, 4.4, 0, true);
  add('zombiePark', DIORAMA_ZOMBIE_PARK.towerX, DIORAMA_ZOMBIE_PARK.towerZ, 2.6, 3.0, 5.4, 0, true);

  // 4 座地下车库下沉坡道及两侧混凝土挡墙（道闸外侧人行道与落客区保持可通行）
  UNDERGROUND_GARAGES.forEach((g, i) => {
    const gateZ = g.curbZ + g.inDirZ * 2.5;
    const rampCenterZ = gateZ + g.inDirZ * (g.rampLen * 0.5);
    add('garageRamp', g.x, rampCenterZ, g.width + 0.7, g.rampLen, 3.6, 0, true, { variant: i });
  });

  // 全社区其余露天实景摆件（与 dioramaBlockBuilders / towerLift / breakoutAssets 一一对应）
  // 1) B1 天府观光电梯井道（南侧出入口 (-132.5, -93.4) 保持畅通）
  add('streetProp', -132.5, -96.2, 3.7, 3.5, 42.0, 0, true);
  // 2) B5 云朵咖啡外摆遮阳伞桌 ×3
  for (const [tx, tz] of [[20.5, -7.8], [27.5, -7.8], [41.2, -23.5]] as Array<[number, number]>) {
    add('streetProp', tx, tz, 1.32, 1.32, 2.8, 0, false, { round: true });
  }
  // 3) B5 24H 便利店室外自动售货机 ×2
  add('streetProp', 18.7, 17.7, 1.15, 1.55, 2.2, 0, false);
  add('streetProp', 18.7, 19.7, 1.15, 1.55, 2.2, 0, false);
  // 4) B3 四季阳光花店室外木质花箱 ×5
  for (const bx of [121, 124, 127, 130, 133]) {
    add('streetProp', bx, -66.0, 0.9, 0.9, 1.1, 0, false);
  }
  // 5) B4 老街理发店旋转灯柱
  add('streetProp', -63.2, -21.5, 0.56, 0.56, 2.9, 0, false, { round: true });
  // 6) B4 老张五金店门口人字梯 + 油漆桶组
  add('streetProp', -122.6, 40.3, 1.0, 0.75, 2.2, 0, false);
  add('streetProp', -134.8, 40.2, 3.05, 0.65, 0.56, 0, false);
  // 7) B6 惠民超市室外手推车玻璃棚
  add('streetProp', 136.0, 3.3, 7.2, 3.2, 2.5, 0, true);
  // 8) B9 东南角社畜突围应急防暴车
  add('streetProp', 139.0, 150.3, 2.4, 5.4, 2.4, Math.PI * 0.52, true);

  // variant 统一重排为 kind 内序号（树除外，树按 group 编号）
  const counters = new Map<string, number>();
  for (const c of out) {
    if (c.kind === 'tree') continue;
    c.variant = counters.get(c.kind) ?? 0;
    counters.set(c.kind, c.variant + 1);
  }
  return out;
}

export const DIORAMA_COLLIDERS: DioramaCollider[] = build();

export function dioramaCollidersOfKind(kind: DioramaColliderKind): DioramaCollider[] {
  return DIORAMA_COLLIDERS.filter((c) => c.kind === kind);
}

/** 世界轴对齐包围盒（旋转只取 90° 倍数时的精确值，其余为保守外接盒） */
export function dioramaColliderAabb(c: DioramaCollider): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const cos = Math.abs(Math.cos(c.rotY));
  const sin = Math.abs(Math.sin(c.rotY));
  const hx = (c.w * cos + c.d * sin) / 2;
  const hz = (c.w * sin + c.d * cos) / 2;
  return { minX: c.x - hx, maxX: c.x + hx, minZ: c.z - hz, maxZ: c.z + hz };
}

/**
 * 圆（半径 r）对单个碰撞盒的最小穿透推挤；未相交返回 null。
 * 用于 frontend 路人贴边滑开与车辆随行盒。
 */
export function dioramaPushOutOfCollider(
  c: DioramaCollider,
  px: number,
  pz: number,
  r: number,
): { x: number; z: number } | null {
  const dx = px - c.x;
  const dz = pz - c.z;
  const cos = Math.cos(c.rotY);
  const sin = Math.sin(c.rotY);
  // 世界 → 本地（three 的 rotation.y 逆变换）
  let lx = dx * cos - dz * sin;
  let lz = dx * sin + dz * cos;
  let moved = false;

  if (c.round) {
    const dist = Math.hypot(lx, lz);
    const min = c.w / 2 + r;
    if (dist >= min) return null;
    if (dist < 1e-6) {
      lx = min;
      lz = 0;
    } else {
      lx = (lx / dist) * min;
      lz = (lz / dist) * min;
    }
    moved = true;
  } else {
    const hw = c.w / 2;
    const hd = c.d / 2;
    const qx = Math.max(-hw, Math.min(hw, lx));
    const qz = Math.max(-hd, Math.min(hd, lz));
    const ex = lx - qx;
    const ez = lz - qz;
    const dist = Math.hypot(ex, ez);
    if (dist > 1e-6) {
      if (dist >= r) return null;
      lx = qx + (ex / dist) * r;
      lz = qz + (ez / dist) * r;
      moved = true;
    } else {
      // 圆心落在盒内：沿穿透最浅的轴推出
      const penX = hw - Math.abs(lx);
      const penZ = hd - Math.abs(lz);
      if (penX < penZ) {
        lx = (lx >= 0 ? 1 : -1) * (hw + r);
      } else {
        lz = (lz >= 0 ? 1 : -1) * (hd + r);
      }
      moved = true;
    }
  }

  if (!moved) return null;
  return { x: c.x + lx * cos + lz * sin, z: c.z - lx * sin + lz * cos };
}

// =========================================================================
// 统一精确连续实体碰撞索引（第一/三人称主角、突围模式、AI 居民、路人共享）
// =========================================================================
const SOLID_CELL_SIZE = 12;
const DOORWAY_BOXES = DIORAMA_COLLIDERS.filter((c) => c.kind === 'doorway').map((c) => ({
  ...dioramaColliderAabb(c),
  isZ: c.d > c.w,
}));

interface SolidEntry {
  c: DioramaCollider;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const SOLID_ENTRIES: SolidEntry[] = DIORAMA_COLLIDERS
  .filter((c) => c.solid !== false)
  .map((c) => ({ c, ...dioramaColliderAabb(c) }));

const SOLID_BUCKETS = new Map<string, SolidEntry[]>();
for (const entry of SOLID_ENTRIES) {
  const bx0 = Math.floor((entry.minX - 1.2) / SOLID_CELL_SIZE);
  const bx1 = Math.floor((entry.maxX + 1.2) / SOLID_CELL_SIZE);
  const bz0 = Math.floor((entry.minZ - 1.2) / SOLID_CELL_SIZE);
  const bz1 = Math.floor((entry.maxZ + 1.2) / SOLID_CELL_SIZE);
  for (let bx = bx0; bx <= bx1; bx++) {
    for (let bz = bz0; bz <= bz1; bz++) {
      const k = `${bx},${bz}`;
      let list = SOLID_BUCKETS.get(k);
      if (!list) {
        list = [];
        SOLID_BUCKETS.set(k, list);
      }
      list.push(entry);
    }
  }
}

/** 查询点是否位于 20 间镂空商铺的开放门洞走廊内 */
export function findDioramaDoorway(x: number, z: number): { minX: number; maxX: number; minZ: number; maxZ: number; isZ: boolean } | null {
  for (const d of DOORWAY_BOXES) {
    if (x >= d.minX - 0.15 && x <= d.maxX + 0.15 && z >= d.minZ - 0.15 && z <= d.maxZ + 0.15) {
      return d;
    }
  }
  return null;
}

/**
 * 统一精确连续实体碰撞解算（O(1) 空间分桶 + 精确旋转 OBB/圆推挤 + B9 湖水 + 外边界）。
 * 覆盖所有建筑、站台背墙/长椅/站牌杆、垃圾桶、消防栓、阻车石球、配电箱、快递柜、花箱、导览栏、
 * 路灯/高杆灯/庭院灯/信号杆/电线杆、单车、停放车、树干、篮球架、围网、露天摆件等全部实体物件。
 */
export function resolveDioramaSolidCollisions(
  px: number,
  pz: number,
  radius: number,
  opts?: { skipBuildings?: boolean },
): { x: number; z: number; hit: boolean } {
  let x = Math.max(-DIORAMA_WALKABLE_HALF_M, Math.min(DIORAMA_WALKABLE_HALF_M, px));
  let z = Math.max(-DIORAMA_WALKABLE_HALF_M, Math.min(DIORAMA_WALKABLE_HALF_M, pz));
  let hit = x !== px || z !== pz;

  for (let pass = 0; pass < 2; pass++) {
    const bx = Math.floor(x / SOLID_CELL_SIZE);
    const bz = Math.floor(z / SOLID_CELL_SIZE);
    const bucket = SOLID_BUCKETS.get(`${bx},${bz}`);
    if (bucket) {
      const doorway = findDioramaDoorway(x, z);
      for (const e of bucket) {
        if (opts?.skipBuildings && e.c.kind === 'building') continue;
        if (x + radius <= e.minX || x - radius >= e.maxX || z + radius <= e.minZ || z - radius >= e.maxZ) {
          continue;
        }
        if (e.c.kind === 'building' && doorway) {
          // 允许沿门洞进出镂空商铺；进入建筑轮廓后仅约束门框侧壁与最深处，出门方向完全开放
          const insideBldg = x > e.minX && x < e.maxX && z > e.minZ && z < e.maxZ;
          if (insideBldg) {
            const cx = Math.max(doorway.minX + radius, Math.min(doorway.maxX - radius, x));
            const cz = Math.max(doorway.minZ + radius, Math.min(doorway.maxZ - radius, z));
            if (cx !== x || cz !== z) {
              x = cx;
              z = cz;
              hit = true;
            }
          }
          continue;
        }
        const pushed = dioramaPushOutOfCollider(e.c, x, z, radius);
        if (pushed) {
          x = pushed.x;
          z = pushed.z;
          hit = true;
        }
      }
    }
    const lake = pushOutOfB9Lake(x, z, radius);
    if (lake) {
      x = lake.x;
      z = lake.z;
      hit = true;
    }
    const cx = Math.max(-DIORAMA_WALKABLE_HALF_M, Math.min(DIORAMA_WALKABLE_HALF_M, x));
    const cz = Math.max(-DIORAMA_WALKABLE_HALF_M, Math.min(DIORAMA_WALKABLE_HALF_M, z));
    if (cx !== x || cz !== z) {
      x = cx;
      z = cz;
      hit = true;
    }
  }

  return { x, z, hit };
}

/** 快速判断某点（圆半径 radius）是否与任意实体物件或湖水/外边界重叠 */
export function isPointBlockedByDioramaSolid(px: number, pz: number, radius = 0.28): boolean {
  if (Math.abs(px) > DIORAMA_WALKABLE_HALF_M || Math.abs(pz) > DIORAMA_WALKABLE_HALF_M) return true;
  if (isInB9LakeWater(px, pz, radius)) return true;
  const bx = Math.floor(px / SOLID_CELL_SIZE);
  const bz = Math.floor(pz / SOLID_CELL_SIZE);
  const bucket = SOLID_BUCKETS.get(`${bx},${bz}`);
  if (!bucket) return false;
  const doorway = findDioramaDoorway(px, pz);
  for (const e of bucket) {
    if (px + radius <= e.minX || px - radius >= e.maxX || pz + radius <= e.minZ || pz - radius >= e.maxZ) {
      continue;
    }
    if (e.c.kind === 'building' && doorway) continue;
    if (dioramaPushOutOfCollider(e.c, px, pz, radius) !== null) return true;
  }
  return false;
}
