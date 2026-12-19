import * as THREE from 'three';
import { ThreeResourcePool, type DioramaTimeOfDay } from './dioramaPalette.js';
import { createVividSkyDome, type VividSkyDomeHandle } from './parkourAssets.js';
import {
  KART_ASPHALT_HALF_W,
  KART_CIRCUIT,
  KART_COASTER_CIRCUIT,
  KART_COASTER_WALL_HALF_W,
  KART_ROAD_Y,
  KART_WALL_HALF_W,
  SKY_COASTER_RAMPS,
  getKartBoostPads,
  getKartStartS,
  getKartWallHalfW,
  sampleKartTrack,
  type DriftTier,
  type KartPresetId,
  type KartPresetSpec,
  type KartTrackId,
} from './kartPhysics.js';

function makeCanvasTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeat = false,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  return tex;
}

/** 将 ExtrudeGeometry 的原始世界尺寸 UV 归一化到 [0..1]，防止程序化贴图拉伸错位 */
function normalizeGeoUV(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const uv = geo.getAttribute('uv');
  if (!uv || !geo.boundingBox) return geo;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const du = Math.max(1e-5, maxU - minU);
  const dv = Math.max(1e-5, maxV - minV);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) - minU) / du, (uv.getY(i) - minV) / dv);
  }
  uv.needsUpdate = true;
  return geo;
}

/** 用 LatheGeometry 车出圆肩宽胎轮廓（轴向沿 Y，调用处绕 Z 转 90° 即成车轮） */
function makeSculptedTireGeo(radius: number, width: number): THREE.LatheGeometry {
  const hw = width * 0.5;
  const rimR = radius * 0.54;
  const pts = [
    new THREE.Vector2(rimR, -hw * 0.94),
    new THREE.Vector2(radius * 0.88, -hw),
    new THREE.Vector2(radius * 0.985, -hw * 0.8),
    new THREE.Vector2(radius, -hw * 0.45),
    new THREE.Vector2(radius, hw * 0.45),
    new THREE.Vector2(radius * 0.985, hw * 0.8),
    new THREE.Vector2(radius * 0.88, hw),
    new THREE.Vector2(rimR, hw * 0.94),
    new THREE.Vector2(rimR, -hw * 0.94),
  ];
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** 流线型 F1 鼻锥 + 前翼一体挤出壳体（面朝 +Z） */
function makeNoseHullGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.34, -0.78);
  s.lineTo(0.34, -0.78);
  s.quadraticCurveTo(0.39, -0.2, 0.31, 0.38);
  s.quadraticCurveTo(0.24, 0.88, 0.08, 1.05);
  s.quadraticCurveTo(0.0, 1.1, -0.08, 1.05);
  s.quadraticCurveTo(-0.24, 0.88, -0.31, 0.38);
  s.quadraticCurveTo(-0.39, -0.2, -0.34, -0.78);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.07,
    bevelSegments: 4,
    curveSegments: 14,
  });
  // 将 XY 平面放平到 XZ（+Y 映射到 +Z 车头方向）
  geo.rotateX(Math.PI / 2);
  normalizeGeoUV(geo);
  geo.computeVertexNormals();
  return geo;
}

/** 倒角流线侧箱（Sidepod） */
function makeSidepodGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.14, -0.52);
  s.lineTo(0.14, -0.52);
  s.quadraticCurveTo(0.19, -0.05, 0.14, 0.44);
  s.quadraticCurveTo(0.06, 0.56, -0.09, 0.5);
  s.quadraticCurveTo(-0.17, 0.1, -0.14, -0.52);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geo.rotateX(Math.PI / 2);
  normalizeGeoUV(geo);
  geo.computeVertexNormals();
  return geo;
}

/** 倒角前扰流翼与后双层尾翼板 */
function makeWingGeo(width: number, chord: number, thickness: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hc = chord * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw + 0.05, -hc);
  s.lineTo(hw - 0.05, -hc);
  s.quadraticCurveTo(hw, -hc, hw, -hc + 0.05);
  s.lineTo(hw * 0.96, hc - 0.04);
  s.quadraticCurveTo(hw * 0.94, hc, hw * 0.88, hc);
  s.lineTo(-hw * 0.88, hc);
  s.quadraticCurveTo(-hw * 0.94, hc, -hw * 0.96, hc - 0.04);
  s.lineTo(-hw, -hc + 0.05);
  s.quadraticCurveTo(-hw, -hc, -hw + 0.05, -hc);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 3,
  });
  geo.rotateX(Math.PI / 2);
  normalizeGeoUV(geo);
  geo.computeVertexNormals();
  return geo;
}

export interface KartRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  driverMount: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheels: THREE.Object3D[];
  steeringWheelPivot: THREE.Group;
  flameLeft: THREE.Group;
  flameRight: THREE.Group;
  flameCoreMat: THREE.MeshBasicMaterial;
  flameOuterMat: THREE.MeshBasicMaterial;
  brakeLightMat: THREE.MeshBasicMaterial;
  draftLines: THREE.Group;
  setVisuals: (params: {
    steerVisual: number;
    wheelSpin: number;
    hopY: number;
    rollRad: number;
    curbJoltY: number;
    braking: boolean;
    boostKind: 'none' | 'mt1' | 'mt2' | 'mt3' | 'nitro' | 'pad' | 'trick';
    drafting: boolean;
    ghost?: boolean;
    trickPitchRad?: number;
    elapsed: number;
  }) => void;
}

export interface GhostKartRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  nameplate: THREE.Sprite;
  setLabel: (label: string, accentHex: string) => void;
}

export interface RaceEnvironmentHandle {
  signalLightMats: THREE.MeshBasicMaterial[];
  updateAnimatedTextures: (dt: number) => void;
}

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale0: number;
  scale1: number;
  r: number;
  g: number;
  b: number;
}

const MAX_SKIDS = 180;
const MAX_PARTICLES = 140;

const _tmpMatrix = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();
const _tmpColor = new THREE.Color();

export class KartAssets extends ThreeResourcePool {
  private readonly skyDomeHandle: VividSkyDomeHandle;

  // 共享车体几何与通用材质
  private readonly noseGeo: THREE.BufferGeometry;
  private readonly sidepodGeo: THREE.BufferGeometry;
  private readonly frontWingGeo: THREE.BufferGeometry;
  private readonly rearWingGeo: THREE.BufferGeometry;
  private readonly rearWingUpperGeo: THREE.BufferGeometry;
  private readonly frontTireGeo: THREE.BufferGeometry;
  private readonly rearTireGeo: THREE.BufferGeometry;
  private readonly rimHubGeo: THREE.CylinderGeometry;
  private readonly rimSpokeGeo: THREE.BoxGeometry;
  private readonly rollBarGeo: THREE.TubeGeometry;
  private readonly exhaustGeo: THREE.CylinderGeometry;
  private readonly steeringRingGeo: THREE.TorusGeometry;
  private readonly flameCoreGeo: THREE.ConeGeometry;
  private readonly flameOuterGeo: THREE.ConeGeometry;

  private readonly tireMat: THREE.MeshStandardMaterial;
  private readonly carbonMat: THREE.MeshStandardMaterial;
  private readonly chromeMat: THREE.MeshStandardMaterial;
  private readonly darkSeatMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshBasicMaterial;
  private readonly liveryMats = new Map<KartPresetId, THREE.MeshStandardMaterial>();

  // 赛事临时设施共享贴图
  private readonly chevronTexLeft: THREE.CanvasTexture;
  private readonly chevronTexRight: THREE.CanvasTexture;
  private readonly boostPadTex: THREE.CanvasTexture;
  private readonly kerbTex: THREE.CanvasTexture;
  private readonly checkeredTex: THREE.CanvasTexture;
  private readonly gantrySignTex: THREE.CanvasTexture;

  // 零 GC InstancedMesh 特效池
  readonly skidMesh: THREE.InstancedMesh;
  readonly particleMesh: THREE.InstancedMesh;
  private skidCursor = 0;
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;

