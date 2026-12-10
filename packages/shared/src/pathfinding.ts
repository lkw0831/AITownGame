import {
  circleIntersectsPolygon,
  getBuildingFloorRect,
  getEffectiveCollisionPolygons,
  isSegmentClearOfCollisions,
  pointInRect,
} from './geometry.js';
import { decodeWalkableBitset } from './glbWorld.js';
import type { Point, Portal, TownMap } from './schema.js';

export type RouteStep =
  | { type: 'walk'; floor: number; waypoints: Point[] }
  | {
      type: 'portal';
      fromPortalId: string;
      toPortalId: string;
      toFloor: number;
      toX: number;
      toY: number;
    };

export interface FloorPathResult {
  waypoints: Point[];
  snapped: boolean;
}

class MinHeap {
  private data: Array<{ idx: number; f: number }> = [];

  get size(): number {
    return this.data.length;
  }

  push(item: { idx: number; f: number }): void {
    this.data.push(item);
    let i = this.data.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.data[parent].f <= this.data[i].f) break;
      [this.data[parent], this.data[i]] = [this.data[i], this.data[parent]];
      i = parent;
    }
  }

  pop(): { idx: number; f: number } | undefined {
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length > 0 && last) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        let smallest = i;
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        if (l < n && this.data[l].f < this.data[smallest].f) smallest = l;
        if (r < n && this.data[r].f < this.data[smallest].f) smallest = r;
        if (smallest === i) break;
        [this.data[smallest], this.data[i]] = [this.data[i], this.data[smallest]];
        i = smallest;
      }
    }
    return top;
  }
}

const DIRS: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

export class FloorNavGrid {
  readonly floor: number;
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  private walkable: Uint8Array;
  private mapRef: TownMap;
  private avatarRadiusPx: number;
  private isGlbScene = false;

  constructor(floor: number, map: TownMap) {
    this.floor = floor;
    this.mapRef = map;
    this.avatarRadiusPx = map.meta.avatarRadiusPx;
    this.cellSize = map.meta.navGridSizePx;
    this.width = map.meta.canvasWidth;
    this.height = map.meta.canvasHeight;
    this.cols = Math.ceil(this.width / this.cellSize);
    this.rows = Math.ceil(this.height / this.cellSize);
    this.walkable = new Uint8Array(this.cols * this.rows);
    this.rebuild(map);
  }

