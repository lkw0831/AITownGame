import { DIORAMA_WALKABLE_HALF_M } from './dioramaColliders.js';
import { decodeWalkableBitset } from './dioramaWorld.js';
import type { Building, Point, RelativeRect, TownMap } from './schema.js';

interface WorldRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function resolveRelativeRect(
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

function pointInRect(px: number, py: number, rect: WorldRect): boolean {
  return (
    px >= rect.x &&
    px <= rect.x + rect.w &&
    py >= rect.y &&
    py <= rect.y + rect.h
  );
}

function getBuildingFloorRect(
  building: Building,
  floor: number,
): WorldRect | null {
  const rel = building.floorBounds[String(floor)];
  if (!rel) return null;
  return resolveRelativeRect(building.x, building.y, building.scale, rel);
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

export function findBuildingFloorAtPoint(
  px: number,
  py: number,
  map: TownMap,
): { buildingId: string; floor: number } | null {
  for (let i = map.buildings.length - 1; i >= 0; i--) {
    const b = map.buildings[i];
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

const dioramaGridCache = new WeakMap<TownMap, Uint8Array>();

function getDioramaWalkableGrid(map: TownMap): Uint8Array | null {
  const glb = map.meta.glbScene;
  if (!glb) return null;
  let cached = dioramaGridCache.get(map);
  if (!cached) {
    cached = decodeWalkableBitset(glb.walkableBitsBase64, glb.cols * glb.rows);
    dioramaGridCache.set(map, cached);
  }
  return cached;
}

/**
 * Resolve continuous WASD circle movement against the baked 1.0m diorama walkable bitset
 * with axis-separated wall sliding.
 */
export function resolveCircleMovement(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  radius: number,
  _floor: number,
  map: TownMap,
): Point {
  const walkable = getDioramaWalkableGrid(map);
  const glb = map.meta.glbScene;
  if (!walkable || !glb) {
    return {
      x: Math.max(radius, Math.min(map.meta.canvasWidth - radius, toX)),
      y: Math.max(radius, Math.min(map.meta.canvasHeight - radius, toY)),
    };
  }
  const { cols, rows, bounds, pxPerMeter } = glb;
  const cs = map.meta.navGridSizePx;
  const minPxX = Math.max(radius, (-DIORAMA_WALKABLE_HALF_M - bounds.minX) * pxPerMeter);
  const maxPxX = Math.min(map.meta.canvasWidth - radius, (DIORAMA_WALKABLE_HALF_M - bounds.minX) * pxPerMeter);
  const minPxY = Math.max(radius, (-DIORAMA_WALKABLE_HALF_M - bounds.minZ) * pxPerMeter);
  const maxPxY = Math.min(map.meta.canvasHeight - radius, (DIORAMA_WALKABLE_HALF_M - bounds.minZ) * pxPerMeter);
  const isFree = (px: number, py: number) => {
    const c = Math.floor(px / cs);
    const r = Math.floor(py / cs);
    if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
    return walkable[r * cols + c] === 1;
  };
  const totalDist = Math.hypot(toX - fromX, toY - fromY);
  const subSteps = Math.max(1, Math.ceil(totalDist / Math.max(4, cs * 0.45)));
  let curX = fromX;
  let curY = fromY;
  const stepDx = (toX - fromX) / subSteps;
  const stepDy = (toY - fromY) / subSteps;
  for (let s = 0; s < subSteps; s++) {
    const nx = Math.max(minPxX, Math.min(maxPxX, curX + stepDx));
    const ny = Math.max(minPxY, Math.min(maxPxY, curY + stepDy));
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
