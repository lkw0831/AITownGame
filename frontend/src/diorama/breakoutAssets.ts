import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { disposeThreeGroup, mergeGroupByMaterial } from './dioramaPalette';
import type { BreakoutWeaponId } from './breakoutAudio';

// =============================================================================
// 0. ZERO-FBO "FAKE BLOOM" ADDITIVE GLOW SPRITES & FLYING HELMET FX
// =============================================================================

let cachedGlowTexture: THREE.CanvasTexture | null = null;

export function getSharedGlowTexture(): THREE.CanvasTexture {
  if (cachedGlowTexture) return cachedGlowTexture;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  cachedGlowTexture = tex;
  return tex;
}

export function createGlowSprite(
  texture: THREE.Texture,
  colorHex: string,
  scale: number,
  opacity = 0.85,
): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: texture,
    color: colorHex,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.set(scale, scale, 1);
  return s;
}

export function createFlyingHelmetMesh(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(0.195, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const mat = new THREE.MeshStandardMaterial({ color: '#1e2736', roughness: 0.52, metalness: 0.32, side: THREE.DoubleSide });
  return new THREE.Mesh(geo, mat);
}

// =============================================================================
// 1. PROCEDURAL PBR TEXTURES FOR MACHINED GUNMETAL, KNURLING, OPTICS & WATCH
// =============================================================================

function createBrushedMetalMaps(baseHex: string, streakAlpha = 0.14): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const cColor = document.createElement('canvas');
  const cBump = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  cColor.width = cBump.width = cRough.width = size;
  cColor.height = cBump.height = cRough.height = size;
  const ctxC = cColor.getContext('2d')!;
  const ctxB = cBump.getContext('2d')!;
  const ctxR = cRough.getContext('2d')!;

  ctxC.fillStyle = baseHex;
  ctxC.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);
  ctxR.fillStyle = '#5c5c5c'; // ~0.36 roughness baseline
  ctxR.fillRect(0, 0, size, size);

  let s = 1337;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };

  // Fine horizontal CNC machining / brushed anodized grain
  for (let i = 0; i < 650; i++) {
    const y = rnd() * size;
    const x = rnd() * size;
    const w = 18 + rnd() * 90;
    const bright = rnd() > 0.5;
    ctxC.fillStyle = bright ? `rgba(255,255,255,${streakAlpha * 0.65})` : `rgba(0,0,0,${streakAlpha})`;
    ctxC.fillRect(x, y, w, 1 + rnd() * 1.2);
    ctxB.fillStyle = bright ? 'rgba(210,210,210,0.32)' : 'rgba(50,50,50,0.32)';
    ctxB.fillRect(x, y, w, 1);
    ctxR.fillStyle = bright ? 'rgba(72,72,72,0.35)' : 'rgba(130,130,130,0.35)';
    ctxR.fillRect(x, y, w, 1.4);
  }
  // Subtle micro-wear speckles & oil sheen variation
  for (let i = 0; i < 360; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 1 + rnd() * 3.5;
    ctxR.fillStyle = rnd() > 0.5 ? 'rgba(42,42,42,0.22)' : 'rgba(165,165,165,0.2)';
    ctxR.fillRect(x, y, r, r);
  }

  const wrap = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    map: wrap(cColor, true),
    bumpMap: wrap(cBump, false),
    roughnessMap: wrap(cRough, false),
  };
}

function createPolymerStippleBump(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#707070';
  ctx.fillRect(0, 0, size, size);
  // Crisp diamond checkering / stipple texture
  for (let y = 0; y < size; y += 8) {
    for (let x = 0; x < size; x += 8) {
      const off = (y / 8) % 2 === 0 ? 0 : 4;
      ctx.fillStyle = '#c8c8c8';
      ctx.beginPath();
      ctx.moveTo(x + off, y + 1);
      ctx.lineTo(x + off + 3, y + 4);
      ctx.lineTo(x + off, y + 7);
      ctx.lineTo(x + off - 3, y + 4);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function createEotechGlassTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Faint anti-reflective holographic blue-teal optical coating ONLY (no reticle when hip-firing!)
  const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, size * 0.62);
  bg.addColorStop(0, 'rgba(56, 189, 248, 0.05)');
  bg.addColorStop(0.75, 'rgba(14, 116, 144, 0.14)');
  bg.addColorStop(1, 'rgba(8, 51, 68, 0.28)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Subtle diagonal specular reflection streak on uncoated edge
  const sheen = ctx.createLinearGradient(0, 0, size, size);
  sheen.addColorStop(0, 'rgba(224, 242, 254, 0.12)');
  sheen.addColorStop(0.35, 'rgba(224, 242, 254, 0.0)');
  sheen.addColorStop(1, 'rgba(56, 189, 248, 0.08)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createEotechReticleTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Classic EOTech 68-MOA outer ring with 4 cardinal ticks + razor-crisp 1-MOA center dot (transparent bg)
  ctx.strokeStyle = 'rgba(255, 42, 42, 0.96)';
  ctx.shadowColor = '#ff1e1e';
  ctx.shadowBlur = 9;
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.stroke();

  const ticks: Array<[number, number, number, number]> = [
    [cx, cy - 62, cx, cy - 39],
    [cx, cy + 39, cx, cy + 62],
    [cx - 62, cy, cx - 39, cy],
    [cx + 39, cy, cx + 62, cy],
  ];
  for (const [x1, y1, x2, y2] of ticks) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  ctx.fillStyle = '#ff3b30';
  ctx.beginPath();
  ctx.arc(cx, cy, 4.4, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Procedural irregular organic blood splatter alpha texture (replaces flat solid red circles!). */
export function createBloodSplatterTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  let s = 4207;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };

  // Multi-lobe irregular pool silhouette
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  const lobes = 28;
  for (let i = 0; i <= lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    const wobble = 0.56 + 0.22 * Math.sin(a * 3 + 0.7) + 0.14 * Math.cos(a * 5 - 1.1) + (rnd() - 0.5) * 0.22;
    const r = size * 0.34 * wobble;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const grad = ctx.createRadialGradient(-8, -6, 6, 0, 0, size * 0.38);
  grad.addColorStop(0, 'rgba(54, 4, 6, 0.94)');
  grad.addColorStop(0.55, 'rgba(92, 10, 14, 0.84)');
  grad.addColorStop(0.84, 'rgba(118, 16, 20, 0.55)');
  grad.addColorStop(1, 'rgba(110, 14, 18, 0.0)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Satellite organic splatter streaks & droplets around pool perimeter
  for (let i = 0; i < 34; i++) {
    const a = rnd() * Math.PI * 2;
    const dist = size * (0.20 + rnd() * 0.24);
    const rx = 2.5 + rnd() * 9.5;
    const ry = rx * (0.45 + rnd() * 0.75);
    ctx.save();
    ctx.rotate(a);
    ctx.fillStyle = `rgba(${72 + Math.floor(rnd() * 42)}, ${7 + Math.floor(rnd() * 8)}, ${10 + Math.floor(rnd() * 8)}, ${0.42 + rnd() * 0.45})`;
    ctx.beginPath();
    ctx.ellipse(dist, (rnd() - 0.5) * 14, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Procedural chipped concrete bullet-impact crater with soot halo & micro-cracks. */
export function createBulletHoleTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Soft outer concrete dust & scorch halo
  const dust = ctx.createRadialGradient(cx, cy, 8, cx, cy, 56);
  dust.addColorStop(0, 'rgba(15, 18, 24, 0.92)');
  dust.addColorStop(0.32, 'rgba(55, 62, 72, 0.68)');
  dust.addColorStop(0.62, 'rgba(148, 154, 162, 0.34)');
  dust.addColorStop(1, 'rgba(148, 154, 162, 0.0)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, size, size);

  // Radial fracture cracks
  ctx.strokeStyle = 'rgba(20, 24, 30, 0.62)';
  ctx.lineWidth = 1.6;
  const angles = [0.2, 1.05, 1.95, 2.85, 3.65, 4.55, 5.45];
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const len = 24 + (i % 3) * 11;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10);
    ctx.lineTo(cx + Math.cos(a + 0.08) * (len * 0.55), cy + Math.sin(a + 0.08) * (len * 0.55));
    ctx.lineTo(cx + Math.cos(a - 0.05) * len, cy + Math.sin(a - 0.05) * len);
    ctx.stroke();
  }

  // Irregular dark inner crater with chipped pale rim
  ctx.strokeStyle = 'rgba(195, 198, 202, 0.55)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(cx, cy, 16, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#07090d';
  ctx.beginPath();
  ctx.arc(cx, cy, 13.5, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Realistic cast-iron M67 fragmentation grenade model (body, HE stripe, threaded fuze, spoon lever, pull ring). */
export function createM67GrenadeModel(isEnemy: boolean): THREE.Group {
  const g = new THREE.Group();

  // Machined/cast oval M67 iron shell (Lathe profile along Y)
  const shellPts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -0.095),
    new THREE.Vector2(0.048, -0.088),
    new THREE.Vector2(0.084, -0.056),
    new THREE.Vector2(0.096, 0.0),
    new THREE.Vector2(0.088, 0.052),
    new THREE.Vector2(0.056, 0.084),
    new THREE.Vector2(0.032, 0.095),
    new THREE.Vector2(0.032, 0.118), // Threaded fuze neck
    new THREE.Vector2(0.001, 0.118),
  ];
  const bodyGeo = new THREE.LatheGeometry(shellPts, 18);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: isEnemy ? '#451a1a' : '#3b4d34',
    emissive: isEnemy ? '#dc2626' : '#000000',
    emissiveIntensity: isEnemy ? 0.55 : 0,
    roughness: 0.64,
    metalness: 0.38,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  g.add(body);

  // High-explosive identification shoulder band (classic US M67 yellow / hostile glowing crimson)
  const bandGeo = new THREE.CylinderGeometry(0.075, 0.086, 0.022, 18, 1, true);
  const bandMat = new THREE.MeshStandardMaterial({
    color: isEnemy ? '#ff3b30' : '#eab308',
    emissive: isEnemy ? '#ff2d20' : '#ca8a04',
    emissiveIntensity: isEnemy ? 1.85 : 0.25,
    roughness: 0.42,
    metalness: 0.2,
    side: THREE.DoubleSide,
  });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = 0.058;
  g.add(band);

  // Steel M213 striker head & fuze cap
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#94a3b8',
    roughness: 0.32,
    metalness: 0.82,
  });
  const fuzeCap = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.034, 0.034, 14), steelMat);
  fuzeCap.position.y = 0.128;
  g.add(fuzeCap);

  // Curved steel safety spoon (lever) hugging the right side of the body
  const spoonMat = new THREE.MeshStandardMaterial({
    color: isEnemy ? '#7f1d1d' : '#2f3d29',
    roughness: 0.46,
    metalness: 0.62,
  });
  const spoonTop = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.014, 0.032), spoonMat);
  spoonTop.position.set(0.028, 0.144, 0);
  const spoonArm = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.148, 0.030), spoonMat);
  spoonArm.position.set(0.098, 0.058, 0);
  spoonArm.rotation.z = 0.24;
  const spoonTail = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.072, 0.028), spoonMat);
  spoonTail.position.set(0.114, -0.042, 0);
  spoonTail.rotation.z = -0.18;
  g.add(spoonTop, spoonArm, spoonTail);

  // Silver safety pull-pin ring jutting from opposite side of fuze
  const pinRing = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0045, 6, 14), steelMat);
  pinRing.position.set(-0.044, 0.128, 0.008);
  pinRing.rotation.y = 0.45;
  g.add(pinRing);

  return g;
}

/** Auto-pickup Elite Combat Drop visual (blue ceramic armor plate or golden adrenaline injector). */
export function createCombatDropMesh(kind: 'armor' | 'adrenaline'): THREE.Group {
  const g = new THREE.Group();
  const accentHex = kind === 'armor' ? '#38bdf8' : '#fbbf24';

  if (kind === 'armor') {
    // Beveled tactical SAPI ceramic armor plate
    const plateMat = new THREE.MeshStandardMaterial({
      color: '#1d4ed8',
      emissive: '#0284c7',
      emissiveIntensity: 0.55,
      roughness: 0.36,
      metalness: 0.45,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#e0f2fe',
      emissive: '#38bdf8',
      emissiveIntensity: 0.9,
      roughness: 0.28,
      metalness: 0.5,
    });
    const plate = new THREE.Mesh(createBeveledBlock(0.38, 0.46, 0.085, 0.022), plateMat);
    const barH = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.098), trimMat);
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.18, 0.098), trimMat);
    g.add(plate, barH, barV);
  } else {
    // Military adrenaline combat autoinjector
    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#d97706',
      emissive: '#f59e0b',
      emissiveIntensity: 0.65,
      roughness: 0.3,
      metalness: 0.68,
    });
    const serumMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });
    const capMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.42, metalness: 0.6 });
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.44, 12), bodyMat);
    const serum = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 12), serumMat);
    const capTop = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.08, 12), capMat);
    capTop.position.y = 0.22;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.042, 0.1, 10), capMat);
    tip.position.y = -0.25;
    g.add(barrel, serum, capTop, tip);
    g.rotation.z = 0.42;
  }

  const glow = createGlowSprite(getSharedGlowTexture(), accentHex, 1.35, 0.72);
  g.add(glow);
  return g;
}

function createScopeGlassTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 124);
  grad.addColorStop(0, 'rgba(16, 185, 129, 0.14)');
  grad.addColorStop(0.7, 'rgba(6, 78, 59, 0.32)');
  grad.addColorStop(1, 'rgba(2, 6, 23, 0.85)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(16, cy);
  ctx.lineTo(size - 16, cy);
  ctx.moveTo(cx, 16);
  ctx.lineTo(cx, size - 16);
  ctx.stroke();

  for (const off of [-60, -30, 30, 60]) {
    ctx.beginPath();
    ctx.moveTo(cx + off, cy - 8);
    ctx.lineTo(cx + off, cy + 8);
    ctx.moveTo(cx - 8, cy + off);
    ctx.lineTo(cx + 8, cy + off);
    ctx.stroke();
  }
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface LiveTacticalWatch {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  lastKey: string;
}

function createLiveTacticalWatch(): LiveTacticalWatch {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const watch: LiveTacticalWatch = { canvas, ctx, texture, lastKey: '' };
  drawTacticalWatchFace(watch, 360, 100);
  return watch;
}

function drawTacticalWatchFace(watch: LiveTacticalWatch, remainingSec: number, hp: number): void {
  const sec = Math.max(0, Math.ceil(remainingSec));
  const bpm = Math.round(THREE.MathUtils.clamp(84 + (100 - hp) * 0.72, 80, 162));
  const key = `${sec}:${Math.round(bpm / 3)}`;
  if (key === watch.lastKey) return;
  watch.lastKey = key;

  const { ctx } = watch;
  const size = 128;
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  const lowHp = hp <= 40;

  ctx.fillStyle = '#070b12';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = lowHp ? '#ef4444' : '#0284c7';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(64, 64, 54, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = sec <= 45 ? '#fb7185' : '#38bdf8';
  ctx.font = 'bold 27px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${mm}:${ss}`, 64, 56);

  ctx.fillStyle = lowHp ? '#f87171' : '#f59e0b';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`♥ ${bpm}`, 64, 88);
  watch.texture.needsUpdate = true;
}

/** Creates a chamfered/beveled hard-surface block via ExtrudeGeometry (kills flat Lego box edges!). */
function createBeveledBlock(w: number, h: number, d: number, bevel = 0.0045): THREE.BufferGeometry {
  const hw = Math.max(0.002, w * 0.5 - bevel);
  const hh = Math.max(0.002, h * 0.5 - bevel);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.002, d - bevel * 2),
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geo.center();
  return geo;
}

