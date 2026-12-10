import * as THREE from 'three';
import type { Building } from '@aitown/shared';
import type { Building3DHandle } from './buildings3d.js';
import { mergeGroupByMaterial } from './modularChengduBuildings.js';

interface SchoolMaterials {
  wallTile: THREE.MeshStandardMaterial;
  wallParapet: THREE.MeshStandardMaterial;
  terracotta: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  concreteLight: THREE.MeshStandardMaterial;
  roofConcrete: THREE.MeshStandardMaterial;
  corridorUpper: THREE.MeshStandardMaterial;
  corridorDado: THREE.MeshStandardMaterial;
  corridorCeiling: THREE.MeshStandardMaterial;
  ceilingLamp: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  mullion: THREE.MeshStandardMaterial;
  doorWood: THREE.MeshStandardMaterial;
  doorFrame: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  steelDark: THREE.MeshStandardMaterial;
  ductMetal: THREE.MeshStandardMaterial;
  solarFrame: THREE.MeshStandardMaterial;
  solarTube: THREE.MeshStandardMaterial;
  solarTank: THREE.MeshStandardMaterial;
  acBody: THREE.MeshStandardMaterial;
  acGrille: THREE.MeshStandardMaterial;
  pipeBlack: THREE.MeshStandardMaterial;
  plaqueMat: THREE.MeshStandardMaterial;
}

let cachedMaterials: SchoolMaterials | null = null;

function makeCeramicTileTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = w;
  b.height = h;
  const bctx = b.getContext('2d')!;

  // Warm stone-grey grout lines
  ctx.fillStyle = '#aba08b';
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = '#404040';
  bctx.fillRect(0, 0, w, h);

  // Fine architectural rectangular cream ceramic tiles (20 cols x 40 rows)
  const cols = 20;
  const rows = 40;
  const tw = w / cols;
  const th = h / rows;
  let seed = 4242;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (tw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const jitter = (rnd() - 0.5) * 14;
      const cr = Math.min(238, Math.max(204, Math.round(224 + jitter)));
      const cg = Math.min(228, Math.max(194, Math.round(214 + jitter * 0.94)));
      const cb = Math.min(204, Math.max(170, Math.round(189 + jitter * 0.88)));
      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      const x = col * tw + offset + 1;
      const y = r * th + 1;
      ctx.fillRect(x, y, tw - 2, th - 2);

      const bv = Math.round(218 + (rnd() - 0.5) * 18);
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(x, y, tw - 2, th - 2);
    }
  }

  // Subtle architectural ambient occlusion darkening near top edge (under eaves/trim)
  const topAo = ctx.createLinearGradient(0, 0, 0, h * 0.22);
  topAo.addColorStop(0, 'rgba(68, 60, 48, 0.14)');
  topAo.addColorStop(1, 'rgba(68, 60, 48, 0)');
  ctx.fillStyle = topAo;
  ctx.fillRect(0, 0, w, h * 0.22);

  // Delicate subtle rain-drip tonal variation (clean architectural finish, never grimy)
  for (let i = 0; i < 28; i++) {
    const sx = rnd() * w;
    const sw = 4 + rnd() * 14;
    const sh = 60 + rnd() * 180;
    const g = ctx.createLinearGradient(0, 0, 0, sh);
    g.addColorStop(0, 'rgba(84, 76, 64, 0.11)');
    g.addColorStop(1, 'rgba(84, 76, 64, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, rnd() * h * 0.3, sw, sh);
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = Math.min(8, maxAnisotropy);
  map.repeat.set(5, 3);

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = Math.min(8, maxAnisotropy);
  bumpMap.repeat.set(5, 3);

  return { map, bumpMap };
}

function makeRoofConcreteTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#b4b0a6';
  ctx.fillRect(0, 0, size, size);

  let seed = 9001;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 220; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const rad = 12 + rnd() * 44;
    const g = ctx.createRadialGradient(x, y, 2, x, y, rad);
    const dark = rnd() > 0.45;
    g.addColorStop(0, dark ? 'rgba(74, 72, 66, 0.15)' : 'rgba(226, 222, 214, 0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Crisp waterproof expansion joint grid + subtle corner stain
  ctx.strokeStyle = 'rgba(66, 64, 58, 0.34)';
  ctx.lineWidth = 2;
  for (let p = 64; p < size; p += 128) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1.4);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

function makeArchitecturalGlassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // Rich deep slate architectural glass with crisp diagonal sky sheen & interior depth hint
  const g = ctx.createLinearGradient(0, 0, 256, 256);
  g.addColorStop(0, '#303f4b');
  g.addColorStop(0.32, '#1f2a33');
  g.addColorStop(0.46, '#3e5363');
  g.addColorStop(0.54, '#24313b');
  g.addColorStop(1, '#182128');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle upper interior ceiling + venetian blind hint inside classroom
  ctx.fillStyle = 'rgba(218, 224, 228, 0.09)';
  ctx.fillRect(0, 0, 256, 48);
  ctx.fillStyle = 'rgba(18, 22, 26, 0.22)';
  for (let y = 8; y < 48; y += 8) ctx.fillRect(0, y, 256, 2);

  // Crisp angled specular sky reflection band
  ctx.fillStyle = 'rgba(215, 232, 248, 0.14)';
  ctx.beginPath();
  ctx.moveTo(28, 0);
  ctx.lineTo(96, 0);
  ctx.lineTo(0, 128);
  ctx.lineTo(0, 62);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAcGrilleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c8cbd0';
  ctx.fillRect(0, 0, 128, 96);
  // Circular recessed fan grille on left
  ctx.fillStyle = '#25292e';
  ctx.beginPath();
  ctx.arc(44, 48, 32, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#6f757d';
  ctx.lineWidth = 2;
  for (let r = 10; r <= 30; r += 7) {
    ctx.beginPath();
    ctx.arc(44, 48, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Louver slits on right
  ctx.fillStyle = '#4f555c';
  for (let y = 18; y <= 72; y += 9) ctx.fillRect(88, y, 28, 3);
  ctx.strokeStyle = '#8b9198';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 124, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeHonorPlaqueTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d4b46c';
  ctx.fillRect(0, 0, 128, 96);
  ctx.strokeStyle = '#7c531c';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 120, 88);
  ctx.fillStyle = '#8c1d18';
  ctx.fillRect(16, 22, 96, 12);
  ctx.fillStyle = '#4a3518';
  ctx.fillRect(24, 46, 80, 7);
  ctx.fillRect(30, 62, 68, 7);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getSchoolMaterials(maxAnisotropy: number): SchoolMaterials {
  if (cachedMaterials) return cachedMaterials;
  const tile = makeCeramicTileTextures(maxAnisotropy);
  const roofTex = makeRoofConcreteTexture(maxAnisotropy);
  const glassTex = makeArchitecturalGlassTexture();
  const acGrilleTex = makeAcGrilleTexture();
  const plaqueTex = makeHonorPlaqueTexture();

  cachedMaterials = {
    wallTile: new THREE.MeshStandardMaterial({
      map: tile.map,
      bumpMap: tile.bumpMap,
      bumpScale: 0.06,
      roughness: 0.82,
      metalness: 0.02,
      envMapIntensity: 0.34,
    }),
    wallParapet: new THREE.MeshStandardMaterial({
      map: tile.map,
      bumpMap: tile.bumpMap,
      bumpScale: 0.06,
      color: 0xd6cfc0,
      roughness: 0.85,
      metalness: 0.02,
      envMapIntensity: 0.28,
    }),
    // Refined muted architectural brick-terracotta (never neon orange!)
    terracotta: new THREE.MeshStandardMaterial({
      color: 0x944336,
      roughness: 0.76,
      metalness: 0.04,
      envMapIntensity: 0.28,
    }),
    concrete: new THREE.MeshStandardMaterial({
      color: 0x94918a,
      roughness: 0.9,
      metalness: 0.02,
      envMapIntensity: 0.26,
    }),
    concreteLight: new THREE.MeshStandardMaterial({
      color: 0xb7b3aa,
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.3,
    }),
    roofConcrete: new THREE.MeshStandardMaterial({
      map: roofTex,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.26,
    }),
    corridorUpper: new THREE.MeshStandardMaterial({
      color: 0x9a9384,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.14,
    }),
    corridorDado: new THREE.MeshStandardMaterial({
      color: 0x77736a,
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.14,
    }),
    corridorCeiling: new THREE.MeshStandardMaterial({
      color: 0x5c574e,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.1,
    }),
    ceilingLamp: new THREE.MeshStandardMaterial({
      color: 0xf4f6f8,
      emissive: new THREE.Color(0xfff1d4),
      emissiveIntensity: 0.12,
      roughness: 0.3,
    }),
    glass: new THREE.MeshStandardMaterial({
      map: glassTex,
      roughness: 0.14,
      metalness: 0.42,
      envMapIntensity: 0.95,
    }),
    mullion: new THREE.MeshStandardMaterial({
      color: 0xe6e5df,
      roughness: 0.38,
      metalness: 0.28,
      envMapIntensity: 0.5,
    }),
    doorWood: new THREE.MeshStandardMaterial({
      color: 0x8f836f,
      roughness: 0.78,
      metalness: 0.05,
      envMapIntensity: 0.22,
    }),
    doorFrame: new THREE.MeshStandardMaterial({
      color: 0x52565c,
      roughness: 0.6,
      metalness: 0.3,
    }),
    steel: new THREE.MeshStandardMaterial({
      color: 0xa4acb4,
      roughness: 0.32,
      metalness: 0.72,
      envMapIntensity: 0.75,
    }),
    steelDark: new THREE.MeshStandardMaterial({
      color: 0x454c54,
      roughness: 0.48,
      metalness: 0.62,
      envMapIntensity: 0.5,
    }),
    ductMetal: new THREE.MeshStandardMaterial({
      color: 0x9aa2aa,
      roughness: 0.42,
      metalness: 0.62,
      envMapIntensity: 0.65,
    }),
    solarFrame: new THREE.MeshStandardMaterial({
      color: 0x2f3b47,
      roughness: 0.45,
      metalness: 0.6,
      envMapIntensity: 0.55,
    }),
    solarTube: new THREE.MeshStandardMaterial({
      color: 0x16293f,
      roughness: 0.16,
      metalness: 0.65,
      envMapIntensity: 0.95,
    }),
    solarTank: new THREE.MeshStandardMaterial({
      color: 0xdce1e6,
      roughness: 0.28,
      metalness: 0.62,
      envMapIntensity: 0.85,
    }),
    acBody: new THREE.MeshStandardMaterial({
      color: 0xc9ccd0,
      roughness: 0.5,
      metalness: 0.25,
      envMapIntensity: 0.45,
    }),
    acGrille: new THREE.MeshStandardMaterial({
      map: acGrilleTex,
      roughness: 0.52,
      metalness: 0.28,
      envMapIntensity: 0.4,
    }),
    pipeBlack: new THREE.MeshStandardMaterial({
      color: 0x282c30,
      roughness: 0.78,
      metalness: 0.12,
    }),
    plaqueMat: new THREE.MeshStandardMaterial({
      map: plaqueTex,
      roughness: 0.38,
      metalness: 0.42,
    }),
  };
  return cachedMaterials;
}

/**
 * Decoupled Crisp 3D Rooftop Letter Signage (`招牌组件 Signage`):
 * Multi-layer thick 3D painted-metal Chinese characters with horizontal mounting rail & rear steel truss struts.
 */
export function createRooftopLetterSignage3D(
  text: string,
  opts: {
    letterHeightM: number;
    letterDepthM?: number;
    frontHex?: string;
  },
): { group: THREE.Group; setNight: (isNight: boolean) => void } {
  const group = new THREE.Group();
  const chars = Array.from(text);
  const h = opts.letterHeightM;
  const w = h * 0.98;
  const depth = opts.letterDepthM ?? 0.26;
  const gap = h * 0.14;
  const totalW = chars.length * w + (chars.length - 1) * gap;
  const startX = -totalW / 2 + w / 2;

  const strutMat = new THREE.MeshStandardMaterial({ color: 0x454c54, roughness: 0.46, metalness: 0.65 });

  // Twin steel horizontal mounting rails across the parapet
  for (const ry of [0.06, 0.26]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(totalW + 0.6, 0.06, 0.08), strutMat);
    rail.position.set(0, ry, -0.06);
    rail.castShadow = true;
    group.add(rail);
  }

  const frontMats: THREE.MeshStandardMaterial[] = [];

  chars.forEach((ch, idx) => {
    const cx = startX + idx * (w + gap);

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 206px "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "SimHei", sans-serif';
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#73140e';
    ctx.lineJoin = 'round';
    ctx.strokeText(ch, 128, 134);
    ctx.fillStyle = opts.frontHex ?? '#cc2e22';
    ctx.fillText(ch, 128, 134);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;

    const frontMat = new THREE.MeshStandardMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.35,
      roughness: 0.34,
      metalness: 0.16,
      emissive: new THREE.Color(0xb91c1c),
      emissiveIntensity: 0.05,
      side: THREE.DoubleSide,
    });
    frontMats.push(frontMat);

    // 6 stacked extruded slices give solid metallic 3D letter thickness from every 360° angle
    const layerCount = 6;
    for (let li = 0; li < layerCount; li++) {
      const zOff = depth * (0.5 - li / (layerCount - 1));
      const layerMat =
        li === 0
          ? frontMat
          : new THREE.MeshStandardMaterial({
              map: tex,
              transparent: true,
              alphaTest: 0.35,
              color: li === layerCount - 1 ? 0x8a1914 : 0xa82119,
              roughness: 0.48,
              metalness: 0.18,
              side: THREE.DoubleSide,
            });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), layerMat);
      plane.position.set(cx, h * 0.54, zOff);
      group.add(plane);
    }

    // Rear diagonal steel anchor strut + vertical post
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.055, h * 0.88, 0.055), strutMat);
    strut.position.set(cx, h * 0.36, -0.44);
    strut.rotation.x = 0.58;
    strut.castShadow = true;
    group.add(strut);
  });

  return {
    group,
    setNight: (isNight: boolean) => {
      for (const m of frontMats) {
        m.emissiveIntensity = isNight ? 0.72 : 0.05;
      }
    },
  };
}

