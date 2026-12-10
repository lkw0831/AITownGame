import {
  COMPOUND_ENCLOSURES_METRIC,
  PARKED_CARS_METRIC,
  PLANTER_RECTS_METRIC,
  getCompoundWallSegments,
  isoRect,
  isoRotatedRect,
  screenToIso,
} from './iso.js';
import { decodeWalkableBitset } from './glbWorld.js';
import type {
  Building,
  Point,
  Prop,
  PropPreset,
  RelativeRect,
  TownMap,
} from './schema.js';

/**
 * Default real-world metric ground footprint `[uMeters, wMeters]` per PropPreset.
 * `null` means non-collidable (rooftop props, shrubs already inside collidable planters, tiny floor items).
 */
export const PROP_FOOTPRINT_METERS: Record<PropPreset, readonly [number, number] | null> = {
  // Trees: trunk + granite tree pit base (never blocks walking under high canopy!)
  plane_tree: [1.5, 1.5],
  ginkgo_tree: [1.4, 1.4],
  ficus_tree: [1.7, 1.7],
  crape_myrtle: [1.3, 1.3],
  bamboo_clump: [1.4, 1.2],
  // Shrubs live inside collidable raised granite planters
  shrub_boxwood: null,
  shrub_photinia: null,
  shrub_bougainvillea: null,
  shrub_fern: null,
  // Shared bikes & scooters
  bike_qingju: [1.1, 0.55],
  bike_meituan: [1.1, 0.55],
  bike_hellobike: [1.1, 0.55],
  delivery_scooter: [1.6, 0.75],
  // Street furniture & stalls
  bus_stop: [3.2, 1.15],
  parcel_locker: [2.1, 0.85],
  snack_cart: [2.0, 1.15],
  tea_stall: [2.6, 1.55],
  ice_jelly_tricycle: [1.7, 0.95],
  mahjong_table: [1.9, 1.7],
  bamboo_chair: [0.6, 0.6],
  sun_umbrella: [0.5, 0.5],
  bench: [1.75, 0.72],
  stone_table: [1.35, 1.35],
  dance_speaker: [0.55, 0.55],
  fitness_walker: [1.85, 0.95],
  trash_bin: [0.95, 0.55],
  utility_box: [1.05, 0.7],
  fire_hydrant: [0.45, 0.45],
  vending_machine: [1.15, 0.8],
  police_car: [4.3, 1.75],
  bulletin_board: [1.7, 0.5],
  street_lamp: [0.4, 0.4],
  // Rooftop items sit high above ground — never block street walking
  rooftop_water_tank: null,
  rooftop_solar: null,
  rooftop_veg_garden: null,
  rooftop_ac_units: null,
  custom: [1.2, 1.2],
};

/**
 * Auto-derive a prop's rotated isometric ground collision polygon from its metric footprint and `rotationDeg`.
 * Returns `null` for non-collidable props (rooftop clutter, planter shrubs).
 */
export function getPropCollisionPolygon(prop: Prop): Point[] | null {
  const base = prop.footprintMeters
    ? ([prop.footprintMeters.u, prop.footprintMeters.w] as const)
    : PROP_FOOTPRINT_METERS[prop.preset];
  if (!base) return null;
  const center = screenToIso(prop.x, prop.y);
  // Slight anchor shift back onto visual base center so front edge aligns with feet
  return isoRotatedRect(
    center.u,
    center.w - base[1] * 0.15,
    base[0] * prop.scale,
    base[1] * prop.scale,
    prop.rotationDeg ?? 0,
  );
}

export interface YulinTreeSpot {
  u: number;
  w: number;
  scale: number;
  variant: 0 | 1 | 2;
  pit: boolean;
}

const streetTreeCache = new WeakMap<TownMap, YulinTreeSpot[]>();

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic single-source-of-truth street & courtyard tree positions shared by
 * 3D GPU-instanced tree rendering (`streetscape3d.ts`) and 1F trunk collision (`getEffectiveCollisionPolygons`).
 */