/** Creates a machined cylindrical profile along -Z via LatheGeometry (barrels, brakes, suppressors, scopes). */
function createMachinedBarrel(profile: Array<[number, number]>, segments = 16): THREE.BufferGeometry {
  const pts = profile.map(([r, z]) => new THREE.Vector2(r, z));
  const geo = new THREE.LatheGeometry(pts, segments);
  geo.rotateX(-Math.PI / 2); // Orient axis along -Z (pointing downrange)
  return geo;
}

// =============================================================================
// 2. FIRST-PERSON ANTI-CLIPPING VIEWMODEL (HIGH-CRAFT AR / SG / DMR + HANDS)
// =============================================================================

export interface WeaponSpec {
  id: BreakoutWeaponId;
  name: string;
  shortName: string;
  magSize: number;
  rpm: number;
  reloadSec: number;
  damage: number;
  headMul: number;
  pellets: number;
  hipSpread: number;
  adsSpread: number;
  adsFov: number;
  recoilPitch: number;
  recoilYaw: number;
  auto: boolean;
  range: number;
  /** Hybrid ballistic muzzle velocity (m/s) */
  muzzleVel: number;
  /** Ballistic gravity drop (m/s^2) */
  gravity: number;
  /** Zeroing range (m): slight upward bore angle so bullet crosses sightline cleanly at this distance */
  zeroRangeM: number;
  /** Distance (m) where damage falloff starts & reaches minDamageRatio */
  falloffStartM: number;
  falloffEndM: number;
  minDamageRatio: number;
  /** Max enemy bodies a round can penetrate (1 = stop on first hit, 2 = collateral) */
  penetratesBodies: number;
  /** Viewmodel local hip position vs ADS aligned-to-optic position */
  hipPos: [number, number, number];
  adsPos: [number, number, number];
}

export const BREAKOUT_WEAPONS: Record<BreakoutWeaponId, WeaponSpec> = {
  ar: {
    id: 'ar',
    name: 'MK18 MOD1 战术突击步枪',
    shortName: 'MK18 AR',
    magSize: 30,
    rpm: 670,
    reloadSec: 1.85,
    damage: 32,
    headMul: 2.5,
    pellets: 1,
    hipSpread: 0.011,
    adsSpread: 0.0009,
    adsFov: 52,
    recoilPitch: 0.0135,
    recoilYaw: 0.0032,
    auto: true,
    range: 195,
    muzzleVel: 260,
    gravity: 9.8,
    zeroRangeM: 50,
    falloffStartM: 48,
    falloffEndM: 145,
    minDamageRatio: 0.62,
    penetratesBodies: 1,
    hipPos: [0.20, -0.195, -0.45],
    adsPos: [0.0, -0.114, -0.32],
  },
  sg: {
    id: 'sg',
    name: 'M870 战术泵动霰弹枪',
    shortName: 'M870 SG',
    magSize: 6,
    rpm: 78,
    reloadSec: 0.42, // per-shell reload time (shell-by-shell interruptible!)
    damage: 25,
    headMul: 1.85,
    pellets: 8,
    hipSpread: 0.052,
    adsSpread: 0.032,
    adsFov: 60,
    recoilPitch: 0.048,
    recoilYaw: 0.0085,
    auto: false,
    range: 48,
    muzzleVel: 150,
    gravity: 11.5,
    zeroRangeM: 18,
    falloffStartM: 12,
    falloffEndM: 38,
    minDamageRatio: 0.35,
    penetratesBodies: 1,
    hipPos: [0.21, -0.205, -0.47],
    adsPos: [0.0, -0.082, -0.34],
  },
  dmr: {
    id: 'dmr',
    name: 'M110 SASS 精确射手步枪',
    shortName: 'M110 DMR',
    magSize: 10,
    rpm: 215,
    reloadSec: 2.15,
    damage: 82,
    headMul: 2.6,
    pellets: 1,
    hipSpread: 0.016,
    adsSpread: 0.00018,
    adsFov: 26,
    recoilPitch: 0.030,
    recoilYaw: 0.0032,
    auto: false,
    range: 280,
    muzzleVel: 380,
    gravity: 9.8,
    zeroRangeM: 100,
    falloffStartM: 95,
    falloffEndM: 240,
    minDamageRatio: 0.74,
    penetratesBodies: 2,
    hipPos: [0.22, -0.205, -0.50],
    adsPos: [0.0, -0.114, -0.30],
  },
};

// =============================================================================
// 1.5 SCULPTED ANATOMICAL FPS HANDS (MIT W3C/WebXR 25-BONE GLB, POSED & BAKED ONCE)
// =============================================================================

interface BakedFpsHands {
  left: THREE.BufferGeometry;
  right: THREE.BufferGeometry;
}

let cachedFpsHandsPromise: Promise<BakedFpsHands> | null = null;

function buildHandBasisQuaternion(
  yForearmHint: readonly [number, number, number],
  xPalmHint: readonly [number, number, number],
): THREE.Quaternion {
  const yDir = new THREE.Vector3(...yForearmHint).normalize();
  const xTmp = new THREE.Vector3(...xPalmHint).normalize();
  const zDir = new THREE.Vector3().crossVectors(xTmp, yDir).normalize();
  const xDir = new THREE.Vector3().crossVectors(yDir, zDir).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xDir, yDir, zDir));
}

const LEFT_HAND_BASIS_Q = buildHandBasisQuaternion([-0.45, -0.45, 0.77], [0.65, 0.76, 0.0]);
const RIGHT_HAND_BASIS_Q = buildHandBasisQuaternion([0.24, -0.34, 0.91], [0.95, 0.25, -0.18]);

function poseAndBakeGlbHand(
  sceneRoot: THREE.Object3D,
  side: 'left' | 'right',
  curls: Record<'index' | 'middle' | 'ring' | 'pinky', readonly [number, number, number]>,
  thumbPose:
    | { kind: 'rifleForward'; basisQ: THREE.Quaternion; fwd: readonly [number, number, number]; tuck: readonly [number, number, number] }
    | { kind: 'grip'; angles: readonly [number, number, number] },
): THREE.BufferGeometry {
  let skinned: THREE.SkinnedMesh | null = null;
  sceneRoot.traverse((obj) => {
    if (!skinned && obj instanceof THREE.SkinnedMesh) skinned = obj;
  });
  if (!skinned) {
    throw new Error(`fps_hand_${side}.glb missing SkinnedMesh`);
  }
  const mesh = skinned as THREE.SkinnedMesh;
  const boneMap = new Map<string, THREE.Bone>();
  for (const b of mesh.skeleton.bones) boneMap.set(b.name, b);

  // 1. Paint full-finger Mechanix M-Pact tactical combat glove vertex colors (matte charcoal + carbon armor + suede palm)
  // Keeping the entire GLB mesh continuous glove eliminates any jagged triangle sawtooth at the wrist or glowing pink tips!
  const srcGeo = mesh.geometry;
  const posAttr = srcGeo.getAttribute('position') as THREE.BufferAttribute;
  const skinIdxAttr = srcGeo.getAttribute('skinIndex') as THREE.BufferAttribute;
  const skinWAttr = srcGeo.getAttribute('skinWeight') as THREE.BufferAttribute;
  const vCount = posAttr.count;
  const colors = new Float32Array(vCount * 3);

  const gloveBack = new THREE.Color('#272d36');
  const gloveKnuckle = new THREE.Color('#141820');
  const glovePalm = new THREE.Color('#4d4035');
  const gloveTipPad = new THREE.Color('#3c332b');
  const tmpCol = new THREE.Color();
  const sign = side === 'left' ? 1 : -1;

  for (let i = 0; i < vCount; i++) {
    let bestK = 0;
    let bestW = skinWAttr.getX(i);
    const w1 = skinWAttr.getY(i);
    const w2 = skinWAttr.getZ(i);
    const w3 = skinWAttr.getW(i);
    if (w1 > bestW) { bestW = w1; bestK = 1; }
    if (w2 > bestW) { bestW = w2; bestK = 2; }
    if (w3 > bestW) { bestK = 3; }
    const boneIdx =
      bestK === 0 ? skinIdxAttr.getX(i)
      : bestK === 1 ? skinIdxAttr.getY(i)
      : bestK === 2 ? skinIdxAttr.getZ(i)
      : skinIdxAttr.getW(i);
    const bName = mesh.skeleton.bones[boneIdx]?.name ?? '';
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);

    const isPalmSide = side === 'left' ? vx > -0.024 : vx < 0.024;
    const isBackKnuckle = (side === 'left' ? vx < -0.034 : vx > 0.034) && vy > -0.052 && vy < 0.014;
    const isTip = bName.includes('distal') || bName.includes('tip');

    if (isBackKnuckle) {
      tmpCol.copy(gloveKnuckle);
    } else if (isTip) {
      // Matte dark synthetic leather fingertip pad (non-reflective, never glows at night)
      tmpCol.copy(isPalmSide ? gloveTipPad : gloveBack).lerp(gloveKnuckle, 0.25);
    } else if (isPalmSide && vy < 0.046 && vy > -0.048) {
      tmpCol.copy(glovePalm);
    } else {
      tmpCol.copy(gloveBack);
    }
    if (bName.includes('proximal') && !isPalmSide && vy < -0.038) {
      tmpCol.lerp(gloveKnuckle, 0.55);
    }
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }

  // 2. Pose the 25 flat WebXR bones around each joint's true pivot
  const rotateChain = (chain: readonly string[], angles: readonly number[], axis: THREE.Vector3) => {
    const q = new THREE.Quaternion();
    const p0 = new THREE.Vector3();
    for (let k = 0; k < angles.length; k++) {
      const pivot = boneMap.get(chain[k]);
      if (!pivot || Math.abs(angles[k]) < 1e-5) continue;
      q.setFromAxisAngle(axis, angles[k]);
      p0.copy(pivot.position);
      for (let m = k; m < chain.length; m++) {
        const b = boneMap.get(chain[m]);
        if (!b) continue;
        b.position.sub(p0).applyQuaternion(q).add(p0);
        b.quaternion.premultiply(q);
      }
    }
  };

  const curlAxis = new THREE.Vector3(0, 0, sign);
  for (const f of ['index', 'middle', 'ring', 'pinky'] as const) {
    rotateChain(
      [
        `${f}-finger-phalanx-proximal`,
        `${f}-finger-phalanx-intermediate`,
        `${f}-finger-phalanx-distal`,
        `${f}-finger-tip`,
      ],
      curls[f],
      curlAxis,
    );
  }
  const thumbChain = ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'];
  if (thumbPose.kind === 'rifleForward') {
    const invQ = thumbPose.basisQ.clone().invert();
    const pitchForwardAxis = new THREE.Vector3(-1, 0, 0).applyQuaternion(invQ).normalize();
    const tuckInwardAxis = new THREE.Vector3(0, -1, 0).applyQuaternion(invQ).normalize();
    rotateChain(thumbChain, thumbPose.fwd, pitchForwardAxis);
    rotateChain(thumbChain, thumbPose.tuck, tuckInwardAxis);
  } else {
    rotateChain(thumbChain, thumbPose.angles, new THREE.Vector3(0.2 * sign, 0.25, 0.94 * sign).normalize());
  }

  // 3. Bake skinned pose into a crisp zero-overhead static BufferGeometry (1 DC, smooth normals!)
  sceneRoot.updateMatrixWorld(true);
  mesh.skeleton.update();

  const bakedPositions = new Float32Array(vCount * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < vCount; i++) {
    v.fromBufferAttribute(posAttr, i);
    mesh.applyBoneTransform(i, v);
    bakedPositions[i * 3] = v.x;
    bakedPositions[i * 3 + 1] = v.y;
    bakedPositions[i * 3 + 2] = v.z;
  }

  const baked = new THREE.BufferGeometry();
  baked.setAttribute('position', new THREE.BufferAttribute(bakedPositions, 3));
  const uvAttr = srcGeo.getAttribute('uv');
  if (uvAttr) baked.setAttribute('uv', uvAttr.clone());
  baked.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (srcGeo.index) baked.setIndex(srcGeo.index.clone());
  baked.computeVertexNormals();
  baked.userData.shared = true;
  return baked;
}

function getCachedSculptedHands(): Promise<BakedFpsHands> {
  if (cachedFpsHandsPromise) return cachedFpsHandsPromise;
  const loader = new GLTFLoader();
  cachedFpsHandsPromise = Promise.all([
    loader.loadAsync('/assets/models/fps_hand_left.glb'),
    loader.loadAsync('/assets/models/fps_hand_right.glb'),
  ])
    .then(([leftGltf, rightGltf]) => {
      const left = poseAndBakeGlbHand(
        leftGltf.scene,
        'left',
        {
          index: [0.74, 0.94, 0.50],
          middle: [0.78, 0.98, 0.52],
          ring: [0.82, 1.02, 0.54],
          pinky: [0.86, 1.02, 0.54],
        },
        {
          kind: 'rifleForward',
          basisQ: LEFT_HAND_BASIS_Q,
          fwd: [0.65, 0.25, 0.15],
          tuck: [0.22, 0.18, 0.15],
        },
      );
      const right = poseAndBakeGlbHand(
        rightGltf.scene,
        'right',
        {
          index: [0.16, 0.28, 0.24],
          middle: [0.96, 1.16, 0.65],
          ring: [0.99, 1.18, 0.65],
          pinky: [1.02, 1.18, 0.65],
        },
        { kind: 'grip', angles: [0.22, 0.32, 0.22] },
      );
      disposeThreeGroup(leftGltf.scene);
      disposeThreeGroup(rightGltf.scene);
      return { left, right };
    })
    .catch((err) => {
      cachedFpsHandsPromise = null;
      throw err;
    });
  return cachedFpsHandsPromise;
}

interface BuiltWeaponRig {
  group: THREE.Group;
  mag: THREE.Object3D;
  pumpOrBolt: THREE.Object3D;
  leftHandPivot?: THREE.Object3D;
  muzzleFlash: THREE.Group;
  muzzleTipLocal: THREE.Vector3;
  ejectPortLocal: THREE.Vector3;
  magRestY: number;
  boltRestZ: number;
  leftHandRestZ?: number;
}

interface EjectedShell {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  life: number;
}

