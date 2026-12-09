import * as THREE from 'three';
import {
  PLANTER_RECTS_METRIC,
  YULIN_GROUND_BOUNDS,
  screenToIso,
  type TownMap,
  type Zone,
} from '@aitown/shared';
import { makePbrMaterial } from './pbrMaterials.js';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function makeMacroWeatheringTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  ctx.clearRect(0, 0, 512, 512);
  let seed = 77319;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 65; i++) {
    const x = rnd() * 512;
    const y = rnd() * 512;
    const r = 24 + rnd() * 76;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const dark = rnd() > 0.35;
    g.addColorStop(0, dark ? 'rgba(32, 38, 44, 0.14)' : 'rgba(235, 240, 245, 0.11)');
    g.addColorStop(1, 'rgba(32, 38, 44, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeBlindStripTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 64);
  // Real Chinese cool-grey / pale-stone tactile blind paving strip (盲道)
  ctx.fillStyle = '#aeb3b8';
  ctx.fillRect(0, 0, 128, 64);
  for (let y = 8; y < 60; y += 14) {
    ctx.fillStyle = '#c4c9ce';
    ctx.fillRect(0, y, 128, 5);
    ctx.fillStyle = '#8b9096';
    ctx.fillRect(0, y + 5, 128, 2);
  }
  ctx.strokeStyle = 'rgba(60, 64, 70, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 126, 62);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeSchoolTrackCanvas(): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(1024, 704);
  ctx.fillStyle = '#9aa39c';
  ctx.fillRect(0, 0, c.width, c.height);

  const padX = 52;
  const padY = 52;
  const w = c.width - padX * 2;
  const h = c.height - padY * 2;
  const r = h / 2;
  ctx.fillStyle = '#a83c32';
  ctx.beginPath();
  ctx.roundRect(padX, padY, w, h, r);
  ctx.fill();

  ctx.strokeStyle = 'rgba(244, 246, 248, 0.85)';
  ctx.lineWidth = 3;
  for (let lane = 0; lane < 4; lane++) {
    const inset = 18 + lane * 26;
    ctx.beginPath();
    ctx.roundRect(padX + inset, padY + inset, w - inset * 2, h - inset * 2, Math.max(12, r - inset));
    ctx.stroke();
  }

  const inInset = 128;
  ctx.fillStyle = '#477f4d';
  ctx.beginPath();
  ctx.roundRect(padX + inInset, padY + inInset, w - inInset * 2, h - inInset * 2, Math.max(12, r - inInset));
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let sx = padX + inInset; sx < c.width - padX - inInset; sx += 52) {
    ctx.fillRect(sx, padY + inInset, 26, h - inInset * 2);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.82)';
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
  ctx.fillStyle = '#486e58';
  ctx.fillRect(0, 0, 512, 640);
  const mx = 42;
  const my = 48;
  const cw = 512 - mx * 2;
  const ch = 640 - my * 2;
  ctx.fillStyle = '#a34d37';
  ctx.fillRect(mx, my, cw, ch);

  ctx.fillStyle = '#33628a';
  ctx.fillRect(256 - 58, my, 116, 126);
  ctx.fillRect(256 - 58, my + ch - 126, 116, 126);
  ctx.beginPath();
  ctx.arc(256, 320, 44, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 4;
  ctx.strokeRect(mx, my, cw, ch);
  ctx.beginPath();
  ctx.moveTo(mx, 320);
  ctx.lineTo(mx + cw, 320);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 320, 44, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, my + 24, 146, 0.14 * Math.PI, 0.86 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, my + ch - 24, 146, 1.14 * Math.PI, 1.86 * Math.PI);
  ctx.stroke();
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
  // Cool Chinese granite stone paving base matching Photo 1 & 2
  ctx.fillStyle = '#aeb3b7';
  ctx.fillRect(0, 0, 768, 768);
  ctx.strokeStyle = 'rgba(54, 58, 64, 0.22)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 768; i += 32) {
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(768, i + 0.5);
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, 768);
    ctx.stroke();
  }

  // Concentric dark-granite rings
  ctx.fillStyle = 'rgba(66, 72, 80, 0.12)';
  ctx.beginPath();
  ctx.arc(384, 384, 224, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(58, 64, 72, 0.45)';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(236, 240, 244, 0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(384, 384, 148, 0, Math.PI * 2);
  ctx.stroke();

  // Rubberized yellow-ochre fitness pad (authentic 玉林七巷健身器材区)
  ctx.fillStyle = 'rgba(204, 152, 52, 0.42)';
  ctx.beginPath();
  ctx.roundRect(52, 52, 184, 122, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 102, 24, 0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = 'rgba(42, 46, 52, 0.68)';
  ctx.font = '700 30px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('玉林七巷健身小广场', 384, 366);
  ctx.font = '600 21px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = 'rgba(136, 68, 32, 0.72)';
  ctx.fillText('· 成都迪士尼 ·', 384, 408);
  return c;
}

function makeStreetSignMesh(label: string, u: number, w: number): THREE.Group {
  const g = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.45, metalness: 0.55 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 3.1, 8), poleMat);
  pole.position.y = 1.55;
  pole.castShadow = true;
  g.add(pole);

  const [c, ctx] = makeCanvas(256, 88);
  ctx.fillStyle = '#144c8a';
  ctx.beginPath();
  ctx.roundRect(2, 2, 252, 84, 8);
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 36);
  ctx.font = '600 14px sans-serif';
  ctx.fillStyle = '#dbeafe';
  ctx.fillText('CHENGDU · YULIN', 128, 66);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(1.55, 0.54, 0.08),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }),
  );
  board.position.set(0, 2.85, 0);
  board.rotation.y = Math.PI / 4;
  g.add(board);

  g.position.set(u, 0, w);
  return g;
}

