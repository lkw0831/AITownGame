import * as THREE from 'three';
import { screenToIso, type Building } from '@aitown/shared';
import { makePbrMaterial } from './pbrMaterials.js';

export interface Building3DHandle {
  group: THREE.Group;
  shellGroup: THREE.Group;
  interiorGroup: THREE.Group | null;
  windowMats: THREE.MeshStandardMaterial[];
  setNight: (isNight: boolean) => void;
  setCutaway: (open: boolean) => void;
}

interface BuildingMaterialKit {
  tileWall: THREE.MeshStandardMaterial;
  plasterWall: THREE.MeshStandardMaterial;
  warmOchreWall: THREE.MeshStandardMaterial;
  brickRed: THREE.MeshStandardMaterial;
  brickGrey: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  darkConcrete: THREE.MeshStandardMaterial;
  roofTilesGrey: THREE.MeshStandardMaterial;
  roofTilesGreen: THREE.MeshStandardMaterial;
  terracottaTrim: THREE.MeshStandardMaterial;
  officeGlass: THREE.MeshStandardMaterial;
  officeFrame: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  acWhite: THREE.MeshStandardMaterial;
  awningRed: THREE.MeshStandardMaterial;
  awningGreen: THREE.MeshStandardMaterial;
  awningBlue: THREE.MeshStandardMaterial;
  windowDay: THREE.MeshStandardMaterial;
  windowShopWarm: THREE.MeshStandardMaterial;
  lanternRed: THREE.MeshStandardMaterial;
  interiorFloor: THREE.MeshStandardMaterial;
  interiorWall: THREE.MeshStandardMaterial;
  woodMat: THREE.MeshStandardMaterial;
  aoSkirtTex: THREE.CanvasTexture;
}

const kitCache = new WeakMap<object, BuildingMaterialKit>();
let sharedKit: BuildingMaterialKit | null = null;
const signTexCache = new Map<string, THREE.CanvasTexture>();
let pandaMuralTex: THREE.CanvasTexture | null = null;

function makeStorefrontTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Dark warm interior depth behind glass
  const bg = ctx.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#3a2d20');
  bg.addColorStop(0.55, '#59422c');
  bg.addColorStop(1, '#2a221c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 256);

  // Warm interior ceiling pendant lights & subtle shelf/table silhouettes
  for (const lx of [84, 256, 428]) {
    const glow = ctx.createRadialGradient(lx, 46, 4, lx, 64, 88);
    glow.addColorStop(0, 'rgba(255, 224, 156, 0.78)');
    glow.addColorStop(0.45, 'rgba(255, 196, 112, 0.25)');
    glow.addColorStop(1, 'rgba(255, 180, 90, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(lx - 90, 0, 180, 180);
  }
  ctx.fillStyle = 'rgba(26, 18, 12, 0.55)';
  ctx.fillRect(24, 148, 148, 96);
  ctx.fillRect(340, 148, 148, 96);
  // Subtle interior merchandise / table highlights
  ctx.fillStyle = 'rgba(230, 195, 140, 0.28)';
  for (let y = 162; y < 236; y += 22) {
    ctx.fillRect(34, y, 128, 7);
    ctx.fillRect(350, y, 128, 7);
  }

  // Subtle diagonal sky reflection streaks across glass panes
  ctx.fillStyle = 'rgba(195, 218, 236, 0.16)';
  ctx.beginPath();
  ctx.moveTo(40, 0);
  ctx.lineTo(130, 0);
  ctx.lineTo(60, 256);
  ctx.lineTo(0, 256);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(310, 0);
  ctx.lineTo(390, 0);
  ctx.lineTo(320, 256);
  ctx.lineTo(240, 256);
  ctx.fill();

  // Crisp dark-aluminum architectural mullions & central double glass entrance door
  ctx.strokeStyle = '#2d333b';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 502, 246);
  // Vertical mullions separating display windows & double door
  for (const vx of [178, 256, 334]) {
    ctx.beginPath();
    ctx.moveTo(vx, 0);
    ctx.lineTo(vx, 256);
    ctx.stroke();
  }
  // Transom horizontal bar
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, 62);
  ctx.lineTo(512, 62);
  ctx.stroke();
  // Kickplate at bottom
  ctx.fillStyle = '#383e46';
  ctx.fillRect(0, 234, 512, 22);
  // Stainless vertical push handles on double doors
  ctx.fillStyle = '#d4dae0';
  ctx.fillRect(241, 130, 5, 42);
  ctx.fillRect(266, 130, 5, 42);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWindowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  // Cool sky-reflective residential glass pane
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#5a738a');
  g.addColorStop(0.5, '#3e5266');
  g.addColorStop(1, '#2d3c4c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle light curtain on left side
  ctx.fillStyle = 'rgba(226, 220, 206, 0.28)';
  ctx.fillRect(8, 8, 30, 112);

  // Diagonal reflection sheen
  ctx.fillStyle = 'rgba(220, 236, 250, 0.18)';
  ctx.beginPath();
  ctx.moveTo(56, 0);
  ctx.lineTo(92, 0);
  ctx.lineTo(44, 128);
  ctx.lineTo(14, 128);
  ctx.fill();

  // Aluminum outer frame + sliding center bar
  ctx.strokeStyle = '#c5ccd2';
  ctx.lineWidth = 7;
  ctx.strokeRect(3.5, 3.5, 121, 121);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(64, 0);
  ctx.lineTo(64, 128);
  ctx.moveTo(0, 36);
  ctx.lineTo(128, 36);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAoSkirtTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 24, 64, 64, 64);
  grad.addColorStop(0, 'rgba(18, 22, 28, 0.44)');
  grad.addColorStop(0.7, 'rgba(18, 22, 28, 0.28)');
  grad.addColorStop(1, 'rgba(18, 22, 28, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSignTexture(
  text: string,
  bg: string,
  fg: string,
  border?: string,
  subtext?: string,
): THREE.CanvasTexture {
  const key = `${text}|${bg}|${fg}|${border ?? ''}|${subtext ?? ''}`;
  const cached = signTexCache.get(key);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 112;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, c.width - 10, c.height - 10);
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (subtext) {
    ctx.font = '700 44px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(text, 256, 44);
    ctx.font = '600 20px "PingFang SC", sans-serif';
    ctx.globalAlpha = 0.85;
    ctx.fillText(subtext, 256, 86);
    ctx.globalAlpha = 1;
  } else {
    ctx.font = '700 50px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(text, 256, 58);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  signTexCache.set(key, tex);
  return tex;
}

