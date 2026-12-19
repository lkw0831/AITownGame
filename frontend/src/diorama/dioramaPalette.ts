import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type DioramaTimeOfDay = 'dawn' | 'day' | 'dusk' | 'night';
export type ArcadeTimeMode = 'community' | DioramaTimeOfDay;
export type DioramaWeather = 'clear' | 'puddles' | 'rain';

/** Current wall-clock hour in Chengdu (UTC+8), independent of the viewer's local timezone. */
export function chengduHour(now = new Date()): number {
  return (now.getUTCHours() + 8) % 24;
}

export interface DioramaLightingPreset {
  bgTop: string;
  bgBottom: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fillColor: string;
  fillIntensity: number;
  envIntensity: number;
  glassEnvIntensity: number;
  exposure: number;
  windowGlow: number;
  interiorGlow: number;
  lampGlow: number;
  puddleTint: string;
  puddleOpacity: number;
  puddleRoughness: number;
}

export const DIORAMA_COLORS = {
  // Floating 300m architectural model plinth
  plinthRim: '#b5ada0',
  plinthRockTop: '#696259',
  plinthRockBottom: '#47423c',
  plinthBase: '#302c28',

  // Brighter sunlit ground, distinct slate sidewalk & tactile strip
  sidewalkStone: '#cdc4b7',
  sidewalkWalkway: '#a8b0ba',
  tactileYellow: '#e5b836',
  curbStone: '#8e949c',
  asphalt: '#4a5361',
  alleyStone: '#747a84',
  roadLine: '#f4f0e6',
  parkGrass: '#6f8f4e',
  parkGrassAlt: '#5f7e41',
  parkPath: '#cdc3b2',
  pondWater: '#3f788a',
  trackRed: '#c96b53',

  // Basketball court — rich vibrant slate-blue & warm terracotta
  courtBlue: '#3e688f',
  courtTerracotta: '#c96b4b',
  courtLine: '#f5f2ea',
  courtApron: '#b5ada0',

  // Curated architectural facade palettes
  cafeWall: '#eae0ce',
  cafeWood: '#966943',
  cafeAwningStripe: '#c75940',
  hotpotWall: '#ebe0cf',
  hotpotRoof: '#353d49',
  hotpotTimber: '#633d29',
  hotpotLantern: '#d9261c',
  cinemaStone: '#d6d0c6',
  cinemaAccent: '#48596e',
  mallWall: '#e6e2da',
  mallGold: '#cfa057',
  concertStone: '#ebe5d8',
  concertRoof: '#cfd4dc',
  officeGlass: '#4c80a8',
  officeFrame: '#d8dde3',
  marketRoof: '#62788a',
  aptSandstone: '#d8c8b2',
  aptTerracotta: '#c98e70',
  aptSage: '#a8b7a4',
  aptWarmCream: '#e4dac7',
  convWall: '#e3e0d9',
  convAccent: '#366185',
  teahouseWall: '#e6ddcd',
  tutorYellow: '#e5b84b',
  superGreen: '#4b8f5c',
  hardwareBlue: '#3b6ea5',
  babyPink: '#e6b8bc',
  lotteryRed: '#cf3e32',
  pawnBrick: '#686e75',

  // Details
  roofDarkSlate: '#4c5561',
  roofConcrete: '#9f998e',
  windowDark: '#2a4663',
  windowFrame: '#323943',
  windowLitWarm: '#ffc266',
  windowLitSoft: '#ffe3ad',
  balconyIron: '#323a45',
  metalDark: '#2e353f',
  woodBench: '#9c6e46',
  vendingCoral: '#d95c48',
  vendingBlue: '#4882b0',
  basketballOrange: '#e06c2b',

  // Foliage — fresh sunlit greens & golden ginkgo
  foliageDeep: '#50703a',
  foliageMid: '#6a8a49',
  foliageLight: '#82a359',
  foliageOchre: '#d49a44',
  foliageSakura: '#e0a5b0',
  foliageTrunk: '#695240',
} as const;