export function computeYulinStreetTrees(map: TownMap): YulinTreeSpot[] {
  const cached = streetTreeCache.get(map);
  if (cached) return cached;

  type RectM = { u0: number; w0: number; u1: number; w1: number };
  const blocked: RectM[] = [];

  for (const b of map.buildings) {
    if (!b.basePolygon || b.basePolygon.length < 3) continue;
    let u0 = Infinity;
    let u1 = -Infinity;
    let w0 = Infinity;
    let w1 = -Infinity;
    for (const pt of b.basePolygon) {
      const iso = screenToIso(pt.x, pt.y);
      if (iso.u < u0) u0 = iso.u;
      if (iso.u > u1) u1 = iso.u;
      if (iso.w < w0) w0 = iso.w;
      if (iso.w > w1) w1 = iso.w;
    }
    blocked.push({ u0: u0 - 2.6, w0: w0 - 2.4, u1: u1 + 2.6, w1: w1 + 3.2 });
  }

  for (const z of map.zones) {
    if (!z.polygon || z.polygon.length < 3) continue;
    if (
      z.kind !== 'road' &&
      z.kind !== 'lane' &&
      z.kind !== 'school_track' &&
      z.kind !== 'basketball_court' &&
      z.kind !== 'fitness_square'
    ) {
      continue;
    }
    let u0 = Infinity;
    let u1 = -Infinity;
    let w0 = Infinity;
    let w1 = -Infinity;
    for (const pt of z.polygon) {
      const iso = screenToIso(pt.x, pt.y);
      if (iso.u < u0) u0 = iso.u;
      if (iso.u > u1) u1 = iso.u;
      if (iso.w < w0) w0 = iso.w;
      if (iso.w > w1) w1 = iso.w;
    }
    const pad = z.kind === 'road' || z.kind === 'lane' ? 0.5 : 1.0;
    blocked.push({ u0: u0 - pad, w0: w0 - pad, u1: u1 + pad, w1: w1 + pad });
  }

  // Keep trees clear of compound walls, compound entrance gates, planters, and outdoor props/landmarks
  for (const c of COMPOUND_ENCLOSURES_METRIC) {
    for (const seg of getCompoundWallSegments(c)) {
      blocked.push({
        u0: Math.min(seg.x0, seg.x1) - 1.2,
        w0: Math.min(seg.z0, seg.z1) - 1.2,
        u1: Math.max(seg.x0, seg.x1) + 1.2,
        w1: Math.max(seg.z0, seg.z1) + 1.2,
      });
    }
    const cu = (c.u0 + c.u1) / 2;
    const cw = (c.w0 + c.w1) / 2;
    const gPos =
      c.gateSide === 'n' ? [cu, c.w0] : c.gateSide === 's' ? [cu, c.w1] : c.gateSide === 'w' ? [c.u0, cw] : [c.u1, cw];
    blocked.push({ u0: gPos[0] - 4.5, w0: gPos[1] - 4.5, u1: gPos[0] + 4.5, w1: gPos[1] + 4.5 });
  }
  for (const [u0, w0, u1, w1] of PLANTER_RECTS_METRIC) {
    blocked.push({ u0: u0 - 1.0, w0: w0 - 1.0, u1: u1 + 1.0, w1: w1 + 1.0 });
  }
  for (const p of map.props) {
    if (p.floor !== 1 || p.preset.startsWith('shrub_') || p.preset.startsWith('rooftop_')) continue;
    const iso = screenToIso(p.x, p.y);
    blocked.push({ u0: iso.u - 2.2, w0: iso.w - 2.2, u1: iso.u + 2.2, w1: iso.w + 2.2 });
  }
  for (const lm of map.landmarks) {
    if (lm.floor !== 1 || lm.buildingId) continue;
    const iso = screenToIso(lm.x, lm.y);
    blocked.push({ u0: iso.u - 2.2, w0: iso.w - 2.2, u1: iso.u + 2.2, w1: iso.w + 2.2 });
  }

  const isBlocked = (u: number, w: number) => {
    for (const r of blocked) {
      if (u >= r.u0 && u <= r.u1 && w >= r.w0 && w <= r.w1) return true;
    }
    return false;
  };

  const rand = mulberry32(202604);
  const treeSpots: YulinTreeSpot[] = [];
  const tryAddTree = (u: number, w: number, scale: number, variant: 0 | 1 | 2, pit = true) => {
    if (isBlocked(u, w)) return;
    for (const prev of treeSpots) {
      if (Math.hypot(prev.u - u, prev.w - w) < 7.2) return;
    }
    treeSpots.push({ u, w, scale, variant, pit });
  };

  for (let u = 4; u <= 362; u += 12.5) {
    tryAddTree(u, 8.2, 0.95 + rand() * 0.22, rand() > 0.72 ? 2 : 0, true);
    tryAddTree(u + 5, 21.8, 0.9 + rand() * 0.24, rand() > 0.75 ? 2 : 0, true);
    tryAddTree(u + 2, 338.2, 0.92 + rand() * 0.22, rand() > 0.5 ? 1 : 0, true);
    tryAddTree(u, 352.0, 0.96 + rand() * 0.24, 1, true);
  }
  for (let w = 26; w <= 334; w += 13) {
    tryAddTree(6.2, w, 0.95 + rand() * 0.22, 0, true);
    tryAddTree(19.8, w + 4, 0.88 + rand() * 0.2, rand() > 0.7 ? 2 : 0, true);
    tryAddTree(342.2, w, 0.88 + rand() * 0.22, rand() > 0.6 ? 1 : 0, true);
    tryAddTree(355.8, w + 4, 0.95 + rand() * 0.24, 1, true);
  }
  for (let w = 34; w <= 328; w += 16) {
    tryAddTree(92.4, w, 0.84 + rand() * 0.2, 1, true);
    tryAddTree(101.6, w + 8, 0.82 + rand() * 0.2, 0, true);
    tryAddTree(190.4, w, 0.85 + rand() * 0.2, 1, true);
    tryAddTree(270.4, w + 6, 0.84 + rand() * 0.22, rand() > 0.55 ? 2 : 0, true);
    tryAddTree(279.6, w, 0.82 + rand() * 0.2, 0, true);
  }
  for (let u = 28; u <= 336; u += 18) {
    tryAddTree(u, 134.4, 0.82 + rand() * 0.18, 1, true);
    tryAddTree(u + 7, 143.6, 0.8 + rand() * 0.2, 0, true);
    tryAddTree(u + 3, 244.4, 0.84 + rand() * 0.2, 1, true);
    tryAddTree(u + 10, 253.6, 0.82 + rand() * 0.18, 0, true);
  }
  const courtyardGroves: ReadonlyArray<[number, number, number]> = [
    [44, 172, 1.15], [52, 180, 1.1], [84, 174, 1.05], [84, 206, 1.1], [44, 210, 1.05],
    [104, 165, 1.05], [148, 165, 1.05], [104, 212, 1.05], [148, 212, 1.05],
    [208, 176, 1.0], [236, 178, 1.05], [262, 178, 1.0], [220, 214, 0.95], [252, 214, 1.0],
    [290, 184, 1.05], [314, 184, 1.0], [334, 188, 0.95],
    [40, 282, 1.0], [72, 282, 1.05], [186, 62, 1.0], [186, 108, 1.0],
    [44, 46, 0.9], [76, 46, 0.95], [220, 48, 0.95], [254, 48, 0.95], [304, 50, 0.95],
  ];
  for (const [u, w, sc] of courtyardGroves) {
    tryAddTree(u, w, sc, 1, false);
  }

  streetTreeCache.set(map, treeSpots);
  return treeSpots;
}