export class BreakoutViewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.02, 8);
  private readonly rigRoot = new THREE.Group();
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly muzzleLight: THREE.PointLight;
  private readonly weapons: Record<BreakoutWeaponId, BuiltWeaponRig>;
  private readonly shells: EjectedShell[] = [];
  private readonly shellGeoBrass = new THREE.CylinderGeometry(0.0055, 0.0055, 0.026, 8);
  private readonly shellGeoRed = new THREE.CylinderGeometry(0.0095, 0.0095, 0.044, 8);
  private readonly shellMatBrass: THREE.MeshStandardMaterial;
  private readonly shellMatRed: THREE.MeshStandardMaterial;
  private readonly eotechReticleMat: THREE.MeshBasicMaterial;
  private readonly arMagnifierPivot: THREE.Group;
  private readonly liveWatch: LiveTacticalWatch;

  private activeId: BreakoutWeaponId = 'ar';
  private flashTimer = 0;
  private disposed = false;

  // Procedural spring animation states
  private swayX = 0;
  private swayY = 0;
  private kickZ = 0;
  private kickPitch = 0;
  private pumpCycle = 0;
  private adsBlend = 0;
  private magnifierBlend = 0;
  private sprintBlend = 0;
  private equipDrop = 0;
  private meleeSwing = 0;
  private walkPhase = 0;

  constructor() {
    // Crisp 3-point studio lighting + sky/ground fill (auto-dimmed at dusk/night so hands & gun never glow!)
    this.hemiLight = new THREE.HemisphereLight('#f1f5f9', '#334155', 1.05);
    this.keyLight = new THREE.DirectionalLight('#fff8eb', 2.05);
    this.keyLight.position.set(1.6, 2.8, 2.2);
    this.rimLight = new THREE.DirectionalLight('#7dd3fc', 1.15);
    this.rimLight.position.set(-2.2, 1.4, -1.2);
    this.fillLight = new THREE.DirectionalLight('#cbd5e1', 0.65);
    this.fillLight.position.set(0.4, -0.8, 1.8);
    this.scene.add(this.hemiLight, this.keyLight, this.rimLight, this.fillLight);

    this.muzzleLight = new THREE.PointLight('#ff9d3b', 0, 3.2);
    this.rigRoot.add(this.muzzleLight);
    this.scene.add(this.rigRoot);

    // Rich procedural PBR material library
    const metalMaps = createBrushedMetalMaps('#464f5d', 0.16);
    const darkMaps = createBrushedMetalMaps('#2a313c', 0.14);
    const fdeMaps = createBrushedMetalMaps('#a48e6f', 0.11);
    const steelMaps = createBrushedMetalMaps('#9aa4b2', 0.18);
    const stippleBump = createPolymerStippleBump();
    const eotechGlassTex = createEotechGlassTexture();
    const eotechReticleTex = createEotechReticleTexture();
    const scopeTex = createScopeGlassTexture();
    this.liveWatch = createLiveTacticalWatch();

    const gunmetal = new THREE.MeshStandardMaterial({
      map: metalMaps.map,
      bumpMap: metalMaps.bumpMap,
      bumpScale: 0.0022,
      roughnessMap: metalMaps.roughnessMap,
      roughness: 0.42,
      metalness: 0.72,
      envMapIntensity: 1.35,
    });
    const darkSteel = new THREE.MeshStandardMaterial({
      map: darkMaps.map,
      bumpMap: darkMaps.bumpMap,
      bumpScale: 0.002,
      roughnessMap: darkMaps.roughnessMap,
      roughness: 0.48,
      metalness: 0.65,
      envMapIntensity: 1.25,
    });
    const fdeCerakote = new THREE.MeshStandardMaterial({
      map: fdeMaps.map,
      bumpMap: fdeMaps.bumpMap,
      bumpScale: 0.0018,
      roughness: 0.56,
      metalness: 0.28,
      envMapIntensity: 1.0,
    });
    const polymer = new THREE.MeshStandardMaterial({
      color: '#2c323d',
      bumpMap: stippleBump,
      bumpScale: 0.0035,
      roughness: 0.74,
      metalness: 0.12,
      envMapIntensity: 0.85,
    });
    const stainless = new THREE.MeshStandardMaterial({
      map: steelMaps.map,
      roughnessMap: steelMaps.roughnessMap,
      roughness: 0.24,
      metalness: 0.88,
      envMapIntensity: 1.5,
    });
    const heatBlued = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.28,
      metalness: 0.85,
      envMapIntensity: 1.45,
    });
    const selectorRed = new THREE.MeshStandardMaterial({
      color: '#dc2626',
      roughness: 0.35,
      metalness: 0.55,
    });
    const handGloveMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      bumpMap: stippleBump,
      bumpScale: 0.0018,
      roughness: 0.86,
      metalness: 0.05,
      envMapIntensity: 0.48,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: '#ba8567',
      roughness: 0.84,
      metalness: 0.02,
      envMapIntensity: 0.35,
    });
    const knuckleMat = new THREE.MeshStandardMaterial({
      color: '#1b2028',
      roughness: 0.38,
      metalness: 0.45,
      envMapIntensity: 1.1,
    });
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: '#34413c',
      bumpMap: stippleBump,
      bumpScale: 0.0022,
      roughness: 0.86,
      metalness: 0.05,
    });
    const sleeveCuffMat = new THREE.MeshStandardMaterial({
      color: '#293430',
      bumpMap: stippleBump,
      bumpScale: 0.0025,
      roughness: 0.88,
      metalness: 0.04,
    });
    const peqOlive = new THREE.MeshStandardMaterial({
      color: '#6b6755',
      roughness: 0.62,
      metalness: 0.22,
    });
    const tritiumGreen = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.8, 0.8) });
    const laserLensMat = new THREE.MeshBasicMaterial({ color: '#ef4444' });
    const eotechGlassMat = new THREE.MeshBasicMaterial({
      map: eotechGlassTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.eotechReticleMat = new THREE.MeshBasicMaterial({
      map: eotechReticleTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const scopeGlassMat = new THREE.MeshBasicMaterial({
      map: scopeTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const watchFaceMat = new THREE.MeshBasicMaterial({ map: this.liveWatch.texture });

    this.shellMatBrass = new THREE.MeshStandardMaterial({
      color: '#e0b354',
      roughness: 0.26,
      metalness: 0.88,
      envMapIntensity: 1.5,
    });
    this.shellMatRed = new THREE.MeshStandardMaterial({
      color: '#c92a2a',
      roughness: 0.44,
      metalness: 0.16,
    });

    const addBevel = (
      p: THREE.Object3D,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      m: THREE.Material,
      bevel = 0.004,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(createBeveledBlock(w, h, d, bevel), m);
      mesh.position.set(x, y, z);
      p.add(mesh);
      return mesh;
    };

    const addPicatinnyRail = (
      p: THREE.Object3D,
      y: number,
      zStart: number,
      zEnd: number,
      width = 0.028,
      mat: THREE.Material = darkSteel,
    ): void => {
      const len = Math.abs(zEnd - zStart);
      const midZ = (zStart + zEnd) * 0.5;
      addBevel(p, width, 0.008, len, 0, y, midZ, mat, 0.0015);
      const step = 0.015;
      const dir = zEnd < zStart ? -1 : 1;
      const count = Math.floor(len / step);
      const toothGeo = createBeveledBlock(width + 0.004, 0.006, 0.0075, 0.001);
      for (let i = 0; i < count; i++) {
        const tooth = new THREE.Mesh(toothGeo, gunmetal);
        tooth.position.set(0, y + 0.005, zStart + dir * (i * step + step * 0.5));
        p.add(tooth);
      }
    };

    const makeFlash = (scale: number): THREE.Group => {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.4, 2.0, 0.6),
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      for (let i = 0; i < 4; i++) {
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.18 * scale, 0.052 * scale), mat);
        plane.rotation.z = (i * Math.PI) / 4;
        g.add(plane);
      }
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.032 * scale, 8, 6), mat);
      const glow = createGlowSprite(getSharedGlowTexture(), '#ffae42', 0.34 * scale, 0.85);
      g.add(core, glow);
      g.visible = false;
      return g;
    };

    const leftHandBasisQ = LEFT_HAND_BASIS_Q;
    const rightHandBasisQ = RIGHT_HAND_BASIS_Q;
    const pendingHandMounts: Array<{ mount: THREE.Group; side: 'left' | 'right' }> = [];

    /**
     * Builds anatomically proportioned oval forearm + bare wrist + rolled combat sleeve + slim 36mm tactical watch,
     * paired with the 2,314-triangle MIT sculpted 5-finger GLB hand mounted inside the exact wrist socket.
     */
    const buildSculptedHands = (
      parent: THREE.Group,
      leftZ: number,
      rightZ: number,
      leftY = 0.0,
    ): { leftHand: THREE.Group; rightHand: THREE.Group } => {
      const buildForearmOnWrist = (
        mount: THREE.Group,
        side: 'left' | 'right',
        withWatch: boolean,
      ) => {
        // Exact wrist opening of fps_hand_left.glb / fps_hand_right.glb:
        // oval cross-section 3.76cm (X) x 5.26cm (Z) centered at y = +0.070, forearm extending along +Y
        const wx = side === 'left' ? -0.0378 : 0.0395;
        const wz = side === 'left' ? 0.0091 : 0.0102;
        const arm = new THREE.Group();
        arm.position.set(wx, 0.07, wz);

        // 1. Matte black Velcro glove wrist cuff cleanly overlapping the GLB glove rim (zero sawtooth!)
        const gloveCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.0274, 0.0268, 0.026, 18), knuckleMat);
        gloveCuff.scale.set(0.79, 1, 1.07);
        gloveCuff.position.y = 0.002;
        arm.add(gloveCuff);

        // 2. Natural proportioned bare skin wrist & lower forearm (5.8cm exposed between glove & rolled sleeve)
        const bareWrist = new THREE.Mesh(new THREE.CylinderGeometry(0.0298, 0.0242, 0.068, 16), skinMat);
        bareWrist.scale.set(0.76, 1, 1.03);
        bareWrist.position.y = 0.038;
        arm.add(bareWrist);

        // 3. Slim 36mm metallic tactical chronograph watch seated cleanly on upper-radial bare wrist (left only)
        if (withWatch) {
          const watchStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0272, 0.0268, 0.015, 18), knuckleMat);
          watchStrap.scale.set(0.78, 1, 1.05);
          watchStrap.position.y = 0.029;
          const watchPivot = new THREE.Group();
          watchPivot.position.set(-0.009, 0.029, -0.026);
          watchPivot.rotation.set(-Math.PI * 0.5, 0.34, 0.16);
          const watchCase = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0175, 0.0065, 18), gunmetal);
          const watchBezel = new THREE.Mesh(new THREE.TorusGeometry(0.0152, 0.0018, 6, 18), darkSteel);
          watchBezel.rotation.x = Math.PI / 2;
          watchBezel.position.y = 0.0034;
          const watchFace = new THREE.Mesh(new THREE.CircleGeometry(0.014, 18), watchFaceMat);
          watchFace.rotation.x = -Math.PI / 2;
          watchFace.position.y = 0.0038;
          watchPivot.add(watchCase, watchBezel, watchFace);
          arm.add(watchStrap, watchPivot);
        }

        // 4. Rolled-up combat shirt cuff + slim tapered tactical forearm sleeve (no chunky cylinder!)
        const cuffRoll = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0072, 10, 18), sleeveCuffMat);
        cuffRoll.rotation.x = Math.PI / 2;
        cuffRoll.scale.set(0.80, 1.04, 1.25);
        cuffRoll.position.y = 0.072;

        const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.0325, 0.27, 16), sleeveMat);
        sleeve.scale.set(0.81, 1, 1.03);
        sleeve.position.y = 0.205;

        const foldRing = new THREE.Mesh(new THREE.TorusGeometry(0.0345, 0.0042, 8, 16), sleeveCuffMat);
        foldRing.rotation.x = Math.PI / 2;
        foldRing.scale.set(0.81, 1.03, 1.0);
        foldRing.position.y = 0.112;

        arm.add(cuffRoll, sleeve, foldRing);
        mount.add(arm);
      };

      // --- Right trigger hand ---
      const rHand = new THREE.Group();
      rHand.name = 'fpsHandMount';
      rHand.position.set(0.008, -0.052, rightZ + 0.033);
      rHand.quaternion.copy(rightHandBasisQ);
      rHand.scale.setScalar(1.04);
      buildForearmOnWrist(rHand, 'right', false);
      pendingHandMounts.push({ mount: rHand, side: 'right' });
      parent.add(rHand);

      // --- Left support hand (C-clamp / angled under-handguard grip) ---
      const lHand = new THREE.Group();
      lHand.name = 'fpsHandMount';
      lHand.position.set(-0.018, leftY, leftZ);
      lHand.quaternion.copy(leftHandBasisQ);
      lHand.scale.setScalar(1.05);
      buildForearmOnWrist(lHand, 'left', true);
      pendingHandMounts.push({ mount: lHand, side: 'left' });
      parent.add(lHand);

      return { leftHand: lHand, rightHand: rHand };
    };

    // =========================================================================
    // WEAPON 1: MK18 MOD1 TACTICAL CARBINE (AR)
    // =========================================================================
    const arGroup = new THREE.Group();
    // Upper receiver (beveled anodized aluminum) + lower receiver + flared magwell
    addBevel(arGroup, 0.044, 0.046, 0.255, 0, 0.038, 0.015, gunmetal, 0.005);
    addBevel(arGroup, 0.040, 0.042, 0.195, 0, -0.002, 0.02, darkSteel, 0.004);
    addBevel(arGroup, 0.046, 0.034, 0.088, 0, -0.014, -0.058, darkSteel, 0.004); // Flared magwell
    // Brass deflector + forward assist plunger on right side + ambidextrous red fire selector
    addBevel(arGroup, 0.014, 0.016, 0.026, 0.025, 0.042, 0.05, gunmetal, 0.003);
    const fwdAssist = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.026, 10), stainless);
    fwdAssist.rotation.set(0.35, 0, -0.9);
    fwdAssist.position.set(0.026, 0.036, 0.082);
    const selector = addBevel(arGroup, 0.05, 0.008, 0.018, 0, 0.006, 0.068, selectorRed, 0.0015);
    // Charging handle T-latch at rear of upper
    addBevel(arGroup, 0.048, 0.012, 0.022, 0, 0.054, 0.145, darkSteel, 0.002);
    // Open dust-cover ejection port + reciprocating chamfered silver BCG
    addBevel(arGroup, 0.006, 0.018, 0.072, 0.022, 0.038, -0.01, darkSteel, 0.001);
    const arBolt = addBevel(arGroup, 0.01, 0.015, 0.066, 0.0205, 0.038, -0.01, stainless, 0.002);
    arGroup.add(fwdAssist, selector);

    // Full-length machined tooth-by-tooth Picatinny top rail
    addPicatinnyRail(arGroup, 0.064, 0.125, -0.375, 0.024);

    // FDE Cerakote M-LOK / Quad-Rail free-float handguard with recessed dark barrel & cooling slots
    addBevel(arGroup, 0.046, 0.048, 0.27, 0, 0.032, -0.25, fdeCerakote, 0.007);
    addBevel(arGroup, 0.040, 0.010, 0.25, 0, 0.005, -0.25, darkSteel, 0.002); // Bottom rail
    // Recessed dark M-LOK ventilation cutouts on both sides
    for (let i = 0; i < 4; i++) {
      const z = -0.155 - i * 0.056;
      addBevel(arGroup, 0.049, 0.010, 0.034, 0, 0.032, z, darkSteel, 0.0015);
      addBevel(arGroup, 0.048, 0.005, 0.024, 0, 0.047, z, darkSteel, 0.001);
    }
    // Side PEQ-15 Tactical Laser Aiming Module (front-right rail) + angled polymer foregrip
    const peq = new THREE.Group();
    peq.position.set(0.026, 0.042, -0.30);
    addBevel(peq, 0.022, 0.024, 0.088, 0, 0, 0, peqOlive, 0.003);
    const peqLens = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.012, 10), laserLensMat);
    peqLens.rotation.x = Math.PI / 2;
    peqLens.position.set(0.004, 0.003, -0.046);
    const peqCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.01, 8), darkSteel);
    peqCap.rotation.x = Math.PI / 2;
    peqCap.position.set(-0.005, 0.003, -0.045);
    peq.add(peqLens, peqCap);
    arGroup.add(peq);
    // Angled Foregrip (AFG) under handguard
    const afg = addBevel(arGroup, 0.026, 0.03, 0.095, 0, -0.012, -0.245, polymer, 0.005);
    afg.rotation.x = 0.24;

    // Machined multi-step Lathe barrel + gas block + 3-prong birdcage muzzle brake
    const arBarrel = new THREE.Mesh(
      createMachinedBarrel([
        [0.014, 0.0],
        [0.013, 0.12],
        [0.0105, 0.135],
        [0.0105, 0.24],
        [0.0155, 0.245], // Muzzle brake collar
        [0.0155, 0.265],
        [0.013, 0.27],
        [0.0148, 0.30],
        [0.011, 0.305],
      ]),
      heatBlued,
    );
    arBarrel.position.set(0, 0.034, -0.34);
    arGroup.add(arBarrel);
    // Flip-up front iron sight post
    addBevel(arGroup, 0.018, 0.026, 0.018, 0, 0.078, -0.365, darkSteel, 0.002);

    // EOTech EXPS3 Holographic Sight (sleek beveled aluminum hood + QD mount + real circle-dot glass!)
    const eo = new THREE.Group();
    eo.position.set(0, 0.070, -0.015);
    addBevel(eo, 0.042, 0.018, 0.088, 0, 0.008, 0.004, darkSteel, 0.003); // QD riser base
    addBevel(eo, 0.044, 0.022, 0.036, 0, 0.026, -0.022, fdeCerakote, 0.004); // Front battery compartment
    // Slim beveled hood arch (left, right, top — crisp window opening!)
    addBevel(eo, 0.0065, 0.046, 0.056, -0.020, 0.042, 0.006, gunmetal, 0.002);
    addBevel(eo, 0.0065, 0.046, 0.056, 0.020, 0.042, 0.006, gunmetal, 0.002);
    addBevel(eo, 0.046, 0.0065, 0.056, 0, 0.065, 0.006, gunmetal, 0.002);
    // Windage/elevation brass turrets on right side of hood
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.006, 10), stainless);
    turret.rotation.z = Math.PI / 2;
    turret.position.set(0.024, 0.034, 0.004);
    // Transparent anti-reflective glass ALWAYS visible; collimated 68-MOA red reticle fades in ONLY when eye aligns in ADS!
    const eoGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.033, 0.035), eotechGlassMat);
    eoGlass.position.set(0, 0.044, 0.008);
    const eoReticle = new THREE.Mesh(new THREE.PlaneGeometry(0.032, 0.032), this.eotechReticleMat);
    eoReticle.position.set(0, 0.044, 0.006);
    eo.add(turret, eoGlass, eoReticle);
    arGroup.add(eo);

    // EOTech G33 Flip-to-Side 3x Tactical Magnifier behind EXPS3 (flips upright on Q / Middle-Click!)
    this.arMagnifierPivot = new THREE.Group();
    this.arMagnifierPivot.name = 'arMagnifierPivot';
    this.arMagnifierPivot.position.set(0.014, 0.072, 0.068);
    this.arMagnifierPivot.rotation.z = -1.34; // Folded cleanly to the right side at 1.5x default
    const magMount = new THREE.Mesh(createBeveledBlock(0.022, 0.028, 0.036, 0.002), darkSteel);
    magMount.position.set(-0.014, 0.014, 0);
    const magTube = new THREE.Mesh(
      createMachinedBarrel(
        [
          [0.0155, 0.0],
          [0.0165, 0.022],
          [0.014, 0.034],
          [0.014, 0.056],
          [0.0185, 0.068],
          [0.0185, 0.088],
        ],
        14,
      ),
      gunmetal,
    );
    magTube.position.set(-0.014, 0.042, 0.044);
    const magGlass = new THREE.Mesh(new THREE.CircleGeometry(0.0145, 14), eotechGlassMat);
    magGlass.position.set(-0.014, 0.042, 0.045);
    this.arMagnifierPivot.add(magMount, magTube, magGlass);
    arGroup.add(this.arMagnifierPivot);

    // Ergonomic stippled pistol grip + trigger guard + buffer tube + SOPMOD buttstock
    const arGrip = addBevel(arGroup, 0.032, 0.105, 0.042, 0, -0.064, 0.095, polymer, 0.006);
    arGrip.rotation.x = 0.28;
    addBevel(arGroup, 0.012, 0.005, 0.058, 0, -0.036, 0.036, darkSteel, 0.001); // Trigger guard
    const arTrigger = addBevel(arGroup, 0.005, 0.022, 0.008, 0, -0.024, 0.048, stainless, 0.001);
    arTrigger.rotation.x = 0.24;
    const bufferTube = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.18, 12), gunmetal);
    bufferTube.rotation.x = Math.PI / 2;
    bufferTube.position.set(0, 0.036, 0.21);
    addBevel(arGroup, 0.042, 0.092, 0.145, 0, 0.012, 0.28, polymer, 0.008);
    arGroup.add(bufferTube);

    // Curved ribbed PMAG magazine with brass top round
    const arMag = new THREE.Group();
    const magBody = addBevel(arMag, 0.028, 0.148, 0.062, 0, -0.088, -0.058, polymer, 0.004);
    magBody.rotation.x = -0.15;
    for (let r = 0; r < 4; r++) {
      const rib = addBevel(arMag, 0.031, 0.007, 0.054, 0, -0.052 - r * 0.025, -0.052 - r * 0.004, darkSteel, 0.001);
      rib.rotation.x = -0.15;
    }
    addBevel(arMag, 0.032, 0.012, 0.068, 0, -0.162, -0.070, darkSteel, 0.002); // Baseplate
    arGroup.add(arMag);

    const arFlash = makeFlash(1.0);
    arFlash.position.set(0, 0.034, -0.66);
    arGroup.add(arFlash);
    const arHands = buildSculptedHands(arGroup, -0.245, 0.095, -0.002);

    // =========================================================================
    // WEAPON 2: M870 TACTICAL PUMP SHOTGUN (SG)
    // =========================================================================
    const sgGroup = new THREE.Group();
    // Rounded-top machined steel receiver + recessed chrome ejection port
    addBevel(sgGroup, 0.046, 0.066, 0.245, 0, 0.022, 0.02, gunmetal, 0.009);
    addBevel(sgGroup, 0.006, 0.020, 0.078, 0.023, 0.028, -0.015, darkSteel, 0.001);
    const sgBolt = addBevel(sgGroup, 0.009, 0.017, 0.072, 0.0215, 0.028, -0.015, stainless, 0.002);
    addPicatinnyRail(sgGroup, 0.056, 0.11, -0.07, 0.022);

    // Heavy stepped blued barrel + perforated heat-shield + under-barrel magazine tube + clamp
    const sgBarrel = new THREE.Mesh(
      createMachinedBarrel([
        [0.0165, 0.0],
        [0.015, 0.14],
        [0.014, 0.54],
        [0.0175, 0.545], // Breacher standoff choke
        [0.0175, 0.59],
        [0.013, 0.595],
      ]),
      heatBlued,
    );
    sgBarrel.position.set(0, 0.040, -0.09);
    const sgTube = new THREE.Mesh(
      createMachinedBarrel([
        [0.0135, 0.0],
        [0.0135, 0.49],
        [0.016, 0.495], // Knurled mag-tube end cap
        [0.016, 0.535],
        [0.011, 0.54],
      ]),
      darkSteel,
    );
    sgTube.position.set(0, 0.006, -0.09);
    // Barrel clamp + side tactical flashlight
    addBevel(sgGroup, 0.036, 0.056, 0.026, 0, 0.022, -0.52, gunmetal, 0.003);
    const lightBody = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.011, 0.11, 12), darkSteel);
    lightBody.rotation.x = Math.PI / 2;
    lightBody.position.set(0.026, 0.014, -0.53);
    const lightLens = new THREE.Mesh(new THREE.CircleGeometry(0.011, 12), new THREE.MeshBasicMaterial({ color: '#e0f2fe' }));
    lightLens.position.set(0.026, 0.014, -0.586);
    lightLens.rotation.y = Math.PI;
    // Perforated top barrel heat-shield shroud
    addBevel(sgGroup, 0.034, 0.014, 0.34, 0, 0.052, -0.29, darkSteel, 0.004);
    for (let i = 0; i < 6; i++) {
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.018, 8), polymer);
      hole.position.set(0, 0.052, -0.15 - i * 0.052);
      sgGroup.add(hole);
    }
    sgGroup.add(sgBarrel, sgTube, lightBody, lightLens);

    // Sculpted ribbed tactical pump forend + dual steel action bars
    const sgPump = new THREE.Group();
    addBevel(sgPump, 0.044, 0.044, 0.195, 0, 0.004, -0.295, polymer, 0.008);
    for (let i = 0; i < 8; i++) {
      addBevel(sgPump, 0.048, 0.048, 0.008, 0, 0.004, -0.215 - i * 0.022, darkSteel, 0.002);
    }
    addBevel(sgPump, 0.034, 0.014, 0.018, 0, -0.022, -0.375, darkSteel, 0.002); // Front handstop
    sgGroup.add(sgPump);

    // Side-saddle aluminum carrier holding 5 detailed 12-gauge shells (left receiver side)
    const sgMag = new THREE.Group();
    addBevel(sgMag, 0.008, 0.042, 0.135, -0.026, 0.022, -0.01, darkSteel, 0.002);
    for (let i = 0; i < 5; i++) {
      const sz = -0.062 + i * 0.026;
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.0078, 0.0078, 0.042, 10), this.shellMatRed);
      hull.position.set(-0.033, 0.024, sz);
      const brass = new THREE.Mesh(new THREE.CylinderGeometry(0.0084, 0.0084, 0.014, 10), this.shellMatBrass);
      brass.position.set(-0.033, -0.002, sz);
      sgMag.add(hull, brass);
    }
    sgGroup.add(sgMag);

    // Glowing tritium Ghost-Ring rear aperture + winged front post
    const sgRearRing = new THREE.Mesh(new THREE.TorusGeometry(0.013, 0.0028, 8, 16), gunmetal);
    sgRearRing.position.set(0, 0.082, 0.055);
    addBevel(sgGroup, 0.004, 0.022, 0.014, -0.014, 0.072, 0.055, darkSteel, 0.001);
    addBevel(sgGroup, 0.004, 0.022, 0.014, 0.014, 0.072, 0.055, darkSteel, 0.001);
    addBevel(sgGroup, 0.006, 0.024, 0.014, 0, 0.068, -0.635, darkSteel, 0.001);
    const sgFrontGlow = new THREE.Mesh(new THREE.SphereGeometry(0.0038, 8, 6), tritiumGreen);
    sgFrontGlow.position.set(0, 0.082, -0.635);
    sgGroup.add(sgRearRing, sgFrontGlow);

    // Pistol grip + tactical stock
    const sgGrip = addBevel(sgGroup, 0.036, 0.105, 0.048, 0, -0.052, 0.145, polymer, 0.007);
    sgGrip.rotation.x = 0.34;
    addBevel(sgGroup, 0.044, 0.095, 0.20, 0, -0.004, 0.27, polymer, 0.009);
    const sgFlash = makeFlash(1.65);
    sgFlash.position.set(0, 0.040, -0.71);
    sgGroup.add(sgFlash);
    const sgHands = buildSculptedHands(sgGroup, -0.295, 0.138, -0.004);
    const sgLeftHand = sgHands.leftHand;

    // =========================================================================
    // WEAPON 3: M110 SASS PRECISION MARKSMAN RIFLE (DMR)
    // =========================================================================
    const dmrGroup = new THREE.Group();
    // Billet FDE upper & lower receivers + bolt carrier
    addBevel(dmrGroup, 0.046, 0.048, 0.285, 0, 0.036, 0.015, fdeCerakote, 0.005);
    addBevel(dmrGroup, 0.042, 0.044, 0.21, 0, -0.004, 0.02, fdeCerakote, 0.004);
    addBevel(dmrGroup, 0.048, 0.036, 0.098, 0, -0.016, -0.06, fdeCerakote, 0.004);
    const dmrBolt = addBevel(dmrGroup, 0.010, 0.016, 0.072, 0.022, 0.036, -0.01, stainless, 0.002);
    addBevel(dmrGroup, 0.050, 0.012, 0.022, 0, 0.054, 0.16, darkSteel, 0.002); // Charging handle
    addPicatinnyRail(dmrGroup, 0.062, 0.14, -0.45, 0.024);

    // Long ventilated free-float handguard + folded twin bipod legs underneath
    addBevel(dmrGroup, 0.044, 0.046, 0.35, 0, 0.030, -0.29, fdeCerakote, 0.007);
    for (let i = 0; i < 6; i++) {
      addBevel(dmrGroup, 0.047, 0.009, 0.032, 0, 0.030, -0.155 - i * 0.052, darkSteel, 0.0015);
    }
    // Folded bipod mount & legs
    addBevel(dmrGroup, 0.034, 0.022, 0.045, 0, -0.004, -0.42, darkSteel, 0.003);
    for (const sx of [-0.022, 0.022]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.007, 0.19, 8), darkSteel);
      leg.rotation.x = Math.PI / 2;
      leg.position.set(sx, -0.008, -0.32);
      dmrGroup.add(leg);
    }

    // Fluted stainless match barrel + ribbed QD tactical suppressor
    const dmrBarrel = new THREE.Mesh(
      createMachinedBarrel([
        [0.0135, 0.0],
        [0.0125, 0.18],
        [0.018, 0.185], // QD Suppressor locking collar
        [0.018, 0.215],
        [0.0215, 0.22], // Suppressor main body
        [0.0215, 0.43],
        [0.019, 0.44],
        [0.011, 0.445],
      ]),
      stainless,
    );
    dmrBarrel.position.set(0, 0.034, -0.45);
    const dmrSuppWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0228, 0.0228, 0.195, 16), darkSteel);
    dmrSuppWrap.rotation.x = Math.PI / 2;
    dmrSuppWrap.position.set(0, 0.034, -0.775);
    dmrGroup.add(dmrBarrel, dmrSuppWrap);

    // High-Craft LPVO / Variable Precision Scope (machined stepped Lathe body + cantilever CNC rings + turrets!)
    const scope = new THREE.Group();
    scope.position.set(0, 0.114, -0.045);
    const scopeBody = new THREE.Mesh(
      createMachinedBarrel(
        [
          [0.021, -0.155], // Ocular eyepiece bell
          [0.023, -0.145],
          [0.023, -0.095],
          [0.0165, -0.075], // Magnification zoom ring
          [0.0185, -0.07],
          [0.0185, -0.055],
          [0.0155, -0.052], // Main 30mm tube
          [0.0155, 0.065],
          [0.026, 0.125], // Objective flare bell
          [0.026, 0.195],
          [0.023, 0.198],
        ],
        20,
      ),
      gunmetal,
    );
    // Cantilever dual scope rings + base
    addBevel(scope, 0.028, 0.016, 0.14, 0, -0.044, -0.005, darkSteel, 0.002);
    for (const rz of [-0.048, 0.038]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0185, 0.0045, 8, 18), darkSteel);
      ring.position.set(0, 0, rz);
      addBevel(scope, 0.016, 0.026, 0.016, 0, -0.028, rz, darkSteel, 0.002);
      scope.add(ring);
    }
    // Top elevation & right windage micrometer turrets
    const elevTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.011, 0.018, 14), darkSteel);
    elevTurret.position.set(0, 0.024, 0.0);
    const windTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.010, 0.016, 14), darkSteel);
    windTurret.rotation.z = Math.PI / 2;
    windTurret.position.set(0.022, 0, 0.0);
    // Illuminated glass lenses
    const rearGlass = new THREE.Mesh(new THREE.CircleGeometry(0.019, 18), scopeGlassMat);
    rearGlass.position.set(0, 0, 0.156);
    scope.add(scopeBody, elevTurret, windTurret, rearGlass);
    dmrGroup.add(scope);

    // Magazine, grip & adjustable sniper stock
    const dmrMag = new THREE.Group();
    addBevel(dmrMag, 0.030, 0.132, 0.072, 0, -0.082, -0.058, darkSteel, 0.004);
    addBevel(dmrMag, 0.034, 0.012, 0.076, 0, -0.148, -0.058, polymer, 0.002);
    dmrGroup.add(dmrMag);
    const dmrGrip = addBevel(dmrGroup, 0.034, 0.105, 0.044, 0, -0.062, 0.102, polymer, 0.006);
    dmrGrip.rotation.x = 0.25;
    addBevel(dmrGroup, 0.044, 0.095, 0.21, 0, 0.010, 0.265, fdeCerakote, 0.008);
    addBevel(dmrGroup, 0.048, 0.024, 0.12, 0, 0.060, 0.26, polymer, 0.005); // Cheek riser
    const dmrFlash = makeFlash(1.1);
    dmrFlash.position.set(0, 0.034, -0.92);
    dmrGroup.add(dmrFlash);
    const dmrHands = buildSculptedHands(dmrGroup, -0.265, 0.102, -0.002);

    /** Merge all static meshes inside a weapon group by material (~110 DCs -> ~10 DCs, 0 visual loss!). */
    const optimizeWeaponGroup = (
      rawGroup: THREE.Group,
      dynamicNodes: THREE.Object3D[],
    ): THREE.Group => {
      for (const node of dynamicNodes) rawGroup.remove(node);
      const merged = mergeGroupByMaterial(rawGroup, { disposeSources: true });
      for (const node of dynamicNodes) {
        // Also merge multi-mesh dynamic sub-groups (e.g. ribbed mag, pump forend) while preserving hand mounts
        if (
          node instanceof THREE.Group &&
          node.children.length > 2 &&
          node.name !== 'muzzleFlash' &&
          node.name !== 'fpsHandMount'
        ) {
          const savedPos = node.position.clone();
          const savedRot = node.rotation.clone();
          node.position.set(0, 0, 0);
          node.rotation.set(0, 0, 0);
          const subMerged = mergeGroupByMaterial(node, { disposeSources: true });
          node.clear();
          for (const ch of [...subMerged.children]) node.add(ch);
          node.position.copy(savedPos);
          node.rotation.copy(savedRot);
        }
        merged.add(node);
      }
      return merged;
    };

    arFlash.name = 'muzzleFlash';
    sgFlash.name = 'muzzleFlash';
    dmrFlash.name = 'muzzleFlash';
    const optArGroup = optimizeWeaponGroup(arGroup, [
      arMag,
      arBolt,
      arFlash,
      this.arMagnifierPivot,
      arHands.leftHand,
      arHands.rightHand,
    ]);
    const optSgGroup = optimizeWeaponGroup(sgGroup, [sgMag, sgPump, sgLeftHand, sgHands.rightHand, sgFlash]);
    const optDmrGroup = optimizeWeaponGroup(dmrGroup, [dmrMag, dmrBolt, dmrFlash, dmrHands.leftHand, dmrHands.rightHand]);

    // Mount baked 2,314-triangle artist-sculpted GLB hands into all 3 weapon rigs (~5ms local cached load)
    void getCachedSculptedHands()
      .then((hands) => {
        if (this.disposed) return;
        for (const entry of pendingHandMounts) {
          const handMesh = new THREE.Mesh(entry.side === 'left' ? hands.left : hands.right, handGloveMat);
          handMesh.frustumCulled = false;
          entry.mount.add(handMesh);
        }
      })
      .catch((err) => {
        console.warn('[BreakoutViewmodel] Failed to load sculpted FPS hand GLB:', err);
      });

    this.weapons = {
      ar: {
        group: optArGroup,
        mag: arMag,
        pumpOrBolt: arBolt,
        muzzleFlash: arFlash,
        muzzleTipLocal: new THREE.Vector3(0, 0.034, -0.66),
        ejectPortLocal: new THREE.Vector3(0.035, 0.042, -0.01),
        magRestY: 0,
        boltRestZ: -0.01,
      },
      sg: {
        group: optSgGroup,
        mag: sgMag,
        pumpOrBolt: sgPump,
        leftHandPivot: sgLeftHand,
        muzzleFlash: sgFlash,
        muzzleTipLocal: new THREE.Vector3(0, 0.040, -0.71),
        ejectPortLocal: new THREE.Vector3(0.035, 0.032, -0.015),
        magRestY: 0,
        boltRestZ: 0,
        leftHandRestZ: -0.295,
      },
      dmr: {
        group: optDmrGroup,
        mag: dmrMag,
        pumpOrBolt: dmrBolt,
        muzzleFlash: dmrFlash,
        muzzleTipLocal: new THREE.Vector3(0, 0.034, -0.92),
        ejectPortLocal: new THREE.Vector3(0.035, 0.038, -0.01),
        magRestY: 0,
        boltRestZ: -0.01,
      },
    };
    void sgBolt;

    for (const id of ['ar', 'sg', 'dmr'] as BreakoutWeaponId[]) {
      this.weapons[id].group.visible = id === 'ar';
      this.rigRoot.add(this.weapons[id].group);
    }
  }

  /** Sync main stage PMREM sky/ground IBL + time-of-day brightness onto the viewmodel scene! */
  setEnvironment(env: THREE.Texture | null, time: 'day' | 'dawn' | 'dusk' | 'night' = 'day'): void {
    this.scene.environment = env;
    if (time === 'night') {
      this.hemiLight.intensity = 0.42;
      this.keyLight.intensity = 0.72;
      this.keyLight.color.set('#b8d0f0');
      this.rimLight.intensity = 0.55;
      this.fillLight.intensity = 0.28;
    } else if (time === 'dusk' || time === 'dawn') {
      this.hemiLight.intensity = 0.72;
      this.keyLight.intensity = 1.38;
      this.keyLight.color.set('#ffd6a5');
      this.rimLight.intensity = 0.82;
      this.fillLight.intensity = 0.45;
    } else {
      this.hemiLight.intensity = 1.05;
      this.keyLight.intensity = 2.05;
      this.keyLight.color.set('#fff8eb');
      this.rimLight.intensity = 1.15;
      this.fillLight.intensity = 0.65;
    }
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setWeapon(id: BreakoutWeaponId): void {
    if (this.activeId === id) return;
    this.weapons[this.activeId].group.visible = false;
    this.activeId = id;
    this.weapons[id].group.visible = true;
    this.equipDrop = 1;
    this.flashTimer = 0;
    this.weapons[id].muzzleFlash.visible = false;
  }

  triggerFire(): void {
    const w = this.weapons[this.activeId];
    w.muzzleFlash.visible = true;
    w.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    this.flashTimer = 0.048;
    this.muzzleLight.position.copy(w.muzzleTipLocal);
    this.muzzleLight.intensity = this.activeId === 'sg' ? 7.5 : 4.8;
    this.kickZ = Math.min(0.105, this.kickZ + (this.activeId === 'sg' ? 0.088 : this.activeId === 'dmr' ? 0.066 : 0.036));
    this.kickPitch = Math.min(0.24, this.kickPitch + (this.activeId === 'sg' ? 0.16 : this.activeId === 'dmr' ? 0.11 : 0.044));
    if (this.activeId === 'sg') this.pumpCycle = 1;
    this.spawnEjectedShell();
  }

  private spawnEjectedShell(): void {
    if (this.shells.length > 10) return;
    const isSg = this.activeId === 'sg';
    const mesh = new THREE.Mesh(isSg ? this.shellGeoRed : this.shellGeoBrass, isSg ? this.shellMatRed : this.shellMatBrass);
    const rig = this.weapons[this.activeId];
    mesh.position.copy(rig.ejectPortLocal).add(this.rigRoot.position);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.scene.add(mesh);
    this.shells.push({
      mesh,
      vx: 0.72 + Math.random() * 0.35,
      vy: 0.52 + Math.random() * 0.25,
      vz: 0.18 + Math.random() * 0.22,
      rx: 14 + Math.random() * 12,
      ry: 16 + Math.random() * 10,
      life: 0.55,
    });
  }

  triggerMelee(): void {
    this.meleeSwing = 1;
  }

  addLookSway(dx: number, dy: number): void {
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00018, -0.042, 0.042);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00016, -0.034, 0.034);
  }

  /** Hide viewmodel cleanly when DMR sniper scope overlay is fully zoomed in. */
  setScopeHidden(hidden: boolean): void {
    this.rigRoot.visible = !hidden;
  }

  /** Sync live countdown & pulse BPM onto left-wrist tactical chronograph (max 1 canvas draw/sec). */
  updateWatch(remainingSec: number, hp: number): void {
    drawTacticalWatchFace(this.liveWatch, remainingSec, hp);
  }

  /** Subtle weapon dip gesture when throwing a frag grenade. */
  triggerFragThrow(): void {
    this.equipDrop = Math.max(this.equipDrop, 0.62);
  }

  /** Crisp upward thumb-push jolt when thumbing a single 12G shell into the M870 tube magazine. */
  triggerShellInsert(): void {
    this.kickZ = Math.min(0.055, this.kickZ + 0.022);
    this.kickPitch = Math.min(0.14, this.kickPitch + 0.055);
  }

  update(
    dt: number,
    opts: {
      ads: boolean;
      arMagnified?: boolean;
      sprinting: boolean;
      sliding: boolean;
      moveSpeed: number;
      reloadProgress: number;
    },
  ): void {
    const spec = BREAKOUT_WEAPONS[this.activeId];
    const rig = this.weapons[this.activeId];

    // Update flying ejected brass/12G shells
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i];
      sh.life -= dt;
      if (sh.life <= 0) {
        this.scene.remove(sh.mesh);
        this.shells.splice(i, 1);
        continue;
      }
      sh.vy -= 4.2 * dt;
      sh.mesh.position.x += sh.vx * dt;
      sh.mesh.position.y += sh.vy * dt;
      sh.mesh.position.z += sh.vz * dt;
      sh.mesh.rotation.x += sh.rx * dt;
      sh.mesh.rotation.y += sh.ry * dt;
    }

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        rig.muzzleFlash.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    const targetAds = opts.ads && opts.reloadProgress === 0 ? 1 : 0;
    this.adsBlend += (targetAds - this.adsBlend) * Math.min(1, dt * 15);
    // Physically accurate collimated holographic reticle: invisible at hip-fire angles, crisp only along ADS axis!
    this.eotechReticleMat.opacity =
      this.activeId === 'ar' ? THREE.MathUtils.smoothstep(this.adsBlend, 0.42, 0.86) : 0;

    // Flip-to-Side G33 3x Magnifier animation on MK18
    const targetMag = opts.arMagnified ? 1 : 0;
    this.magnifierBlend += (targetMag - this.magnifierBlend) * Math.min(1, dt * 14);
    // Hide the rear magnifier housing cleanly once fully flipped up & ADS zoomed so the lens never occludes the target
    this.arMagnifierPivot.rotation.z = THREE.MathUtils.lerp(-1.34, 0, this.magnifierBlend);
    this.arMagnifierPivot.visible = !(this.activeId === 'ar' && this.magnifierBlend > 0.72 && this.adsBlend > 0.78);

    const targetSprint = opts.sprinting && !opts.ads && opts.reloadProgress === 0 ? 1 : 0;
    this.sprintBlend += (targetSprint - this.sprintBlend) * Math.min(1, dt * 11);
    this.equipDrop = Math.max(0, this.equipDrop - dt * 2.9);
    this.meleeSwing = Math.max(0, this.meleeSwing - dt * 3.6);
    this.pumpCycle = Math.max(0, this.pumpCycle - dt * 2.1);

    this.kickZ += (0 - this.kickZ) * Math.min(1, dt * 18);
    this.kickPitch += (0 - this.kickPitch) * Math.min(1, dt * 14);
    this.swayX += (0 - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (0 - this.swayY) * Math.min(1, dt * 10);

    const moveFactor = THREE.MathUtils.clamp(opts.moveSpeed / 7.2, 0, 1.25);
    this.walkPhase += dt * (opts.sprinting ? 12.5 : moveFactor > 0.08 ? 8.2 : 1.7);
    const bobScale = (1 - this.adsBlend * 0.94) * (moveFactor > 0.08 ? 0.011 * moveFactor : 0.002);
    const bobX = Math.cos(this.walkPhase) * bobScale;
    const bobY = Math.abs(Math.sin(this.walkPhase)) * bobScale * 0.85;

    const px = THREE.MathUtils.lerp(spec.hipPos[0], spec.adsPos[0], this.adsBlend);
    const py = THREE.MathUtils.lerp(spec.hipPos[1], spec.adsPos[1], this.adsBlend);
    const pz = THREE.MathUtils.lerp(spec.hipPos[2], spec.adsPos[2], this.adsBlend);

    const rp = opts.reloadProgress;
    const isSgReload = this.activeId === 'sg' && rp > 0;
    const reloadTilt = isSgReload ? 0.82 : rp > 0 ? Math.sin(rp * Math.PI) : 0;
    if (rp > 0 && !isSgReload) {
      const magOut = rp < 0.45 ? rp / 0.45 : rp < 0.72 ? 1 - (rp - 0.45) / 0.27 : 0;
      rig.mag.position.y = rig.magRestY - magOut * 0.16;
    } else {
      rig.mag.position.y = rig.magRestY;
    }

    // Pump-action forend + left support hand slide back synchronously on M870!
    if (this.activeId === 'sg') {
      const pumpBack =
        this.pumpCycle > 0.2 && this.pumpCycle < 0.8 ? Math.sin(((this.pumpCycle - 0.2) / 0.6) * Math.PI) : 0;
      rig.pumpOrBolt.position.z = rig.boltRestZ + pumpBack * 0.095;
      if (rig.leftHandPivot && rig.leftHandRestZ !== undefined) {
        rig.leftHandPivot.position.z = rig.leftHandRestZ + pumpBack * 0.095;
      }
    } else {
      rig.pumpOrBolt.position.z = rig.boltRestZ + this.kickZ * 0.95;
    }

    const meleeArc = Math.sin(this.meleeSwing * Math.PI);
    const slideTilt = opts.sliding ? 0.24 : 0;

    this.rigRoot.position.set(
      px + bobX + this.swayX * (1 - this.adsBlend * 0.92) - this.sprintBlend * 0.055 - meleeArc * 0.15,
      py - bobY + this.swayY * (1 - this.adsBlend * 0.92) - this.sprintBlend * 0.05 - this.equipDrop * 0.25 - reloadTilt * 0.075,
      pz + this.kickZ - meleeArc * 0.17,
    );
    this.rigRoot.rotation.set(
      this.kickPitch * (1 - this.adsBlend * 0.45) - this.sprintBlend * 0.15 - this.equipDrop * 0.55 + reloadTilt * 0.22 - meleeArc * 0.28,
      this.sprintBlend * 0.5 + meleeArc * 0.68,
      -this.sprintBlend * 0.18 - reloadTilt * 0.36 - slideTilt + this.swayX * (1 - this.adsBlend * 0.85) * 1.4,
    );
  }

  getMuzzleWorldPos(mainCamera: THREE.PerspectiveCamera, out: THREE.Vector3): THREE.Vector3 {
    const spec = BREAKOUT_WEAPONS[this.activeId];
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(mainCamera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(mainCamera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(mainCamera.quaternion);
    const side = THREE.MathUtils.lerp(spec.hipPos[0] * 0.88, 0.01, this.adsBlend);
    const down = THREE.MathUtils.lerp(-0.15, -0.08, this.adsBlend);
    return out
      .copy(mainCamera.position)
      .addScaledVector(forward, 0.78)
      .addScaledVector(right, side)
      .addScaledVector(up, down);
  }

  dispose(): void {
    this.disposed = true;
    for (const sh of this.shells) this.scene.remove(sh.mesh);
    this.shells.length = 0;
    this.shellGeoBrass.dispose();
    this.shellGeoRed.dispose();
    this.shellMatBrass.dispose();
    this.shellMatRed.dispose();
    disposeThreeGroup(this.scene);
  }
}

// =============================================================================
// 3. SHADOW TACTICAL SQUAD RIG (ASSAULT / SHIELD / LASER SNIPER)
// =============================================================================

export type MercArchetype = 'assault' | 'shield' | 'sniper' | 'grenadier';

export interface MercRig {
  archetype: MercArchetype;
  root: THREE.Group;
  groundShadow: THREE.Mesh;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  helmetMesh: THREE.Mesh;
  backpackMesh: THREE.Mesh | null;
  gunPivot: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftShin: THREE.Group;
  rightShin: THREE.Group;
  muzzleFlash: THREE.Mesh;
  shieldMesh: THREE.Mesh | null;
  laserLine: THREE.Line | null;
  laserDot: THREE.Sprite | null;
  hitMats: THREE.MeshStandardMaterial[];
  baseEmissive: number[];
  /** Immediately frees per-merc materials, laser geometry & glow sprite materials on recycle. */
  dispose: () => void;
}

export class BreakoutEnemySharedAssets {
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly activeRigGeos = new Set<THREE.BufferGeometry>();
  private readonly activeRigMats = new Set<THREE.Material>();

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }

  private readonly torsoGeo = this.trackGeo(createBeveledBlock(0.48, 0.62, 0.30, 0.04));
  private readonly vestRigGeo: THREE.BufferGeometry;
  private readonly headGeo = this.trackGeo(new THREE.SphereGeometry(0.165, 10, 8));
  private readonly helmetGeo = this.trackGeo(new THREE.SphereGeometry(0.19, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62));
  private readonly visorGeo = this.trackGeo(createBeveledBlock(0.23, 0.068, 0.065, 0.012));
  private readonly thighGeo = this.trackGeo(new THREE.CapsuleGeometry(0.088, 0.25, 4, 8));
  private readonly shinGeo = this.trackGeo(new THREE.CapsuleGeometry(0.072, 0.25, 4, 8));
  private readonly bootKneeGeo: THREE.BufferGeometry;
  private readonly armsGeo: THREE.BufferGeometry;
  private readonly rifleGeo = this.trackGeo(createBeveledBlock(0.065, 0.095, 0.78, 0.012));
  private readonly launcherGeo = this.trackGeo(createBeveledBlock(0.115, 0.145, 0.64, 0.022));
  private readonly backpackGeo = this.trackGeo(new THREE.CylinderGeometry(0.155, 0.155, 0.46, 10));
  private readonly shieldGeo = this.trackGeo(createBeveledBlock(0.70, 1.26, 0.08, 0.018));
  private readonly flashGeo = this.trackGeo(new THREE.SphereGeometry(0.13, 6, 6));
  private readonly shadowGeo = this.trackGeo(new THREE.CircleGeometry(0.55, 14));

  private readonly gunMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#272c35', roughness: 0.38, metalness: 0.78 }));
  private readonly bootMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#1b222e', roughness: 0.66, metalness: 0.18 }));
  private readonly shieldMat = this.trackMat(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.38, metalness: 0.68 }));
  private readonly flashMat = this.trackMat(new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 1.7, 0.45) }));
  private readonly shadowMat = this.trackMat(
    new THREE.MeshBasicMaterial({ color: '#020617', transparent: true, opacity: 0.42, depthWrite: false }),
  );

  constructor() {
    this.shadowGeo.rotateX(-Math.PI / 2);

    // Pre-merge static per-segment geometries (cuts per-merc Draw Calls from 17 -> 9 with 0 visual loss!)
    const mergeParts = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
      const normalized = parts.map((g) => {
        const out = g.index ? g.toNonIndexed() : g.clone();
        g.dispose();
        if (!out.attributes.normal) out.computeVertexNormals();
        if (!out.attributes.uv) {
          out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
        }
        return out;
      });
      const merged = mergeGeometries(normalized, false)!;
      for (const n of normalized) n.dispose();
      return this.trackGeo(merged);
    };

    const vestG = createBeveledBlock(0.54, 0.44, 0.36, 0.035);
    vestG.translate(0, 0.38, 0);
    const beltG = createBeveledBlock(0.52, 0.10, 0.34, 0.02);
    beltG.translate(0, 0.08, 0);
    const lPadG = new THREE.SphereGeometry(0.135, 10, 8);
    lPadG.translate(-0.30, 0.54, 0);
    const rPadG = new THREE.SphereGeometry(0.135, 10, 8);
    rPadG.translate(0.30, 0.54, 0);
    this.vestRigGeo = mergeParts([vestG, beltG, lPadG, rPadG]);

    const kneeG = createBeveledBlock(0.125, 0.11, 0.08, 0.02);
    kneeG.translate(0, 0.01, 0.065);
    const bootG = createBeveledBlock(0.135, 0.11, 0.26, 0.02);
    bootG.translate(0, -0.41, 0.055);
    this.bootKneeGeo = mergeParts([kneeG, bootG]);

    const rArmG = new THREE.CapsuleGeometry(0.07, 0.38, 4, 8);
    rArmG.rotateX(Math.PI * 0.44);
    rArmG.translate(0, -0.02, 0.16);
    const lArmG = new THREE.CapsuleGeometry(0.07, 0.38, 4, 8);
    lArmG.rotateX(Math.PI * 0.42);
    lArmG.rotateY(0.34);
    lArmG.translate(-0.36, -0.02, 0.22);
    this.armsGeo = mergeParts([rArmG, lArmG]);
  }

  createMercRig(archetype: MercArchetype): MercRig {
    const root = new THREE.Group();
    const groundShadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    groundShadow.position.y = 0.03;
    root.add(groundShadow);

    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = 0.86;
    root.add(bodyPivot);

    const suitColor =
      archetype === 'shield'
        ? '#253142'
        : archetype === 'sniper'
          ? '#36433c'
          : archetype === 'grenadier'
            ? '#332c24'
            : '#2f3d52';
    const vestColor =
      archetype === 'shield'
        ? '#131b26'
        : archetype === 'sniper'
          ? '#495843'
          : archetype === 'grenadier'
            ? '#b45309'
            : '#1e2736';
    const visorHex =
      archetype === 'sniper'
        ? '#ff2a2a'
        : archetype === 'shield'
          ? '#f59e0b'
          : archetype === 'grenadier'
            ? '#fb923c'
            : '#ef4444';

    const rigGeos: THREE.BufferGeometry[] = [];
    const rigMats: THREE.Material[] = [];
    const trackRigMat = <T extends THREE.Material>(m: T): T => {
      rigMats.push(m);
      this.activeRigMats.add(m);
      return m;
    };
    const suitMat = trackRigMat(new THREE.MeshStandardMaterial({ color: suitColor, roughness: 0.74, metalness: 0.14 }));
    const vestMat = trackRigMat(new THREE.MeshStandardMaterial({ color: vestColor, roughness: 0.58, metalness: 0.28 }));
    const visorMat = trackRigMat(
      new THREE.MeshStandardMaterial({
        color: visorHex,
        emissive: visorHex,
        emissiveIntensity: 2.4,
        roughness: 0.2,
      }),
    );

    const torso = new THREE.Mesh(this.torsoGeo, suitMat);
    torso.position.y = 0.34;
    torso.castShadow = true;
    const vestRig = new THREE.Mesh(this.vestRigGeo, vestMat);
    bodyPivot.add(torso, vestRig);

    const headPivot = new THREE.Group();
    headPivot.position.y = 0.80;
    const head = new THREE.Mesh(this.headGeo, suitMat);
    const helmet = new THREE.Mesh(this.helmetGeo, vestMat);
    helmet.position.y = 0.04;
    helmet.castShadow = true;
    const visor = new THREE.Mesh(this.visorGeo, visorMat);
    visor.position.set(0, 0.02, 0.16);
    if (archetype === 'sniper') {
      const visorGlow = createGlowSprite(getSharedGlowTexture(), '#ff2a2a', 0.42, 0.72);
      trackRigMat(visorGlow.material);
      visorGlow.position.set(0, 0.02, 0.21);
      headPivot.add(visorGlow);
    }
    headPivot.add(head, helmet, visor);
    bodyPivot.add(headPivot);

    // Two-segment articulated legs (thigh + merged kneepad/boot + shin)
    const buildLeg = (sideX: number) => {
      const hip = new THREE.Group();
      hip.position.set(sideX, 0.04, 0);
      const thigh = new THREE.Mesh(this.thighGeo, suitMat);
      thigh.position.y = -0.21;
      thigh.castShadow = true;
      const knee = new THREE.Group();
      knee.position.set(0, -0.42, 0);
      const shin = new THREE.Mesh(this.shinGeo, suitMat);
      shin.position.y = -0.20;
      const bootKnee = new THREE.Mesh(this.bootKneeGeo, this.bootMat);
      knee.add(shin, bootKnee);
      hip.add(thigh, knee);
      return { hip, knee };
    };
    const lLeg = buildLeg(-0.155);
    const rLeg = buildLeg(0.155);
    const leftLeg = lLeg.hip;
    const rightLeg = rLeg.hip;
    const leftShin = lLeg.knee;
    const rightShin = rLeg.knee;
    bodyPivot.add(leftLeg, rightLeg);

    const gunPivot = new THREE.Group();
    gunPivot.position.set(0.26, 0.50, 0.14);
    const arms = new THREE.Mesh(this.armsGeo, suitMat);
    const rifle = new THREE.Mesh(archetype === 'grenadier' ? this.launcherGeo : this.rifleGeo, this.gunMat);
    rifle.position.set(-0.04, 0.02, 0.38);
    if (archetype === 'sniper') rifle.scale.set(0.95, 0.95, 1.38);
    const muzzleFlash = new THREE.Mesh(this.flashGeo, this.flashMat);
    muzzleFlash.position.set(-0.04, 0.02, archetype === 'sniper' ? 0.96 : 0.80);
    muzzleFlash.visible = false;
    gunPivot.add(arms, rifle, muzzleFlash);
    bodyPivot.add(gunPivot);

    // Explosive red ammo drum backpack weakspot for Shadow Grenadier!
    let backpackMesh: THREE.Mesh | null = null;
    if (archetype === 'grenadier') {
      const bpMat = trackRigMat(
        new THREE.MeshStandardMaterial({
          color: '#dc2626',
          emissive: '#ef4444',
          emissiveIntensity: 0.65,
          roughness: 0.35,
          metalness: 0.45,
        }),
      );
      backpackMesh = new THREE.Mesh(this.backpackGeo, bpMat);
      backpackMesh.position.set(0, 0.42, -0.26);
      backpackMesh.castShadow = true;
      const bpGlow = createGlowSprite(getSharedGlowTexture(), '#ff5a1f', 0.62, 0.72);
      trackRigMat(bpGlow.material);
      bpGlow.position.set(0, 0.16, -0.1);
      backpackMesh.add(bpGlow);
      bodyPivot.add(backpackMesh);
    }

    let shieldMesh: THREE.Mesh | null = null;
    if (archetype === 'shield') {
      shieldMesh = new THREE.Mesh(this.shieldGeo, this.shieldMat);
      shieldMesh.position.set(-0.14, 0.26, 0.46);
      shieldMesh.castShadow = true;
      const slit = new THREE.Mesh(this.visorGeo, visorMat);
      slit.position.set(0, 0.32, 0.05);
      shieldMesh.add(slit);
      bodyPivot.add(shieldMesh);
    }

    let laserLine: THREE.Line | null = null;
    let laserDot: THREE.Sprite | null = null;
    if (archetype === 'sniper') {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
      rigGeos.push(geo);
      this.activeRigGeos.add(geo);
      const lMat = trackRigMat(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(3.5, 0.18, 0.18),
          transparent: true,
          opacity: 0.85,
        }),
      );
      laserLine = new THREE.Line(geo, lMat);
      laserLine.frustumCulled = false;
      laserLine.visible = false;
      laserDot = createGlowSprite(getSharedGlowTexture(), '#ff2a2a', 0.55, 0.92);
      trackRigMat(laserDot.material);
      laserDot.visible = false;
    }

    const hitMats = [suitMat, vestMat];
    let rigDisposed = false;
    const activeGeosRef = this.activeRigGeos;
    const activeMatsRef = this.activeRigMats;
    return {
      archetype,
      root,
      groundShadow,
      bodyPivot,
      headPivot,
      helmetMesh: helmet,
      backpackMesh,
      gunPivot,
      leftLeg,
      rightLeg,
      leftShin,
      rightShin,
      muzzleFlash,
      shieldMesh,
      laserLine,
      laserDot,
      hitMats,
      baseEmissive: hitMats.map((m) => m.emissive.getHex()),
      dispose() {
        if (rigDisposed) return;
        rigDisposed = true;
        for (const g of rigGeos) {
          g.dispose();
          activeGeosRef.delete(g);
        }
        for (const m of rigMats) {
          m.dispose();
          activeMatsRef.delete(m);
        }
        rigGeos.length = 0;
        rigMats.length = 0;
      },
    };
  }

  dispose(): void {
    for (const g of this.activeRigGeos) g.dispose();
    for (const m of this.activeRigMats) m.dispose();
    this.activeRigGeos.clear();
    this.activeRigMats.clear();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
  }
}