function getPandaMuralTexture(): THREE.CanvasTexture {
  if (pandaMuralTex) return pandaMuralTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Authentic Chengdu Yulin giant panda & bamboo gable wall mural (inspired by user Photo 1)
  const bg = ctx.createLinearGradient(0, 0, 0, 512);
  bg.addColorStop(0, '#eef2e6');
  bg.addColorStop(1, '#dce5d4');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 512);

  // Lush bamboo stalks
  ctx.strokeStyle = '#3f8446';
  ctx.lineWidth = 10;
  for (const bx of [54, 198, 224]) {
    ctx.beginPath();
    ctx.moveTo(bx, 512);
    ctx.lineTo(bx - 12, 60);
    ctx.stroke();
  }
  // Bamboo leaves
  ctx.fillStyle = '#4e9b52';
  for (let i = 0; i < 24; i++) {
    const lx = 24 + ((i * 59) % 210);
    const ly = 80 + ((i * 37) % 360);
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate((i % 2 === 0 ? 1 : -1) * 0.55);
    ctx.beginPath();
    ctx.ellipse(0, 0, 26, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Giant Panda climbing bamboo
  // Body
  ctx.fillStyle = '#1f2328';
  ctx.beginPath();
  ctx.ellipse(116, 268, 62, 54, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8faf8';
  ctx.beginPath();
  ctx.ellipse(126, 252, 46, 42, 0, 0, Math.PI * 2);
  ctx.fill();
  // Head
  ctx.fillStyle = '#fbfcfa';
  ctx.beginPath();
  ctx.arc(138, 178, 48, 0, Math.PI * 2);
  ctx.fill();
  // Ears
  ctx.fillStyle = '#1d2126';
  ctx.beginPath();
  ctx.arc(100, 140, 16, 0, Math.PI * 2);
  ctx.arc(174, 144, 16, 0, Math.PI * 2);
  ctx.fill();
  // Eye patches + eyes
  ctx.beginPath();
  ctx.ellipse(122, 176, 13, 10, -0.3, 0, Math.PI * 2);
  ctx.ellipse(158, 180, 13, 10, 0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(124, 174, 3.5, 0, Math.PI * 2);
  ctx.arc(156, 178, 3.5, 0, Math.PI * 2);
  ctx.fill();
  // Nose & paw
  ctx.fillStyle = '#1d2126';
  ctx.beginPath();
  ctx.ellipse(140, 194, 8, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(86, 212, 22, 14, 0.4, 0, Math.PI * 2);
  ctx.fill();

  // Hibiscus flowers at bottom (Chengdu city flower 芙蓉花)
  for (const [fx, fy, col] of [
    [92, 396, '#e2768c'],
    [162, 424, '#ec93a4'],
    [122, 452, '#d8617a'],
  ] as const) {
    ctx.fillStyle = col;
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(fx + Math.cos(a) * 14, fy + Math.sin(a) * 14, 13, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f5d469';
    ctx.beginPath();
    ctx.arc(fx, fy, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  pandaMuralTex = new THREE.CanvasTexture(c);
  pandaMuralTex.colorSpace = THREE.SRGBColorSpace;
  return pandaMuralTex;
}

function getBuildingKit(maxAnisotropy: number): BuildingMaterialKit {
  if (sharedKit) return sharedKit;
  const shopTex = makeStorefrontTexture();
  const winTex = makeWindowTexture();
  sharedKit = {
    tileWall: makePbrMaterial('facade_tile', {
      repeatX: 4,
      repeatY: 3,
      color: 0xf4f2ec,
      roughness: 0.86,
      normalScale: 0.6,
      maxAnisotropy,
    }),
    plasterWall: makePbrMaterial('facade_plaster', {
      repeatX: 3,
      repeatY: 3,
      color: 0xf5f0e6,
      roughness: 0.88,
      normalScale: 0.45,
      maxAnisotropy,
    }),
    warmOchreWall: makePbrMaterial('facade_plaster', {
      repeatX: 3,
      repeatY: 3,
      color: 0xebd9be,
      roughness: 0.88,
      normalScale: 0.45,
      maxAnisotropy,
    }),
    brickRed: makePbrMaterial('brick_red', {
      repeatX: 4,
      repeatY: 2.5,
      color: 0xdca58f,
      roughness: 0.88,
      normalScale: 0.78,
      maxAnisotropy,
    }),
    brickGrey: makePbrMaterial('brick_grey', {
      repeatX: 4,
      repeatY: 2.5,
      color: 0xd4d8dc,
      roughness: 0.9,
      normalScale: 0.72,
      maxAnisotropy,
    }),
    concrete: makePbrMaterial('concrete', {
      repeatX: 3,
      repeatY: 2,
      color: 0xdce0e4,
      roughness: 0.88,
      normalScale: 0.45,
      maxAnisotropy,
    }),
    darkConcrete: makePbrMaterial('concrete', {
      repeatX: 3,
      repeatY: 2,
      color: 0x9aa0a8,
      roughness: 0.9,
      normalScale: 0.45,
      maxAnisotropy,
    }),
    roofTilesGrey: makePbrMaterial('roof_tiles', {
      repeatX: 5,
      repeatY: 3,
      color: 0x9ba4ac,
      roughness: 0.84,
      normalScale: 0.72,
      maxAnisotropy,
    }),
    roofTilesGreen: makePbrMaterial('roof_tiles', {
      repeatX: 5,
      repeatY: 3,
      color: 0x89ab98,
      roughness: 0.82,
      normalScale: 0.7,
      maxAnisotropy,
    }),
    terracottaTrim: new THREE.MeshStandardMaterial({ color: 0xb5654f, roughness: 0.8 }),
    officeGlass: new THREE.MeshStandardMaterial({
      map: winTex,
      color: 0xc2d8eb,
      roughness: 0.22,
      metalness: 0.35,
      emissive: 0x162433,
      emissiveIntensity: 0.15,
    }),
    officeFrame: new THREE.MeshStandardMaterial({ color: 0x525b66, roughness: 0.48, metalness: 0.38 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x383f48, roughness: 0.52, metalness: 0.45 }),
    acWhite: new THREE.MeshStandardMaterial({ color: 0xe6eaee, roughness: 0.6 }),
    awningRed: new THREE.MeshStandardMaterial({ color: 0xb33e32, roughness: 0.8 }),
    awningGreen: new THREE.MeshStandardMaterial({ color: 0x357a54, roughness: 0.8 }),
    awningBlue: new THREE.MeshStandardMaterial({ color: 0x306394, roughness: 0.8 }),
    windowDay: new THREE.MeshStandardMaterial({
      map: winTex,
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.22,
      emissive: 0x262118,
      emissiveIntensity: 0.1,
    }),
    windowShopWarm: new THREE.MeshStandardMaterial({
      map: shopTex,
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.15,
      emissive: 0xffd28c,
      emissiveMap: shopTex,
      emissiveIntensity: 0.24,
    }),
    lanternRed: new THREE.MeshStandardMaterial({
      color: 0xd93025,
      emissive: 0xff3b20,
      emissiveIntensity: 0.7,
      roughness: 0.5,
    }),
    interiorFloor: new THREE.MeshStandardMaterial({ color: 0xd8cebc, roughness: 0.82 }),
    interiorWall: new THREE.MeshStandardMaterial({ color: 0xede7db, roughness: 0.88 }),
    woodMat: new THREE.MeshStandardMaterial({ color: 0x8a603e, roughness: 0.78 }),
    aoSkirtTex: makeAoSkirtTexture(),
  };
  kitCache.set(sharedKit, sharedKit);
  return sharedKit;
}

const SHOP_POOL: ReadonlyArray<{ text: string; bg: string; fg: string; awning: 'red' | 'green' | 'blue' }> = [
  { text: '老字号牛肉面', bg: '#8f2c22', fg: '#fbe4a8', awning: 'red' },
  { text: '玉林水果百货', bg: '#256b45', fg: '#f4f8f4', awning: 'green' },
  { text: '老成都串串香', bg: '#9b2b20', fg: '#ffe7a6', awning: 'red' },
  { text: '社区老茶馆', bg: '#4e3424', fg: '#f6e1b8', awning: 'green' },
  { text: '川味卤菜熟食', bg: '#7f2f1e', fg: '#ffdf9e', awning: 'red' },
  { text: '便民大药房', bg: '#1e6353', fg: '#ffffff', awning: 'green' },
  { text: '精剪理发店', bg: '#244b78', fg: '#edf4ff', awning: 'blue' },
  { text: '干杂副食店', bg: '#3f5a38', fg: '#f6f2d8', awning: 'green' },
];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildingFootprintMetric(b: Building): { u0: number; w0: number; u1: number; w1: number } {
  if (b.basePolygon && b.basePolygon.length >= 3) {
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
    return { u0, w0, u1, w1 };
  }
  const c = screenToIso(b.x, b.y);
  const hw = Math.max(5, (b.width * b.scale) / 84);
  return { u0: c.u - hw, w0: c.w - 6, u1: c.u + hw, w1: c.w + 2 };
}

function addPitchedRoof(
  parent: THREE.Group,
  su: number,
  sw: number,
  yBase: number,
  ridgeH: number,
  roofMat: THREE.Material,
  gableMat: THREE.Material,
): void {
  const halfW = sw / 2 + 0.35;
  const slopeLen = Math.hypot(halfW, ridgeH);
  const slopeAngle = Math.atan2(ridgeH, halfW);
  const overhangU = su + 0.6;

  // Front (+Z) & Back (-Z) roof slopes
  for (const side of [-1, 1] as const) {
    const slope = new THREE.Mesh(new THREE.BoxGeometry(overhangU, 0.18, slopeLen), roofMat);
    slope.position.set(0, yBase + ridgeH / 2, (side * halfW) / 2);
    slope.rotation.x = side * slopeAngle;
    slope.castShadow = true;
    slope.receiveShadow = true;
    parent.add(slope);
  }

  // Triangular gable ends (left & right)
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-sw / 2, 0);
  gableShape.lineTo(sw / 2, 0);
  gableShape.lineTo(0, ridgeH);
  gableShape.closePath();
  const gableGeo = new THREE.ShapeGeometry(gableShape);
  for (const side of [-1, 1] as const) {
    const gable = new THREE.Mesh(gableGeo, gableMat);
    gable.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    gable.position.set(side * (su / 2), yBase, 0);
    parent.add(gable);
  }
}

function addRooftopDetails(parent: THREE.Group, su: number, sw: number, yRoof: number, kit: BuildingMaterialKit, seed: number): void {
  // Perimeter concrete parapet wall
  const pH = 0.85;
  const pT = 0.28;
  for (const z of [-sw / 2 + pT / 2, sw / 2 - pT / 2]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(su, pH, pT), kit.concrete);
    p.position.set(0, yRoof + pH / 2, z);
    p.castShadow = true;
    parent.add(p);
  }
  for (const x of [-su / 2 + pT / 2, su / 2 - pT / 2]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(pT, pH, sw - pT * 2), kit.concrete);
    p.position.set(x, yRoof + pH / 2, 0);
    p.castShadow = true;
    parent.add(p);
  }

  // Rooftop stair bulkhead
  const stairW = Math.min(4.2, su * 0.22);
  const stairD = Math.min(3.4, sw * 0.35);
  const stair = new THREE.Mesh(new THREE.BoxGeometry(stairW, 2.3, stairD), kit.concrete);
  stair.position.set(((seed % 3) - 1) * (su * 0.22), yRoof + 1.15, -sw * 0.14);
  stair.castShadow = true;
  stair.receiveShadow = true;
  parent.add(stair);

  // Stainless steel water tank + solar water heater (classic Chengdu rooftop silhouette)
  const tank = new THREE.Mesh(
    new THREE.CylinderGeometry(0.65, 0.65, 1.5, 10),
    new THREE.MeshStandardMaterial({ color: 0xb6bec6, metalness: 0.65, roughness: 0.32 }),
  );
  tank.position.set(-su * 0.26, yRoof + 0.95, sw * 0.14);
  tank.castShadow = true;
  parent.add(tank);

  if (su >= 16) {
    const solarPanel = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 0.1, 1.35),
      new THREE.MeshStandardMaterial({ color: 0x28384a, metalness: 0.5, roughness: 0.28 }),
    );
    solarPanel.position.set(su * 0.24, yRoof + 0.82, sw * 0.12);
    solarPanel.rotation.x = 0.42;
    parent.add(solarPanel);
  }
}

function addUpperFloorFacade(
  parent: THREE.Group,
  su: number,
  sw: number,
  yStart: number,
  storiesAbove1F: number,
  floorH: number,
  kit: BuildingMaterialKit,
  opts: {
    hasBalconies: boolean;
    hasTerracottaBand: boolean;
    isOffice?: boolean;
    isHighrise?: boolean;
    seed: number;
  },
): void {
  const baySpacing = opts.isOffice ? 2.6 : 4.2;
  const cols = Math.max(2, Math.floor((su - 2.2) / baySpacing));
  const usableU = su - 2.4;
  const stepU = cols > 1 ? usableU / cols : usableU;
  const winW = opts.isOffice ? 2.1 : Math.min(2.2, stepU * 0.56);
  const winH = opts.isOffice ? floorH * 0.68 : 1.48;
  const winMat = opts.isOffice ? kit.officeGlass : kit.windowDay;

  for (let fl = 0; fl < storiesAbove1F; fl++) {
    const fy = yStart + fl * floorH;

    // Optional horizontal terracotta / concrete cornice band (like Photo 5 #1)
    if (opts.hasTerracottaBand) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(su + 0.18, 0.26, sw + 0.18), kit.terracottaTrim);
      band.position.set(0, fy + 0.12, 0);
      parent.add(band);
    }

    for (let c = 0; c < cols; c++) {
      const cx = -usableU / 2 + (c + 0.5) * stepU;
      const isBalcony = opts.hasBalconies && ((c + opts.seed) % 2 === 0);

      // Front (+Z) & Back (-Z) windows
      for (const side of [1, -1] as const) {
        const zFace = side * (sw / 2 + 0.04);
        const win = new THREE.Mesh(new THREE.BoxGeometry(winW, winH, 0.08), winMat);
        win.position.set(cx, fy + floorH * 0.54, zFace);
        parent.add(win);

        // Window sill ledge
        const sill = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.22, 0.1, 0.22), kit.concrete);
        sill.position.set(cx, fy + floorH * 0.54 - winH / 2 - 0.05, side * (sw / 2 + 0.09));
        parent.add(sill);

        // Protruding 3D Chengdu balcony + iron railing/anti-theft cage on front facade
        if (side === 1 && isBalcony) {
          const balW = Math.min(stepU * 0.78, 3.1);
          const balD = 1.05;
          const slab = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.16, balD), kit.concrete);
          slab.position.set(cx, fy + 0.12, sw / 2 + balD / 2);
          slab.castShadow = true;
          parent.add(slab);

          const parapet = new THREE.Mesh(
            new THREE.BoxGeometry(balW, 0.96, 0.12),
            opts.isHighrise ? kit.officeGlass : kit.terracottaTrim,
          );
          parapet.position.set(cx, fy + 0.66, sw / 2 + balD - 0.06);
          parent.add(parapet);

          // Anti-theft cage top bar
          const rail = new THREE.Mesh(new THREE.BoxGeometry(balW, 0.06, 0.06), kit.darkMetal);
          rail.position.set(cx, fy + 1.18, sw / 2 + balD - 0.06);
          parent.add(rail);
        }

        // 3D AC outdoor unit mounted next to alternating windows on front wall
        if (side === 1 && !opts.isOffice && ((c + fl + opts.seed) % 3 === 0)) {
          const ac = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.5, 0.28), kit.acWhite);
          ac.position.set(cx + winW * 0.5 + 0.42, fy + 0.78, sw / 2 + 0.16);
          ac.castShadow = true;
          parent.add(ac);
        }
      }
    }

    // Side (+X, -X) stairwell / end windows (leave gable clear if Panda mural building)
    const sideCols = Math.max(1, Math.floor((sw - 2.6) / 4.4));
    for (let sc = 0; sc < sideCols; sc++) {
      const cz = -((sw - 3) / 2) + (sc + 0.5) * ((sw - 3) / sideCols);
      for (const side of [1, -1] as const) {
        const swin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.35, 1.45), winMat);
        swin.position.set(side * (su / 2 + 0.04), fy + floorH * 0.54, cz);
        parent.add(swin);
      }
    }
  }
}