function addArchitecturalWindow(
  parent: THREE.Group,
  mats: SchoolMaterials,
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  rotY: number,
  opts: { panes?: number; securityBars?: boolean } = {},
): void {
  const panes = opts.panes ?? 3;
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;

  const frameD = 0.24;
  const borderT = 0.085;

  // True 4-sided extruded aluminum surround casing creating crisp shadow reveal
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + borderT * 2, borderT, frameD), mats.mullion);
  topBar.position.set(0, h / 2 + borderT / 2, 0.04);
  const botBar = new THREE.Mesh(new THREE.BoxGeometry(w + borderT * 2, borderT, frameD), mats.mullion);
  botBar.position.set(0, -h / 2 - borderT / 2, 0.04);
  const leftBar = new THREE.Mesh(new THREE.BoxGeometry(borderT, h, frameD), mats.mullion);
  leftBar.position.set(-w / 2 - borderT / 2, 0, 0.04);
  const rightBar = new THREE.Mesh(new THREE.BoxGeometry(borderT, h, frameD), mats.mullion);
  rightBar.position.set(w / 2 + borderT / 2, 0, 0.04);
  g.add(topBar, botBar, leftBar, rightBar);

  // Overhanging upper lintel drip-hood + lower stone windowsill
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.28, 0.1, 0.28), mats.concreteLight);
  lintel.position.set(0, h / 2 + borderT + 0.05, 0.08);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.11, 0.32), mats.concreteLight);
  sill.position.set(0, -h / 2 - borderT - 0.05, 0.1);
  g.add(lintel, sill);

  // Recessed reflective slate glass plane (never self-casts shadow acne onto wall behind)
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mats.glass);
  glass.position.z = 0.045;
  glass.userData.noShadowCast = true;
  g.add(glass);

  // Horizontal upper transom bar + vertical mullions
  const transom = new THREE.Mesh(new THREE.BoxGeometry(w, 0.055, 0.06), mats.mullion);
  transom.position.set(0, h * 0.22, 0.06);
  g.add(transom);

  for (let i = 1; i < panes; i++) {
    const mx = -w / 2 + (w * i) / panes;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.055, h, 0.06), mats.mullion);
    bar.position.set(mx, 0, 0.06);
    g.add(bar);
  }

  // Delicate architectural security grille on ground-floor windows
  if (opts.securityBars) {
    const barCount = Math.max(5, Math.floor(w / 0.26));
    for (let i = 1; i < barCount; i++) {
      const bx = -w / 2 + (w * i) / barCount;
      const rod = new THREE.Mesh(new THREE.BoxGeometry(0.022, h - 0.04, 0.022), mats.steel);
      rod.position.set(bx, 0, 0.13);
      g.add(rod);
    }
    for (const hy of [-h * 0.22, h * 0.12]) {
      const cross = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.024, 0.024), mats.steel);
      cross.position.set(0, hy, 0.13);
      g.add(cross);
    }
  }

  parent.add(g);
}

