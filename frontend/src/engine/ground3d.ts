import * as THREE from 'three';
import {
  PLANTER_RECTS_METRIC,
  screenToIso,
  type TownMap,
} from '@aitown/shared';

const U_MIN = -24;
const U_MAX = 96;
const W_MIN = -8;
const W_MAX = 110;
const SPAN_U = U_MAX - U_MIN; // 120m
const SPAN_W = W_MAX - W_MIN; // 118m
const TEX_SIZE = 2048; // ~17 px/m crisp anisotropic ground plane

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

function uToPx(u: number): number {
  return ((u - U_MIN) / SPAN_U) * TEX_SIZE;
}

function wToPx(w: number): number {
  return ((w - W_MIN) / SPAN_W) * TEX_SIZE;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function addNoise(ctx: CanvasRenderingContext2D, size: number, count: number, seed: number, alpha = 0.05): void {
  const rand = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.fillRect(rand() * size, rand() * size, 1.5, 1.5);
  }
}

function makeConcreteTile(): HTMLCanvasElement {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#c8c3b8';
  ctx.fillRect(0, 0, size, size);
  addNoise(ctx, size, 1600, 202, 0.055);
  const rand = mulberry32(209);
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = rand() > 0.45 ? 'rgba(64, 58, 48, 0.06)' : 'rgba(244, 238, 226, 0.045)';
    ctx.beginPath();
    ctx.arc(rand() * size, rand() * size, 16 + rand() * 34, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(136, 132, 124, 0.25)';
  ctx.fillRect(66, 130, 58, 58);
  ctx.strokeStyle = 'rgba(58, 54, 48, 0.22)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < size; i += 64) {
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(size, i + 0.5);
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, size);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(48, 44, 38, 0.24)';
  ctx.lineWidth = 0.9;
  for (let k = 0; k < 4; k++) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (rand() - 0.4) * 18;
      cy += (rand() - 0.4) * 16;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }
  return c;
}

function makeBrickSidewalkTile(): HTMLCanvasElement {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#a39a8f';
  ctx.fillRect(0, 0, size, size);
  const rand = mulberry32(417);
  const bw = 32;
  const bh = 16;
  const palette = ['#bfb6ac', '#b8aea4', '#c7bcb0', '#b1a79d', '#c3b4a7', '#bbb0a5'];
  for (let row = 0; row < size / bh; row++) {
    const off = (row % 2) * (bw / 2);
    for (let col = -1; col <= size / bw; col++) {
      const bx = col * bw + off;
      const by = row * bh;
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
      ctx.fillRect(bx + 1, by + 1, bw - 2, bh - 2);
      ctx.fillStyle = 'rgba(255, 250, 240, 0.08)';
      ctx.fillRect(bx + 1, by + 1, bw - 2, 2);
      if (rand() < 0.16) {
        ctx.fillStyle = 'rgba(66, 54, 42, 0.12)';
        ctx.fillRect(bx + 1, by + 1, bw - 2, bh - 2);
      }
    }
  }
  addNoise(ctx, size, 1200, 419, 0.045);
  return c;
}

function makeStoneSlabTile(tint: string): HTMLCanvasElement {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#c8c1b4';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(58, 52, 44, 0.18)';
  ctx.lineWidth = 1;
  const step = 32;
  for (let y = 0; y < size; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(size, y + 0.5);
    ctx.stroke();
    const shift = ((y / step) % 2) * (step / 2);
    for (let x = shift; x < size; x += step) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, y);
      ctx.lineTo(x + 0.5, y + step);
      ctx.stroke();
    }
  }
  addNoise(ctx, size, 1200, 101, 0.045);
  return c;
}

