import * as THREE from 'three';
import { DIORAMA_COURT } from '@aitown/shared';
import { VRM_MODELS } from '../engine/vrmFigure.js';
import {
  BOARD_BOTTOM,
  BOARD_TOP,
  BOARD_X,
  GROUND_Y,
  RIM_X,
  RIM_Y,
  type DuelMode,
} from './streetballSim.js';

export const COURT_FLOOR_Y = 0.21;
export const COURT_CZ = DIORAMA_COURT.cz;
export const EAST_HOOP_BASE_X = DIORAMA_COURT.cx + (DIORAMA_COURT.w / 2 - 0.85);
export const HERO_RIM_Y = 3.26;
export const SIM_SCALE = (HERO_RIM_Y - COURT_FLOOR_Y) / (GROUND_Y - RIM_Y);
export const HERO_RIM_X = -6.22;
export const HERO_BOARD_X = HERO_RIM_X + (BOARD_X - RIM_X) * SIM_SCALE;
// Realistic visual proportions (~1.2x real FIBA for broadcast readability) preserving exact 16/28 ball-to-rim ratio
export const HERO_RIM_RADIUS = 0.265;
export const HERO_BALL_R = 0.148;

/** Distinct high-detail VRM models for 1v1 rivals matching each rival's persona (zero overlap with VRM_STREETBALL_PLAYERS). */
export const RIVAL_VRM_URLS: Record<DuelMode, { url: string; heightM: number }> = {
  duel_easy: { url: VRM_MODELS.sakuradaFumiriya, heightM: 1.75 },
  duel_medium: { url: VRM_MODELS.vita, heightM: 1.71 },
  duel_hard: { url: VRM_MODELS.victoriaRubin, heightM: 1.76 },
};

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

export interface BasketballMeshHandle {
  group: THREE.Group;
  ball: THREE.Mesh;
  halo: THREE.Mesh;
  matNormal: THREE.MeshStandardMaterial;
  matMoney: THREE.MeshStandardMaterial;
  setSkin: (kind: 'normal' | 'moneyball' | 'fire') => void;
  setWorldPos: (x: number, y: number, z: number, spinRad: number, wingAngle: number) => void;
  dispose: () => void;
}

export interface BallRackHandle {
  group: THREE.Group;
  /** Sync remaining visible balls (0..5) and whether this rack is the chosen all-moneyball rack. */
  syncBalls: (remaining: number, isAllMoney: boolean, isActive: boolean) => void;
  dispose: () => void;
}

export interface CourtEffectsHandle {
  group: THREE.Group;
  updateAimPreview: (pts: Array<{ x: number; y: number; z: number }>, skin: 'normal' | 'moneyball' | 'fire') => void;
  updateChargeArc: (
    x: number,
    y: number,
    z: number,
    camPos: THREE.Vector3,
    charge: number,
    visible: boolean,
  ) => void;
  updateFloodlights: (nightFactor: number) => void;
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
  ctx.fillStyle = '#fef3c7';
  for (let r = 0; r <= rows; r++) {
    for (let col = 0; col <= cols; col++) {
      ctx.beginPath();
      ctx.arc(col * dx + (r % 2 === 0 ? 0 : dx * 0.5), r * dy, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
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

  const addBar = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), frameMat);
    m.position.set(x, y, z);
    group.add(m);
  };
  addBar(0.08, 0.06, boardW + 0.06, HERO_BOARD_X, boardCenterY + boardH / 2, COURT_CZ);
  addBar(0.08, 0.06, boardW + 0.06, HERO_BOARD_X, boardCenterY - boardH / 2, COURT_CZ);
  addBar(0.08, boardH + 0.06, 0.06, HERO_BOARD_X, boardCenterY, COURT_CZ - boardW / 2);
  addBar(0.08, boardH + 0.06, 0.06, HERO_BOARD_X, boardCenterY, COURT_CZ + boardW / 2);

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

  const rimPivot = new THREE.Group();
  rimPivot.position.set(HERO_BOARD_X - 0.03, HERO_RIM_Y, COURT_CZ);
  group.add(rimPivot);