function addGroundShopfronts(
  parent: THREE.Group,
  su: number,
  sw: number,
  f1H: number,
  kit: BuildingMaterialKit,
  seed: number,
  customSign?: { text: string; bg: string; fg: string; border?: string; subtext?: string; awning?: 'red' | 'green' | 'blue' },
): void {
  // Ground-floor stone plinth trim
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(su + 0.24, 0.36, sw + 0.24), kit.darkConcrete);
  plinth.position.set(0, 0.18, 0);
  plinth.receiveShadow = true;
  parent.add(plinth);

  if (customSign) {
    // Dedicated hero storefront across front (+Z) face
    const signW = Math.min(su * 0.78, 11.5);
    const signMat = new THREE.MeshBasicMaterial({
      map: makeSignTexture(customSign.text, customSign.bg, customSign.fg, customSign.border, customSign.subtext),
    });
    const signBox = new THREE.Mesh(new THREE.BoxGeometry(signW, 1.18, 0.26), signMat);
    signBox.position.set(0, f1H - 0.55, sw / 2 + 0.16);
    parent.add(signBox);

    // Wide recessed illuminated storefront glazing + central double glass door
    const glassW = Math.min(su - 2.4, su * 0.82);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(glassW, f1H - 1.35, 0.12), kit.windowShopWarm);
    glass.position.set(0, (f1H - 1.35) / 2 + 0.18, sw / 2 + 0.04);
    parent.add(glass);

    // Entrance concrete steps
    const step = new THREE.Mesh(new THREE.BoxGeometry(Math.min(5.2, glassW * 0.45), 0.22, 1.1), kit.concrete);
    step.position.set(0, 0.11, sw / 2 + 0.55);
    step.receiveShadow = true;
    parent.add(step);

    if (customSign.awning) {
      const aMat =
        customSign.awning === 'red' ? kit.awningRed : customSign.awning === 'green' ? kit.awningGreen : kit.awningBlue;
      const awning = new THREE.Mesh(new THREE.BoxGeometry(glassW + 0.4, 0.12, 1.35), aMat);
      awning.position.set(0, f1H - 1.25, sw / 2 + 0.62);
      awning.rotation.x = 0.22;
      awning.castShadow = true;
      parent.add(awning);
    }
    return;
  }

  // Multi-bay authentic Chinese street-level shops (底商) along +Z front face
  const shopCount = Math.max(2, Math.min(5, Math.floor(su / 6.8)));
  const bayW = (su - 1.6) / shopCount;
  for (let i = 0; i < shopCount; i++) {
    const cx = -(su - 1.6) / 2 + (i + 0.5) * bayW;
    const shop = SHOP_POOL[(seed + i) % SHOP_POOL.length];
    const signMat = new THREE.MeshBasicMaterial({
      map: makeSignTexture(shop.text, shop.bg, shop.fg, '#f3d9a4'),
    });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(bayW - 0.45, 0.88, 0.18), signMat);
    sign.position.set(cx, f1H - 0.5, sw / 2 + 0.12);
    parent.add(sign);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(bayW - 0.7, f1H - 1.25, 0.1), kit.windowShopWarm);
    glass.position.set(cx, (f1H - 1.25) / 2 + 0.22, sw / 2 + 0.04);
    parent.add(glass);

    if ((seed + i) % 2 === 0) {
      const aMat =
        shop.awning === 'red' ? kit.awningRed : shop.awning === 'green' ? kit.awningGreen : kit.awningBlue;
      const awning = new THREE.Mesh(new THREE.BoxGeometry(bayW - 0.5, 0.1, 1.05), aMat);
      awning.position.set(cx, f1H - 1.05, sw / 2 + 0.52);
      awning.rotation.x = 0.24;
      awning.castShadow = true;
      parent.add(awning);
    }
  }
}

