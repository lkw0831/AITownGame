import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  BUILDING_GLB_SPECS,
  ISO_GRID,
  computeRenderedBuildingFootprint,
  screenToIso,
  type Building,
} from '@aitown/shared';
import { buildYulinSchool3D } from './modularBuildings.js';

export interface Building3DHandle {
  group: THREE.Group;
  setNight: (isNight: boolean) => void;
  setCutaway: (open: boolean) => void;
}

const YAW_RAD = (ISO_GRID.yawDeg * Math.PI) / 180;
const PITCH_RAD = (ISO_GRID.pitchDeg * Math.PI) / 180;
const CAM_DIR = new THREE.Vector3(
  Math.sin(YAW_RAD) * Math.cos(PITCH_RAD),
  Math.sin(PITCH_RAD),
  Math.cos(YAW_RAD) * Math.cos(PITCH_RAD),
).normalize();

/** Native pixel aspect ratios for 2D fallback facades (real 3D heights live in BUILDING_GLB_SPECS). */
const PRESET_FACADE_SPEC: Record<
  Building['preset'],
  { url: string; aspect: number; widthBoost: number; glbRotYDeg?: number }
> = {
  apt_old_3: { url: '/assets/realistic/apt_old_3_ext.webp', aspect: 0.718, widthBoost: 1.04 },
  apt_guihua: { url: '/assets/realistic/apt_guihua_ext.webp', aspect: 0.747, widthBoost: 1.04 },
  apt_wenxin: { url: '/assets/realistic/apt_wenxin_ext.webp', aspect: 0.75, widthBoost: 1.04 },
  apt_highrise: { url: '/assets/realistic/apt_highrise_ext.webp', aspect: 0.683, widthBoost: 1.02 },
  yulin_tavern: { url: '/assets/realistic/yulin_tavern_ext.webp', aspect: 1.577, widthBoost: 1.05 },
  hotpot_restaurant: { url: '/assets/realistic/hotpot_ext.webp', aspect: 1.306, widthBoost: 1.04 },
  mall_complex: { url: '/assets/realistic/mall_complex_ext.webp', aspect: 1.146, widthBoost: 1.05 },
  yulin_market: { url: '/assets/realistic/yulin_market_ext.webp', aspect: 1.771, widthBoost: 1.05 },
  office_tower: { url: '/assets/realistic/office_tower_ext.webp', aspect: 0.744, widthBoost: 1.04 },
  police_station: { url: '/assets/realistic/police_station_ext.webp', aspect: 0.865, widthBoost: 1.02 },
  hospital: { url: '/assets/realistic/hospital_ext.webp', aspect: 1.292, widthBoost: 1.04 },
  bank: { url: '/assets/realistic/bank_ext.webp', aspect: 1.244, widthBoost: 1.04 },
  yulin_school: { url: '/assets/realistic/yulin_school_ext.webp', aspect: 1.339, widthBoost: 1.04 },
  yulin_scenery_shops: { url: '/assets/realistic/yulin_scenery_shops_ext.webp', aspect: 1.272, widthBoost: 1.04 },
};

const texLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();
const texCache = new Map<string, THREE.Texture>();
const glbTemplateCache = new Map<string, Promise<THREE.Group | null>>();
let aoSkirtTex: THREE.CanvasTexture | null = null;

function getFacadeTexture(url: string, maxAnisotropy: number): THREE.Texture {
  const cached = texCache.get(url);
  if (cached) return cached;
  const tex = texLoader.load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  texCache.set(url, tex);
  return tex;
}

function getAoSkirtTexture(): THREE.CanvasTexture {
  if (aoSkirtTex) return aoSkirtTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 28, 64, 64, 64);
  grad.addColorStop(0, 'rgba(18, 22, 28, 0.26)');
  grad.addColorStop(0.72, 'rgba(18, 22, 28, 0.14)');
  grad.addColorStop(1, 'rgba(18, 22, 28, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  aoSkirtTex = new THREE.CanvasTexture(c);
  aoSkirtTex.colorSpace = THREE.SRGBColorSpace;
  return aoSkirtTex;
}

function loadBuildingGlbTemplate(url: string): Promise<THREE.Group | null> {
  const existing = glbTemplateCache.get(url);
  if (existing) return existing;
  const p = new Promise<THREE.Group | null>((resolve) => {
    gltfLoader.load(
      url,
      (gltf) => {
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        // Normalize so base center sits at (0, 0, 0) and XZ fits unit square
        root.position.set(-center.x, -box.min.y, -center.z);
        const wrapper = new THREE.Group();
        wrapper.add(root);
        wrapper.userData = {
          normSizeX: Math.max(0.01, size.x),
          normSizeY: Math.max(0.01, size.y),
          normSizeZ: Math.max(0.01, size.z),
        };
        wrapper.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
          }
        });
        resolve(wrapper);
      },
      undefined,
      () => resolve(null),
    );
  });
  glbTemplateCache.set(url, p);
  return p;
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