  const rimOffset = HERO_RIM_X - (HERO_BOARD_X - 0.03);
  const rimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#f97316',
      emissive: '#7c2d12',
      emissiveIntensity: 0.15,
      roughness: 0.32,
      metalness: 0.55,
    }),
  );

  const bracket = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(Math.abs(rimOffset) - HERO_RIM_RADIUS + 0.08, 0.09, 0.14)),
    rimMat,
  );
  bracket.position.set((rimOffset + HERO_RIM_RADIUS) * 0.5, -0.02, 0);
  rimPivot.add(bracket);

  const rimTorus = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(HERO_RIM_RADIUS - 0.015, 0.024, 10, 28)), rimMat);
  rimTorus.rotation.x = Math.PI / 2;
  rimTorus.position.set(rimOffset, 0, 0);
  rimTorus.castShadow = true;
  rimPivot.add(rimTorus);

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
      rimPivot.rotation.z = THREE.MathUtils.clamp(rimFlexY * 0.08, -0.14, 0.14);
      rimPivot.rotation.y = THREE.MathUtils.clamp(rimFlexX * 0.04, -0.08, 0.08);
      flashMat.opacity = backboardFlash * 0.52;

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

      const posAttr = netGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const breeze = Math.sin(elapsed * 2.4) * 0.014;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = netBasePos[i * 3];
        const by = netBasePos[i * 3 + 1];
        const bz = netBasePos[i * 3 + 2];
        const t = THREE.MathUtils.clamp((netHeight / 2 - by) / netHeight, 0, 1);
        const t2 = t * t;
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

