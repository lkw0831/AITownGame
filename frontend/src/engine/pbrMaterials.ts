import * as THREE from 'three';

export type PbrPackName =
  | 'asphalt'
  | 'sidewalk'
  | 'courtyard'
  | 'brick_grey'
  | 'brick_red'
  | 'facade_tile'
  | 'facade_plaster'
  | 'roof_tiles'
  | 'concrete';

interface LoadedPbrTextures {
  diff: THREE.Texture;
  nor: THREE.Texture;
  rough: THREE.Texture;
}

const loader = new THREE.TextureLoader();
const baseTextureCache = new Map<PbrPackName, LoadedPbrTextures>();

function loadRawPack(name: PbrPackName, maxAnisotropy: number): LoadedPbrTextures {
  const cached = baseTextureCache.get(name);
  if (cached) return cached;

  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };

  const pack: LoadedPbrTextures = {
    diff: configure(loader.load(`/assets/pbr/${name}_diff.webp`), true),
    nor: configure(loader.load(`/assets/pbr/${name}_nor.webp`), false),
    rough: configure(loader.load(`/assets/pbr/${name}_rough.webp`), false),
  };
  baseTextureCache.set(name, pack);
  return pack;
}

function cloneWithRepeat(tex: THREE.Texture, rx: number, ry: number): THREE.Texture {
  const c = tex.clone();
  c.needsUpdate = true;
  c.wrapS = THREE.RepeatWrapping;
  c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(Math.max(0.25, rx), Math.max(0.25, ry));
  return c;
}

export interface PbrMaterialOpts {
  repeatX: number;
  repeatY: number;
  color?: number;
  roughness?: number;
  metalness?: number;
  normalScale?: number;
  envMapIntensity?: number;
  polygonOffset?: boolean;
  polygonOffsetFactor?: number;
  maxAnisotropy?: number;
}

/**
 * Create a lightweight Three.js MeshStandardMaterial backed by shared CC0 Poly Haven WebP PBR maps.
 * Underlying ImageBitmaps are cached globally so dozens of surfaces cost minimal VRAM on iGPUs.
 */
export function makePbrMaterial(name: PbrPackName, opts: PbrMaterialOpts): THREE.MeshStandardMaterial {
  const pack = loadRawPack(name, opts.maxAnisotropy ?? 8);
  const diff = cloneWithRepeat(pack.diff, opts.repeatX, opts.repeatY);
  const nor = cloneWithRepeat(pack.nor, opts.repeatX, opts.repeatY);
  const rough = cloneWithRepeat(pack.rough, opts.repeatX, opts.repeatY);
  const ns = opts.normalScale ?? 0.65;

  const mat = new THREE.MeshStandardMaterial({
    map: diff,
    normalMap: nor,
    normalScale: new THREE.Vector2(ns, ns),
    roughnessMap: rough,
    color: opts.color ?? 0xffffff,
    roughness: opts.roughness ?? 0.92,
    metalness: opts.metalness ?? 0.02,
    envMapIntensity: opts.envMapIntensity ?? 0.65,
    polygonOffset: opts.polygonOffset ?? false,
    polygonOffsetFactor: opts.polygonOffsetFactor ?? 0,
  });
  return mat;
}
