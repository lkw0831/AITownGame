import * as THREE from 'three';
import {
  PLANTER_RECTS_METRIC,
  YULIN_GROUND_BOUNDS,
  screenToIso,
  type TownMap,
  type Zone,
} from '@aitown/shared';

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
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = rand() > 0.45 ? 'rgba(64, 58, 48, 0.055)' : 'rgba(244, 238, 226, 0.04)';
    ctx.beginPath();
    ctx.arc(rand() * size, rand() * size, 16 + rand() * 34, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(58, 54, 48, 0.2)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < size; i += 64) {
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(size, i + 0.5);
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, size);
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
    }
  }
  addNoise(ctx, size, 1100, 419, 0.045);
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
  addNoise(ctx, size, 1100, 101, 0.045);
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

function makeSchoolTrackCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(1024, 704);
  ctx.fillStyle = '#b4c2b1';
  ctx.fillRect(0, 0, c.width, c.height);

  // Outer red rubber oval track
  const padX = 56;
  const padY = 56;
  const w = c.width - padX * 2;
  const h = c.height - padY * 2;
  const r = h / 2;
  ctx.fillStyle = '#b84237';
  ctx.beginPath();
  ctx.roundRect(padX, padY, w, h, r);
  ctx.fill();

  // 4 crisp white lane lines
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.lineWidth = 3;
  for (let lane = 0; lane < 4; lane++) {
    const inset = 18 + lane * 26;
    ctx.beginPath();
    ctx.roundRect(padX + inset, padY + inset, w - inset * 2, h - inset * 2, Math.max(12, r - inset));
    ctx.stroke();
  }

  // Center green artificial turf soccer/assembly infield
  const inInset = 128;
  ctx.fillStyle = '#4c8c53';
  ctx.beginPath();
  ctx.roundRect(padX + inInset, padY + inInset, w - inInset * 2, h - inInset * 2, Math.max(12, r - inInset));
  ctx.fill();
  // Subtle mowed grass stripes
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let sx = padX + inInset; sx < c.width - padX - inInset; sx += 52) {
    ctx.fillRect(sx, padY + inInset, 26, h - inInset * 2);
  }
  // White soccer midline & center circle
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(c.width / 2, padY + inInset + 8);
  ctx.lineTo(c.width / 2, c.height - padY - inInset - 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(c.width / 2, c.height / 2, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('成都市玉林小学操场', c.width / 2, c.height / 2);
  return c;
}

function makeBasketballCourtCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(512, 640);
  // Chengdu community outdoor court: sage border + terracotta court + blue paint keys
  ctx.fillStyle = '#477a5e';
  ctx.fillRect(0, 0, 512, 640);
  const mx = 42;
  const my = 48;
  const cw = 512 - mx * 2;
  const ch = 640 - my * 2;
  ctx.fillStyle = '#b4563d';
  ctx.fillRect(mx, my, cw, ch);

  // Blue paint keys & center circle
  ctx.fillStyle = '#336b99';
  ctx.fillRect(256 - 58, my, 116, 126);
  ctx.fillRect(256 - 58, my + ch - 126, 116, 126);
  ctx.beginPath();
  ctx.arc(256, 320, 44, 0, Math.PI * 2);
  ctx.fill();

  // White court markings
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 4;
  ctx.strokeRect(mx, my, cw, ch);
  ctx.beginPath();
  ctx.moveTo(mx, 320);
  ctx.lineTo(mx + cw, 320);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 320, 44, 0, Math.PI * 2);
  ctx.stroke();
  // 3-point arcs
  ctx.beginPath();
  ctx.arc(256, my + 24, 146, 0.14 * Math.PI, 0.86 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, my + ch - 24, 146, 1.14 * Math.PI, 1.86 * Math.PI);
  ctx.stroke();
  // Free throw circles
  ctx.beginPath();
  ctx.arc(256, my + 126, 40, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, my + ch - 126, 40, 0, Math.PI * 2);
  ctx.stroke();
  return c;
}

function makeFitnessSquareCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(768, 768);
  const pat = ctx.createPattern(makeStoneSlabTile('rgba(232, 224, 208, 0.26)'), 'repeat')!;
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, 768, 768);

  // Concentric Chengdu granite rings
  ctx.fillStyle = 'rgba(84, 74, 60, 0.09)';
  ctx.beginPath();
  ctx.arc(384, 384, 224, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(78, 68, 56, 0.42)';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(248, 244, 234, 0.5)';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(384, 384, 144, 0, Math.PI * 2);
  ctx.stroke();

  // Yellow rubberized fitness corner pad (authentic 玉林七巷健身器材区)
  ctx.fillStyle = 'rgba(218, 168, 58, 0.34)';
  ctx.beginPath();
  ctx.roundRect(52, 52, 180, 120, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(180, 128, 30, 0.5)';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = 'rgba(58, 48, 38, 0.62)';
  ctx.font = '700 32px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('玉林七巷健身小广场', 384, 366);
  ctx.fillStyle = 'rgba(154, 90, 36, 0.65)';
  ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('· 成都迪士尼 ·', 384, 410);
  return c;
}

function makeStreetSignMesh(roadName: string, u: number, w: number): THREE.Group {
  const g = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.5 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 3.1, 8), poleMat);
  pole.position.y = 1.55;
  pole.castShadow = true;
  g.add(pole);

  const [c, ctx] = makeCanvas(320, 96);
  ctx.fillStyle = '#0f4c9a';
  ctx.beginPath();
  ctx.roundRect(4, 4, 312, 88, 10);
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(roadName, 160, 50);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.52, 0.08),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 }),
  );
  board.position.y = 2.86;
  board.rotation.y = (36.5 * Math.PI) / 180;
  board.castShadow = true;
  g.add(board);

  g.position.set(u, 0, w);
  return g;
}

function zoneMetricBounds(z: Zone): { u0: number; w0: number; u1: number; w1: number } {
  const pts =
    z.polygon && z.polygon.length >= 3
      ? z.polygon
      : [
          { x: z.x, y: z.y },
          { x: z.x + z.w, y: z.y },
          { x: z.x + z.w, y: z.y + z.h },
          { x: z.x, y: z.y + z.h },
        ];
  let u0 = Infinity;
  let w0 = Infinity;
  let u1 = -Infinity;
  let w1 = -Infinity;
  for (const pt of pts) {
    const iso = screenToIso(pt.x, pt.y);
    if (iso.u < u0) u0 = iso.u;
    if (iso.w < w0) w0 = iso.w;
    if (iso.u > u1) u1 = iso.u;
    if (iso.w > w1) w1 = iso.w;
  }
  return { u0, w0, u1, w1 };
}

/**
 * Procedural 3D tiled ground for 1:1 real-scale Chengdu Yulin (`365m x 360m`).
 * Uses repeating tiled textures (crisp at any zoom without giant stretched bitmaps),
 * true 3D road markings, zebra crosswalks, Yulin Primary School 200m track,
 * community basketball court, Yulin Lane 7 fitness square, and Chengdu road signs.
 */
