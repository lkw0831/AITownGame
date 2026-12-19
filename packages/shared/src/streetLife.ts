/**
 * Shared street-life definitions: traffic signal timing, pedestrian red-light rules,
 * connected main-avenue + outer-ring + 4-underground-garage vehicle paths,
 * 15 moving vehicles (4 EV surface-loop buses + 11 garage-to-garage cars/SUVs),
 * 36 ambient citizens, and the compact wire snapshot broadcast from the server.
 */
import { UNDERGROUND_GARAGES, type UndergroundGarageSpec } from './dioramaColliders.js';

export const STREET_ROAD_CENTERS = [-52, 52] as const;
export const STREET_OUTER_RING_COORD = 156;
export const STREET_LANE_OFFSET = 2.8;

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

/** True when (wx, wz) is inside any of the 4 main avenues (±52) or outer ring boulevard (±156). */
export function isInsideMainRoadway(wx: number, wz: number): boolean {
  for (const rc of STREET_ROAD_CENTERS) {
    if (Math.abs(wx - rc) < 6.0 || Math.abs(wz - rc) < 6.0) return true;
  }
  if (
    Math.abs(Math.abs(wx) - STREET_OUTER_RING_COORD) < 6.0 ||
    Math.abs(Math.abs(wz) - STREET_OUTER_RING_COORD) < 6.0
  ) {
    return true;
  }
  return false;
}

/**
 * Pedestrian traffic-light check shared by server AI Residents and ambient passersby.
 * Returns true ONLY when standing on a signalized main-avenue curb (6.4..8.15m from ±52),
 * heading into that roadway, and the crossing signal is NOT green.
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
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
}

/** Exact bus-stop coordinates aligned with the 4 Glass Bus Shelters (China RHT outer lane). */
export const BUS_STOP_ANCHORS: readonly BusStopAnchor[] = [
  { x: -18, z: -54.8, dirX: -1, dirZ: 0 }, // B2 Mall North Ave Westbound
  { x: 18, z: 54.8, dirX: 1, dirZ: 0 },    // B8 Residential South Ave Eastbound
  { x: 54.8, z: -22, dirX: 0, dirZ: -1 },  // B6 Food Street East Ave Northbound
  { x: -54.8, z: 18, dirX: 0, dirZ: 1 },   // B4 Market West Ave Southbound
];

// =============================================================================
// SMOOTH FILLETED 3D VEHICLE PATHS (SURFACE BUS LOOPS + GARAGE-TO-GARAGE TRIPS)
// =============================================================================

export interface VehiclePathPoint {
  x: number;
  y: number;
  z: number;
  s: number;
}

export interface VehiclePath {
  id: string;
  closed: boolean;
  fromGarageIdx: number; // -1 for continuous surface bus loops
  toGarageIdx: number;   // -1 for continuous surface bus loops
  totalLen: number;
  pts: VehiclePathPoint[];
}

export interface VehiclePathSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  dirX: number;
  dirZ: number;
}

type Waypoint3 = readonly [number, number, number];