export const LIGHTING_PRESETS: Record<DioramaTimeOfDay, DioramaLightingPreset> = {
  dawn: {
    bgTop: '#b4cae3',
    bgBottom: '#ebd8c8',
    fogColor: '#e2d3c5',
    fogNear: 320,
    fogFar: 680,
    sunColor: '#ffd1a3',
    sunIntensity: 2.65,
    sunPos: [145, 76, 52],
    hemiSky: '#d4e2f2',
    hemiGround: '#8a7a6c',
    hemiIntensity: 0.56,
    fillColor: '#98b4d8',
    fillIntensity: 0.30,
    envIntensity: 0.36,
    glassEnvIntensity: 2.1,
    exposure: 1.08,
    windowGlow: 0.28,
    interiorGlow: 0.5,
    lampGlow: 0.32,
    puddleTint: '#8daac4',
    puddleOpacity: 0.58,
    puddleRoughness: 0.04,
  },
  day: {
    bgTop: '#5ca9f2',
    bgBottom: '#cfe8ff',
    fogColor: '#b7daf7',
    fogNear: 380,
    fogFar: 820,
    sunColor: '#fff5e0',
    sunIntensity: 3.05,
    sunPos: [122, 118, 92],
    hemiSky: '#e6f2ff',
    hemiGround: '#a69a88',
    hemiIntensity: 0.64,
    fillColor: '#a3c1e0',
    fillIntensity: 0.34,
    envIntensity: 0.42,
    glassEnvIntensity: 2.5,
    exposure: 1.15,
    windowGlow: 0.0,
    interiorGlow: 0.26,
    lampGlow: 0.0,
    puddleTint: '#5a82a6',
    puddleOpacity: 0.52,
    puddleRoughness: 0.035,
  },
  dusk: {
    bgTop: '#5b6d8f',
    bgBottom: '#d9956e',
    fogColor: '#b38672',
    fogNear: 300,
    fogFar: 640,
    sunColor: '#ff9e57',
    sunIntensity: 2.75,
    sunPos: [-155, 58, 72],
    hemiSky: '#989ec4',
    hemiGround: '#665045',
    hemiIntensity: 0.44,
    fillColor: '#7a92bd',
    fillIntensity: 0.28,
    envIntensity: 0.30,
    glassEnvIntensity: 2.0,
    exposure: 1.04,
    windowGlow: 0.72,
    interiorGlow: 0.92,
    lampGlow: 0.82,
    puddleTint: '#7a7894',
    puddleOpacity: 0.68,
    puddleRoughness: 0.035,
  },
  night: {
    bgTop: '#0a1222',
    bgBottom: '#1a2844',
    fogColor: '#131f34',
    fogNear: 290,
    fogFar: 660,
    sunColor: '#84ace2',
    sunIntensity: 0.56,
    sunPos: [-95, 110, -82],
    hemiSky: '#324e7d',
    hemiGround: '#1e2738',
    hemiIntensity: 0.44,
    fillColor: '#365588',
    fillIntensity: 0.34,
    envIntensity: 0.28,
    glassEnvIntensity: 1.25,
    exposure: 1.15,
    windowGlow: 1.24,
    interiorGlow: 1.24,
    lampGlow: 1.45,
    puddleTint: '#1c314d',
    puddleOpacity: 0.84,
    puddleRoughness: 0.025,
  },
};

export interface DioramaTextureSet {
  stucco: THREE.CanvasTexture;
  sidewalk: THREE.CanvasTexture;
  walkwaySlate: THREE.CanvasTexture;
  asphalt: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  glassSheen: THREE.CanvasTexture;
  chainLink: THREE.CanvasTexture;
  puddleAlpha: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  lampPool: THREE.CanvasTexture;
  plinthShadow: THREE.CanvasTexture;
  dispose: () => void;
}

function makeSeededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/**
 * Procedural Equirectangular Sky + Sun + Soft Cloud Bands + Warm Horizon Reflection Map.
 * Fed into PMREMGenerator so every clearcoat glass pane reflects moving sky/sunlight as camera orbits!
 */
