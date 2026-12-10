import * as THREE from 'three';
import type { GlbLightbox } from '@aitown/shared';

export interface GlbReskinHandle {
  /** 0 = daytime, 1 = nighttime; smoothly drives lit windows & glowing shop lightboxes. */
  setNightFactor: (night: number) => void;
  dispose: () => void;
}

const PBR_BASE = '/assets/pbr';

type PbrSetKey = 'facade_tile' | 'brick_red' | 'brick_grey' | 'concrete' | 'roof_tiles';

interface LoadedPbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function loadTiledTex(
  loader: THREE.TextureLoader,
  url: string,
  isColor: boolean,
  owned: THREE.Texture[],
): THREE.Texture {
  const tex = loader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  owned.push(tex);
  return tex;
}

/** Generates clean 1:1 world-meter Box-Projected UVs so photographic PBR maps tile evenly without stretching. */
function ensureBoxUVs(mesh: THREE.Mesh, tileMeters = 3.2): void {
  const srcGeo = mesh.geometry;
  const pos = srcGeo.getAttribute('position');
  if (!pos) return;

  const geo = srcGeo.clone();
  mesh.geometry = geo;
  mesh.updateWorldMatrix(true, false);

  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const posAttr = geo.getAttribute('position');
  const normAttr = geo.getAttribute('normal');
  const uvArr = new Float32Array(posAttr.count * 2);

  const worldMat = mesh.matrixWorld;
  const normalMat = new THREE.Matrix3().getNormalMatrix(worldMat);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const invTile = 1 / tileMeters;

  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(worldMat);
    n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    if (ay >= ax && ay >= az) {
      uvArr[i * 2] = v.x * invTile;
      uvArr[i * 2 + 1] = v.z * invTile;
    } else if (ax >= az) {
      uvArr[i * 2] = v.z * invTile;
      uvArr[i * 2 + 1] = v.y * invTile;
    } else {
      uvArr[i * 2] = v.x * invTile;
      uvArr[i * 2 + 1] = v.y * invTile;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
}

interface WeatheringOpts {
  /** Split upward-facing roof surfaces (normal.y > 0.62) into a distinct roof color — critical for single-material landmarks! */
  roofColor?: THREE.Color;
  /** Distinct darker stone podium / ground-floor band color (e.g. for malls, cinema, bank, shops). */
  podiumColor?: THREE.Color;
  podiumHeight?: number;
  /** Subtle architectural horizontal floor bands every N meters. */
  floorBandSpacing?: number;
  /** Weathering strength 0..1 (subtle rain streaks, wall-base dampness, plaster variation — smooth organic, zero pixel blocks). */
  weathering?: number;
}

/**
 * Injects rich architectural layering & realistic subtle weathering into building PBR materials:
 * - Distinct roof tint on upward-facing surfaces (fixes single-material whitebox landmarks!)
 * - Darker granite/stone ground plinth & optional commercial podium band
 * - Smooth organic multi-wave weathering & rain-streak patina (zero Minecraft blocky noise)
 */
function enhanceWeatheredArchitecture(
  mat: THREE.MeshStandardMaterial,
  cacheTag: string,
  opts: WeatheringOpts,
): void {
  const roofCol = opts.roofColor ?? new THREE.Color(0x525c69);
  const hasRoofSplit = opts.roofColor ? 1.0 : 0.0;
  const podiumCol = opts.podiumColor ?? new THREE.Color(0x5a5650);
  const podiumHeight = opts.podiumHeight ?? 1.15;
  const floorBandSpacing = opts.floorBandSpacing ?? 3.5;
  const weathering = opts.weathering ?? 0.55;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRoofColor = { value: roofCol };
    shader.uniforms.uHasRoofSplit = { value: hasRoofSplit };
    shader.uniforms.uPodiumColor = { value: podiumCol };
    shader.uniforms.uPodiumHeight = { value: podiumHeight };
    shader.uniforms.uFloorBandSpacing = { value: floorBandSpacing };
    shader.uniforms.uWeathering = { value: weathering };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vArchWp;
varying vec3 vArchWn;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 archWorld = modelMatrix * vec4(transformed, 1.0);
vArchWp = archWorld.xyz;
vArchWn = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uRoofColor;
uniform float uHasRoofSplit;
uniform vec3 uPodiumColor;
uniform float uPodiumHeight;
uniform float uFloorBandSpacing;
uniform float uWeathering;
varying vec3 vArchWp;
varying vec3 vArchWn;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Smooth continuous multi-frequency organic patina (subtle plaster aging + vertical rain streaks, zero blocky grid)
float p1 = sin(vArchWp.x * 0.42 + vArchWp.z * 0.37) * cos(vArchWp.y * 0.65 + vArchWp.x * 0.21);
float p2 = sin(vArchWp.x * 1.35 - vArchWp.z * 1.18) * sin(vArchWp.y * 0.35);
float rainStreak = sin((vArchWp.x + vArchWp.z) * 2.15 + sin(vArchWp.x * 0.7) * 1.4) * 0.5 + 0.5;
float patina = 1.0 + uWeathering * (0.08 * p1 + 0.05 * p2 - 0.09 * rainStreak * smoothstep(1.0, 9.0, vArchWp.y));

// Subtle warm/damp base grounding splash near pavement
float baseDamp = mix(1.0 - 0.24 * uWeathering, 1.0, smoothstep(0.0, 1.4, vArchWp.y));

// Ground-floor granite plinth / commercial podium color band
float isWall = 1.0 - smoothstep(0.55, 0.75, abs(vArchWn.y));
float podiumMask = isWall * (1.0 - smoothstep(uPodiumHeight - 0.12, uPodiumHeight + 0.12, vArchWp.y));

// Architectural horizontal cornice / floor divider lines
float bandPhase = abs(fract(vArchWp.y / uFloorBandSpacing) - 0.5);
float floorTrim = isWall * (1.0 - smoothstep(0.018, 0.055, bandPhase)) * 0.14;

// Distinct roof surface coloring for single-material landmarks (e.g. malls, cinema, supermarket)
float roofMask = uHasRoofSplit * smoothstep(0.58, 0.76, vArchWn.y) * step(2.0, vArchWp.y);

vec3 agedWall = diffuseColor.rgb * patina * baseDamp;
agedWall = mix(agedWall, agedWall * uPodiumColor * 1.35, podiumMask * 0.72);
agedWall *= (1.0 - floorTrim);
vec3 agedRoof = uRoofColor * (0.90 + 0.12 * p1);

diffuseColor.rgb = mix(agedWall, agedRoof, roofMask);`,
      );
  };
  mat.customProgramCacheKey = () => `glb_weathered_arch_${cacheTag}`;
}

/**
 * Architectural glazing: crisp sky-blue reflection + subtle aluminum mullions in daytime
 * and warm inviting interior room lights at night.
 */
function enhanceArchitecturalGlass(
  mat: THREE.MeshStandardMaterial,
  nightUniform: { value: number },
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = nightUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGlassWp;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vGlassWp = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNightFactor;
varying vec3 vGlassWp;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float frameH = smoothstep(0.025, 0.065, abs(fract(vGlassWp.y * 0.5) - 0.5));
float frameV = smoothstep(0.02, 0.055, abs(fract((vGlassWp.x + vGlassWp.z) * 0.62) - 0.5));
float mullion = min(frameH, frameV);
float skyReflect = mix(0.84, 1.22, clamp(vGlassWp.y / 24.0, 0.0, 1.0));
diffuseColor.rgb = mix(vec3(0.42, 0.46, 0.52), diffuseColor.rgb * skyReflect, mullion);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
vec3 winCell = floor(vec3(vGlassWp.x * 0.42, vGlassWp.y * 0.34, vGlassWp.z * 0.42));
float winRnd = fract(sin(dot(winCell, vec3(127.1, 311.7, 74.7))) * 43758.5453);
float isShopfront = step(vGlassWp.y, 4.0) * step(0.3, vGlassWp.y);
float litUpper = step(0.42, winRnd) * step(4.0, vGlassWp.y);
float lit = max(isShopfront * 0.9, litUpper);
vec3 warmRoom = mix(vec3(1.0, 0.86, 0.58), vec3(0.95, 0.92, 0.84), fract(winRnd * 19.1));
vec3 daySheen = vec3(0.14, 0.20, 0.26) * (1.0 - uNightFactor);
totalEmissiveRadiance += daySheen + warmRoom * mix(0.20 * isShopfront, 1.35 * lit, uNightFactor);`,
      );
  };
  mat.customProgramCacheKey = () => 'glb_arch_glass_v4';
}

