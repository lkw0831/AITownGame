import * as THREE from 'three';
import { DIORAMA_ZOMBIE_PARK } from '@aitown/shared';
import { SIDEWALK_Y } from './dioramaInfrastructure';
import { disposeThreeGroup, mergeGroupByMaterial } from './dioramaPalette';

export type ZombieArchetype = 'ghoul' | 'bronze' | 'priest' | 'general' | 'boss';

export interface ZombieSanctuaryHandle {
  group: THREE.Group;
  gateDoorGroup: THREE.Group;
  gateCrackMat: THREE.MeshStandardMaterial;
  lanternL: THREE.Group;
  lanternR: THREE.Group;
  ghostLightL: THREE.PointLight;
  ghostLightR: THREE.PointLight;
  towerSpot: THREE.PointLight;
  altarGlowMat: THREE.MeshStandardMaterial;
  miasmaPlanes: THREE.Mesh[];
  /** Update swaying lanterns, flickering ghost lights, drifting green miasma & gate shake. */
  update: (elapsed: number, dt: number, opts: { tense: boolean; gateShake: number; gateHpRatio: number; nightFactor: number; camDist: number }) => void;
  dispose: () => void;
}

export interface AncientZombieRig {
  archetype: ZombieArchetype;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  jawPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  skullMesh: THREE.Mesh;
  maskMesh: THREE.Group | null;
  eyeMat: THREE.MeshStandardMaterial;
  hitMats: THREE.MeshStandardMaterial[];
  baseEmissiveColors: number[];
  /** Head center local Y for accurate headshot raycast & floating damage popups. */
  headHeight: number;
  bodyRadius: number;
  scale: number;
  /** Immediately frees per-zombie merged geometries & materials when recycled mid-match. */
  dispose: () => void;
}

export interface ZombieSharedResources {
  textures: THREE.Texture[];
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  createRig: (archetype: ZombieArchetype, seed: number) => AncientZombieRig;
  dispose: () => void;
}

// =============================================================================
// 1. HORROR & WEATHERED CANVAS TEXTURES
// =============================================================================

function makeRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };
}

function createScorchedSoilTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const rand = makeRand(9101);

  ctx.fillStyle = '#24231f';
  ctx.fillRect(0, 0, 512, 512);

  // Grimy ash & moss patches
  for (let i = 0; i < 240; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 10 + rand() * 38;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const tint = rand();
    if (tint < 0.35) {
      g.addColorStop(0, 'rgba(42, 56, 36, 0.35)');
    } else if (tint < 0.7) {
      g.addColorStop(0, 'rgba(18, 16, 14, 0.48)');
    } else {
      g.addColorStop(0, 'rgba(58, 45, 36, 0.30)');
    }
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Jagged dry graveyard cracks
  ctx.strokeStyle = 'rgba(8, 8, 7, 0.72)';
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 42; i++) {
    let x = rand() * 512;
    let y = rand() * 512;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      x += (rand() - 0.5) * 62;
      y += (rand() - 0.5) * 62;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Scattered pebbles / bone dust specks
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = rand() > 0.7 ? 'rgba(135,130,115,0.28)' : 'rgba(12,11,10,0.45)';
    ctx.fillRect(rand() * 512, rand() * 512, 2 + rand() * 3, 2 + rand() * 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWeatheredStoneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const rand = makeRand(4419);

  ctx.fillStyle = '#4e504a';
  ctx.fillRect(0, 0, 256, 256);

  // Masonry stone blocks
  for (let row = 0; row < 8; row++) {
    const y = row * 32;
    const off = (row % 2) * 32;
    for (let col = -1; col < 5; col++) {
      const x = col * 64 + off;
      const v = 58 + Math.floor(rand() * 28);
      ctx.fillStyle = `rgb(${v}, ${v + 2}, ${v - 4})`;
      ctx.fillRect(x + 2, y + 2, 60, 28);
    }
  }
  // Creepy moss & water streaks dripping down
  for (let i = 0; i < 36; i++) {
    const x = rand() * 256;
    const y = rand() * 220;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(34, 52, 28, 0.42)' : 'rgba(18, 16, 15, 0.45)';
    ctx.fillRect(x, y, 4 + rand() * 8, 18 + rand() * 54);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGatePlaqueTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  const rand = makeRand(7331);

  // Rotten charred timber backing
  const grad = ctx.createLinearGradient(0, 0, 0, 192);
  grad.addColorStop(0, '#211814');
  grad.addColorStop(0.5, '#17110e');
  grad.addColorStop(1, '#261a14');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 640, 192);

  // Wood grain & cracks
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.4)' : 'rgba(70,52,38,0.18)';
    ctx.fillRect(0, rand() * 192, 640, 1 + rand() * 3);
  }

  // Corroded bronze border
  ctx.strokeStyle = '#5c4b32';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 620, 172);
  ctx.strokeStyle = '#2d4a3a';
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, 600, 152);

  // Eerie dripping blood-crimson / pale bone title
  ctx.shadowColor = '#7f1d1d';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#d93829';
  ctx.font = '900 72px "STKaiti", "KaiTi", "Noto Serif SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('远 古 丧 尸 园', 320, 82);

  // Drip streaks beneath letters
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(153, 27, 27, 0.72)';
  for (const dx of [145, 228, 326, 412, 495]) {
    ctx.fillRect(dx, 114, 3.5, 16 + rand() * 30);
  }

  // Subtitle warning
  ctx.fillStyle = '#9ca88f';
  ctx.font = '700 24px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('— 古蜀禁区 · 内有古尸三十 · 严禁翻越 —', 320, 146);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createHazardSignTexture(title: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  const rand = makeRand(8123);

  ctx.fillStyle = '#b48a20';
  ctx.fillRect(0, 0, 320, 160);
  // Diagonal dark warning stripes on top & bottom
  ctx.fillStyle = '#18181b';
  for (let x = -40; x < 360; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 14, 0);
    ctx.lineTo(x + 2, 22);
    ctx.lineTo(x - 12, 22);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x, 138);
    ctx.lineTo(x + 14, 138);
    ctx.lineTo(x + 2, 160);
    ctx.lineTo(x - 12, 160);
    ctx.fill();
  }
  ctx.fillStyle = '#1f1c18';
  ctx.fillRect(10, 26, 300, 108);

  // Rust & grime blotches
  for (let i = 0; i < 45; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(92, 44, 18, 0.32)' : 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.arc(rand() * 320, rand() * 160, 4 + rand() * 14, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#f59e0b';
  ctx.font = '900 34px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 160, 66);

  ctx.fillStyle = '#e5d5b5';
  ctx.font = '700 20px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(sub, 160, 108);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createHorrorSkullTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const rand = makeRand(6661);

  // Ashen desiccated corpse skin
  ctx.fillStyle = '#8b9182';
  ctx.fillRect(0, 0, 256, 256);

  // Rotting mottled bruising & parchment cracks
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(42, 48, 36, 0.34)' : 'rgba(65, 32, 28, 0.25)';
    ctx.beginPath();
    ctx.arc(rand() * 256, rand() * 256, 6 + rand() * 18, 0, Math.PI * 2);
    ctx.fill();
  }

  // Deep pitch-black hollow orbital eye sockets (centered on front UV x≈128)
  const drawSocket = (cx: number, cy: number) => {
    const g = ctx.createRadialGradient(cx, cy, 3, cx, cy, 22);
    g.addColorStop(0, '#020202');
    g.addColorStop(0.65, '#0c0b0b');
    g.addColorStop(1, 'rgba(35, 30, 26, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 20, 16, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  drawSocket(98, 106);
  drawSocket(158, 106);

  // Hollow skeletal nasal cavity
  ctx.fillStyle = '#110e0d';
  ctx.beginPath();
  ctx.moveTo(128, 122);
  ctx.lineTo(118, 145);
  ctx.lineTo(125, 142);
  ctx.lineTo(128, 148);
  ctx.lineTo(131, 142);
  ctx.lineTo(138, 145);
  ctx.closePath();
  ctx.fill();

  // Sunken gaunt cheek hollows
  ctx.fillStyle = 'rgba(20, 18, 16, 0.55)';
  ctx.beginPath();
  ctx.ellipse(76, 152, 14, 24, 0.25, 0, Math.PI * 2);
  ctx.ellipse(180, 152, 14, 24, -0.25, 0, Math.PI * 2);
  ctx.fill();

  // Wide terrifying grinning jaw with exposed dark gums & jagged yellow-grey teeth
  ctx.fillStyle = '#190909';
  ctx.beginPath();
  ctx.roundRect(86, 162, 84, 34, 8);
  ctx.fill();
  for (let i = 0; i < 8; i++) {
    const tx = 92 + i * 10;
    ctx.fillStyle = i % 3 === 0 ? '#a89f78' : '#c7bfa0';
    ctx.fillRect(tx, 164, 6.5, 12 + (i % 2) * 3);
    ctx.fillRect(tx + 1, 181, 6, 11 + ((i + 1) % 2) * 3);
  }
  // Dried dark crimson ichor streaks under jaw & eye
  ctx.fillStyle = 'rgba(110, 18, 18, 0.65)';
  ctx.fillRect(96, 120, 4, 32);
  ctx.fillRect(102, 196, 5, 28);
  ctx.fillRect(148, 195, 4, 24);

  // Forehead bone fracture lines
  ctx.strokeStyle = 'rgba(18, 16, 14, 0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(112, 42);
  ctx.lineTo(124, 72);
  ctx.lineTo(118, 92);
  ctx.moveTo(124, 72);
  ctx.lineTo(140, 84);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBronzeMaskTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const rand = makeRand(5512);

  // Oxidized ancient Sanxingdui verdigris bronze
  ctx.fillStyle = '#3b5d50';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(84, 134, 112, 0.35)' : 'rgba(56, 40, 24, 0.42)';
    ctx.beginPath();
    ctx.arc(rand() * 256, rand() * 256, 5 + rand() * 18, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fierce ancient bronze brow ridges & taotie spirals
  ctx.strokeStyle = '#182721';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(34, 86);
  ctx.quadraticCurveTo(84, 56, 124, 92);
  ctx.moveTo(222, 86);
  ctx.quadraticCurveTo(172, 56, 132, 92);
  ctx.stroke();

  // Sharp wide bronze grin slit
  ctx.fillStyle = '#0d1411';
  ctx.fillRect(52, 174, 152, 16);
  ctx.strokeStyle = '#8cb59f';
  ctx.lineWidth = 3;
  ctx.strokeRect(50, 172, 156, 20);

  // Ancient crimson cinnabar war paint stripe down nose
  ctx.fillStyle = 'rgba(148, 30, 22, 0.62)';
  ctx.fillRect(120, 44, 16, 112);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBurialShroudTexture(baseHex: string, accentHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const rand = makeRand(baseHex.charCodeAt(1) * 97 + accentHex.charCodeAt(2) * 31);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  // Coarse ancient hemp weave & grime
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let y = 0; y < 256; y += 6) ctx.fillRect(0, y, 256, 1.5);
  for (let x = 0; x < 256; x += 8) ctx.fillRect(x, 0, 1.2, 256);

  // Exposed skeletal rib hints + rotting blood/mud patches
  for (let i = 0; i < 42; i++) {
    ctx.fillStyle = rand() > 0.35 ? 'rgba(20, 18, 16, 0.38)' : accentHex;
    ctx.beginPath();
    ctx.ellipse(rand() * 256, rand() * 256, 8 + rand() * 24, 5 + rand() * 14, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTalismanTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c8a84b';
  ctx.fillRect(0, 0, 64, 192);
  ctx.fillStyle = 'rgba(42, 30, 18, 0.35)';
  ctx.fillRect(0, 0, 64, 18);
  ctx.fillRect(0, 168, 64, 24);
  ctx.strokeStyle = '#991b1b';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 8, 52, 176);
  // Distressed blood-ink talisman seal strokes
  ctx.strokeStyle = '#8f1616';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(32, 22);
  ctx.lineTo(32, 162);
  for (const y of [40, 66, 94, 124, 146]) {
    ctx.moveTo(14, y);
    ctx.lineTo(50, y + (y % 4 === 0 ? 6 : -6));
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(32, 80, 14, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMiasmaTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 192;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(96, 96, 8, 96, 96, 92);
  g.addColorStop(0, 'rgba(116, 204, 88, 0.42)');
  g.addColorStop(0.5, 'rgba(58, 118, 62, 0.22)');
  g.addColorStop(1, 'rgba(18, 32, 20, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 192, 192);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =============================================================================
// 2. ZOMBIE SANCTUARY ARCHITECTURE (ENCLOSURE, DECAYING GATE, WATCHTOWER, TOMBS)
// =============================================================================

export function buildZombieSanctuaryMesh(): ZombieSanctuaryHandle {
  const root = new THREE.Group();
  root.name = 'ZombieSanctuaryEnclosure';
  const staticRaw = new THREE.Group();

  const ownedMats: THREE.Material[] = [];
  const ownedTex: THREE.Texture[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTex.push(t);
    return t;
  };

  const soilTex = trackTex(createScorchedSoilTexture());
  const stoneTex = trackTex(createWeatheredStoneTexture());
  const plaqueTex = trackTex(createGatePlaqueTexture());
  const warnTex = trackTex(createHazardSignTexture('⚠ 远古禁区', '内有古尸 · 严禁翻越'));
  const towerSignTex = trackTex(createHazardSignTexture('守园瞭望台', '按 E 登台死守尸潮'));
  const miasmaTex = trackTex(createMiasmaTexture());

  const matSoil = trackMat(new THREE.MeshStandardMaterial({ map: soilTex, roughness: 0.96, metalness: 0.04 }));
  const matStone = trackMat(new THREE.MeshStandardMaterial({ map: stoneTex, color: '#6b6f66', roughness: 0.92 }));
  const matStoneDark = trackMat(new THREE.MeshStandardMaterial({ map: stoneTex, color: '#3b3e3a', roughness: 0.94 }));
  const matRustIron = trackMat(new THREE.MeshStandardMaterial({ color: '#3b2c25', roughness: 0.72, metalness: 0.62 }));
  const matDarkIron = trackMat(new THREE.MeshStandardMaterial({ color: '#1f2224', roughness: 0.56, metalness: 0.78 }));
  const matBarbed = trackMat(new THREE.MeshStandardMaterial({ color: '#5c4b42', roughness: 0.5, metalness: 0.8 }));
  const matDeadWood = trackMat(new THREE.MeshStandardMaterial({ color: '#2b241f', roughness: 0.95 }));
  const matTimber = trackMat(new THREE.MeshStandardMaterial({ color: '#59422e', roughness: 0.88 }));
  const matSandbag = trackMat(new THREE.MeshStandardMaterial({ color: '#7a705a', roughness: 0.92 }));
  const matVine = trackMat(new THREE.MeshStandardMaterial({ color: '#283622', roughness: 0.92 }));
  const matTatteredCloth = trackMat(new THREE.MeshStandardMaterial({ color: '#631d19', roughness: 0.92, side: THREE.DoubleSide }));
  const matBronze = trackMat(new THREE.MeshStandardMaterial({ color: '#3d5e50', roughness: 0.52, metalness: 0.55 }));
  const matPlaque = trackMat(new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.78 }));
  const matWarn = trackMat(new THREE.MeshStandardMaterial({ map: warnTex, roughness: 0.75 }));
  const matTowerSign = trackMat(new THREE.MeshStandardMaterial({ map: towerSignTex, roughness: 0.72 }));
  const altarGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#4ade80',
      emissive: '#34d399',
      emissiveIntensity: 1.35,
      roughness: 0.3,
    }),
  );
  const gateCrackMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#451a16',
      emissive: '#dc2626',
      emissiveIntensity: 0.15,
      roughness: 0.6,
      metalness: 0.5,
    }),
  );
  const lanternGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#bbf7d0',
      emissive: '#4ade80',
      emissiveIntensity: 2.1,
      roughness: 0.25,
    }),
  );

  const GY = SIDEWALK_Y;
  const { minX, maxX, minZ, maxZ, cx, cz, w, d, gateX, gateZ, towerX, towerZ } = DIORAMA_ZOMBIE_PARK;
  const gateHalfW = 3.3;

  const addBox = (
    bw: number,
    bh: number,
    bd: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotY = 0,
    rotZ = 0,
    rotX = 0,
    target: THREE.Group = staticRaw,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
    m.position.set(x, y, z);
    if (rotY) m.rotation.y = rotY;
    if (rotZ) m.rotation.z = rotZ;
    if (rotX) m.rotation.x = rotX;
    m.castShadow = true;
    m.receiveShadow = true;
    target.add(m);
    return m;
  };

  // --- A. Scorched Graveyard Ground Slab ---
  const pitFloor = new THREE.Mesh(new THREE.BoxGeometry(w - 0.4, 0.12, d - 0.4), matSoil);
  pitFloor.position.set(cx, GY + 0.04, cz);
  pitFloor.receiveShadow = true;
  staticRaw.add(pitFloor);

  // --- B. Double Containment Perimeter (Crumbling Stone Base + 4.1m Rusted Iron Fence + Inward Barbed Overhang) ---
  const buildFenceSegment = (x0: number, z0: number, x1: number, z1: number, inwardSignX: number, inwardSignZ: number) => {
    const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;

    // 1.15m crumbling stone dwarf wall + jagged coping stone
    addBox(alongX ? len : 0.56, 1.15, alongX ? 0.56 : len, mx, GY + 0.58, mz, matStone);
    addBox(alongX ? len + 0.1 : 0.72, 0.18, alongX ? 0.72 : len + 0.1, mx, GY + 1.2, mz, matStoneDark);

    // Horizontal iron rails at y=1.45, 2.75, 3.85
    for (const ry of [1.45, 2.75, 3.85]) {
      addBox(alongX ? len : 0.1, 0.09, alongX ? 0.1 : len, mx, GY + ry, mz, matRustIron);
    }

    // Vertical spear pickets every 0.75m
    const count = Math.max(2, Math.floor(len / 0.75));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      const tilt = ((i * 19) % 5 === 0) ? 0.035 : 0;
      addBox(0.065, 2.85, 0.065, px, GY + 2.65, pz, matRustIron, 0, tilt);
      // Spear tip
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.24, 4), matDarkIron);
      tip.position.set(px, GY + 4.18, pz);
      staticRaw.add(tip);
    }

    // Heavy stone-and-iron support piers + inward angled barbed-wire security brackets every 5m
    const pierCount = Math.max(1, Math.round(len / 5.2));
    for (let i = 0; i <= pierCount; i++) {
      const t = i / pierCount;
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      addBox(0.46, 4.15, 0.46, px, GY + 2.08, pz, matStoneDark);
      // Inward security overhang arm (angled 40deg inward so nothing climbs out)
      const armX = px + inwardSignX * 0.38;
      const armZ = pz + inwardSignZ * 0.38;
      addBox(
        alongX ? 0.08 : 0.86,
        0.08,
        alongX ? 0.86 : 0.08,
        armX,
        GY + 4.22,
        armZ,
        matDarkIron,
        0,
        alongX ? 0 : -inwardSignX * 0.58,
        alongX ? inwardSignZ * 0.58 : 0,
      );
    }

    // Dual strands of barbed wire along inward overhang
    for (const off of [0.35, 0.65]) {
      addBox(
        alongX ? len : 0.04,
        0.04,
        alongX ? 0.04 : len,
        mx + inwardSignX * off,
        GY + 4.18 + off * 0.35,
        mz + inwardSignZ * off,
        matBarbed,
      );
    }
  };

  // North, West, East full fences
  buildFenceSegment(minX, minZ, maxX, minZ, 0, 1);
  buildFenceSegment(minX, minZ, minX, maxZ, 1, 0);
  buildFenceSegment(maxX, minZ, maxX, maxZ, -1, 0);
  // South fence left & right of decaying archway gate
  buildFenceSegment(minX, maxZ, gateX - gateHalfW, maxZ, 0, -1);
  buildFenceSegment(gateX + gateHalfW, maxZ, maxX, maxZ, 0, -1);

  // Weathered Warning Signs mounted on South & West fences
  addBox(2.2, 1.1, 0.08, gateX - 7.8, GY + 2.35, maxZ + 0.16, matWarn, 0, -0.05);
  addBox(2.2, 1.1, 0.08, gateX + 7.2, GY + 2.35, maxZ + 0.16, matWarn, 0, 0.04);
  addBox(0.08, 1.1, 2.2, minX - 0.16, GY + 2.35, cz, matWarn, 0, 0, 0.04);

  // --- C. Terrifying Decaying South Archway Gate (Paifang + Chained Rusted Double Doors + Ghost Lanterns) ---
  for (const side of [-1, 1]) {
    const px = gateX + side * (gateHalfW + 0.55);
    // Stepped ancient stone plinth & weathered column
    addBox(1.55, 0.85, 1.55, px, GY + 0.42, gateZ, matStoneDark);
    addBox(1.12, 5.2, 1.12, px, GY + 3.0, gateZ, matStone, 0, side * -0.022);
    // Cracked protruding stone beast-cap capital
    addBox(1.55, 0.55, 1.55, px, GY + 5.72, gateZ, matStoneDark, 0, side * 0.03);
    // Hanging withered vines creeping up each pillar
    for (let v = 0; v < 4; v++) {
      const ang = (v / 4) * Math.PI * 2 + side * 0.5;
      const vineH = 2.4 + (v % 3) * 1.1;
      const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, vineH, 5), matVine);
      vine.position.set(px + Math.cos(ang) * 0.58, GY + 5.3 - vineH / 2, gateZ + Math.sin(ang) * 0.58);
      vine.rotation.z = (v % 2 === 0 ? 1 : -1) * 0.08;
      staticRaw.add(vine);
    }
  }
  // Crooked massive stone lintel + broken ancient roof eaves
  addBox(9.2, 0.78, 1.35, gateX, GY + 5.82, gateZ, matStoneDark, 0, -0.024);
  addBox(10.1, 0.34, 2.15, gateX, GY + 6.32, gateZ, matStone, 0, -0.024);
  addBox(6.4, 0.52, 1.4, gateX - 0.4, GY + 6.68, gateZ, matStoneDark, 0, -0.032);
  // Tilted distressed plaque ("远古丧尸园 · 禁区")
  addBox(5.2, 1.48, 0.18, gateX, GY + 5.05, gateZ + 0.68, matPlaque, 0, -0.042);

  // Tattered dark crimson funerary banners dangling from the lintel
  for (const bx of [-3.4, -2.5, 2.6, 3.5]) {
    addBox(0.32, 1.65 + Math.abs(bx) * 0.12, 0.04, gateX + bx, GY + 4.85, gateZ + 0.55, matTatteredCloth, 0, bx * 0.03);
  }

  // Dynamic Heavy Rusted Iron Double Gate (built at local origin before batching so position isn't doubled!)
  const gateDoorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    const leafW = gateHalfW - 0.08;
    const lx = side * (leafW / 2 + 0.04);
    // Top/mid/bottom rusted iron frame
    addBox(leafW, 0.14, 0.14, lx, 3.82, 0, matDarkIron, 0, 0, 0, gateDoorGroup);
    addBox(leafW, 0.16, 0.14, lx, 2.05, 0, matDarkIron, 0, 0, 0, gateDoorGroup);
    addBox(leafW, 0.85, 0.16, lx, 0.44, 0, matRustIron, 0, 0, 0, gateDoorGroup);
    // Vertical thick iron bars
    for (let i = 0; i <= 7; i++) {
      const bx = side * (0.14 + (i / 7) * (leafW - 0.24));
      addBox(0.08, 3.85, 0.08, bx, 1.98, 0, matRustIron, 0, 0, 0, gateDoorGroup);
      const spear = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 4), matDarkIron);
      spear.position.set(bx, 4.06, 0);
      gateDoorGroup.add(spear);
    }
    // Glowing crimson fracture seam plates (intensify as gate takes damage!)
    addBox(leafW * 0.9, 0.09, 0.18, lx, 1.4, 0, gateCrackMat, 0, side * 0.24, 0, gateDoorGroup);
  }
  // Heavy crossed locking chains & padlock sealing the double gate shut
  addBox(2.2, 0.12, 0.18, 0, 2.05, 0.12, matBarbed, 0, 0.16, 0, gateDoorGroup);
  addBox(2.2, 0.12, 0.18, 0, 2.05, 0.12, matBarbed, 0, -0.16, 0, gateDoorGroup);
  addBox(0.32, 0.42, 0.22, 0, 1.88, 0.18, matDarkIron, 0, 0, 0, gateDoorGroup);
  // Batch 44 gate bars/spears/chains down to ~4 draw calls while keeping gateDoorGroup shakeable!
  const gateDoorRaw = gateDoorGroup;
  const gateDoorBatched = mergeGroupByMaterial(gateDoorRaw);
  gateDoorBatched.position.set(gateX, GY, gateZ);
  root.add(gateDoorBatched);

  // Twin Swaying Ghost-Fire Lanterns on Gate Pillars (batched to 2 draw calls each!)
  const buildGhostLantern = (x: number, y: number, z: number): { grp: THREE.Group; light: THREE.PointLight } => {
    const raw = new THREE.Group();
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.95), matDarkIron);
    arm.position.set(0, 0, 0.4);
    raw.add(arm);
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 5), matDarkIron);
    chain.position.set(0, -0.25, 0.82);
    raw.add(chain);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.22, 6), matDarkIron);
    cap.position.set(0, -0.52, 0.82);
    raw.add(cap);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.48, 6), lanternGlassMat);
    core.position.set(0, -0.82, 0.82);
    raw.add(core);
    const grp = mergeGroupByMaterial(raw);
    grp.position.set(x, y, z);
    const light = new THREE.PointLight('#4ade80', 0, 14, 1.7);
    light.position.set(0, -0.85, 0.95);
    light.visible = false;
    grp.add(light);
    root.add(grp);
    return { grp, light };
  };
  const { grp: lanternL, light: ghostLightL } = buildGhostLantern(gateX - gateHalfW - 0.55, GY + 4.75, gateZ + 0.5);
  const { grp: lanternR, light: ghostLightR } = buildGhostLantern(gateX + gateHalfW + 0.55, GY + 4.75, gateZ + 0.5);

  // --- D. Wooden Guard Watchtower (West Plaza Mid-Edge Outside Fence: towerX=6.3, towerZ=-73, facing East across the entire pit!) ---
  // Open-top sandbagged parapet deck so remote view and first-person deck view share 100% identical geometry with zero post occlusion.
  const deckY = GY + 4.8;
  const tw = 2.4;
  const td = 2.8;
  const postTopH = 5.88; // Stops cleanly at waist-high parapet railing (deckY + 1.08)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBox(0.22, postTopH, 0.22, towerX + sx * (tw / 2 - 0.12), GY + postTopH / 2, towerZ + sz * (td / 2 - 0.12), matTimber);
    }
  }
  // Two-tier structural cross braces on stilts
  for (const braceY of [1.25, 3.45]) {
    for (const sz of [-1, 1]) {
      addBox(tw * 1.12, 0.12, 0.1, towerX, GY + braceY, towerZ + sz * (td / 2 - 0.12), matTimber, 0, 0.68);
      addBox(tw * 1.12, 0.12, 0.1, towerX, GY + braceY, towerZ + sz * (td / 2 - 0.12), matTimber, 0, -0.68);
    }
    for (const sx of [-1, 1]) {
      addBox(0.1, 0.12, td * 1.12, towerX + sx * (tw / 2 - 0.12), GY + braceY, towerZ, matTimber, 0, 0, 0.68);
      addBox(0.1, 0.12, td * 1.12, towerX + sx * (tw / 2 - 0.12), GY + braceY, towerZ, matTimber, 0, 0, -0.68);
    }
  }
  // Wooden platform deck + waist-high timber parapet railing on all 4 sides
  addBox(tw + 0.44, 0.24, td + 0.44, towerX, deckY, towerZ, matTimber);
  addBox(tw + 0.24, 0.12, 0.14, towerX, deckY + 1.05, towerZ - td / 2, matTimber);
  addBox(tw + 0.24, 0.12, 0.14, towerX, deckY + 1.05, towerZ + td / 2, matTimber);
  addBox(0.14, 0.12, td + 0.24, towerX - tw / 2, deckY + 1.05, towerZ, matTimber);
  addBox(0.14, 0.12, td + 0.24, towerX + tw / 2, deckY + 1.05, towerZ, matTimber);
  // Sandbag battlements along East (facing full pit) & South (covering South Gate) firing edges
  for (let i = -2; i <= 2; i++) {
    addBox(0.36, 0.3, 0.56, towerX + tw / 2 - 0.16, deckY + 0.26, towerZ + i * 0.52, matSandbag, (i % 2) * 0.08);
    addBox(0.34, 0.28, 0.52, towerX + tw / 2 - 0.16, deckY + 0.54, towerZ + i * 0.5, matSandbag, -(i % 2) * 0.06);
  }
  for (let i = -1; i <= 1; i++) {
    addBox(0.56, 0.3, 0.36, towerX + i * 0.62, deckY + 0.26, towerZ + td / 2 - 0.16, matSandbag, (i % 2) * 0.06);
    addBox(0.52, 0.28, 0.34, towerX + i * 0.6, deckY + 0.54, towerZ + td / 2 - 0.16, matSandbag, -(i % 2) * 0.05);
  }
  // Wooden ladder on West face climbing cleanly from the open paved plaza to deckY
  for (const lz of [-0.36, 0.36]) {
    addBox(0.08, 4.9, 0.08, towerX - tw / 2 - 0.18, GY + 2.45, towerZ + lz, matTimber);
  }
  for (let ry = 0.5; ry <= 4.6; ry += 0.48) {
    addBox(0.07, 0.06, 0.76, towerX - tw / 2 - 0.18, GY + ry, towerZ, matTimber);
  }
  // Watchtower sign board (West face) & NW parapet searchlight pointing East-Southeast across the pit
  addBox(0.08, 0.96, 2.2, towerX - tw / 2 - 0.22, GY + 4.1, towerZ, matTowerSign);
  const lampHead = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.34, 8), matDarkIron);
  lampHead.position.set(towerX - 0.85, deckY + 1.25, towerZ - 1.15);
  lampHead.rotation.set(0.35, 0, -1.05);
  staticRaw.add(lampHead);
  const towerSpot = new THREE.PointLight('#fb923c', 0, 38, 1.2);
  towerSpot.position.set(towerX + 1.8, deckY + 1.65, towerZ - 0.35);
  towerSpot.visible = false;
  root.add(towerSpot);

  // 2 Overhead Rusted-Iron Security Floodlight Poles (North-Center & East-Center) so night defense stays spooky yet crisp & readable!
  const floodBulbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#fef3c7',
      emissive: '#fbbf24',
      emissiveIntensity: 1.2,
      roughness: 0.25,
    }),
  );
  const buildPitFloodPole = (px: number, pz: number, aimX: number, aimZ: number, color: string): THREE.PointLight => {
    addBox(0.14, 6.2, 0.14, px, GY + 3.1, pz, matDarkIron);
    const dx = aimX - px;
    const dz = aimZ - pz;
    const len = Math.max(0.1, Math.hypot(dx, dz));
    const nx = dx / len;
    const nz = dz / len;
    addBox(0.1, 0.1, 1.1, px + nx * 0.45, GY + 6.1, pz + nz * 0.45, matRustIron, Math.atan2(nx, nz));
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 0.42), matDarkIron);
    hood.position.set(px + nx * 0.95, GY + 6.08, pz + nz * 0.95);
    hood.rotation.y = Math.atan2(nx, nz);
    staticRaw.add(hood);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.12, 0.32), floodBulbMat);
    bulb.position.set(px + nx * 0.95, GY + 5.92, pz + nz * 0.95);
    bulb.rotation.y = Math.atan2(nx, nz);
    staticRaw.add(bulb);
    const pl = new THREE.PointLight(color, 0, 36, 1.2);
    pl.position.set(px + nx * 2.2, GY + 5.7, pz + nz * 2.2);
    pl.visible = false;
    root.add(pl);
    return pl;
  };
  const pitFloodN = buildPitFloodPole(cx + 1.5, minZ + 0.75, cx + 1.5, cz, '#fdba74');
  const pitFloodE = buildPitFloodPole(maxX - 0.75, cz + 3.2, gateX, gateZ - 2.0, '#fef08a');

  // --- E. Graveyard Interior: Ancient Sacrificial Altar, Cracked Sarcophagus, Dead Trees & Tombstones ---
  const altarX = cx;
  const altarZ = cz - 1.2;
  addBox(6.2, 0.42, 4.6, altarX, GY + 0.21, altarZ, matStoneDark);
  addBox(4.8, 0.36, 3.4, altarX, GY + 0.58, altarZ, matStone);
  // Heavy stone sarcophagus with crooked ajar lid leaking eerie emerald light!
  addBox(2.8, 0.85, 1.45, altarX, GY + 1.15, altarZ, matStoneDark);
  addBox(2.55, 0.16, 1.15, altarX, GY + 1.56, altarZ, altarGlowMat);
  addBox(2.95, 0.24, 1.58, altarX + 0.22, GY + 1.68, altarZ + 0.32, matStone, 0.18, 0.05);
  // 4 Ancient Bronze Ritual Braziers around the altar
  for (const [bx, bz] of [[-2.6, -1.8], [2.6, -1.8], [-2.6, 1.8], [2.6, 1.8]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.14, 0.9, 6), matBronze);
    leg.position.set(altarX + bx, GY + 0.65, altarZ + bz);
    staticRaw.add(leg);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.22, 0.3, 6), matBronze);
    bowl.position.set(altarX + bx, GY + 1.15, altarZ + bz);
    staticRaw.add(bowl);
    const ember = new THREE.Mesh(new THREE.DodecahedronGeometry(0.2, 0), altarGlowMat);
    ember.position.set(altarX + bx, GY + 1.32, altarZ + bz);
    staticRaw.add(ember);
  }

  // 4 Twisted Leafless Dead Graveyard Trees
  const buildDeadTree = (tx: number, tz: number, h: number, seed: number) => {
    const r = makeRand(seed);
    // Gnarled crooked trunk in 3 angled segments
    let px = tx;
    let py = GY;
    let pz = tz;
    for (let s = 0; s < 3; s++) {
      const segH = h * (s === 0 ? 0.42 : 0.32);
      const radB = 0.36 - s * 0.09;
      const radT = 0.26 - s * 0.08;
      const tiltX = (r() - 0.5) * 0.38;
      const tiltZ = (r() - 0.5) * 0.38;
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(radT, radB, segH, 6), matDeadWood);
      seg.position.set(px + tiltX * segH * 0.5, py + segH * 0.5, pz + tiltZ * segH * 0.5);
      seg.rotation.set(tiltZ, 0, -tiltX);
      seg.castShadow = true;
      staticRaw.add(seg);
      px += tiltX * segH;
      py += segH * 0.94;
      pz += tiltZ * segH;
    }
    // 5 claw-like skeletal dead branches radiating outward
    for (let b = 0; b < 5; b++) {
      const ang = (b / 5) * Math.PI * 2 + r() * 0.5;
      const bLen = 1.4 + r() * 1.4;
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.11, bLen, 5), matDeadWood);
      const pitch = 0.65 + r() * 0.45;
      br.position.set(
        px + Math.cos(ang) * Math.sin(pitch) * bLen * 0.5,
        py - 0.3 + Math.cos(pitch) * bLen * 0.5,
        pz + Math.sin(ang) * Math.sin(pitch) * bLen * 0.5,
      );
      br.rotation.set(Math.sin(ang) * pitch, 0, -Math.cos(ang) * pitch);
      br.castShadow = true;
      staticRaw.add(br);
    }
  };
  buildDeadTree(minX + 3.6, minZ + 3.2, 4.9, 101);
  buildDeadTree(maxX - 3.4, minZ + 3.4, 5.2, 202);
  buildDeadTree(minX + 3.2, maxZ - 4.2, 4.3, 303);
  buildDeadTree(maxX - 3.6, maxZ - 5.0, 4.5, 404);

  // Tilted ancient tombstones & crumbling stone ruins
  const tombCoords: Array<[number, number, number, number]> = [
    [13.5, -75.8, 0.25, 0.12],
    [15.8, -78.4, -0.3, -0.09],
    [18.2, -79.5, 0.1, 0.16],
    [28.5, -79.2, -0.2, 0.11],
    [31.4, -76.5, 0.35, -0.14],
    [14.2, -68.2, 0.15, -0.1],
    [30.8, -68.6, -0.25, 0.08],
    [20.2, -69.5, 0.4, -0.12],
  ];
  for (const [gx, gz, ry, rz] of tombCoords) {
    addBox(0.95, 0.24, 0.55, gx, GY + 0.14, gz, matStoneDark, ry);
    addBox(0.72, 1.32, 0.22, gx, GY + 0.82, gz, matStone, ry, rz);
  }
  // Low crumbling cover walls inside pit
  addBox(3.4, 1.05, 0.46, 15.2, GY + 0.55, -72.0, matStoneDark, 0.12);
  addBox(3.2, 0.95, 0.46, 31.2, GY + 0.5, -72.8, matStoneDark, -0.15);

  root.add(mergeGroupByMaterial(staticRaw));

  // --- F. Drifting Eerie Green Graveyard Miasma Mist Planes ---
  const miasmaMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: miasmaTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const miasmaGeo = new THREE.PlaneGeometry(7.2, 7.2);
  const miasmaPlanes: THREE.Mesh[] = [];
  const miasmaSeeds: Array<{ bx: number; bz: number; phase: number; speed: number; y: number }> = [
    { bx: 15, bz: -77, phase: 0.2, speed: 0.32, y: GY + 0.35 },
    { bx: 23, bz: -74, phase: 1.4, speed: 0.28, y: GY + 0.55 },
    { bx: 31, bz: -76, phase: 2.7, speed: 0.35, y: GY + 0.38 },
    { bx: 17, bz: -69, phase: 3.9, speed: 0.26, y: GY + 0.42 },
    { bx: 29, bz: -69, phase: 5.1, speed: 0.31, y: GY + 0.44 },
    { bx: 23, bz: -67, phase: 0.8, speed: 0.38, y: GY + 0.34 },
  ];
  for (const ms of miasmaSeeds) {
    const p = new THREE.Mesh(miasmaGeo, miasmaMat);
    p.rotation.x = -Math.PI / 2;
    p.position.set(ms.bx, ms.y, ms.bz);
    root.add(p);
    miasmaPlanes.push(p);
  }

  return {
    group: root,
    gateDoorGroup: gateDoorBatched,
    gateCrackMat,
    lanternL,
    lanternR,
    ghostLightL,
    ghostLightR,
    towerSpot,
    altarGlowMat,
    miasmaPlanes,
    update(elapsed, _dt, { tense, gateShake, gateHpRatio, nightFactor, camDist }) {
      const sway = Math.sin(elapsed * 1.9) * 0.09 + Math.sin(elapsed * 4.3) * 0.025;
      lanternL.rotation.z = sway;
      lanternR.rotation.z = -sway * 0.92;

      const flicker = 0.82 + Math.sin(elapsed * 11.3) * 0.12 + Math.sin(elapsed * 23.7) * 0.06;
      // Keep PointLights OFF in calm daytime / far overview; turn on crisp overhead pit floodlights in defense or close night view!
      const closeNight = !tense && nightFactor > 0.05 && camDist < 58;
      ghostLightL.visible = tense || closeNight;
      ghostLightR.visible = tense;
      towerSpot.visible = tense;
      pitFloodN.visible = tense || closeNight;
      pitFloodE.visible = tense || closeNight;
      const baseGlow = tense ? 9.5 : nightFactor * 5.6;
      ghostLightL.intensity = ghostLightL.visible ? baseGlow * flicker : 0;
      ghostLightR.intensity = ghostLightR.visible ? baseGlow * (1.7 - flicker * 0.7) : 0;
      lanternGlassMat.emissiveIntensity = (tense ? 2.8 : 1.4 + nightFactor * 1.4) * flicker;

      const floodLevel = tense ? 12 + nightFactor * 14 : closeNight ? nightFactor * 14 : 0;
      pitFloodN.intensity = floodLevel;
      pitFloodE.intensity = floodLevel * 0.92;
      floodBulbMat.emissiveIntensity = tense || nightFactor > 0.05 ? 2.6 : 0.35;

      // Color shifts eerie emerald → alarming crimson when gate HP is low in defense mode
      if (tense && gateHpRatio < 0.45) {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 9.5);
        ghostLightL.color.setRGB(0.95, 0.18 + pulse * 0.15, 0.14);
        ghostLightR.color.setRGB(0.95, 0.18 + pulse * 0.15, 0.14);
        towerSpot.color.set('#ef4444');
        towerSpot.intensity = 15 + pulse * 8;
      } else {
        ghostLightL.color.set('#4ade80');
        ghostLightR.color.set('#4ade80');
        towerSpot.color.set(tense ? '#fdba74' : '#fde68a');
        towerSpot.intensity = tense ? 14 + nightFactor * 8 : nightFactor * 4.2;
      }

      altarGlowMat.emissiveIntensity = (tense ? 1.8 : 1.1) + Math.sin(elapsed * 3.1) * 0.35;

      // Gate slam shake & crimson crack glow
      const dmgRatio = Math.max(0, 1 - gateHpRatio);
      gateCrackMat.emissiveIntensity = tense ? 0.25 + dmgRatio * 2.8 + gateShake * 3.0 : 0.1;
      if (gateShake > 0.005) {
        gateDoorBatched.position.set(
          gateX + (Math.sin(elapsed * 78) * 0.14) * gateShake,
          GY,
          gateZ + Math.cos(elapsed * 64) * 0.12 * gateShake,
        );
        gateDoorBatched.rotation.x = Math.sin(elapsed * 55) * 0.045 * gateShake;
      } else {
        gateDoorBatched.position.set(gateX, GY, gateZ);
        gateDoorBatched.rotation.x = 0;
      }

      // Drifting eerie graveyard miasma
      miasmaMat.opacity = tense ? 0.52 : 0.26 + nightFactor * 0.22;
      for (let i = 0; i < miasmaPlanes.length; i++) {
        const ms = miasmaSeeds[i];
        const m = miasmaPlanes[i];
        m.position.x = ms.bx + Math.sin(elapsed * ms.speed + ms.phase) * 1.8;
        m.position.z = ms.bz + Math.cos(elapsed * ms.speed * 0.8 + ms.phase) * 1.2;
        m.rotation.z = elapsed * 0.12 * (i % 2 === 0 ? 1 : -1) + ms.phase;
      }
    },
    dispose() {
      disposeThreeGroup(root, ownedMats, ownedTex, [miasmaGeo]);
    },
  };
}

