import type { Point } from './schema.js';

/**
 * Exact 3D Orthographic Isometric projection matching our photorealistic Chengdu buildings
 * (`yaw = 36.5°`, `pitch = 21.5°`, `scale = 42.15 px/m`, `vertical = 39.22 px/m`):
 *   +u (Three.js +X) : along street down-right (slope +0.271)
 *   +w (Three.js +Z) : across street down-left (slope -0.495)
 *   +y (Three.js +Y) : vertical height straight up on screen (39.22 px per meter)
 */
export const ISO_GRID = {
  ox: 10400,
  oy: 1100,
  ux: 33.88,
  uy: 9.19,
  wx: -25.07,
  wy: 12.42,
  pxPerMeter: 39.22,
  orthoScalePxPerMeter: 42.15,
  yawDeg: 36.5,
  pitchDeg: 21.5,
} as const;

export const ISO_DET = ISO_GRID.ux * ISO_GRID.wy - ISO_GRID.wx * ISO_GRID.uy;

/** Canonical real-world metric bounds for the 1:1 365m x 360m Chengdu Yulin core neighborhood. */
export const YULIN_GROUND_BOUNDS = {
  uMin: -16,
  uMax: 386,
  wMin: -16,
  wMax: 378,
} as const;

/** Shared single-source-of-truth metric bounds [u0, w0, u1, w1] for raised granite planters in Yulin. */
export const PLANTER_RECTS_METRIC: ReadonlyArray<readonly [number, number, number, number]> = [
  // 玉林七巷健身小广场（成都迪士尼）四角花坛
  [104, 170, 110, 173],
  [134, 170, 140, 173],
  [104, 200, 110, 203],
  [134, 200, 140, 203],
  // 关爱苑老茶馆院坝绿化池
  [54, 168, 62, 171],
  [54, 196, 62, 199],
  // 玉林东路 / 玉林西路沿街绿篱带
  [36, 22, 64, 24],
  [130, 22, 162, 24],
  [230, 22, 266, 24],
  // 玉林中横巷南侧绿化带
  [58, 336, 86, 338],
  [184, 336, 214, 338],
];

export function isoToScreen(u: number, w: number): Point {
  return {
    x: Math.round(ISO_GRID.ox + u * ISO_GRID.ux + w * ISO_GRID.wx),
    y: Math.round(ISO_GRID.oy + u * ISO_GRID.uy + w * ISO_GRID.wy),
  };
}

/** Exact floating-point projection (used when deriving rotated collision polygons without rounding jitter). */
export function isoToScreenExact(u: number, w: number): Point {
  return {
    x: ISO_GRID.ox + u * ISO_GRID.ux + w * ISO_GRID.wx,
    y: ISO_GRID.oy + u * ISO_GRID.uy + w * ISO_GRID.wy,
  };
}

/** Exact inverse of `isoToScreen`: converts 2D world/map `(x, y)` to 3D ground `(u, w)` meters. */
export function screenToIso(x: number, y: number): { u: number; w: number } {
  const dx = x - ISO_GRID.ox;
  const dy = y - ISO_GRID.oy;
  return {
    u: (dx * ISO_GRID.wy - dy * ISO_GRID.wx) / ISO_DET,
    w: (ISO_GRID.ux * dy - ISO_GRID.uy * dx) / ISO_DET,
  };
}

/** Clockwise isometric parallelogram corners [NW, NE, SE, SW] in screen space. */
export function isoRect(u0: number, w0: number, u1: number, w1: number): Point[] {
  return [
    isoToScreen(u0, w0),
    isoToScreen(u1, w0),
    isoToScreen(u1, w1),
    isoToScreen(u0, w1),
  ];
}

/** Rotated isometric footprint rectangle centered at `(u, w)` meters with size `(sizeU, sizeW)` rotated by `rotationDeg`. */
export function isoRotatedRect(
  centerU: number,
  centerW: number,
  sizeU: number,
  sizeW: number,
  rotationDeg: number,
): Point[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hu = sizeU / 2;
  const hw = sizeW / 2;
  const corners: ReadonlyArray<[number, number]> = [
    [-hu, -hw],
    [hu, -hw],
    [hu, hw],
    [-hu, hw],
  ];
  return corners.map(([lu, lw]) => {
    const ru = centerU + lu * cos - lw * sin;
    const rw = centerW + lu * sin + lw * cos;
    return isoToScreenExact(ru, rw);
  });
}

export function polygonBounds(pts: Point[]): { x: number; y: number; w: number; h: number } {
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
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