export function createSkyReflectionEquirect(time: DioramaTimeOfDay): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  if (time === 'day') {
    grad.addColorStop(0.0, '#2a6fd1');
    grad.addColorStop(0.28, '#6bb3f5');
    grad.addColorStop(0.47, '#e8f5ff');
    grad.addColorStop(0.51, '#f7f1e6');
    grad.addColorStop(0.62, '#a39788');
    grad.addColorStop(1.0, '#5d574f');
  } else if (time === 'dawn') {
    grad.addColorStop(0.0, '#446aa8');
    grad.addColorStop(0.32, '#9ec2e6');
    grad.addColorStop(0.48, '#ffd4ad');
    grad.addColorStop(0.54, '#c7a48f');
    grad.addColorStop(1.0, '#574e47');
  } else if (time === 'dusk') {
    grad.addColorStop(0.0, '#21315c');
    grad.addColorStop(0.30, '#6a5b87');
    grad.addColorStop(0.48, '#ff9c59');
    grad.addColorStop(0.54, '#8c6151');
    grad.addColorStop(1.0, '#302724');
  } else {
    grad.addColorStop(0.0, '#091229');
    grad.addColorStop(0.36, '#172a4f');
    grad.addColorStop(0.50, '#2b4166');
    grad.addColorStop(0.56, '#1a2233');
    grad.addColorStop(1.0, '#0d1017');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Crisp luminous cloud streaks & bright solar specular disc for dramatic glass sheen!
  if (time !== 'night') {
    ctx.fillStyle = time === 'dusk' ? 'rgba(255,214,168,0.55)' : 'rgba(255,255,255,0.72)';
    for (const [cx, cy, rx, ry] of [
      [88, 62, 58, 12],
      [225, 50, 74, 15],
      [392, 68, 64, 13],
      [148, 92, 52, 10],
      [330, 96, 60, 11],
      [460, 48, 46, 10],
    ]) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const sunX = time === 'dusk' ? 110 : 378;
    const sunY = time === 'day' ? 54 : 88;
    const sunG = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 54);
    sunG.addColorStop(0, 'rgba(255,255,245,1.0)');
    sunG.addColorStop(0.28, 'rgba(255,246,214,0.82)');
    sunG.addColorStop(1, 'rgba(255,230,180,0)');
    ctx.fillStyle = sunG;
    ctx.fillRect(sunX - 58, sunY - 58, 116, 116);
  } else {
    // Subtle city warm glow dots near night horizon so night glass still reflects warm city bokeh
    for (let i = 0; i < 24; i++) {
      const gx = (i * 23 + 11) % 512;
      const gy = 122 + (i % 4) * 6;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(130,190,255,0.45)' : 'rgba(255,196,110,0.55)';
      ctx.beginPath();
      ctx.arc(gx, gy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Procedural illustrated miniature movie poster (2.9×3.55m -> exact 360×440 ratio) */
export function createMoviePosterTexture(idx: number): THREE.CanvasTexture {
  const W = 360;
  const H = 440;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const themes = [
    { top: '#1d2d4f', bot: '#d95b43', accent: '#ffe18a', title: '星际归途', sub: 'IMAX 3D' },
    { top: '#123d59', bot: '#3fa3b8', accent: '#c9f5ff', title: '深海回响', sub: 'DOLBY ATMOS' },
    { top: '#4a231b', bot: '#e09a3e', accent: '#fff0c4', title: '长安夜行', sub: '热映中' },
    { top: '#2b1d47', bot: '#9e5294', accent: '#ffd4f0', title: '霓虹舞者', sub: '4K 巨幕' },
  ];
  const th = themes[idx % themes.length];
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, th.top);
  g.addColorStop(1, th.bot);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Luminous moon/planet orb + dramatic cityscape/mountain silhouette
  ctx.fillStyle = th.accent;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.arc(W * 0.5 + (idx % 2 === 0 ? -36 : 44), 144, 64, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = 'rgba(12,16,24,0.84)';
  ctx.beginPath();
  ctx.moveTo(0, 326);
  ctx.lineTo(56, 246);
  ctx.lineTo(108, 282);
  ctx.lineTo(180, 208);
  ctx.lineTo(252, 272);
  ctx.lineTo(308, 232);
  ctx.lineTo(W, 308);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  // Crisp title typography at bottom
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 54px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
  ctx.fillText(th.title, W / 2, 358);
  ctx.shadowBlur = 0;
  ctx.fillStyle = th.accent;
  ctx.font = '700 24px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(th.sub, W / 2, 404);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createStuccoTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f5f2ec';
  ctx.fillRect(0, 0, 256, 256);

  const rnd = makeSeededRand(101);
  for (let i = 0; i < 550; i++) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const r = 4 + rnd() * 14;
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(85,75,65,0.032)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(60,54,48,0.045)';
    ctx.fillRect(Math.floor(rnd() * 256), Math.floor(rnd() * 256), 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSidewalkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ece8e0';
  ctx.fillRect(0, 0, 256, 256);

  const rnd = makeSeededRand(202);
  const tile = 32;
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      const shade = 232 + Math.floor((rnd() - 0.5) * 16);
      ctx.fillStyle = `rgb(${shade},${shade - 2},${shade - 5})`;
      ctx.fillRect(gx * tile + 1, gy * tile + 1, tile - 2, tile - 2);
    }
  }
  ctx.strokeStyle = 'rgba(72,66,58,0.18)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 256; i += tile) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(256, i + 0.5);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Distinct running-bond architectural slate paving texture for 3.2m roadside sidewalks */
function createWalkwaySlateTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d4dae0';
  ctx.fillRect(0, 0, 256, 256);

  const rnd = makeSeededRand(505);
  const rows = 8;
  const cols = 4;
  const rh = 256 / rows;
  const cw = 256 / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw / 2);
    for (let col = -1; col <= cols; col++) {
      const shade = 212 + Math.floor((rnd() - 0.5) * 22);
      ctx.fillStyle = `rgb(${shade - 4},${shade},${shade + 5})`;
      ctx.fillRect(col * cw + offset + 1, r * rh + 1, cw - 2, rh - 2);
    }
  }
  ctx.strokeStyle = 'rgba(55,62,72,0.28)';
  ctx.lineWidth = 1.5;
  for (let r = 0; r <= rows; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * rh);
    ctx.lineTo(256, r * rh);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#dce0e5';
  ctx.fillRect(0, 0, 256, 256);

  const rnd = makeSeededRand(303);
  for (let i = 0; i < 3200; i++) {
    ctx.fillStyle = rnd() > 0.48 ? 'rgba(255,255,255,0.08)' : 'rgba(25,30,38,0.10)';
    ctx.fillRect(Math.floor(rnd() * 256), Math.floor(rnd() * 256), 2, 2);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  ctx.fillRect(42, 0, 42, 256);
  ctx.fillRect(172, 0, 42, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Crisp architectural diagonal glass reflection streak texture (used as alpha/gloss accent)
 * so transparent shopfronts & 2F windows show unmistakable sunlit glass reflection AND crystal-clear interior visibility!
 */
function createGlassSheenTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // Soft pale sky tint base so clear areas stay ultra-transparent
  const bg = ctx.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, 'rgba(185, 224, 255, 0.30)');
  bg.addColorStop(0.55, 'rgba(210, 236, 255, 0.14)');
  bg.addColorStop(1, 'rgba(230, 240, 250, 0.18)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);

  // Crisp bright diagonal sunlight reflection ribbons across glass pane
  ctx.save();
  ctx.translate(128, 128);
  ctx.rotate(-Math.PI / 5);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
  ctx.fillRect(-180, -56, 360, 26);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.fillRect(-180, -18, 360, 12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.fillRect(-180, 44, 360, 18);
  ctx.restore();

  // Crisp upper specular sky edge
  const topGlare = ctx.createLinearGradient(0, 0, 0, 44);
  topGlare.addColorStop(0, 'rgba(255,255,255,0.45)');
  topGlare.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = topGlare;
  ctx.fillRect(0, 0, 256, 44);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWoodTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ece3d8';
  ctx.fillRect(0, 0, 128, 128);
  const rnd = makeSeededRand(404);
  for (let y = 0; y < 128; y += 8) {
    const v = 230 + Math.floor((rnd() - 0.5) * 18);
    ctx.fillStyle = `rgb(${v},${v - 5},${v - 11})`;
    ctx.fillRect(0, y, 128, 7);
    ctx.fillStyle = 'rgba(55,36,20,0.20)';
    ctx.fillRect(0, y + 7, 128, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createChainLinkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.strokeStyle = 'rgba(42, 48, 58, 0.85)';
  ctx.lineWidth = 2.2;
  for (let i = -64; i <= 128; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 64, 64);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + 64, 0);
    ctx.lineTo(i, 64);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createOrganicPuddleAlpha(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 256, 256);

  ctx.filter = 'blur(1.2px)';
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(64, 96);
  ctx.bezierCurveTo(92, 54, 174, 52, 206, 92);
  ctx.bezierCurveTo(234, 126, 218, 184, 170, 194);
  ctx.bezierCurveTo(126, 204, 98, 174, 70, 178);
  ctx.bezierCurveTo(32, 184, 34, 134, 64, 96);
  ctx.closePath();
  ctx.fill();
  ctx.filter = 'none';
  return new THREE.CanvasTexture(c);
}

function createRadialTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.5, mid);
  grad.addColorStop(1, outer);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Auto-fit crisp backlit signboard canvas matched to the exact 3D panel aspect ratio (zero stretching!). */
export function createSignTexture(
  title: string,
  subtitle: string,
  bgColor: string,
  textColor: string,
  borderColor: string,
  aspectRatio = 3.2,
): THREE.CanvasTexture {
  const ar = THREE.MathUtils.clamp(aspectRatio, 0.7, 9.5);
  const isPortrait = ar < 1.3;
  const H = isPortrait ? 440 : 240;
  const W = Math.min(2048, Math.max(256, Math.round(H * ar)));

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, W, H);

  const inset = Math.round(Math.min(W, H) * 0.055);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = Math.max(6, Math.round(Math.min(W, H) * 0.036));
  ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);

  const padX = Math.max(36, Math.round(W * 0.06));
  const maxTextW = W - padX * 2;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = textColor;

  if (isPortrait) {
    // Portrait lightbox layout (e.g. bus shelters): bold station badge + divider + route lines
    let fontSize = 68;
    ctx.font = `800 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
    while (ctx.measureText(title).width > maxTextW && fontSize > 30) {
      fontSize -= 3;
      ctx.font = `800 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
    }
    ctx.fillText(title, W / 2, subtitle ? H * 0.36 : H * 0.5);

    if (subtitle) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = borderColor;
      ctx.fillRect(padX + 16, H * 0.51, maxTextW - 32, 4);

      const parts = subtitle.split(/\s*·\s*/).filter(Boolean);
      const lines =
        parts.length >= 3 ? [`${parts[0]} · ${parts[1]}`, parts.slice(2).join(' · ')] : [subtitle];
      let subSize = 32;
      ctx.font = `700 ${subSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
      const widest = () => Math.max(...lines.map((l) => ctx.measureText(l).width));
      while (widest() > maxTextW && subSize > 18) {
        subSize -= 2;
        ctx.font = `700 ${subSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
      }
      ctx.fillStyle = textColor;
      ctx.globalAlpha = 0.92;
      lines.forEach((line, idx) => {
        const ly = lines.length === 1 ? H * 0.68 : H * 0.63 + idx * (subSize + 14);
        ctx.fillText(line, W / 2, ly);
      });
      ctx.globalAlpha = 1;
    }
  } else {
    let fontSize = subtitle ? Math.round(H * 0.42) : Math.round(H * 0.54);
    ctx.font = `800 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
    while (ctx.measureText(title).width > maxTextW && fontSize > 28) {
      fontSize -= 4;
      ctx.font = `800 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
    }
    ctx.fillText(title, W / 2, subtitle ? H * 0.39 : H * 0.52);

    if (subtitle) {
      ctx.shadowBlur = 0;
      let subSize = Math.round(H * 0.19);
      ctx.font = `700 ${subSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
      while (ctx.measureText(subtitle).width > maxTextW && subSize > 18) {
        subSize -= 2;
        ctx.font = `700 ${subSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
      }
      ctx.globalAlpha = 0.9;
      ctx.fillText(subtitle, W / 2, H * 0.74);
      ctx.globalAlpha = 1;
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createDioramaTextures(): DioramaTextureSet {
  const stucco = createStuccoTexture();
  const sidewalk = createSidewalkTexture();
  const walkwaySlate = createWalkwaySlateTexture();
  const asphalt = createAsphaltTexture();
  const wood = createWoodTexture();
  const glassSheen = createGlassSheenTexture();
  const chainLink = createChainLinkTexture();
  const puddleAlpha = createOrganicPuddleAlpha();
  const contactShadow = createRadialTexture(
    'rgba(22,19,16,0.40)',
    'rgba(22,19,16,0.16)',
    'rgba(22,19,16,0)',
  );
  const lampPool = createRadialTexture(
    'rgba(255,204,118,0.86)',
    'rgba(255,178,86,0.34)',
    'rgba(255,160,64,0)',
  );
  const plinthShadow = createRadialTexture(
    'rgba(20,18,16,0.30)',
    'rgba(20,18,16,0.12)',
    'rgba(20,18,16,0)',
  );

  return {
    stucco,
    sidewalk,
    walkwaySlate,
    asphalt,
    wood,
    glassSheen,
    chainLink,
    puddleAlpha,
    contactShadow,
    lampPool,
    plinthShadow,
    dispose: () => {
      stucco.dispose();
      sidewalk.dispose();
      walkwaySlate.dispose();
      asphalt.dispose();
      wood.dispose();
      glassSheen.dispose();
      chainLink.dispose();
      puddleAlpha.dispose();
      contactShadow.dispose();
      lampPool.dispose();
      plinthShadow.dispose();
    },
  };
}

export function mergeGroupByMaterial(
  source: THREE.Group,
  options?: { disposeSources?: boolean },
): THREE.Group {
  source.updateMatrixWorld(true);
  const buckets = new Map<
    string,
    {
      material: THREE.Material;
      geoms: THREE.BufferGeometry[];
      castShadow: boolean;
      receiveShadow: boolean;
    }
  >();
  const passthrough: THREE.Object3D[] = [];

  source.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material) || obj.userData.noMerge) {
      passthrough.push(obj);
      return;
    }
    const mat = obj.material;
    const key = `${mat.uuid}_${obj.castShadow ? 1 : 0}_${obj.receiveShadow ? 1 : 0}`;
    let g = obj.geometry.clone();
    if (g.index) {
      const nonIdx = g.toNonIndexed();
      g.dispose();
      g = nonIdx;
    }
    g.applyMatrix4(obj.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        g.deleteAttribute(attrName);
      }
    }

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: mat,
        geoms: [],
        castShadow: obj.castShadow,
        receiveShadow: obj.receiveShadow,
      };
      buckets.set(key, bucket);
    }
    bucket.geoms.push(g);
  });

  const out = new THREE.Group();
  out.name = source.name;

  for (const bucket of buckets.values()) {
    const merged = mergeGeometries(bucket.geoms, false);
    for (const g of bucket.geoms) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    out.add(mesh);
  }

  for (const obj of passthrough) {
    out.attach(obj);
  }

  if (options?.disposeSources !== false) {
    source.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !passthrough.includes(obj)) {
        obj.geometry.dispose();
      }
    });
  }

  return out;
}