function buildSmoothVehiclePath(
  id: string,
  raw: readonly Waypoint3[],
  closed: boolean,
  fromGarageIdx = -1,
  toGarageIdx = -1,
  filletR = 4.6,
): VehiclePath {
  // Deduplicate consecutive near-identical waypoints
  const wps: Waypoint3[] = [];
  for (const p of raw) {
    const prev = wps[wps.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) > 0.25) {
      wps.push(p);
    }
  }
  const n = wps.length;
  const dense: Array<[number, number, number]> = [];
  const pushPt = (x: number, y: number, z: number) => {
    const last = dense[dense.length - 1];
    if (!last || Math.hypot(x - last[0], y - last[1], z - last[2]) > 0.05) {
      dense.push([x, y, z]);
    }
  };

  for (let i = 0; i < n; i++) {
    const isCorner = closed || (i > 0 && i < n - 1);
    if (!isCorner) {
      pushPt(wps[i][0], wps[i][1], wps[i][2]);
      continue;
    }
    const prev = wps[(i - 1 + n) % n];
    const curr = wps[i];
    const next = wps[(i + 1) % n];
    const v1x = curr[0] - prev[0];
    const v1y = curr[1] - prev[1];
    const v1z = curr[2] - prev[2];
    const l1 = Math.hypot(v1x, v1y, v1z);
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const v2z = next[2] - curr[2];
    const l2 = Math.hypot(v2x, v2y, v2z);
    if (l1 < 0.2 || l2 < 0.2) {
      pushPt(curr[0], curr[1], curr[2]);
      continue;
    }
    const dot = (v1x * v2x + v1y * v2y + v1z * v2z) / (l1 * l2);
    // Straight continuation or tiny ramp-crest kink: keep small fillet for smooth pitch transition
    const isPitchKink = Math.abs(v1y) > 0.1 || Math.abs(v2y) > 0.1;
    if (dot > 0.996 && !isPitchKink) {
      pushPt(curr[0], curr[1], curr[2]);
      continue;
    }
    const r = Math.min(isPitchKink ? 2.4 : filletR, l1 * 0.42, l2 * 0.42);
    const ax = curr[0] - (v1x / l1) * r;
    const ay = curr[1] - (v1y / l1) * r;
    const az = curr[2] - (v1z / l1) * r;
    const bx = curr[0] + (v2x / l2) * r;
    const by = curr[1] + (v2y / l2) * r;
    const bz = curr[2] + (v2z / l2) * r;
    const steps = isPitchKink ? 4 : 8;
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const omt = 1 - u;
      // Quadratic Bézier fillet between A -> curr -> B
      pushPt(
        omt * omt * ax + 2 * omt * u * curr[0] + u * u * bx,
        omt * omt * ay + 2 * omt * u * curr[1] + u * u * by,
        omt * omt * az + 2 * omt * u * curr[2] + u * u * bz,
      );
    }
  }
  if (closed && dense.length > 0) {
    dense.push([dense[0][0], dense[0][1], dense[0][2]]);
  }

  const pts: VehiclePathPoint[] = [];
  let accum = 0;
  for (let i = 0; i < dense.length; i++) {
    if (i > 0) {
      accum += Math.hypot(
        dense[i][0] - dense[i - 1][0],
        dense[i][1] - dense[i - 1][1],
        dense[i][2] - dense[i - 1][2],
      );
    }
    pts.push({ x: dense[i][0], y: dense[i][1], z: dense[i][2], s: accum });
  }
  return { id, closed, fromGarageIdx, toGarageIdx, totalLen: accum, pts };
}

export function sampleVehiclePath(path: VehiclePath, sRaw: number): VehiclePathSample {
  const { pts, totalLen, closed } = path;
  let s = sRaw;
  if (closed) {
    s = ((s % totalLen) + totalLen) % totalLen;
  } else {
    s = Math.max(0, Math.min(totalLen, s));
  }
  // Binary search segment containing s
  let lo = 0;
  let hi = pts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid].s <= s) lo = mid;
    else hi = mid - 1;
  }
  const a = pts[lo];
  const b = pts[lo + 1];
  const segLen = Math.max(1e-5, b.s - a.s);
  const t = Math.max(0, Math.min(1, (s - a.s) / segLen));
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  const z = a.z + (b.z - a.z) * t;

  // Smooth tangent over ±1.2m window so yaw/pitch never snaps at vertices
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const horiz = Math.max(1e-5, Math.hypot(dx, dz));
  return {
    x,
    y,
    z,
    yaw: Math.atan2(dx, dz),
    pitch: -Math.atan2(dy, horiz),
    dirX: dx / horiz,
    dirZ: dz / horiz,
  };
}

const ROAD_Y = 0.04;
const GARAGE_FLOOR_Y = -2.45;
const R_OUT = STREET_OUTER_RING_COORD + STREET_LANE_OFFSET; // 158.8 (CCW outer lane)
const R_IN = STREET_OUTER_RING_COORD - STREET_LANE_OFFSET;  // 153.2 (CW inner lane)

/** Right-hand exit lane X and entry lane X inside any UndergroundGarageSpec. */
export function getGarageLaneX(g: UndergroundGarageSpec): { exitX: number; entryX: number } {
  const off = g.width * 0.23;
  return {
    exitX: g.x + g.inDirZ * off,
    entryX: g.x - g.inDirZ * off,
  };
}