function makeGateArchMesh(label: string, u: number, w: number, orientation: 'ew' | 'ns'): THREE.Group {
  const g = new THREE.Group();
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x736b64, roughness: 0.86 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x3f434a, roughness: 0.8 });
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x5c362c, roughness: 0.72 });

  const span = 5.4;
  for (const s of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 3.5, 0.62), pillarMat);
    pillar.position.set(s * (span / 2), 1.75, 0);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    g.add(pillar);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.22, 0.82), capMat);
    cap.position.set(s * (span / 2), 3.56, 0);
    g.add(cap);
  }

  const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.9, 0.72, 0.56), beamMat);
  beam.position.set(0, 3.2, 0);
  beam.castShadow = true;
  g.add(beam);

  const [c, ctx] = makeCanvas(320, 72);
  ctx.fillStyle = '#4b2a22';
  ctx.fillRect(0, 0, 320, 72);
  ctx.strokeStyle = '#d4b483';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, 312, 64);
  ctx.fillStyle = '#f6e7c8';
  ctx.font = '700 32px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 160, 38);
  const signTex = new THREE.CanvasTexture(c);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshBasicMaterial({ map: signTex });
  for (const side of [-1, 1]) {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.62), signMat);
    sign.position.set(0, 3.2, side * 0.29);
    if (side < 0) sign.rotation.y = Math.PI;
    g.add(sign);
  }

  g.position.set(u, 0, w);
  if (orientation === 'ns') g.rotation.y = Math.PI / 2;
  return g;
}

function zoneMetricBounds(z: Zone): { u0: number; w0: number; u1: number; w1: number } {
  const pts = z.polygon ?? [
    { x: z.x, y: z.y },
    { x: z.x + z.w, y: z.y },
    { x: z.x + z.w, y: z.y + z.h },
    { x: z.x, y: z.y + z.h },
  ];
  let u0 = Infinity;
  let u1 = -Infinity;
  let w0 = Infinity;
  let w1 = -Infinity;
  for (const p of pts) {
    const iso = screenToIso(p.x, p.y);
    if (iso.u < u0) u0 = iso.u;
    if (iso.u > u1) u1 = iso.u;
    if (iso.w < w0) w0 = iso.w;
    if (iso.w > w1) w1 = iso.w;
  }
  return { u0, w0, u1, w1 };
}

/**
 * Photorealistic PBR 3D ground, complete road/alley network, 15cm raised granite curbs,
 * tactile blind paving, drainage grates, manhole covers, and Chengdu brick compound walls.
 */