  rebuild(map: TownMap): void {
    this.mapRef = map;
    this.avatarRadiusPx = map.meta.avatarRadiusPx;
    // Fast path for Scene GLB Worlds: directly load the offline-baked 0.5m collision bitset.
    const glb = map.meta.glbScene;
    this.isGlbScene = Boolean(glb);
    if (glb) {
      if (this.floor === 1 && glb.cols === this.cols && glb.rows === this.rows) {
        const bits = decodeWalkableBitset(glb.walkableBitsBase64, this.cols * this.rows);
        this.walkable.set(bits);
      } else {
        this.walkable.fill(0);
      }
      return;
    }

    const radius = map.meta.avatarRadiusPx;
    const cs = this.cellSize;
    // Inflate by half a cell so thin 0.48m diagonal walls never leak gaps between 32px cell centers
    const rasterRadius = radius + cs * 0.48;

    if (this.floor === 1) {
      this.walkable.fill(1);
    } else {
      this.walkable.fill(0);
      for (const b of map.buildings) {
        const rect = getBuildingFloorRect(b, this.floor);
        if (!rect) continue;
        const pad = Math.min(radius * 0.5, rect.w * 0.2, rect.h * 0.2);
        const minC = Math.max(0, Math.floor((rect.x + pad) / cs));
        const maxC = Math.min(this.cols - 1, Math.floor((rect.x + rect.w - pad) / cs));
        const minR = Math.max(0, Math.floor((rect.y + pad) / cs));
        const maxR = Math.min(this.rows - 1, Math.floor((rect.y + rect.h - pad) / cs));
        for (let r = minR; r <= maxR; r++) {
          const cy = (r + 0.5) * cs;
          for (let c = minC; c <= maxC; c++) {
            const cx = (c + 0.5) * cs;
            if (pointInRect(cx, cy, rect)) {
              this.walkable[r * this.cols + c] = 1;
            }
          }
        }
      }
    }

    const effectivePolys = getEffectiveCollisionPolygons(map, this.floor);
    for (const pts of effectivePolys) {
      if (pts.length < 3) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const pt of pts) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
      const minC = Math.max(0, Math.floor((minX - rasterRadius) / cs));
      const maxC = Math.min(this.cols - 1, Math.floor((maxX + rasterRadius) / cs));
      const minR = Math.max(0, Math.floor((minY - rasterRadius) / cs));
      const maxR = Math.min(this.rows - 1, Math.floor((maxY + rasterRadius) / cs));
      for (let r = minR; r <= maxR; r++) {
        const cy = (r + 0.5) * cs;
        for (let c = minC; c <= maxC; c++) {
          if (this.walkable[r * this.cols + c] === 0) continue;
          const cx = (c + 0.5) * cs;
          if (circleIntersectsPolygon(cx, cy, rasterRadius, pts)) {
            this.walkable[r * this.cols + c] = 0;
          }
        }
      }
    }
  }

  worldToCell(x: number, y: number): { c: number; r: number } {
    return {
      c: Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cellSize))),
      r: Math.max(0, Math.min(this.rows - 1, Math.floor(y / this.cellSize))),
    };
  }

  cellToWorld(c: number, r: number): Point {
    return {
      x: (c + 0.5) * this.cellSize,
      y: (r + 0.5) * this.cellSize,
    };
  }

  isCellWalkable(c: number, r: number): boolean {
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return false;
    return this.walkable[r * this.cols + c] === 1;
  }

  findNearestWalkableCell(
    x: number,
    y: number,
    maxRadiusPx = 160,
    preferSameSide = false,
  ): { c: number; r: number; snapped: boolean } | null {
    const start = this.worldToCell(x, y);
    if (this.isCellWalkable(start.c, start.r)) {
      return { ...start, snapped: false };
    }
    const maxRing = Math.ceil(maxRadiusPx / this.cellSize);
    const maxDistSq = maxRadiusPx * maxRadiusPx;
    let fallbackC = -1;
    let fallbackR = -1;
    let fallbackDistSq = Infinity;

    for (let ring = 1; ring <= maxRing; ring++) {
      let bestC = -1;
      let bestR = -1;
      let bestDistSq = Infinity;
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.abs(dr) !== ring && Math.abs(dc) !== ring) continue;
          const nc = start.c + dc;
          const nr = start.r + dr;
          if (!this.isCellWalkable(nc, nr)) continue;
          const w = this.cellToWorld(nc, nr);
          const dSq = (w.x - x) * (w.x - x) + (w.y - y) * (w.y - y);
          if (dSq > maxDistSq) continue;
          if (dSq < fallbackDistSq) {
            fallbackC = nc;
            fallbackR = nr;
            fallbackDistSq = dSq;
          }
          // When snapping a point standing beside a thin wall, never snap across the wall to the opposite side!
          if (
            preferSameSide &&
            !this.isGlbScene &&
            !isSegmentClearOfCollisions(x, y, w.x, w.y, Math.max(4, this.avatarRadiusPx * 0.5), this.floor, this.mapRef)
          ) {
            continue;
          }
          if (dSq < bestDistSq) {
            bestC = nc;
            bestR = nr;
            bestDistSq = dSq;
          }
        }
      }
      if (bestC !== -1) return { c: bestC, r: bestR, snapped: true };
    }
    if (fallbackC !== -1) return { c: fallbackC, r: fallbackR, snapped: true };
    return null;
  }

  hasLineOfSight(a: Point, b: Point): boolean {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / (this.cellSize * 0.25)));
    let prevC = -1;
    let prevR = -1;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      const cell = this.worldToCell(px, py);
      if (!this.isCellWalkable(cell.c, cell.r)) return false;
      // Reject diagonal corner-cutting between two blocked orthogonal neighbor cells
      if (prevC !== -1 && cell.c !== prevC && cell.r !== prevR) {
        if (!this.isCellWalkable(cell.c, prevR) || !this.isCellWalkable(prevC, cell.r)) {
          return false;
        }
      }
      prevC = cell.c;
      prevR = cell.r;
    }
    if (!this.isGlbScene) {
      return isSegmentClearOfCollisions(
        a.x,
        a.y,
        b.x,
        b.y,
        this.avatarRadiusPx + 2,
        this.floor,
        this.mapRef,
      );
    }
    return true;
  }

  findPath(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    maxSnapPx = 160,
  ): FloorPathResult | null {
    const s = this.findNearestWalkableCell(startX, startY, Math.max(64, maxSnapPx), true);
    const g = this.findNearestWalkableCell(endX, endY, maxSnapPx, true);
    if (!s || !g) return null;

    const finalTarget: Point =
      g.snapped ||
      (!this.isGlbScene &&
        !isSegmentClearOfCollisions(
          this.cellToWorld(g.c, g.r).x,
          this.cellToWorld(g.c, g.r).y,
          endX,
          endY,
          this.avatarRadiusPx,
          this.floor,
          this.mapRef,
        ))
        ? this.cellToWorld(g.c, g.r)
        : { x: endX, y: endY };

    if (s.c === g.c && s.r === g.r) {
      return { waypoints: [finalTarget], snapped: g.snapped };
    }

    const total = this.cols * this.rows;
    const gScore = new Float32Array(total).fill(Infinity);
    const cameFrom = new Int32Array(total).fill(-1);
    const closed = new Uint8Array(total);
    const open = new MinHeap();

    const startIdx = s.r * this.cols + s.c;
    const goalIdx = g.r * this.cols + g.c;
    // Mildly weighted A* (1.15x) keeps 1:1 365m x 360m diagonal routing under ~15ms with virtually identical path length.
    const heuristicWeight = 1.15;
    gScore[startIdx] = 0;
    open.push({ idx: startIdx, f: octile(s.c, s.r, g.c, g.r) * heuristicWeight });

    let found = false;
    while (open.size > 0) {
      const current = open.pop()!;
      if (current.idx === goalIdx) {
        found = true;
        break;
      }
      if (closed[current.idx]) continue;
      closed[current.idx] = 1;

      const cr = Math.floor(current.idx / this.cols);
      const cc = current.idx - cr * this.cols;
      const curG = gScore[current.idx];

      for (const [dc, dr, cost] of DIRS) {
        const nc = cc + dc;
        const nr = cr + dr;
        if (!this.isCellWalkable(nc, nr)) continue;
        // Prevent diagonal corner cutting through solid walls.
        if (dc !== 0 && dr !== 0) {
          if (!this.isCellWalkable(cc + dc, cr) || !this.isCellWalkable(cc, cr + dr)) {
            continue;
          }
        }
        const nIdx = nr * this.cols + nc;
        if (closed[nIdx]) continue;
        const tentative = curG + cost;
        if (tentative < gScore[nIdx]) {
          gScore[nIdx] = tentative;
          cameFrom[nIdx] = current.idx;
          open.push({ idx: nIdx, f: tentative + octile(nc, nr, g.c, g.r) * heuristicWeight });
        }
      }
    }

    if (!found) return null;

    const raw: Point[] = [];
    let cur = goalIdx;
    while (cur !== -1) {
      const r = Math.floor(cur / this.cols);
      const c = cur - r * this.cols;
      raw.push(this.cellToWorld(c, r));
      if (cur === startIdx) break;
      cur = cameFrom[cur];
    }
    raw.reverse();
    raw[0] = { x: startX, y: startY };
    raw[raw.length - 1] = finalTarget;

    const smoothed = this.smoothPath(raw);
    // Drop the starting point so waypoints contain destinations to walk to.
    const waypoints = smoothed.length > 1 ? smoothed.slice(1) : [finalTarget];
    return { waypoints, snapped: g.snapped };
  }

  private smoothPath(points: Point[]): Point[] {
    if (points.length <= 2) return points;
    const out: Point[] = [points[0]];
    let anchorIdx = 0;
    while (anchorIdx < points.length - 1) {
      let furthest = anchorIdx + 1;
      for (let probe = points.length - 1; probe > anchorIdx + 1; probe--) {
        if (this.hasLineOfSight(points[anchorIdx], points[probe])) {
          furthest = probe;
          break;
        }
      }
      out.push(points[furthest]);
      anchorIdx = furthest;
    }
    return out;
  }
}