function addAcOutdoorUnit(
  parent: THREE.Group,
  mats: SchoolMaterials,
  x: number,
  y: number,
  z: number,
  rotY: number,
): void {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;

  const boxMats = [
    mats.acBody,
    mats.acBody,
    mats.acBody,
    mats.acBody,
    mats.acGrille, // Front (+Z) face shows crisp recessed fan grille + louvers
    mats.acBody,
  ];
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.62, 0.36), boxMats);
  box.position.z = 0.22;
  g.add(box);

  // Dark steel L-brackets mounted to wall
  for (const bx of [-0.3, 0.3]) {
    const horiz = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.045, 0.42), mats.steelDark);
    horiz.position.set(bx, -0.33, 0.21);
    const vert = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.28, 0.04), mats.steelDark);
    vert.position.set(bx, -0.45, 0.02);
    g.add(horiz, vert);
  }

  // Insulated black refrigerant pipe curving neatly into wall
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 6), mats.pipeBlack);
  pipe.rotation.z = Math.PI / 2;
  pipe.position.set(0.54, -0.14, 0.12);
  g.add(pipe);

  parent.add(g);
}

function addDetailedSolarHeater(
  parent: THREE.Group,
  mats: SchoolMaterials,
  x: number,
  y: number,
  z: number,
): void {
  const g = new THREE.Group();
  g.position.set(x, y, z);

  // Collector frame tray tilted 34° toward south sun
  const frameW = 2.5;
  const frameL = 1.95;
  const tiltGroup = new THREE.Group();
  tiltGroup.position.set(0, 0.72, 0.16);
  tiltGroup.rotation.x = 0.56;

  const tray = new THREE.Mesh(new THREE.BoxGeometry(frameW, 0.06, frameL), mats.solarFrame);
  tiltGroup.add(tray);

  // 10 distinct glossy dark-blue glass vacuum collector tubes!
  const tubeCount = 10;
  for (let i = 0; i < tubeCount; i++) {
    const tx = -(frameW - 0.32) / 2 + (i / (tubeCount - 1)) * (frameW - 0.32);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, frameL - 0.12, 8), mats.solarTube);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(tx, 0.055, 0);
    tiltGroup.add(tube);
  }
  g.add(tiltGroup);

  // Insulated metallic-silver cylindrical tank + dark end-caps
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, frameW + 0.1, 16), mats.solarTank);
  tank.rotation.z = Math.PI / 2;
  tank.position.set(0, 1.44, -0.62);
  g.add(tank);
  for (const side of [-1, 1] as const) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.06, 16), mats.solarFrame);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(side * (frameW / 2 + 0.04), 1.44, -0.62);
    g.add(cap);
  }

  // Steel A-frame mounting stand
  for (const lx of [-1.02, 1.02]) {
    const rearLeg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.42, 0.06), mats.steelDark);
    rearLeg.position.set(lx, 0.71, -0.62);
    const frontLeg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.06), mats.steelDark);
    frontLeg.position.set(lx, 0.21, 0.92);
    const baseRail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 1.6), mats.steelDark);
    baseRail.position.set(lx, 0.03, 0.15);
    g.add(rearLeg, frontLeg, baseRail);
  }
  parent.add(g);
}

/**
 * Architectural-Grade 1:1 Modular PBR Prototype of `成都市玉林小学` (`yulin_school`):
 * Sleek ~2.75:1 teaching block with true recessed 4-story open corridors, crisp multi-pane windows,
 * weathered concrete portico roof (no toy orange lid), 10-tube solar water heaters, flanged HVAC ducts,
 * louvred AC units with piping, crisp 3D rooftop signage, real architectural self-shadowing, and 360° rear elevation.
 */