function buildInteriorCutaway(b: Building, su: number, sw: number, kit: BuildingMaterialKit): THREE.Group {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(su - 0.4, 0.08, sw - 0.4), kit.interiorFloor);
  floor.position.set(0, 0.05, 0);
  floor.receiveShadow = true;
  g.add(floor);

  // Back (-Z) and West (-X) cutaway walls so player sees cleanly inside from isometric (+X, +Z) camera
  const wallH = 3.1;
  const backW = new THREE.Mesh(new THREE.BoxGeometry(su - 0.3, wallH, 0.26), kit.interiorWall);
  backW.position.set(0, wallH / 2, -sw / 2 + 0.2);
  backW.receiveShadow = true;
  g.add(backW);

  const westW = new THREE.Mesh(new THREE.BoxGeometry(0.26, wallH, sw - 0.3), kit.interiorWall);
  westW.position.set(-su / 2 + 0.2, wallH / 2, 0);
  westW.receiveShadow = true;
  g.add(westW);

  // Low front threshold curb indicating doorway
  const sillL = new THREE.Mesh(new THREE.BoxGeometry(Math.max(1, su / 2 - 2.2), 0.45, 0.26), kit.darkConcrete);
  sillL.position.set(-su / 4 - 1.1, 0.225, sw / 2 - 0.2);
  g.add(sillL);
  const sillR = new THREE.Mesh(new THREE.BoxGeometry(Math.max(1, su / 2 - 2.2), 0.45, 0.26), kit.darkConcrete);
  sillR.position.set(su / 4 + 1.1, 0.225, sw / 2 - 0.2);
  g.add(sillR);

  // Thematic simple 3D interior furniture
  const tableMat = kit.woodMat;
  if (b.preset === 'hotpot_restaurant' || b.preset === 'yulin_tavern') {
    const cols = Math.max(2, Math.floor((su - 3) / 4.2));
    for (let i = 0; i < cols; i++) {
      const tx = -(su - 4) / 2 + (i + 0.5) * ((su - 4) / cols);
      const tbl = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.78, 1.5), tableMat);
      tbl.position.set(tx, 0.43, -0.4);
      tbl.castShadow = true;
      g.add(tbl);
    }
    // Counter bar against back wall
    const bar = new THREE.Mesh(new THREE.BoxGeometry(Math.min(6.5, su * 0.45), 1.08, 0.85), tableMat);
    bar.position.set(0, 0.58, -sw / 2 + 1.4);
    g.add(bar);
  } else if (b.preset === 'mall_complex' || b.preset === 'yulin_market') {
    const shelfMat = new THREE.MeshStandardMaterial({ color: 0x4b745d, roughness: 0.75 });
    const rows = Math.max(2, Math.floor((su - 4) / 5.5));
    for (let i = 0; i < rows; i++) {
      const sx = -(su - 5) / 2 + (i + 0.5) * ((su - 5) / rows);
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.55, sw * 0.46), shelfMat);
      shelf.position.set(sx, 0.82, -0.5);
      shelf.castShadow = true;
      g.add(shelf);
    }
  } else {
    // Residential / Civic: sofa + table + desk + warm rug
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.min(5.2, su * 0.4), Math.min(3.6, sw * 0.42)),
      new THREE.MeshStandardMaterial({ color: 0x8d6e53, roughness: 0.92 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.1, -0.4);
    g.add(rug);

    const desk = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.78, 1.1), tableMat);
    desk.position.set(-su * 0.18, 0.43, -sw * 0.2);
    desk.castShadow = true;
    g.add(desk);

    const sofa = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.82, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x566b7d, roughness: 0.88 }),
    );
    sofa.position.set(su * 0.2, 0.45, -sw * 0.18);
    sofa.castShadow = true;
    g.add(sofa);
  }

  g.visible = false;
  return g;
}

