import * as THREE from 'three';
import { DIORAMA_COURT } from '@aitown/shared';
import { buildHumanFigure, type HumanFigure, type HumanSpec } from '../engine/humanFigure.js';
import {
  BALL_R,
  BOARD_BOTTOM,
  BOARD_TOP,
  BOARD_X,
  GROUND_Y,
  RIM_HALF_W,
  RIM_X,
  RIM_Y,
  RIVALS,
  type DuelMode,
} from './streetballSim.js';

export const COURT_FLOOR_Y = 0.21;
export const COURT_CZ = DIORAMA_COURT.cz;
export const EAST_HOOP_BASE_X = DIORAMA_COURT.cx + (DIORAMA_COURT.w / 2 - 0.85);
export const HERO_RIM_Y = 3.26;
export const SIM_SCALE = (HERO_RIM_Y - COURT_FLOOR_Y) / (GROUND_Y - RIM_Y);
export const HERO_RIM_X = -6.22;
export const HERO_BOARD_X = HERO_RIM_X + (BOARD_X - RIM_X) * SIM_SCALE;
export const HERO_RIM_RADIUS = RIM_HALF_W * SIM_SCALE; // ~0.3336m
export const HERO_BALL_R = BALL_R * SIM_SCALE; // ~0.1906m

export type StreetballAvatarId = 'player' | DuelMode;

export interface HeroHoopHandle {
  group: THREE.Group;
  update: (opts: {
    netSwing: number;
    netStretch: number;
    rimFlexX: number;
    rimFlexY: number;
    backboardFlash: number;
    onFire: boolean;
    elapsed: number;
  }) => void;
  dispose: () => void;
}

export interface StreetballPlayerHandle {
  id: StreetballAvatarId;
  root: THREE.Group;
  figure: HumanFigure;
  setPose: (
    pose: 'dribble' | 'ready' | 'charge' | 'jump' | 'celebrate' | 'jog' | 'watch',
    opts: { elapsed: number; charge?: number; jumpT?: number; celebrateT?: number; cheer?: number },
  ) => void;
  getBallHoldWorldPos: (out: THREE.Vector3, mode: 'dribble' | 'shoot', elapsed: number) => THREE.Vector3;
  dispose: () => void;
}

export interface BasketballMeshHandle {
  group: THREE.Group;
  ball: THREE.Mesh;
  shadow: THREE.Mesh;
  halo: THREE.Mesh;
  setSkin: (kind: 'normal' | 'moneyball' | 'fire') => void;
  setWorldPos: (x: number, y: number, z: number, spinRad: number, wingAngle: number) => void;
  dispose: () => void;
}

export interface StreetballParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: number;
  kind: 'spark' | 'confetti' | 'flame';
  rot: number;
  rotSpeed: number;
}

export interface CourtEffectsHandle {
  group: THREE.Group;
  updateAimPreview: (pts: Array<{ x: number; y: number; z: number }>, skin: 'normal' | 'moneyball' | 'fire') => void;
  updateTrail: (pts: Array<{ x: number; y: number; z: number }>, skin: 'normal' | 'moneyball' | 'fire') => void;
  updateSpotRing: (x: number, z: number, skin: 'normal' | 'moneyball' | 'fire', elapsed: number, visible: boolean) => void;
  updateChargeArc: (
    x: number,
    y: number,
    z: number,
    camPos: THREE.Vector3,
    charge: number,
    visible: boolean,
  ) => void;
  updateWindRibbons: (wind: number, dt: number, elapsed: number) => void;
  updateFloodlights: (nightFactor: number) => void;
  triggerSwishRing: (colorHex: number) => void;
  spawnBurst: (x: number, y: number, z: number, colorHex: number, count: number, kind: StreetballParticle['kind']) => void;
  stepParticles: (dt: number) => void;
  dispose: () => void;
}

function makeBackboardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  // Subtle tempered glass diagonal reflection sheen
  const sheen = ctx.createLinearGradient(0, 0, 512, 384);
  sheen.addColorStop(0, 'rgba(255,255,255,0.22)');
  sheen.addColorStop(0.38, 'rgba(226,242,255,0.08)');
  sheen.addColorStop(0.52, 'rgba(255,255,255,0.24)');
  sheen.addColorStop(1, 'rgba(186,230,253,0.10)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, c.width, c.height);

  // Crisp outer white border
  ctx.strokeStyle = 'rgba(248,250,252,0.92)';
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, c.width - 20, c.height - 20);

  // Classic orange shooter's target square
  const sqW = 164;
  const sqH = 122;
  const sqX = (c.width - sqW) / 2;
  const sqY = c.height - sqH - 54;
  ctx.strokeStyle = '#f97316';
  ctx.lineWidth = 11;
  ctx.strokeRect(sqX, sqY, sqW, sqH);

  // Subtle streetball watermark badge at top
  ctx.font = '900 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = 'rgba(248,250,252,0.68)';
  ctx.textAlign = 'center';
  ctx.fillText('B5 STREETBALL · 玉林街角', c.width / 2, 54);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeNetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  // Braided thick white nylon diamond weave
  ctx.strokeStyle = '#fffbeb';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  const cols = 8;
  const rows = 5;
  const dx = 256 / cols;
  const dy = 256 / rows;
  for (let r = -1; r <= rows; r++) {
    for (let col = -1; col <= cols; col++) {
      const x = col * dx;
      const y = r * dy;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + dx * 0.5, y + dy);
      ctx.moveTo(x + dx, y);
      ctx.lineTo(x + dx * 0.5, y + dy);
      ctx.stroke();
    }
  }
  // Subtle knot highlights
  ctx.fillStyle = '#fef3c7';
  for (let r = 0; r <= rows; r++) {
    for (let col = 0; col <= cols; col++) {
      ctx.beginPath();
      ctx.arc(col * dx + (r % 2 === 0 ? 0 : dx * 0.5), r * dy, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Top rim loop band
  ctx.fillStyle = '#fde68a';
  ctx.fillRect(0, 0, 256, 10);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** High-detail interactive east hoop mounted in exact alignment with the 2D physics plane. */
export function createHeroHoop(): HeroHoopHandle {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  const steelMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.42, metalness: 0.65 }));
  const padMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.68, metalness: 0.08 }));
  const padStripeMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.55 }));
  const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3, metalness: 0.55 }));

  // Stanchion base pad & heavy steel mast
  const pad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 1.32, 0.68)), padMat);
  pad.position.set(EAST_HOOP_BASE_X, COURT_FLOOR_Y + 0.66, COURT_CZ);
  pad.castShadow = true;
  pad.receiveShadow = true;
  group.add(pad);

  const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.7, 0.14, 0.7)), padStripeMat);
  stripe.position.set(EAST_HOOP_BASE_X, COURT_FLOOR_Y + 1.05, COURT_CZ);
  group.add(stripe);

  const mast = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 3.68, 0.22)), steelMat);
  mast.position.set(EAST_HOOP_BASE_X, COURT_FLOOR_Y + 1.84, COURT_CZ);
  mast.castShadow = true;
  group.add(mast);

  // Horizontal overhead boom from mast to backboard
  const boomLen = Math.max(0.6, EAST_HOOP_BASE_X - HERO_BOARD_X);
  const boom = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(boomLen, 0.18, 0.18)), steelMat);
  boom.position.set(HERO_BOARD_X + boomLen / 2, 3.66, COURT_CZ);
  boom.castShadow = true;
  group.add(boom);

  const brace = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(boomLen * 0.92, 0.09, 0.09)), steelMat);
  brace.position.set(HERO_BOARD_X + boomLen * 0.56, 3.24, COURT_CZ);
  brace.rotation.z = -0.58;
  brace.castShadow = true;
  group.add(brace);

  // Tempered glass backboard aligned to physics BOARD_TOP..BOARD_BOTTOM
  const boardH = (BOARD_BOTTOM - BOARD_TOP) * SIM_SCALE;
  const boardCenterY = COURT_FLOOR_Y + (GROUND_Y - (BOARD_TOP + BOARD_BOTTOM) / 2) * SIM_SCALE;
  const boardW = 1.98;
  const boardTex = makeBackboardTexture();
  texs.push(boardTex);

  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#f0f9ff',
      map: boardTex,
      roughness: 0.1,
      metalness: 0.08,
      clearcoat: 1,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    }),
  );
  const glass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.055, boardH, boardW)), glassMat);
  glass.position.set(HERO_BOARD_X, boardCenterY, COURT_CZ);
  glass.castShadow = true;
  group.add(glass);

  // Backboard aluminum border bars
  const addBar = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), frameMat);
    m.position.set(x, y, z);
    group.add(m);
  };
  addBar(0.08, 0.06, boardW + 0.06, HERO_BOARD_X, boardCenterY + boardH / 2, COURT_CZ);
  addBar(0.08, 0.06, boardW + 0.06, HERO_BOARD_X, boardCenterY - boardH / 2, COURT_CZ);
  addBar(0.08, boardH + 0.06, 0.06, HERO_BOARD_X, boardCenterY, COURT_CZ - boardW / 2);
  addBar(0.08, boardH + 0.06, 0.06, HERO_BOARD_X, boardCenterY, COURT_CZ + boardW / 2);

  // Hit-flash warm glow overlay on glass face
  const flashMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#fde68a',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const flashPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(boardW - 0.08, boardH - 0.08)), flashMat);
  flashPlane.position.set(HERO_BOARD_X - 0.036, boardCenterY, COURT_CZ);
  flashPlane.rotation.y = -Math.PI / 2;
  group.add(flashPlane);

  // Spring-mounted rim pivot at backboard face
  const rimPivot = new THREE.Group();
  rimPivot.position.set(HERO_BOARD_X - 0.03, HERO_RIM_Y, COURT_CZ);
  group.add(rimPivot);

  const rimOffset = HERO_RIM_X - (HERO_BOARD_X - 0.03); // negative X (west of board)
  const rimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#f97316',
      emissive: '#7c2d12',
      emissiveIntensity: 0.15,
      roughness: 0.32,
      metalness: 0.55,
    }),
  );

  // Rim spring bracket
  const bracket = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(Math.abs(rimOffset) - HERO_RIM_RADIUS + 0.08, 0.09, 0.14)), rimMat);
  bracket.position.set((rimOffset + HERO_RIM_RADIUS) * 0.5, -0.02, 0);
  rimPivot.add(bracket);

  const rimTorus = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(HERO_RIM_RADIUS - 0.015, 0.024, 10, 28)), rimMat);
  rimTorus.rotation.x = Math.PI / 2;
  rimTorus.position.set(rimOffset, 0, 0);
  rimTorus.castShadow = true;
  rimPivot.add(rimTorus);

  // Subtle On-Fire halo around rim
  const rimHaloMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#fb923c',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const rimHalo = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(HERO_RIM_RADIUS + 0.02, 0.045, 8, 24)), rimHaloMat);
  rimHalo.rotation.x = Math.PI / 2;
  rimHalo.position.set(rimOffset, 0, 0);
  rimPivot.add(rimHalo);

  // Soft-body vertex-animated 3D braided cord net
  const netHeight = 0.62;
  const netGeo = trackGeo(new THREE.CylinderGeometry(HERO_RIM_RADIUS - 0.02, HERO_RIM_RADIUS * 0.58, netHeight, 18, 7, true));
  const netBasePos = new Float32Array(netGeo.attributes.position.array);
  const netTex = makeNetTexture();
  texs.push(netTex);
  const netMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: netTex,
      transparent: true,
      alphaTest: 0.12,
      roughness: 0.82,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
  );
  const netMesh = new THREE.Mesh(netGeo, netMat);
  netMesh.position.set(rimOffset, -netHeight / 2 - 0.01, 0);
  rimPivot.add(netMesh);

  return {
    group,
    update: ({ netSwing, netStretch, rimFlexX, rimFlexY, backboardFlash, onFire, elapsed }) => {
      // Spring rim tilt on clank
      rimPivot.rotation.z = THREE.MathUtils.clamp(rimFlexY * 0.08, -0.14, 0.14);
      rimPivot.rotation.y = THREE.MathUtils.clamp(rimFlexX * 0.04, -0.08, 0.08);

      // Backboard flash
      flashMat.opacity = backboardFlash * 0.52;

      // On-Fire rim glow
      if (onFire) {
        const pulse = 0.55 + Math.sin(elapsed * 9) * 0.2;
        rimMat.color.setHex(0xfbbf24);
        rimMat.emissive.setHex(0xf97316);
        rimMat.emissiveIntensity = 0.65 + pulse * 0.35;
        rimHaloMat.opacity = 0.32 + pulse * 0.2;
      } else {
        rimMat.color.setHex(0xf97316);
        rimMat.emissive.setHex(0x7c2d12);
        rimMat.emissiveIntensity = 0.15;
        rimHaloMat.opacity = 0;
      }

      // Soft-body net deformation (whip, flare & ripple)
      const posAttr = netGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const breeze = Math.sin(elapsed * 2.4) * 0.014;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = netBasePos[i * 3];
        const by = netBasePos[i * 3 + 1];
        const bz = netBasePos[i * 3 + 2];
        // t = 0 at top ring attached to rim, 1 at bottom skirt
        const t = THREE.MathUtils.clamp((netHeight / 2 - by) / netHeight, 0, 1);
        const t2 = t * t;
        // Swish whip flares bottom outward and kicks upward slightly while stretching middle
        const radialScale = 1 + netStretch * Math.sin(t * Math.PI) * 0.24 + netStretch * t2 * 0.16;
        const swayX = (netSwing * 0.19 + breeze) * t2;
        const rippleZ = Math.sin(t * 5.5 - elapsed * 10) * Math.abs(netSwing) * 0.03 * t;
        const stretchY = -netStretch * 0.14 * Math.sin(t * Math.PI * 0.85) + Math.abs(netSwing) * 0.06 * t2;
        arr[i * 3] = bx * radialScale + swayX;
        arr[i * 3 + 1] = by + stretchY;
        arr[i * 3 + 2] = bz * radialScale + rippleZ;
      }
      posAttr.needsUpdate = true;
    },
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}

