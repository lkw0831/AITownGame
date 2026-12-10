import * as THREE from 'three';
import type { GlbLightbox } from '@aitown/shared';

export interface GlbReskinHandle {
  /** 0 = daytime, 1 = nighttime; smoothly drives lit windows & glowing shop lightboxes. */
  setNightFactor: (night: number) => void;
  dispose: () => void;
}

const RESIDENTIAL_WALL_TINTS = [
  0xe7d9c2, // warm cream stucco
  0xdfd4c6, // soft sand plaster
  0xd9cfc5, // Chengdu warm limestone gray
  0xe2ceba, // light apricot stucco
  0xd5c7b8, // weathered sandstone
];

const SHOP_WALL_TINTS = [
  0xdcc7ae, // warm ochre shopfront
  0xc9967e, // muted Sichuan terracotta brick
  0xd8d0c4, // warm architectural stone
  0xd2b89c, // cedar plaster
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Injects world-space triplanar procedural brick/stucco/wood/foliage micro-detail + night window glow
 * into a MeshStandardMaterial without requiring mesh UVs.
 */
function enhanceWorldSpaceMaterial(
  mat: THREE.MeshStandardMaterial,
  kind: 'wall' | 'roof' | 'glass' | 'wood' | 'stone' | 'foliage' | 'ground',
  nightUniform: { value: number },
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = nightUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGlbWorldPos;
varying vec3 vGlbWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 glbWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  glbWp = instanceMatrix * glbWp;
#endif
glbWp = modelMatrix * glbWp;
vGlbWorldPos = glbWp.xyz;
vGlbWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    let detailSnippet = '';
    if (kind === 'wall') {
      detailSnippet = `
        vec3 wp = vGlbWorldPos;
        float floorBand = smoothstep(0.06, 0.14, abs(fract(wp.y / 3.1) - 0.5));
        float panelX = smoothstep(0.03, 0.08, abs(fract((wp.x + wp.z) * 0.45) - 0.5));
        float grain = fract(sin(dot(floor(wp * 5.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float aoBase = mix(0.84, 1.0, smoothstep(0.0, 2.2, wp.y));
        diffuseColor.rgb *= aoBase * (0.93 + 0.05 * floorBand + 0.03 * panelX) * (0.96 + 0.08 * grain);
      `;
    } else if (kind === 'roof') {
      detailSnippet = `
        vec3 wp = vGlbWorldPos;
        float tileU = sin(wp.x * 11.0 + wp.z * 2.0) * 0.5 + 0.5;
        float tileV = sin(wp.z * 9.0) * 0.5 + 0.5;
        diffuseColor.rgb *= (0.88 + 0.14 * tileU * tileV);
      `;
    } else if (kind === 'wood') {
      detailSnippet = `
        vec3 wp = vGlbWorldPos;
        float stripe = sin((wp.x + wp.z) * 18.0 + sin(wp.y * 4.0) * 1.5) * 0.5 + 0.5;
        diffuseColor.rgb *= (0.88 + 0.16 * stripe);
      `;
    } else if (kind === 'stone') {
      detailSnippet = `
        vec3 wp = vGlbWorldPos;
        float g = fract(sin(dot(floor(wp * 4.5), vec3(19.1, 47.2, 71.7))) * 29311.3);
        diffuseColor.rgb *= (0.90 + 0.14 * g);
      `;
    } else if (kind === 'foliage') {
      detailSnippet = `
        vec3 wp = vGlbWorldPos;
        float leaf = fract(sin(dot(floor(wp * 3.8), vec3(15.7, 33.1, 59.3))) * 41231.9);
        float sunTop = mix(0.76, 1.12, smoothstep(1.2, 6.0, wp.y));
        diffuseColor.rgb *= sunTop * (0.86 + 0.24 * leaf);
      `;
    } else if (kind === 'ground') {
      // High-frequency world-space asphalt/stone micro-speckle so close-up streets stay crisp
      detailSnippet = `
        vec2 gp = vGlbWorldPos.xz;
        float fine = fract(sin(dot(floor(gp * 6.0), vec2(12.9898, 78.233))) * 43758.5453);
        float tile = smoothstep(0.04, 0.10, abs(fract(gp.x * 0.5) - 0.5)) * smoothstep(0.04, 0.10, abs(fract(gp.y * 0.5) - 0.5));
        float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        float tileWeight = smoothstep(0.45, 0.72, lum) * 0.04;
        diffuseColor.rgb *= (0.94 + 0.10 * fine - tileWeight * (1.0 - tile));
      `;
    } else if (kind === 'glass') {
      detailSnippet = `
        vec3 wp = vGlbWorldPos;
        float skyGrad = mix(0.75, 1.15, clamp(wp.y / 32.0, 0.0, 1.0));
        diffuseColor.rgb *= skyGrad;
      `;
    }

    const emissiveSnippet =
      kind === 'glass'
        ? `
        vec3 winCell = floor(vec3(vGlbWorldPos.x * 0.42, vGlbWorldPos.y * 0.34, vGlbWorldPos.z * 0.42));
        float winRnd = fract(sin(dot(winCell, vec3(127.1, 311.7, 74.7))) * 43758.5453);
        float lit = step(0.48, winRnd) * step(1.4, vGlbWorldPos.y);
        vec3 warmGlow = mix(vec3(1.0, 0.80, 0.48), vec3(0.95, 0.90, 0.75), fract(winRnd * 17.3));
        totalEmissiveRadiance += warmGlow * lit * uNightFactor * 1.35;
      `
        : '';

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNightFactor;
varying vec3 vGlbWorldPos;
varying vec3 vGlbWorldNorm;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
${detailSnippet}`,
      );

    if (emissiveSnippet) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
${emissiveSnippet}`,
      );
    }
  };
  mat.customProgramCacheKey = () => `glb_world_${kind}`;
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