function octile(c1: number, r1: number, c2: number, r2: number): number {
  const dx = Math.abs(c1 - c2);
  const dy = Math.abs(r1 - r2);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}

export class MultiFloorNavigator {
  private grids = new Map<number, FloorNavGrid>();
  private map: TownMap;

  constructor(map: TownMap) {
    this.map = map;
    this.rebuildAll(map);
  }

  rebuildAll(map: TownMap): void {
    this.map = map;
    this.grids.clear();
    const floors = new Set<number>([1]);
    for (const b of map.buildings) {
      for (const fl of b.floors) floors.add(fl);
    }
    for (const fl of floors) {
      this.grids.set(fl, new FloorNavGrid(fl, map));
    }
  }

  rebuildFloor(floor: number, map: TownMap): void {
    this.map = map;
    const existing = this.grids.get(floor);
    if (existing && existing.cellSize === map.meta.navGridSizePx) {
      existing.rebuild(map);
    } else {
      this.grids.set(floor, new FloorNavGrid(floor, map));
    }
  }

  getGrid(floor: number): FloorNavGrid | undefined {
    return this.grids.get(floor);
  }

  /**
   * Plan a same-floor or cross-floor route via paired Portals.
   */
  planRoute(
    start: { x: number; y: number; floor: number },
    target: { x: number; y: number; floor: number },
    maxSnapPx = 160,
  ): RouteStep[] | null {
    // 1. Direct same-floor attempt first.
    if (start.floor === target.floor) {
      const grid = this.grids.get(start.floor);
      const direct = grid?.findPath(start.x, start.y, target.x, target.y, maxSnapPx);
      if (direct) {
        return [{ type: 'walk', floor: start.floor, waypoints: direct.waypoints }];
      }
    }

    // 2. BFS over portals (supports 1F->2F, 2F->1F, and 2F(A)->1F->2F(B)).
    const portalById = new Map<string, Portal>();
    for (const p of this.map.portals) portalById.set(p.id, p);

    interface SearchState {
      x: number;
      y: number;
      floor: number;
      steps: RouteStep[];
      usedPortals: Set<string>;
    }

    const queue: SearchState[] = [
      { x: start.x, y: start.y, floor: start.floor, steps: [], usedPortals: new Set() },
    ];

    let bestSteps: RouteStep[] | null = null;
    let bestCost = Infinity;

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.usedPortals.size >= 4) continue;
      const curGrid = this.grids.get(cur.floor);
      if (!curGrid) continue;