/**
 * Clean smooth base ground treatment: warm stone sidewalk grid + lush sunlit meadow grass,
 * while razor-sharp vector asphalt avenues, granite curbs, and central plaza sit cleanly on top via glbDecor.ts.
 */
function enhanceCleanBaseGround(
  mat: THREE.MeshStandardMaterial,
  sidewalkTex: THREE.Texture,
): void {
  mat.roughness = 0.9;
  mat.metalness = 0.0;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSidewalkMap = { value: sidewalkTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundWp;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vGroundWp = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uSidewalkMap;
varying vec3 vGroundWp;`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec4 baseSample = texture2D(map, vMapUv);
  vec3 mc = baseSample.rgb;
  float greenExcess = mc.g - max(mc.r, mc.b);
  float grassBlend = smoothstep(0.006, 0.045, greenExcess);

  vec3 paverGrain = texture2D(uSidewalkMap, vGroundWp.xz * 0.28).rgb;
  float slabX = smoothstep(0.015, 0.045, abs(fract(vGroundWp.x * 0.8) - 0.5));
  float slabZ = smoothstep(0.015, 0.045, abs(fract(vGroundWp.z * 0.8) - 0.5));
  float slabLine = mix(0.84, 1.0, min(slabX, slabZ));
  vec3 cleanPaving = vec3(0.47, 0.45, 0.42) * (0.78 + 0.34 * paverGrain) * slabLine;

  float meadowWave = sin(vGroundWp.x * 0.06) * cos(vGroundWp.z * 0.07) * 0.5 + 0.5;
  vec3 freshGrass = mix(vec3(0.20, 0.36, 0.14), vec3(0.28, 0.44, 0.18), meadowWave) * (0.84 + 0.24 * paverGrain);

  diffuseColor *= vec4(mix(cleanPaving, freshGrass, grassBlend), 1.0);
#endif`,
      );
  };
  mat.customProgramCacheKey = () => 'glb_clean_base_ground_v4';
}

