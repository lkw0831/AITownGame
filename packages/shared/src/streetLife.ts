/**
 * Shared street-life definitions: traffic signal timing, pedestrian red-light rules,
 * 15 moving vehicles, 36 ambient citizens (basketballers, joggers, passersby), and
 * the compact wire snapshot broadcast from the server so every player sees the same
 * live traffic and crowd.
 */

export const STREET_ROAD_CENTERS = [-52, 52] as const;
export const STREET_VEHICLE_LOOP_HALF = 144;
export const STREET_VEHICLE_LOOP_SPAN = STREET_VEHICLE_LOOP_HALF * 2; // 288m [-144..+144]

export const SIGNAL_HALF_CYCLE_S = 15.0; // 15s per axis: 12s green + 3s yellow
export const SIGNAL_GREEN_LEN_S = 12.0;

export type AxisLightState = 'green' | 'yellow' | 'red';

export interface TrafficSignalStates {
  ns: AxisLightState;
  ew: AxisLightState;
}

export function getTrafficSignals(elapsedSec: number): TrafficSignalStates {
  const period = SIGNAL_HALF_CYCLE_S * 2;
  const t = ((elapsedSec % period) + period) % period;
  if (t < SIGNAL_GREEN_LEN_S) return { ns: 'green', ew: 'red' };
  if (t < SIGNAL_HALF_CYCLE_S) return { ns: 'yellow', ew: 'red' };
  if (t < SIGNAL_HALF_CYCLE_S + SIGNAL_GREEN_LEN_S) return { ns: 'red', ew: 'green' };
  return { ns: 'red', ew: 'yellow' };
}

/** True when (wx, wz) is inside any of the 4 main 12m asphalt roadways (±6.0m from road center). */
export function isInsideMainRoadway(wx: number, wz: number): boolean {
  for (const rc of STREET_ROAD_CENTERS) {
    if (Math.abs(wx - rc) < 6.0 || Math.abs(wz - rc) < 6.0) return true;
  }
  return false;
}

/**
 * Pedestrian traffic-light check shared by server AI Residents and ambient passersby.
 * Returns true ONLY when the pedestrian is standing on the sidewalk curb (6.4..8.15m from a
 * main road center), heading into that roadway, and the crossing signal is NOT green.
 * Pedestrians already inside the asphalt (< 6.1m) return false so they finish crossing instead
 * of freezing in front of vehicles.
 */
export function isPedestrianRedAtCurb(
  wx: number,
  wz: number,
  dirX: number,
  dirZ: number,
  sig: TrafficSignalStates,
): boolean {
  if (Math.abs(dirX) > 0.25 && sig.ew !== 'green') {
    const sign = Math.sign(dirX);
    for (const rc of STREET_ROAD_CENTERS) {
      if (Math.abs(wx - rc) < 6.1) continue;
      const curb = rc - sign * 6.9;
      const distToCurb = (curb - wx) * sign;
      if (distToCurb >= -0.45 && distToCurb <= 1.25) return true;
    }
  }
  if (Math.abs(dirZ) > 0.25 && sig.ns !== 'green') {
    const sign = Math.sign(dirZ);
    for (const rc of STREET_ROAD_CENTERS) {
      if (Math.abs(wz - rc) < 6.1) continue;
      const curb = rc - sign * 6.9;
      const distToCurb = (curb - wz) * sign;
      if (distToCurb >= -0.45 && distToCurb <= 1.25) return true;
    }
  }
  return false;
}

export interface BusStopAnchor {
  axis: 'x' | 'z';
  roadCenter: number;
  dir: 1 | -1;
  pos: number;
}

/** Exact bus-stop coordinates aligned with the 4 Glass Bus Shelters. */
export const BUS_STOP_ANCHORS: readonly BusStopAnchor[] = [
  { axis: 'x', roadCenter: -52, dir: -1, pos: -18 }, // B2 Mall North Ave Westbound
  { axis: 'x', roadCenter: 52, dir: 1, pos: 18 },    // B8 Residential South Ave Eastbound
  { axis: 'z', roadCenter: 52, dir: -1, pos: -22 },  // B6 Food Street East Ave Northbound
  { axis: 'z', roadCenter: -52, dir: 1, pos: 18 },   // B4 Market West Ave Southbound
];

export interface StreetVehicleSpec {
  kind: 'sedan' | 'suv' | 'bus';
  paintHex: string;
  isEV: boolean;
  axis: 'x' | 'z';
  dir: 1 | -1;
  roadCenter: number;
  laneOffset: number;
  maxSpeed: number;
  initPos: number;
  length: number;
  width: number;
  height: number;
}