export function buildChengduGround3D(map: TownMap, maxAnisotropy = 8): THREE.Group {
  const group = new THREE.Group();
  group.name = 'chengdu_ground_3d';

  const { uMin, uMax, wMin, wMax } = YULIN_GROUND_BOUNDS;
  const spanU = uMax - uMin;
  const spanW = wMax - wMin;

  const makeRepeatingMat = (
    tileCanvas: HTMLCanvasElement,
    repeatU: number,
    repeatW: number,
    roughness = 0.88,
  ) => {
    const tex = new THREE.CanvasTexture(tileCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(Math.max(1, repeatU), Math.max(1, repeatW));
    tex.anisotropy = maxAnisotropy;
    return new THREE.MeshStandardMaterial({ map: tex, roughness, metalness: 0 });
  };

  const concreteTile = makeConcreteTile();
  const brickTile = makeBrickSidewalkTile();
  const asphaltTile = makeAsphaltTile();
  const courtyardTile = makeStoneSlabTile('rgba(196, 174, 144, 0.28)');

  // 1. Continuous poured-concrete base ground plane (402m x 394m, tiled every 4m -> razor sharp)
  const baseMat = makeRepeatingMat(concreteTile, spanU / 4, spanW / 4, 0.88);
  baseMat.depthWrite = false;
  const baseMesh = new THREE.Mesh(new THREE.PlaneGeometry(spanU, spanW), baseMat);
  baseMesh.rotation.x = -Math.PI / 2;
  baseMesh.position.set((uMin + uMax) / 2, 0, (wMin + wMax) / 2);
  baseMesh.receiveShadow = true;
  baseMesh.renderOrder = -100;
  group.add(baseMesh);

  const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xd9a832 });
  const whiteLineMat = new THREE.MeshBasicMaterial({ color: 0xe6e4dc });
  const blindStripMat = new THREE.MeshBasicMaterial({ color: 0xd4a635 });

  // Helper to lay crisp 3D road strip + center lines + crosswalks + adjacent brick sidewalks
  const addRoadStrip = (
    u0: number,
    w0: number,
    u1: number,
    w1: number,
    opts: { orientation: 'ew' | 'ns'; isMain: boolean; crosswalkCoords?: number[] },
  ) => {
    const su = u1 - u0;
    const sw = w1 - w0;
    const cu = (u0 + u1) / 2;
    const cw = (w0 + w1) / 2;

    const roadMat = makeRepeatingMat(asphaltTile, su / 4.5, sw / 4.5, 0.9);
    const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(su, sw), roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(cu, 0.015, cw);
    roadMesh.receiveShadow = true;
    roadMesh.renderOrder = -90;
    group.add(roadMesh);

    // Sidewalk brick strips (2.4m wide each side) + subtle tactile blind strip on mains
    const swWidth = opts.isMain ? 3.0 : 1.6;
    if (opts.orientation === 'ew') {
      for (const sideW of [w0 - swWidth / 2, w1 + swWidth / 2]) {
        const sMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(su, swWidth),
          makeRepeatingMat(brickTile, su / 3.5, swWidth / 3.5, 0.88),
        );
        sMesh.rotation.x = -Math.PI / 2;
        sMesh.position.set(cu, 0.028, sideW);
        sMesh.receiveShadow = true;
        sMesh.renderOrder = -85;
        group.add(sMesh);
      }
      if (opts.isMain) {
        // Double yellow center line
        for (const off of [-0.14, 0.14]) {
          const line = new THREE.Mesh(new THREE.PlaneGeometry(su, 0.12), yellowLineMat);
          line.rotation.x = -Math.PI / 2;
          line.position.set(cu, 0.022, cw + off);
          group.add(line);
        }
        for (const blindW of [w0 - 0.9, w1 + 0.9]) {
          const strip = new THREE.Mesh(new THREE.PlaneGeometry(su - 12, 0.34), blindStripMat);
          strip.rotation.x = -Math.PI / 2;
          strip.position.set(cu, 0.032, blindW);
          group.add(strip);
        }
      } else {
        // Dashed white centerline on alleys
        for (let x = u0 + 4; x < u1 - 4; x += 6.5) {
          const dash = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.12), whiteLineMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(x, 0.022, cw);
          group.add(dash);
        }
      }
      for (const xu of opts.crosswalkCoords ?? []) {
        for (let z = w0 + 1.0; z < w1 - 1.0; z += 1.05) {
          const stripe = new THREE.Mesh(new THREE.PlaneGeometry(opts.isMain ? 3.2 : 2.4, 0.46), whiteLineMat);
          stripe.rotation.x = -Math.PI / 2;
          stripe.position.set(xu, 0.024, z);
          group.add(stripe);
        }
      }
    } else {
      for (const sideU of [u0 - swWidth / 2, u1 + swWidth / 2]) {
        const sMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(swWidth, sw),
          makeRepeatingMat(brickTile, swWidth / 3.5, sw / 3.5, 0.88),
        );
        sMesh.rotation.x = -Math.PI / 2;
        sMesh.position.set(sideU, 0.028, cw);
        sMesh.receiveShadow = true;
        sMesh.renderOrder = -85;
        group.add(sMesh);
      }
      if (opts.isMain) {
        for (const off of [-0.14, 0.14]) {
          const line = new THREE.Mesh(new THREE.PlaneGeometry(0.12, sw), yellowLineMat);
          line.rotation.x = -Math.PI / 2;
          line.position.set(cu + off, 0.022, cw);
          group.add(line);
        }
        for (const blindU of [u0 - 0.9, u1 + 0.9]) {
          const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.34, sw - 12), blindStripMat);
          strip.rotation.x = -Math.PI / 2;
          strip.position.set(blindU, 0.032, cw);
          group.add(strip);
        }
      } else {
        for (let z = w0 + 4; z < w1 - 4; z += 6.5) {
          const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 2.6), whiteLineMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(cu, 0.022, z);
          group.add(dash);
        }
      }
      for (const zw of opts.crosswalkCoords ?? []) {
        for (let x = u0 + 1.0; x < u1 - 1.0; x += 1.05) {
          const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.46, opts.isMain ? 3.2 : 2.4), whiteLineMat);
          stripe.rotation.x = -Math.PI / 2;
          stripe.position.set(x, 0.024, zw);
          group.add(stripe);
        }
      }
    }
  };

  // 2. Render all roads directly from map.zones (single source of truth!)
  for (const z of map.zones) {
    const b = zoneMetricBounds(z);
    const su = b.u1 - b.u0;
    const sw = b.w1 - b.w0;

    if (z.kind === 'road') {
      const orientation = su >= sw ? 'ew' : 'ns';
      const isMain = Math.min(su, sw) >= 9.5;
      const crosswalks =
        z.id === 'zone_road_yulin_west_east'
          ? [32, 94, 152, 206, 286, 336]
          : z.id === 'zone_road_south'
            ? [62, 168, 256, 330]
            : z.id === 'zone_road_yulin_mid'
              ? [66, 158, 244, 314]
              : z.id === 'zone_road_yulin_st'
                ? [72, 158, 232, 314]
                : z.id === 'zone_road_lane7'
                  ? [120, 174, 240]
                  : z.id === 'zone_road_west_st'
                    ? [112, 224]
                    : [120, 260];
      addRoadStrip(b.u0, b.w0, b.u1, b.w1, { orientation, isMain, crosswalkCoords: crosswalks });
      continue;
    }

    if (z.kind === 'school_track') {
      const trackTex = new THREE.CanvasTexture(makeSchoolTrackCanvas());
      trackTex.colorSpace = THREE.SRGBColorSpace;
      trackTex.anisotropy = maxAnisotropy;
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x8e968c, roughness: 0.9 });
      const topMat = new THREE.MeshStandardMaterial({ map: trackTex, roughness: 0.85 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, 0.1, sw), [
        sideMat,
        sideMat,
        topMat,
        sideMat,
        sideMat,
        sideMat,
      ]);
      mesh.position.set((b.u0 + b.u1) / 2, 0.05, (b.w0 + b.w1) / 2);
      mesh.receiveShadow = true;
      group.add(mesh);
      continue;
    }

    if (z.kind === 'basketball_court') {
      const courtTex = new THREE.CanvasTexture(makeBasketballCourtCanvas());
      courtTex.colorSpace = THREE.SRGBColorSpace;
      courtTex.anisotropy = maxAnisotropy;
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 });
      const topMat = new THREE.MeshStandardMaterial({ map: courtTex, roughness: 0.82 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, 0.1, sw), [
        sideMat,
        sideMat,
        topMat,
        sideMat,
        sideMat,
        sideMat,
      ]);
      mesh.position.set((b.u0 + b.u1) / 2, 0.05, (b.w0 + b.w1) / 2);
      mesh.receiveShadow = true;
      group.add(mesh);

      // Two 3D basketball hoop stanchions at north & south baselines
      const hoopPoleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.4 });
      const boardMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 });
      const rimMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.35 });
      for (const side of [-1, 1]) {
        const hoop = new THREE.Group();
        const stanchion = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.1, 0.18), hoopPoleMat);
        stanchion.position.set(0, 1.55, 0);
        stanchion.castShadow = true;
        hoop.add(stanchion);
        const backboard = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.05, 0.08), boardMat);
        backboard.position.set(0, 3.05, -side * 0.55);
        hoop.add(backboard);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.03, 6, 14), rimMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(0, 2.8, -side * 0.85);
        hoop.add(rim);
        hoop.position.set((b.u0 + b.u1) / 2, 0.1, side < 0 ? b.w0 + 1.6 : b.w1 - 1.6);
        group.add(hoop);
      }
      continue;
    }

    if (z.kind === 'fitness_square') {
      const sqTex = new THREE.CanvasTexture(makeFitnessSquareCanvas());
      sqTex.colorSpace = THREE.SRGBColorSpace;
      sqTex.anisotropy = maxAnisotropy;
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x999184, roughness: 0.86 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, 0.18, sw), [
        sideMat,
        sideMat,
        new THREE.MeshStandardMaterial({ map: sqTex, roughness: 0.84 }),
        sideMat,
        sideMat,
        sideMat,
      ]);
      mesh.position.set((b.u0 + b.u1) / 2, 0.09, (b.w0 + b.w1) / 2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      continue;
    }

    if (z.kind === 'courtyard') {
      const h = z.id === 'zone_teahouse_yard' ? 0.12 : 0.06;
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x968b7c, roughness: 0.88 });
      const topMat = makeRepeatingMat(courtyardTile, su / 4, sw / 4, 0.88);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, h, sw), [
        sideMat,
        sideMat,
        topMat,
        sideMat,
        sideMat,
        sideMat,
      ]);
      mesh.position.set((b.u0 + b.u1) / 2, h / 2, (b.w0 + b.w1) / 2);
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  // 3. Raised Granite Flowerbed Planters (`PLANTER_RECTS_METRIC`) + Recessed Soil Beds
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

    const soil = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.4, su - 0.52), 0.04, Math.max(0.4, sw - 0.52)),
      soilMat,
    );
    soil.position.set((u0 + u1) / 2, 0.345, (w0 + w1) / 2);
    soil.receiveShadow = true;
    group.add(soil);
  }

  // 4. Tree Pits under every street tree (shared geometry & materials for low draw cost)
  const treePresets = new Set(['plane_tree', 'ginkgo_tree', 'ficus_tree', 'crape_myrtle']);
  const pitGeo = new THREE.BoxGeometry(2.0, 0.2, 2.0);
  const pitSoilGeo = new THREE.BoxGeometry(1.56, 0.04, 1.56);
  for (const prop of map.props) {
    if (!treePresets.has(prop.preset)) continue;
    const { u, w } = screenToIso(prop.x, prop.y);
    const pit = new THREE.Mesh(pitGeo, planterStoneMat);
    pit.position.set(u, 0.1, w);
    pit.receiveShadow = true;
    group.add(pit);

    const pitSoil = new THREE.Mesh(pitSoilGeo, soilMat);
    pitSoil.position.set(u, 0.205, w);
    pitSoil.receiveShadow = true;
    group.add(pitSoil);
  }

  // 5. Authentic Chengdu blue street name signs at Yulin road corners
  const streetSigns: ReadonlyArray<[string, number, number]> = [
    ['玉林西路', 76, 36],
    ['玉林东路', 274, 36],
    ['玉林中路', 20, 146],
    ['玉林街', 350, 146],
    ['玉林七巷', 142, 166],
    ['玉林西街', 178, 96],
    ['玉林四巷', 298, 224],
    ['玉林横街', 238, 344],
  ];
  for (const [label, u, w] of streetSigns) {
    group.add(makeStreetSignMesh(label, u, w));
  }

  return group;
}