  constructor() {
    super();
    const { g, m, t } = this;

    this.skyDomeHandle = createVividSkyDome(440);

    // 1. 共享车体倒角几何（1:1 真成人竞速卡丁车：长 ~2.0m × 宽 1.38m，轮径前 32cm / 后 37cm，配合 1.70m 真人车手）
    this.noseGeo = g(makeNoseHullGeo());
    this.noseGeo.scale(0.88, 0.82, 0.88);
    this.sidepodGeo = g(makeSidepodGeo());
    this.sidepodGeo.scale(0.88, 0.82, 0.88);
    this.frontWingGeo = g(makeWingGeo(1.12, 0.24, 0.038));
    this.rearWingGeo = g(makeWingGeo(1.12, 0.22, 0.035));
    this.rearWingUpperGeo = g(makeWingGeo(1.08, 0.13, 0.025));
    this.frontTireGeo = g(makeSculptedTireGeo(0.16, 0.15));
    this.rearTireGeo = g(makeSculptedTireGeo(0.185, 0.21));
    this.rimHubGeo = g(new THREE.CylinderGeometry(0.082, 0.082, 0.16, 14));
    this.rimHubGeo.rotateZ(Math.PI / 2);
    this.rimSpokeGeo = g(new THREE.BoxGeometry(0.022, 0.022, 0.15));
    this.exhaustGeo = g(new THREE.CylinderGeometry(0.04, 0.048, 0.34, 12));
    this.steeringRingGeo = g(new THREE.TorusGeometry(0.145, 0.02, 8, 20));
    this.flameCoreGeo = g(new THREE.ConeGeometry(0.06, 0.48, 10));
    this.flameCoreGeo.rotateX(-Math.PI / 2);
    this.flameCoreGeo.translate(0, 0, -0.24);
    this.flameOuterGeo = g(new THREE.ConeGeometry(0.1, 0.72, 10));
    this.flameOuterGeo.rotateX(-Math.PI / 2);
    this.flameOuterGeo.translate(0, 0, -0.35);

    // 贴合 1.70m 车手肩背的流线防滚架
    const hoopCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.3, 0.22, -0.45),
      new THREE.Vector3(-0.28, 0.64, -0.49),
      new THREE.Vector3(0, 0.76, -0.51),
      new THREE.Vector3(0.28, 0.64, -0.49),
      new THREE.Vector3(0.3, 0.22, -0.45),
    ]);
    this.rollBarGeo = g(new THREE.TubeGeometry(hoopCurve, 18, 0.024, 8, false));

    // 2. 共享通用材质
    const carbonTex = t(
      makeCanvasTex(
        64,
        64,
        (ctx, w, h) => {
          ctx.fillStyle = '#141923';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#252f40';
          for (let y = 0; y < h; y += 8) {
            for (let x = 0; x < w; x += 8) {
              if (((x + y) / 8) % 2 === 0) ctx.fillRect(x, y, 6, 4);
            }
          }
        },
        true,
      ),
    );
    carbonTex.repeat.set(3, 3);

    this.tireMat = m(new THREE.MeshStandardMaterial({ color: '#11141a', roughness: 0.88, metalness: 0.05 }));
    this.carbonMat = m(new THREE.MeshStandardMaterial({ map: carbonTex, roughness: 0.42, metalness: 0.35 }));
    this.chromeMat = m(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.2, metalness: 0.85 }));
    this.darkSeatMat = m(new THREE.MeshStandardMaterial({ color: '#1e2430', roughness: 0.75, metalness: 0.1 }));
    this.headlightMat = m(new THREE.MeshBasicMaterial({ color: '#fef9c3' }));

    // 3. 赛事贴图（流动导向箭头、加速带、红白路肩、黑白格、起点灯箱）
    const makeChevronTex = (pointRight: boolean) =>
      t(
        makeCanvasTex(
          256,
          128,
          (ctx, w, h) => {
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, w, h);
            // 上下警示霓虹边条
            ctx.fillStyle = '#f59e0b';
            ctx.fillRect(0, 0, w, 14);
            ctx.fillRect(0, h - 14, w, 14);
            // 发光导向箭头
            const grad = ctx.createLinearGradient(0, 0, w, 0);
            grad.addColorStop(0, '#fbbf24');
            grad.addColorStop(0.5, '#38bdf8');
            grad.addColorStop(1, '#fbbf24');
            ctx.fillStyle = grad;
            for (let cx = 32; cx < w; cx += 64) {
              ctx.beginPath();
              if (pointRight) {
                ctx.moveTo(cx - 18, 24);
                ctx.lineTo(cx + 8, 24);
                ctx.lineTo(cx + 28, h / 2);
                ctx.lineTo(cx + 8, h - 24);
                ctx.lineTo(cx - 18, h - 24);
                ctx.lineTo(cx + 2, h / 2);
              } else {
                ctx.moveTo(cx + 18, 24);
                ctx.lineTo(cx - 8, 24);
                ctx.lineTo(cx - 28, h / 2);
                ctx.lineTo(cx - 8, h - 24);
                ctx.lineTo(cx + 18, h - 24);
                ctx.lineTo(cx - 2, h / 2);
              }
              ctx.closePath();
              ctx.fill();
            }
          },
          true,
        ),
      );
    this.chevronTexRight = makeChevronTex(true);
    this.chevronTexLeft = makeChevronTex(false);

    this.boostPadTex = t(
      makeCanvasTex(
        128,
        256,
        (ctx, w, h) => {
          ctx.fillStyle = '#071426';
          ctx.fillRect(0, 0, w, h);
          // 两侧荧光导轨
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(0, 0, 10, h);
          ctx.fillRect(w - 10, 0, 10, h);
          // 连续前进霓虹箭纹
          for (let y = 24; y < h; y += 64) {
            const g2 = ctx.createLinearGradient(0, y - 16, 0, y + 28);
            g2.addColorStop(0, '#fde047');
            g2.addColorStop(0.5, '#22d3ee');
            g2.addColorStop(1, '#0284c7');
            ctx.fillStyle = g2;
            ctx.beginPath();
            ctx.moveTo(18, y + 26);
            ctx.lineTo(w / 2, y - 18);
            ctx.lineTo(w - 18, y + 26);
            ctx.lineTo(w - 18, y + 42);
            ctx.lineTo(w / 2, y - 2);
            ctx.lineTo(18, y + 42);
            ctx.closePath();
            ctx.fill();
          }
        },
        true,
      ),
    );

    this.kerbTex = t(
      makeCanvasTex(
        128,
        64,
        (ctx, w, h) => {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#dc2626';
          ctx.fillRect(0, 0, w / 2, h);
          ctx.fillStyle = 'rgba(15,23,42,0.18)';
          ctx.fillRect(0, h - 8, w, 8);
        },
        true,
      ),
    );
    this.kerbTex.repeat.set(6, 1);

    this.checkeredTex = t(
      makeCanvasTex(
        256,
        64,
        (ctx, w, h) => {
          const sq = 16;
          for (let y = 0; y < h; y += sq) {
            for (let x = 0; x < w; x += sq) {
              ctx.fillStyle = ((x / sq + y / sq) & 1) === 0 ? '#f8fafc' : '#0f172a';
              ctx.fillRect(x, y, sq, sq);
            }
          }
        },
        true,
      ),
    );

    this.gantrySignTex = t(
      makeCanvasTex(512, 128, (ctx, w, h) => {
        const bg = ctx.createLinearGradient(0, 0, w, 0);
        bg.addColorStop(0, '#0f172a');
        bg.addColorStop(0.5, '#1e293b');
        bg.addColorStop(1, '#0f172a');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 6;
        ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = '#fde68a';
        ctx.font = '900 44px "Noto Sans SC", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🏎️ 蓉城卡丁车 · 起点 / 终点', w / 2, h / 2 + 2);
      }),
    );

    // 4. 零 GC 胎印池 & 火花/胎烟粒子池
    const skidGeo = g(new THREE.PlaneGeometry(0.24, 0.72));
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = m(
      new THREE.MeshBasicMaterial({
        color: '#0f172a',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKIDS);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;

    const particleGeo = g(new THREE.IcosahedronGeometry(0.11, 0));
    const particleMat = m(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    this.particleMesh = new THREE.InstancedMesh(particleGeo, particleMat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.renderOrder = 6;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        life: 0,
        maxLife: 1,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale0: 1,
        scale1: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }
    this.clearEffects();
  }

  get skyDome(): THREE.Mesh {
    return this.skyDomeHandle.mesh;
  }

  setSkyTime(time: DioramaTimeOfDay): void {
    this.skyDomeHandle.setTime(time);
  }

  private getLiveryMaterial(preset: KartPresetSpec): THREE.MeshStandardMaterial {
    const cached = this.liveryMats.get(preset.id);
    if (cached) return cached;

    const tex = this.t(
      makeCanvasTex(256, 256, (ctx, w, h) => {
        ctx.fillStyle = preset.bodyHex;
        ctx.fillRect(0, 0, w, h);

        // 中心竞速双条纹
        ctx.fillStyle = preset.secondaryHex;
        ctx.fillRect(w * 0.42, 0, w * 0.16, h);
        ctx.fillStyle = preset.stripeHex;
        ctx.fillRect(w * 0.37, 0, w * 0.04, h);
        ctx.fillRect(w * 0.59, 0, w * 0.04, h);

        // 侧边流线色块
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.beginPath();
        ctx.moveTo(0, h * 0.25);
        ctx.lineTo(w * 0.28, h * 0.52);
        ctx.lineTo(w * 0.28, h * 0.72);
        ctx.lineTo(0, h * 0.48);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(w, h * 0.25);
        ctx.lineTo(w * 0.72, h * 0.52);
        ctx.lineTo(w * 0.72, h * 0.72);
        ctx.lineTo(w, h * 0.48);
        ctx.closePath();
        ctx.fill();

        // 白色圆形赛号徽章
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.66, 36, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = preset.secondaryHex;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.font = '900 34px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(preset.numberLabel, w * 0.5, h * 0.67);
      }),
    );

    const mat = this.m(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.28,
        metalness: 0.25,
      }),
    );
    this.liveryMats.set(preset.id, mat);
    return mat;
  }

  /** 装配一辆精雕流线 3D 卡丁车（约长 2.25m × 宽 1.42m × 高 0.92m，面朝 +Z） */
  createKartRig(preset: KartPresetSpec): KartRig {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const liveryMat = this.getLiveryMaterial(preset);
    const accentMat = this.m(
      new THREE.MeshStandardMaterial({
        color: preset.stripeHex,
        roughness: 0.3,
        metalness: 0.35,
      }),
    );
    const rimMat = this.m(
      new THREE.MeshStandardMaterial({
        color: preset.stripeHex,
        roughness: 0.22,
        metalness: 0.78,
      }),
    );

    // 1. 碳纤维低趴底盘托盘（离地 ~6cm，长 1.70m）
    const pan = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.84, 0.06, 1.7)), this.carbonMat);
    pan.position.set(0, 0.09, 0.02);
    bodyGroup.add(pan);

    // 2. 流线倒角主鼻锥壳体
    const nose = new THREE.Mesh(this.noseGeo, liveryMat);
    nose.position.set(0, 0.3, 0.04);
    bodyGroup.add(nose);

    // 3. 左右流线侧箱（Sidepods）与进气口
    for (const side of [-1, 1] as const) {
      const pod = new THREE.Mesh(this.sidepodGeo, liveryMat);
      pod.position.set(side * 0.43, 0.3, -0.04);
      bodyGroup.add(pod);

      const intake = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.15, 0.11, 0.07)), this.carbonMat);
      intake.position.set(side * 0.43, 0.21, 0.43);
      bodyGroup.add(intake);
    }

    // 4. 倒角前扰流翼 + 端板 + 双头灯
    const fWing = new THREE.Mesh(this.frontWingGeo, accentMat);
    fWing.position.set(0, 0.14, 0.92);
    bodyGroup.add(fWing);

    for (const side of [-1, 1] as const) {
      const endPlate = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.03, 0.13, 0.26)), this.carbonMat);
      endPlate.position.set(side * 0.56, 0.16, 0.91);
      bodyGroup.add(endPlate);

      const lamp = new THREE.Mesh(this.g(new THREE.SphereGeometry(0.044, 10, 8)), this.headlightMat);
      lamp.scale.set(1.2, 0.75, 0.8);
      lamp.position.set(side * 0.19, 0.32, 0.84);
      bodyGroup.add(lamp);
    }

    // 5. 座舱桶椅 + 前倾仪表台 + 透明小风挡 + 金属防滚架
    const seatBase = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.42, 0.08, 0.42)), this.darkSeatMat);
    seatBase.position.set(0, 0.15, -0.15);
    bodyGroup.add(seatBase);

    const seatBack = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.4, 0.4, 0.08)), this.darkSeatMat);
    seatBack.position.set(0, 0.37, -0.35);
    seatBack.rotation.x = -0.18;
    bodyGroup.add(seatBack);

    const dash = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.42, 0.17, 0.2)), this.carbonMat);
    dash.position.set(0, 0.39, 0.32);
    dash.rotation.x = -0.35;
    bodyGroup.add(dash);

    const windscreen = new THREE.Mesh(
      this.g(new THREE.BoxGeometry(0.38, 0.14, 0.025)),
      this.m(
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          transparent: true,
          opacity: 0.42,
          roughness: 0.12,
          metalness: 0.2,
        }),
      ),
    );
    windscreen.position.set(0, 0.5, 0.38);
    windscreen.rotation.x = -0.62;
    bodyGroup.add(windscreen);

    const rollBar = new THREE.Mesh(this.rollBarGeo, this.chromeMat);
    bodyGroup.add(rollBar);

    // 6. 可旋转三辐方向盘（对齐 1.70m 车手坐姿双手高度 ~0.53m）
    const steeringCol = new THREE.Mesh(
      this.g(new THREE.CylinderGeometry(0.022, 0.026, 0.3, 8)),
      this.carbonMat,
    );
    steeringCol.position.set(0, 0.46, 0.23);
    steeringCol.rotation.x = 1.05;
    bodyGroup.add(steeringCol);

    const steeringWheelPivot = new THREE.Group();
    steeringWheelPivot.position.set(0, 0.54, 0.13);
    steeringWheelPivot.rotation.x = -0.45;
    const swRing = new THREE.Mesh(this.steeringRingGeo, this.darkSeatMat);
    steeringWheelPivot.add(swRing);
    for (let k = 0; k < 3; k++) {
      const spoke = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.022, 0.13, 0.018)), accentMat);
      const a = (k * Math.PI * 2) / 3;
      spoke.position.set(Math.sin(a) * 0.06, Math.cos(a) * 0.06, 0);
      spoke.rotation.z = -a;
      steeringWheelPivot.add(spoke);
    }
    bodyGroup.add(steeringWheelPivot);

    // 7. 后置引擎罩 + 低趴双层尾翼（y=0.52~0.61m，露出 1.70m 车手完整上身与肩部） + 双排气管
    const engineCover = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.48, 0.24, 0.46)), liveryMat);
    engineCover.position.set(0, 0.26, -0.64);
    bodyGroup.add(engineCover);

    const wingMain = new THREE.Mesh(this.rearWingGeo, liveryMat);
    wingMain.position.set(0, 0.52, -0.86);
    wingMain.rotation.x = 0.14;
    bodyGroup.add(wingMain);

    const wingTop = new THREE.Mesh(this.rearWingUpperGeo, accentMat);
    wingTop.position.set(0, 0.61, -0.92);
    wingTop.rotation.x = 0.22;
    bodyGroup.add(wingTop);

    for (const side of [-1, 1] as const) {
      const strut = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.035, 0.3, 0.16)), this.carbonMat);
      strut.position.set(side * 0.36, 0.4, -0.82);
      bodyGroup.add(strut);

      const wingEnd = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.03, 0.2, 0.28)), this.carbonMat);
      wingEnd.position.set(side * 0.56, 0.56, -0.87);
      bodyGroup.add(wingEnd);
    }

    const brakeLightMat = this.m(new THREE.MeshBasicMaterial({ color: '#991b1b' }));
    const brakeBar = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.4, 0.05, 0.035)), brakeLightMat);
    brakeBar.position.set(0, 0.32, -0.88);
    bodyGroup.add(brakeBar);

    const flameCoreMat = this.m(
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.92, depthWrite: false }),
    );
    const flameOuterMat = this.m(
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.68, depthWrite: false }),
    );

    const makeExhaustFlame = (side: -1 | 1): THREE.Group => {
      const pipe = new THREE.Mesh(this.exhaustGeo, this.chromeMat);
      pipe.position.set(side * 0.19, 0.24, -0.84);
      pipe.rotation.x = Math.PI * 0.43;
      bodyGroup.add(pipe);

      const fg = new THREE.Group();
      fg.position.set(side * 0.19, 0.27, -1.0);
      fg.rotation.x = 0.2;
      fg.add(new THREE.Mesh(this.flameCoreGeo, flameCoreMat));
      fg.add(new THREE.Mesh(this.flameOuterGeo, flameOuterMat));
      fg.visible = false;
      bodyGroup.add(fg);
      return fg;
    };
    const flameLeft = makeExhaustFlame(-1);
    const flameRight = makeExhaustFlame(1);

    // 8. 尾流气流线（仅尾流加速/蓄力时显示）
    const draftLines = new THREE.Group();
    const draftMat = this.m(
      new THREE.MeshBasicMaterial({ color: '#f8fafc', transparent: true, opacity: 0.55, depthWrite: false }),
    );
    for (const [ox, oy] of [
      [-0.58, 0.55],
      [0.58, 0.55],
      [-0.4, 0.86],
      [0.4, 0.86],
    ]) {
      const streak = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.025, 0.025, 1.3)), draftMat);
      streak.position.set(ox, oy, -0.3);
      draftLines.add(streak);
    }
    draftLines.visible = false;
    bodyGroup.add(draftLines);

    // 9. 四颗 1:1 卡丁车精雕宽胎（前径 32cm / 后径 37cm，总车宽 1.38m）
    const makeWheel = (isRear: boolean): THREE.Group => {
      const wg = new THREE.Group();
      wg.add(new THREE.Mesh(isRear ? this.rearTireGeo : this.frontTireGeo, this.tireMat));
      wg.add(new THREE.Mesh(this.rimHubGeo, this.chromeMat));
      for (let k = 0; k < 5; k++) {
        const sp = new THREE.Mesh(this.rimSpokeGeo, rimMat);
        sp.rotation.x = (k * Math.PI * 2) / 5;
        sp.position.x = isRear ? 0.1 : 0.072;
        wg.add(sp);
        const spIn = sp.clone();
        spIn.position.x = -sp.position.x;
        wg.add(spIn);
      }
      return wg;
    };

    const frontLeftPivot = new THREE.Group();
    frontLeftPivot.position.set(0.56, 0.16, 0.64);
    const flWheel = makeWheel(false);
    frontLeftPivot.add(flWheel);
    bodyGroup.add(frontLeftPivot);

    const frontRightPivot = new THREE.Group();
    frontRightPivot.position.set(-0.56, 0.16, 0.64);
    const frWheel = makeWheel(false);
    frontRightPivot.add(frWheel);
    bodyGroup.add(frontRightPivot);

    const rlWheel = makeWheel(true);
    rlWheel.position.set(0.58, 0.185, -0.6);
    bodyGroup.add(rlWheel);

    const rrWheel = makeWheel(true);
    rrWheel.position.set(-0.58, 0.185, -0.6);
    bodyGroup.add(rrWheel);

    const wheels = [flWheel, frWheel, rlWheel, rrWheel];

    // 10. VRM 车手挂载点（对齐 1.70m 真人桶椅座面，面朝 +Z）
    const driverMount = new THREE.Group();
    driverMount.position.set(0, 0.19, -0.15);
    bodyGroup.add(driverMount);

    // 11. 联机起步/复位幽灵保护光环（仅 ghost=true 时可见）
    const ghostRing = new THREE.Mesh(
      this.g(new THREE.RingGeometry(1.05, 1.24, 28)),
      this.m(
        new THREE.MeshBasicMaterial({
          color: '#38bdf8',
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
    ghostRing.rotation.x = -Math.PI / 2;
    ghostRing.position.y = 0.08;
    ghostRing.visible = false;
    root.add(ghostRing);

    const setVisuals: KartRig['setVisuals'] = ({
      steerVisual,
      wheelSpin,
      hopY,
      rollRad,
      curbJoltY,
      braking,
      boostKind,
      drafting,
      ghost,
      trickPitchRad,
      elapsed,
    }) => {
      bodyGroup.position.y = hopY + curbJoltY;
      bodyGroup.rotation.z = rollRad;
      bodyGroup.rotation.x = trickPitchRad ?? 0;
      ghostRing.visible = Boolean(ghost);
      if (ghost) {
        const s = 0.96 + Math.sin(elapsed * 14) * 0.05;
        ghostRing.scale.set(s, s, 1);
      }

      // 前轮偏转（右转 steerVisual > 0 -> 局部绕 Y 负转）
      const wheelYaw = -steerVisual * 0.46;
      frontLeftPivot.rotation.y = wheelYaw;
      frontRightPivot.rotation.y = wheelYaw;
      steeringWheelPivot.rotation.z = steerVisual * 0.85;

      for (const w of wheels) w.rotation.x = wheelSpin;

      brakeLightMat.color.set(braking ? '#ff2a2a' : '#7f1d1d');
      draftLines.visible = drafting;
      if (drafting) {
        draftLines.position.z = ((elapsed * 9) % 0.8) - 0.5;
      }

      if (boostKind === 'none') {
        flameLeft.visible = false;
        flameRight.visible = false;
      } else {
        flameLeft.visible = true;
        flameRight.visible = true;
        const pulse = 0.88 + Math.sin(elapsed * 48) * 0.18;
        let lenScale = 1.0;
        if (boostKind === 'mt1') {
          flameCoreMat.color.set('#e0f2fe');
          flameOuterMat.color.set('#38bdf8');
          lenScale = 0.95;
        } else if (boostKind === 'mt2') {
          flameCoreMat.color.set('#fef08a');
          flameOuterMat.color.set('#fb923c');
          lenScale = 1.25;
        } else if (boostKind === 'mt3') {
          flameCoreMat.color.set('#f5d0fe');
          flameOuterMat.color.set('#c084fc');
          lenScale = 1.55;
        } else if (boostKind === 'pad') {
          flameCoreMat.color.set('#fef9c3');
          flameOuterMat.color.set('#22d3ee');
          lenScale = 1.3;
        } else if (boostKind === 'trick') {
          // 腾空特技喷：金绿高能喷焰
          flameCoreMat.color.set('#fef9c3');
          flameOuterMat.color.set('#34d399');
          lenScale = 1.85;
        } else {
          // 大氮气 N2O 高能蓝紫脉冲火舌
          flameCoreMat.color.set('#ffffff');
          flameOuterMat.color.set('#818cf8');
          lenScale = 2.05;
        }
        flameLeft.scale.set(1, 1, lenScale * pulse);
        flameRight.scale.set(1, 1, lenScale * (1.76 - pulse));
      }
    };

    return {
      root,
      bodyGroup,
      driverMount,
      frontLeftPivot,
      frontRightPivot,
      wheels,
      steeringWheelPivot,
      flameLeft,
      flameRight,
      flameCoreMat,
      flameOuterMat,
      brakeLightMat,
      draftLines,
      setVisuals,
    };
  }

  /** 创建悬浮车手头顶名牌（联机时标注真人/AI对手，随资源池统一销毁） */
  createNameplate(label: string, accentHex = '#38bdf8'): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);

    // 胶囊底色
    const r = 24;
    ctx.beginPath();
    ctx.moveTo(16 + r, 10);
    ctx.lineTo(240 - r, 10);
    ctx.quadraticCurveTo(240, 10, 240, 10 + r);
    ctx.lineTo(240, 54 - r);
    ctx.quadraticCurveTo(240, 54, 240 - r, 54);
    ctx.lineTo(16 + r, 54);
    ctx.quadraticCurveTo(16, 54, 16, 54 - r);
    ctx.lineTo(16, 10 + r);
    ctx.quadraticCurveTo(16, 10, 16 + r, 10);
    ctx.closePath();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = accentHex;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = label.length > 9 ? `${label.slice(0, 8)}…` : label;
    ctx.fillText(text, 128, 33);

    const tex = this.t(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = this.m(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.35, 0.58, 1);
    sprite.position.set(0, 2.15, 0);
    sprite.renderOrder = 20;
    return sprite;
  }

  /** 创建全息半透明纪录幽灵车（无 VRM 模型，核显零压力） */
  createGhostKart(label: string, accentHex = '#22d3ee'): GhostKartRig {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const holoBodyMat = this.m(
      new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
    );
    const holoWireMat = this.m(
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.62,
        wireframe: true,
        depthWrite: false,
      }),
    );
    const holoWheelMat = this.m(
      new THREE.MeshBasicMaterial({
        color: '#bae6fd',
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      }),
    );

    const nose = new THREE.Mesh(this.noseGeo, holoBodyMat);
    nose.position.set(0, 0.28, 0.04);
    bodyGroup.add(nose);
    const noseWire = new THREE.Mesh(this.noseGeo, holoWireMat);
    noseWire.position.copy(nose.position);
    noseWire.scale.setScalar(1.015);
    bodyGroup.add(noseWire);

    for (const side of [-1, 1] as const) {
      const pod = new THREE.Mesh(this.sidepodGeo, holoBodyMat);
      pod.position.set(side * 0.43, 0.28, -0.04);
      bodyGroup.add(pod);
    }

    const fWing = new THREE.Mesh(this.frontWingGeo, holoBodyMat);
    fWing.position.set(0, 0.14, 0.92);
    bodyGroup.add(fWing);

    const rWing = new THREE.Mesh(this.rearWingGeo, holoBodyMat);
    rWing.position.set(0, 0.52, -0.86);
    bodyGroup.add(rWing);

    const rollBar = new THREE.Mesh(this.rollBarGeo, holoWireMat);
    bodyGroup.add(rollBar);

    const wheelCoords: Array<[number, number, number, THREE.BufferGeometry]> = [
      [-0.56, 0.16, 0.64, this.frontTireGeo],
      [0.56, 0.16, 0.64, this.frontTireGeo],
      [-0.58, 0.185, -0.6, this.rearTireGeo],
      [0.58, 0.185, -0.6, this.rearTireGeo],
    ];
    for (const [wx, wy, wz, geo] of wheelCoords) {
      const w = new THREE.Mesh(geo, holoWheelMat);
      w.position.set(wx, wy, wz);
      bodyGroup.add(w);
    }

    // 幽灵流光尾焰
    const trail = new THREE.Mesh(
      this.g(new THREE.ConeGeometry(0.22, 1.5, 10)),
      this.m(
        new THREE.MeshBasicMaterial({
          color: accentHex,
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
        }),
      ),
    );
    trail.rotation.x = -Math.PI / 2;
    trail.position.set(0, 0.32, -1.65);
    bodyGroup.add(trail);

    // 底部全息光环
    const ring = new THREE.Mesh(
      this.g(new THREE.RingGeometry(0.95, 1.15, 24)),
      this.m(
        new THREE.MeshBasicMaterial({
          color: accentHex,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    bodyGroup.add(ring);

    let nameplate = this.createNameplate(label, accentHex);
    nameplate.position.set(0, 1.95, 0);
    root.add(nameplate);

    const setLabel = (nextLabel: string, nextAccent: string) => {
      holoBodyMat.color.set(nextAccent);
      (ring.material as THREE.MeshBasicMaterial).color.set(nextAccent);
      (trail.material as THREE.MeshBasicMaterial).color.set(nextAccent);
      root.remove(nameplate);
      nameplate = this.createNameplate(nextLabel, nextAccent);
      nameplate.position.set(0, 1.95, 0);
      root.add(nameplate);
    };

    return { root, bodyGroup, nameplate, setLabel };
  }

  /** 在现有 332×332m 成都社区街道/上空挂载临时赛事家具（退出时整组销毁） */
  buildRaceEnvironment(raceRoot: THREE.Group, trackId: KartTrackId = 'pinwheel'): RaceEnvironmentHandle {
    const signalLightMats: THREE.MeshBasicMaterial[] = [];
    const startS = getKartStartS(trackId);
    const boostPads = getKartBoostPads(trackId);

    // 1. 起跑 / 终点龙门拱门 + 路面黑白格起点线（两条赛道共用北大街实景起点）
    const startSample = sampleKartTrack(startS, 0, trackId);
    const gantry = new THREE.Group();
    gantry.position.set(startSample.x, startSample.y, startSample.z);
    gantry.rotation.y = startSample.yaw;

    const pillarGeo = this.g(new THREE.CylinderGeometry(0.28, 0.34, 6.2, 12));
    const pillarMat = this.m(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.35, metalness: 0.72 }));
    const goldMat = this.m(new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.28, metalness: 0.65 }));

    const wallHalfW = getKartWallHalfW(trackId);
    const pillarX = wallHalfW + 0.4;
    const beamSpan = pillarX * 2 + 0.9;
    const signSpan = Math.min(11.6, pillarX * 2 - 1.6);
    const lineSpan = wallHalfW * 2 - 0.8;

    for (const side of [-1, 1] as const) {
      const p = new THREE.Mesh(pillarGeo, pillarMat);
      p.position.set(side * pillarX, 3.1, 0);
      gantry.add(p);

      const base = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.9, 0.5, 0.9)), goldMat);
      base.position.set(side * pillarX, 0.25, 0);
      gantry.add(base);
    }

    // 顶部横梁与发光灯箱（双面可见）
    const beam = new THREE.Mesh(this.g(new THREE.BoxGeometry(beamSpan, 1.35, 0.7)), pillarMat);
    beam.position.set(0, 5.75, 0);
    gantry.add(beam);

    const signMat = this.m(new THREE.MeshBasicMaterial({ map: this.gantrySignTex }));
    const signGeo = this.g(new THREE.PlaneGeometry(signSpan, 1.12));
    const signBack = new THREE.Mesh(signGeo, signMat);
    signBack.position.set(0, 5.75, -0.37);
    signBack.rotation.y = Math.PI;
    gantry.add(signBack);
    const signFront = new THREE.Mesh(signGeo, signMat);
    signFront.position.set(0, 5.75, 0.37);
    gantry.add(signFront);

    // 顶棚黑白格横带
    const roofStrip = new THREE.Mesh(
      this.g(new THREE.BoxGeometry(beamSpan - 0.2, 0.22, 0.82)),
      this.m(new THREE.MeshStandardMaterial({ map: this.checkeredTex, roughness: 0.4 })),
    );
    roofStrip.position.set(0, 6.52, 0);
    gantry.add(roofStrip);

    // 3 组实时起跑信号灯（面对发车格的 -Z 方向）
    const housingGeo = this.g(new THREE.BoxGeometry(0.75, 0.75, 0.35));
    const bulbGeo = this.g(new THREE.CircleGeometry(0.24, 16));
    for (let i = -1; i <= 1; i++) {
      const housing = new THREE.Mesh(housingGeo, this.carbonMat);
      housing.position.set(i * 1.45, 4.72, -0.18);
      gantry.add(housing);
      const bulbMat = this.m(new THREE.MeshBasicMaterial({ color: '#334155' }));
      signalLightMats.push(bulbMat);
      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.position.set(i * 1.45, 4.72, -0.37);
      bulb.rotation.y = Math.PI;
      gantry.add(bulb);
    }

    // 路面黑白格起跑线
    const finishLine = new THREE.Mesh(
      this.g(new THREE.PlaneGeometry(lineSpan, 1.5)),
      this.m(
        new THREE.MeshBasicMaterial({
          map: this.checkeredTex,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      ),
    );
    finishLine.rotation.x = -Math.PI / 2;
    finishLine.position.set(0, 0.025, 0);
    gantry.add(finishLine);

    raceRoot.add(gantry);

    // 2. 按赛道类型构建专属赛道设施
    if (trackId === 'pinwheel') {
      // 2A. 蓉城大风车：12 个 90° 弯道外侧发光水马护栏 + 内侧红白路肩
      const barrierBodyGeo = this.g(new THREE.BoxGeometry(3.5, 0.92, 0.42));
      const barrierBodyMat = this.m(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.35 }));
      const chevronPanelGeo = this.g(new THREE.PlaneGeometry(3.42, 0.68));
      const chevronMatRight = this.m(new THREE.MeshBasicMaterial({ map: this.chevronTexRight }));
      const chevronMatLeft = this.m(new THREE.MeshBasicMaterial({ map: this.chevronTexLeft }));

      const kerbBlockGeo = this.g(new THREE.BoxGeometry(2.65, 0.06, 0.72));
      const kerbMat = this.m(
        new THREE.MeshStandardMaterial({
          map: this.kerbTex,
          roughness: 0.55,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );

      for (const seg of KART_CIRCUIT.segments) {
        if (seg.kind !== 'arc') continue;

        const outerSide = -seg.turnSign;
        const count = 7;
        for (let i = 0; i < count; i++) {
          const s = seg.sStart - 3.5 + ((seg.length + 5.5) * (i + 0.5)) / count;
          const smp = sampleKartTrack(s, outerSide * (KART_WALL_HALF_W + 0.45), 'pinwheel');
          const bGroup = new THREE.Group();
          bGroup.position.set(smp.x, KART_ROAD_Y + 0.46, smp.z);
          const inwardX = -outerSide * smp.rx;
          const inwardZ = -outerSide * smp.rz;
          bGroup.rotation.y = Math.atan2(inwardX, inwardZ);

          bGroup.add(new THREE.Mesh(barrierBodyGeo, barrierBodyMat));
          const panelMat = outerSide < 0 ? chevronMatRight : chevronMatLeft;
          const panel = new THREE.Mesh(chevronPanelGeo, panelMat);
          panel.position.z = 0.22;
          bGroup.add(panel);
          raceRoot.add(bGroup);
        }

        const innerSide = seg.turnSign;
        const kerbCount = 5;
        for (let i = 0; i < kerbCount; i++) {
          const s = seg.sStart + (seg.length * (i + 0.5)) / kerbCount;
          const smp = sampleKartTrack(s, innerSide * (KART_ASPHALT_HALF_W + 0.22), 'pinwheel');
          const kerb = new THREE.Mesh(kerbBlockGeo, kerbMat);
          kerb.position.set(smp.x, KART_ROAD_Y + 0.025, smp.z);
          kerb.rotation.y = Math.atan2(-smp.tz, smp.tx);
          raceRoot.add(kerb);
        }
      }
    }
    // 锦官云霄高空全息光轨已常驻于社区实景（createSkyCoasterLandmark），赛时直接复用

    // 3. 路面 / 桥面发光加速带（2.1m × 4.4m，严格匹配 1.38m 真卡丁车比例）
    const padGeo = this.g(new THREE.PlaneGeometry(2.1, 4.4));
    padGeo.rotateX(-Math.PI / 2);
    padGeo.rotateY(Math.PI);
    const padMat = this.m(
      new THREE.MeshBasicMaterial({
        map: this.boostPadTex,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );

    for (const pad of boostPads) {
      const msh = new THREE.Mesh(padGeo, padMat);
      msh.position.set(pad.x, pad.y + 0.04, pad.z);
      msh.rotation.order = 'YXZ';
      msh.rotation.set(-pad.pitch, pad.yaw, pad.bankAngle);
      raceRoot.add(msh);
    }

    // 4. 挂载胎印与火花粒子 InstancedMesh
    raceRoot.add(this.skidMesh);
    raceRoot.add(this.particleMesh);

    return {
      signalLightMats,
      updateAnimatedTextures: (dt: number) => {
        this.chevronTexRight.offset.x = (this.chevronTexRight.offset.x - dt * 1.45) % 1;
        this.chevronTexLeft.offset.x = (this.chevronTexLeft.offset.x + dt * 1.45) % 1;
        this.boostPadTex.offset.y = (this.boostPadTex.offset.y - dt * 2.4) % 1;
      },
    };
  }

  /** 清空胎印与火花池（重新开局或退出时调用） */
  clearEffects(): void {
    _tmpScale.set(0, 0, 0);
    _tmpPos.set(0, -100, 0);
    _tmpQuat.identity();
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    for (let i = 0; i < MAX_SKIDS; i++) {
      this.skidMesh.setMatrixAt(i, _tmpMatrix);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    this.skidCursor = 0;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles[i].active = false;
      this.particleMesh.setMatrixAt(i, _tmpMatrix);
      _tmpColor.setRGB(1, 1, 1);
      this.particleMesh.setColorAt(i, _tmpColor);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.particleCursor = 0;
  }

  stampSkidmark(x: number, y: number, z: number, yaw: number, pitch = 0, bankAngle = 0): void {
    _tmpPos.set(x, y + 0.032, z);
    _tmpEuler.set(-pitch, yaw, bankAngle, 'YXZ');
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.set(1, 1, 1);
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    this.skidMesh.setMatrixAt(this.skidCursor, _tmpMatrix);
    this.skidMesh.instanceMatrix.needsUpdate = true;
    this.skidCursor = (this.skidCursor + 1) % MAX_SKIDS;
  }

  emitDriftParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    tier: DriftTier,
    isSmoke: boolean,
  ): void {
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;

    slot.active = true;
    slot.life = 0;
    slot.maxLife = isSmoke ? 0.38 : 0.24;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.scale0 = isSmoke ? 1.1 : 0.72;
    slot.scale1 = isSmoke ? 2.4 : 0.08;

    if (isSmoke) {
      slot.r = 0.82;
      slot.g = 0.85;
      slot.b = 0.9;
    } else if (tier === 3) {
      // 紫火 UMT #c084fc
      slot.r = 0.75;
      slot.g = 0.52;
      slot.b = 0.99;
    } else if (tier === 2) {
      // 橙火 SMT #fb923c
      slot.r = 0.98;
      slot.g = 0.57;
      slot.b = 0.24;
    } else if (tier === 1) {
      // 蓝火 MT #38bdf8
      slot.r = 0.22;
      slot.g = 0.74;
      slot.b = 0.97;
    } else {
      // 未满档白金火花
      slot.r = 1.0;
      slot.g = 0.94;
      slot.b = 0.72;
    }
  }

  updateParticles(dt: number): void {
    let dirty = false;
    _tmpQuat.identity();
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _tmpPos.set(0, -100, 0);
        _tmpScale.set(0, 0, 0);
        _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
        this.particleMesh.setMatrixAt(i, _tmpMatrix);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 4.2 * dt;
      const u = p.life / p.maxLife;
      const s = p.scale0 + (p.scale1 - p.scale0) * u;
      _tmpPos.set(p.x, Math.max(KART_ROAD_Y + 0.04, p.y), p.z);
      _tmpScale.set(s, s, s);
      _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
      this.particleMesh.setMatrixAt(i, _tmpMatrix);
      _tmpColor.setRGB(p.r, p.g, p.b);
      this.particleMesh.setColorAt(i, _tmpColor);
    }
    if (dirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  override dispose(): void {
    this.skidMesh.dispose();
    this.particleMesh.dispose();
    this.skyDomeHandle.dispose();
    this.liveryMats.clear();
    super.dispose();
  }
}

/** 社区实景常驻的「锦官云霄」透明全息高空光轨（白天清透玻璃、夜间双侧指示灯点亮，赛时直接复用） */
export interface SkyCoasterLandmark {
  readonly group: THREE.Group;
  applyAtmosphere(time: DioramaTimeOfDay, inCoasterRace?: boolean): void;
  setRampBarriersVisible(visible: boolean): void;
  dispose(): void;
}

export function createSkyCoasterLandmark(): SkyCoasterLandmark {
  const group = new THREE.Group();
  group.name = 'sky_coaster_hologram_track';

  // 1. 合批 UV Atlas（单纹理 + 单 Mesh = 仅 1 Draw Call！）：
  //    x: 0..200   = 底部透明水晶玻璃桥面（LED 柔蓝光晕边带 + 极淡玻璃接缝分格 + 国标 GB 5768.3 细长白箭头）
  //    x: 210..256 = 双侧统一蓝色透明玻璃护栏（微白芯柔蓝光导扶手 + 玻璃立柱分缝 + 通透玻璃面）
  const trackTex = makeCanvasTex(
    256,
    512,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);

      // 左区：玻璃桥面 (x: 0..200 对应 9.4m -> 21.3 px/m；高 512 对应 22m -> 23.3 px/m)
      const dw = 200;
      const glassGrad = ctx.createLinearGradient(0, 0, dw, 0);
      glassGrad.addColorStop(0, 'rgba(56, 189, 248, 0.36)');
      glassGrad.addColorStop(0.08, 'rgba(14, 165, 233, 0.16)');
      glassGrad.addColorStop(0.22, 'rgba(14, 116, 144, 0.09)');
      glassGrad.addColorStop(0.5, 'rgba(14, 116, 144, 0.06)');
      glassGrad.addColorStop(0.78, 'rgba(14, 116, 144, 0.09)');
      glassGrad.addColorStop(0.92, 'rgba(14, 165, 233, 0.16)');
      glassGrad.addColorStop(1, 'rgba(56, 189, 248, 0.36)');
      ctx.fillStyle = glassGrad;
      ctx.fillRect(0, 0, dw, h);

      // 两侧嵌入式 LED 柔光蓝边带（暗底托底 + 渐变海蓝外晕 + 亮冰白细灯芯，质感柔和高级）
      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
      ctx.fillRect(0, 0, 10, h);
      ctx.fillRect(dw - 10, 0, 10, h);
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(1, 0, 7, h);
      ctx.fillRect(dw - 8, 0, 7, h);
      ctx.fillStyle = '#7dd3fc';
      ctx.fillRect(3, 0, 3, h);
      ctx.fillRect(dw - 6, 0, 3, h);
      ctx.fillStyle = 'rgba(240, 249, 255, 0.92)';
      ctx.fillRect(4, 0, 1.5, h);
      ctx.fillRect(dw - 5.5, 0, 1.5, h);

      // 两侧极细辅助内道线（提升高速过弯与坡度的空间透视感）
      ctx.fillStyle = 'rgba(125, 211, 252, 0.36)';
      ctx.fillRect(20, 0, 1.5, h);
      ctx.fillRect(dw - 21.5, 0, 1.5, h);

      // 每 5.5m（h/4）一条极淡水晶玻璃板接缝高光纹，给玻璃路面增加精致真实建筑感
      for (let gy = 0; gy < h; gy += 128) {
        ctx.fillStyle = 'rgba(186, 230, 253, 0.16)';
        ctx.fillRect(10, gy, dw - 20, 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
        ctx.fillRect(10, gy + 2, dw - 20, 1);
      }

      // 路中央：按《GB 5768.3》真实城市道路标准比例绘制修长直行导向箭头
      // 真实尺寸：总长 4.8m (112px)，箭簇宽 1.05m (22px)、长 1.65m (38px)，箭杆宽 0.42m (9px)、长 3.15m (74px)
      const cx = dw / 2;
      const arrowTop = 148;
      const headEnd = arrowTop + 38;
      const arrowBot = arrowTop + 112;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, arrowTop);
      ctx.lineTo(cx + 11, headEnd);
      ctx.lineTo(cx + 4.5, headEnd);
      ctx.lineTo(cx + 4.5, arrowBot);
      ctx.lineTo(cx - 4.5, arrowBot);
      ctx.lineTo(cx - 4.5, headEnd);
      ctx.lineTo(cx - 11, headEnd);
      ctx.closePath();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.68)';
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fill();

      // 前后衔接标准道路细中心虚线（宽 0.16m ≈ 3.5px，每段 2.6m ≈ 60px）
      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
      ctx.fillRect(cx - 2.5, 34, 5, 62);
      ctx.fillRect(cx - 2.5, 340, 5, 62);
      ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
      ctx.fillRect(cx - 1.75, 35, 3.5, 60);
      ctx.fillRect(cx - 1.75, 341, 3.5, 60);
      ctx.restore();

      // 右区：双侧统一蓝色水晶玻璃护栏 (x: 210..256，左=底部、右=顶缘)
      const rx0 = 210;
      const rw = w - rx0;
      const railGrad = ctx.createLinearGradient(rx0, 0, w, 0);
      railGrad.addColorStop(0, 'rgba(2, 132, 199, 0.84)');
      railGrad.addColorStop(0.16, 'rgba(56, 189, 248, 0.24)');
      railGrad.addColorStop(0.32, 'rgba(125, 211, 252, 0.08)');
      railGrad.addColorStop(0.74, 'rgba(125, 211, 252, 0.11)');
      railGrad.addColorStop(0.88, 'rgba(56, 189, 248, 0.34)');
      railGrad.addColorStop(1, 'rgba(186, 230, 253, 0.96)');
      ctx.fillStyle = railGrad;
      ctx.fillRect(rx0, 0, rw, h);

      // 每 5.5m 一根精致玻璃护栏接缝立柱高光纹，给通透栏杆增加真实建筑节奏
      for (let gy = 0; gy < h; gy += 128) {
        ctx.fillStyle = 'rgba(186, 230, 253, 0.32)';
        ctx.fillRect(rx0 + 4, gy, rw - 8, 3);
        ctx.fillStyle = 'rgba(2, 132, 199, 0.24)';
        ctx.fillRect(rx0 + 4, gy + 3, rw - 8, 2);
      }

      // 护栏底沿海蓝固定槽 + 顶沿冰白芯柔蓝 LED 扶手光管
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(rx0, 0, 5, h);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(w - 5, 0, 5, h);
      ctx.fillStyle = '#f0f9ff';
      ctx.fillRect(w - 2.5, 0, 2, h);
    },
    true,
  );
  // 桥面与双侧护栏横向共用同一贴图区，不横向重复，仅纵向重复
  trackTex.wrapS = THREE.ClampToEdgeWrapping;

  // 2. 单一合批 BufferGeometry：桥面 + 左右双侧蓝色玻璃护栏合为 1 个 Draw Call（真卡丁车赛道宽 9.4m）
  const nodes = KART_COASTER_CIRCUIT.nodes;
  const rings: typeof nodes = [];
  for (let i = 0; i < nodes.length; i += 2) {
    rings.push(nodes[i]);
  }
  const ringCount = rings.length;
  const halfW = KART_COASTER_WALL_HALF_W + 0.1;
  const railH = 0.72;
  const uDeckMax = 199 / 256;
  const uRailBot = 211 / 256;
  const uRailTop = 255 / 256;

  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const lampEntries: Array<{
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
    side: -1 | 1;
  }> = [];

  for (let i = 0; i <= ringCount; i++) {
    const nd = rings[i % ringCount];
    // 每 22m 一个国标修长直行导向箭头
    const vCoord = (i * 3.6) / 22;
    const cosB = Math.cos(nd.bankAngle);
    const sinB = Math.sin(nd.bankAngle);
    const rx = nd.rx * cosB;
    const ry = -sinB;
    const rz = nd.rz * cosB;
    const nx = nd.rx * sinB;
    const ny = cosB;
    const nz = nd.rz * sinB;

    const cx = nd.x;
    const cy = nd.y;
    const cz = nd.z;

    const lx = cx - rx * halfW;
    const ly = cy - ry * halfW;
    const lz = cz - rz * halfW;
    const rrx = cx + rx * halfW;
    const rry = cy + ry * halfW;
    const rrz = cz + rz * halfW;

    const ltx = lx + nx * railH;
    const lty = ly + ny * railH;
    const ltz = lz + nz * railH;
    const rtx = rrx + nx * railH;
    const rty = rry + ny * railH;
    const rtz = rrz + nz * railH;

    // 每环 6 个顶点：0左面 1右面 2左栏底 3左栏顶 4右栏底 5右栏顶
    pos.push(
      lx, ly, lz,
      rrx, rry, rrz,
      lx, ly, lz,
      ltx, lty, ltz,
      rrx, rry, rrz,
      rtx, rty, rtz,
    );
    uv.push(
      0, vCoord,
      uDeckMax, vCoord,
      uRailBot, vCoord,
      uRailTop, vCoord,
      uRailBot, vCoord,
      uRailTop, vCoord,
    );

    const mainIdx = (i % ringCount) * 2;
    const leftRailOpen = SKY_COASTER_RAMPS.some(
      (r) => mainIdx >= r.mainGapRange[0] && mainIdx < r.mainGapRange[1],
    );

    // 每隔 4 环 (~14.4m) 在两侧护栏顶沿对称布设指示灯（匝道并道开口侧不放孤立悬空灯柱）
    if (i < ringCount && i % 4 === 0) {
      if (!leftRailOpen) {
        lampEntries.push({ x: ltx, y: lty, z: ltz, nx, ny, nz, side: -1 });
      }
      lampEntries.push({ x: rtx, y: rty, z: rtz, nx, ny, nz, side: 1 });
    }

    if (i < ringCount) {
      const a = i * 6;
      const b = a + 6;
      // 桥面
      idx.push(a, a + 1, b, a + 1, b + 1, b);
      // 左护栏（并道开口段自动打开，与匝道外栏无缝衔接）
      if (!leftRailOpen) {
        idx.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);
      }
      // 右护栏
      idx.push(a + 4, a + 5, b + 4, a + 5, b + 5, b + 4);
    }
  }

  // 2.5 将 B9 东南入口匝道与 B1 西北出口匝道合批进同一水晶光轨网格，并生成实感防滑中带 + 两侧外沿细钢柱+横梁
  const rampPierCols: Array<{ x: number; y: number; z: number; h: number }> = [];
  const rampCrossBeams: Array<{ x: number; y: number; z: number; yaw: number; width: number }> = [];
  const deckStripPos: number[] = [];
  const deckStripUv: number[] = [];
  const deckStripIdx: number[] = [];

  for (const ramp of SKY_COASTER_RAMPS) {
    const baseVert = pos.length / 3;
    const stripBase = deckStripPos.length / 3;
    const rNodes = ramp.nodes;
    for (let i = 0; i < rNodes.length; i++) {
      const nd = rNodes[i];
      const rHalfW = nd.halfW;
      const vCoord = nd.s / 22;
      const lx = nd.x - nd.rx * rHalfW;
      const lz = nd.z - nd.rz * rHalfW;
      const rrx = nd.x + nd.rx * rHalfW;
      const rrz = nd.z + nd.rz * rHalfW;
      const topY = nd.y + railH;

      pos.push(
        lx, nd.y, lz,
        rrx, nd.y, rrz,
        lx, nd.y, lz,
        lx, topY, lz,
        rrx, nd.y, rrz,
        rrx, topY, rrz,
      );
      uv.push(
        0, vCoord,
        uDeckMax, vCoord,
        uRailBot, vCoord,
        uRailTop, vCoord,
        uRailBot, vCoord,
        uRailTop, vCoord,
      );

      // Subtle semi-opaque anti-slip walkway strip (+0.025m above glass) so walking feels solid & grounded
      const stripHW = Math.max(0.05, rHalfW * 0.72);
      const slx = nd.x - nd.rx * stripHW;
      const slz = nd.z - nd.rz * stripHW;
      const srx = nd.x + nd.rx * stripHW;
      const srz = nd.z + nd.rz * stripHW;
      const sy = nd.y + 0.025;
      deckStripPos.push(slx, sy, slz, srx, sy, srz);
      deckStripUv.push(0, nd.s / 4.5, 1, nd.s / 4.5);

      // Twin slim outer-edge steel columns + under-deck crossbeam (strictly below nd.y - 0.16 so ZERO deck poke-through!)
      if (i > 3 && i < rNodes.length - 2 && i % 5 === 0 && !nd.openInner && nd.y > 1.6) {
        const colH = nd.y - 0.16;
        const colOff = Math.max(0.4, rHalfW - 0.22);
        rampPierCols.push(
          { x: nd.x - nd.rx * colOff, y: colH * 0.5, z: nd.z - nd.rz * colOff, h: colH },
          { x: nd.x + nd.rx * colOff, y: colH * 0.5, z: nd.z + nd.rz * colOff, h: colH },
        );
        rampCrossBeams.push({
          x: nd.x,
          y: nd.y - 0.18,
          z: nd.z,
          yaw: Math.atan2(nd.tx, nd.tz),
          width: colOff * 2 + 0.34,
        });
      }

      if (i % 5 === 0 && rHalfW > 0.6) {
        if (!nd.openInner) {
          lampEntries.push({ x: lx, y: topY, z: lz, nx: 0, ny: 1, nz: 0, side: -1 });
        }
        lampEntries.push({ x: rrx, y: topY, z: rrz, nx: 0, ny: 1, nz: 0, side: 1 });
      }

      if (i < rNodes.length - 1) {
        const nextNd = rNodes[i + 1];
        const a = baseVert + i * 6;
        const b = a + 6;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
        // Omit inner guardrail (side=-1) along the flush side-by-side merge/diverge apron!
        if (!nd.openInner && !nextNd.openInner) {
          idx.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);
        }
        idx.push(a + 4, a + 5, b + 4, a + 5, b + 5, b + 4);

        const sa = stripBase + i * 2;
        const sb = sa + 2;
        deckStripIdx.push(sa, sa + 1, sb, sa + 1, sb + 1, sb);
      }
    }
  }

  const trackGeo = new THREE.BufferGeometry();
  trackGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  trackGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  trackGeo.setIndex(idx);
  const trackMat = new THREE.MeshBasicMaterial({
    map: trackTex,
    transparent: true,
    opacity: 0.4,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  trackMesh.castShadow = false;
  trackMesh.receiveShadow = false;
  trackMesh.renderOrder = 2;
  group.add(trackMesh);

  // 3. 两侧指示灯（零阴影 Pass：纤细 LED 灯柱 InstancedMesh 1 DC + 夜间径向柔光圆晕 Points 1 DC，白天 0 DC）
  const lampGeo = new THREE.CylinderGeometry(0.055, 0.068, 0.2, 6);
  const lampMat = new THREE.MeshBasicMaterial({ color: '#bae6fd' });
  const lampMesh = new THREE.InstancedMesh(lampGeo, lampMat, lampEntries.length);
  lampMesh.castShadow = false;
  lampMesh.receiveShadow = false;
  lampMesh.frustumCulled = false;

  // 真实光学径向柔光渐变圆晕贴图（中心纯白高亮 -> 冰湖青柔光 -> 外圈平滑淡隐至 0，附极淡十字星芒）
  const haloTex = makeCanvasTex(64, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const r = w / 2;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(0.16, 'rgba(224, 242, 254, 0.78)');
    grad.addColorStop(0.38, 'rgba(56, 189, 248, 0.36)');
    grad.addColorStop(0.7, 'rgba(14, 165, 233, 0.09)');
    grad.addColorStop(1.0, 'rgba(14, 165, 233, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 极柔和四向光学星芒微丝
    const hBeam = ctx.createLinearGradient(0, cy, w, cy);
    hBeam.addColorStop(0, 'rgba(125, 211, 252, 0)');
    hBeam.addColorStop(0.5, 'rgba(240, 249, 255, 0.42)');
    hBeam.addColorStop(1, 'rgba(125, 211, 252, 0)');
    ctx.fillStyle = hBeam;
    ctx.fillRect(4, cy - 1.2, w - 8, 2.4);

    const vBeam = ctx.createLinearGradient(cx, 0, cx, h);
    vBeam.addColorStop(0, 'rgba(125, 211, 252, 0)');
    vBeam.addColorStop(0.5, 'rgba(240, 249, 255, 0.36)');
    vBeam.addColorStop(1, 'rgba(125, 211, 252, 0)');
    ctx.fillStyle = vBeam;
    ctx.fillRect(cx - 1.2, 4, 2.4, h - 8);
  });

  const haloPositions = new Float32Array(lampEntries.length * 3);
  const upVec = new THREE.Vector3(0, 1, 0);
  const normalVec = new THREE.Vector3();
  lampEntries.forEach((entry, i) => {
    normalVec.set(entry.nx, entry.ny, entry.nz).normalize();
    _tmpQuat.setFromUnitVectors(upVec, normalVec);
    const lx = entry.x + normalVec.x * 0.1;
    const ly = entry.y + normalVec.y * 0.1;
    const lz = entry.z + normalVec.z * 0.1;
    _tmpPos.set(lx, ly, lz);
    _tmpScale.set(1, 1, 1);
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    lampMesh.setMatrixAt(i, _tmpMatrix);
    haloPositions[i * 3] = lx + normalVec.x * 0.05;
    haloPositions[i * 3 + 1] = ly + normalVec.y * 0.05;
    haloPositions[i * 3 + 2] = lz + normalVec.z * 0.05;
  });
  lampMesh.instanceMatrix.needsUpdate = true;

  const haloGeo = new THREE.BufferGeometry();
  haloGeo.setAttribute('position', new THREE.BufferAttribute(haloPositions, 3));
  const haloMat = new THREE.PointsMaterial({
    map: haloTex,
    color: '#bae6fd',
    size: 1.55,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const haloPoints = new THREE.Points(haloGeo, haloMat);
  haloPoints.frustumCulled = false;
  haloPoints.renderOrder = 4;
  haloPoints.visible = false;

  group.add(lampMesh);
  group.add(haloPoints);

  // 4. 匝道实感防滑步行中带 + 两侧外沿细钢立柱与桥底横梁 + 地面龙门拱 + 赛车时并道口全息导流光幕
  const rampExtraGeos: THREE.BufferGeometry[] = [];
  const rampExtraMats: THREE.Material[] = [];
  const rampExtraTexs: THREE.Texture[] = [];
  const raceDiversionGates: THREE.Mesh[] = [];

  const stripTex = makeCanvasTex(
    128,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(0, 0, w, h);
      // Anti-slip subtle transverse tread ribs
      ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
      for (let y = 0; y < h; y += 24) {
        ctx.fillRect(6, y, w - 12, 4);
      }
      // Bright cyan edge safety stripes
      ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.fillRect(2, 0, 5, h);
      ctx.fillRect(w - 7, 0, 5, h);
      // Forward chevron arrow
      ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
      ctx.beginPath();
      ctx.moveTo(w / 2, 42);
      ctx.lineTo(w * 0.78, 108);
      ctx.lineTo(w * 0.65, 108);
      ctx.lineTo(w / 2, 70);
      ctx.lineTo(w * 0.35, 108);
      ctx.lineTo(w * 0.22, 108);
      ctx.closePath();
      ctx.fill();
    },
    true,
  );
  stripTex.wrapS = THREE.ClampToEdgeWrapping;
  rampExtraTexs.push(stripTex);

  const deckStripGeo = new THREE.BufferGeometry();
  deckStripGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckStripPos, 3));
  deckStripGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckStripUv, 2));
  deckStripGeo.setIndex(deckStripIdx);
  const deckStripMat = new THREE.MeshBasicMaterial({
    map: stripTex,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const deckStripMesh = new THREE.Mesh(deckStripGeo, deckStripMat);
  deckStripMesh.renderOrder = 3;
  group.add(deckStripMesh);
  rampExtraGeos.push(deckStripGeo);
  rampExtraMats.push(deckStripMat);

  const pierGeo = new THREE.CylinderGeometry(0.11, 0.14, 1, 8);
  const crossBeamGeo = new THREE.BoxGeometry(1, 0.18, 0.22);
  const pierMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.42, metalness: 0.68 });
  const pierMesh = new THREE.InstancedMesh(pierGeo, pierMat, Math.max(1, rampPierCols.length));
  rampPierCols.forEach((p, idxP) => {
    _tmpPos.set(p.x, p.y, p.z);
    _tmpQuat.identity();
    _tmpScale.set(1, p.h, 1);
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    pierMesh.setMatrixAt(idxP, _tmpMatrix);
  });
  if (rampPierCols.length === 0) pierMesh.visible = false;
  pierMesh.instanceMatrix.needsUpdate = true;
  group.add(pierMesh);

  const beamMesh = new THREE.InstancedMesh(crossBeamGeo, pierMat, Math.max(1, rampCrossBeams.length));
  rampCrossBeams.forEach((b, idxB) => {
    _tmpPos.set(b.x, b.y, b.z);
    _tmpEuler.set(0, b.yaw, 0);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.set(b.width, 1, 1);
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    beamMesh.setMatrixAt(idxB, _tmpMatrix);
  });
  if (rampCrossBeams.length === 0) beamMesh.visible = false;
  beamMesh.instanceMatrix.needsUpdate = true;
  group.add(beamMesh);

  const gantryPostGeo = new THREE.CylinderGeometry(0.13, 0.15, 4.2, 8);
  const gantryBeamGeo = new THREE.BoxGeometry(5.2, 0.22, 0.22);
  const signPlaneGeo = new THREE.PlaneGeometry(4.4, 0.96);
  rampExtraGeos.push(pierGeo, crossBeamGeo, gantryPostGeo, gantryBeamGeo, signPlaneGeo);
  rampExtraMats.push(pierMat);

  const diversionGateMat = new THREE.MeshBasicMaterial({
    color: '#22d3ee',
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  rampExtraMats.push(diversionGateMat);

  // Interlocking red-and-white plastic road water barriers (水马围挡) sealing both ramp portals outside Breakout
  const barrierShape = new THREE.Shape();
  barrierShape.moveTo(-0.24, 0);
  barrierShape.lineTo(0.24, 0);
  barrierShape.lineTo(0.21, 0.24);
  barrierShape.lineTo(0.11, 0.86);
  barrierShape.lineTo(-0.11, 0.86);
  barrierShape.lineTo(-0.21, 0.24);
  barrierShape.closePath();
  const barrierBodyGeo = new THREE.ExtrudeGeometry(barrierShape, {
    depth: 1.06,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  // Extrude along X so barrier spans width = 1.12m, thickness = 0.48m, height = 0.88m
  barrierBodyGeo.translate(0, 0, -0.53);
  barrierBodyGeo.rotateY(Math.PI / 2);
  const barrierCapGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.06, 8);
  const barrierStripeGeo = new THREE.BoxGeometry(1.04, 0.14, 0.31);
  const barrierRedMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.42, metalness: 0.06 });
  const barrierWhiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.38, metalness: 0.05 });
  const barrierReflectTex = makeCanvasTex(256, 48, (ctx, w, h) => {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0f172a';
    for (let x = -48; x < w + 48; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 20, 0);
      ctx.lineTo(x + 4, h);
      ctx.lineTo(x - 16, h);
      ctx.closePath();
      ctx.fill();
    }
  });
  const barrierStripeMat = new THREE.MeshStandardMaterial({ map: barrierReflectTex, roughness: 0.3, metalness: 0.12 });
  rampExtraGeos.push(barrierBodyGeo, barrierCapGeo, barrierStripeGeo);
  rampExtraMats.push(barrierRedMat, barrierWhiteMat, barrierStripeMat);
  rampExtraTexs.push(barrierReflectTex);

  const rampBarriersGroup = new THREE.Group();
  rampBarriersGroup.name = 'sky_coaster_ramp_water_barriers';
  group.add(rampBarriersGroup);

  for (const ramp of SKY_COASTER_RAMPS) {
    // Ground portal frame at the road-touching end of each ramp
    const groundEnd = ramp.id === 'entry' ? ramp.nodes[0] : ramp.nodes[ramp.nodes.length - 1];
    const portal = new THREE.Group();
    portal.position.set(groundEnd.x, groundEnd.y, groundEnd.z);
    portal.rotation.y = Math.atan2(groundEnd.tx, groundEnd.tz);
    const lPost = new THREE.Mesh(gantryPostGeo, pierMat);
    lPost.position.set(-ramp.halfW, 2.1, 0);
    const rPost = new THREE.Mesh(gantryPostGeo, pierMat);
    rPost.position.set(ramp.halfW, 2.1, 0);
    const beam = new THREE.Mesh(gantryBeamGeo, pierMat);
    beam.position.set(0, 4.15, 0);

    const isEntry = ramp.id === 'entry';
    const signTex = makeCanvasTex(512, 112, (ctx, w, h) => {
      ctx.fillStyle = isEntry ? '#082f49' : '#1e1b4b';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = isEntry ? '#38bdf8' : '#f59e0b';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.fillStyle = isEntry ? '#e0f2fe' : '#fef3c7';
      ctx.font = '900 40px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ramp.title, w / 2, 42);
      ctx.fillStyle = isEntry ? '#7dd3fc' : '#fcd34d';
      ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(ramp.subtitle, w / 2, 84);
    });
    rampExtraTexs.push(signTex);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    rampExtraMats.push(signMat);
    const signFront = new THREE.Mesh(signPlaneGeo, signMat);
    signFront.position.set(0, 4.15, 0.15);
    const signBack = new THREE.Mesh(signPlaneGeo, signMat);
    signBack.position.set(0, 4.15, -0.15);
    signBack.rotation.y = Math.PI;
    portal.add(lPost, rPost, beam, signFront, signBack);
    group.add(portal);

    // Row of 4 interlocking red/white water barriers across the portal mouth (visible in non-game daily mode)
    const rowGroup = new THREE.Group();
    rowGroup.position.set(groundEnd.x, groundEnd.y, groundEnd.z);
    rowGroup.rotation.y = Math.atan2(groundEnd.tx, groundEnd.tz);
    const offsets = [-1.72, -0.57, 0.57, 1.72];
    offsets.forEach((ox, bi) => {
      const mat = bi % 2 === 0 ? barrierRedMat : barrierWhiteMat;
      const body = new THREE.Mesh(barrierBodyGeo, mat);
      body.position.set(ox, 0, 0);
      body.castShadow = true;
      body.receiveShadow = true;
      const cap = new THREE.Mesh(barrierCapGeo, barrierWhiteMat);
      cap.position.set(ox, 0.89, 0);
      const stripe = new THREE.Mesh(barrierStripeGeo, barrierStripeMat);
      stripe.position.set(ox, 0.56, 0);
      rowGroup.add(body, cap, stripe);
    });
    rampBarriersGroup.add(rowGroup);

    // Holographic diversion barrier sealing the open side merge seam ONLY during Kart races!
    const gateGeo = new THREE.PlaneGeometry(ramp.junctionLen, 1.55);
    rampExtraGeos.push(gateGeo);
    const gate = new THREE.Mesh(gateGeo, diversionGateMat);
    gate.position.set(ramp.junctionX, ramp.junctionY + 0.82, ramp.junctionZ);
    // Align plane parallel to main-track tangent (plane's local X lies along junctionTx, junctionTz)
    gate.rotation.y = Math.atan2(-ramp.junctionTz, ramp.junctionTx);
    gate.visible = false;
    gate.renderOrder = 5;
    group.add(gate);
    raceDiversionGates.push(gate);
  }

  const applyAtmosphere = (time: DioramaTimeOfDay, inCoasterRace = false): void => {
    const isNight = time === 'night';
    const isTwilight = time === 'dusk' || time === 'dawn';

    // 玻璃基底本身已含低 alpha(0.06..0.16)，提高材质 opacity 可让 LED 蓝边与国标细长箭头清晰锐利、同时底座仍保持通透玻璃
    trackMat.opacity = inCoasterRace ? 0.94 : isNight ? 0.72 : isTwilight ? 0.6 : 0.48;

    // 两侧指示灯：白天熄灭（低调淡蓝灯座，光晕关 = 0 DC），黄昏/黎明柔亮，夜晚全亮径向星芒圆晕
    const lightsOn = isNight || isTwilight;
    haloPoints.visible = lightsOn;
    haloMat.opacity = isNight ? 0.92 : isTwilight ? 0.48 : 0;
    lampMat.color.set(isNight ? '#e0f2fe' : isTwilight ? '#7dd3fc' : '#94a3b8');

    // 卡丁车竞速期间在匝道分叉口自动亮起全息导流光幕，引导赛车保持主线闭环
    for (const g of raceDiversionGates) g.visible = inCoasterRace;
  };

  applyAtmosphere('day', false);

  return {
    group,
    applyAtmosphere,
    setRampBarriersVisible(visible: boolean) {
      rampBarriersGroup.visible = visible;
    },
    dispose: () => {
      lampMesh.dispose();
      pierMesh.dispose();
      beamMesh.dispose();
      trackGeo.dispose();
      trackMat.dispose();
      trackTex.dispose();
      lampGeo.dispose();
      lampMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      haloTex.dispose();
      for (const g of rampExtraGeos) g.dispose();
      for (const m of rampExtraMats) m.dispose();
      for (const t of rampExtraTexs) t.dispose();
    },
  };
}
