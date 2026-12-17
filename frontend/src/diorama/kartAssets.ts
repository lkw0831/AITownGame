import * as THREE from 'three';
import { ThreeResourcePool, type DioramaTimeOfDay } from './dioramaPalette.js';
import { createVividSkyDome, type VividSkyDomeHandle } from './parkourAssets.js';
import {
  KART_ASPHALT_HALF_W,
  KART_BOOST_PADS,
  KART_CIRCUIT,
  KART_ROAD_Y,
  KART_START_S,
  KART_WALL_HALF_W,
  sampleKartTrack,
  type DriftTier,
  type KartPresetId,
  type KartPresetSpec,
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
    boostKind: 'none' | 'mt1' | 'mt2' | 'mt3' | 'nitro' | 'pad';
    drafting: boolean;
    ghost?: boolean;
    elapsed: number;
  }) => void;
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

    // 1. 共享车体倒角几何
    this.noseGeo = g(makeNoseHullGeo());
    this.sidepodGeo = g(makeSidepodGeo());
    this.frontWingGeo = g(makeWingGeo(1.24, 0.28, 0.045));
    this.rearWingGeo = g(makeWingGeo(1.26, 0.26, 0.04));
    this.rearWingUpperGeo = g(makeWingGeo(1.22, 0.16, 0.03));
    this.frontTireGeo = g(makeSculptedTireGeo(0.24, 0.21));
    this.rearTireGeo = g(makeSculptedTireGeo(0.28, 0.28));
    this.rimHubGeo = g(new THREE.CylinderGeometry(0.115, 0.115, 0.22, 14));
    this.rimHubGeo.rotateZ(Math.PI / 2);
    this.rimSpokeGeo = g(new THREE.BoxGeometry(0.03, 0.028, 0.22));
    this.exhaustGeo = g(new THREE.CylinderGeometry(0.052, 0.062, 0.42, 12));
    this.steeringRingGeo = g(new THREE.TorusGeometry(0.14, 0.022, 8, 20));
    this.flameCoreGeo = g(new THREE.ConeGeometry(0.075, 0.56, 10));
    this.flameCoreGeo.rotateX(-Math.PI / 2);
    this.flameCoreGeo.translate(0, 0, -0.28);
    this.flameOuterGeo = g(new THREE.ConeGeometry(0.125, 0.82, 10));
    this.flameOuterGeo.rotateX(-Math.PI / 2);
    this.flameOuterGeo.translate(0, 0, -0.4);

    // 圆管防滚架
    const hoopCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.34, 0.28, -0.52),
      new THREE.Vector3(-0.32, 0.72, -0.56),
      new THREE.Vector3(0, 0.84, -0.58),
      new THREE.Vector3(0.32, 0.72, -0.56),
      new THREE.Vector3(0.34, 0.28, -0.52),
    ]);
    this.rollBarGeo = g(new THREE.TubeGeometry(hoopCurve, 18, 0.028, 8, false));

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

    // 1. 碳纤维底盘托盘
    const pan = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.92, 0.08, 1.88)), this.carbonMat);
    pan.position.set(0, 0.16, 0.02);
    bodyGroup.add(pan);

    // 2. 流线倒角主鼻锥壳体
    const nose = new THREE.Mesh(this.noseGeo, liveryMat);
    nose.position.set(0, 0.42, 0.05);
    bodyGroup.add(nose);

    // 3. 左右流线侧箱（Sidepods）与进气口
    for (const side of [-1, 1] as const) {
      const pod = new THREE.Mesh(this.sidepodGeo, liveryMat);
      pod.position.set(side * 0.48, 0.43, -0.05);
      bodyGroup.add(pod);

      const intake = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.18, 0.14, 0.08)), this.carbonMat);
      intake.position.set(side * 0.48, 0.31, 0.48);
      bodyGroup.add(intake);
    }

    // 4. 倒角前扰流翼 + 端板 + 双头灯
    const fWing = new THREE.Mesh(this.frontWingGeo, accentMat);
    fWing.position.set(0, 0.24, 1.02);
    bodyGroup.add(fWing);

    for (const side of [-1, 1] as const) {
      const endPlate = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.035, 0.16, 0.32)), this.carbonMat);
      endPlate.position.set(side * 0.62, 0.25, 1.01);
      bodyGroup.add(endPlate);

      const lamp = new THREE.Mesh(this.g(new THREE.SphereGeometry(0.055, 10, 8)), this.headlightMat);
      lamp.scale.set(1.2, 0.75, 0.8);
      lamp.position.set(side * 0.22, 0.44, 0.94);
      bodyGroup.add(lamp);
    }

    // 5. 座舱桶椅 + 前倾仪表台 + 透明小风挡 + 金属防滚架
    const seatBase = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.46, 0.1, 0.46)), this.darkSeatMat);
    seatBase.position.set(0, 0.24, -0.18);
    bodyGroup.add(seatBase);

    const seatBack = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.44, 0.44, 0.1)), this.darkSeatMat);
    seatBack.position.set(0, 0.48, -0.4);
    seatBack.rotation.x = -0.18;
    bodyGroup.add(seatBack);

    const dash = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.46, 0.2, 0.22)), this.carbonMat);
    dash.position.set(0, 0.49, 0.34);
    dash.rotation.x = -0.35;
    bodyGroup.add(dash);

    const windscreen = new THREE.Mesh(
      this.g(new THREE.BoxGeometry(0.42, 0.16, 0.03)),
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
    windscreen.position.set(0, 0.62, 0.42);
    windscreen.rotation.x = -0.62;
    bodyGroup.add(windscreen);

    const rollBar = new THREE.Mesh(this.rollBarGeo, this.chromeMat);
    bodyGroup.add(rollBar);

    // 6. 可旋转三辐方向盘
    const steeringCol = new THREE.Mesh(
      this.g(new THREE.CylinderGeometry(0.025, 0.03, 0.34, 8)),
      this.carbonMat,
    );
    steeringCol.position.set(0, 0.54, 0.24);
    steeringCol.rotation.x = 1.05;
    bodyGroup.add(steeringCol);

    const steeringWheelPivot = new THREE.Group();
    steeringWheelPivot.position.set(0, 0.62, 0.13);
    steeringWheelPivot.rotation.x = -0.48;
    const swRing = new THREE.Mesh(this.steeringRingGeo, this.darkSeatMat);
    steeringWheelPivot.add(swRing);
    for (let k = 0; k < 3; k++) {
      const spoke = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.024, 0.13, 0.02)), accentMat);
      const a = (k * Math.PI * 2) / 3;
      spoke.position.set(Math.sin(a) * 0.06, Math.cos(a) * 0.06, 0);
      spoke.rotation.z = -a;
      steeringWheelPivot.add(spoke);
    }
    bodyGroup.add(steeringWheelPivot);

    // 7. 后置引擎罩 + 双层尾翼 + 刹车尾灯条 + 双排气管与发光尾焰
    const engineCover = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.56, 0.3, 0.52)), liveryMat);
    engineCover.position.set(0, 0.38, -0.72);
    bodyGroup.add(engineCover);

    const wingMain = new THREE.Mesh(this.rearWingGeo, liveryMat);
    wingMain.position.set(0, 0.78, -0.96);
    wingMain.rotation.x = 0.16;
    bodyGroup.add(wingMain);

    const wingTop = new THREE.Mesh(this.rearWingUpperGeo, accentMat);
    wingTop.position.set(0, 0.89, -1.03);
    wingTop.rotation.x = 0.24;
    bodyGroup.add(wingTop);

    for (const side of [-1, 1] as const) {
      const strut = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.04, 0.42, 0.2)), this.carbonMat);
      strut.position.set(side * 0.42, 0.62, -0.92);
      bodyGroup.add(strut);

      const wingEnd = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.035, 0.26, 0.34)), this.carbonMat);
      wingEnd.position.set(side * 0.64, 0.82, -0.97);
      bodyGroup.add(wingEnd);
    }

    const brakeLightMat = this.m(new THREE.MeshBasicMaterial({ color: '#991b1b' }));
    const brakeBar = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.46, 0.06, 0.04)), brakeLightMat);
    brakeBar.position.set(0, 0.45, -0.99);
    bodyGroup.add(brakeBar);

    const flameCoreMat = this.m(
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.92, depthWrite: false }),
    );
    const flameOuterMat = this.m(
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.68, depthWrite: false }),
    );

    const makeExhaustFlame = (side: -1 | 1): THREE.Group => {
      const pipe = new THREE.Mesh(this.exhaustGeo, this.chromeMat);
      pipe.position.set(side * 0.22, 0.34, -0.95);
      pipe.rotation.x = Math.PI * 0.43;
      bodyGroup.add(pipe);

      const fg = new THREE.Group();
      fg.position.set(side * 0.22, 0.38, -1.14);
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

    // 9. 四颗精雕宽胎 + 五辐金属轮毂
    const makeWheel = (isRear: boolean): THREE.Group => {
      const wg = new THREE.Group();
      wg.add(new THREE.Mesh(isRear ? this.rearTireGeo : this.frontTireGeo, this.tireMat));
      wg.add(new THREE.Mesh(this.rimHubGeo, this.chromeMat));
      for (let k = 0; k < 5; k++) {
        const sp = new THREE.Mesh(this.rimSpokeGeo, rimMat);
        sp.rotation.x = (k * Math.PI * 2) / 5;
        sp.position.x = isRear ? 0.135 : 0.1;
        wg.add(sp);
        const spIn = sp.clone();
        spIn.position.x = -sp.position.x;
        wg.add(spIn);
      }
      return wg;
    };

    const frontLeftPivot = new THREE.Group();
    frontLeftPivot.position.set(0.6, 0.24, 0.72);
    const flWheel = makeWheel(false);
    frontLeftPivot.add(flWheel);
    bodyGroup.add(frontLeftPivot);

    const frontRightPivot = new THREE.Group();
    frontRightPivot.position.set(-0.6, 0.24, 0.72);
    const frWheel = makeWheel(false);
    frontRightPivot.add(frWheel);
    bodyGroup.add(frontRightPivot);

    const rlWheel = makeWheel(true);
    rlWheel.position.set(0.62, 0.28, -0.68);
    bodyGroup.add(rlWheel);

    const rrWheel = makeWheel(true);
    rrWheel.position.set(-0.62, 0.28, -0.68);
    bodyGroup.add(rrWheel);

    const wheels = [flWheel, frWheel, rlWheel, rrWheel];

    // 10. VRM 车手挂载点（对齐桶椅座面，面朝 +Z）
    const driverMount = new THREE.Group();
    driverMount.position.set(0, 0.28, -0.18);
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
      elapsed,
    }) => {
      bodyGroup.position.y = hopY + curbJoltY;
      bodyGroup.rotation.z = rollRad;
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

  /** 在现有 332×332m 成都社区街道上挂载临时赛事家具（退出时整组销毁） */
  buildRaceEnvironment(raceRoot: THREE.Group): RaceEnvironmentHandle {
    const signalLightMats: THREE.MeshBasicMaterial[] = [];

    // 1. 起跑 / 终点龙门拱门 + 路面黑白格起点线
    const startSample = sampleKartTrack(KART_START_S, 0);
    const gantry = new THREE.Group();
    gantry.position.set(startSample.x, KART_ROAD_Y, startSample.z);
    gantry.rotation.y = startSample.yaw;

    const pillarGeo = this.g(new THREE.CylinderGeometry(0.28, 0.34, 6.2, 12));
    const pillarMat = this.m(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.35, metalness: 0.72 }));
    const goldMat = this.m(new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.28, metalness: 0.65 }));

    for (const side of [-1, 1] as const) {
      const p = new THREE.Mesh(pillarGeo, pillarMat);
      p.position.set(side * 6.85, 3.1, 0);
      gantry.add(p);

      const base = new THREE.Mesh(this.g(new THREE.BoxGeometry(0.9, 0.5, 0.9)), goldMat);
      base.position.set(side * 6.85, 0.25, 0);
      gantry.add(base);
    }

    // 顶部横梁与发光灯箱（双面可见）
    const beam = new THREE.Mesh(this.g(new THREE.BoxGeometry(14.6, 1.35, 0.7)), pillarMat);
    beam.position.set(0, 5.75, 0);
    gantry.add(beam);

    const signMat = this.m(new THREE.MeshBasicMaterial({ map: this.gantrySignTex }));
    const signGeo = this.g(new THREE.PlaneGeometry(11.6, 1.12));
    const signBack = new THREE.Mesh(signGeo, signMat);
    signBack.position.set(0, 5.75, -0.37);
    signBack.rotation.y = Math.PI;
    gantry.add(signBack);
    const signFront = new THREE.Mesh(signGeo, signMat);
    signFront.position.set(0, 5.75, 0.37);
    gantry.add(signFront);

    // 顶棚黑白格横带
    const roofStrip = new THREE.Mesh(
      this.g(new THREE.BoxGeometry(14.4, 0.22, 0.82)),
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
      this.g(new THREE.PlaneGeometry(11.6, 1.6)),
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

    // 2. 12 个 90° 弯道：外侧发光导向水马护栏 + 内侧红白赛用路肩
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

      // 外侧导向护栏（覆盖弯前 4m 到弯后 2m，沿外弯道精准排布 7 块）
      const outerSide = -seg.turnSign; // 右转(+1)外侧在左(-1)，左转(-1)外侧在右(+1)
      const count = 7;
      for (let i = 0; i < count; i++) {
        const s = seg.sStart - 3.5 + ((seg.length + 5.5) * (i + 0.5)) / count;
        const smp = sampleKartTrack(s, outerSide * (KART_WALL_HALF_W + 0.45));
        const bGroup = new THREE.Group();
        bGroup.position.set(smp.x, KART_ROAD_Y + 0.46, smp.z);
        // 护栏局部 +X 沿赛道切线前进方向，局部 +Z 朝向道路中心内侧
        const inwardX = -outerSide * smp.rx;
        const inwardZ = -outerSide * smp.rz;
        bGroup.rotation.y = Math.atan2(inwardX, inwardZ);

        bGroup.add(new THREE.Mesh(barrierBodyGeo, barrierBodyMat));
        // 若右转(outerSide=-1)，面向内侧的平面局部 +X 与前进切线同向(使用 Right 箭头)；左转相反(使用 Left 箭头)
        const panelMat = outerSide < 0 ? chevronMatRight : chevronMatLeft;
        const panel = new THREE.Mesh(chevronPanelGeo, panelMat);
        panel.position.z = 0.22;
        bGroup.add(panel);
        raceRoot.add(bGroup);
      }

      // 内侧红白相间赛用路肩（强化弯心 Apex 视觉引导）
      const innerSide = seg.turnSign;
      const kerbCount = 5;
      for (let i = 0; i < kerbCount; i++) {
        const s = seg.sStart + (seg.length * (i + 0.5)) / kerbCount;
        const smp = sampleKartTrack(s, innerSide * (KART_ASPHALT_HALF_W + 0.22));
        const kerb = new THREE.Mesh(kerbBlockGeo, kerbMat);
        kerb.position.set(smp.x, KART_ROAD_Y + 0.025, smp.z);
        // 局部 +X 沿赛道切线方向：rotateY(a) 将 (1,0,0) 映至 (cos a, 0, -sin a)
        kerb.rotation.y = Math.atan2(-smp.tz, smp.tx);
        raceRoot.add(kerb);
      }
    }

    // 3. 10 块路面发光加速带（法线严格朝 +Y，画布顶部箭头朝局部 +Z 前进方向）
    const padGeo = this.g(new THREE.PlaneGeometry(3.0, 5.2));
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

    for (const pad of KART_BOOST_PADS) {
      const msh = new THREE.Mesh(padGeo, padMat);
      msh.position.set(pad.x, KART_ROAD_Y + 0.028, pad.z);
      msh.rotation.y = pad.yaw;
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

  stampSkidmark(x: number, z: number, yaw: number): void {
    _tmpPos.set(x, KART_ROAD_Y + 0.018, z);
    _tmpEuler.set(0, yaw, 0);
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
