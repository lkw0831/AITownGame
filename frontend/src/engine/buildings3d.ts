import * as THREE from 'three';
import { computeRenderedBuildingFootprint, screenToIso, type Building } from '@aitown/shared';
import { buildYulinSchool3D } from './modularBuildings.js';
import { buildModularChengduBuilding3D } from './modularChengduBuildings.js';

export interface Building3DHandle {
  group: THREE.Group;
  setNight: (isNight: boolean) => void;
  setCutaway: (open: boolean) => void;
}

let aoSkirtTex: THREE.CanvasTexture | null = null;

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

/**
 * True-3D Modular PBR Building Renderer for Chengdu Yulin:
 * Every building across all 14 presets uses real 3D architectural geometry, seamless PBR textures,
 * decoupled crisp Chinese signage, and clean enterable interior cutaways.
 */
export function buildChengduBuilding3D(
  b: Building,
  maxAnisotropy = 8,
  _availableModels: Set<string> = new Set(),
): Building3DHandle {
  const { u0, w0, u1, w1 } = buildingFootprintMetric(b);
  const fp = computeRenderedBuildingFootprint(u0, w0, u1, w1, b.preset);
  const su = fp.visU;
  const sw = fp.visW;
  const cu = (u0 + u1) / 2;
  const cw = (w0 + w1) / 2;

  const group = new THREE.Group();
  group.position.set(cu, 0, cw);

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

  const modular =
    b.preset === 'yulin_school'
      ? buildYulinSchool3D(b, su, sw, maxAnisotropy)
      : buildModularChengduBuilding3D(b, su, sw, maxAnisotropy);
  group.add(modular.group);
  return {
    group,
    setNight: (isNight: boolean) => modular.setNight(isNight),
    setCutaway: (open: boolean) => modular.setCutaway(open),
  };
}