function makeGarageTrip(
  id: string,
  fromIdx: number,
  toIdx: number,
  surfacePts: ReadonlyArray<readonly [number, number]>,
): VehiclePath {
  const gFrom = UNDERGROUND_GARAGES[fromIdx];
  const gTo = UNDERGROUND_GARAGES[toIdx];
  const fromLanes = getGarageLaneX(gFrom);
  const toLanes = getGarageLaneX(gTo);

  const deepFromZ = gFrom.curbZ + gFrom.inDirZ * (2.5 + gFrom.rampLen - 0.8);
  const crestFromZ = gFrom.curbZ + gFrom.inDirZ * 2.2;
  const deepToZ = gTo.curbZ + gTo.inDirZ * (2.5 + gTo.rampLen - 0.8);
  const crestToZ = gTo.curbZ + gTo.inDirZ * 2.2;

  const raw: Waypoint3[] = [
    [fromLanes.exitX, GARAGE_FLOOR_Y, deepFromZ],
    [fromLanes.exitX, ROAD_Y, crestFromZ],
    [fromLanes.exitX, ROAD_Y, gFrom.curbZ],
    ...surfacePts.map(([x, z]): Waypoint3 => [x, ROAD_Y, z]),
    [toLanes.entryX, ROAD_Y, gTo.curbZ],
    [toLanes.entryX, ROAD_Y, crestToZ],
    [toLanes.entryX, GARAGE_FLOOR_Y, deepToZ],
  ];
  return buildSmoothVehiclePath(id, raw, false, fromIdx, toIdx, 4.4);
}

/** 4 continuous surface EV bus loops covering all 4 bus shelters + all 4 outer ring sides. */
export const BUS_SURFACE_LOOPS: readonly VehiclePath[] = [
  // Loop 0: Inner Central CCW (B2 Mall -> B4 Market -> B8 Residential -> B6 Food Street)
  buildSmoothVehiclePath(
    'bus_inner_ccw',
    [
      [54.8, ROAD_Y, -54.8],
      [-54.8, ROAD_Y, -54.8],
      [-54.8, ROAD_Y, 54.8],
      [54.8, ROAD_Y, 54.8],
    ],
    true,
  ),
  // Loop 1: West Ring + Inner Express (B2 Mall -> West Ring S -> B8 Residential -> B6 Food Street)
  buildSmoothVehiclePath(
    'bus_west_express',
    [
      [54.8, ROAD_Y, -54.8],
      [-R_OUT, ROAD_Y, -54.8],
      [-R_OUT, ROAD_Y, 54.8],
      [54.8, ROAD_Y, 54.8],
    ],
    true,
  ),
  // Loop 2: South Ring + Inner Express (B4 Market -> South Ring E -> B6 Food Street -> B2 Mall)
  buildSmoothVehiclePath(
    'bus_south_express',
    [
      [-54.8, ROAD_Y, -54.8],
      [-54.8, ROAD_Y, R_OUT],
      [54.8, ROAD_Y, R_OUT],
      [54.8, ROAD_Y, -54.8],
    ],
    true,
  ),
  // Loop 3: North/East Outer Ring Express (North Ring W -> B4 Market -> B8 Residential -> East Ring N)
  buildSmoothVehiclePath(
    'bus_ne_express',
    [
      [R_OUT, ROAD_Y, -R_OUT],
      [-54.8, ROAD_Y, -R_OUT],
      [-54.8, ROAD_Y, 54.8],
      [R_OUT, ROAD_Y, 54.8],
    ],
    true,
  ),
];

/**
 * 12 Garage-to-Garage city trips (3 outgoing per garage: 0=B1, 1=B3, 2=B7, 3=B8).
 * Together they cover every main avenue and outer ring boulevard in both directions.
 */