function findTopSemanticName(obj: THREE.Object3D): string {
  let cur: THREE.Object3D | null = obj;
  let lastValid = obj.name || '';
  while (cur && cur.parent) {
    if (cur.parent.name === '场景' || cur.parent.name === '地面系统') {
      return cur.name || lastValid;
    }
    if (cur.name) lastValid = cur.name;
    cur = cur.parent;
  }
  return lastValid;
}

interface SignDesign {
  bg: string;
  bg2: string;
  accent: string;
  text: string;
  sub: string;
  subColor: string;
  badge?: string;
  isLightBg?: boolean;
}

function getModernSignDesign(shopName: string, idx: number): SignDesign {
  if (/火锅|冷锅鱼/.test(shopName)) {
    return idx % 2 === 0
      ? {
          bg: '#b91c1c',
          bg2: '#881337',
          accent: '#fde047',
          text: '#fffbeb',
          sub: 'CHENGDU HOTPOT · 鲜切现烫',
          subColor: '#fef08a',
          badge: '锅',
        }
      : {
          bg: '#fffbf0',
          bg2: '#fef3c7',
          accent: '#b91c1c',
          text: '#7f1d1d',
          sub: '牛油老灶 · 鲜毛肚',
          subColor: '#b45309',
          badge: '辣',
          isLightBg: true,
        };
  }
  if (/串串|烧烤|冒菜|兔头/.test(shopName)) {
    return idx % 2 === 0
      ? {
          bg: '#fff7ed',
          bg2: '#ffedd5',
          accent: '#ea580c',
          text: '#7c2d12',
          sub: '街头热辣 · 现穿现煮',
          subColor: '#c2410c',
          badge: '串',
          isLightBg: true,
        }
      : {
          bg: '#c2410c',
          bg2: '#9a3412',
          accent: '#fef08a',
          text: '#ffffff',
          sub: 'NIGHT BISTRO · 成都风味',
          subColor: '#fed7aa',
        };
  }
  if (/茶社|茶馆/.test(shopName)) {
    return {
      bg: '#f5efe6',
      bg2: '#e8dcc8',
      accent: '#78350f',
      text: '#451a03',
      sub: 'TEA HOUSE · 盖碗新茶 · 慢生活',
      subColor: '#92400e',
      badge: '茶',
      isLightBg: true,
    };
  }
  if (/影院/.test(shopName)) {
    return {
      bg: '#1d4ed8',
      bg2: '#1e3a8a',
      accent: '#facc15',
      text: '#ffffff',
      sub: 'CINEMA · IMAX · 杜比全景声',
      subColor: '#bfdbfe',
    };
  }
  if (/药房/.test(shopName)) {
    return {
      bg: '#ffffff',
      bg2: '#ecfdf5',
      accent: '#059669',
      text: '#065f46',
      sub: '24H 社区健康药房 · 便民诊所',
      subColor: '#047857',
      badge: '+',
      isLightBg: true,
    };
  }
  if (/银行/.test(shopName)) {
    return {
      bg: '#0f4c81',
      bg2: '#0c3559',
      accent: '#fbbf24',
      text: '#ffffff',
      sub: 'COMMUNITY BANK · 24H ATM',
      subColor: '#fde68a',
    };
  }
  if (/超市|购物中心|生活广场|便利店|杂货铺/.test(shopName)) {
    return idx % 2 === 0
      ? {
          bg: '#0d9488',
          bg2: '#0f766e',
          accent: '#fef08a',
          text: '#ffffff',
          sub: 'FRESH MARKET · 24H 社区生活',
          subColor: '#ccfbf1',
        }
      : {
          bg: '#ffffff',
          bg2: '#f8fafc',
          accent: '#f97316',
          text: '#0f172a',
          sub: 'DAILY MART · 品质日用生鲜',
          subColor: '#ea580c',
          isLightBg: true,
        };
  }
  const bistroStyles: SignDesign[] = [
    {
      bg: '#ffffff',
      bg2: '#f5f5f4',
      accent: '#16a34a',
      text: '#1c1917',
      sub: '手工现做 · 社区口碑小馆',
      subColor: '#15803d',
      isLightBg: true,
    },
    {
      bg: '#2563eb',
      bg2: '#1d4ed8',
      accent: '#fde047',
      text: '#ffffff',
      sub: 'CHENGDU KITCHEN · 每日鲜烹',
      subColor: '#dbeafe',
    },
    {
      bg: '#fef9c3',
      bg2: '#fef08a',
      accent: '#b45309',
      text: '#451a03',
      sub: '风味面馆 · 邻里食堂',
      subColor: '#92400e',
      isLightBg: true,
    },
  ];
  return bistroStyles[idx % bistroStyles.length];
}