// =============================================================================
// 4. RESCUE HELICOPTER + EXTRACTION SMOKE + B9 EMERGENCY COMMAND VEHICLE
// =============================================================================

export interface RescueHeliRig {
  group: THREE.Group;
  mainRotor: THREE.Group;
  tailRotor: THREE.Group;
  searchCone: THREE.Mesh;
  strobeMat: THREE.MeshStandardMaterial;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export function createRescueHelicopter(): RescueHeliRig {
  const group = new THREE.Group();
  const hullMaps = createBrushedMetalMaps('#2b394d', 0.12);
  const hullMat = new THREE.MeshStandardMaterial({
    map: hullMaps.map,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.004,
    roughness: 0.38,
    metalness: 0.56,
  });
  const whiteTrimMat = new THREE.MeshStandardMaterial({ color: '#eef2f6', roughness: 0.34, metalness: 0.22 });
  const rescueOrangeMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.36, metalness: 0.24 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: '#171e29', roughness: 0.44, metalness: 0.78 });
  const titaniumMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.28, metalness: 0.88 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#0e293d',
    roughness: 0.06,
    metalness: 0.25,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.72,
  });
  const cabinFloorMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.85, metalness: 0.2 });
  const cabinGlowMat = new THREE.MeshStandardMaterial({
    color: '#fef3c7',
    emissive: '#fbbf24',
    emissiveIntensity: 2.0,
    roughness: 0.25,
  });
  const consoleGlowMat = new THREE.MeshBasicMaterial({ color: '#22d3ee' });
  const tipYellowMat = new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.35, metalness: 0.15 });
  const strobeMat = new THREE.MeshStandardMaterial({ color: '#ff3b30', emissive: '#ff3b30', emissiveIntensity: 2.8 });
  const greenNavMat = new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 2.4 });

  // 1. Streamlined aerodynamic fuselage (sculpted side profile extruded laterally with large smooth bevels!)
  const fuseShape = new THREE.Shape();
  fuseShape.moveTo(-3.4, 0.92); // Rear underside tail transition
  fuseShape.lineTo(2.4, 0.92); // Flat cabin belly
  fuseShape.quadraticCurveTo(3.85, 0.95, 4.45, 1.38); // Curved nose radome chin
  fuseShape.quadraticCurveTo(4.65, 1.65, 4.15, 1.88); // Upper nose hood
  fuseShape.lineTo(2.85, 2.72); // Sloped cockpit windshield line
  fuseShape.lineTo(-1.85, 2.76); // Roof turbine deck
  fuseShape.quadraticCurveTo(-2.85, 2.72, -3.55, 2.15); // Tapered aft transition into tailboom
  fuseShape.closePath();

  const fuseGeo = new THREE.ExtrudeGeometry(fuseShape, {
    depth: 2.1,
    bevelEnabled: true,
    bevelSegments: 4,
    steps: 1,
    bevelSize: 0.28,
    bevelThickness: 0.32,
  });
  // Rotate so shape +X aligns with +Z (nose forward), centered on X
  fuseGeo.translate(0, 0, -1.05);
  fuseGeo.rotateY(-Math.PI / 2);
  const fuselage = new THREE.Mesh(fuseGeo, hullMat);
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  group.add(fuselage);

  // High-visibility rescue livery stripes along both fuselage flanks + white upper band
  const sideStripe = new THREE.Mesh(createBeveledBlock(2.74, 0.34, 5.2, 0.04), rescueOrangeMat);
  sideStripe.position.set(0, 1.46, 0.35);
  const whiteBand = new THREE.Mesh(createBeveledBlock(2.71, 0.14, 5.4, 0.02), whiteTrimMat);
  whiteBand.position.set(0, 1.72, 0.35);
  group.add(sideStripe, whiteBand);

  // 2. Recessed wrap-around tinted cockpit canopy + structural A-pillars + glowing instrument console
  const windshield = new THREE.Mesh(createBeveledBlock(2.26, 0.96, 1.78, 0.14), glassMat);
  windshield.position.set(0, 2.24, 3.02);
  windshield.rotation.x = 0.56;
  const sideCockpitWin = new THREE.Mesh(createBeveledBlock(2.74, 0.72, 1.18, 0.06), glassMat);
  sideCockpitWin.position.set(0, 2.12, 2.38);
  const centerPillar = new THREE.Mesh(createBeveledBlock(0.11, 1.05, 0.14, 0.02), darkMetalMat);
  centerPillar.position.set(0, 2.26, 3.36);
  centerPillar.rotation.x = 0.56;
  const avionics = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.26, 0.42), consoleGlowMat);
  avionics.position.set(0, 1.98, 2.86);
  // Under-nose FLIR electro-optical gimbal turret + dual searchlight pods
  const flirGimbal = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 12), darkMetalMat);
  flirGimbal.position.set(0, 0.86, 3.92);
  const flirLens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.14, 12), glassMat);
  flirLens.rotation.x = Math.PI / 2;
  flirLens.position.set(0, 0.84, 4.18);
  group.add(windshield, sideCockpitWin, centerPillar, avionics, flirGimbal, flirLens);

  // 3. Open sliding side rescue cabin bay (warm illuminated interior, seats, overhead rescue hoist winch)
  const cabinBay = new THREE.Mesh(createBeveledBlock(2.78, 1.24, 2.05, 0.05), cabinFloorMat);
  cabinBay.position.set(0, 1.78, 0.35);
  const cabinRoofLight = new THREE.Mesh(new THREE.BoxGeometry(2.82, 0.14, 1.72), cabinGlowMat);
  cabinRoofLight.position.set(0, 2.30, 0.35);
  // Slid-back cabin door panel mounted aft of opening + rescue hoist winch boom on starboard roof
  const slidDoor = new THREE.Mesh(createBeveledBlock(0.12, 1.22, 1.65, 0.03), hullMat);
  slidDoor.position.set(1.42, 1.78, -1.45);
  const hoistArm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.9, 8), titaniumMat);
  hoistArm.rotation.z = Math.PI / 2;
  hoistArm.position.set(1.52, 2.52, 0.45);
  const hoistDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.38, 12), rescueOrangeMat);
  hoistDrum.rotation.x = Math.PI / 2;
  hoistDrum.position.set(1.88, 2.52, 0.45);
  group.add(cabinBay, cabinRoofLight, slidDoor, hoistArm, hoistDrum);

  // 4. Twin top-mounted turbine engine nacelles, intakes, titanium exhaust nozzles & rotor fairing
  const rotorDeck = new THREE.Mesh(createBeveledBlock(1.95, 0.62, 3.8, 0.14), hullMat);
  rotorDeck.position.set(0, 2.94, 0.05);
  group.add(rotorDeck);
  for (const sx of [-0.66, 0.66]) {
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 2.65, 14), hullMat);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(sx, 2.98, 0.0);
    const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.42, 14), darkMetalMat);
    intake.rotation.x = Math.PI / 2;
    intake.position.set(sx, 2.98, 1.42);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.65, 12), titaniumMat);
    exhaust.rotation.set(Math.PI * 0.46, sx > 0 ? 0.28 : -0.28, 0);
    exhaust.position.set(sx * 1.12, 3.0, -1.48);
    group.add(nacelle, intake, exhaust);
  }

  // 5. Tapered octagonal tail boom + horizontal stabilizers + swept vertical tail fin + antennas
  const tailBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.64, 6.4, 8), hullMat);
  tailBoom.rotation.x = Math.PI / 2;
  tailBoom.position.set(0, 2.16, -6.1);
  tailBoom.castShadow = true;
  const tailStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 1.1, 8), rescueOrangeMat);
  tailStripe.rotation.x = Math.PI / 2;
  tailStripe.position.set(0, 2.16, -7.2);
  // Horizontal stabilizer wing + dual endplate fins
  const hStab = new THREE.Mesh(createBeveledBlock(3.15, 0.14, 0.72, 0.03), hullMat);
  hStab.position.set(0, 2.18, -7.55);
  for (const sx of [-1.56, 1.56]) {
    const endFin = new THREE.Mesh(createBeveledBlock(0.10, 0.68, 0.78, 0.02), rescueOrangeMat);
    endFin.position.set(sx, 2.26, -7.55);
    group.add(endFin);
  }
  // Swept vertical tail fin (ExtrudeGeometry airfoil silhouette!)
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(1.55, 0);
  finShape.lineTo(0.65, 2.35);
  finShape.lineTo(-0.22, 2.35);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.04,
    bevelThickness: 0.04,
  });
  finGeo.translate(-0.7, 0, -0.11);
  finGeo.rotateY(-Math.PI / 2);
  const vFin = new THREE.Mesh(finGeo, rescueOrangeMat);
  vFin.position.set(0, 1.95, -9.05);
  // Navigation strobes (tail red beacon + port red / starboard green winglet tips + Fake Bloom halos)
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), strobeMat);
  strobe.position.set(0, 4.42, -9.45);
  const strobeGlow = createGlowSprite(getSharedGlowTexture(), '#ff3b30', 1.65, 0.85);
  strobeGlow.position.copy(strobe.position);
  const portLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), strobeMat);
  portLight.position.set(-1.58, 2.18, -7.2);
  const stbdLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), greenNavMat);
  stbdLight.position.set(1.58, 2.18, -7.2);
  const noseSpotGlow = createGlowSprite(getSharedGlowTexture(), '#dbeafe', 2.4, 0.72);
  noseSpotGlow.position.set(0, 0.82, 4.35);
  group.add(tailBoom, tailStripe, hStab, vFin, strobe, strobeGlow, portLight, stbdLight, noseSpotGlow);

  // 6. Heavy-duty arched landing skids with curved upturned toes, cross-tubes & boarding step bars
  for (const sx of [-1.36, 1.36]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 5.4, 10), darkMetalMat);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(sx, 0.14, 0.55);
    const frontToe = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.85, 10), darkMetalMat);
    frontToe.rotation.x = Math.PI * 0.34;
    frontToe.position.set(sx, 0.34, 3.55);
    const stepBar = new THREE.Mesh(createBeveledBlock(0.24, 0.05, 1.85, 0.01), titaniumMat);
    stepBar.position.set(sx * 1.04, 0.56, 0.45);
    group.add(skid, frontToe, stepBar);
  }
  for (const sz of [-0.95, 1.78]) {
    const crossTube = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 2.75, 10), darkMetalMat);
    crossTube.rotation.z = Math.PI / 2;
    crossTube.position.set(0, 0.66, sz);
    group.add(crossTube);
    for (const sx of [-1.22, 1.22]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.072, 0.92, 10), darkMetalMat);
      strut.position.set(sx, 0.54, sz);
      strut.rotation.z = sx > 0 ? 0.30 : -0.30;
      group.add(strut);
    }
  }

  // 7. Detailed 4-blade airfoil Main Rotor + swashplate hub + yellow warning blade tips
  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 3.68, 0.25);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.72, 14), titaniumMat);
  mast.position.y = -0.24;
  const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 0.22, 16), darkMetalMat);
  hubCap.position.y = 0.08;
  const swashplate = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.09, 14), titaniumMat);
  swashplate.position.y = -0.18;
  mainRotor.add(mast, hubCap, swashplate);
  for (let i = 0; i < 4; i++) {
    const bladeRoot = new THREE.Group();
    bladeRoot.rotation.y = (i * Math.PI) / 2;
    const grip = new THREE.Mesh(createBeveledBlock(0.18, 0.10, 0.75, 0.02), titaniumMat);
    grip.position.set(0, 0.04, 0.55);
    const blade = new THREE.Mesh(createBeveledBlock(0.34, 0.042, 5.1, 0.014), darkMetalMat);
    blade.position.set(0, 0.02, 3.35);
    blade.rotation.x = 0.02; // Subtle realistic blade droop
    const yellowTip = new THREE.Mesh(createBeveledBlock(0.345, 0.044, 0.55, 0.01), tipYellowMat);
    yellowTip.position.set(0, -0.03, 5.75);
    bladeRoot.add(grip, blade, yellowTip);
    mainRotor.add(bladeRoot);
  }
  const blurDisk = new THREE.Mesh(
    new THREE.RingGeometry(0.8, 5.9, 36),
    new THREE.MeshBasicMaterial({ color: '#0f172a', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
  );
  blurDisk.rotation.x = -Math.PI / 2;
  blurDisk.position.y = 0.01;
  mainRotor.add(blurDisk);

  // 8. Canted 4-blade Tail Rotor + metallic tail gearbox hub
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.32, 3.85, -9.25);
  const tHub = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.26, 12), titaniumMat);
  tHub.rotation.z = Math.PI / 2;
  tailRotor.add(tHub);
  for (let i = 0; i < 4; i++) {
    const tb = new THREE.Mesh(createBeveledBlock(0.04, 0.95, 0.14, 0.01), darkMetalMat);
    const ang = (i * Math.PI) / 2;
    tb.rotation.x = ang;
    tb.position.set(0.08, Math.cos(ang) * 0.52, Math.sin(ang) * 0.52);
    tailRotor.add(tb);
  }

  // 9. Volumetric under-nose searchlight beam
  const searchCone = new THREE.Mesh(
    new THREE.ConeGeometry(5.2, 24, 20, 1, true),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 2.15, 2.55),
      transparent: true,
      opacity: 0.15,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  searchCone.position.set(0, -10.8, 4.2);
  searchCone.rotation.x = -0.18;

  group.add(mainRotor, tailRotor, searchCone);

  return {
    group,
    mainRotor,
    tailRotor,
    searchCone,
    strobeMat,
    update(dt: number, elapsed: number) {
      mainRotor.rotation.y += dt * 24;
      tailRotor.rotation.x += dt * 38;
      const strobeOn = Math.sin(elapsed * 9) > 0.35;
      strobeMat.emissiveIntensity = strobeOn ? 3.2 : 0.2;
      strobeGlow.visible = strobeOn;
    },
    dispose() {
      disposeThreeGroup(group);
    },
  };
}