export const GARAGE_TRIPS: readonly VehiclePath[] = [
  // From 0: B1 (-78, roadZ=-52, exit South)
  makeGarageTrip('b1_to_b8', 0, 3, [
    [-80.2, -49.2],
    [49.2, -49.2],
    [49.2, 49.2],
    [-4.2, 49.2],
  ]),
  makeGarageTrip('b1_to_b7', 0, 2, [
    [-80.2, -54.8],
    [-R_OUT, -54.8],
    [-R_OUT, R_OUT],
    [-101.9, R_OUT],
  ]),
  makeGarageTrip('b1_to_b3', 0, 1, [
    [-80.2, -49.2],
    [R_OUT, -49.2],
    [R_OUT, -R_OUT],
    [125.8, -R_OUT],
  ]),

  // From 1: B3 (128, roadZ=-156, exit North)
  makeGarageTrip('b3_to_b1', 1, 0, [
    [130.2, -R_OUT],
    [-54.8, -R_OUT],
    [-54.8, -54.8],
    [-75.8, -54.8],
  ]),
  makeGarageTrip('b3_to_b8', 1, 3, [
    [130.2, -R_OUT],
    [-R_OUT, -R_OUT],
    [-R_OUT, 54.8],
    [-4.2, 54.8],
  ]),
  makeGarageTrip('b3_to_b7', 1, 2, [
    [130.2, -R_IN],
    [R_IN, -R_IN],
    [R_IN, R_IN],
    [-101.9, R_IN],
  ]),

  // From 2: B7 (-104, roadZ=+156, exit South)
  makeGarageTrip('b7_to_b3', 2, 1, [
    [-106.1, R_OUT],
    [R_OUT, R_OUT],
    [R_OUT, -R_OUT],
    [125.8, -R_OUT],
  ]),
  makeGarageTrip('b7_to_b1', 2, 0, [
    [-106.1, R_IN],
    [-R_IN, R_IN],
    [-R_IN, -49.2],
    [-75.8, -49.2],
  ]),
  makeGarageTrip('b7_to_b8', 2, 3, [
    [-106.1, R_OUT],
    [54.8, R_OUT],
    [54.8, 49.2],
    [-4.2, 49.2],
  ]),

  // From 3: B8 (-2, roadZ=+52, exit North)
  makeGarageTrip('b8_to_b1', 3, 0, [
    [0.2, 54.8],
    [54.8, 54.8],
    [54.8, -54.8],
    [-75.8, -54.8],
  ]),
  makeGarageTrip('b8_to_b3', 3, 1, [
    [0.2, 49.2],
    [-49.2, 49.2],
    [-49.2, -R_IN],
    [125.8, -R_IN],
  ]),
  makeGarageTrip('b8_to_b7', 3, 2, [
    [0.2, 49.2],
    [-54.8, 49.2],
    [-54.8, R_IN],
    [-101.9, R_IN],
  ]),
];

export interface StreetVehicleSpec {
  kind: 'sedan' | 'suv' | 'bus';
  paintHex: string;
  isEV: boolean;
  maxSpeed: number;
  length: number;
  width: number;
  height: number;
  /** Initial path index (in BUS_SURFACE_LOOPS for buses, GARAGE_TRIPS for cars/SUVs) */
  initPathIndex: number;
  /** Initial progress along that path (0..1) so city starts full of lively traffic */
  initProgress: number;
}

const sedan = (
  paintHex: string,
  isEV: boolean,
  maxSpeed: number,
  initPathIndex: number,
  initProgress: number,
): StreetVehicleSpec => ({
  kind: 'sedan',
  paintHex,
  isEV,
  maxSpeed,
  length: 4.5,
  width: 1.9,
  height: 1.5,
  initPathIndex,
  initProgress,
});

const suv = (
  paintHex: string,
  maxSpeed: number,
  initPathIndex: number,
  initProgress: number,
): StreetVehicleSpec => ({
  kind: 'suv',
  paintHex,
  isEV: false,
  maxSpeed,
  length: 4.5,
  width: 1.9,
  height: 1.75,
  initPathIndex,
  initProgress,
});

const bus = (
  maxSpeed: number,
  initPathIndex: number,
  initProgress: number,
): StreetVehicleSpec => ({
  kind: 'bus',
  paintHex: '#45a37e',
  isEV: true,
  maxSpeed,
  length: 9.4,
  width: 2.48,
  height: 3.2,
  initPathIndex,
  initProgress,
});