function createModernSignTexture(shopName: string, idx: number): THREE.CanvasTexture {
  const d = getModernSignDesign(shopName, idx);
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 176;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
  grad.addColorStop(0, d.bg);
  grad.addColorStop(1, d.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = d.accent;
  if (d.isLightBg) {
    ctx.fillRect(0, 0, 18, c.height);
    ctx.fillRect(0, c.height - 9, c.width, 9);
  } else {
    ctx.fillRect(0, 0, c.width, 8);
    ctx.fillRect(0, c.height - 8, c.width, 8);
  }

  let textCenterX = c.width / 2;
  if (d.badge) {
    ctx.fillStyle = d.accent;
    ctx.beginPath();
    ctx.arc(82, c.height / 2, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = d.isLightBg ? '#ffffff' : '#7f1d1d';
    ctx.font = '900 38px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.badge, 82, c.height / 2 + 2);
    textCenterX = c.width / 2 + 34;
  }

  const label = shopName.slice(0, 10);
  const fontSize = label.length <= 5 ? 60 : label.length <= 7 ? 50 : 40;
  ctx.fillStyle = d.text;
  ctx.font = `800 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, textCenterX, 72);

  ctx.fillStyle = d.subColor;
  ctx.font = '600 20px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(d.sub, textCenterX, 130);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Reskins the Scene GLB with rich, varied, subtly weathered Chengdu architectural PBR materials:
 * - Zero blank whitebox slabs: every house, shop, mall, cinema, supermarket & tower gets distinct rich color + real brick/tile/concrete PBR
 * - Automatic roof-vs-wall normal splitting & stone podium banding on single-material landmark buildings
 * - Smooth organic patina & rain weathering (no blocky pixels)
 * - 35 crisp backlit shop signs + rooftop landmark billboards on major buildings
 */
export function applyChengduReskin(
  root: THREE.Object3D,
  lightboxes: GlbLightbox[],
  parentForSigns: THREE.Group,
): GlbReskinHandle {
  const nightUniform = { value: 0 };
  const loader = new THREE.TextureLoader();
  const ownedTextures: THREE.Texture[] = [];
  const matCache = new Map<string, THREE.MeshStandardMaterial>();
  const signMaterials: THREE.MeshStandardMaterial[] = [];
  const ownedGeos: THREE.BufferGeometry[] = [];

  const loadPbr = (key: PbrSetKey): LoadedPbrSet => ({
    map: loadTiledTex(loader, `${PBR_BASE}/${key}_diff.webp`, true, ownedTextures),
    normalMap: loadTiledTex(loader, `${PBR_BASE}/${key}_nor.webp`, false, ownedTextures),
    roughnessMap: loadTiledTex(loader, `${PBR_BASE}/${key}_rough.webp`, false, ownedTextures),
  });

  const pbrSets: Record<PbrSetKey, LoadedPbrSet> = {
    facade_tile: loadPbr('facade_tile'),
    brick_red: loadPbr('brick_red'),
    brick_grey: loadPbr('brick_grey'),
    concrete: loadPbr('concrete'),
    roof_tiles: loadPbr('roof_tiles'),
  };

  const sidewalkTex = loadTiledTex(loader, `${PBR_BASE}/sidewalk_diff.webp`, true, ownedTextures);

  const getWeatheredMat = (
    cacheKey: string,
    pbrKey: PbrSetKey,
    tintHex: number,
    roughness: number,
    metalness: number,
    normalScale: number,
    weatherOpts: WeatheringOpts,
  ): THREE.MeshStandardMaterial => {
    const existing = matCache.get(cacheKey);
    if (existing) return existing;
    const set = pbrSets[pbrKey];
    const mat = new THREE.MeshStandardMaterial({
      color: tintHex,
      map: set.map,
      normalMap: set.normalMap,
      normalScale: new THREE.Vector2(normalScale, normalScale),
      roughness,
      metalness,
    });
    enhanceWeatheredArchitecture(mat, cacheKey, weatherOpts);
    matCache.set(cacheKey, mat);
    return mat;
  };

  const getGlassMat = (cacheKey: string, tintHex: number): THREE.MeshStandardMaterial => {
    const existing = matCache.get(cacheKey);
    if (existing) return existing;
    const mat = new THREE.MeshStandardMaterial({
      color: tintHex,
      roughness: 0.14,
      metalness: 0.36,
    });
    enhanceArchitecturalGlass(mat, nightUniform);
    matCache.set(cacheKey, mat);
    return mat;
  };

  // 8 rich, distinct residential neighborhood palettes (warm terracotta, Chengdu ochre, celadon sage, sandstone, heritage brick...)
  const housePalettes: ReadonlyArray<{ pbr: PbrSetKey; tint: number; podium: number; roof: number }> = [
    { pbr: 'brick_red', tint: 0xd9927c, podium: 0x6b5c52, roof: 0x4b5563 }, // warm Sichuan terracotta red brick
    { pbr: 'facade_tile', tint: 0xe6c387, podium: 0x7a6855, roof: 0x5c473c }, // warm Chengdu ochre-yellow tile
    { pbr: 'facade_tile', tint: 0xa6c4b2, podium: 0x5c6b63, roof: 0x45545e }, // soft celadon-sage tile
    { pbr: 'brick_grey', tint: 0xc2ccd6, podium: 0x5b6470, roof: 0x4a423e }, // heritage slate-blue brick
    { pbr: 'facade_tile', tint: 0xe5b899, podium: 0x785e50, roof: 0x4d5561 }, // warm apricot sandstone
    { pbr: 'concrete', tint: 0xdccaa8, podium: 0x706352, roof: 0x6b473a }, // aged cream-buff stucco
    { pbr: 'brick_red', tint: 0xc98b88, podium: 0x635052, roof: 0x3f4752 }, // dusty rose-clay brick
    { pbr: 'concrete', tint: 0xc4c7a3, podium: 0x616351, roof: 0x4f443b }, // warm olive-limestone
  ];

  // 8 vibrant, varied street-shop palettes so adjacent shops NEVER look like identical triplets
  const shopPalettes: ReadonlyArray<{ pbr: PbrSetKey; tint: number; podium: number; roof: number }> = [
    { pbr: 'brick_red', tint: 0xd6846c, podium: 0x59453c, roof: 0x5b636e }, // classic red-terracotta shopfront
    { pbr: 'facade_tile', tint: 0xe8be74, podium: 0x6e5942, roof: 0x525861 }, // warm mustard-ochre tile
    { pbr: 'facade_tile', tint: 0x8bb8b0, podium: 0x465c59, roof: 0x4b5561 }, // retro Chengdu teal-green ceramic
    { pbr: 'brick_grey', tint: 0x9fb2c7, podium: 0x4c5866, roof: 0x52565c }, // cool blue-grey urban brick
    { pbr: 'concrete', tint: 0xdeb08c, podium: 0x695141, roof: 0x5a5e66 }, // warm clay-sandstone
    { pbr: 'brick_red', tint: 0xc97b78, podium: 0x594243, roof: 0x4c525c }, // muted burgundy-brick
    { pbr: 'facade_tile', tint: 0xd4cc9a, podium: 0x615e49, roof: 0x545961 }, // warm olive-cream tile
    { pbr: 'brick_grey', tint: 0xc4b8aa, podium: 0x575049, roof: 0x4b5059 }, // weathered taupe stone brick
  ];

  const officePalettes: ReadonlyArray<{ tint: number; podium: number }> = [
    { tint: 0x84a0bd, podium: 0x3f4e5e }, // steel-blue architectural tower
    { tint: 0xb8a692, podium: 0x544a40 }, // warm champagne-bronze tower
    { tint: 0x95a8a3, podium: 0x43524f }, // sage-titanium curtain tower
    { tint: 0xa1a8b8, podium: 0x494e59 }, // cool silver-slate tower
  ];

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!origMat) return;

    const topName = findTopSemanticName(obj);
    const stdOrig = origMat as THREE.MeshStandardMaterial;

    // 1. Base ground tiles
    if (stdOrig.map && topName.startsWith('地面')) {
      enhanceCleanBaseGround(stdOrig, sidewalkTex);
      obj.receiveShadow = true;
      obj.castShadow = false;
      return;
    }

    // Hide raw whitebox lightbox boxes (replaced by crisp backlit architectural signboxes)
    if (topName.startsWith('店面门头灯箱')) {
      obj.visible = false;
      return;
    }

    // Skip low-poly props replaced by high-res local GLBs
    if (/^(树|长椅|垃圾桶|伤心凉粉三轮车|蛋烘糕小车|糖油果子小车|砸砸釉炒串推车)/.test(topName)) {
      return;
    }

    obj.castShadow = true;
    obj.receiveShadow = true;

    const palette = String((origMat.userData as { palette?: string } | undefined)?.palette ?? '');
    const h = hashString(topName);
    const isOldApt = topName.startsWith('老公房楼');
    const isHouse = topName.startsWith('独栋住宅') || topName.startsWith('连接体');
    const isOffice = topName.startsWith('美式市中心办公高楼');
    const isTeahouse = /茶社|茶馆|邻里亭/.test(topName);
    const isStall = /^(烧烤摊|面摊|流动小吃车|蛋烘糕车|集市摊位)/.test(topName);
    const isDetailProp = /^(空调外机|太阳能热水器|挑阳台|墙挂件|跨巷挂件|变电箱|井盖|长柄件立架|立面墙面模块)/.test(topName);
    const isShop =
      /火锅|串串|冒菜|甜水面|蹄花|水饺|烧烤|卤味|豆花|烤鸭|豌豆面|兔头|凉粉|冷锅鱼|煎蛋面|杂货铺|便利店|生活广场|购物中心|超市|影院|银行|药房/.test(
        topName,
      );

    // Preserve cinemap's intentional `mat·tint` wall color when present (lifted gently so PBR texture stays vibrant)
    const isCinemapTint = (origMat.name || '').startsWith('mat·tint');
    const origColor = stdOrig.color ? stdOrig.color.clone() : null;
    const tintedHexFromSource = (() => {
      if (!isCinemapTint || !origColor) return null;
      const lifted = origColor.clone().multiplyScalar(1.38);
      lifted.r = Math.min(0.95, lifted.r);
      lifted.g = Math.min(0.95, lifted.g);
      lifted.b = Math.min(0.95, lifted.b);
      return lifted.getHex();
    })();

    if (palette === 'glass' || topName.startsWith('窗')) {
      obj.material = getGlassMat(isOffice ? 'glass_office' : 'glass_std', isOffice ? 0x6ea0cc : 0x6f9ec4);
      return;
    }

    // Specialized crisp styling for newly added urban life props (AC units, solar heaters, stalls, manholes, utility boxes)
    if (isDetailProp) {
      if (topName.startsWith('井盖')) {
        obj.castShadow = false;
        obj.material = getWeatheredMat('prop_manhole', 'concrete', 0x454c56, 0.72, 0.45, 0.3, {
          weathering: 0.35,
          podiumHeight: 0.01,
        });
      } else if (topName.startsWith('空调外机')) {
        obj.material = getWeatheredMat('prop_ac_unit', 'concrete', 0xdde3ea, 0.48, 0.3, 0.12, {
          weathering: 0.25,
          podiumHeight: 0.01,
        });
      } else if (topName.startsWith('太阳能热水器')) {
        const isTank = palette === 'metal' || palette === 'trim' || palette === 'bld';
        obj.material = getWeatheredMat(
          isTank ? 'prop_solar_tank' : 'prop_solar_tubes',
          'concrete',
          isTank ? 0xcfd7e0 : 0x2a3b52,
          isTank ? 0.32 : 0.22,
          isTank ? 0.65 : 0.4,
          0.1,
          { weathering: 0.15, podiumHeight: 0.01 },
        );
      } else if (topName.startsWith('变电箱')) {
        obj.material = getWeatheredMat('prop_transformer', 'concrete', 0x73857d, 0.55, 0.35, 0.2, {
          weathering: 0.35,
          podiumHeight: 0.1,
        });
      } else {
        // Balconies, laundry racks, security cages, cross-alley hangers
        ensureBoxUVs(obj, 2.4);
        const col =
          palette === 'metal'
            ? 0x4b5563
            : palette === 'accent'
              ? [0xd97706, 0x0d9488, 0xc2410c, 0x2563eb][h % 4]
              : tintedHexFromSource ?? 0xd8cbb8;
        obj.material = getWeatheredMat(`prop_attach_${col}`, 'concrete', col, 0.7, palette === 'metal' ? 0.5 : 0.05, 0.25, {
          weathering: 0.38,
          podiumHeight: 0.05,
        });
      }
      return;
    }

    if (isStall) {
      if (!obj.geometry.getAttribute('uv')) ensureBoxUVs(obj, 1.8);
      const awningPalette = [0xd9483b, 0x0f766e, 0xd97706, 0x2563eb, 0xb45309];
      const stallHex =
        palette === 'accent' || palette === 'roof' || palette === 'sail'
          ? awningPalette[h % awningPalette.length]
          : palette === 'wood' || palette === 'door'
            ? 0xa47148
            : palette === 'metal'
              ? 0x707b8a
              : 0xf0e4d2;
      obj.material = getWeatheredMat(`stall_${stallHex}`, 'facade_tile', stallHex, 0.68, palette === 'metal' ? 0.45 : 0.05, 0.2, {
        weathering: 0.22,
        podiumHeight: 0.05,
      });
      return;
    }

    const tileMeters = isOffice ? 5.5 : palette === 'roof' || palette === 'roofDark' ? 2.6 : 3.0;
    ensureBoxUVs(obj, tileMeters);

    if (palette === 'roof' || palette === 'roofDark') {
      if (isHouse || isTeahouse || isOldApt) {
        const villaRoofs = [0x4c586b, 0x7c4a3c, 0x4d5e54, 0x5b524d];
        const rHex = tintedHexFromSource ?? villaRoofs[h % villaRoofs.length];
        obj.material = getWeatheredMat(`roof_villa_${rHex}`, 'roof_tiles', rHex, 0.78, 0.05, 0.55, {
          weathering: 0.45,
          podiumHeight: 0.1,
        });
      } else {
        obj.material = getWeatheredMat('roof_comm_slate', 'concrete', 0x78828f, 0.84, 0.04, 0.35, {
          weathering: 0.55,
          podiumHeight: 0.1,
        });
      }
    } else if (palette === 'trim') {
      obj.material = getWeatheredMat('trim_warm_stone', 'concrete', tintedHexFromSource ?? 0xdcd4c6, 0.68, 0.05, 0.25, {
        weathering: 0.3,
        podiumHeight: 0.1,
      });
    } else if (palette === 'metal') {
      obj.material = getWeatheredMat('metal_bronze', 'concrete', 0x5c6470, 0.42, 0.55, 0.2, {
        weathering: 0.25,
        podiumHeight: 0.1,
      });
    } else if (palette === 'wood' || palette === 'door') {
      const woodHex = palette === 'door' ? 0x8a5b38 : 0xa67449;
      obj.material = getWeatheredMat(`wood_${woodHex}`, 'concrete', woodHex, 0.72, 0.04, 0.28, {
        weathering: 0.35,
        podiumHeight: 0.1,
      });
    } else if (palette === 'stone') {
      obj.material = getWeatheredMat('stone_plinth', 'concrete', tintedHexFromSource ?? 0xb8b2a6, 0.8, 0.03, 0.42, {
        weathering: 0.5,
        podiumHeight: 0.2,
      });
    } else if (palette === 'accent' || palette === 'sail') {
      const accHex = topName.startsWith('落地伞') ? (h % 2 === 0 ? 0xc2410c : 0x0f766e) : 0xb45309;
      obj.material = getWeatheredMat(`accent_${accHex}`, 'facade_tile', accHex, 0.6, 0.04, 0.2, {
        weathering: 0.2,
        podiumHeight: 0.1,
      });
    } else if (isOldApt) {
      // Newly added 5-6 story Chinese 老小区 apartment blocks: warm nostalgic brick/ceramic tile + distinct roof & 1F plinth
      const idx = h % housePalettes.length;
      const spec = housePalettes[idx];
      const aptTint = tintedHexFromSource ?? spec.tint;
      obj.material = getWeatheredMat(`oldapt_${idx}_${aptTint}`, spec.pbr, aptTint, 0.78, 0.03, 0.46, {
        roofColor: new THREE.Color(spec.roof),
        podiumColor: new THREE.Color(spec.podium),
        podiumHeight: 3.0,
        floorBandSpacing: 3.1,
        weathering: 0.58,
      });
    } else if (isOffice) {
      const spec = officePalettes[h % officePalettes.length];
      obj.material = getWeatheredMat(`office_${h % officePalettes.length}`, 'concrete', spec.tint, 0.52, 0.18, 0.32, {
        roofColor: new THREE.Color(0x56606e),
        podiumColor: new THREE.Color(spec.podium),
        podiumHeight: 5.0,
        floorBandSpacing: 4.0,
        weathering: 0.35,
      });
    } else if (isHouse) {
      const idx = h % housePalettes.length;
      const spec = housePalettes[idx];
      obj.material = getWeatheredMat(`house_${idx}`, spec.pbr, spec.tint, 0.8, 0.03, 0.48, {
        roofColor: new THREE.Color(spec.roof),
        podiumColor: new THREE.Color(spec.podium),
        podiumHeight: 1.0,
        floorBandSpacing: 3.2,
        weathering: 0.62,
      });
    } else if (isTeahouse) {
      obj.material = getWeatheredMat('teahouse_heritage', 'concrete', 0xdec8a4, 0.78, 0.03, 0.38, {
        roofColor: new THREE.Color(0x454f5e),
        podiumColor: new THREE.Color(0x6e533e),
        podiumHeight: 1.3,
        floorBandSpacing: 3.4,
        weathering: 0.58,
      });
    } else if (isShop) {
      // Custom flagship architectural color schemes for every major single-material landmark!
      if (topName.includes('锦里汇购物中心')) {
        obj.material = getWeatheredMat('landmark_mall', 'facade_tile', 0xd6b48e, 0.64, 0.1, 0.38, {
          roofColor: new THREE.Color(0x6e7682),
          podiumColor: new THREE.Color(0x695546),
          podiumHeight: 4.6,
          floorBandSpacing: 4.2,
          weathering: 0.45,
        });
      } else if (topName.includes('锦城影院')) {
        obj.material = getWeatheredMat('landmark_cinema', 'concrete', 0x627c99, 0.58, 0.14, 0.35, {
          roofColor: new THREE.Color(0x434d5c),
          podiumColor: new THREE.Color(0x7c5c40),
          podiumHeight: 4.8,
          floorBandSpacing: 4.5,
          weathering: 0.42,
        });
      } else if (topName.includes('锦江惠民超市')) {
        obj.material = getWeatheredMat('landmark_supermarket', 'brick_red', 0xd68c6e, 0.76, 0.04, 0.52, {
          roofColor: new THREE.Color(0x4a5566),
          podiumColor: new THREE.Color(0x6b5649),
          podiumHeight: 1.8,
          floorBandSpacing: 3.6,
          weathering: 0.58,
        });
      } else if (topName.includes('玉林生活广场')) {
        obj.material = getWeatheredMat('landmark_lifeplaza', 'facade_tile', 0xc9b48d, 0.68, 0.08, 0.4, {
          roofColor: new THREE.Color(0x66707d),
          podiumColor: new THREE.Color(0x595e66),
          podiumHeight: 3.8,
          floorBandSpacing: 3.8,
          weathering: 0.5,
        });
      } else if (topName.includes('药房')) {
        obj.material = getWeatheredMat('landmark_pharmacy', 'facade_tile', 0x99c4b0, 0.68, 0.04, 0.36, {
          roofColor: new THREE.Color(0x526360),
          podiumColor: new THREE.Color(0x526b62),
          podiumHeight: 1.5,
          floorBandSpacing: 3.3,
          weathering: 0.45,
        });
      } else if (topName.includes('银行')) {
        obj.material = getWeatheredMat('landmark_bank', 'brick_grey', 0x8ca4bd, 0.62, 0.1, 0.42, {
          roofColor: new THREE.Color(0x4d5968),
          podiumColor: new THREE.Color(0x4a5461),
          podiumHeight: 2.2,
          floorBandSpacing: 3.4,
          weathering: 0.42,
        });
      } else {
        const idx = h % shopPalettes.length;
        const spec = shopPalettes[idx];
        obj.material = getWeatheredMat(`shop_${idx}`, spec.pbr, spec.tint, 0.76, 0.04, 0.5, {
          roofColor: new THREE.Color(spec.roof),
          podiumColor: new THREE.Color(spec.podium),
          podiumHeight: 1.2,
          floorBandSpacing: 3.3,
          weathering: 0.62,
        });
      }
    } else {
      obj.material = getWeatheredMat('default_weathered', 'concrete', 0xcfc4b4, 0.78, 0.04, 0.38, {
        roofColor: new THREE.Color(0x646c78),
        podiumColor: new THREE.Color(0x665e54),
        podiumHeight: 1.0,
        weathering: 0.52,
      });
    }
  });

  // Mount 35 sleek backlit storefront signboxes
  const casingMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.38,
    metalness: 0.55,
  });
  matCache.set('__sign_casing', casingMat);

  const addSignBox = (
    label: string,
    idx: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    yaw: number,
  ) => {
    const tex = createModernSignTexture(label, idx);
    ownedTextures.push(tex);
    const signMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.38,
      roughness: 0.26,
      metalness: 0.04,
    });
    signMaterials.push(signMat);

    const boxDepth = 0.28;
    const casingGeo = new THREE.BoxGeometry(w + 0.14, h + 0.12, boxDepth);
    const faceGeo = new THREE.PlaneGeometry(w, h);
    ownedGeos.push(casingGeo, faceGeo);

    const holder = new THREE.Group();
    holder.position.set(x, y, z);
    holder.rotation.y = yaw;

    const casing = new THREE.Mesh(casingGeo, casingMat);
    casing.castShadow = true;
    holder.add(casing);

    const face = new THREE.Mesh(faceGeo, signMat);
    face.position.z = boxDepth / 2 + 0.015;
    holder.add(face);

    const backFace = new THREE.Mesh(faceGeo, signMat);
    backFace.position.z = -(boxDepth / 2 + 0.015);
    backFace.rotation.y = Math.PI;
    holder.add(backFace);

    parentForSigns.add(holder);
  };

  const genericHotpotNames = ['玉林路老火锅', '府南河老火锅', '冒椒火辣串串', '九眼桥老火锅'];
  let hotpotRenameIdx = 0;
  lightboxes.forEach((lb, idx) => {
    const wideAlongX = lb.sizeX >= lb.sizeZ;
    const panelW = Math.max(3.2, (wideAlongX ? lb.sizeX : lb.sizeZ) * 0.96);
    const panelH = Math.max(1.05, Math.min(1.42, lb.sizeY * 0.92));
    const dirX = Math.sin(lb.facingYaw);
    const dirZ = Math.cos(lb.facingYaw);
    const pushOut = (wideAlongX ? lb.sizeZ : lb.sizeX) * 0.28 + 0.18;
    const displayName =
      lb.boundShopName === '火锅店'
        ? genericHotpotNames[hotpotRenameIdx++ % genericHotpotNames.length]
        : lb.boundShopName;
    addSignBox(
      displayName,
      idx,
      lb.centerX + dirX * pushOut,
      lb.centerY + 0.08,
      lb.centerZ + dirZ * pushOut,
      panelW,
      panelH,
      lb.facingYaw,
    );
  });

  // Add bold landmark rooftop/fascia signs on major civic/mall buildings so big walls never feel bare
  const majorLandmarks: ReadonlyArray<{ name: string; x: number; y: number; z: number; w: number; h: number; yaw: number }> = [
    { name: '锦里汇购物中心', x: 0, y: 12.2, z: 53.6, w: 14, h: 3.0, yaw: Math.PI },
    { name: '锦城影院', x: -28, y: 15.5, z: 15.6, w: 10.5, h: 2.6, yaw: Math.PI },
    { name: '玉林生活广场', x: 59.5, y: 8.6, z: 30, w: 10.5, h: 2.4, yaw: -Math.PI / 2 },
    { name: '锦江惠民超市', x: 62.0, y: 7.4, z: 76, w: 9.5, h: 2.3, yaw: -Math.PI / 2 },
    { name: '鹤鸣茶社', x: -50, y: 5.2, z: -53.2, w: 5.2, h: 1.35, yaw: 0 },
    { name: '悦来老茶馆', x: 50, y: 5.2, z: -53.2, w: 5.2, h: 1.35, yaw: 0 },
  ];
  majorLandmarks.forEach((m, i) => addSignBox(m.name, 100 + i, m.x, m.y, m.z, m.w, m.h, m.yaw));

  return {
    setNightFactor(night: number) {
      const clamped = Math.max(0, Math.min(1, night));
      nightUniform.value = clamped;
      const intensity = 0.38 + clamped * 0.95;
      for (const m of signMaterials) {
        m.emissiveIntensity = intensity;
      }
    },
    dispose() {
      matCache.forEach((m) => m.dispose());
      signMaterials.forEach((m) => m.dispose());
      ownedTextures.forEach((t) => t.dispose());
      ownedGeos.forEach((g) => g.dispose());
    },
  };
}