export class ThreeResourcePool {
  readonly geos: THREE.BufferGeometry[] = [];
  readonly mats: THREE.Material[] = [];
  readonly texs: THREE.Texture[] = [];
  protected readonly g = <T extends THREE.BufferGeometry>(geo: T): T => (this.geos.push(geo), geo);
  protected readonly m = <T extends THREE.Material>(mat: T): T => (this.mats.push(mat), mat);
  protected readonly t = <T extends THREE.Texture>(tex: T): T => (this.texs.push(tex), tex);

  dispose(): void {
    for (const geo of this.geos) geo.dispose();
    for (const mat of this.mats) mat.dispose();
    for (const tex of this.texs) tex.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
    this.texs.length = 0;
  }
}

export function disposeThreeGroup(
  root: THREE.Object3D,
  materials?: Iterable<THREE.Material>,
  textures?: Iterable<THREE.Texture>,
  geometries?: Iterable<THREE.BufferGeometry>,
): void {
  const autoMats = materials ? null : new Set<THREE.Material>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
      obj.geometry.dispose();
      if (autoMats) {
        const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of ms) if (m) autoMats.add(m);
      }
    } else if (obj instanceof THREE.Sprite && autoMats && obj.material) {
      autoMats.add(obj.material);
    }
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
  });
  if (geometries) for (const g of geometries) g.dispose();
  if (materials) {
    for (const m of materials) m.dispose();
  } else if (autoMats) {
    const disposeTex = (t: unknown) => {
      if (t instanceof THREE.Texture && !t.userData?.shared) t.dispose();
    };
    for (const m of autoMats) {
      const anyM = m as unknown as Record<string, unknown>;
      disposeTex(anyM.map);
      disposeTex(anyM.bumpMap);
      disposeTex(anyM.roughnessMap);
      disposeTex(anyM.emissiveMap);
      m.dispose();
    }
  }
  if (textures) for (const t of textures) t.dispose();
}