/**
 * Construct a TRUE 3D architectural Chengdu Yulin building seated strictly on its exact metric basePolygon.
 * Zero 2D paper cutouts, zero ground-slicing, real 3D shadows & contact AO, and clean 3D interior cutaway.
 */
export function buildChengduBuilding3D(b: Building, maxAnisotropy = 8): Building3DHandle {
  const kit = getBuildingKit(maxAnisotropy);
  const { u0, w0, u1, w1 } = buildingFootprintMetric(b);
  const su = Math.max(6, u1 - u0);
  const sw = Math.max(5.5, w1 - w0);
  const cu = (u0 + u1) / 2;
  const cw = (w0 + w1) / 2;
  const seed = hashString(b.id);

  // Derive realistic story count from b.height (heightPx ~ stories * 124)
  const stories = Math.max(2, Math.min(12, Math.round(b.height / 124)));
  const f1H = b.preset === 'mall_complex' || b.preset === 'yulin_market' ? 4.4 : 3.7;
  const upperH = 3.05;
  const totalH = f1H + Math.max(0, stories - 1) * upperH;

  const group = new THREE.Group();
  group.position.set(cu, 0, cw);

  // Soft Contact Ambient Occlusion skirt right on the pavement so every building feels heavy & grounded
  const aoMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(su + 2.8, sw + 2.8),
    new THREE.MeshBasicMaterial({
      map: kit.aoSkirtTex,
      transparent: true,
      depthWrite: false,
    }),
  );
  aoMesh.rotation.x = -Math.PI / 2;
  aoMesh.position.y = 0.02;
  group.add(aoMesh);

  const shellGroup = new THREE.Group();
  group.add(shellGroup);

  // Build specialized hero architectures vs Chengdu residential slab typologies
  if (b.preset === 'yulin_tavern') {
    // Iconic 2F Red-Brick Corner Tavern (玉林西路小酒馆)
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), kit.brickRed);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed, {
      text: '小酒馆',
      subtext: 'LITTLE BAR · YULIN WEST RD. CHENGDU',
      bg: '#2b2019',
      fg: '#e8d49c',
      border: '#6d543e',
    });
    addUpperFloorFacade(shellGroup, su, sw, f1H, stories - 1, upperH, kit, {
      hasBalconies: false,
      hasTerracottaBand: false,
      seed,
    });
    addPitchedRoof(shellGroup, su, sw, totalH, 1.8, kit.roofTilesGrey, kit.brickRed);
  } else if (b.preset === 'hotpot_restaurant') {
    // 3F Old Sichuan Brick Hotpot Hall (玉林老火锅) + Red Lanterns
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), kit.brickGrey);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed, {
      text: '玉林老火锅',
      subtext: '九宫格老油 · 市井毛肚鸭肠',
      bg: '#4b2718',
      fg: '#f2ce7e',
      border: '#b88642',
    });

    // Traditional grey tile eave overhang above 1F + string of glowing red lanterns
    const eave = new THREE.Mesh(new THREE.BoxGeometry(su + 0.8, 0.24, 1.6), kit.roofTilesGrey);
    eave.position.set(0, f1H + 0.1, sw / 2 + 0.72);
    eave.rotation.x = 0.28;
    eave.castShadow = true;
    shellGroup.add(eave);

    const lanternCount = Math.max(4, Math.floor(su / 3.8));
    for (let i = 0; i < lanternCount; i++) {
      const lx = -(su - 2.4) / 2 + (i + 0.5) * ((su - 2.4) / lanternCount);
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), kit.lanternRed);
      lantern.scale.set(0.95, 1.2, 0.95);
      lantern.position.set(lx, f1H - 0.35, sw / 2 + 1.2);
      shellGroup.add(lantern);
    }

    addUpperFloorFacade(shellGroup, su, sw, f1H, stories - 1, upperH, kit, {
      hasBalconies: true,
      hasTerracottaBand: false,
      seed,
    });
    addPitchedRoof(shellGroup, su, sw, totalH, 2.2, kit.roofTilesGrey, kit.brickGrey);
  } else if (b.preset === 'mall_complex') {
    // 4F 玉林生活广场 (1F 永辉超市 / 2F 太平洋电影院)
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), kit.plasterWall);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    // Brick corner pilasters
    for (const sx of [-su / 2 + 1.2, su / 2 - 1.2]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(2.5, totalH, sw + 0.16), kit.brickRed);
      pil.position.set(sx, totalH / 2, 0);
      shellGroup.add(pil);
    }

    addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed, {
      text: '1F 永辉超市',
      subtext: '生鲜日百 · 玉林生活广场',
      bg: '#b92622',
      fg: '#ffdf6b',
      border: '#f4c553',
    });

    // 2F Cinema Marquee fascia
    const cinemaSign = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(su * 0.64, 15.5), 1.55, 0.3),
      new THREE.MeshBasicMaterial({
        map: makeSignTexture('太平洋电影院', '#7b1e2b', '#f8ebcf', '#d4a96a', 'PACIFIC CINEMA · 2F'),
      }),
    );
    cinemaSign.position.set(0, f1H + upperH * 0.72, sw / 2 + 0.18);
    shellGroup.add(cinemaSign);

    addUpperFloorFacade(shellGroup, su, sw, f1H + upperH, Math.max(1, stories - 2), upperH, kit, {
      hasBalconies: false,
      hasTerracottaBand: true,
      isOffice: true,
      seed,
    });
    addRooftopDetails(shellGroup, su, sw, totalH, kit, seed);
  } else if (b.preset === 'yulin_market') {
    // 玉林综合市场: Iconic green barrel-vault arched roof market hall
    const hallH = 5.4;
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, hallH, sw), kit.tileWall);
    body.position.y = hallH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    // Curved arched green corrugated roof (half-cylinder along X)
    const archGeo = new THREE.CylinderGeometry(sw * 0.54, sw * 0.54, su + 0.6, 16, 1, false, 0, Math.PI);
    archGeo.rotateZ(Math.PI / 2);
    archGeo.scale(1, 0.42, 1);
    const arch = new THREE.Mesh(archGeo, kit.roofTilesGreen);
    arch.position.set(0, hallH, 0);
    arch.castShadow = true;
    arch.receiveShadow = true;
    shellGroup.add(arch);

    addGroundShopfronts(shellGroup, su, sw, hallH, kit, seed, {
      text: '玉林综合市场',
      subtext: '蔬菜生鲜 · 卤菜干杂 · 便民农贸',
      bg: '#1c6343',
      fg: '#ffffff',
      border: '#d6e8dc',
    });
  } else if (b.preset === 'yulin_scenery_shops') {
    // 玉林四巷·长野书局与爱转角咖啡 (Photo 4 inspired: warm plaster + timber slatted upper + glass terrace)
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), kit.warmOchreWall);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    const timberBand = new THREE.Mesh(new THREE.BoxGeometry(su + 0.25, 1.35, sw + 0.25), kit.terracottaTrim);
    timberBand.position.set(0, totalH - 0.68, 0);
    shellGroup.add(timberBand);

    // Glass terrace awning on front-right corner
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(su * 0.55, 0.08, 3.2),
      new THREE.MeshStandardMaterial({ color: 0xa6c4d4, transparent: true, opacity: 0.58, roughness: 0.2 }),
    );
    canopy.position.set(su * 0.16, f1H + 0.2, sw / 2 + 1.5);
    shellGroup.add(canopy);

    addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed, {
      text: '玉林四巷 · 爱转角咖啡',
      subtext: '长野书局 · CORNER WITH LOVE',
      bg: '#2c3138',
      fg: '#f6ede0',
      border: '#c77c4e',
    });
  } else if (b.preset === 'yulin_school') {
    // 成都市玉林小学教学楼 / 实验楼
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), kit.plasterWall);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    addUpperFloorFacade(shellGroup, su, sw, 0.4, stories, totalH / stories, kit, {
      hasBalconies: false,
      hasTerracottaBand: true,
      seed,
    });
    const schoolSign = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(su * 0.65, 13), 1.35, 0.24),
      new THREE.MeshBasicMaterial({
        map: makeSignTexture(b.name.includes('实验') ? '玉林小学实验楼' : '成都市玉林小学', '#f0ebe2', '#b32824', '#c9654b'),
      }),
    );
    schoolSign.position.set(0, totalH + 0.65, sw / 2 + 0.14);
    shellGroup.add(schoolSign);
    addRooftopDetails(shellGroup, su, sw, totalH, kit, seed);
  } else if (b.preset === 'office_tower') {
    // 7F Modern Creative Office (玉林文创办公楼)
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), kit.officeFrame);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed, {
      text: '玉林文创办公楼',
      subtext: 'YULIN CREATIVE HUB',
      bg: '#1e2c3d',
      fg: '#e2ecf8',
      border: '#60a5fa',
    });
    addUpperFloorFacade(shellGroup, su, sw, f1H, stories - 1, upperH, kit, {
      hasBalconies: false,
      hasTerracottaBand: false,
      isOffice: true,
      seed,
    });
    addRooftopDetails(shellGroup, su, sw, totalH, kit, seed);
  } else if (b.preset === 'police_station' || b.preset === 'hospital' || b.preset === 'bank') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), kit.plasterWall);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    const signSpec =
      b.preset === 'police_station'
        ? { text: '成都市公安局 · 玉林派出所', subtext: 'CHENGDU POLICE · 24H', bg: '#153b73', fg: '#ffffff', border: '#93c5fd' }
        : b.preset === 'hospital'
          ? { text: '玉林北路社区卫生服务站', subtext: '全科门诊 · 中医理疗', bg: '#1a6850', fg: '#ffffff', border: '#86efac' }
          : { text: '成都农商银行 · 玉林支行', subtext: '24小时自助银行 ATM', bg: '#8f1f24', fg: '#ffdf85', border: '#f4c553' };

    addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed, signSpec);
    addUpperFloorFacade(shellGroup, su, sw, f1H, stories - 1, upperH, kit, {
      hasBalconies: false,
      hasTerracottaBand: false,
      seed,
    });
    addRooftopDetails(shellGroup, su, sw, totalH, kit, seed);
  } else {
    // Standard Authentic 1990s–2000s Chengdu Yulin Residential Slab (apt_old_3, apt_guihua, apt_wenxin, apt_highrise)
    const isHighrise = b.preset === 'apt_highrise';
    const wallMat =
      b.preset === 'apt_guihua'
        ? kit.warmOchreWall
        : b.preset === 'apt_old_3'
          ? kit.tileWall
          : b.preset === 'apt_highrise'
            ? kit.plasterWall
            : kit.concrete;

    const body = new THREE.Mesh(new THREE.BoxGeometry(su, totalH, sw), wallMat);
    body.position.y = totalH / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shellGroup.add(body);

    // 1F streetfront shops on street-facing residential slabs, or clean compound lobby on high-rises
    if (isHighrise) {
      addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed, {
        text: b.name.replace(/（.*）/, ''),
        subtext: '入户大堂 · 门禁刷卡',
        bg: '#2b333d',
        fg: '#e8d7b2',
        border: '#8f7d5b',
      });
    } else {
      addGroundShopfronts(shellGroup, su, sw, f1H, kit, seed);
    }

    addUpperFloorFacade(shellGroup, su, sw, f1H, stories - 1, upperH, kit, {
      hasBalconies: true,
      hasTerracottaBand: b.preset === 'apt_guihua' || b.preset === 'apt_old_3',
      isHighrise,
      seed,
    });

    // Iconic Chengdu Giant Panda & Bamboo gable mural facing Yulin Lane 7 Fitness Square (Photo 1!)
    if (b.id === 'scenery_westst_panda') {
      const mural = new THREE.Mesh(
        new THREE.PlaneGeometry(sw * 0.86, totalH * 0.82),
        new THREE.MeshStandardMaterial({ map: getPandaMuralTexture(), roughness: 0.88 }),
      );
      mural.rotation.y = -Math.PI / 2;
      mural.position.set(-su / 2 - 0.08, totalH * 0.54, 0);
      shellGroup.add(mural);
    }

    // Authentic mix of sage-green pitched tile roofs (real Chengdu Yulin aerial!) & flat concrete parapet roofs
    if (!isHighrise && (b.preset === 'apt_guihua' || (seed % 3 !== 0))) {
      const rMat = seed % 2 === 0 ? kit.roofTilesGreen : kit.roofTilesGrey;
      addPitchedRoof(shellGroup, su, sw, totalH, 2.3, rMat, wallMat);
    } else {
      addRooftopDetails(shellGroup, su, sw, totalH, kit, seed);
    }
  }

  const interiorGroup = b.enterable !== false && b.hasInteriorCutaway ? buildInteriorCutaway(b, su, sw, kit) : null;
  if (interiorGroup) group.add(interiorGroup);

  let isCutaway = false;
  return {
    group,
    shellGroup,
    interiorGroup,
    windowMats: [kit.windowDay, kit.windowShopWarm, kit.officeGlass],
    setNight: (isNight: boolean) => {
      kit.windowDay.emissive.setHex(isNight ? 0xffcb78 : 0x262118);
      kit.windowDay.emissiveIntensity = isNight ? 0.65 : 0.12;
      kit.windowShopWarm.emissiveIntensity = isNight ? 0.9 : 0.35;
      kit.officeGlass.emissive.setHex(isNight ? 0xd9ecff : 0x162433);
      kit.officeGlass.emissiveIntensity = isNight ? 0.5 : 0.18;
    },
    setCutaway: (open: boolean) => {
      if (isCutaway === open) return;
      isCutaway = open;
      shellGroup.visible = !open;
      if (interiorGroup) interiorGroup.visible = open;
    },
  };
}