function getSignStyle(shopName: string): {
  bg: string;
  bg2: string;
  border: string;
  text: string;
  sub: string;
  subColor: string;
} {
  if (/火锅|串串|烧烤|冒菜|冷锅鱼|兔头/.test(shopName)) {
    return {
      bg: '#7f1d1d',
      bg2: '#450a0a',
      border: '#f59e0b',
      text: '#fef3c7',
      sub: '地道成都老味道',
      subColor: '#fcd34d',
    };
  }
  if (/茶社|茶馆/.test(shopName)) {
    return {
      bg: '#2c1e16',
      bg2: '#1a110b',
      border: '#d4a359',
      text: '#fde68a',
      sub: '盖碗茶 · 摆龙门阵',
      subColor: '#e7c892',
    };
  }
  if (/影院/.test(shopName)) {
    return {
      bg: '#172554',
      bg2: '#0f172a',
      border: '#f59e0b',
      text: '#fffbeb',
      sub: 'IMAX · 杜比全景声',
      subColor: '#93c5fd',
    };
  }
  if (/药房/.test(shopName)) {
    return {
      bg: '#065f46',
      bg2: '#064e3b',
      border: '#6ee7b7',
      text: '#ffffff',
      sub: '社区健康 · 便民诊所',
      subColor: '#a7f3d0',
    };
  }
  if (/银行/.test(shopName)) {
    return {
      bg: '#134e4a',
      bg2: '#0f2f2f',
      border: '#fbbf24',
      text: '#f8fafc',
      sub: '24H 社区支行',
      subColor: '#fde68a',
    };
  }
  if (/超市|购物中心|生活广场|便利店|杂货铺/.test(shopName)) {
    return {
      bg: '#9a3412',
      bg2: '#7c2d12',
      border: '#fdba74',
      text: '#fff7ed',
      sub: '社区便民 · 生鲜日用',
      subColor: '#fed7aa',
    };
  }
  return {
    bg: '#3f2e21',
    bg2: '#271c14',
    border: '#eab308',
    text: '#fef9c3',
    sub: '成都玉林风味',
    subColor: '#fde047',
  };
}