const sedan = (
  paintHex: string,
  isEV: boolean,
  axis: 'x' | 'z',
  dir: 1 | -1,
  roadCenter: number,
  laneOffset: number,
  maxSpeed: number,
  initPos: number,
): StreetVehicleSpec => ({
  kind: 'sedan',
  paintHex,
  isEV,
  axis,
  dir,
  roadCenter,
  laneOffset,
  maxSpeed,
  initPos,
  length: 4.5,
  width: 1.9,
  height: 1.5,
});

const suv = (
  paintHex: string,
  axis: 'x' | 'z',
  dir: 1 | -1,
  roadCenter: number,
  laneOffset: number,
  maxSpeed: number,
  initPos: number,
): StreetVehicleSpec => ({
  kind: 'suv',
  paintHex,
  isEV: false,
  axis,
  dir,
  roadCenter,
  laneOffset,
  maxSpeed,
  initPos,
  length: 4.5,
  width: 1.9,
  height: 1.75,
});

const bus = (
  axis: 'x' | 'z',
  dir: 1 | -1,
  roadCenter: number,
  laneOffset: number,
  maxSpeed: number,
  initPos: number,
): StreetVehicleSpec => ({
  kind: 'bus',
  paintHex: '#45a37e',
  isEV: true,
  axis,
  dir,
  roadCenter,
  laneOffset,
  maxSpeed,
  initPos,
  length: 9.4,
  width: 2.48,
  height: 3.2,
});

/** 15 ordered vehicles cruising along the 2×2 Main Avenue Grid. Index matches wire snapshot `v[i]`. */
export const STREET_VEHICLE_SPECS: readonly StreetVehicleSpec[] = [
  // East–West North Avenue (z = -52)
  sedan('#d45d48', false, 'x', 1, -52, 2.8, 10.5, -125),
  suv('#527c9c', 'x', 1, -52, 2.8, 9.6, 18),
  bus('x', -1, -52, -2.8, 8.2, 95),
  sedan('#e8e4dc', true, 'x', -1, -52, -2.8, 10.8, -32),
  // East–West South Avenue (z = +52)
  suv('#6d8770', 'x', 1, 52, 2.8, 9.4, -85),
  bus('x', 1, 52, 2.8, 8.0, 35),
  sedan('#dfa845', false, 'x', -1, 52, -2.8, 10.6, 110),
  sedan('#425166', true, 'x', -1, 52, -2.8, 10.0, -45),
  // North–South West Avenue (x = -52)
  bus('z', 1, -52, -2.8, 8.0, -115),
  sedan('#ebe5da', false, 'z', 1, -52, -2.8, 10.2, 20),
  suv('#c97059', 'z', -1, -52, 2.8, 9.6, 82),
  // North–South East Avenue (x = +52)
  suv('#3f4c5e', 'z', 1, 52, -2.8, 9.5, -90),
  sedan('#d98448', false, 'z', 1, 52, -2.8, 10.4, 45),
  bus('z', -1, 52, 2.8, 8.0, 60),
  sedan('#7da38a', true, 'z', -1, 52, 2.8, 10.2, -35),
];