const effectivePolysCache = new WeakMap<TownMap, Map<number, Point[][]>>();

interface IndexedPoly {
  pts: Point[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const COLLISION_GRID_CELL = 512;
const collisionGridCache = new WeakMap<TownMap, Map<number, Map<number, IndexedPoly[]>>>();

function gridCellKey(cx: number, cy: number): number {
  return ((cx + 4096) << 14) | (cy + 4096);
}

function getCollisionSpatialGrid(map: TownMap, floor: number): Map<number, IndexedPoly[]> {
  let byFloor = collisionGridCache.get(map);
  if (!byFloor) {
    byFloor = new Map();
    collisionGridCache.set(map, byFloor);
  }
  const cached = byFloor.get(floor);
  if (cached) return cached;

  const grid = new Map<number, IndexedPoly[]>();
  const polys = getEffectiveCollisionPolygons(map, floor);
  for (const pts of polys) {
    if (pts.length < 3) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const entry: IndexedPoly = { pts, minX, minY, maxX, maxY };
    const c0 = Math.floor(minX / COLLISION_GRID_CELL);
    const c1 = Math.floor(maxX / COLLISION_GRID_CELL);
    const r0 = Math.floor(minY / COLLISION_GRID_CELL);
    const r1 = Math.floor(maxY / COLLISION_GRID_CELL);
    for (let cy = r0; cy <= r1; cy++) {
      for (let cx = c0; cx <= c1; cx++) {
        const k = gridCellKey(cx, cy);
        let bucket = grid.get(k);
        if (!bucket) {
          bucket = [];
          grid.set(k, bucket);
        }
        bucket.push(entry);
      }
    }
  }
  byFloor.set(floor, grid);
  return grid;
}

/**
 * Single source of truth for ALL solid collision polygons on `floor` (cached per map & floor):
 * explicit `map.collisionPolygons` (buildings) + 1F planters + compound walls (with open gates)
 * + parked roadside cars + street tree trunks + every collidable prop's rotated footprint.
 */
export function getEffectiveCollisionPolygons(map: TownMap, floor: number): Point[][] {
  let byFloor = effectivePolysCache.get(map);
  if (!byFloor) {
    byFloor = new Map();
    effectivePolysCache.set(map, byFloor);
  }
  const cached = byFloor.get(floor);
  if (cached) return cached;

  const result: Point[][] = [];
  for (const poly of map.collisionPolygons) {
    if (poly.floor === floor && poly.points.length >= 3) {
      result.push(poly.points);
    }
  }
  if (floor === 1) {
    for (const [u0, w0, u1, w1] of PLANTER_RECTS_METRIC) {
      result.push(isoRect(u0, w0, u1, w1));
    }
    const halfWall = 0.24;
    for (const c of COMPOUND_ENCLOSURES_METRIC) {
      for (const seg of getCompoundWallSegments(c)) {
        const isEw = Math.abs(seg.x1 - seg.x0) >= Math.abs(seg.z1 - seg.z0);
        result.push(
          isoRect(
            Math.min(seg.x0, seg.x1) - (isEw ? 0 : halfWall),
            Math.min(seg.z0, seg.z1) - (isEw ? halfWall : 0),
            Math.max(seg.x0, seg.x1) + (isEw ? 0 : halfWall),
            Math.max(seg.z0, seg.z1) + (isEw ? halfWall : 0),
          ),
        );
      }
    }
    for (const car of PARKED_CARS_METRIC) {
      const deg = (car.rotY * 180) / Math.PI;
      result.push(isoRotatedRect(car.u, car.w, 4.3, 1.85, deg));
    }
    for (const tree of computeYulinStreetTrees(map)) {
      const r = 0.38;
      result.push(isoRect(tree.u - r, tree.w - r, tree.u + r, tree.w + r));
    }
  }
  for (const prop of map.props) {
    if (prop.floor !== floor) continue;
    const poly = getPropCollisionPolygon(prop);
    if (poly) result.push(poly);
  }
  byFloor.set(floor, result);
  return result;
}

export interface WorldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoundingBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Bottom-center anchor bounds for buildings and props. */
export function getBottomCenterBounds(
  x: number,
  y: number,
  width: number,
  height: number,
  scale: number,
): BoundingBox {
  const halfW = (width * scale) / 2;
  const scaledH = height * scale;
  return {
    left: x - halfW,
    right: x + halfW,
    top: y - scaledH,
    bottom: y,
  };
}

export function getBuildingBounds(b: Building): BoundingBox {
  return getBottomCenterBounds(b.x, b.y, b.width, b.height, b.scale);
}

export function getPropBounds(p: Prop): BoundingBox {
  return getBottomCenterBounds(p.x, p.y, p.width, p.height, p.scale);
}

export function getOcclusionBaselineY(entity: {
  y: number;
  occlusionBaselineOffsetY: number;
}): number {
  return entity.y + entity.occlusionBaselineOffsetY;
}

/**
 * Exact isometric front-facing wall-ground seam Y(refX) along a building's
 * visible V-shaped base perimeter (SW -> SE -> NE) from `basePolygon = [NW, NE, SE, SW]`.
 * Guarantees exact depth occlusion on BOTH the sloped front wall (+0.258) and
 * sloped right wall (-0.470), falling back to horizontal baseline when no polygon exists.
 */
export function getBuildingOcclusionYAtX(building: Building, refX: number): number {
  const poly = building.basePolygon;
  if (!poly || poly.length < 4) {
    return getOcclusionBaselineY(building);
  }
  const ne = poly[1];
  const se = poly[2];
  const sw = poly[3];
  const bias = -2;
  if (refX <= sw.x) return sw.y + bias;
  if (refX <= se.x) {
    const t = (refX - sw.x) / Math.max(1e-6, se.x - sw.x);
    return sw.y + t * (se.y - sw.y) + bias;
  }
  if (refX <= ne.x) {
    const t = (refX - se.x) / Math.max(1e-6, ne.x - se.x);
    return se.y + t * (ne.y - se.y) + bias;
  }
  return ne.y + bias;
}

export function resolveRelativeRect(
  anchorX: number,
  anchorY: number,
  scale: number,
  rect: RelativeRect,
): WorldRect {
  return {
    x: anchorX + rect.offsetX * scale,
    y: anchorY + rect.offsetY * scale,
    w: rect.w * scale,
    h: rect.h * scale,
  };
}

export function pointInRect(px: number, py: number, rect: WorldRect): boolean {
  return (
    px >= rect.x &&
    px <= rect.x + rect.w &&
    py >= rect.y &&
    py <= rect.y + rect.h
  );
}

export function getBuildingFloorRect(
  building: Building,
  floor: number,
): WorldRect | null {
  const rel = building.floorBounds[String(floor)];
  if (!rel) return null;
  return resolveRelativeRect(building.x, building.y, building.scale, rel);
}

export interface BuildingGlbSpec {
  realHeightM: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Exact real-world heights (calibrated to 1.74m human) and measured normalized GLB bounds. */
export const BUILDING_GLB_SPECS: Record<Building['preset'], BuildingGlbSpec> = {
  apt_old_3: { realHeightM: 19.0, nx: 0.70, ny: 1.001, nz: 0.525 },
  apt_guihua: { realHeightM: 19.0, nx: 0.706, ny: 1.001, nz: 0.559 },
  apt_wenxin: { realHeightM: 19.5, nx: 0.75, ny: 1.00, nz: 0.56 },
  apt_highrise: { realHeightM: 27.5, nx: 0.61, ny: 1.00, nz: 0.61 },
  yulin_tavern: { realHeightM: 4.8, nx: 0.91, ny: 0.65, nz: 1.00 },
  hotpot_restaurant: { realHeightM: 8.6, nx: 1.00, ny: 0.733, nz: 0.692 },
  mall_complex: { realHeightM: 15.2, nx: 0.70, ny: 0.810, nz: 1.002 },
  yulin_market: { realHeightM: 7.4, nx: 0.74, ny: 0.47, nz: 1.00 },
  office_tower: { realHeightM: 24.5, nx: 0.75, ny: 0.99, nz: 0.62 },
  police_station: { realHeightM: 12.8, nx: 0.84, ny: 1.00, nz: 0.64 },
  hospital: { realHeightM: 8.8, nx: 1.00, ny: 0.56, nz: 0.69 },
  bank: { realHeightM: 8.6, nx: 0.72, ny: 0.74, nz: 1.00 },
  yulin_school: { realHeightM: 14.0, nx: 1.00, ny: 0.52, nz: 0.51 },
  yulin_scenery_shops: { realHeightM: 8.4, nx: 0.61, ny: 0.71, nz: 1.00 },
};

/**
 * Single source of truth for rendered 3D GLB building footprint [ru0..ru1, rw0..rw1]
 * so visual geometry, collision walls, and ground AO shadow match 1:1 with zero air-walls or clipping.
 */
export function computeRenderedBuildingFootprint(
  u0: number,
  w0: number,
  u1: number,
  w1: number,
  preset: Building['preset'],
): { ru0: number; rw0: number; ru1: number; rw1: number; visU: number; visW: number; sx: number; sy: number; sz: number } {
  const spec = BUILDING_GLB_SPECS[preset] ?? BUILDING_GLB_SPECS.apt_old_3;
  const su = Math.max(4, u1 - u0);
  const sw = Math.max(4, w1 - w0);
  const cu = (u0 + u1) / 2;
  const cw = (w0 + w1) / 2;
  const sy = spec.realHeightM / spec.ny;
  // Modular PBR buildings match their exact architectural footprint without AI-GLB aspect clamping
  if (preset === 'yulin_school') {
    return {
      ru0: u0,
      rw0: w0,
      ru1: u1,
      rw1: w1,
      visU: su,
      visW: sw,
      sx: su / spec.nx,
      sy,
      sz: sw / spec.nz,
    };
  }
  const sx = Math.max(sy * 0.78, Math.min(sy * 1.28, su / spec.nx));
  const sz = Math.max(sy * 0.78, Math.min(sy * 1.28, sw / spec.nz));
  const visU = sx * spec.nx;
  const visW = sz * spec.nz;
  return {
    ru0: cu - visU / 2,
    rw0: cw - visW / 2,
    ru1: cu + visU / 2,
    rw1: cw + visW / 2,
    visU,
    visW,
    sx,
    sy,
    sz,
  };
}

export function isPointInCutaway(
  px: number,
  py: number,
  floor: number,
  building: Building,
): boolean {
  if (!building.hasInteriorCutaway) return false;
  if (floor >= 2) {
    const floorRect = getBuildingFloorRect(building, floor);
    if (floorRect && pointInRect(px, py, floorRect)) return true;
  }
  if (building.basePolygon && building.basePolygon.length >= 3) {
    return pointInPolygon(px, py, building.basePolygon);
  }
  const trigger = resolveRelativeRect(
    building.x,
    building.y,
    building.scale,
    building.cutawayTriggerRect,
  );
  return pointInRect(px, py, trigger);
}

/**
 * Determine if a screen/world click hits a building's 2F (or 1F) interior area.
 * Checks higher floors first so clicking visible 2F in dollhouse cutaway routes to 2F.
 */
export function findBuildingFloorAtPoint(
  px: number,
  py: number,
  map: TownMap,
  onlyCutawayBuildingIds?: Set<string>,
): { buildingId: string; floor: number } | null {
  for (let i = map.buildings.length - 1; i >= 0; i--) {
    const b = map.buildings[i];
    if (onlyCutawayBuildingIds && !onlyCutawayBuildingIds.has(b.id)) continue;
    const sortedFloors = [...b.floors].sort((a, c) => c - a);
    for (const fl of sortedFloors) {
      if (fl === 1 && b.basePolygon && b.basePolygon.length >= 3) {
        if (pointInPolygon(px, py, b.basePolygon)) {
          return { buildingId: b.id, floor: 1 };
        }
        continue;
      }
      const rect = getBuildingFloorRect(b, fl);
      if (rect && pointInRect(px, py, rect)) {
        return { buildingId: b.id, floor: fl };
      }
    }
  }
  return null;
}

export function pointInPolygon(px: number, py: number, points: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): Point {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-8) return { x: ax, y: ay };
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return { x: ax + t * abx, y: ay + t * aby };
}

export function circleIntersectsPolygon(
  cx: number,
  cy: number,
  radius: number,
  points: Point[],
): boolean {
  if (points.length < 3) return false;
  if (pointInPolygon(cx, cy, points)) return true;
  const rSq = radius * radius;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const cp = closestPointOnSegment(
      cx,
      cy,
      points[j].x,
      points[j].y,
      points[i].x,
      points[i].y,
    );
    const dx = cx - cp.x;
    const dy = cy - cp.y;
    if (dx * dx + dy * dy < rSq) return true;
  }
  return false;
}

/**
 * Fast exact geometric clearance check along segment `a -> b` against the cached spatial collision grid.
 * Prevents A* line-of-sight smoothing or start/goal snapping from ever cutting across thin walls or corners.
 */
export function isSegmentClearOfCollisions(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  floor: number,
  map: TownMap,
): boolean {
  const spatialGrid = getCollisionSpatialGrid(map, floor);
  const dist = Math.hypot(bx - ax, by - ay);
  const stepSize = Math.max(4, radius * 0.55);
  const steps = Math.max(1, Math.ceil(dist / stepSize));
  const pad = radius + 1;
  const tested = new Set<IndexedPoly>();

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    tested.clear();
    const c0 = Math.floor((px - pad) / COLLISION_GRID_CELL);
    const c1 = Math.floor((px + pad) / COLLISION_GRID_CELL);
    const r0 = Math.floor((py - pad) / COLLISION_GRID_CELL);
    const r1 = Math.floor((py + pad) / COLLISION_GRID_CELL);
    for (let gy = r0; gy <= r1; gy++) {
      for (let gx = c0; gx <= c1; gx++) {
        const bucket = spatialGrid.get(gridCellKey(gx, gy));
        if (!bucket) continue;
        for (const entry of bucket) {
          if (tested.has(entry)) continue;
          tested.add(entry);
          if (
            px + pad < entry.minX ||
            px - pad > entry.maxX ||
            py + pad < entry.minY ||
            py - pad > entry.maxY
          ) {
            continue;
          }
          if (circleIntersectsPolygon(px, py, radius, entry.pts)) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

const glbGridCache = new WeakMap<TownMap, Uint8Array>();

function getGlbWalkableGrid(map: TownMap): Uint8Array | null {
  const glb = map.meta.glbScene;
  if (!glb) return null;
  let cached = glbGridCache.get(map);
  if (!cached) {
    cached = decodeWalkableBitset(glb.walkableBitsBase64, glb.cols * glb.rows);
    glbGridCache.set(map, cached);
  }
  return cached;
}

/**
 * Resolve continuous WASD circle movement against floor bounds and collision polygons
 * with smooth wall sliding.
 */
export function resolveCircleMovement(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  radius: number,
  floor: number,
  map: TownMap,
): Point {
  const glbWalkable = getGlbWalkableGrid(map);
  if (glbWalkable && map.meta.glbScene) {
    const { cols, rows } = map.meta.glbScene;
    const cs = map.meta.navGridSizePx;
    const isFree = (px: number, py: number) => {
      const c = Math.floor(px / cs);
      const r = Math.floor(py / cs);
      if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
      return glbWalkable[r * cols + c] === 1;
    };
    const totalDist = Math.hypot(toX - fromX, toY - fromY);
    const subSteps = Math.max(1, Math.ceil(totalDist / Math.max(4, cs * 0.45)));
    let curX = fromX;
    let curY = fromY;
    const stepDx = (toX - fromX) / subSteps;
    const stepDy = (toY - fromY) / subSteps;
    for (let s = 0; s < subSteps; s++) {
      const nx = Math.max(radius, Math.min(map.meta.canvasWidth - radius, curX + stepDx));
      const ny = Math.max(radius, Math.min(map.meta.canvasHeight - radius, curY + stepDy));
      if (isFree(nx, ny)) {
        curX = nx;
        curY = ny;
      } else if (isFree(nx, curY)) {
        curX = nx;
      } else if (isFree(curX, ny)) {
        curY = ny;
      }
    }
    return { x: curX, y: curY };
  }

  const totalDist = Math.hypot(toX - fromX, toY - fromY);
  const maxStep = Math.max(4, radius * 0.5);
  const subSteps = Math.max(1, Math.ceil(totalDist / maxStep));
  const spatialGrid = getCollisionSpatialGrid(map, floor);
  const tested = new Set<IndexedPoly>();

  // On floor >= 2, stay inside the building's floor bounds so avatar cannot walk into mid-air.
  let activeFloorRect: WorldRect | null = null;
  if (floor >= 2) {
    for (const b of map.buildings) {
      const r = getBuildingFloorRect(b, floor);
      if (r && pointInRect(fromX, fromY, r)) {
        activeFloorRect = r;
        break;
      }
    }
  }

  let curX = fromX;
  let curY = fromY;
  const stepDx = (toX - fromX) / subSteps;
  const stepDy = (toY - fromY) / subSteps;

  for (let s = 0; s < subSteps; s++) {
    let x = Math.max(radius, Math.min(map.meta.canvasWidth - radius, curX + stepDx));
    let y = Math.max(radius, Math.min(map.meta.canvasHeight - radius, curY + stepDy));

    if (activeFloorRect) {
      x = Math.max(
        activeFloorRect.x + radius,
        Math.min(activeFloorRect.x + activeFloorRect.w - radius, x),
      );
      y = Math.max(
        activeFloorRect.y + radius,
        Math.min(activeFloorRect.y + activeFloorRect.h - radius, y),
      );
    }

    for (let iter = 0; iter < 4; iter++) {
      let pushed = false;
      tested.clear();
      const pad = radius + 2;
      const c0 = Math.floor((x - pad) / COLLISION_GRID_CELL);
      const c1 = Math.floor((x + pad) / COLLISION_GRID_CELL);
      const r0 = Math.floor((y - pad) / COLLISION_GRID_CELL);
      const r1 = Math.floor((y + pad) / COLLISION_GRID_CELL);
      for (let gy = r0; gy <= r1; gy++) {
        for (let gx = c0; gx <= c1; gx++) {
          const bucket = spatialGrid.get(gridCellKey(gx, gy));
          if (!bucket) continue;
          for (const entry of bucket) {
            if (tested.has(entry)) continue;
            tested.add(entry);
            if (
              x + pad < entry.minX ||
              x - pad > entry.maxX ||
              y + pad < entry.minY ||
              y - pad > entry.maxY
            ) {
              continue;
            }
            const pts = entry.pts;
            let bestDistSq = Infinity;
            let bestCp: Point = pts[0];
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
              const cp = closestPointOnSegment(x, y, pts[j].x, pts[j].y, pts[i].x, pts[i].y);
              const dx = x - cp.x;
              const dy = y - cp.y;
              const dSq = dx * dx + dy * dy;
              if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestCp = cp;
              }
            }

            const inside = pointInPolygon(x, y, pts);
            if (inside) {
              const dx = bestCp.x - x;
              const dy = bestCp.y - y;
              const dist = Math.hypot(dx, dy);
              if (dist > 1e-6) {
                const push = dist + radius + 0.5;
                x += (dx / dist) * push;
                y += (dy / dist) * push;
              } else {
                x = curX;
                y = curY;
              }
              pushed = true;
            } else if (bestDistSq < radius * radius) {
              const dist = Math.sqrt(bestDistSq);
              const overlap = radius - dist + 0.25;
              if (dist > 1e-6) {
                x += ((x - bestCp.x) / dist) * overlap;
                y += ((y - bestCp.y) / dist) * overlap;
              } else {
                x = curX;
                y = curY;
              }
              pushed = true;
            }
          }
        }
      }
      if (!pushed) break;
    }

    curX = Math.max(radius, Math.min(map.meta.canvasWidth - radius, x));
    curY = Math.max(radius, Math.min(map.meta.canvasHeight - radius, y));
  }

  return { x: curX, y: curY };
}

/**
 * Translate a building and all entities bound to it via buildingId.
 */
export function translateBuildingWithDependents(
  map: TownMap,
  buildingId: string,
  dx: number,
  dy: number,
): TownMap {
  if (dx === 0 && dy === 0) return map;
  return {
    ...map,
    buildings: map.buildings.map((b) =>
      b.id === buildingId
        ? {
            ...b,
            x: b.x + dx,
            y: b.y + dy,
            basePolygon: b.basePolygon?.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
          }
        : b,
    ),
    props: map.props.map((p) =>
      p.buildingId === buildingId ? { ...p, x: p.x + dx, y: p.y + dy } : p,
    ),
    collisionPolygons: map.collisionPolygons.map((c) =>
      c.buildingId === buildingId
        ? { ...c, points: c.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })) }
        : c,
    ),
    landmarks: map.landmarks.map((l) =>
      l.buildingId === buildingId ? { ...l, x: l.x + dx, y: l.y + dy } : l,
    ),
    portals: map.portals.map((pt) =>
      pt.buildingId === buildingId ? { ...pt, x: pt.x + dx, y: pt.y + dy } : pt,
    ),
  };
}