/** 15 ordered vehicles (4 EV surface-loop buses + 11 garage-to-garage cars/SUVs). Index matches wire snapshot `v[i]`. */
export const STREET_VEHICLE_SPECS: readonly StreetVehicleSpec[] = [
  sedan('#d45d48', false, 10.5, 0, 0.22),
  suv('#527c9c', 9.6, 1, 0.45),
  bus(8.2, 0, 0.12),
  sedan('#e8e4dc', true, 10.8, 2, 0.65),
  suv('#6d8770', 9.4, 3, 0.3),
  bus(8.0, 1, 0.52),
  sedan('#dfa845', false, 10.6, 4, 0.72),
  sedan('#425166', true, 10.0, 5, 0.2),
  bus(8.0, 2, 0.38),
  sedan('#ebe5da', false, 10.2, 6, 0.55),
  suv('#c97059', 9.6, 7, 0.34),
  suv('#3f4c5e', 9.5, 8, 0.68),
  sedan('#d98448', false, 10.4, 9, 0.25),
  bus(8.0, 3, 0.78),
  sedan('#7da38a', true, 10.2, 10, 0.58),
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
  // B7 西南住宅补习巷与拾光音乐小院门前慢行线（避开 B7 地下车库下沉坡道）
  [[-105, 62], [-105, 104], [-105, 132], [-145, 144.5], [-145, 104], [-145, 62], [-105, 62]],
  // B7/B8 拾光音乐小院跨街引流线（连接南巷住区、西经大道与小院东门）
  [[-43.8, 113.5], [-60.2, 113.5], [-60.2, 60.2], [-105, 60.2], [-105, 123.5], [-105, 132], [-121, 144.5], [-145, 144.5], [-145, 60.2], [-60.2, 60.2]],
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
  /** Deterministic visual index (0..4 basketball, 10..14 jogger, 20..45 passerby, 50..55 audience) */
  visualIdx: number;
  role: 'basketball' | 'jogger' | 'passerby' | 'audience';
  shirtHex: string;
  pantsHex: string;
  hairStyle: number;
  propType: 'none' | 'bag' | 'backpack' | 'coffee';
  speed: number;
  alwaysActive: boolean;
  initialActive: boolean;
  /** Route index for passersby, 0/1 (CW/CCW) for joggers, or initial spot index for audience */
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

const AUDIENCE_VISUALS: ReadonlyArray<
  readonly [string, string, number, 'none' | 'bag' | 'backpack' | 'coffee', number]
> = [
  ['#e59866', '#2c3540', 1, 'coffee', 1.28],
  ['#5d9cec', '#2b333e', 3, 'none', 1.32],
  ['#d97a98', '#333b48', 0, 'bag', 1.24],
  ['#68b88e', '#262e38', 4, 'coffee', 1.3],
  ['#e2c15a', '#353e4a', 2, 'bag', 1.26],
  ['#947ed1', '#2c3440', 1, 'none', 1.34],
];

const EDGE_ROUTE_COUNT = PASSERBY_ROUTES.length - PASSERBY_EDGE_ROUTE_START;

/** 42 ambient citizens in deterministic index order matching wire snapshot `c[i]`. */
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
  ...AUDIENCE_VISUALS.map(([shirtHex, pantsHex, hairStyle, propType, speed], i): StreetCitizenSpec => ({
    visualIdx: 50 + i,
    role: 'audience',
    shirtHex,
    pantsHex,
    hairStyle,
    propType,
    speed,
    alwaysActive: i < 4,
    initialActive: i < 5,
    routeIndex: i,
  })),
];

export interface StreetVehicleSnap {
  /** World X (m, 0.01m precision) */
  x: number;
  /** World Y (m, 0.01m precision; dips underground on garage ramps) */
  y: number;
  /** World Z (m, 0.01m precision) */
  z: number;
  /** Heading yaw in radians */
  r: number;
  /** Ramp pitch in radians (omitted when ~0 on flat road) */
  p?: number;
  /** Current forward speed (m/s) */
  s: number;
  /** 1 while visible on road/ramp, 0 while parked underground between trips */
  v: 0 | 1;
  /** Monotonic horn counter (incremented on emergency brake / blocked-road honk) */
  h: number;
  /** 1 while actively braking/yielding for a pedestrian */
  b?: 1;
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
  /** 1 while standing at Starlight Music Courtyard listening/swaying to live music */
  w?: 1;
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