export function buildChengduGround3D(map: TownMap, maxAnisotropy = 8): THREE.Group {
  const group = new THREE.Group();
  const { uMin, uMax, wMin, wMax } = YULIN_GROUND_BOUNDS;
  const spanU = uMax - uMin;
  const spanW = wMax - wMin;

  // 1. Continuous cool-grey Chinese granite sidewalk substrate (real CC0 PBR concrete_tiles)
  const baseMat = makePbrMaterial('sidewalk', {
    repeatX: spanU / 4.2,
    repeatY: spanW / 4.2,
    color: 0xf4f6f8,
    roughness: 0.88,
    normalScale: 0.48,
    maxAnisotropy,
  });
  const baseMesh = new THREE.Mesh(new THREE.PlaneGeometry(spanU, spanW), baseMat);
  baseMesh.rotation.x = -Math.PI / 2;
  baseMesh.position.set((uMin + uMax) / 2, 0, (wMin + wMax) / 2);
  baseMesh.receiveShadow = true;
  group.add(baseMesh);

  // Macro 44m-scale stone weathering overlay breaking up tile repetition across the whole neighborhood
  const macroTex = makeMacroWeatheringTexture();
  macroTex.repeat.set(spanU / 44, spanW / 44);
  const macroMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(spanU, spanW),
    new THREE.MeshBasicMaterial({ map: macroTex, transparent: true, depthWrite: false }),
  );
  macroMesh.rotation.x = -Math.PI / 2;
  macroMesh.position.set((uMin + uMax) / 2, 0.006, (wMin + wMax) / 2);
  group.add(macroMesh);

  // Shared materials for road markings, granite curbs, blind paving, tire wear, patches & gutter grime
  const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xd9a63a });
  const whiteLineMat = new THREE.MeshBasicMaterial({ color: 0xdde1e5 });
  const tireTrackMat = new THREE.MeshBasicMaterial({ color: 0x1e2228, transparent: true, opacity: 0.18, depthWrite: false });
  const gutterGrimeMat = new THREE.MeshBasicMaterial({ color: 0x1a1e24, transparent: true, opacity: 0.28, depthWrite: false });
  const patchMat = new THREE.MeshBasicMaterial({ color: 0x262b32, transparent: true, opacity: 0.34, depthWrite: false });
  const curbMat = makePbrMaterial('concrete', {
    repeatX: 6,
    repeatY: 1,
    color: 0xc2c6ca,
    roughness: 0.88,
    normalScale: 0.4,
    maxAnisotropy,
  });
  const blindBaseTex = makeBlindStripTexture();

  // Instanced collectors for street drainage grates & circular cast-iron manholes (2 draw calls total!)
  const manholePositions: Array<[number, number]> = [];
  const gratePositions: Array<[number, number, boolean]> = [];

  const addRoadOrLane = (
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

    // Real CC0 weathered asphalt roadbed (cool matte Chengdu asphalt grey, slightly recessed visual curb)
    const roadMat = makePbrMaterial('asphalt', {
      repeatX: su / 5.5,
      repeatY: sw / 5.5,
      color: opts.isMain ? 0xd2d6dc : 0xdce0e6,
      roughness: 0.92,
      normalScale: 0.65,
      maxAnisotropy,
    });
    const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(su, sw), roadMat);
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(cu, opts.isMain ? 0.016 : 0.012, cw);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    const curbH = opts.isMain ? 0.15 : 0.1;
    const curbW = 0.24;
    const swWidth = opts.isMain ? 3.2 : 1.7;

    if (opts.orientation === 'ew') {
      // Raised 3D granite curbs + cool granite sidewalk strips + tactile blind paving on both sides
      for (const side of [-1, 1] as const) {
        const edgeW = side < 0 ? w0 : w1;
        const curb = new THREE.Mesh(new THREE.BoxGeometry(su, curbH, curbW), curbMat);
        curb.position.set(cu, curbH / 2, edgeW + side * (curbW / 2));
        curb.castShadow = true;
        curb.receiveShadow = true;
        group.add(curb);

        if (opts.isMain) {
          const bTex = blindBaseTex.clone();
          bTex.needsUpdate = true;
          bTex.repeat.set(su / 1.4, 1);
          const strip = new THREE.Mesh(
            new THREE.PlaneGeometry(su - 10, 0.42),
            new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.85 }),
          );
          strip.rotation.x = -Math.PI / 2;
          strip.position.set(cu, 0.025, edgeW + side * (swWidth * 0.45));
          strip.receiveShadow = true;
          group.add(strip);
        }

        // Curbside drainage grates every 28m
        for (let x = u0 + 14; x < u1 - 14; x += 28) {
          gratePositions.push([x, edgeW - side * 0.42, true]);
        }
      }

      // Manholes along center-right lane every 38m
      for (let x = u0 + 18; x < u1 - 18; x += 38) {
        manholePositions.push([x, cw + (opts.isMain ? 1.8 : 0.6)]);
      }

      // Dual worn tire tracks, curb-gutter dark dust edges & weathered asphalt repair patches
      for (const laneOff of opts.isMain ? [-2.7, -1.7, 1.7, 2.7] : [-0.9, 0.9]) {
        const track = new THREE.Mesh(new THREE.PlaneGeometry(su, 0.55), tireTrackMat);
        track.rotation.x = -Math.PI / 2;
        track.position.set(cu, 0.019, cw + laneOff);
        group.add(track);
      }
      for (const edgeW of [w0 + 0.45, w1 - 0.45]) {
        const grime = new THREE.Mesh(new THREE.PlaneGeometry(su, 0.85), gutterGrimeMat);
        grime.rotation.x = -Math.PI / 2;
        grime.position.set(cu, 0.019, edgeW);
        group.add(grime);
      }
      for (let px = u0 + 22; px < u1 - 22; px += 46) {
        const patch = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.9), patchMat);
        patch.rotation.x = -Math.PI / 2;
        patch.position.set(px, 0.02, cw + (px % 2 === 0 ? 1 : -1) * (opts.isMain ? 2.1 : 0.8));
        group.add(patch);
      }

      if (opts.isMain) {
        // Double yellow centerlines + white edge lines
        for (const off of [-0.14, 0.14]) {
          const line = new THREE.Mesh(new THREE.PlaneGeometry(su, 0.12), yellowLineMat);
          line.rotation.x = -Math.PI / 2;
          line.position.set(cu, 0.024, cw + off);
          group.add(line);
        }
        for (const edgeOff of [w0 + 0.4, w1 - 0.4]) {
          const edge = new THREE.Mesh(new THREE.PlaneGeometry(su, 0.09), whiteLineMat);
          edge.rotation.x = -Math.PI / 2;
          edge.position.set(cu, 0.022, edgeOff);
          group.add(edge);
        }
      } else {
        // Subtle dashed white centerline on Chengdu alleys
        for (let x = u0 + 4; x < u1 - 4; x += 7.5) {
          const dash = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.1), whiteLineMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(x, 0.02, cw);
          group.add(dash);
        }
      }

      for (const xu of opts.crosswalkCoords ?? []) {
        for (let z = w0 + 0.9; z < w1 - 0.9; z += 1.05) {
          const stripe = new THREE.Mesh(
            new THREE.PlaneGeometry(opts.isMain ? 3.2 : 2.2, 0.44),
            whiteLineMat,
          );
          stripe.rotation.x = -Math.PI / 2;
          stripe.position.set(xu, 0.026, z);
          group.add(stripe);
        }
      }
    } else {
      for (const side of [-1, 1] as const) {
        const edgeU = side < 0 ? u0 : u1;
        const curb = new THREE.Mesh(new THREE.BoxGeometry(curbW, curbH, sw), curbMat);
        curb.position.set(edgeU + side * (curbW / 2), curbH / 2, cw);
        curb.castShadow = true;
        curb.receiveShadow = true;
        group.add(curb);

        if (opts.isMain) {
          const bTex = blindBaseTex.clone();
          bTex.needsUpdate = true;
          bTex.repeat.set(sw / 1.4, 1);
          const strip = new THREE.Mesh(
            new THREE.PlaneGeometry(0.42, sw - 10),
            new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.85 }),
          );
          strip.rotation.x = -Math.PI / 2;
          strip.position.set(edgeU + side * (swWidth * 0.45), 0.025, cw);
          strip.receiveShadow = true;
          group.add(strip);
        }

        for (let z = w0 + 14; z < w1 - 14; z += 28) {
          gratePositions.push([edgeU - side * 0.42, z, false]);
        }
      }

      for (let z = w0 + 18; z < w1 - 18; z += 38) {
        manholePositions.push([cu + (opts.isMain ? 1.8 : 0.6), z]);
      }

      for (const laneOff of opts.isMain ? [-2.7, -1.7, 1.7, 2.7] : [-0.9, 0.9]) {
        const track = new THREE.Mesh(new THREE.PlaneGeometry(0.55, sw), tireTrackMat);
        track.rotation.x = -Math.PI / 2;
        track.position.set(cu + laneOff, 0.019, cw);
        group.add(track);
      }
      for (const edgeU of [u0 + 0.45, u1 - 0.45]) {
        const grime = new THREE.Mesh(new THREE.PlaneGeometry(0.85, sw), gutterGrimeMat);
        grime.rotation.x = -Math.PI / 2;
        grime.position.set(edgeU, 0.019, cw);
        group.add(grime);
      }
      for (let pz = w0 + 22; pz < w1 - 22; pz += 46) {
        const patch = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 4.2), patchMat);
        patch.rotation.x = -Math.PI / 2;
        patch.position.set(cu + (pz % 2 === 0 ? 1 : -1) * (opts.isMain ? 2.1 : 0.8), 0.02, pz);
        group.add(patch);
      }

      if (opts.isMain) {
        for (const off of [-0.14, 0.14]) {
          const line = new THREE.Mesh(new THREE.PlaneGeometry(0.12, sw), yellowLineMat);
          line.rotation.x = -Math.PI / 2;
          line.position.set(cu + off, 0.024, cw);
          group.add(line);
        }
        for (const edgeOff of [u0 + 0.4, u1 - 0.4]) {
          const edge = new THREE.Mesh(new THREE.PlaneGeometry(0.09, sw), whiteLineMat);
          edge.rotation.x = -Math.PI / 2;
          edge.position.set(edgeOff, 0.022, cw);
          group.add(edge);
        }
      } else {
        for (let z = w0 + 4; z < w1 - 4; z += 7.5) {
          const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 2.6), whiteLineMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(cu, 0.02, z);
          group.add(dash);
        }
      }

      for (const zw of opts.crosswalkCoords ?? []) {
        for (let x = u0 + 0.9; x < u1 - 0.9; x += 1.05) {
          const stripe = new THREE.Mesh(
            new THREE.PlaneGeometry(0.44, opts.isMain ? 3.2 : 2.2),
            whiteLineMat,
          );
          stripe.rotation.x = -Math.PI / 2;
          stripe.position.set(x, 0.026, zw);
          group.add(stripe);
        }
      }
    }
  };

  // 2. Render EVERY road AND EVERY interior lane directly from map.zones!
  for (const z of map.zones) {
    const b = zoneMetricBounds(z);
    const su = b.u1 - b.u0;
    const sw = b.w1 - b.w0;

    if (z.kind === 'road' || z.kind === 'lane') {
      const orientation = su >= sw ? 'ew' : 'ns';
      const isMain = z.kind === 'road';
      const crosswalks =
        z.id === 'zone_yulin_north_road'
          ? [32, 97, 152, 195, 275, 336]
          : z.id === 'zone_yulin_south_road'
            ? [62, 97, 195, 275, 330]
            : z.id === 'zone_yulin_mid_road'
              ? [66, 139, 249, 314]
              : z.id === 'zone_yulin_east_road'
                ? [72, 139, 249, 314]
                : z.kind === 'lane' && orientation === 'ns'
                  ? [139, 249]
                  : [];
      addRoadOrLane(b.u0, b.w0, b.u1, b.w1, { orientation, isMain, crosswalkCoords: crosswalks });
      continue;
    }

    if (z.kind === 'school_track') {
      const trackTex = new THREE.CanvasTexture(makeSchoolTrackCanvas());
      trackTex.colorSpace = THREE.SRGBColorSpace;
      trackTex.anisotropy = maxAnisotropy;
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x868e88, roughness: 0.9 });
      const topMat = new THREE.MeshStandardMaterial({ map: trackTex, roughness: 0.85 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, 0.08, sw), [
        sideMat, sideMat, topMat, sideMat, sideMat, sideMat,
      ]);
      mesh.position.set((b.u0 + b.u1) / 2, 0.04, (b.w0 + b.w1) / 2);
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
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, 0.08, sw), [
        sideMat, sideMat, topMat, sideMat, sideMat, sideMat,
      ]);
      mesh.position.set((b.u0 + b.u1) / 2, 0.04, (b.w0 + b.w1) / 2);
      mesh.receiveShadow = true;
      group.add(mesh);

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
        hoop.position.set((b.u0 + b.u1) / 2, 0.08, side < 0 ? b.w0 + 1.6 : b.w1 - 1.6);
        group.add(hoop);
      }
      continue;
    }

    if (z.kind === 'fitness_square') {
      const sqTex = new THREE.CanvasTexture(makeFitnessSquareCanvas());
      sqTex.colorSpace = THREE.SRGBColorSpace;
      sqTex.anisotropy = maxAnisotropy;
      const sideMat = new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.86 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(su, 0.12, sw), [
        sideMat, sideMat, new THREE.MeshStandardMaterial({ map: sqTex, roughness: 0.84 }), sideMat, sideMat, sideMat,
      ]);
      mesh.position.set((b.u0 + b.u1) / 2, 0.06, (b.w0 + b.w1) / 2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      continue;
    }

    if (z.kind === 'courtyard' || z.kind === 'teahouse_yard') {
      // Flush interlocking PBR courtyard pavers (y = 0.015 so zero ground-slicing with buildings!)
      const topMat = makePbrMaterial('courtyard', {
        repeatX: su / 3.8,
        repeatY: sw / 3.8,
        color: z.kind === 'teahouse_yard' ? 0xeae6de : 0xe2e5e8,
        roughness: 0.88,
        normalScale: 0.52,
        maxAnisotropy,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(su, sw), topMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set((b.u0 + b.u1) / 2, z.kind === 'teahouse_yard' ? 0.022 : 0.014, (b.w0 + b.w1) / 2);
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  // 3. Instanced circular cast-iron manhole covers (井盖) & roadside drainage grates (雨水箅子)
  if (manholePositions.length > 0) {
    const mhMat = new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.72, metalness: 0.45 });
    const mhMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.44, 0.024, 14), mhMat, manholePositions.length);
    const dummy = new THREE.Object3D();
    manholePositions.forEach(([u, w], i) => {
      dummy.position.set(u, 0.024, w);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mhMesh.setMatrixAt(i, dummy.matrix);
    });
    mhMesh.receiveShadow = true;
    group.add(mhMesh);
  }
  if (gratePositions.length > 0) {
    const grMat = new THREE.MeshStandardMaterial({ color: 0x2b2f35, roughness: 0.65, metalness: 0.55 });
    const grMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.72, 0.02, 0.36), grMat, gratePositions.length);
    const dummy = new THREE.Object3D();
    gratePositions.forEach(([u, w, ew], i) => {
      dummy.position.set(u, 0.022, w);
      dummy.rotation.set(0, ew ? 0 : Math.PI / 2, 0);
      dummy.updateMatrix();
      grMesh.setMatrixAt(i, dummy.matrix);
    });
    group.add(grMesh);
  }

  // 4. Authentic Chengdu 2.2m grey-brick Compound Walls (小区围墙) + Coping + Compound Entrance Gates (门楼)
  const wallBrickMat = makePbrMaterial('brick_grey', {
    repeatX: 4,
    repeatY: 1,
    color: 0xd8dce0,
    roughness: 0.9,
    normalScale: 0.7,
    maxAnisotropy,
  });
  const wallCopingMat = new THREE.MeshStandardMaterial({ color: 0x434952, roughness: 0.8 });

  const addCompoundEnclosure = (
    u0: number,
    w0: number,
    u1: number,
    w1: number,
    gateLabel: string,
    gateSide: 'e' | 'w' | 's' | 'n',
  ) => {
    const wallH = 2.15;
    const wallT = 0.36;
    const gateW = 7.2;

    const addWallSeg = (x0: number, z0: number, x1: number, z1: number) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 1.2) return;
      const isEw = Math.abs(dx) >= Math.abs(dz);
      const geo = new THREE.BoxGeometry(isEw ? len : wallT, wallH, isEw ? wallT : len);
      const wall = new THREE.Mesh(geo, wallBrickMat);
      wall.position.set((x0 + x1) / 2, wallH / 2, (z0 + z1) / 2);
      wall.castShadow = true;
      wall.receiveShadow = true;
      group.add(wall);

      const cope = new THREE.Mesh(
        new THREE.BoxGeometry(isEw ? len + 0.12 : wallT + 0.18, 0.14, isEw ? wallT + 0.18 : len + 0.12),
        wallCopingMat,
      );
      cope.position.set((x0 + x1) / 2, wallH + 0.07, (z0 + z1) / 2);
      group.add(cope);
    };

    const cu = (u0 + u1) / 2;
    const cw = (w0 + w1) / 2;

    // North edge
    if (gateSide === 'n') {
      addWallSeg(u0, w0, cu - gateW / 2, w0);
      addWallSeg(cu + gateW / 2, w0, u1, w0);
      group.add(makeGateArchMesh(gateLabel, cu, w0, 'ew'));
    } else {
      addWallSeg(u0, w0, u1, w0);
    }
    // South edge
    if (gateSide === 's') {
      addWallSeg(u0, w1, cu - gateW / 2, w1);
      addWallSeg(cu + gateW / 2, w1, u1, w1);
      group.add(makeGateArchMesh(gateLabel, cu, w1, 'ew'));
    } else {
      addWallSeg(u0, w1, u1, w1);
    }
    // West edge
    if (gateSide === 'w') {
      addWallSeg(u0, w0, u0, cw - gateW / 2);
      addWallSeg(u0, cw + gateW / 2, u0, w1);
      group.add(makeGateArchMesh(gateLabel, u0, cw, 'ns'));
    } else {
      addWallSeg(u0, w0, u0, w1);
    }
    // East edge
    if (gateSide === 'e') {
      addWallSeg(u1, w0, u1, cw - gateW / 2);
      addWallSeg(u1, cw + gateW / 2, u1, w1);
      group.add(makeGateArchMesh(gateLabel, u1, cw, 'ns'));
    } else {
      addWallSeg(u1, w0, u1, w1);
    }
  };

  addCompoundEnclosure(22, 146, 91, 242, '关爱苑', 'e');
  addCompoundEnclosure(202, 146, 269, 242, '桂花园', 'w');
  addCompoundEnclosure(22, 256, 91, 290, '温馨苑', 'e');
  addCompoundEnclosure(282, 146, 341, 242, '玉林电梯公寓', 'w');
  addCompoundEnclosure(104, 44, 188, 132, '成都市玉林小学', 's');

  // 5. Raised Granite Flowerbed Planters (`PLANTER_RECTS_METRIC`) + Recessed Soil Beds
  const planterStoneMat = new THREE.MeshStandardMaterial({ color: 0xbec3c8, roughness: 0.85 });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x3f3328, roughness: 0.96 });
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

  // 6. Authentic Chengdu blue street name signs at major Yulin corners
  const streetSigns: ReadonlyArray<[string, number, number]> = [
    ['玉林西路', 68, 22],
    ['玉林东路', 270, 22],
    ['玉林中路', 20, 144],
    ['玉林街', 342, 144],
    ['玉林七巷', 102, 166],
    ['玉林西街', 190, 96],
    ['玉林四巷', 270, 144],
    ['玉林横街', 236, 338],
  ];
  for (const [label, u, w] of streetSigns) {
    group.add(makeStreetSignMesh(label, u, w));
  }

  return group;
}