function makeJerseyBadgeTexture(numText: string, bgHex: string, fgHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  // Subtle athletic chest stripe
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 14, 128, 12);
  ctx.font = '900 76px ui-monospace, "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(15,23,42,0.75)';
  ctx.strokeText(numText, 64, 72);
  ctx.fillStyle = fgHex;
  ctx.fillText(numText, 64, 72);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildPlayerSpec(id: StreetballAvatarId): {
  spec: HumanSpec;
  number: string;
  trimCss: string;
  numCss: string;
  wristbands?: boolean;
  armSleeve?: boolean;
} {
  if (id === 'player') {
    return {
      spec: {
        heightScale: 0.99,
        build: 'normal',
        female: false,
        skinHex: 0xf1c7a4,
        hairHex: 0x1e1b18,
        hair: 'short',
        top: 'jersey',
        topHex: 0xea580c,
        innerHex: 0xfef3c7,
        bottom: 'shorts',
        bottomHex: 0x1e293b,
        shoes: 'sneaker',
        shoeHex: 0xf97316,
        accessories: ['headband'],
        bag: 'shoulder',
        hood: false,
        hem: 0,
        accentHex: 0xfbbf24,
        stoop: 0,
        detail: 1,
      },
      number: '23',
      trimCss: '#fbbf24',
      numCss: '#fef3c7',
    };
  }
  const r = RIVALS[id];
  if (id === 'duel_easy') {
    // 稳健老陈：偏壮实短发 + 护腕 + 11 号墨绿背心
    return {
      spec: {
        heightScale: 0.97,
        build: 'sturdy',
        female: false,
        skinHex: 0xe5b893,
        hairHex: 0x2c2623,
        hair: 'short',
        top: 'jersey',
        topHex: r.jerseyHex,
        innerHex: r.trimHex,
        bottom: 'shorts',
        bottomHex: r.shortsHex,
        shoes: 'sneaker',
        shoeHex: 0x10b981,
        accessories: [],
        bag: 'shoulder',
        hood: false,
        hem: 0,
        accentHex: r.trimHex,
        stoop: 0.04,
        detail: 1,
      },
      number: r.number,
      trimCss: '#fef3c7',
      numCss: '#ecfdf5',
      wristbands: true,
    };
  }
  if (id === 'duel_medium') {
    // 街球小凯：修长微卷碎发 + 发带 + 7 号宝蓝背心
    return {
      spec: {
        heightScale: 1.01,
        build: 'slim',
        female: false,
        skinHex: 0xf2cfb1,
        hairHex: 0x26211d,
        hair: 'messy',
        top: 'jersey',
        topHex: r.jerseyHex,
        innerHex: r.trimHex,
        bottom: 'shorts',
        bottomHex: r.shortsHex,
        shoes: 'sneaker',
        shoeHex: 0x38bdf8,
        accessories: ['headband'],
        bag: 'shoulder',
        hood: false,
        hem: 0,
        accentHex: r.trimHex,
        stoop: 0,
        detail: 1,
      },
      number: r.number,
      trimCss: '#38bdf8',
      numCss: '#e0f2fe',
    };
  }
  // 球王老莫：精悍寸头 + 烈红镶金 99 号 + 右手黑色投篮护臂
  return {
    spec: {
      heightScale: 1.02,
      build: 'normal',
      female: false,
      skinHex: 0xdfb18d,
      hairHex: 0x18181b,
      hair: 'buzz',
      top: 'jersey',
      topHex: r.jerseyHex,
      innerHex: r.trimHex,
      bottom: 'shorts',
      bottomHex: r.shortsHex,
      shoes: 'sneaker',
      shoeHex: 0xdc2626,
      accessories: ['headband'],
      bag: 'shoulder',
      hood: false,
      hem: 0,
      accentHex: r.trimHex,
      stoop: 0,
      detail: 1,
    },
    number: r.number,
    trimCss: '#fbbf24',
    numCss: '#fef08a',
    armSleeve: true,
  };
}