/** 18 realistic transit & park/alley stroll routes for ambient passersby. */
export const PASSERBY_ROUTES: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[-144, -60.2], [-60.2, -60.2], [-43.8, -60.2], [43.8, -60.2], [60.2, -60.2], [144, -60.2]],
  [[144, -43.8], [60.2, -43.8], [43.8, -43.8], [-43.8, -43.8], [-60.2, -43.8], [-144, -43.8]],
  [[-144, 43.8], [-60.2, 43.8], [-43.8, 43.8], [43.8, 43.8], [60.2, 43.8], [144, 43.8]],
  [[144, 60.2], [60.2, 60.2], [43.8, 60.2], [-43.8, 60.2], [-60.2, 60.2], [-144, 60.2]],
  [[-60.2, -144], [-60.2, -60.2], [-60.2, -43.8], [-60.2, 43.8], [-60.2, 60.2], [-60.2, 144]],
  [[-43.8, 144], [-43.8, 60.2], [-43.8, 43.8], [-43.8, -43.8], [-43.8, -60.2], [-43.8, -144]],
  [[43.8, -144], [43.8, -60.2], [43.8, -43.8], [43.8, 43.8], [43.8, 60.2], [43.8, 144]],
  [[60.2, 144], [60.2, 60.2], [60.2, 43.8], [60.2, -43.8], [60.2, -60.2], [60.2, -144]],
  [[-144, -43.8], [-60.2, -43.8], [-60.2, 43.8], [-43.8, 43.8], [-43.8, 60.2], [43.8, 60.2], [43.8, 144]],
  [[144, -60.2], [60.2, -60.2], [60.2, -43.8], [43.8, -43.8], [43.8, 43.8], [60.2, 43.8], [60.2, 144]],
  // B9 滨水公园木栈桥与南岸跑道散步线
  [[66, 110], [74, 110], [94, 110], [112, 110], [139.5, 110], [139.5, 139.5], [104, 139.5], [68.5, 139.5], [66, 110]],
  // B9 滨水公园外环线（文体馆前 → 东南边角）
  [[62, 66], [104, 66], [142, 66], [144.5, 104], [144.5, 144.5], [104, 144.5], [64, 144.5], [62, 104], [62, 66]],
  // B7 西南住宅补习巷与西南外边界
  [[-105, 62], [-105, 104], [-105, 144.5], [-145, 144.5], [-145, 104], [-145, 62], [-105, 62]],
  // B8 南部底商夜市与梧桐庭院
  [[-43.8, 113.5], [-10, 113.5], [43.8, 113.5], [43.8, 144.5], [0, 144.5], [-43.8, 144.5], [-43.8, 113.5]],
  // B4 农贸市场烟火巷与西外环
  [[-60.2, 13], [-104, 13], [-145.5, 13], [-145.5, 43.8], [-104, 43.8], [-60.2, 43.8], [-60.2, 13]],
  // B6 火锅美食烟火巷与东外环
  [[60.2, -3], [100, -3], [145.5, -3], [145.5, 42.5], [100, 42.5], [60.2, 42.5], [60.2, -3]],
  // B1 西北办公广场与西北外环
  [[-60.2, -89], [-104, -89], [-145, -89], [-145, -144.5], [-100, -144.5], [-60.2, -144.5], [-60.2, -89]],
  // B3 东北音乐厅文化巷与东北外环
  [[60.2, -88], [118, -88], [118, -144.5], [145.5, -144.5], [145.5, -88], [145.5, -60.2], [60.2, -60.2], [60.2, -88]],
];

export const PASSERBY_EDGE_ROUTE_START = 10;

export const BASKETBALL_COURT_SPOTS: ReadonlyArray<readonly [number, number]> = [
  [-28, -24],
  [-14, -20],
  [-22, -16],
  [-16, -26],
  [-26, -18],
];

export const JOGGER_RING_CW: ReadonlyArray<readonly [number, number]> = [
  [68.5, 68.5],
  [139.5, 68.5],
  [139.5, 139.5],
  [68.5, 139.5],
];

export const JOGGER_RING_CCW: ReadonlyArray<readonly [number, number]> = [
  [139.5, 139.5],
  [68.5, 139.5],
  [68.5, 68.5],
  [139.5, 68.5],
];

export interface StreetCitizenSpec {
  /** Deterministic visual index (0..4 basketball, 10..14 jogger, 20..45 passerby) */
  visualIdx: number;
  role: 'basketball' | 'jogger' | 'passerby';
  shirtHex: string;
  pantsHex: string;
  hairStyle: number;
  propType: 'none' | 'bag' | 'backpack' | 'coffee';
  speed: number;
  alwaysActive: boolean;
  initialActive: boolean;
  /** Route index for passersby, or 0/1 (CW/CCW) for joggers */
  routeIndex: number;
}

const BALLER_VISUALS: ReadonlyArray<readonly [string, string, number]> = [
  ['#d9483b', '#222831', 3],
  ['#3b7ac7', '#1f2630', 4],
  ['#e6b33c', '#262d36', 3],
  ['#3d9968', '#222933', 4],
  ['#edf1f5', '#2b333d', 0],
];

const JOGGER_VISUALS: ReadonlyArray<readonly [string, string, number, boolean, number]> = [
  ['#e65c40', '#232a33', 3, true, 2.75],
  ['#47a387', '#262e38', 0, false, 2.45],
  ['#5490d1', '#232a33', 4, true, 2.6],
  ['#e8b848', '#2a3340', 1, false, 2.25],
  ['#c96b98', '#242c36', 2, true, 2.5],
];

const PASSERBY_VISUALS: ReadonlyArray<
  readonly [string, string, number, 'none' | 'bag' | 'backpack' | 'coffee', number]
