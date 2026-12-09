import * as THREE from 'three';
import { screenToIso, type TownMap } from '@aitown/shared';

interface RectM {
  u0: number;
  w0: number;
  u1: number;
  w1: number;
}

let cachedFoliageTex: THREE.CanvasTexture | null = null;

function getFoliageClusterTexture(): THREE.CanvasTexture {
  if (cachedFoliageTex) return cachedFoliageTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const rand = mulberry32(918273);
  // Subtle twigs near center
  ctx.strokeStyle = 'rgba(72, 56, 40, 0.75)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    ctx.beginPath();
    ctx.moveTo(128, 128);
    ctx.lineTo(128 + Math.cos(a) * 68, 128 + Math.sin(a) * 68);
    ctx.stroke();
  }

  // Paint ~240 crisp overlapping plane/camphor leaves with sunlit top & shaded undersides
  for (let i = 0; i < 240; i++) {
    const rad = Math.sqrt(rand()) * 102;
    const ang = rand() * Math.PI * 2;
    const lx = 128 + Math.cos(ang) * rad;
    const ly = 128 + Math.sin(ang) * rad * 0.92;
    const shade = 158 + Math.round(((128 - ly) / 128) * 52 + (rand() - 0.5) * 44);
    const s = Math.max(92, Math.min(242, shade));
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rand() * Math.PI * 2);
    ctx.fillStyle = `rgb(${s}, ${Math.min(255, s + 10)}, ${Math.max(70, s - 14)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 12 + rand() * 8, 6 + rand() * 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  cachedFoliageTex = new THREE.CanvasTexture(c);
  cachedFoliageTex.colorSpace = THREE.SRGBColorSpace;
  return cachedFoliageTex;
}

function makeCrossedLeafCardGeometry(): THREE.BufferGeometry {
  // 3 intersecting alpha-tested leafy cards forming a full volumetric organic foliage clump (12 tris!)
  const p1 = new THREE.PlaneGeometry(3.8, 3.6);
  const p2 = new THREE.PlaneGeometry(3.8, 3.6);
  p2.rotateY(Math.PI / 3);
  const p3 = new THREE.PlaneGeometry(3.8, 3.6);
  p3.rotateY(-Math.PI / 3);
  const p4 = new THREE.PlaneGeometry(3.7, 3.7);
  p4.rotateX(Math.PI / 2.2);

  const geos = [p1, p2, p3, p4];
  const posArr: number[] = [];
  const normArr: number[] = [];
  const uvArr: number[] = [];
  const idxArr: number[] = [];
  let vOff = 0;
  for (const g of geos) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      posArr.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normArr.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      uvArr.push(uv.getX(i), uv.getY(i));
    }
    const idx = g.index!;
    for (let i = 0; i < idx.count; i++) {
      idxArr.push(idx.getX(i) + vOff);
    }
    vOff += pos.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  merged.setIndex(idxArr);
  return merged;
}

function makeSedanBodyGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-2.15, 0.28);
  shape.lineTo(2.15, 0.28);
  shape.lineTo(2.1, 0.72);
  shape.lineTo(1.25, 0.88);
  shape.lineTo(0.68, 1.38);
  shape.lineTo(-0.85, 1.38);
  shape.lineTo(-1.45, 0.88);
  shape.lineTo(-2.12, 0.78);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.72, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2 });
  geo.translate(0, 0, -0.86);
  return geo;
}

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

function collectBlockedRects(map: TownMap): { buildings: RectM[]; roads: RectM[]; tracks: RectM[] } {
  const buildings: RectM[] = [];
  const roads: RectM[] = [];
  const tracks: RectM[] = [];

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
    buildings.push({ u0: u0 - 2.2, w0: w0 - 2.2, u1: u1 + 2.2, w1: w1 + 2.6 });
  }

  for (const z of map.zones) {
    if (!z.polygon || z.polygon.length < 3) continue;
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
    if (z.kind === 'road' || z.kind === 'lane') {
      roads.push({ u0: u0 - 0.5, w0: w0 - 0.5, u1: u1 + 0.5, w1: w1 + 0.5 });
    } else if (z.kind === 'school_track' || z.kind === 'basketball_court' || z.kind === 'fitness_square') {
      tracks.push({ u0: u0 - 1.0, w0: w0 - 1.0, u1: u1 + 1.0, w1: w1 + 1.0 });
    }
  }
  return { buildings, roads, tracks };
}

function insideAny(u: number, w: number, rects: RectM[]): boolean {
  for (const r of rects) {
    if (u >= r.u0 && u <= r.u1 && w >= r.w0 && w <= r.w1) return true;
  }
  return false;
}

/**
 * Ultra-lightweight GPU-Instanced Chengdu streetscape (< 15 Draw Calls total for integrated GPUs):
 * - 220+ tall 9-12m Chengdu plane & camphor trees with iconic whitewashed lower trunks (刷白树干) & stone pits
 * - 80+ dark-grey modern streetlights along avenues & alleys
 * - 140+ curbside anti-parking bollards (防撞柱)
 * - 30+ subdued street-parked compact cars along main road edges
 */
export function buildChengduStreetscape3D(map: TownMap): THREE.Group {
  const group = new THREE.Group();
  const rand = mulberry32(202604);
  const blocked = collectBlockedRects(map);

  const treeSpots: Array<{ u: number; w: number; scale: number; variant: number; pit: boolean }> = [];
  const tryAddTree = (u: number, w: number, scale: number, variant: number, pit = true) => {
    if (insideAny(u, w, blocked.buildings) || insideAny(u, w, blocked.roads) || insideAny(u, w, blocked.tracks)) {
      return;
    }
    for (const prev of treeSpots) {
      if (Math.hypot(prev.u - u, prev.w - w) < 6.2) return;
    }
    treeSpots.push({ u, w, scale, variant, pit });
  };

  // 1. Dense continuous avenues of Chengdu plane trees (法桐) along all 4 perimeter avenues
  for (let u = 4; u <= 362; u += 11.5) {
    tryAddTree(u, 8.2, 0.95 + rand() * 0.25, rand() > 0.72 ? 2 : 0, true);
    tryAddTree(u + 4.5, 21.8, 0.9 + rand() * 0.28, rand() > 0.75 ? 2 : 0, true);
    tryAddTree(u + 2, 338.2, 0.92 + rand() * 0.25, rand() > 0.5 ? 1 : 0, true);
    tryAddTree(u, 352.0, 0.96 + rand() * 0.25, 1, true);
  }
  for (let w = 26; w <= 334; w += 12) {
    tryAddTree(6.2, w, 0.95 + rand() * 0.24, 0, true);
    tryAddTree(19.8, w + 4, 0.88 + rand() * 0.22, rand() > 0.7 ? 2 : 0, true);
    tryAddTree(342.2, w, 0.88 + rand() * 0.24, rand() > 0.6 ? 1 : 0, true);
    tryAddTree(355.8, w + 4, 0.96 + rand() * 0.26, 1, true);
  }

  // 2. Interior Chengdu alleys (玉林七巷 / 玉林西街 / 玉林四巷 / 横巷) shaded corridors
  for (let w = 32; w <= 330; w += 15) {
    tryAddTree(92.4, w, 0.82 + rand() * 0.22, 1, true);
    tryAddTree(101.6, w + 7, 0.8 + rand() * 0.22, 0, true);
    tryAddTree(190.4, w, 0.84 + rand() * 0.22, 1, true);
    tryAddTree(270.4, w + 5, 0.82 + rand() * 0.24, rand() > 0.55 ? 2 : 0, true);
    tryAddTree(279.6, w, 0.82 + rand() * 0.22, 0, true);
  }
  for (let u = 28; u <= 336; u += 16) {
    tryAddTree(u, 134.4, 0.8 + rand() * 0.2, 1, true);
    tryAddTree(u + 6, 143.6, 0.78 + rand() * 0.22, 0, true);
    tryAddTree(u + 3, 244.4, 0.82 + rand() * 0.22, 1, true);
    tryAddTree(u + 9, 253.6, 0.8 + rand() * 0.2, 0, true);
  }

  // 3. Lush Chengdu compound courtyard canopies (关爱苑茶馆、桂花园、温馨苑、电梯公寓、广场边、校园边)
  const courtyardGroves: ReadonlyArray<[number, number, number]> = [
    // 关爱苑老茶馆院坝高大香樟荫蔽 (Photo 2!)
    [44, 172, 1.15], [52, 180, 1.1], [84, 174, 1.05], [84, 206, 1.1], [44, 210, 1.05],
    // 玉林七巷健身广场四周大树
    [104, 165, 1.05], [148, 165, 1.05], [104, 212, 1.05], [148, 212, 1.05], [126, 214, 0.95],
    // 桂花园与电梯公寓院坝树影
    [208, 176, 1.0], [236, 178, 1.05], [262, 178, 1.0], [220, 214, 0.95], [252, 214, 1.0],
    [290, 184, 1.05], [314, 184, 1.0], [334, 188, 0.95], [302, 200, 1.05],
    // 温馨苑 & 校园周边
    [40, 282, 1.0], [72, 282, 1.05], [122, 46, 0.95], [186, 62, 1.0], [186, 108, 1.0],
    // 玉林北横巷 & 南区院落
    [44, 46, 0.9], [76, 46, 0.95], [220, 48, 0.95], [254, 48, 0.95], [304, 50, 0.95],
    [220, 282, 0.95], [254, 282, 0.95], [304, 282, 0.95], [166, 282, 0.95],
  ];
  for (const [u, w, sc] of courtyardGroves) {
    tryAddTree(u, w, sc, 1, false);
  }

  // Build InstancedMesh layers for ALL trees (6 draw calls total!)
  const count = treeSpots.length;
  if (count > 0) {
    const dummy = new THREE.Object3D();

    // Tree stone pits (树池)
    const pitSpots = treeSpots.filter((t) => t.pit);
    if (pitSpots.length > 0) {
      const pitGeo = new THREE.BoxGeometry(1.85, 0.16, 1.85);
      const pitMat = new THREE.MeshStandardMaterial({ color: 0xadb2b7, roughness: 0.88 });
      const pitInst = new THREE.InstancedMesh(pitGeo, pitMat, pitSpots.length);
      const soilGeo = new THREE.BoxGeometry(1.48, 0.04, 1.48);
      const soilMat = new THREE.MeshStandardMaterial({ color: 0x3b3126, roughness: 0.96 });
      const soilInst = new THREE.InstancedMesh(soilGeo, soilMat, pitSpots.length);
      pitSpots.forEach((t, i) => {
        dummy.position.set(t.u, 0.08, t.w);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pitInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(t.u, 0.165, t.w);
        dummy.updateMatrix();
        soilInst.setMatrixAt(i, dummy.matrix);
      });
      pitInst.receiveShadow = true;
      soilInst.receiveShadow = true;
      group.add(pitInst, soilInst);
    }

    // Whitewashed lower trunks (authentic Chinese 涂白防虫树干 — Photo 3 & Photo 5 #6!)
    const whiteTrunkGeo = new THREE.CylinderGeometry(0.18, 0.25, 1.45, 7);
    const whiteTrunkMat = new THREE.MeshStandardMaterial({ color: 0xe2e4e1, roughness: 0.92 });
    const whiteTrunkInst = new THREE.InstancedMesh(whiteTrunkGeo, whiteTrunkMat, count);

    // Upper bark trunk
    const upperTrunkGeo = new THREE.CylinderGeometry(0.12, 0.19, 3.6, 7);
    const upperTrunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4c3d, roughness: 0.94 });
    const upperTrunkInst = new THREE.InstancedMesh(upperTrunkGeo, upperTrunkMat, count);

    // Multi-lobe organic leafy canopy (alpha-tested crossed foliage clusters — real airy leaves, NOT low-poly balls!)
    const crownGeo = makeCrossedLeafCardGeometry();
    const foliageTex = getFoliageClusterTexture();
    const crownMat = new THREE.MeshStandardMaterial({
      map: foliageTex,
      color: 0xffffff,
      roughness: 0.88,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    });
    const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, count * 4);

    const colPlane = new THREE.Color(0x5d7d4e); // 法国梧桐
    const colCamphor = new THREE.Color(0x3f6944); // 成都常绿香樟
    const colAutumn = new THREE.Color(0xab864e); // 少量秋叶法桐/银杏点缀 (Photo 3 & 5)
    const tmpColor = new THREE.Color();

    treeSpots.forEach((t, i) => {
      const s = t.scale;
      // Lower whitewashed trunk
      dummy.position.set(t.u, 0.72 * s, t.w);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      whiteTrunkInst.setMatrixAt(i, dummy.matrix);

      // Upper bark trunk
      dummy.position.set(t.u, (1.4 + 1.8) * s, t.w);
      dummy.updateMatrix();
      upperTrunkInst.setMatrixAt(i, dummy.matrix);

      const baseCol = t.variant === 1 ? colCamphor : t.variant === 2 ? colAutumn : colPlane;
      const lobes: ReadonlyArray<[number, number, number, number]> = [
        [0, 6.2, 0, 1.38],
        [1.25, 5.2, 0.85, 1.12],
        [-1.15, 5.3, -0.8, 1.1],
        [0.15, 5.0, -1.15, 1.04],
      ];
      lobes.forEach(([ox, oy, oz, cs], li) => {
        const idx = i * 4 + li;
        dummy.position.set(t.u + ox * s, oy * s, t.w + oz * s);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(cs * s, cs * 0.9 * s, cs * s);
        dummy.updateMatrix();
        crownInst.setMatrixAt(idx, dummy.matrix);

        tmpColor
          .copy(baseCol)
          .offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.06, (li === 0 ? 0.04 : -0.02) + (rand() - 0.5) * 0.03);
        crownInst.setColorAt(idx, tmpColor);
      });
    });

    whiteTrunkInst.castShadow = true;
    whiteTrunkInst.receiveShadow = true;
    upperTrunkInst.castShadow = true;
    crownInst.castShadow = true;
    crownInst.receiveShadow = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    group.add(whiteTrunkInst, upperTrunkInst, crownInst);
  }

  // 4. Instanced Modern Chengdu Streetlights (80+ poles along avenues & alleys — 2 draw calls)
  const lampSpots: Array<{ u: number; w: number; rotY: number }> = [];
  for (let u = 26; u <= 338; u += 26) {
    lampSpots.push({ u, w: 20.8, rotY: Math.PI / 2 });
    lampSpots.push({ u: u + 12, w: 339.2, rotY: -Math.PI / 2 });
  }
  for (let w = 36; w <= 326; w += 28) {
    lampSpots.push({ u: 18.8, w, rotY: 0 });
    lampSpots.push({ u: 343.2, w, rotY: Math.PI });
    lampSpots.push({ u: 100.6, w: w + 10, rotY: 0 });
    lampSpots.push({ u: 198.6, w, rotY: 0 });
    lampSpots.push({ u: 278.6, w: w + 10, rotY: 0 });
  }
  if (lampSpots.length > 0) {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x363c44, roughness: 0.48, metalness: 0.6 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xf4ead2,
      emissive: 0xffe4a8,
      emissiveIntensity: 0.35,
      roughness: 0.4,
    });
    const poleInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.09, 5.4, 7), poleMat, lampSpots.length);
    const armInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.3, 0.1, 0.18), poleMat, lampSpots.length);
    const bulbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.55, 0.07, 0.22), headMat, lampSpots.length);
    const dummy = new THREE.Object3D();
    lampSpots.forEach((lp, i) => {
      dummy.position.set(lp.u, 2.7, lp.w);
      dummy.rotation.set(0, lp.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);

      const dx = Math.cos(lp.rotY) * 0.6;
      const dz = -Math.sin(lp.rotY) * 0.6;
      dummy.position.set(lp.u + dx, 5.38, lp.w + dz);
      dummy.updateMatrix();
      armInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(lp.u + dx * 1.65, 5.32, lp.w + dz * 1.65);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
    });
    poleInst.castShadow = true;
    group.add(poleInst, armInst, bulbInst);
  }

  // 5. Instanced Curbside Anti-Parking Bollards (防撞柱 along main avenues — Photo 3 detail!)
  const bollards: Array<[number, number]> = [];
  for (let u = 24; u <= 336; u += 6.5) {
    if (!insideAny(u, 20.5, blocked.roads)) bollards.push([u, 20.55]);
    if (!insideAny(u, 339.4, blocked.roads)) bollards.push([u, 339.45]);
  }
  if (bollards.length > 0) {
    const bMat = new THREE.MeshStandardMaterial({ color: 0x2c323a, roughness: 0.45, metalness: 0.55 });
    const bInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.065, 0.075, 0.72, 7), bMat, bollards.length);
    const dummy = new THREE.Object3D();
    bollards.forEach(([u, w], i) => {
      dummy.position.set(u, 0.36, w);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
    });
    bInst.castShadow = true;
    group.add(bInst);
  }

  // 6. Instanced Parked Compact Cars along outer avenue curb bays (30+ subtle realistic urban vehicles)
  const carSpots: Array<{ u: number; w: number; rotY: number }> = [];
  for (const u of [34, 52, 74, 114, 134, 168, 214, 248, 294, 322]) {
    carSpots.push({ u, w: 18.2, rotY: 0 });
    carSpots.push({ u: u + 6, w: 341.8, rotY: Math.PI });
  }
  for (const w of [42, 76, 114, 174, 214, 274, 316]) {
    carSpots.push({ u: 16.2, w, rotY: Math.PI / 2 });
    carSpots.push({ u: 345.8, w, rotY: -Math.PI / 2 });
  }
  if (carSpots.length > 0) {
    const carBodyGeo = makeSedanBodyGeometry();
    const carGlassGeo = new THREE.BoxGeometry(1.75, 0.42, 1.78);
    const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 1.86, 10);
    wheelGeo.rotateX(Math.PI / 2);
    const carBodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.35 });
    const carGlassMat = new THREE.MeshStandardMaterial({ color: 0x26323e, roughness: 0.18, metalness: 0.5 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x202428, roughness: 0.88 });
    const bodyInst = new THREE.InstancedMesh(carBodyGeo, carBodyMat, carSpots.length);
    const glassInst = new THREE.InstancedMesh(carGlassGeo, carGlassMat, carSpots.length);
    const wheelInst = new THREE.InstancedMesh(wheelGeo, wheelMat, carSpots.length * 2);

    const carPalette = [0xe8eaed, 0xc2c8d0, 0x4b535c, 0x2e333a, 0x566c82, 0xd8d3c9];
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();

    carSpots.forEach((cs, i) => {
      dummy.position.set(cs.u, 0.04, cs.w);
      dummy.rotation.set(0, cs.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(i, dummy.matrix);
      cTmp.setHex(carPalette[i % carPalette.length]);
      bodyInst.setColorAt(i, cTmp);

      const cos = Math.cos(cs.rotY);
      const sin = Math.sin(cs.rotY);
      dummy.position.set(cs.u - cos * 0.08, 1.12, cs.w + sin * 0.08);
      dummy.updateMatrix();
      glassInst.setMatrixAt(i, dummy.matrix);

      for (const [wi, axle] of [[-1.32], [1.32]].entries()) {
        dummy.position.set(cs.u + cos * axle[0], 0.34, cs.w - sin * axle[0]);
        dummy.updateMatrix();
        wheelInst.setMatrixAt(i * 2 + wi, dummy.matrix);
      }
    });
    bodyInst.castShadow = true;
    bodyInst.receiveShadow = true;
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
    group.add(bodyInst, glassInst, wheelInst);
  }

  return group;
}