/** Smooth organic leafy canopy cluster (320-face displaced icosahedron — zero boxy facets up close in FPS!). */
export function createOrganicCanopyGeometry(radius: number, detail = 2, seed = 1.7): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const len = v.length() || 1;
    const nx = v.x / len;
    const ny = v.y / len;
    const nz = v.z / len;
    const puff =
      1 +
      0.13 * Math.sin(nx * 3.8 + seed) * Math.cos(nz * 3.5 - seed * 0.7) +
      0.08 * Math.sin(ny * 4.6 + nx * 2.9 + seed * 1.3) +
      0.05 * Math.cos(nz * 5.2 - ny * 3.4);
    // Slightly fuller horizontal crown, gently flattened underside
    const yMul = ny < -0.25 ? 0.86 : 1.0;
    pos.setXYZ(i, v.x * puff, v.y * puff * yMul, v.z * puff);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Tapered trunk with flared root base + 3 spreading upper boughs merged into 1 Draw-Call-friendly geometry. */
export function createBranchedTrunkGeometry(topR: number, botR: number, height: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const main = new THREE.CylinderGeometry(topR, botR * 1.18, height, 10, 2);
  main.translate(0, height * 0.5, 0);
  parts.push(main);

  // 3 forked upper boughs angled upward into the leafy canopy
  const boughLen = height * 0.46;
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3 + 0.4;
    const b = new THREE.CylinderGeometry(topR * 0.42, topR * 0.74, boughLen, 7);
    b.translate(0, boughLen * 0.5, 0);
    b.rotateZ(0.46 + (i % 2) * 0.08);
    b.rotateY(ang);
    b.translate(0, height * 0.72, 0);
    parts.push(b);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) return new THREE.CylinderGeometry(topR, botR, height, 10);
  merged.computeVertexNormals();
  return merged;
}