function makeAsphaltTile(): HTMLCanvasElement {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#363b42';
  ctx.fillRect(0, 0, size, size);
  addNoise(ctx, size, 2400, 303, 0.06);
  const rand = mulberry32(309);
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(20, 23, 28, 0.12)' : 'rgba(92, 98, 108, 0.08)';
    ctx.beginPath();
    ctx.arc(rand() * size, rand() * size, 14 + rand() * 32, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

/**
 * Build the true 3D multi-material Chengdu Yulin ground plane + 3D raised granite slabs,
 * flowerbed planters, road curbs, and tree pits in real-world meters `(X=u, Y=height, Z=w)`.
 */
export function buildChengduGround3D(map: TownMap, maxAnisotropy = 8): THREE.Group {
  const group = new THREE.Group();
  group.name = 'chengdu_ground_3d';

  const [canvas, ctx] = makeCanvas(TEX_SIZE, TEX_SIZE);
  const concretePat = ctx.createPattern(makeConcreteTile(), 'repeat')!;
  const brickPat = ctx.createPattern(makeBrickSidewalkTile(), 'repeat')!;
  const plazaPat = ctx.createPattern(makeStoneSlabTile('rgba(232, 224, 208, 0.24)'), 'repeat')!;
  const asphaltPat = ctx.createPattern(makeAsphaltTile(), 'repeat')!;

  const pxPerU = TEX_SIZE / SPAN_U;
  const pxPerW = TEX_SIZE / SPAN_W;

  const fillMetricRect = (
    u0: number,
    w0: number,
    u1: number,
    w1: number,
    style: string | CanvasPattern,
    patScale = 1,
  ) => {
    const x = uToPx(u0);
    const y = wToPx(w0);
    const w = (u1 - u0) * pxPerU;
    const h = (w1 - w0) * pxPerW;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (patScale !== 1 && typeof style !== 'string') {
      ctx.scale(patScale, patScale);
      ctx.fillStyle = style;
      ctx.fillRect(x / patScale, y / patScale, w / patScale, h / patScale);
    } else {
      ctx.fillStyle = style;
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  };

  // 1. Base poured concrete
  fillMetricRect(U_MIN, W_MIN, U_MAX, W_MAX, concretePat, 0.55);

  // 2. Interlocking sidewalk brick bands (`荷兰砖人行道`)
  const sidewalkBands: ReadonlyArray<[number, number]> = [
    [17.6, 22.0],
    [30.5, 35.5],
    [66.5, 69.0],
    [75.0, 81.0],
  ];
  for (const [sw0, sw1] of sidewalkBands) {
    fillMetricRect(U_MIN, sw0, U_MAX, sw1, brickPat, 0.38);
  }

  // 3. Chengdu yellow tactile blind paving (`黄色盲道`)
  const tactileStrips: ReadonlyArray<[number, number]> = [
    [20.75, 21.15],
    [31.15, 31.55],
    [67.85, 68.2],
    [75.55, 75.9],
  ];
  for (const [tw0, tw1] of tactileStrips) {
    fillMetricRect(U_MIN + 2, tw0, U_MAX - 2, tw1, 'rgba(216, 174, 54, 0.78)');
    ctx.strokeStyle = 'rgba(138, 102, 22, 0.45)';
    ctx.lineWidth = 1;
    for (let u = U_MIN + 2; u < U_MAX - 2; u += 0.6) {
      const px = uToPx(u);
      ctx.beginPath();
      ctx.moveTo(px, wToPx(tw0));
      ctx.lineTo(px, wToPx(tw1));
      ctx.stroke();
    }
  }

  // 4. Asphalt roads (`幸福大道` clean, `老街梧桐巷` with subtle tar patches)
  const roads = [
    { w0: 22.0, w1: 30.5, isMain: true, crosswalks: [14, 42, 68] },
    { w0: 69.0, w1: 75.0, isMain: false, crosswalks: [24, 45, 67] },
  ];
  for (const rd of roads) {
    fillMetricRect(U_MIN, rd.w0, U_MAX, rd.w1, asphaltPat, 0.65);
    const rw = rd.w1 - rd.w0;
    // Tire tracks
    fillMetricRect(U_MIN, rd.w0 + rw * 0.22, U_MAX, rd.w0 + rw * 0.38, 'rgba(10,12,16,0.14)');
    fillMetricRect(U_MIN, rd.w0 + rw * 0.62, U_MAX, rd.w0 + rw * 0.78, 'rgba(10,12,16,0.14)');

    const midW = (rd.w0 + rd.w1) / 2;
    if (rd.isMain) {
      fillMetricRect(U_MIN, midW - 0.22, U_MAX, midW - 0.09, 'rgba(214, 168, 52, 0.80)');
      fillMetricRect(U_MIN, midW + 0.09, U_MAX, midW + 0.22, 'rgba(214, 168, 52, 0.80)');
      for (let du = U_MIN; du < U_MAX; du += 5.5) {
        fillMetricRect(du, rd.w0 + rw * 0.26, du + 2.2, rd.w0 + rw * 0.26 + 0.13, 'rgba(232,228,218,0.44)');
        fillMetricRect(du, rd.w0 + rw * 0.74, du + 2.2, rd.w0 + rw * 0.74 + 0.13, 'rgba(232,228,218,0.44)');
      }
    } else {
      for (let du = U_MIN; du < U_MAX; du += 6.0) {
        fillMetricRect(du, midW - 0.06, du + 2.4, midW + 0.06, 'rgba(232,228,218,0.34)');
      }
      // Subtle tar patches on old lane
      fillMetricRect(14, rd.w0 + 1.2, 18.2, rd.w0 + 3.6, 'rgba(22,26,32,0.36)');
      fillMetricRect(36, rd.w0 + 3.0, 41.0, rd.w0 + 5.1, 'rgba(22,26,32,0.36)');
      fillMetricRect(54, rd.w0 + 0.9, 57.8, rd.w0 + 3.4, 'rgba(22,26,32,0.36)');
    }

    // Crosswalks
    for (const cu of rd.crosswalks) {
      const stripW = rd.isMain ? 3.2 : 2.5;
      for (let dw = rd.w0 + 0.8; dw < rd.w1 - 0.8; dw += 0.92) {
        fillMetricRect(cu - stripW / 2, dw, cu + stripW / 2, dw + 0.44, 'rgba(232,228,218,0.62)');
      }
    }

    // Curb gutters & storm drains
    for (let du = U_MIN + 4; du < U_MAX; du += 12) {
      fillMetricRect(du, rd.w0 + 0.25, du + 1.1, rd.w0 + 0.75, '#1f242b');
    }
    // Road manholes
    for (let du = U_MIN + 9; du < U_MAX; du += 19) {
      ctx.fillStyle = '#2d333b';
      ctx.beginPath();
      ctx.arc(uToPx(du), wToPx(midW + 0.9), 0.48 * pxPerU, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#5a626e';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  // 5. Painted white Chengdu shared-bike parking bays (`非机动车停放区`) + Police parking stall
  const bikeBays: ReadonlyArray<[number, number, number, number]> = [
    [11.2, 19.3, 15.8, 21.1],
    [36.2, 19.3, 42.2, 21.1],
    [24.0, 31.8, 29.2, 33.8],
    [61.5, 61.5, 66.8, 63.5],
    [52.8, 86.2, 58.2, 88.2],
  ];
  for (const [u0, w0, u1, w1] of bikeBays) {
    fillMetricRect(u0, w0, u1, w1, 'rgba(240, 244, 248, 0.15)');
    ctx.strokeStyle = 'rgba(244, 246, 250, 0.78)';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(uToPx(u0), wToPx(w0), (u1 - u0) * pxPerU, (w1 - w0) * pxPerW);
  }
  // Police car painted stall beside 幸福路派出所 (`警车专用车位`)
  fillMetricRect(44.8, 84.8, 50.4, 87.6, 'rgba(56, 189, 248, 0.10)');
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.lineWidth = 2.4;
  ctx.strokeRect(uToPx(44.8), wToPx(84.8), 5.6 * pxPerU, 2.8 * pxPerW);

  // 6. Sidewalk utility manhole covers (`人行道电力/通信/水表井盖`)
  const covers: ReadonlyArray<[number, number, 'rect' | 'round']> = [
    [6.5, 20.1, 'rect'],
    [24.5, 20.1, 'round'],
    [49.5, 20.1, 'rect'],
    [8.5, 32.1, 'round'],
    [31.8, 32.1, 'rect'],
    [52.5, 32.1, 'round'],
    [11.5, 67.4, 'round'],
    [39.5, 67.4, 'rect'],
    [26.5, 76.5, 'rect'],
    [44.5, 76.5, 'round'],
    [66.2, 76.5, 'rect'],
  ];
  for (const [cu, cw, kind] of covers) {
    const px = uToPx(cu);
    const py = wToPx(cw);
    if (kind === 'rect') {
      ctx.fillStyle = '#868077';
      ctx.fillRect(px - 0.68 * pxPerU, py - 0.46 * pxPerW, 1.36 * pxPerU, 0.92 * pxPerW);
      ctx.fillStyle = '#4c525a';
      ctx.fillRect(px - 0.56 * pxPerU, py - 0.36 * pxPerW, 1.12 * pxPerU, 0.72 * pxPerW);
      ctx.strokeStyle = '#262b30';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(px - 0.56 * pxPerU, py - 0.36 * pxPerW, 1.12 * pxPerU, 0.72 * pxPerW);
      ctx.beginPath();
      ctx.moveTo(px, py - 0.36 * pxPerW);
      ctx.lineTo(px, py + 0.36 * pxPerW);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#7e7870';
      ctx.beginPath();
      ctx.arc(px, py, 0.5 * pxPerU, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#464c54';
      ctx.beginPath();
      ctx.arc(px, py, 0.4 * pxPerU, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#252a30';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  // 7. Sidewalk dirt/grime weathering & food/bin oil/tea stains (Main Street stays clean!)
  const grimeRand = mulberry32(9051);
  const grimeBands: ReadonlyArray<[number, number, number, number, number, number]> = [
    [-12, 78, 18.2, 21.8, 55, 0.13],
    [-12, 78, 30.8, 35.4, 65, 0.14],
    [-12, 78, 66.4, 68.8, 50, 0.16],
    [-12, 78, 75.2, 81.2, 60, 0.16],
    [6.5, 24.5, 55.2, 66.2, 30, 0.14],
    [30.0, 56.0, 35.8, 66.2, 35, 0.09],
  ];
  for (const [u0, u1, w0, w1, cnt, alpha] of grimeBands) {
    for (let i = 0; i < cnt; i++) {
      const px = uToPx(u0 + grimeRand() * (u1 - u0));
      const py = wToPx(w0 + grimeRand() * (w1 - w0));
      const rx = (0.45 + grimeRand() * 1.1) * pxPerU;
      const ry = rx * (0.45 + grimeRand() * 0.35);
      const t = grimeRand();
      ctx.fillStyle =
        t < 0.45
          ? `rgba(74, 58, 42, ${alpha * (0.55 + grimeRand() * 0.65)})`
          : t < 0.8
            ? `rgba(42, 40, 38, ${alpha * (0.45 + grimeRand() * 0.55)})`
            : `rgba(52, 68, 44, ${alpha * 0.5})`;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, grimeRand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Targeted grease/tea stains around food carts, tea stall, trash bins, scooters
  const dirtySet = new Set(['snack_cart', 'ice_jelly_tricycle', 'tea_stall', 'trash_bin', 'delivery_scooter']);
  for (const prop of map.props) {
    if (!dirtySet.has(prop.preset)) continue;
    const { u, w } = screenToIso(prop.x, prop.y);
    const isFood = prop.preset === 'snack_cart' || prop.preset === 'ice_jelly_tricycle' || prop.preset === 'tea_stall';
    for (let b = 0; b < (isFood ? 5 : 3); b++) {
      const px = uToPx(u + (grimeRand() - 0.5) * (isFood ? 2.1 : 1.1));
      const py = wToPx(w + (grimeRand() - 0.3) * (isFood ? 1.5 : 0.8));
      const rx = (isFood ? 0.55 + grimeRand() * 0.55 : 0.3 + grimeRand() * 0.4) * pxPerU;
      ctx.fillStyle = isFood ? 'rgba(46, 36, 26, 0.19)' : 'rgba(52, 46, 38, 0.15)';
      ctx.beginPath();
      ctx.ellipse(px, py, rx, rx * 0.65, grimeRand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Species-matched fallen leaves around street trees
  const treePresets = new Set(['plane_tree', 'ginkgo_tree', 'ficus_tree', 'crape_myrtle']);
  for (const prop of map.props) {
    if (!treePresets.has(prop.preset)) continue;
    const { u, w } = screenToIso(prop.x, prop.y);
    const cnt = prop.preset === 'ginkgo_tree' ? 28 : prop.preset === 'crape_myrtle' ? 24 : 18;
    for (let i = 0; i < cnt; i++) {
      const px = uToPx(u + (grimeRand() - 0.5) * 5.2);
      const py = wToPx(w + (grimeRand() - 0.5) * 5.2);
      ctx.fillStyle =
        prop.preset === 'ginkgo_tree'
          ? 'rgba(222, 166, 36, 0.78)'
          : prop.preset === 'crape_myrtle'
            ? 'rgba(218, 122, 166, 0.72)'
            : 'rgba(128, 92, 50, 0.66)';
      ctx.beginPath();
      ctx.ellipse(px, py, 2.4, 1.5, grimeRand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ground plane mesh at Y = 0
  const groundTex = new THREE.CanvasTexture(canvas);
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = maxAnisotropy;
  const groundGeo = new THREE.PlaneGeometry(SPAN_U, SPAN_W);
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundTex,
    roughness: 0.85,
    metalness: 0.0,
    depthWrite: false,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set((U_MIN + U_MAX) / 2, 0, (W_MIN + W_MAX) / 2);
  groundMesh.receiveShadow = true;
  groundMesh.renderOrder = -100;
  group.add(groundMesh);

  // === TRUE 3D RAISED ARCHITECTURAL SLABS (cast & receive real 3D shadows!) ===
  const addRaisedSlab = (
    u0: number,
    w0: number,
    u1: number,
    w1: number,
    heightM: number,
    topCanvas: HTMLCanvasElement,
    sideColor: number,
  ) => {
    const su = u1 - u0;
    const sw = w1 - w0;
    const topTex = new THREE.CanvasTexture(topCanvas);
    topTex.colorSpace = THREE.SRGBColorSpace;
    topTex.wrapS = THREE.RepeatWrapping;
    topTex.wrapT = THREE.RepeatWrapping;
    topTex.repeat.set(su / 6, sw / 6);
    topTex.anisotropy = maxAnisotropy;
    const sideMat = new THREE.MeshStandardMaterial({ color: sideColor, roughness: 0.9 });
    const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.88 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, heightM, sw), [
      sideMat,
      sideMat,
      topMat,
      sideMat,
      sideMat,
      sideMat,
    ]);
    mesh.position.set((u0 + u1) / 2, heightM / 2, (w0 + w1) / 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // Pedestrian promenade, 老王茶馆院坝, and 玉林街心文化小广场 (with inlaid plaza circle texture!)
  addRaisedSlab(7.5, 35.5, 29.0, 48.5, 0.11, makeStoneSlabTile('rgba(235, 228, 214, 0.24)'), 0x999184);
  addRaisedSlab(6.5, 55.0, 24.5, 66.5, 0.15, makeStoneSlabTile('rgba(182, 152, 118, 0.28)'), 0x927f69);

  // Custom 玉林广场 slab with engraved concentric granite circle & title
  const [pCanvas, pCtx] = makeCanvas(1024, 1024);
  pCtx.fillStyle = plazaPat;
  pCtx.fillRect(0, 0, 1024, 1024);
  pCtx.fillStyle = 'rgba(84, 74, 60, 0.10)';
  pCtx.beginPath();
  pCtx.arc(512, 512, 260, 0, Math.PI * 2);
  pCtx.fill();
  pCtx.strokeStyle = 'rgba(78, 68, 56, 0.42)';
  pCtx.lineWidth = 7;
  pCtx.stroke();
  pCtx.strokeStyle = 'rgba(248, 244, 234, 0.46)';
  pCtx.lineWidth = 4;
  pCtx.beginPath();
  pCtx.arc(512, 512, 168, 0, Math.PI * 2);
  pCtx.stroke();
  pCtx.fillStyle = 'rgba(68, 58, 46, 0.48)';
  pCtx.font = '700 32px "PingFang SC", "Microsoft YaHei", sans-serif';
  pCtx.textAlign = 'center';
  pCtx.textBaseline = 'middle';
  pCtx.fillText('玉林街心文化小广场', 512, 512);
  const plazaTopTex = new THREE.CanvasTexture(pCanvas);
  plazaTopTex.colorSpace = THREE.SRGBColorSpace;
  plazaTopTex.anisotropy = maxAnisotropy;
  const pSideMat = new THREE.MeshStandardMaterial({ color: 0x999184, roughness: 0.86 });
  const plazaMesh = new THREE.Mesh(new THREE.BoxGeometry(26, 0.22, 31), [
    pSideMat,
    pSideMat,
    new THREE.MeshStandardMaterial({ map: plazaTopTex, roughness: 0.84 }),
    pSideMat,
    pSideMat,
    pSideMat,
  ]);
  plazaMesh.position.set(43, 0.11, 51);
  plazaMesh.castShadow = true;
  plazaMesh.receiveShadow = true;
  group.add(plazaMesh);

  // 8 True 3D Raised Granite Flowerbed Planters (`PLANTER_RECTS_METRIC`) + Recessed Soil Beds!
  const planterStoneMat = new THREE.MeshStandardMaterial({ color: 0xd0cac0, roughness: 0.85 });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x45372b, roughness: 0.95 });
  for (const [u0, w0, u1, w1] of PLANTER_RECTS_METRIC) {
    const su = u1 - u0;
    const sw = w1 - w0;
    const rim = new THREE.Mesh(new THREE.BoxGeometry(su, 0.34, sw), planterStoneMat);
    rim.position.set((u0 + u1) / 2, 0.17, (w0 + w1) / 2);
    rim.castShadow = true;
    rim.receiveShadow = true;
    group.add(rim);

    const soil = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.4, su - 0.52), 0.04, Math.max(0.4, sw - 0.52)), soilMat);
    soil.position.set((u0 + u1) / 2, 0.345, (w0 + w1) / 2);
    soil.receiveShadow = true;
    group.add(soil);
  }

  // True 3D Granite Tree Pits under every street tree!
  for (const prop of map.props) {
    if (!treePresets.has(prop.preset)) continue;
    const { u, w } = screenToIso(prop.x, prop.y);
    const pit = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.22, 2.1), planterStoneMat);
    pit.position.set(u, 0.11, w);
    pit.castShadow = true;
    pit.receiveShadow = true;
    group.add(pit);

    const pitSoil = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.04, 1.62), soilMat);
    pitSoil.position.set(u, 0.225, w);
    pitSoil.receiveShadow = true;
    group.add(pitSoil);
  }

  return group;
}
