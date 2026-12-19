import * as THREE from 'three';
import { DIORAMA_COLLIDERS } from '@aitown/shared';

/** 盒体 12 条棱（底面 0-3、顶面 4-7） */
const BOX_EDGES: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const GROUND_Y = 0.16;

/**
 * 静态碰撞盒调试线框（单个 LineSegments）：挡路盒红、示意盒黄、门洞走廊绿。
 * 行驶车辆随行盒的线框在 `dioramaVehiclesAndPeople.ts` 里跟随更新。
 * URL 带 `?colliders` 时由舞台挂载。
 */
export function buildStaticColliderDebug(): THREE.LineSegments {
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  const seg = (a: [number, number, number], b: [number, number, number]) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
  };

  for (const c of DIORAMA_COLLIDERS) {
    if (c.solid === false && c.kind !== 'doorway') continue;
    color.set(c.kind === 'doorway' ? '#35e06a' : c.blocking ? '#ff4d4d' : '#ffd23f');
    const top = GROUND_Y + c.h;
    const cos = Math.cos(c.rotY);
    const sin = Math.sin(c.rotY);
    const toWorld = (lx: number, lz: number, y: number): [number, number, number] => [
      c.x + lx * cos + lz * sin,
      y,
      c.z - lx * sin + lz * cos,
    ];

    if (c.round) {
      const N = 20;
      const r = c.w / 2;
      for (let i = 0; i < N; i++) {
        const a0 = (i / N) * Math.PI * 2;
        const a1 = ((i + 1) / N) * Math.PI * 2;
        const p0 = toWorld(Math.cos(a0) * r, Math.sin(a0) * r, GROUND_Y);
        const p1 = toWorld(Math.cos(a1) * r, Math.sin(a1) * r, GROUND_Y);
        const q0 = toWorld(Math.cos(a0) * r, Math.sin(a0) * r, top);
        const q1 = toWorld(Math.cos(a1) * r, Math.sin(a1) * r, top);
        seg(p0, p1);
        seg(q0, q1);
        if (i % 5 === 0) seg(p0, q0);
      }
      continue;
    }

    const hw = c.w / 2;
    const hd = c.d / 2;
    const corners: Array<[number, number, number]> = [];
    for (const y of [GROUND_Y, top]) {
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        corners.push(toWorld(sx * hw, sz * hd, y));
      }
    }
    for (const [a, b] of BOX_EDGES) seg(corners[a], corners[b]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mat = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true });
  const lines = new THREE.LineSegments(geo, mat);
  lines.name = 'ColliderDebug';
  lines.renderOrder = 999;
  return lines;
}