function buildCleanInteriorCutaway(b: Building, su: number, sw: number): THREE.Group {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(su - 0.3, 0.08, sw - 0.3),
    new THREE.MeshStandardMaterial({ color: 0xd6cbb8, roughness: 0.84 }),
  );
  floor.position.set(0, 0.05, 0);
  floor.receiveShadow = true;
  g.add(floor);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xece6da, roughness: 0.9 });
  const backW = new THREE.Mesh(new THREE.BoxGeometry(su - 0.2, 3.0, 0.24), wallMat);
  backW.position.set(0, 1.5, -sw / 2 + 0.16);
  g.add(backW);
  const westW = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.0, sw - 0.2), wallMat);
  westW.position.set(-su / 2 + 0.16, 1.5, 0);
  g.add(westW);

  const woodMat = new THREE.MeshStandardMaterial({ color: 0x855c3c, roughness: 0.78 });
  if (b.preset === 'hotpot_restaurant' || b.preset === 'yulin_tavern') {
    const cols = Math.max(2, Math.floor((su - 3) / 4.2));
    for (let i = 0; i < cols; i++) {
      const tx = -(su - 4) / 2 + (i + 0.5) * ((su - 4) / cols);
      const tbl = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.76, 1.4), woodMat);
      tbl.position.set(tx, 0.42, -0.3);
      g.add(tbl);
    }
  } else {
    const desk = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.76, 1.0), woodMat);
    desk.position.set(-su * 0.15, 0.42, -sw * 0.18);
    g.add(desk);
  }
  g.visible = false;
  return g;
}

/**
 * Resolve optional user/API-generated `.glb` building model URL if present in `/api/models`.
 * Naming convention: `/assets/models/bldg_<id>.glb` (per-building hero) or `/assets/models/bldg_<preset>.glb` (reusable archetype).
 */
function resolveBuildingGlbUrl(b: Building, availableModels: Set<string>): string | null {
  const byId = `/assets/models/${b.id}.glb`;
  if (availableModels.has(byId)) return byId;
  const byPreset = `/assets/models/bldg_${b.preset}.glb`;
  if (availableModels.has(byPreset)) return byPreset;
  return null;
}

/**
 * Hybrid GLB-first Building Renderer:
 * 1. If a true-3D `.glb` exists in `/assets/models/`, loads, grounds (`minY = 0`), and scales it to the exact footprint.
 * 2. Otherwise renders the crisp photorealistic AI building facade seated cleanly ABOVE flush ground planes (zero slicing!)
 *    with a soft Contact AO grounding shadow under `basePolygon` and clean interior cutaway.
 */