export function createStreetballPlayer(id: StreetballAvatarId): StreetballPlayerHandle {
  const cfg = buildPlayerSpec(id);
  const figure = buildHumanFigure(cfg.spec);
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];

  // Front & back jersey number decals curved slightly to sit cleanly over the torso
  const badgeTex = makeJerseyBadgeTexture(cfg.number, cfg.trimCss, cfg.numCss);
  ownedTexs.push(badgeTex);
  const badgeMat = new THREE.MeshBasicMaterial({
    map: badgeTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  ownedMats.push(badgeMat);
  const badgeGeo = new THREE.PlaneGeometry(0.21, 0.21);
  ownedGeos.push(badgeGeo);

  const zOffset = cfg.spec.build === 'sturdy' ? 0.112 : cfg.spec.build === 'slim' ? 0.095 : 0.102;
  const frontBadge = new THREE.Mesh(badgeGeo, badgeMat);
  frontBadge.position.set(0, 0.34, zOffset);
  figure.body.add(frontBadge);

  const backBadge = new THREE.Mesh(badgeGeo, badgeMat);
  backBadge.position.set(0, 0.34, -zOffset);
  backBadge.rotation.y = Math.PI;
  figure.body.add(backBadge);

  // Rival signature athletic accessories (wristbands for 老陈, shooting arm sleeve for 老莫)
  if (cfg.wristbands) {
    const wbGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.065, 10);
    const wbMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.85 });
    ownedGeos.push(wbGeo);
    ownedMats.push(wbMat);
    for (const elbow of [figure.leftElbow, figure.rightElbow]) {
      const band = new THREE.Mesh(wbGeo, wbMat);
      band.position.y = -0.215;
      elbow.add(band);
    }
  }
  if (cfg.armSleeve) {
    const slGeo = new THREE.CylinderGeometry(0.049, 0.04, 0.24, 10);
    const slMat = new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.65 });
    ownedGeos.push(slGeo);
    ownedMats.push(slMat);
    const sleeve = new THREE.Mesh(slGeo, slMat);
    sleeve.position.y = -0.125;
    figure.rightElbow.add(sleeve);
  }

  const root = figure.root;
  const baseHipY = figure.hipY;
  const tmpL = new THREE.Vector3();
  const tmpR = new THREE.Vector3();

  const setPose: StreetballPlayerHandle['setPose'] = (pose, opts) => {
    const { elapsed, charge = 0, jumpT = 0, celebrateT = 0, cheer = 0 } = opts;
    // Reset neutral base
    figure.body.rotation.set(0, 0, 0);
    figure.head.rotation.set(0, 0, 0);
    figure.leftLeg.rotation.set(0, 0, 0);
    figure.rightLeg.rotation.set(0, 0, 0);
    figure.leftKnee.rotation.set(0, 0, 0);
    figure.rightKnee.rotation.set(0, 0, 0);
    figure.leftArm.rotation.set(0, 0, 0);
    figure.rightArm.rotation.set(0, 0, 0);
    figure.leftElbow.rotation.set(0, 0, 0);
    figure.rightElbow.rotation.set(0, 0, 0);
    figure.body.position.y = baseHipY;

    if (pose === 'dribble') {
      const bounce = Math.abs(Math.sin(elapsed * 4.4));
      figure.body.position.y = baseHipY - 0.06 - (1 - bounce) * 0.05;
      figure.body.rotation.x = 0.12;
      figure.leftLeg.rotation.x = -0.28;
      figure.leftKnee.rotation.x = 0.45;
      figure.rightLeg.rotation.x = 0.14;
      figure.rightKnee.rotation.x = 0.28;
      figure.rightArm.rotation.set(-0.55 + bounce * 0.42, 0, 0.22);
      figure.rightElbow.rotation.x = -0.75 + bounce * 0.45;
      figure.leftArm.rotation.set(-0.28, 0, -0.3);
      figure.leftElbow.rotation.x = -0.55;
      figure.head.rotation.x = -0.14;
      return;
    }

    if (pose === 'ready') {
      const breathe = Math.sin(elapsed * 2.8) * 0.015;
      figure.body.position.y = baseHipY - 0.04 + breathe;
      figure.body.rotation.x = 0.06;
      figure.leftLeg.rotation.x = -0.16;
      figure.leftKnee.rotation.x = 0.26;
      figure.rightLeg.rotation.x = 0.12;
      figure.rightKnee.rotation.x = 0.22;
      // Hold ball at chest set-point facing hoop
      figure.rightArm.rotation.set(-0.92, -0.22, 0.12);
      figure.rightElbow.rotation.x = -1.18;
      figure.leftArm.rotation.set(-0.88, 0.25, -0.14);
      figure.leftElbow.rotation.x = -1.12;
      figure.head.rotation.x = -0.16;
      return;
    }

    if (pose === 'charge') {
      const dip = charge * 0.14;
      figure.body.position.y = baseHipY - 0.05 - dip;
      figure.body.rotation.x = 0.08 + charge * 0.1;
      figure.leftLeg.rotation.x = -0.24 - charge * 0.34;
      figure.leftKnee.rotation.x = 0.42 + charge * 0.56;
      figure.rightLeg.rotation.x = -0.1 - charge * 0.28;
      figure.rightKnee.rotation.x = 0.32 + charge * 0.52;
      // Lift ball cleanly up to shooting pocket above forehead
      figure.rightArm.rotation.set(-1.35 - charge * 0.82, -0.18, 0.08);
      figure.rightElbow.rotation.x = -1.45 + charge * 0.25;
      figure.leftArm.rotation.set(-1.28 - charge * 0.72, 0.22, -0.1);
      figure.leftElbow.rotation.x = -1.35 + charge * 0.2;
      figure.head.rotation.x = -0.22 - charge * 0.12;
      return;
    }

    if (pose === 'jump') {
      const arc = Math.sin(jumpT * Math.PI);
      const lift = arc * 0.48;
      const follow = Math.min(1, jumpT * 2.4);
      figure.body.position.y = baseHipY + lift;
      figure.body.rotation.x = -0.08 * arc;
      // Athletic airborne leg extension & subtle sweep
      figure.leftLeg.rotation.x = -0.18 * arc;
      figure.leftKnee.rotation.x = 0.24 * arc;
      figure.rightLeg.rotation.x = 0.12 * arc;
      figure.rightKnee.rotation.x = 0.18 * arc;
      // High jump-shot release + goose-neck follow-through
      figure.rightArm.rotation.set(-2.35 - follow * 0.36, -0.1, 0.06);
      figure.rightElbow.rotation.x = -0.65 * (1 - follow) - 0.18;
      figure.leftArm.rotation.set(-1.95 - follow * 0.15, 0.18, -0.16);
      figure.leftElbow.rotation.x = -0.55;
      figure.head.rotation.x = -0.28;
      return;
    }

    if (pose === 'celebrate') {
      const hop = Math.abs(Math.sin(celebrateT * Math.PI * 2)) * 0.22 * celebrateT;
      figure.body.position.y = baseHipY + hop;
      figure.rightArm.rotation.set(-2.45, 0, 0.35);
      figure.rightElbow.rotation.x = -0.65;
      figure.leftArm.rotation.set(-2.35, 0, -0.35);
      figure.leftElbow.rotation.x = -0.65;
      figure.head.rotation.x = -0.18;
      return;
    }

    if (pose === 'jog') {
      const s = Math.sin(elapsed * 10.5);
      figure.body.position.y = baseHipY + Math.abs(s) * 0.06;
      figure.body.rotation.x = 0.1;
      figure.leftLeg.rotation.x = s * 0.62;
      figure.leftKnee.rotation.x = Math.max(0, -s) * 0.68;
      figure.rightLeg.rotation.x = -s * 0.62;
      figure.rightKnee.rotation.x = Math.max(0, s) * 0.68;
      figure.leftArm.rotation.x = -s * 0.55;
      figure.leftElbow.rotation.x = -0.75;
      figure.rightArm.rotation.x = s * 0.55;
      figure.rightElbow.rotation.x = -0.75;
      return;
    }

    // 'watch' — duel non-shooter on sideline
    const hop = cheer > 0.1 ? Math.abs(Math.sin(elapsed * 12)) * 0.18 * cheer : Math.sin(elapsed * 2.4) * 0.012;
    figure.body.position.y = baseHipY + hop;
    if (cheer > 0.15) {
      figure.leftArm.rotation.set(-2.2, 0, -0.28);
      figure.rightArm.rotation.set(-2.2, 0, 0.28);
    } else {
      // Hands on hips watching closely
      figure.leftArm.rotation.set(0, 0, -0.36);
      figure.leftElbow.rotation.set(0, 0, 0.72);
      figure.rightArm.rotation.set(0, 0, 0.36);
      figure.rightElbow.rotation.set(0, 0, -0.72);
    }
  };

  const getBallHoldWorldPos: StreetballPlayerHandle['getBallHoldWorldPos'] = (out, mode, elapsed) => {
    root.updateMatrixWorld(true);
    if (mode === 'dribble') {
      figure.rightHand.getWorldPosition(tmpR);
      const bounce = Math.abs(Math.sin(elapsed * 4.4));
      out.set(tmpR.x, COURT_FLOOR_Y + HERO_BALL_R + bounce * Math.max(0.18, tmpR.y - COURT_FLOOR_Y - HERO_BALL_R * 1.4), tmpR.z);
      return out;
    }
    figure.leftHand.getWorldPosition(tmpL);
    figure.rightHand.getWorldPosition(tmpR);
    out.copy(tmpL).lerp(tmpR, 0.5);
    out.y += 0.08;
    return out;
  };

  return {
    id,
    root,
    figure,
    setPose,
    getBallHoldWorldPos,
    dispose: () => {
      figure.dispose();
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      for (const t of ownedTexs) t.dispose();
    },
  };
}