export function buildYulinSchool3D(
  b: Building,
  su: number,
  sw: number,
  maxAnisotropy = 8,
): Building3DHandle {
  const mats = getSchoolMaterials(maxAnisotropy);
  const root = new THREE.Group();

  const rotated = sw > su;
  const W = rotated ? sw : su;
  const D = rotated ? su : sw;
  const body = new THREE.Group();
  if (rotated) {
    body.rotation.y = Math.PI / 2;
  }
  root.add(body);

  const stories = 4;
  const floorH = 3.32;
  const basePlinthH = 0.48;
  const roofY = basePlinthH + stories * floorH;
  const parapetH = 0.96;
  const corridorDepth = Math.min(2.05, D * 0.17);
  const wingW = Math.max(4.4, Math.min(5.8, W * 0.165));
  const centerW = Math.max(10, W - wingW * 2);

  // 1. Concrete foundation plinth with stepped drip ledge
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.22, basePlinthH, D + 0.22), mats.concrete);
  plinth.position.set(0, basePlinthH / 2, 0);
  body.add(plinth);

  // 2. Main structural body behind front corridor galleries
  const mainD = D - corridorDepth;
  const mainZ = -corridorDepth / 2;
  const mainVol = new THREE.Mesh(
    new THREE.BoxGeometry(W, stories * floorH, mainD),
    mats.wallTile,
  );
  mainVol.position.set(0, basePlinthH + (stories * floorH) / 2, mainZ);
  body.add(mainVol);

  // 3. Left & Right protruding wing bays framing the 3-bay open corridors
  for (const side of [-1, 1] as const) {
    const wx = side * (W / 2 - wingW / 2);
    const wing = new THREE.Mesh(
      new THREE.BoxGeometry(wingW, stories * floorH, corridorDepth + 0.08),
      mats.wallTile,
    );
    wing.position.set(wx, basePlinthH + (stories * floorH) / 2, D / 2 - corridorDepth / 2);
    body.add(wing);

    // 4 stacked architectural 3-pane windows on each end wing
    const winW = Math.min(3.15, wingW * 0.64);
    for (let fl = 0; fl < stories; fl++) {
      const wy = basePlinthH + fl * floorH + 1.8;
      addArchitecturalWindow(body, mats, winW, 1.72, wx, wy, D / 2 + 0.02, 0, {
        panes: 3,
        securityBars: fl === 0,
      });
    }
  }

  // 4. Recessed Corridor Back Wall (cream upper plaster + lower stone-grey dado wainscot per floor)
  const backZ = D / 2 - corridorDepth + 0.03;
  const corrUpper = new THREE.Mesh(new THREE.PlaneGeometry(centerW, stories * floorH), mats.corridorUpper);
  corrUpper.position.set(0, basePlinthH + (stories * floorH) / 2, backZ);
  body.add(corrUpper);

  // 5. 4-Story Open 3-Bay Exterior Corridors (slabs, deep shaded soffits, tiled parapets + coping + steel balusters, doors, windows, ceiling lamps)
  const bayCount = 3;
  const bayW = centerW / bayCount;
  const colW = 0.54;

  for (let fl = 0; fl < stories; fl++) {
    const flBottom = basePlinthH + fl * floorH;
    const flTop = flBottom + floorH;

    // Lower corridor wainscot strip along classroom wall
    const dado = new THREE.Mesh(new THREE.PlaneGeometry(centerW, 1.15), mats.corridorDado);
    dado.position.set(0, flBottom + 0.58, backZ + 0.01);
    body.add(dado);

    // Walkway floor slab + overhanging drip edge + dark shaded corridor soffit above
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(centerW + 0.14, 0.24, corridorDepth + 0.08),
      mats.concreteLight,
    );
    slab.position.set(0, flTop - 0.12, D / 2 - corridorDepth / 2);
    body.add(slab);

    const soffit = new THREE.Mesh(new THREE.PlaneGeometry(centerW, corridorDepth), mats.corridorCeiling);
    soffit.rotation.x = Math.PI / 2;
    soffit.position.set(0, flTop - 0.245, D / 2 - corridorDepth / 2);
    body.add(soffit);

    // Upper-floor tiled waist parapet + stone coping cap + stainless safety rail with vertical balusters
    if (fl >= 1) {
      const paraH = 0.94;
      const para = new THREE.Mesh(new THREE.BoxGeometry(centerW, paraH, 0.22), mats.wallParapet);
      para.position.set(0, flBottom + paraH / 2, D / 2 - 0.11);
      body.add(para);

      const paraCap = new THREE.Mesh(new THREE.BoxGeometry(centerW + 0.04, 0.07, 0.28), mats.concreteLight);
      paraCap.position.set(0, flBottom + paraH + 0.035, D / 2 - 0.11);
      body.add(paraCap);

      const railY = flBottom + paraH + 0.26;
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(centerW, 0.04, 0.045), mats.steel);
      topRail.position.set(0, railY, D / 2 - 0.11);
      body.add(topRail);

      // Vertical rail stanchions every ~1.6m
      const postCount = Math.max(6, Math.floor(centerW / 1.6));
      for (let pi = 1; pi < postCount; pi++) {
        const px = -centerW / 2 + (pi / postCount) * centerW;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.22, 0.032), mats.steel);
        post.position.set(px, flBottom + paraH + 0.15, D / 2 - 0.11);
        body.add(post);
      }
    }

    // Classroom door (with glass transom & doorplate), wide 3-pane window, and corridor ceiling lamp per bay
    for (let bi = 0; bi < bayCount; bi++) {
      const bx = -centerW / 2 + (bi + 0.5) * bayW;

      // Flush corridor ceiling light panel
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.04, 0.28), mats.ceilingLamp);
      lamp.position.set(bx, flTop - 0.26, D / 2 - corridorDepth * 0.52);
      body.add(lamp);

      if (!(fl === 0 && bi === 1)) {
        const doorX = bx - bayW * 0.31;
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.38, 0.1), mats.doorFrame);
        frame.position.set(doorX, flBottom + 1.19, backZ + 0.04);
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.04, 1.98, 0.06), mats.doorWood);
        leaf.position.set(doorX, flBottom + 0.99, backZ + 0.07);
        const transomGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.32), mats.glass);
        transomGlass.position.set(doorX, flBottom + 2.16, backZ + 0.095);
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.14, 0.06), mats.steel);
        handle.position.set(doorX + 0.38, flBottom + 1.02, backZ + 0.11);
        const signPlate = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.03), mats.mullion);
        signPlate.position.set(doorX - 0.78, flBottom + 1.65, backZ + 0.04);
        body.add(frame, leaf, transomGlass, handle, signPlate);

        const cWinW = Math.min(3.9, bayW * 0.54);
        addArchitecturalWindow(body, mats, cWinW, 1.56, bx + bayW * 0.14, flBottom + 1.82, backZ + 0.05, 0, {
          panes: 3,
        });
      }
    }
  }

  // Structural tiled corridor piers separating the 3 bays
  for (let ci = 1; ci < bayCount; ci++) {
    const cx = -centerW / 2 + ci * bayW;
    const col = new THREE.Mesh(new THREE.BoxGeometry(colW, stories * floorH, 0.52), mats.wallTile);
    col.position.set(cx, basePlinthH + (stories * floorH) / 2, D / 2 - 0.26);
    body.add(col);
  }

  // 6. Crisp Muted Terracotta Horizontal Floor Trim Bands (`砖红楼层腰线`) wrapping ALL 4 FACADES
  for (let fl = 1; fl <= stories; fl++) {
    const bandY = basePlinthH + fl * floorH - 0.14;
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(W + 0.14, 0.26, D + 0.14),
      mats.terracotta,
    );
    band.position.set(0, bandY, 0);
    body.add(band);
  }

  // 7. Authentic Entrance Portico (`门廊雨棚`): Weathered concrete flat slab roof + cream-tiled coping + twin pillars + 4 granite steps
  const portW = Math.min(7.8, bayW * 1.05);
  const portD = 2.85;
  const portH = floorH + 0.22;
  const portZ = D / 2 + portD / 2;

  // Main tiled fascia beam + recessed concrete flat roof deck (NO plastic orange roof!)
  const fasciaH = 0.52;
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(portW, fasciaH, portD), mats.wallTile);
  fascia.position.set(0, basePlinthH + portH - fasciaH / 2, portZ);
  const portDeck = new THREE.Mesh(new THREE.BoxGeometry(portW - 0.44, 0.08, portD - 0.44), mats.roofConcrete);
  portDeck.position.set(0, basePlinthH + portH + 0.01, portZ);
  const portCoping = new THREE.Mesh(new THREE.BoxGeometry(portW + 0.08, 0.08, portD + 0.08), mats.concreteLight);
  portCoping.position.set(0, basePlinthH + portH + 0.04, portZ);
  const portSoffit = new THREE.Mesh(new THREE.PlaneGeometry(portW - 0.16, portD - 0.12), mats.corridorCeiling);
  portSoffit.rotation.x = Math.PI / 2;
  portSoffit.position.set(0, basePlinthH + portH - fasciaH - 0.01, portZ);
  body.add(fascia, portDeck, portCoping, portSoffit);

  // Twin recessed portico downlights
  for (const lx of [-portW * 0.22, portW * 0.22]) {
    const dl = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.04, 0.45), mats.ceilingLamp);
    dl.position.set(lx, basePlinthH + portH - fasciaH - 0.02, portZ);
    body.add(dl);
  }

  // Twin tiled square columns with concrete base plinths & capitals
  for (const side of [-1, 1] as const) {
    const px = side * (portW / 2 - 0.48);
    const pz = D / 2 + portD - 0.46;
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.64, portH - fasciaH, 0.64), mats.wallTile);
    pil.position.set(px, basePlinthH + (portH - fasciaH) / 2, pz);
    const pilBase = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.26, 0.76), mats.concrete);
    pilBase.position.set(px, basePlinthH + 0.13, pz);
    const pilCap = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.14, 0.74), mats.concreteLight);
    pilCap.position.set(px, basePlinthH + portH - fasciaH - 0.07, pz);
    body.add(pil, pilBase, pilCap);
  }

  // 4 wide granite entrance steps + stainless steel side stair railings with stanchions
  for (let s = 0; s < 4; s++) {
    const stepH = basePlinthH / 4;
    const stepD = portD + 0.4 + s * 0.34;
    const step = new THREE.Mesh(
      new THREE.BoxGeometry(portW + 0.24, stepH, stepD),
      s % 2 === 0 ? mats.concreteLight : mats.concrete,
    );
    step.position.set(0, (3 - s) * stepH + stepH / 2, D / 2 + stepD / 2 - 0.15);
    body.add(step);
  }
  for (const side of [-1, 1] as const) {
    const rx = side * (portW / 2 - 0.12);
    const topR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, portD + 0.9), mats.steel);
    topR.position.set(rx, basePlinthH + 0.76, D / 2 + (portD + 0.7) / 2);
    body.add(topR);
    for (const pz of [D / 2 + 0.35, D / 2 + portD * 0.55, D / 2 + portD + 0.65]) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.85, 0.04), mats.steel);
      st.position.set(rx, basePlinthH + 0.34, pz);
      body.add(st);
    }
  }

  // 4-panel recessed glass double entrance doors + push bars + framed honor plaques
  const entryZ = backZ + 0.06;
  const entryW = portW * 0.64;
  const entryGlass = new THREE.Mesh(new THREE.BoxGeometry(entryW, 2.62, 0.1), mats.glass);
  entryGlass.position.set(0, basePlinthH + 1.31, entryZ);
  body.add(entryGlass);
  for (const frac of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const mull = new THREE.Mesh(new THREE.BoxGeometry(0.075, 2.66, 0.15), mats.mullion);
    mull.position.set(entryW * frac, basePlinthH + 1.33, entryZ + 0.02);
    body.add(mull);
  }
  const entryTransom = new THREE.Mesh(new THREE.BoxGeometry(entryW + 0.12, 0.08, 0.16), mats.mullion);
  entryTransom.position.set(0, basePlinthH + 2.15, entryZ + 0.02);
  body.add(entryTransom);
  for (const hx of [-entryW * 0.12, entryW * 0.12]) {
    const pushBar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.04, 0.08), mats.steel);
    pushBar.position.set(hx, basePlinthH + 1.05, entryZ + 0.09);
    body.add(pushBar);
  }
  for (const side of [-1, 1] as const) {
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.56, 0.05), mats.plaqueMat);
    plaque.position.set(side * (entryW * 0.65), basePlinthH + 1.56, entryZ + 0.04);
    body.add(plaque);
  }

  // 8. Rooftop Slab, Parapet Wall with Coping, Stairwell Penthouse, Flanged HVAC Ducts & Dual 10-Tube Solar Heaters
  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(W - 0.5, 0.16, D - 0.5), mats.roofConcrete);
  roofDeck.position.set(0, roofY + 0.08, 0);
  body.add(roofDeck);

  const paraT = 0.36;
  const addPara = (pw: number, pd: number, px: number, pz: number) => {
    const pMesh = new THREE.Mesh(new THREE.BoxGeometry(pw, parapetH, pd), mats.wallTile);
    pMesh.position.set(px, roofY + parapetH / 2, pz);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.1, 0.11, pd + 0.1), mats.concreteLight);
    cap.position.set(px, roofY + parapetH + 0.055, pz);
    body.add(pMesh, cap);
  };
  addPara(W, paraT, 0, D / 2 - paraT / 2);
  addPara(W, paraT, 0, -D / 2 + paraT / 2);
  addPara(paraT, D - paraT * 2, -W / 2 + paraT / 2, 0);
  addPara(paraT, D - paraT * 2, W / 2 - paraT / 2, 0);

  // Stairwell penthouse room (`楼梯间机房`) with overhanging cornice & recessed steel door
  const phW = Math.min(5.2, W * 0.16);
  const phD = Math.min(4.0, D * 0.34);
  const phH = 3.05;
  const phX = -W * 0.03;
  const phZ = -D * 0.18;
  const penthouse = new THREE.Mesh(new THREE.BoxGeometry(phW, phH, phD), mats.wallTile);
  penthouse.position.set(phX, roofY + phH / 2, phZ);
  const phCap = new THREE.Mesh(new THREE.BoxGeometry(phW + 0.36, 0.22, phD + 0.36), mats.concreteLight);
  phCap.position.set(phX, roofY + phH + 0.11, phZ);
  const phRoof = new THREE.Mesh(new THREE.BoxGeometry(phW + 0.1, 0.06, phD + 0.1), mats.roofConcrete);
  phRoof.position.set(phX, roofY + phH + 0.23, phZ);
  const phDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.16, 2.15, 0.12), mats.doorFrame);
  phDoorFrame.position.set(phX - 0.55, roofY + 1.08, phZ + phD / 2 + 0.04);
  const phDoor = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.02, 0.08), mats.concrete);
  phDoor.position.set(phX - 0.55, roofY + 1.04, phZ + phD / 2 + 0.07);
  body.add(penthouse, phCap, phRoof, phDoorFrame, phDoor);

  // Galvanized steel HVAC ductwork with flanged joints beside penthouse
  const ductBaseX = phX + phW / 2 + 0.2;
  const duct1 = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.56, 0.66), mats.ductMetal);
  duct1.position.set(ductBaseX + 1.5, roofY + 0.44, phZ + 0.15);
  const duct2 = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.56, 2.4), mats.ductMetal);
  duct2.position.set(ductBaseX + 2.8, roofY + 0.44, phZ + 1.15);
  const ductBox = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 1.05), mats.ductMetal);
  ductBox.position.set(ductBaseX + 0.55, roofY + 0.56, phZ + 0.15);
  body.add(duct1, duct2, ductBox);
  for (const fx of [ductBaseX + 1.3, ductBaseX + 2.3]) {
    const flange = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.66, 0.76), mats.steelDark);
    flange.position.set(fx, roofY + 0.44, phZ + 0.15);
    body.add(flange);
  }

  // Dual 10-tube solar water heaters (guaranteed >= 2.9m spacing) + rooftop chiller unit
  const solarGap = Math.max(2.95, W * 0.11);
  const solarX1 = Math.max(phX + phW / 2 + 4.0, W * 0.17);
  addDetailedSolarHeater(body, mats, solarX1, roofY + 0.16, phZ + 0.45);
  if (solarX1 + solarGap + 1.5 < W / 2 - 0.8) {
    addDetailedSolarHeater(body, mats, solarX1 + solarGap, roofY + 0.16, phZ + 0.45);
  }
  const roofChiller = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.05, 0.95), mats.acGrille);
  roofChiller.position.set(Math.min(W / 2 - 1.3, solarX1 + solarGap + 2.5), roofY + 0.68, phZ + 0.45);
  body.add(roofChiller);

  // 9. Decoupled Crisp 3D Rooftop Signage (`成都市玉林小学`) anchored along front roof parapet
  const signText = b.id === 'scenery_yulin_school_2' ? '玉林小学实验楼' : '成都市玉林小学';
  const signage = createRooftopLetterSignage3D(signText, {
    letterHeightM: Math.min(2.15, Math.max(1.65, W * 0.056)),
    letterDepthM: 0.26,
    frontHex: '#cc2e22',
  });
  signage.group.position.set(0, roofY + parapetH + 0.08, D / 2 - 0.54);
  body.add(signage.group);

  // 10. Side Facades (`-X` and `+X`): Recessed windows + Detailed 3D AC units with fan grilles & pipes
  for (const side of [-1, 1] as const) {
    const sx = side * (W / 2 + 0.02);
    const rotY = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    for (let fl = 0; fl < stories; fl++) {
      const wy = basePlinthH + fl * floorH + 1.8;
      addArchitecturalWindow(body, mats, 1.95, 1.68, sx, wy, -D * 0.05, rotY, {
        panes: 2,
        securityBars: fl === 0,
      });
    }
    if (side > 0) {
      for (const az of [-D * 0.3, -D * 0.15, D * 0.04]) {
        addAcOutdoorUnit(body, mats, sx, basePlinthH + 1.12, az, rotY);
      }
      addAcOutdoorUnit(body, mats, sx, basePlinthH + 1 * floorH + 1.12, D * 0.2, rotY);
      addAcOutdoorUnit(body, mats, sx, basePlinthH + 2 * floorH + 1.12, D * 0.2, rotY);
    } else {
      addAcOutdoorUnit(body, mats, sx, basePlinthH + 1 * floorH + 1.12, D * 0.18, rotY);
      addAcOutdoorUnit(body, mats, sx, basePlinthH + 2 * floorH + 1.12, D * 0.18, rotY);
    }
  }

  // 11. Complete 360° Rear Facade (`-Z`): Symmetrical recessed 3-pane windows + rainwater downspouts with wall clamps
  const rearWinCols = Math.max(5, Math.floor((W - 4.4) / 4.8));
  const rearSpan = W - 4.6;
  for (let fl = 0; fl < stories; fl++) {
    const wy = basePlinthH + fl * floorH + 1.8;
    for (let ci = 0; ci < rearWinCols; ci++) {
      const rx = -rearSpan / 2 + (ci + 0.5) * (rearSpan / rearWinCols);
      addArchitecturalWindow(body, mats, 2.5, 1.65, rx, wy, -D / 2 - 0.02, Math.PI, {
        panes: 3,
        securityBars: fl === 0,
      });
    }
  }
  for (const side of [-1, 1] as const) {
    const px = side * (W / 2 - 0.45);
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, roofY, 8), mats.steelDark);
    pipe.position.set(px, roofY / 2, -D / 2 - 0.12);
    body.add(pipe);
    for (let fl = 1; fl <= stories; fl++) {
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.22), mats.steelDark);
      clamp.position.set(px, basePlinthH + fl * floorH - 0.4, -D / 2 - 0.08);
      body.add(clamp);
    }
  }

  // Batch school sub-meshes by material (drops ~450 draw calls -> ~14 per school building) while keeping shadows on primary volumes
  body.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const noCast = Boolean(obj.userData.noShadowCast) || obj.geometry instanceof THREE.PlaneGeometry;
      obj.castShadow = !noCast;
      obj.receiveShadow = !Boolean(obj.userData.noShadowCast);
    }
  });
  mergeGroupByMaterial(body);
  root.traverse((obj) => {
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
  });

  return {
    group: root,
    setNight: (isNight: boolean) => {
      signage.setNight(isNight);
      mats.glass.emissive.setHex(isNight ? 0xffe4a8 : 0x000000);
      mats.glass.emissiveIntensity = isNight ? 0.34 : 0;
      mats.ceilingLamp.emissiveIntensity = isNight ? 1.2 : 0.12;
    },
    setCutaway: () => {
      // Scenery school building has no interior cutaway
    },
  };
}