// =============================================================================
// 3. TERRIFYING ANCIENT ZOMBIE RIGS (30 INSTANCES, SHARED GEOMETRIES, DETACHABLE MASKS)
// =============================================================================

export function createZombieSharedResources(): ZombieSharedResources {
  const textures: THREE.Texture[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const activeRigGeos = new Set<THREE.BufferGeometry>();
  const activeRigMats = new Set<THREE.Material>();

  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const skullTex = trackTex(createHorrorSkullTexture());
  const bronzeMaskTex = trackTex(createBronzeMaskTexture());
  const talismanTex = trackTex(createTalismanTexture());
  const shroudGhoulTex = trackTex(createBurialShroudTexture('#585447', 'rgba(94, 22, 18, 0.55)'));
  const shroudPriestTex = trackTex(createBurialShroudTexture('#19181e', 'rgba(132, 18, 18, 0.62)'));
  const armorBronzeTex = trackTex(createBurialShroudTexture('#324d43', 'rgba(72, 42, 22, 0.62)'));
  const armorGeneralTex = trackTex(createBurialShroudTexture('#261f1d', 'rgba(142, 28, 18, 0.58)'));

  // Shared anatomical sculpted horror geometries (upright skeletal silhouette + 3D skull, jaw, teeth, ribs, hair, armor)
  const craniumGeo = trackGeo(new THREE.SphereGeometry(0.175, 11, 10));
  craniumGeo.scale(0.88, 1.06, 1.04);
  const browGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.055, 0.11));
  const cheekGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.09, 0.11));
  const socketGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.036, 0.06, 8));
  socketGeo.rotateX(Math.PI / 2);
  const eyeGeo = trackGeo(new THREE.SphereGeometry(0.025, 6, 6));
  const noseHoleGeo = trackGeo(new THREE.ConeGeometry(0.028, 0.065, 3));
  const mandibleGeo = trackGeo(new THREE.BoxGeometry(0.165, 0.075, 0.145));
  const toothGeo = trackGeo(new THREE.ConeGeometry(0.013, 0.042, 4));
  const neckGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.068, 0.16, 7));
  const hairLockGeo = trackGeo(new THREE.ConeGeometry(0.036, 0.42, 5));
  hairLockGeo.rotateX(Math.PI);

  const upperChestGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.14, 0.36, 9));
  upperChestGeo.scale(1.14, 1.0, 0.68);
  const waistGeo = trackGeo(new THREE.CylinderGeometry(0.12, 0.105, 0.24, 8));
  waistGeo.scale(1.05, 1.0, 0.62);
  const pelvisGeo = trackGeo(new THREE.CylinderGeometry(0.155, 0.14, 0.18, 8));
  pelvisGeo.scale(1.12, 1.0, 0.72);
  const clavicleGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.018, 0.24, 5));
  clavicleGeo.rotateZ(Math.PI / 2);
  const spineBumpGeo = trackGeo(new THREE.DodecahedronGeometry(0.036, 0));
  const ribGeo = trackGeo(new THREE.TorusGeometry(0.155, 0.02, 5, 11, Math.PI * 1.18));
  const chestCavityGeo = trackGeo(new THREE.SphereGeometry(0.105, 8, 7));
  const robeSkirtGeo = trackGeo(new THREE.CylinderGeometry(0.15, 0.33, 0.76, 9, 1, true));
  const tatteredStripGeo = trackGeo(new THREE.PlaneGeometry(0.13, 0.54));
  const capeGeo = trackGeo(new THREE.PlaneGeometry(0.58, 1.12));
  const bandageGeo = trackGeo(new THREE.TorusGeometry(0.062, 0.016, 4, 8));

  const jointKnobGeo = trackGeo(new THREE.SphereGeometry(0.055, 6, 6));
  const armUpperGeo = trackGeo(new THREE.CylinderGeometry(0.052, 0.038, 0.40, 7));
  const armLowerGeo = trackGeo(new THREE.CylinderGeometry(0.038, 0.026, 0.42, 7));
  const handPalmGeo = trackGeo(new THREE.BoxGeometry(0.075, 0.085, 0.035));
  const clawGeo = trackGeo(new THREE.ConeGeometry(0.014, 0.16, 4));
  const legUpperGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.048, 0.46, 7));
  const legLowerGeo = trackGeo(new THREE.CylinderGeometry(0.046, 0.034, 0.44, 7));
  const footGeo = trackGeo(new THREE.BoxGeometry(0.095, 0.06, 0.22));

  const pauldronGeo = trackGeo(new THREE.SphereGeometry(0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.65));
  const tassetGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.32, 0.04));
  const maskPlateGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.36, 0.08));
  const maskEarGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.25, 0.045));
  const maskEyeTubeGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.048, 0.22, 8));
  maskEyeTubeGeo.rotateX(Math.PI / 2);
  const helmDomeGeo = trackGeo(new THREE.SphereGeometry(0.22, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.58));
  const plumeGeo = trackGeo(new THREE.ConeGeometry(0.07, 0.46, 6));
  const crownGeo = trackGeo(new THREE.CylinderGeometry(0.165, 0.12, 0.24, 6, 1, true));
  const hornGeo = trackGeo(new THREE.ConeGeometry(0.03, 0.28, 5));
  const spearShaftGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.026, 1.72, 6));
  const halberdHookGeo = trackGeo(new THREE.BoxGeometry(0.34, 0.08, 0.03));
  const spearBladeGeo = trackGeo(new THREE.ConeGeometry(0.07, 0.44, 4));
  const swordBladeGeo = trackGeo(new THREE.BoxGeometry(0.11, 1.48, 0.038));
  const staffOrbGeo = trackGeo(new THREE.DodecahedronGeometry(0.11, 0));
  const auraRingGeo = trackGeo(new THREE.RingGeometry(0.75, 1.12, 22));
  auraRingGeo.rotateX(-Math.PI / 2);

  const matBone = trackMat(new THREE.MeshStandardMaterial({ color: '#cfc7ad', roughness: 0.82 }));
  const matDarkHollow = trackMat(new THREE.MeshStandardMaterial({ color: '#070506', roughness: 0.98 }));
  const matRottedCore = trackMat(new THREE.MeshStandardMaterial({ color: '#581212', emissive: '#7f1d1d', emissiveIntensity: 0.55, roughness: 0.7 }));
  const matDeadHair = trackMat(new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.96 }));
  const matBandage = trackMat(new THREE.MeshStandardMaterial({ color: '#8f8772', roughness: 0.92 }));
  const matTalismanPaper = trackMat(new THREE.MeshStandardMaterial({ map: talismanTex, roughness: 0.82, side: THREE.DoubleSide }));
  const matTalismanRed = trackMat(new THREE.MeshStandardMaterial({ color: '#7f1414', roughness: 0.88, side: THREE.DoubleSide }));
  const matWeaponRust = trackMat(new THREE.MeshStandardMaterial({ color: '#453429', roughness: 0.55, metalness: 0.74 }));
  const matBossAura = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );

  const createRig = (archetype: ZombieArchetype, seed: number): AncientZombieRig => {
    const r = makeRand(seed * 7919 + 17);
    const scale =
      archetype === 'boss'
        ? 1.62
        : archetype === 'general'
          ? 1.28 + r() * 0.08
          : archetype === 'priest'
            ? 1.10 + r() * 0.08
            : archetype === 'bronze'
              ? 1.04 + r() * 0.08
              : 0.95 + r() * 0.14;

    const root = new THREE.Group();
    root.scale.setScalar(scale);

    // Individual materials per zombie so hit-flash / burn-tint isolates cleanly to the struck zombie
    const skullMat = new THREE.MeshStandardMaterial({
      map: skullTex,
      color: archetype === 'priest' ? '#9ba196' : '#b7bca9',
      roughness: 0.84,
    });
    const bodyTex =
      archetype === 'priest'
        ? shroudPriestTex
        : archetype === 'bronze'
          ? armorBronzeTex
          : archetype === 'general' || archetype === 'boss'
            ? armorGeneralTex
            : shroudGhoulTex;
    const bodyMat = new THREE.MeshStandardMaterial({
      map: bodyTex,
      roughness: archetype === 'bronze' || archetype === 'general' || archetype === 'boss' ? 0.58 : 0.94,
      metalness: archetype === 'bronze' || archetype === 'general' || archetype === 'boss' ? 0.45 : 0.04,
      side: THREE.DoubleSide,
    });
    const eyeHex = archetype === 'general' || archetype === 'boss' || archetype === 'bronze' ? '#ff241a' : '#8cff38';
    const eyeMat = new THREE.MeshStandardMaterial({
      color: eyeHex,
      emissive: eyeHex,
      emissiveIntensity: archetype === 'boss' ? 4.2 : 2.9,
      roughness: 0.12,
    });
    const hitMats: THREE.MeshStandardMaterial[] = [skullMat, bodyMat];
    const baseEmissiveColors: number[] = [0x000000, 0x000000];
    const rigGeos: THREE.BufferGeometry[] = [];
    const rigMats: THREE.Material[] = [skullMat, bodyMat, eyeMat];
    for (const m of rigMats) activeRigMats.add(m);

    // Upright stiff skeletal spine (no awkward forward hunch!)
    const bodyPivot = new THREE.Group();
    bodyPivot.position.set(0, 0.86, 0);
    bodyPivot.rotation.x = 0.03;
    root.add(bodyPivot);

    // Anatomical Pelvis -> Sunken Waist -> Sculpted Upper Ribcage Chest
    const pelvis = new THREE.Mesh(pelvisGeo, bodyMat);
    pelvis.position.set(0, 0.04, 0);
    bodyPivot.add(pelvis);

    const waist = new THREE.Mesh(waistGeo, archetype === 'ghoul' ? matDarkHollow : bodyMat);
    waist.position.set(0, 0.22, 0);
    bodyPivot.add(waist);

    const chest = new THREE.Mesh(upperChestGeo, bodyMat);
    chest.position.set(0, 0.46, 0);
    bodyPivot.add(chest);

    // Protruding skeletal collarbones & spine vertebrae down the back
    for (const sx of [-1, 1]) {
      const clav = new THREE.Mesh(clavicleGeo, matBone);
      clav.position.set(sx * 0.12, 0.62, 0.08);
      clav.rotation.y = -sx * 0.25;
      bodyPivot.add(clav);
    }
    for (let vi = 0; vi < 5; vi++) {
      const vert = new THREE.Mesh(spineBumpGeo, matBone);
      vert.position.set(0, 0.16 + vi * 0.11, -0.145);
      bodyPivot.add(vert);
    }

    // Ghoul: exposed curved 3D skeletal ribcage + dark rotted chest cavity + burial bandages
    if (archetype === 'ghoul') {
      const cavity = new THREE.Mesh(chestCavityGeo, matRottedCore);
      cavity.position.set(0, 0.44, 0.06);
      bodyPivot.add(cavity);
      for (let ri = 0; ri < 5; ri++) {
        const rib = new THREE.Mesh(ribGeo, matBone);
        rib.scale.setScalar(1.06 - ri * 0.07);
        rib.position.set(0, 0.56 - ri * 0.075, 0.03);
        rib.rotation.x = Math.PI / 2;
        bodyPivot.add(rib);
      }
      for (const by of [0.16, 0.26]) {
        const band = new THREE.Mesh(bandageGeo, matBandage);
        band.scale.set(2.2, 1.6, 1.0);
        band.position.set(0, by, 0);
        band.rotation.x = Math.PI / 2 + 0.18;
        bodyPivot.add(band);
      }
    }

    // Layered ragged tattered funerary strips hanging from waist
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + r() * 0.3;
      const strip = new THREE.Mesh(tatteredStripGeo, i % 3 === 0 && archetype === 'priest' ? matTalismanRed : bodyMat);
      strip.position.set(Math.sin(ang) * 0.19, -0.18, Math.cos(ang) * 0.15);
      strip.rotation.y = ang;
      strip.rotation.x = 0.08;
      bodyPivot.add(strip);
    }

    if (archetype === 'priest') {
      const skirt = new THREE.Mesh(robeSkirtGeo, bodyMat);
      skirt.position.set(0, -0.24, 0);
      bodyPivot.add(skirt);
    }

    // Corroded Bronze Lamellar Armor, Pauldrons, Tassets & Tattered War Cape for Armored Archetypes
    if (archetype === 'bronze' || archetype === 'general' || archetype === 'boss') {
      const armorMat = new THREE.MeshStandardMaterial({
        map: bronzeMaskTex,
        color: archetype === 'boss' ? '#7a2520' : archetype === 'general' ? '#3d332c' : '#466c5c',
        emissive: archetype === 'boss' ? '#5c0e0e' : '#000000',
        emissiveIntensity: archetype === 'boss' ? 0.5 : 0,
        roughness: 0.48,
        metalness: 0.68,
      });
      rigMats.push(armorMat);
      activeRigMats.add(armorMat);
      hitMats.push(armorMat);
      baseEmissiveColors.push(archetype === 'boss' ? 0x5c0e0e : 0x000000);

      for (const side of [-1, 1]) {
        const p = new THREE.Mesh(pauldronGeo, armorMat);
        p.position.set(side * 0.28, 0.58, 0);
        p.rotation.z = -side * 0.32;
        bodyPivot.add(p);
        const tas = new THREE.Mesh(tassetGeo, armorMat);
        tas.position.set(side * 0.14, -0.08, 0.13);
        tas.rotation.z = -side * 0.1;
        bodyPivot.add(tas);
        if (archetype === 'general' || archetype === 'boss') {
          const spike = new THREE.Mesh(hornGeo, matWeaponRust);
          spike.position.set(side * 0.36, 0.72, 0);
          spike.rotation.z = -side * 0.48;
          bodyPivot.add(spike);
        }
      }
      if (archetype === 'general' || archetype === 'boss') {
        const cape = new THREE.Mesh(capeGeo, matTalismanRed);
        cape.position.set(0, 0.12, -0.22);
        cape.rotation.x = 0.14;
        bodyPivot.add(cape);
      }
    }

    // Exposed Skeletal Neck -> Upright Twisted 3D Sculpted Horror Skull
    const neck = new THREE.Mesh(neckGeo, skullMat);
    neck.position.set(0, 0.69, 0.01);
    bodyPivot.add(neck);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.76, 0.02);
    headPivot.rotation.z = (r() - 0.5) * 0.22;
    bodyPivot.add(headPivot);

    const skullMesh = new THREE.Mesh(craniumGeo, skullMat);
    skullMesh.position.set(0, 0.14, 0);
    skullMesh.rotation.y = -Math.PI / 2;
    headPivot.add(skullMesh);

    // Sculpted overhanging brow ridge + hollow dark eye sockets + glowing pinpoint eyes + prominent gaunt cheekbones
    const brow = new THREE.Mesh(browGeo, skullMat);
    brow.position.set(0, 0.20, 0.135);
    brow.rotation.x = 0.18;
    headPivot.add(brow);

    for (const ex of [-0.062, 0.062]) {
      const socket = new THREE.Mesh(socketGeo, matDarkHollow);
      socket.position.set(ex, 0.145, 0.145);
      headPivot.add(socket);

      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(ex, 0.145, 0.165);
      headPivot.add(eye);

      const cheek = new THREE.Mesh(cheekGeo, skullMat);
      cheek.position.set(ex * 1.45, 0.075, 0.115);
      headPivot.add(cheek);
    }

    // Dark hollow nasal cavity + upper row of 3D jagged fangs
    const nose = new THREE.Mesh(noseHoleGeo, matDarkHollow);
    nose.position.set(0, 0.095, 0.168);
    headPivot.add(nose);

    const mouthVoid = new THREE.Mesh(mandibleGeo, matDarkHollow);
    mouthVoid.scale.set(0.88, 0.72, 0.75);
    mouthVoid.position.set(0, 0.03, 0.095);
    headPivot.add(mouthVoid);

    for (let ti = -2; ti <= 2; ti++) {
      const upperTooth = new THREE.Mesh(toothGeo, matBone);
      upperTooth.position.set(ti * 0.028, 0.042, 0.155 - Math.abs(ti) * 0.008);
      upperTooth.rotation.x = Math.PI;
      headPivot.add(upperTooth);
    }

    // Separate Hinged Gaping Lower Mandible with 3D jagged teeth (chatters & roars!)
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.035, 0.05);
    const mandible = new THREE.Mesh(mandibleGeo, skullMat);
    mandible.position.set(0, -0.05, 0.065);
    jawPivot.add(mandible);
    for (let ti = -2; ti <= 2; ti++) {
      const lowerTooth = new THREE.Mesh(toothGeo, matBone);
      lowerTooth.position.set(ti * 0.027, -0.006, 0.115 - Math.abs(ti) * 0.008);
      jawPivot.add(lowerTooth);
    }
    headPivot.add(jawPivot);

    // Matted stringy dead hair wisps draping over forehead & nape on Ghouls and Priests
    if (archetype === 'ghoul' || archetype === 'priest') {
      for (let hi = 0; hi < 6; hi++) {
        const ha = (hi / 6) * Math.PI * 2 + 0.35;
        const lock = new THREE.Mesh(hairLockGeo, matDeadHair);
        lock.position.set(Math.sin(ha) * 0.135, 0.08, Math.cos(ha) * 0.125 - 0.02);
        lock.rotation.z = -Math.sin(ha) * 0.18;
        lock.rotation.x = Math.cos(ha) * 0.12;
        headPivot.add(lock);
      }
    }

    // Spiked Ancient Bronze War Helm + Crimson Horsehair Plume on Generals & Boss
    if (archetype === 'general' || archetype === 'boss') {
      const helmMat = hitMats[2] ?? bodyMat;
      const helm = new THREE.Mesh(helmDomeGeo, helmMat);
      helm.position.set(0, 0.18, -0.01);
      headPivot.add(helm);
      const plume = new THREE.Mesh(plumeGeo, matTalismanRed);
      plume.position.set(0, 0.44, -0.14);
      plume.rotation.x = -0.68;
      headPivot.add(plume);
      for (const sx of [-1, 1]) {
        const h = new THREE.Mesh(hornGeo, matWeaponRust);
        h.position.set(sx * 0.16, 0.34, 0.04);
        h.rotation.z = -sx * 0.52;
        headPivot.add(h);
      }
    }

    // Detachable Sanxingdui-style Protruding-Eye Bronze Mask (Bronze Sentinel & Boss!)
    let maskMesh: THREE.Group | null = null;
    if (archetype === 'bronze' || archetype === 'boss') {
      const maskMat = new THREE.MeshStandardMaterial({
        map: bronzeMaskTex,
        color: archetype === 'boss' ? '#6b947f' : '#5b8270',
        emissive: archetype === 'boss' ? '#7f1d1d' : '#000000',
        emissiveIntensity: archetype === 'boss' ? 0.55 : 0,
        roughness: 0.42,
        metalness: 0.72,
      });
      rigMats.push(maskMat);
      activeRigMats.add(maskMat);
      hitMats.push(maskMat);
      baseEmissiveColors.push(archetype === 'boss' ? 0x7f1d1d : 0x000000);

      maskMesh = new THREE.Group();
      maskMesh.position.set(0, 0.13, 0.185);
      const plate = new THREE.Mesh(maskPlateGeo, maskMat);
      maskMesh.add(plate);
      for (const sx of [-1, 1]) {
        const ear = new THREE.Mesh(maskEarGeo, maskMat);
        ear.position.set(sx * 0.25, 0.02, -0.03);
        ear.rotation.z = -sx * 0.35;
        maskMesh.add(ear);
        const tube = new THREE.Mesh(maskEyeTubeGeo, maskMat);
        tube.position.set(sx * 0.085, 0.04, 0.09);
        maskMesh.add(tube);
        const mEye = new THREE.Mesh(eyeGeo, eyeMat);
        mEye.position.set(sx * 0.085, 0.04, 0.205);
        maskMesh.add(mEye);
      }
      if (archetype === 'boss') {
        for (const sx of [-1, 1]) {
          const horn = new THREE.Mesh(hornGeo, maskMat);
          horn.position.set(sx * 0.15, 0.26, 0);
          horn.rotation.z = -sx * 0.36;
          maskMesh.add(horn);
        }
      }
      headPivot.add(maskMesh);
    }

    // Ancient Ritual Bone Crown & Blood-Inked Yellow Paper Talisman on Priests
    if (archetype === 'priest') {
      const crown = new THREE.Mesh(crownGeo, matBone);
      crown.position.set(0, 0.32, 0);
      headPivot.add(crown);
      for (const sx of [-1, 1]) {
        const h = new THREE.Mesh(hornGeo, matBone);
        h.position.set(sx * 0.14, 0.42, 0.02);
        h.rotation.z = -sx * 0.38;
        headPivot.add(h);
      }
      const talisman = new THREE.Mesh(tatteredStripGeo, matTalismanPaper);
      talisman.scale.set(0.75, 0.65, 1);
      talisman.position.set(0.065, 0.07, 0.215);
      talisman.rotation.z = -0.12;
      headPivot.add(talisman);
    }

    // Jointed Skeletal Forward-Reaching Clawed Arms (4 articulated bone claws + weapons)
    const buildArm = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.27, 0.56, 0.01);
      const shoulder = new THREE.Mesh(jointKnobGeo, bodyMat);
      pivot.add(shoulder);
      const upper = new THREE.Mesh(armUpperGeo, bodyMat);
      upper.position.set(0, -0.20, 0);
      pivot.add(upper);
      const elbow = new THREE.Mesh(jointKnobGeo, skullMat);
      elbow.scale.setScalar(0.8);
      elbow.position.set(0, -0.40, 0);
      pivot.add(elbow);
      const lower = new THREE.Mesh(armLowerGeo, skullMat);
      lower.position.set(0, -0.60, 0.05);
      lower.rotation.x = -0.24;
      pivot.add(lower);
      if (archetype === 'ghoul') {
        const wrap = new THREE.Mesh(bandageGeo, matBandage);
        wrap.position.set(0, -0.58, 0.04);
        wrap.rotation.x = Math.PI / 2;
        pivot.add(wrap);
      }
      const palm = new THREE.Mesh(handPalmGeo, skullMat);
      palm.position.set(0, -0.82, 0.11);
      pivot.add(palm);
      // 4 Long crooked skeletal bone claws
      for (const ci of [-1.5, -0.5, 0.5, 1.5]) {
        const claw = new THREE.Mesh(clawGeo, matBone);
        claw.position.set(ci * 0.024, -0.92, 0.14);
        claw.rotation.x = Math.PI + 0.42;
        pivot.add(claw);
      }
      // Ancient Weapons
      if (side === 1 && archetype === 'bronze') {
        const shaft = new THREE.Mesh(spearShaftGeo, matWeaponRust);
        shaft.position.set(0.05, -0.74, 0.34);
        shaft.rotation.x = Math.PI * 0.44;
        pivot.add(shaft);
        const hook = new THREE.Mesh(halberdHookGeo, matWeaponRust);
        hook.position.set(0.14, -0.54, 1.02);
        pivot.add(hook);
        const blade = new THREE.Mesh(spearBladeGeo, matWeaponRust);
        blade.position.set(0.05, -0.46, 1.24);
        blade.rotation.x = Math.PI * 0.44;
        pivot.add(blade);
      } else if (side === 1 && archetype === 'priest') {
        const shaft = new THREE.Mesh(spearShaftGeo, matDeadHair);
        shaft.position.set(0.04, -0.74, 0.28);
        shaft.rotation.x = Math.PI * 0.44;
        pivot.add(shaft);
        const orb = new THREE.Mesh(staffOrbGeo, eyeMat);
        orb.position.set(0.04, -0.48, 1.12);
        pivot.add(orb);
      } else if (side === 1 && (archetype === 'general' || archetype === 'boss')) {
        const sword = new THREE.Mesh(swordBladeGeo, matWeaponRust);
        sword.position.set(0.05, -0.76, 0.62);
        sword.rotation.x = Math.PI * 0.46;
        pivot.add(sword);
      }
      pivot.rotation.x = -1.36 + (r() - 0.5) * 0.18;
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftArmPivot = buildArm(-1);
    const rightArmPivot = buildArm(1);

    // Jointed Upright Stalking Legs with Bony Knees & Feet
    const buildLeg = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.115, 0.86, 0);
      const upper = new THREE.Mesh(legUpperGeo, bodyMat);
      upper.position.set(0, -0.23, 0);
      pivot.add(upper);
      const knee = new THREE.Mesh(jointKnobGeo, skullMat);
      knee.scale.setScalar(0.85);
      knee.position.set(0, -0.46, 0.02);
      pivot.add(knee);
      const lower = new THREE.Mesh(legLowerGeo, skullMat);
      lower.position.set(0, -0.66, -0.01);
      pivot.add(lower);
      const foot = new THREE.Mesh(footGeo, bodyMat);
      foot.position.set(0, -0.84, 0.05);
      pivot.add(foot);
      root.add(pivot);
      return pivot;
    };
    const leftLegPivot = buildLeg(-1);
    const rightLegPivot = buildLeg(1);

    // Merge all static sub-meshes inside each articulated limb pivot by material!
    // Keeps 100% of sculpted anatomy (teeth, ribs, claws, hair, armor, chattering jaw, detachable mask)
    // while slashing each zombie from ~82 draw calls down to ~12 draw calls!
    const batchDirectMeshes = (pivot: THREE.Group) => {
      const directMeshes: THREE.Mesh[] = [];
      for (const ch of pivot.children) {
        if (ch instanceof THREE.Mesh) directMeshes.push(ch);
      }
      if (directMeshes.length <= 1) return;
      const tmp = new THREE.Group();
      for (const m of directMeshes) {
        pivot.remove(m);
        tmp.add(m);
      }
      const merged = mergeGroupByMaterial(tmp, { disposeSources: false });
      while (merged.children.length > 0) {
        const child = merged.children[0] as THREE.Mesh;
        merged.remove(child);
        if (child.geometry) {
          rigGeos.push(child.geometry);
          activeRigGeos.add(child.geometry);
        }
        pivot.add(child);
      }
    };
    batchDirectMeshes(bodyPivot);
    batchDirectMeshes(headPivot);
    batchDirectMeshes(jawPivot);
    batchDirectMeshes(leftArmPivot);
    batchDirectMeshes(rightArmPivot);
    batchDirectMeshes(leftLegPivot);
    batchDirectMeshes(rightLegPivot);
    if (maskMesh) batchDirectMeshes(maskMesh);

    if (archetype === 'boss') {
      const aura = new THREE.Mesh(auraRingGeo, matBossAura);
      aura.position.y = 0.06;
      root.add(aura);
    }

    let rigDisposed = false;
    return {
      archetype,
      root,
      bodyPivot,
      headPivot,
      jawPivot,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      skullMesh,
      maskMesh,
      eyeMat,
      hitMats,
      baseEmissiveColors,
      headHeight: 1.76 * scale,
      bodyRadius: (archetype === 'boss' ? 0.64 : archetype === 'general' ? 0.50 : 0.40) * scale,
      scale,
      dispose() {
        if (rigDisposed) return;
        rigDisposed = true;
        for (const g of rigGeos) {
          g.dispose();
          activeRigGeos.delete(g);
        }
        for (const m of rigMats) {
          m.dispose();
          activeRigMats.delete(m);
        }
        rigGeos.length = 0;
        rigMats.length = 0;
      },
    };
  };

  return {
    textures,
    geometries,
    materials,
    createRig,
    dispose() {
      for (const g of activeRigGeos) g.dispose();
      for (const m of activeRigMats) m.dispose();
      activeRigGeos.clear();
      activeRigMats.clear();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}

// =============================================================================
// 4. PROCEDURAL WEBAUDIO IMPACT SYNTHESIZER (CRISP HIT-FEEDBACK, ZERO ASSETS)
// =============================================================================

export class ZombieSoundFx {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private tone(freq0: number, freq1: number, dur: number, type: OscillatorType, gainPeak: number, delay = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, filterHz: number, gainPeak: number, delay = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(filterHz, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
  }

  playSlingshot(): void {
    this.tone(420, 150, 0.09, 'triangle', 0.18);
    this.noise(0.04, 1800, 0.12);
  }

  playMortarLaunch(): void {
    this.tone(180, 68, 0.18, 'sine', 0.24);
    this.noise(0.12, 420, 0.15);
  }

  playCrossbow(): void {
    this.tone(680, 260, 0.07, 'sawtooth', 0.11);
    this.noise(0.03, 2800, 0.09);
  }

  playHit(headshot: boolean, armorBreak: boolean): void {
    if (armorBreak) {
      // Metallic bronze clang when Sanxingdui mask pops off!
      this.tone(1120, 480, 0.22, 'square', 0.18);
      this.tone(1680, 920, 0.18, 'triangle', 0.14, 0.015);
    }
    if (headshot) {
      this.tone(920, 320, 0.11, 'triangle', 0.24);
      this.noise(0.07, 2600, 0.22);
    } else {
      this.tone(240, 88, 0.08, 'sine', 0.18);
      this.noise(0.05, 900, 0.14);
    }
  }

  playChiliBurst(): void {
    this.tone(220, 72, 0.16, 'sine', 0.22);
    this.noise(0.32, 1400, 0.18);
  }

  playOilExplosion(): void {
    this.tone(135, 34, 0.42, 'sawtooth', 0.30);
    this.tone(95, 28, 0.48, 'sine', 0.34);
    this.noise(0.45, 520, 0.32);
  }

  playGateSlam(): void {
    this.tone(140, 46, 0.2, 'square', 0.14);
    this.noise(0.12, 650, 0.16);
  }

  playGatePulse(): void {
    this.tone(240, 880, 0.22, 'sawtooth', 0.2);
    this.tone(520, 90, 0.38, 'triangle', 0.26, 0.08);
  }

  playWaveHorn(): void {
    this.tone(146, 138, 0.65, 'sawtooth', 0.16);
    this.tone(220, 208, 0.62, 'triangle', 0.12, 0.06);
  }

  playTease(kind: 'clang' | 'meat' | 'hotpot' | 'cracker'): void {
    if (kind === 'clang') {
      this.tone(520, 310, 0.35, 'square', 0.18);
      this.tone(860, 520, 0.28, 'triangle', 0.15, 0.04);
    } else if (kind === 'meat') {
      this.tone(260, 120, 0.12, 'sine', 0.16);
    } else if (kind === 'hotpot') {
      this.playChiliBurst();
    } else {
      for (let i = 0; i < 6; i++) {
        this.noise(0.05, 2400 + i * 180, 0.2, i * 0.085);
      }
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