function makeBasketballTexture(kind: 'normal' | 'moneyball' | 'fire'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const base =
    kind === 'moneyball'
      ? ['#fef08a', '#f59e0b', '#b45309']
      : kind === 'fire'
        ? ['#fef9c3', '#fb923c', '#c2410c']
        : ['#fb923c', '#ea580c', '#9a3412'];
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, base[0]);
  grad.addColorStop(0.5, base[1]);
  grad.addColorStop(1, base[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle leather pebble grain
  ctx.fillStyle = kind === 'moneyball' ? 'rgba(255,255,255,0.16)' : 'rgba(67,20,7,0.13)';
  for (let y = 4; y < 256; y += 6) {
    for (let x = (y % 12 === 0 ? 3 : 0); x < 512; x += 6) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // Crisp classic basketball seam channels
  ctx.strokeStyle = kind === 'moneyball' ? '#78350f' : '#1c1917';
  ctx.lineWidth = 7;
  // Equator seam
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(512, 128);
  // Meridian seams
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.moveTo(384, 0);
  ctx.lineTo(384, 256);
  ctx.stroke();

  // Curved side rib seams
  ctx.beginPath();
  ctx.bezierCurveTo(64, 48, 192, 48, 256, 128);
  ctx.bezierCurveTo(320, 208, 448, 208, 512, 128);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.bezierCurveTo(64, 208, 192, 208, 256, 128);
  ctx.bezierCurveTo(320, 48, 448, 48, 512, 128);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createBasketballMesh(): BasketballMeshHandle {
  const group = new THREE.Group();
  const texNormal = makeBasketballTexture('normal');
  const texMoney = makeBasketballTexture('moneyball');
  const texFire = makeBasketballTexture('fire');

  const matNormal = new THREE.MeshStandardMaterial({ map: texNormal, roughness: 0.56, metalness: 0.06 });
  const matMoney = new THREE.MeshStandardMaterial({
    map: texMoney,
    roughness: 0.24,
    metalness: 0.65,
    emissive: '#92400e',
    emissiveIntensity: 0.24,
  });
  const matFire = new THREE.MeshStandardMaterial({
    map: texFire,
    roughness: 0.32,
    metalness: 0.15,
    emissive: '#f97316',
    emissiveIntensity: 0.65,
  });

  const ballGeo = new THREE.SphereGeometry(HERO_BALL_R, 24, 18);
  const ball = new THREE.Mesh(ballGeo, matNormal);
  ball.castShadow = true;
  group.add(ball);

  const haloGeo = new THREE.SphereGeometry(HERO_BALL_R * 1.38, 16, 12);
  const haloMat = new THREE.MeshBasicMaterial({
    color: '#fb923c',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  ball.add(halo);

  // Soft contact shadow disc projected on court floor
  const sc = document.createElement('canvas');
  sc.width = sc.height = 64;
  const sctx = sc.getContext('2d')!;
  const sg = sctx.createRadialGradient(32, 32, 4, 32, 32, 32);
  sg.addColorStop(0, 'rgba(10,14,24,0.58)');
  sg.addColorStop(0.65, 'rgba(10,14,24,0.22)');
  sg.addColorStop(1, 'rgba(10,14,24,0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 64, 64);
  const shadowTex = new THREE.CanvasTexture(sc);
  const shadowGeo = new THREE.PlaneGeometry(0.66, 0.66);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.7,
  });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.y = COURT_FLOOR_Y + 0.015;
  group.add(shadow);

  let currentSkin: 'normal' | 'moneyball' | 'fire' = 'normal';

  return {
    group,
    ball,
    shadow,
    halo,
    setSkin: (kind) => {
      if (kind === currentSkin) return;
      currentSkin = kind;
      ball.material = kind === 'moneyball' ? matMoney : kind === 'fire' ? matFire : matNormal;
      haloMat.color.setHex(kind === 'moneyball' ? 0xfde047 : 0xf97316);
      haloMat.opacity = kind === 'fire' ? 0.34 : kind === 'moneyball' ? 0.16 : 0;
    },
    setWorldPos: (x, y, z, spinRad, wingAngle) => {
      ball.position.set(x, y, z);
      ball.rotation.set(0, -wingAngle, -spinRad);
      const altitude = Math.max(0, y - (COURT_FLOOR_Y + HERO_BALL_R));
      const scale = Math.max(0.35, 1 - altitude * 0.12);
      shadow.position.set(x, COURT_FLOOR_Y + 0.015, z);
      shadow.scale.setScalar(scale);
      shadowMat.opacity = Math.max(0.14, 0.72 - altitude * 0.11);
    },
    dispose: () => {
      ballGeo.dispose();
      haloGeo.dispose();
      shadowGeo.dispose();
      matNormal.dispose();
      matMoney.dispose();
      matFire.dispose();
      haloMat.dispose();
      shadowMat.dispose();
      texNormal.dispose();
      texMoney.dispose();
      texFire.dispose();
      shadowTex.dispose();
    },
  };
}

export function createCourtEffects(): CourtEffectsHandle {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  // 1. 11 glowing aim preview beads
  const beadGeo = trackGeo(new THREE.SphereGeometry(0.068, 12, 8));
  const aimBeads: THREE.Mesh[] = [];
  for (let i = 0; i < 11; i++) {
    const m = new THREE.Mesh(
      beadGeo,
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xfffbeb,
          transparent: true,
          opacity: 0.75,
          depthWrite: false,
        }),
      ),
    );
    m.visible = false;
    group.add(m);
    aimBeads.push(m);
  }

  // 2. 18 ball flight trail spheres
  const trailGeo = trackGeo(new THREE.SphereGeometry(HERO_BALL_R * 0.75, 10, 8));
  const trailMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < 18; i++) {
    const m = new THREE.Mesh(
      trailGeo,
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xf97316,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    m.visible = false;
    group.add(m);
    trailMeshes.push(m);
  }

  // 3. Active shooter ground spot ring
  const spotRingGeo = trackGeo(new THREE.RingGeometry(0.46, 0.62, 32));
  spotRingGeo.rotateX(-Math.PI / 2);
  const spotRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const spotRing = new THREE.Mesh(spotRingGeo, spotRingMat);
  spotRing.position.y = COURT_FLOOR_Y + 0.018;
  group.add(spotRing);

  // 4. Spacebar 3D arc charge gauge beside shooter (billboarded toward camera, no cheat sweet-spot line)
  const chargeGroup = new THREE.Group();
  chargeGroup.visible = false;
  const chargeBgGeo = trackGeo(new THREE.RingGeometry(0.28, 0.36, 28, 1, -Math.PI * 0.7, Math.PI * 1.4));
  const chargeBgMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  chargeGroup.add(new THREE.Mesh(chargeBgGeo, chargeBgMat));

  const chargeFillSegs = 24;
  const chargeSegGeo = trackGeo(new THREE.PlaneGeometry(0.068, 0.085));
  const chargeSegs: THREE.Mesh[] = [];
  for (let i = 0; i < chargeFillSegs; i++) {
    const t = i / (chargeFillSegs - 1);
    const ang = -Math.PI * 0.7 + t * Math.PI * 1.4;
    const segMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const seg = new THREE.Mesh(chargeSegGeo, segMat);
    seg.position.set(Math.cos(ang) * 0.32, Math.sin(ang) * 0.32, 0.005);
    seg.rotation.z = ang + Math.PI / 2;
    chargeGroup.add(seg);
    chargeSegs.push(seg);
  }
  group.add(chargeGroup);

  // 5. Swish expanding shockwave ring at rim
  const swishGeo = trackGeo(new THREE.RingGeometry(0.28, 0.38, 28));
  swishGeo.rotateX(-Math.PI / 2);
  const swishMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const swishRing = new THREE.Mesh(swishGeo, swishMat);
  swishRing.position.set(HERO_RIM_X, HERO_RIM_Y - 0.05, COURT_CZ);
  swishRing.visible = false;
  group.add(swishRing);
  let swishLife = 0;

  // 6. Wind flow ribbons drifting smoothly across the shooting half-court
  const windRibbonGeo = trackGeo(new THREE.PlaneGeometry(1.45, 0.045));
  const windRibbons: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; baseY: number; baseZ: number; x: number }> = [];
  for (let i = 0; i < 7; i++) {
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.25,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const mesh = new THREE.Mesh(windRibbonGeo, mat);
    const x = -14.5 + i * 1.45;
    const baseY = 1.35 + (i % 3) * 0.92;
    const baseZ = COURT_CZ - 1.6 + (i % 4) * 1.05;
    mesh.position.set(x, baseY, baseZ);
    group.add(mesh);
    windRibbons.push({ mesh, mat, phase: i * 1.13, baseY, baseZ, x });
  }

  // 7. Dusk/Night warm court floodlight accents (zero shadow cost!)
  const floodLight = new THREE.PointLight('#ffe4b5', 0, 26, 1.5);
  floodLight.position.set(-10.5, 6.2, COURT_CZ);
  group.add(floodLight);

  const coneGeo = trackGeo(new THREE.ConeGeometry(3.8, 6.8, 16, 1, true));
  const coneMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const cones: THREE.Mesh[] = [];
  for (const [lx, lz] of [
    [-4.1, -33.9],
    [-4.1, -11.1],
  ] as const) {
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(lx - 1.4, 3.6, lz + (lz < COURT_CZ ? 1.8 : -1.8));
    cone.rotation.z = -0.34;
    cone.rotation.x = lz < COURT_CZ ? -0.34 : 0.34;
    group.add(cone);
    cones.push(cone);
  }

  // 8. Pooled 3D particles (sparks, confetti, fire)
  const MAX_PARTICLES = 96;
  const particleGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.06, 0.02));
  const particlePool: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; data: StreetballParticle | null }> = [];
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const mesh = new THREE.Mesh(particleGeo, mat);
    mesh.visible = false;
    group.add(mesh);
    particlePool.push({ mesh, mat, data: null });
  }
  let nextParticleSlot = 0;

  return {
    group,
    updateAimPreview: (pts, skin) => {
      const hex = skin === 'fire' ? 0xfb923c : skin === 'moneyball' ? 0xfde047 : 0xfffbeb;
      for (let i = 0; i < aimBeads.length; i++) {
        const bead = aimBeads[i];
        const pt = pts[i];
        if (!pt) {
          bead.visible = false;
          continue;
        }
        const frac = 1 - i / aimBeads.length;
        bead.visible = true;
        bead.position.set(pt.x, pt.y, pt.z);
        bead.scale.setScalar(0.55 + frac * 0.72);
        const mat = bead.material as THREE.MeshBasicMaterial;
        mat.color.setHex(hex);
        mat.opacity = 0.24 + frac * 0.68;
      }
    },
    updateTrail: (pts, skin) => {
      const hex = skin === 'fire' ? 0xfb923c : skin === 'moneyball' ? 0xfde047 : 0xf97316;
      const baseAlpha = skin === 'fire' ? 0.44 : skin === 'moneyball' ? 0.32 : 0.18;
      for (let i = 0; i < trailMeshes.length; i++) {
        const mesh = trailMeshes[i];
        const pt = pts[i];
        if (!pt) {
          mesh.visible = false;
          continue;
        }
        const frac = (i + 1) / pts.length;
        mesh.visible = true;
        mesh.position.set(pt.x, pt.y, pt.z);
        mesh.scale.setScalar(0.32 + frac * 0.62);
        const mat = mesh.material as THREE.MeshBasicMaterial;
        mat.color.setHex(hex);
        mat.opacity = frac * baseAlpha;
      }
    },
    updateSpotRing: (x, z, skin, elapsed, visible) => {
      spotRing.visible = visible;
      if (!visible) return;
      spotRing.position.set(x, COURT_FLOOR_Y + 0.02, z);
      const pulse = 0.94 + Math.sin(elapsed * 4.5) * 0.08;
      spotRing.scale.setScalar(pulse);
      spotRingMat.color.setHex(skin === 'moneyball' ? 0xfacc15 : skin === 'fire' ? 0xfb923c : 0xf97316);
      spotRingMat.opacity = 0.45 + Math.sin(elapsed * 4.5) * 0.14;
    },
    updateChargeArc: (x, y, z, camPos, charge, visible) => {
      chargeGroup.visible = visible;
      if (!visible) return;
      chargeGroup.position.set(x, y, z);
      chargeGroup.lookAt(camPos);
      const activeCount = Math.round(THREE.MathUtils.clamp(charge, 0, 1) * chargeSegs.length);
      for (let i = 0; i < chargeSegs.length; i++) {
        const seg = chargeSegs[i];
        seg.visible = i < activeCount;
        if (seg.visible) {
          const t = i / chargeSegs.length;
          const col = t > 0.78 ? 0xf97316 : t > 0.4 ? 0xfde047 : 0x38bdf8;
          (seg.material as THREE.MeshBasicMaterial).color.setHex(col);
        }
      }
    },
    updateWindRibbons: (wind, dt, elapsed) => {
      const mag = Math.abs(wind);
      const visible = mag >= 0.08;
      const dir = wind >= 0 ? 1 : -1;
      const speed = 1.6 + mag * 7.5;
      for (const r of windRibbons) {
        r.mesh.visible = visible;
        if (!visible) continue;
        r.x += dir * speed * dt;
        if (r.x > -4.8) r.x = -15.2;
        if (r.x < -15.2) r.x = -4.8;
        const waveY = Math.sin(elapsed * 3.4 + r.phase) * 0.14;
        r.mesh.position.set(r.x, r.baseY + waveY, r.baseZ);
        r.mesh.scale.set(0.65 + mag * 0.9, 1, 1);
        const edgeFade = Math.sin(((r.x + 15.2) / 10.4) * Math.PI);
        r.mat.opacity = Math.max(0, edgeFade * (0.12 + mag * 0.34));
      }
    },
    updateFloodlights: (nightFactor) => {
      floodLight.intensity = nightFactor * 14;
      coneMat.opacity = nightFactor * 0.095;
      for (const c of cones) c.visible = nightFactor > 0.15;
    },
    triggerSwishRing: (colorHex) => {
      swishMat.color.setHex(colorHex);
      swishLife = 0.45;
      swishRing.visible = true;
      swishRing.scale.setScalar(1);
      swishMat.opacity = 0.9;
    },
    spawnBurst: (x, y, z, colorHex, count, kind) => {
      for (let i = 0; i < count; i++) {
        const slot = particlePool[nextParticleSlot];
        nextParticleSlot = (nextParticleSlot + 1) % MAX_PARTICLES;
        const ang = Math.random() * Math.PI * 2;
        const elev = (Math.random() - 0.25) * 1.4;
        const spd = kind === 'flame' ? 0.5 + Math.random() * 0.9 : 1.1 + Math.random() * 2.8;
        const maxLife = kind === 'flame' ? 0.32 : 0.48 + Math.random() * 0.42;
        slot.data = {
          x: x + (Math.random() - 0.5) * 0.18,
          y: y + (Math.random() - 0.5) * 0.18,
          z: z + (Math.random() - 0.5) * 0.18,
          vx: Math.cos(ang) * spd,
          vy: kind === 'flame' ? 0.8 + Math.random() * 1.1 : Math.abs(elev) * spd + 0.65,
          vz: Math.sin(ang) * spd,
          life: maxLife,
          maxLife,
          size: kind === 'confetti' ? 1.25 : 0.75 + Math.random() * 0.65,
          color: colorHex,
          kind,
          rot: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 14,
        };
        slot.mat.color.setHex(colorHex);
        slot.mesh.visible = true;
      }
    },
    stepParticles: (dt) => {
      if (swishLife > 0) {
        swishLife = Math.max(0, swishLife - dt);
        const a = swishLife / 0.45;
        swishRing.scale.setScalar(1 + (1 - a) * 2.2);
        swishMat.opacity = a * 0.85;
        if (swishLife <= 0) swishRing.visible = false;
      }

      for (const slot of particlePool) {
        const p = slot.data;
        if (!p) continue;
        p.life -= dt;
        if (p.life <= 0) {
          slot.data = null;
          slot.mesh.visible = false;
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.kind !== 'flame') p.vy -= 5.8 * dt;
        p.rot += p.rotSpeed * dt;
        const a = p.life / p.maxLife;
        slot.mesh.position.set(p.x, p.y, p.z);
        slot.mesh.rotation.set(p.rot, p.rot * 0.7, p.rot * 0.4);
        slot.mesh.scale.setScalar(p.size * (0.35 + a * 0.75));
        slot.mat.opacity = a;
      }
    },
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