function makeBasketballTexture(kind: 'normal' | 'moneyball' | 'fire'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  if (kind === 'moneyball') {
    // Classic NBA tricolor moneyball: gold + crimson + crisp white panels
    const bands = ['#dc2626', '#f8fafc', '#f59e0b', '#f8fafc'];
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = bands[i];
      ctx.fillRect(i * 128, 0, 128, 256);
    }
  } else {
    const base = kind === 'fire' ? ['#fef9c3', '#fb923c', '#c2410c'] : ['#fb923c', '#ea580c', '#9a3412'];
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, base[0]);
    grad.addColorStop(0.5, base[1]);
    grad.addColorStop(1, base[2]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);
  }

  ctx.fillStyle = kind === 'moneyball' ? 'rgba(15,23,42,0.08)' : 'rgba(67,20,7,0.13)';
  for (let y = 4; y < 256; y += 6) {
    for (let x = y % 12 === 0 ? 3 : 0; x < 512; x += 6) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  ctx.strokeStyle = kind === 'moneyball' ? '#1e293b' : '#1c1917';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(512, 128);
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.moveTo(384, 0);
  ctx.lineTo(384, 256);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, 128);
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
    roughness: 0.34,
    metalness: 0.22,
    emissive: '#92400e',
    emissiveIntensity: 0.14,
  });
  const matFire = new THREE.MeshStandardMaterial({
    map: texFire,
    roughness: 0.32,
    metalness: 0.15,
    emissive: '#f97316',
    emissiveIntensity: 0.52,
  });

  const ballGeo = new THREE.SphereGeometry(HERO_BALL_R, 24, 18);
  const ball = new THREE.Mesh(ballGeo, matNormal);
  ball.castShadow = true;
  group.add(ball);

  const haloGeo = new THREE.SphereGeometry(HERO_BALL_R * 1.32, 16, 12);
  const haloMat = new THREE.MeshBasicMaterial({
    color: '#fb923c',
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  ball.add(halo);

  let currentSkin: 'normal' | 'moneyball' | 'fire' = 'normal';

  return {
    group,
    ball,
    halo,
    matNormal,
    matMoney,
    setSkin: (kind) => {
      if (kind === currentSkin) return;
      currentSkin = kind;
      ball.material = kind === 'moneyball' ? matMoney : kind === 'fire' ? matFire : matNormal;
      haloMat.color.setHex(kind === 'moneyball' ? 0xfde047 : 0xf97316);
      haloMat.opacity = kind === 'fire' ? 0.2 : kind === 'moneyball' ? 0.08 : 0;
    },
    setWorldPos: (x, y, z, spinRad, wingAngle) => {
      ball.position.set(x, y, z);
      ball.rotation.set(0, -wingAngle, -spinRad);
    },
    dispose: () => {
      ballGeo.dispose();
      haloGeo.dispose();
      matNormal.dispose();
      matMoney.dispose();
      matFire.dispose();
      haloMat.dispose();
      texNormal.dispose();
      texMoney.dispose();
      texFire.dispose();
    },
  };
}

/** Realistic wheeled NBA Three-Point Contest ball rack holding up to 5 physical basketballs. */
export function createBallRack(
  matNormal: THREE.MeshStandardMaterial,
  matMoney: THREE.MeshStandardMaterial,
): BallRackHandle {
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

  const frameMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.42, metalness: 0.72 }));
  const accentMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3, metalness: 0.65 }));
  const wheelMat = trackMat(new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.85 }));

  const rackLen = 1.56;
  const rackH = 0.84;
  const railGap = 0.16;

  // Two parallel top cradle rails + lower tie bar
  const railGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.018, rackLen, 8));
  railGeo.rotateZ(Math.PI / 2);
  for (const rz of [-railGap / 2, railGap / 2]) {
    const rail = new THREE.Mesh(railGeo, accentMat);
    rail.position.set(0, rackH, rz);
    rail.castShadow = true;
    group.add(rail);
  }

  const lowerBar = new THREE.Mesh(railGeo, frameMat);
  lowerBar.position.set(0, 0.24, 0);
  group.add(lowerBar);

  // Side uprights + base feet + 4 caster wheels
  const legGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.02, rackH - 0.06, 8));
  const footGeo = trackGeo(new THREE.BoxGeometry(0.05, 0.04, 0.42));
  const wheelGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.024, 10));
  wheelGeo.rotateX(Math.PI / 2);

  for (const sx of [-rackLen / 2 + 0.06, rackLen / 2 - 0.06]) {
    const leg = new THREE.Mesh(legGeo, frameMat);
    leg.position.set(sx, (rackH + 0.06) / 2, 0);
    leg.castShadow = true;
    group.add(leg);

    const foot = new THREE.Mesh(footGeo, frameMat);
    foot.position.set(sx, 0.08, 0);
    group.add(foot);

    for (const wz of [-0.17, 0.17]) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.position.set(sx, 0.036, wz);
      group.add(wheel);
    }
  }

  // 5 basketball slots seated cleanly along the top cradle rails
  const slotBallGeo = trackGeo(new THREE.SphereGeometry(HERO_BALL_R, 16, 12));
  const balls: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const bx = -0.6 + i * 0.3;
    const b = new THREE.Mesh(slotBallGeo, i === 4 ? matMoney : matNormal);
    b.position.set(bx, rackH + HERO_BALL_R * 0.86, 0);
    b.rotation.set(0.3 * i, 0.6 * i, 0.2 * i);
    b.castShadow = true;
    group.add(b);
    balls.push(b);
  }

  return {
    group,
    syncBalls: (remaining, isAllMoney, isActive) => {
      // Balls are drawn from index 0 -> 4 (last ball #4 is always the moneyball)
      const taken = Math.max(0, Math.min(5, 5 - remaining));
      for (let i = 0; i < 5; i++) {
        const b = balls[i];
        b.visible = i >= taken;
        b.material = isAllMoney || i === 4 ? matMoney : matNormal;
      }
      // Subtle golden sheen on rail bars for the player's chosen all-moneyball rack
      accentMat.color.setHex(isAllMoney ? 0xfbbf24 : isActive ? 0xf8fafc : 0x94a3b8);
      accentMat.emissive.setHex(isAllMoney ? 0x78350f : 0x000000);
      accentMat.emissiveIntensity = isAllMoney ? 0.35 : 0;
    },
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

/** Minimal realistic court overlays: drag aim beads, Spacebar 3D arc gauge, and night floodlights. */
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

  // 1. 11 subtle aim preview beads (only shown while dragging)
  const beadGeo = trackGeo(new THREE.SphereGeometry(0.052, 12, 8));
  const aimBeads: THREE.Mesh[] = [];
  for (let i = 0; i < 11; i++) {
    const m = new THREE.Mesh(
      beadGeo,
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xfffbeb,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        }),
      ),
    );
    m.visible = false;
    group.add(m);
    aimBeads.push(m);
  }

  // 2. Spacebar 3D arc charge gauge beside shooter (billboarded toward camera)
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

  // 3. Dusk/Night warm court floodlight (zero shadow cost)
  const floodLight = new THREE.PointLight('#ffe4b5', 0, 26, 1.5);
  floodLight.position.set(-10.5, 6.2, COURT_CZ);
  group.add(floodLight);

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
    updateFloodlights: (nightFactor) => {
      floodLight.intensity = nightFactor * 14;
    },
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