> = [
  ['#e05f75', '#2c3540', 0, 'bag', 1.42],
  ['#4f8ec9', '#2b313a', 4, 'coffee', 1.38],
  ['#e6b64c', '#344152', 1, 'bag', 1.32],
  ['#59a377', '#2d3640', 2, 'coffee', 1.4],
  ['#c97b9e', '#323a45', 1, 'bag', 1.35],
  ['#3d6a8a', '#262d36', 3, 'backpack', 1.48],
  ['#e08951', '#2e3845', 5, 'bag', 1.18],
  ['#7f6bb3', '#2d333d', 0, 'coffee', 1.44],
  ['#d9d2c5', '#344152', 1, 'coffee', 1.34],
  ['#61768c', '#2e3540', 0, 'backpack', 1.46],
  ['#cf6a48', '#3c4552', 5, 'bag', 1.16],
  ['#e06e7c', '#2e3845', 1, 'bag', 1.36],
  ['#4b7ca3', '#303945', 4, 'bag', 1.28],
  ['#f0d8a8', '#524943', 2, 'coffee', 1.22],
  ['#58859c', '#303945', 5, 'none', 1.15],
  ['#d98762', '#353e4a', 1, 'bag', 1.3],
  ['#eb9458', '#2a323d', 2, 'coffee', 1.26],
  ['#6db892', '#262e38', 0, 'bag', 1.34],
  ['#d4739a', '#2e3642', 1, 'none', 1.24],
  ['#5a99cf', '#2b333e', 3, 'backpack', 1.38],
  ['#e3c05b', '#333d4a', 4, 'coffee', 1.28],
  ['#907cc4', '#2c3440', 0, 'bag', 1.32],
  ['#e07060', '#2b333f', 2, 'none', 1.22],
  ['#4ca6a8', '#28303b', 5, 'bag', 1.36],
  ['#e8a87c', '#343c48', 1, 'coffee', 1.25],
  ['#7aa6d6', '#2a323e', 4, 'backpack', 1.4],
];

const EDGE_ROUTE_COUNT = PASSERBY_ROUTES.length - PASSERBY_EDGE_ROUTE_START;

/** 36 ambient citizens in deterministic index order matching wire snapshot `c[i]`. */
export const STREET_CITIZEN_SPECS: readonly StreetCitizenSpec[] = [
  ...BALLER_VISUALS.map(([shirtHex, pantsHex, hairStyle], i): StreetCitizenSpec => ({
    visualIdx: i,
    role: 'basketball',
    shirtHex,
    pantsHex,
    hairStyle,
    propType: 'none',
    speed: 2.4 + (i % 3) * 0.25,
    alwaysActive: i < 3,
    initialActive: i < 4,
    routeIndex: i,
  })),
  ...JOGGER_VISUALS.map(([shirtHex, pantsHex, hairStyle, cw, speed], i): StreetCitizenSpec => ({
    visualIdx: 10 + i,
    role: 'jogger',
    shirtHex,
    pantsHex,
    hairStyle,
    propType: 'none',
    speed,
    alwaysActive: i < 2,
    initialActive: i < 3,
    routeIndex: cw ? 0 : 1,
  })),
  ...PASSERBY_VISUALS.map(([shirtHex, pantsHex, hairStyle, propType, speed], i): StreetCitizenSpec => ({
    visualIdx: 20 + i,
    role: 'passerby',
    shirtHex,
    pantsHex,
    hairStyle,
    propType,
    speed,
    alwaysActive: false,
    initialActive: i < 18,
    routeIndex: i < 10 ? i : PASSERBY_EDGE_ROUTE_START + ((i - 10) % EDGE_ROUTE_COUNT),
  })),
];

export interface StreetVehicleSnap {
  /** Position along travel axis (meters) */
  p: number;
  /** Current speed (m/s) */
  s: number;
  /** Monotonic horn counter (incremented on emergency brake / blocked-road honk) */
  h: number;
  /** 1 while actively braking/yielding for a pedestrian */
  y?: 1;
}

export interface StreetCitizenSnap {
  /** Active/visible flag */
  a: 0 | 1;
  x: number;
  z: number;
  /** Facing yaw in radians */
  r: number;
  /** 1 when walking/running, 0 when standing or waiting at red light */
  m: 0 | 1;
  /** 1 when sprinting / hurrying across road */
  f?: 1;
  /** Jump height offset in meters (basketball) */
  j?: number;
}

export interface StreetBallSnap {
  v: 0 | 1;
  x: number;
  y: number;
  z: number;
}

export interface StreetLifeSnapshot {
  /** Server traffic elapsed seconds (authoritative source for traffic light cycle) */
  t: number;
  v: StreetVehicleSnap[];
  c: StreetCitizenSnap[];
  b: StreetBallSnap;
}