/** Procedural dappled foliage texture (high-detail leaf silhouettes for close-up FPS immersion). */
export function createLeafFoliageTexture(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const cMap = document.createElement('canvas');
  const cBump = document.createElement('canvas');
  cMap.width = cBump.width = size;
  cMap.height = cBump.height = size;
  const ctxC = cMap.getContext('2d')!;
  const ctxB = cBump.getContext('2d')!;

  ctxC.fillStyle = '#cfcfcf';
  ctxC.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#707070';
  ctxB.fillRect(0, 0, size, size);

  let s = 4821;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };
  for (let i = 0; i < 620; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const rx = 5 + rnd() * 10;
    const ry = 3 + rnd() * 5.5;
    const rot = rnd() * Math.PI;
    const shade = Math.round(165 + rnd() * 90);
    ctxC.save();
    ctxC.translate(x, y);
    ctxC.rotate(rot);
    ctxC.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctxC.beginPath();
    ctxC.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctxC.fill();
    ctxC.restore();

    const b = Math.round(70 + rnd() * 165);
    ctxB.save();
    ctxB.translate(x, y);
    ctxB.rotate(rot);
    ctxB.fillStyle = `rgb(${b},${b},${b})`;
    ctxB.beginPath();
    ctxB.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctxB.fill();
    ctxB.restore();
  }

  const map = new THREE.CanvasTexture(cMap);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 3);
  map.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(cBump);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 3);
  return { map, bumpMap };
}
