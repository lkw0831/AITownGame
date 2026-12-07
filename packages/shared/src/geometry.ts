import {
  PLANTER_RECTS_METRIC,
  isoRect,
  isoRotatedRect,
  screenToIso,
} from './iso.js';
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

/**
 * Single source of truth for ALL solid collision polygons on `floor`:
 * explicit `map.collisionPolygons` + 1F raised granite planters + every collidable prop's rotated footprint.
 */
export function getEffectiveCollisionPolygons(map: TownMap, floor: number): Point[][] {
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
  }
  for (const prop of map.props) {
    if (prop.floor !== floor) continue;
    const poly = getPropCollisionPolygon(prop);
    if (poly) result.push(poly);
  }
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
  const totalDist = Math.hypot(toX - fromX, toY - fromY);
  const maxStep = Math.max(4, radius * 0.5);
  const subSteps = Math.max(1, Math.ceil(totalDist / maxStep));
  const polys = getEffectiveCollisionPolygons(map, floor);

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
      for (const pts of polys) {
        if (pts.length < 3) continue;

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