export interface ExtractionBeaconRig {
  group: THREE.Group;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export function createExtractionSmokeBeacon(x: number, y: number, z: number): ExtractionBeaconRig {
  const group = new THREE.Group();
  group.position.set(x, y, z);

  const flareMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 1.05, 0.25) });
  const flare = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.45, 10), flareMat);
  flare.position.y = 0.22;
  const flareGlow = createGlowSprite(getSharedGlowTexture(), '#ff7b24', 2.4, 0.85);
  flareGlow.position.y = 0.45;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(4.8, 5.5, 36),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.9, 0.2), transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.08;
  group.add(flare, flareGlow, ring);

  const puffs: Array<{ mesh: THREE.Mesh; phase: number; speed: number; driftX: number; driftZ: number }> = [];
  const puffGeo = new THREE.DodecahedronGeometry(1.0, 0);
  for (let i = 0; i < 14; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? '#f97316' : '#fb923c',
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(puffGeo, mat);
    group.add(mesh);
    puffs.push({
      mesh,
      phase: i / 14,
      speed: 0.16 + (i % 3) * 0.03,
      driftX: 0.8 + (i % 5) * 0.22,
      driftZ: -0.6 + ((i * 7) % 5) * 0.2,
    });
  }

  return {
    group,
    update(dt: number, elapsed: number) {
      ring.scale.setScalar(0.95 + Math.sin(elapsed * 4.2) * 0.08);
      for (const p of puffs) {
        p.phase = (p.phase + dt * p.speed) % 1;
        const t = p.phase;
        p.mesh.position.set(Math.sin(elapsed * 0.7 + t * 5) * 1.4 + t * p.driftX * 5, 0.6 + t * 36, t * p.driftZ * 5);
        const s = 0.6 + t * 3.8;
        p.mesh.scale.setScalar(s);
        p.mesh.rotation.y = elapsed * 0.5 + t * 3;
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * Math.min(1, t * 5) * 0.44;
      }
    },
    dispose() {
      disposeThreeGroup(group);
    },
  };
}