export function buildChengduBuilding3D(
  b: Building,
  maxAnisotropy = 8,
  availableModels: Set<string> = new Set(),
): Building3DHandle {
  const { u0, w0, u1, w1 } = buildingFootprintMetric(b);
  const fp = computeRenderedBuildingFootprint(u0, w0, u1, w1, b.preset);
  const su = fp.visU;
  const sw = fp.visW;
  const cu = (u0 + u1) / 2;
  const cw = (w0 + w1) / 2;

  const group = new THREE.Group();
  group.position.set(cu, 0, cw);

  // Tight Contact AO skirt aligned strictly to the rendered 3D building base
  const aoMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(su + 0.9, sw + 0.9),
    new THREE.MeshBasicMaterial({
      map: getAoSkirtTexture(),
      transparent: true,
      depthWrite: false,
    }),
  );
  aoMesh.rotation.x = -Math.PI / 2;
  aoMesh.position.y = 0.018;
  group.add(aoMesh);

  // Dual-Track Modular PBR Prototype (`yulin_school` flagship): 360° crisp architectural geometry + decoupled 3D signage
  if (b.preset === 'yulin_school') {
    const modular = buildYulinSchool3D(b, su, sw, maxAnisotropy);
    group.add(modular.group);
    return {
      group,
      setNight: (isNight: boolean) => modular.setNight(isNight),
      setCutaway: (open: boolean) => modular.setCutaway(open),
    };
  }

  // Compute exact orthographic projected screen width of the (su x sw) footprint along the isometric camera plane
  const projWidthM = (su * Math.cos(YAW_RAD) + sw * Math.sin(YAW_RAD)) * (PRESET_FACADE_SPEC[b.preset]?.widthBoost ?? 1.04);
  const spec = PRESET_FACADE_SPEC[b.preset] ?? PRESET_FACADE_SPEC.apt_old_3;
  const extUrl = b.textures.exterior ?? spec.url;

  // Keep 6F residential sprites at true ~20m height (avoid 35m over-scaling on long slab footprints)
  const maxW = spec.aspect < 1.0 ? 15.8 : 21.5;
  const cardW = Math.max(9.5, Math.min(maxW, projWidthM));
  const cardH = cardW / spec.aspect;

  const extTex = getFacadeTexture(extUrl, maxAnisotropy);
  const extGeo = new THREE.PlaneGeometry(cardW, cardH);
  extGeo.translate(0, cardH / 2, 0);
  const extMat = new THREE.MeshBasicMaterial({
    map: extTex,
    transparent: true,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    toneMapped: false, // Keep AI-painted photorealistic contrast crisp under ACES lighting
  });
  const extMesh = new THREE.Mesh(extGeo, extMat);
  extMesh.rotation.y = YAW_RAD;
  // Seat card base at y = 0.05 (strictly above flush ground/courtyard planes y <= 0.022 -> ZERO horizontal ground-slicing!)
  extMesh.position.set(0, 0.05, 0);
  group.add(extMesh);

  // Optional 2.5D painted interior or clean 3D cutaway room for enterable buildings
  let intMesh: THREE.Mesh | null = null;
  let intMat: THREE.MeshBasicMaterial | null = null;
  let interior3D: THREE.Group | null = null;
  if (b.enterable !== false && b.hasInteriorCutaway) {
    if (b.textures.interior) {
      const intTex = getFacadeTexture(b.textures.interior, maxAnisotropy);
      const intGeo = new THREE.PlaneGeometry(cardW * 1.02, cardH * 0.86);
      intGeo.translate(0, (cardH * 0.86) / 2, 0);
      intMat = new THREE.MeshBasicMaterial({
        map: intTex,
        transparent: true,
        alphaTest: 0.08,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      intMesh = new THREE.Mesh(intGeo, intMat);
      intMesh.rotation.y = YAW_RAD;
      intMesh.position.set(0, 0.05, 0).addScaledVector(CAM_DIR, -5.5);
      intMesh.visible = false;
      group.add(intMesh);
    } else {
      interior3D = buildCleanInteriorCutaway(b, su, sw);
      group.add(interior3D);
    }
  }

  // Hot-slot #1: Upgrade automatically to TRUE 3D `.glb` calibrated 1:1 against 1.74m human avatars!
  let glbInstance: THREE.Group | null = null;
  const glbUrl = resolveBuildingGlbUrl(b, availableModels);
  if (glbUrl) {
    void loadBuildingGlbTemplate(glbUrl).then((tpl) => {
      if (!tpl) return;
      const clone = tpl.clone(true);
      const glbSpec = BUILDING_GLB_SPECS[b.preset] ?? BUILDING_GLB_SPECS.apt_old_3;
      const nx = tpl.userData.normSizeX || 1;
      const ny = tpl.userData.normSizeY || 1;
      const nz = tpl.userData.normSizeZ || 1;
      // Scale strictly to the shared rendered footprint (visU x realHeightM x visW) so visuals & colliders match 1:1
      clone.scale.set(su / nx, glbSpec.realHeightM / ny, sw / nz);
      if (spec.glbRotYDeg) {
        clone.rotation.y = (spec.glbRotYDeg * Math.PI) / 180;
      }
      // Sink 6cm into pavement so uneven AI-reconstructed wall bases never hover above ground
      clone.position.set(0, -0.06, 0);
      clone.traverse((obj) => {
        obj.matrixAutoUpdate = false;
        obj.updateMatrix();
      });
      group.add(clone);
      glbInstance = clone;
      extMesh.visible = false;
    });
  }

  let isCutaway = false;
  return {
    group,
    setNight: (isNight: boolean) => {
      extMat.color.setHex(isNight ? 0x8296ba : 0xffffff);
      if (intMat) intMat.color.setHex(isNight ? 0xffe4bd : 0xffffff);
    },
    setCutaway: (open: boolean) => {
      if (isCutaway === open) return;
      isCutaway = open;
      if (glbInstance) {
        glbInstance.visible = !open;
      } else {
        extMat.opacity = open ? (intMesh ? 0.08 : 0.22) : 1.0;
        extMat.depthWrite = !open;
      }
      if (intMesh) intMesh.visible = open;
      if (interior3D) interior3D.visible = open;
    },
  };
}