      for (const portal of this.map.portals) {
        if (portal.floor !== cur.floor || cur.usedPortals.has(portal.id)) continue;
        const destPortal = portalById.get(portal.targetPortalId);
        if (!destPortal) continue;

        const legToPortal = curGrid.findPath(cur.x, cur.y, portal.x, portal.y, 96);
        if (!legToPortal) continue;

        const nextSteps: RouteStep[] = [
          ...cur.steps,
          { type: 'walk', floor: cur.floor, waypoints: legToPortal.waypoints },
          {
            type: 'portal',
            fromPortalId: portal.id,
            toPortalId: destPortal.id,
            toFloor: destPortal.floor,
            toX: destPortal.x,
            toY: destPortal.y,
          },
        ];

        const nextUsed = new Set(cur.usedPortals);
        nextUsed.add(portal.id);
        nextUsed.add(destPortal.id);

        if (destPortal.floor === target.floor) {
          const destGrid = this.grids.get(target.floor);
          const finalLeg = destGrid?.findPath(
            destPortal.x,
            destPortal.y,
            target.x,
            target.y,
            maxSnapPx,
          );
          if (finalLeg) {
            const candidate: RouteStep[] = [
              ...nextSteps,
              { type: 'walk', floor: target.floor, waypoints: finalLeg.waypoints },
            ];
            const cost = estimateRouteLength(candidate);
            if (cost < bestCost) {
              bestCost = cost;
              bestSteps = candidate;
            }
            continue;
          }
        }

        if (nextUsed.size < 4) {
          queue.push({
            x: destPortal.x,
            y: destPortal.y,
            floor: destPortal.floor,
            steps: nextSteps,
            usedPortals: nextUsed,
          });
        }
      }
    }

    return bestSteps;
  }
}

function estimateRouteLength(steps: RouteStep[]): number {
  let len = 0;
  for (const s of steps) {
    if (s.type === 'portal') {
      len += 40;
      continue;
    }
    for (let i = 1; i < s.waypoints.length; i++) {
      len += Math.hypot(
        s.waypoints[i].x - s.waypoints[i - 1].x,
        s.waypoints[i].y - s.waypoints[i - 1].y,
      );
    }
  }
  return len;
}