export interface StagingVehicleLandmark {
  group: THREE.Group;
  update: (elapsed: number) => void;
  dispose: () => void;
}

export function createBreakoutStagingVehicle(): StagingVehicleLandmark {
  const group = new THREE.Group();
  // Parked neatly curbside along South Outer Ave, ~12.4m clear of the SE Sky Coaster ramp portal (150.5, 145.5)
  group.position.set(139.0, 0.06, 150.3);
  group.rotation.y = Math.PI * 0.52;

  const staticGroup = new THREE.Group();

  // Realistic Police / SWAT PBR palette
  const navyPaint = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.28, metalness: 0.62 });
  const whiteDoorPaint = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.3, metalness: 0.22 });
  const matteTrim = new THREE.MeshStandardMaterial({ color: '#181c24', roughness: 0.78, metalness: 0.18 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: '#0b0d11', roughness: 0.9, metalness: 0.04 });
  const alloyMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.22, metalness: 0.88 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.14, metalness: 0.94 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.1, metalness: 0.82 });
  const policeBlueMat = new THREE.MeshStandardMaterial({ color: '#1d4ed8', roughness: 0.32, metalness: 0.35 });
  const headLightMat = new THREE.MeshStandardMaterial({
    color: '#fef9c3',
    emissive: '#fef08a',
    emissiveIntensity: 1.9,
    roughness: 0.1,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    emissive: '#ef4444',
    emissiveIntensity: 1.5,
    roughness: 0.15,
  });
  const redLightMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 2.6,
    roughness: 0.15,
  });
  const blueLightMat = new THREE.MeshStandardMaterial({
    color: '#3b82f6',
    emissive: '#3b82f6',
    emissiveIntensity: 2.6,
    roughness: 0.15,
  });
  const whiteStrobeMat = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    emissive: '#e0f2fe',
    emissiveIntensity: 1.6,
    roughness: 0.12,
  });

  // Procedural crisp SWAT side-door livery & Sichuan police license plate textures
  const makeDoorDecalTex = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, 512, 160);
    // Bold police-blue & red tactical belt stripes
    ctx.fillStyle = '#1e3a8a';
    ctx.fillRect(0, 108, 512, 34);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(0, 100, 512, 8);
    // Shield emblem on front door
    ctx.fillStyle = '#1d4ed8';
    ctx.beginPath();
    ctx.moveTo(64, 24);
    ctx.lineTo(96, 32);
    ctx.lineTo(90, 74);
    ctx.lineTo(64, 90);
    ctx.lineTo(38, 74);
    ctx.lineTo(32, 32);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.font = '900 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('警', 64, 66);
    // Crisp SWAT / 公安 lettering
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 44px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('特 警  SWAT', 120, 64);
    ctx.fillStyle = '#334155';
    ctx.font = '700 20px sans-serif';
    ctx.fillText('CHENGDU TACTICAL · 011', 122, 92);
    ctx.fillStyle = '#e0f2fe';
    ctx.font = '800 18px sans-serif';
    ctx.fillText('EMERGENCY RESPONSE UNIT', 122, 132);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const makePlateTex = (): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 80;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 80);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 248, 72);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 40px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('川A·011', 102, 42);
    ctx.fillStyle = '#dc2626';
    ctx.fillText('警', 216, 42);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const doorDecalTex = makeDoorDecalTex();
  const plateTex = makePlateTex();
  const doorDecalMat = new THREE.MeshStandardMaterial({ map: doorDecalTex, roughness: 0.34, metalness: 0.2 });
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4, metalness: 0.1 });

  // 1. Sculpted SUV lower + upper hull via beveled ExtrudeGeometry (local +Z = front, -Z = rear)
  const hullShape = new THREE.Shape();
  // Side profile in (z, y) coordinates -> extruded along X
  hullShape.moveTo(-2.36, 0.44); // Rear bumper bottom
  hullShape.lineTo(2.38, 0.44);  // Front rocker / bumper bottom
  hullShape.lineTo(2.44, 0.66);  // Front nose bumper
  hullShape.lineTo(2.36, 1.06);  // Front hood nose
  hullShape.lineTo(1.22, 1.18);  // Hood cowl base of windshield
  hullShape.lineTo(0.68, 1.84);  // Top of raked windshield
  hullShape.lineTo(-1.92, 1.84); // Flat tactical roofline
  hullShape.lineTo(-2.22, 1.24); // Rear tailgate glass angle
  hullShape.lineTo(-2.38, 1.16); // Rear shoulder
  hullShape.lineTo(-2.42, 0.62); // Rear bumper face
  hullShape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 1.82,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  // ExtrudeGeometry extrudes in +Z; rotateY(-PI/2) maps shape X->+Z (front) and extrusion Z->-X, then center X
  hullGeo.translate(0, 0, -0.91);
  hullGeo.rotateY(-Math.PI / 2);
  const hullMesh = new THREE.Mesh(hullGeo, navyPaint);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  staticGroup.add(hullMesh);

  // White contrasting roof cap + white mid-body police door panels
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.07, 2.48), whiteDoorPaint);
  roofCap.position.set(0, 1.89, -0.62);
  staticGroup.add(roofCap);

  // Side livery door panels (left & right)
  const sideDecalGeo = new THREE.PlaneGeometry(2.36, 0.66);
  const leftDecal = new THREE.Mesh(sideDecalGeo, doorDecalMat);
  leftDecal.position.set(-1.015, 0.86, -0.18);
  leftDecal.rotation.y = -Math.PI / 2;
  const rightDecal = new THREE.Mesh(sideDecalGeo, doorDecalMat);
  rightDecal.position.set(1.015, 0.86, -0.18);
  rightDecal.rotation.y = Math.PI / 2;
  staticGroup.add(leftDecal, rightDecal);

  // Hood tactical white stripe + blue trim bar
  const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.025, 0.92), whiteDoorPaint);
  hoodStripe.position.set(0, 1.19, 1.76);
  hoodStripe.rotation.x = 0.09;
  const hoodBlue = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.028, 0.14), policeBlueMat);
  hoodBlue.position.set(0, 1.15, 2.22);
  hoodBlue.rotation.x = 0.1;
  staticGroup.add(hoodStripe, hoodBlue);

  // 2. Tinted Panoramic Windows (windshield, side windows, rear window) + B/C pillars + wing mirrors
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.78, 0.05), glassMat);
  windshield.position.set(0, 1.52, 0.97);
  windshield.rotation.x = -0.66;
  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.6, 0.05), glassMat);
  rearGlass.position.set(0, 1.54, -2.09);
  rearGlass.rotation.x = 0.44;
  staticGroup.add(windshield, rearGlass);

  for (const sx of [-1, 1]) {
    // Side cabin window ribbon
    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.56, 2.52), glassMat);
    sideWin.position.set(sx * 0.985, 1.53, -0.66);
    staticGroup.add(sideWin);
    // Crisp B-pillar & C-pillar window dividers
    for (const pz of [-0.14, -1.16]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.58, 0.11), matteTrim);
      pillar.position.set(sx * 0.99, 1.53, pz);
      staticGroup.add(pillar);
    }
    // Side wing mirrors
    const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.06), matteTrim);
    mirrorArm.position.set(sx * 1.08, 1.28, 0.72);
    const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.15, 0.12), navyPaint);
    mirrorHead.position.set(sx * 1.18, 1.31, 0.7);
    staticGroup.add(mirrorArm, mirrorHead);
    // Door handles + side running boards (脚踏板)
    for (const hz of [0.22, -0.78]) {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.16), matteTrim);
      handle.position.set(sx * 1.01, 1.06, hz);
      staticGroup.add(handle);
    }
    const stepBoard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 2.04), matteTrim);
    stepBoard.position.set(sx * 1.02, 0.36, -0.04);
    staticGroup.add(stepBoard);
  }

  // 3. Heavy-Duty Tactical Front Grille, Push Bumper Bull-Bar (防撞杠), Headlights, Taillights & Spare Tire
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.34, 0.08), matteTrim);
  grille.position.set(0, 0.88, 2.43);
  staticGroup.add(grille);
  for (let s = 0; s < 3; s++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.025, 0.09), chromeMat);
    slat.position.set(0, 0.78 + s * 0.095, 2.445);
    staticGroup.add(slat);
  }
  // Front & rear rugged bumpers + silver skid plate
  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.24, 0.22), matteTrim);
  frontBumper.position.set(0, 0.52, 2.44);
  const skidPlate = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.16, 0.12), alloyMat);
  skidPlate.position.set(0, 0.38, 2.42);
  skidPlate.rotation.x = 0.45;
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.24, 0.2), matteTrim);
  rearBumper.position.set(0, 0.52, -2.42);
  staticGroup.add(frontBumper, skidPlate, rearBumper);

  // SWAT steel push-bar (防撞杠)
  for (const bx of [-0.46, 0.46]) {
    const upright = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.64, 0.12), matteTrim);
    upright.position.set(bx, 0.82, 2.58);
    staticGroup.add(upright);
  }
  for (const by of [0.68, 0.98]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.04, 8), matteTrim);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, by, 2.61);
    staticGroup.add(bar);
  }

  // LED Projector Headlights + Fog Lights + Wrap-Around Red Taillights
  for (const sx of [-1, 1]) {
    const hLight = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), headLightMat);
    hLight.position.set(sx * 0.76, 0.92, 2.42);
    const fogLight = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 10), headLightMat);
    fogLight.rotation.x = Math.PI / 2;
    fogLight.position.set(sx * 0.78, 0.54, 2.53);
    const tLight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.08), tailLightMat);
    tLight.position.set(sx * 0.78, 0.94, -2.42);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 10), chromeMat);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(sx * 0.62, 0.34, -2.48);
    staticGroup.add(hLight, fogLight, tLight, exhaust);
  }

  // License plates front & rear (川A·011警)
  const plateGeo = new THREE.PlaneGeometry(0.52, 0.16);
  const fPlate = new THREE.Mesh(plateGeo, plateMat);
  fPlate.position.set(0, 0.54, 2.56);
  const rPlate = new THREE.Mesh(plateGeo, plateMat);
  rPlate.position.set(0, 0.74, -2.46);
  rPlate.rotation.y = Math.PI;
  staticGroup.add(fPlate, rPlate);

  // Rear door full-size covered spare tire + roof tactical rack + whip antenna
  const spareTire = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.24, 18), matteTrim);
  spareTire.rotation.x = Math.PI / 2;
  spareTire.position.set(0, 1.06, -2.48);
  const spareHub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.26, 16), policeBlueMat);
  spareHub.rotation.x = Math.PI / 2;
  spareHub.position.set(0, 1.06, -2.48);
  staticGroup.add(spareTire, spareHub);

  for (const sx of [-0.76, 0.76]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 2.05), matteTrim);
    rail.position.set(sx, 1.96, -0.78);
    staticGroup.add(rail);
  }
  for (const rz of [-0.45, -1.55]) {
    const cross = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.05, 0.08), matteTrim);
    cross.position.set(0, 1.98, rz);
    staticGroup.add(cross);
  }
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.014, 0.95, 6), matteTrim);
  antenna.position.set(-0.68, 2.38, -1.72);
  staticGroup.add(antenna);

  // 4. Four Sculpted Off-Road Wheels (tire + flared fender arch + 5-spoke alloy rim + hub cap)
  const tireGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.31, 18);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.325, 14);
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.34, 10);
  hubGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.33, 0.06, 0.46);
  const archGeo = new THREE.TorusGeometry(0.5, 0.065, 8, 14, Math.PI);
  archGeo.rotateY(Math.PI / 2);

  for (const wx of [-0.96, 0.96]) {
    for (const wz of [-1.42, 1.48]) {
      const tire = new THREE.Mesh(tireGeo, rubberMat);
      tire.position.set(wx, 0.45, wz);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, alloyMat);
      rim.position.set(wx, 0.45, wz);
      const hub = new THREE.Mesh(hubGeo, matteTrim);
      hub.position.set(wx, 0.45, wz);
      staticGroup.add(tire, rim, hub);
      for (let sp = 0; sp < 3; sp++) {
        const spoke = new THREE.Mesh(spokeGeo, chromeMat);
        spoke.position.set(wx, 0.45, wz);
        spoke.rotation.x = (sp * Math.PI) / 3;
        staticGroup.add(spoke);
      }
      const arch = new THREE.Mesh(archGeo, matteTrim);
      arch.position.set(wx + Math.sign(wx) * 0.07, 0.46, wz);
      staticGroup.add(arch);
    }
  }

  // Lightbar base housing (static)
  const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.06, 0.28), matteTrim);
  barBase.position.set(0, 1.96, 0.22);
  const barCenter = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.13, 0.24), whiteStrobeMat);
  barCenter.position.set(0, 2.04, 0.22);
  staticGroup.add(barBase, barCenter);

  // Merge all static meshes by material (keeps Draw Calls ultra-low!)
  const mergedStatic = mergeGroupByMaterial(staticGroup, { disposeSources: true });
  group.add(mergedStatic);

  // Dynamic pulsing aerodynamic LED lightbar modules + additive glow halos
  const barRed = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.13, 0.24), redLightMat);
  barRed.position.set(-0.4, 2.04, 0.22);
  const barBlue = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.13, 0.24), blueLightMat);
  barBlue.position.set(0.4, 2.04, 0.22);
  const glowTex = getSharedGlowTexture();
  const redGlow = createGlowSprite(glowTex, '#ef4444', 1.45, 0.65);
  redGlow.position.set(-0.42, 2.08, 0.22);
  const blueGlow = createGlowSprite(glowTex, '#3b82f6', 1.45, 0.65);
  blueGlow.position.set(0.42, 2.08, 0.22);
  group.add(barRed, barBlue, redGlow, blueGlow);

  return {
    group,
    update(elapsed: number) {
      const cyc = (elapsed * 4.2) % 1;
      const redOn = cyc < 0.16 || (cyc > 0.24 && cyc < 0.4);
      const blueOn = (cyc > 0.5 && cyc < 0.66) || (cyc > 0.74 && cyc < 0.9);
      redLightMat.emissiveIntensity = redOn ? 3.2 : 0.25;
      blueLightMat.emissiveIntensity = blueOn ? 3.2 : 0.25;
      (redGlow.material as THREE.SpriteMaterial).opacity = redOn ? 0.72 : 0.06;
      (blueGlow.material as THREE.SpriteMaterial).opacity = blueOn ? 0.72 : 0.06;
    },
    dispose() {
      disposeThreeGroup(group);
      doorDecalTex.dispose();
      plateTex.dispose();
    },
  };
}