function createShopSignTexture(shopName: string): THREE.CanvasTexture {
  const style = getSignStyle(shopName);
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 144;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, style.bg);
  grad.addColorStop(1, style.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.strokeStyle = style.border;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, c.width - 16, c.height - 16);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(16, 16, c.width - 32, c.height - 32);

  const label = shopName.slice(0, 10);
  const fontSize = label.length <= 5 ? 54 : label.length <= 7 ? 44 : 36;
  ctx.fillStyle = style.text;
  ctx.font = `800 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, c.width / 2, 62);

  ctx.fillStyle = style.subColor;
  ctx.font = '600 20px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(style.sub, c.width / 2, 110);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Reskins all whitebox materials in the loaded Scene GLB with warm Chengdu PBR shaders
 * and mounts crisp emissive Chinese shop signs onto all 35 lightbox nodes.
 */
export function applyChengduReskin(
  root: THREE.Object3D,
  lightboxes: GlbLightbox[],
  parentForSigns: THREE.Group,
): GlbReskinHandle {
  const nightUniform = { value: 0 };
  const matCache = new Map<string, THREE.MeshStandardMaterial>();
  const signMaterials: THREE.MeshStandardMaterial[] = [];
  const signTextures: THREE.Texture[] = [];
  const ownedGeos: THREE.BufferGeometry[] = [];

  const getCachedMat = (
    key: string,
    colorHex: number,
    roughness: number,
    metalness: number,
    kind: 'wall' | 'roof' | 'glass' | 'wood' | 'stone' | 'foliage',
  ): THREE.MeshStandardMaterial => {
    const existing = matCache.get(key);
    if (existing) return existing;
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness,
      metalness,
    });
    enhanceWorldSpaceMaterial(mat, kind, nightUniform);
    matCache.set(key, mat);
    return mat;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!origMat) return;

    const topName = findTopSemanticName(obj);
    const stdOrig = origMat as THREE.MeshStandardMaterial;

    // Ground tiles already have baked 2D road/plaza color textures — keep them and add micro-detail!
    if (stdOrig.map && topName.startsWith('地面')) {
      stdOrig.roughness = 0.94;
      stdOrig.metalness = 0.0;
      enhanceWorldSpaceMaterial(stdOrig, 'ground', nightUniform);
      obj.receiveShadow = true;
      obj.castShadow = false;
      return;
    }

    obj.castShadow = true;
    obj.receiveShadow = true;

    const palette = String((origMat.userData as { palette?: string } | undefined)?.palette ?? '');
    const h = hashString(topName);
    const isHouse = topName.startsWith('独栋住宅') || topName.startsWith('连接体');
    const isOffice = topName.startsWith('美式市中心办公高楼');
    const isTeahouse = /茶社|茶馆|邻里亭/.test(topName);
    const isShop = /火锅|串串|冒菜|甜水面|蹄花|水饺|烧烤|卤味|豆花|烤鸭|豌豆面|兔头|凉粉|冷锅鱼|煎蛋面|杂货铺|便利店|生活广场|购物中心|超市|影院|银行|药房/.test(topName);

    let nextMat: THREE.MeshStandardMaterial;
    if (palette === 'glass') {
      const hex = isOffice ? 0x5c7a94 : 0x5d768a;
      nextMat = getCachedMat(`glass_${isOffice ? 'off' : 'std'}`, hex, 0.14, 0.42, 'glass');
    } else if (palette === 'tree' || topName.startsWith('树')) {
      if (palette === 'trunk') {
        nextMat = getCachedMat('trunk', 0x5c4636, 0.92, 0.0, 'wood');
      } else {
        const treeTints = [0x4c7c44, 0x3f6f3b, 0x568449, 0x467442];
        const idx = h % treeTints.length;
        nextMat = getCachedMat(`tree_${idx}`, treeTints[idx], 0.86, 0.0, 'foliage');
      }
    } else if (palette === 'trunk') {
      nextMat = getCachedMat('trunk', 0x5c4636, 0.92, 0.0, 'wood');
    } else if (palette === 'roof' || palette === 'roofDark') {
      const roofHex = isTeahouse
        ? 0x3f434a
        : isHouse
          ? (h % 3 === 0 ? 0x6b473a : 0x4b5159)
          : palette === 'roofDark'
            ? 0x3c4047
            : 0x5a5e66;
      nextMat = getCachedMat(`roof_${roofHex}`, roofHex, 0.84, 0.08, 'roof');
    } else if (palette === 'wood' || palette === 'door') {
      const woodHex = isTeahouse ? 0x6d4229 : palette === 'door' ? 0x5b3c29 : 0x875d3e;
      nextMat = getCachedMat(`wood_${woodHex}`, woodHex, 0.78, 0.04, 'wood');
    } else if (palette === 'metal') {
      nextMat = getCachedMat('metal', 0x596270, 0.42, 0.62, 'stone');
    } else if (palette === 'trim') {
      const trimHex = isTeahouse ? 0xd9c7ad : 0xefe9de;
      nextMat = getCachedMat(`trim_${trimHex}`, trimHex, 0.76, 0.04, 'stone');
    } else if (palette === 'stone') {
      nextMat = getCachedMat('stone', 0x9b968c, 0.88, 0.02, 'stone');
    } else if (palette === 'accent' || palette === 'sail') {
      const accHex = topName.includes('小车') || topName.includes('三轮车') || topName.includes('推车')
        ? 0xc2410c
        : topName.startsWith('落地伞')
          ? (h % 2 === 0 ? 0xb91c1c : 0x1d4ed8)
          : 0x9f3c33;
      nextMat = getCachedMat(`accent_${accHex}`, accHex, 0.65, 0.05, 'stone');
    } else if (isOffice) {
      const offHex = palette === 'bld2' ? 0xbec7d1 : 0xd0d7de;
      nextMat = getCachedMat(`office_${offHex}`, offHex, 0.62, 0.14, 'wall');
    } else if (isHouse) {
      const idx = h % RESIDENTIAL_WALL_TINTS.length;
      const baseHex = RESIDENTIAL_WALL_TINTS[idx];
      nextMat = getCachedMat(`house_${idx}_${palette === 'bld2' ? 2 : 1}`, baseHex, 0.86, 0.02, 'wall');
    } else if (isTeahouse) {
      nextMat = getCachedMat('teahouse_wall', 0xe5d7be, 0.84, 0.02, 'wall');
    } else if (isShop) {
      const idx = h % SHOP_WALL_TINTS.length;
      const hex = topName.includes('影院')
        ? 0x475569
        : topName.includes('药房')
          ? 0xdcece5
          : topName.includes('银行')
            ? 0xd7e1e0
            : SHOP_WALL_TINTS[idx];
      nextMat = getCachedMat(`shop_${hex}`, hex, 0.82, 0.04, 'wall');
    } else if (topName.startsWith('长椅')) {
      nextMat = getCachedMat('bench_wood', 0x8b5a2b, 0.76, 0.05, 'wood');
    } else if (topName.startsWith('垃圾桶')) {
      nextMat = getCachedMat('trash_green', 0x2f6b4f, 0.52, 0.35, 'stone');
    } else {
      nextMat = getCachedMat('default_warm', 0xd6cfc3, 0.84, 0.04, 'wall');
    }

    obj.material = nextMat;
  });

  // Mount crisp glowing Chinese shop signs onto all 35 lightbox boxes
  for (const lb of lightboxes) {
    const tex = createShopSignTexture(lb.boundShopName);
    signTextures.push(tex);
    const signMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.18,
      roughness: 0.35,
      metalness: 0.08,
    });
    signMaterials.push(signMat);

    const wideAlongX = lb.sizeX >= lb.sizeZ;
    const panelW = Math.max(2.6, (wideAlongX ? lb.sizeX : lb.sizeZ) * 0.94);
    const panelH = Math.max(0.85, Math.min(1.5, lb.sizeY * 0.88));
    const halfDepth = (wideAlongX ? lb.sizeZ : lb.sizeX) * 0.5 + 0.08;

    const geo = new THREE.PlaneGeometry(panelW, panelH);
    ownedGeos.push(geo);

    const mesh = new THREE.Mesh(geo, signMat);
    const dirX = Math.sin(lb.facingYaw);
    const dirZ = Math.cos(lb.facingYaw);
    mesh.position.set(
      lb.centerX + dirX * halfDepth,
      lb.centerY + 0.05,
      lb.centerZ + dirZ * halfDepth,
    );
    mesh.rotation.y = lb.facingYaw;
    parentForSigns.add(mesh);
  }

  return {
    setNightFactor(night: number) {
      const clamped = Math.max(0, Math.min(1, night));
      nightUniform.value = clamped;
      const intensity = 0.18 + clamped * 1.15;
      for (const m of signMaterials) {
        m.emissiveIntensity = intensity;
      }
    },
    dispose() {
      matCache.forEach((m) => m.dispose());
      signMaterials.forEach((m) => m.dispose());
      signTextures.forEach((t) => t.dispose());
      ownedGeos.forEach((g) => g.dispose());
    },
  };
}
