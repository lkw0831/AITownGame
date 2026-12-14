import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Accessory, HumanFigure, HumanSpec } from './humanFigure.js';

/**
 * 三种卡通化风格的样板构建器（仅供挑选风格用，选定后并入 `humanFigure.ts`）：
 * - chibi：Q 版大头，3 头身，大眼睛 + 高光 + 腮红
 * - clay：黏土手办，无脖子、豆豆眼、圆角哑光
 * - toon：卡通描边，5 头身，三阶色阶 + 反向外壳描边
 */
export type FigureStyle = 'chibi' | 'clay' | 'toon';

interface StyleParams {
  headR: number;
  headY: number;
  headZ: number;
  /** 头心相对颈根的高度系数，<1 表示头嵌进肩里（没有脖子） */
  headLift: number;
  neck: number;
  neckR: number;
  thigh: number;
  shin: number;
  footH: number;
  /** 髋枢轴到颈根的高度 */
  torsoH: number;
  hipR: number;
  waistR: number;
  chestR: number;
  shoulderR: number;
  zK: number;
  armR: number;
  foreR: number;
  upperLen: number;
  foreLen: number;
  handR: number;
  /** 静止时手臂外张角 */
  splay: number;
  legR: number;
  shinR: number;
  shoeK: number;
  skirtLen: number;
  eye: 'big' | 'dot' | 'anime';
  blush: boolean;
  ears: boolean;
  /** 反向外壳描边宽度，0 = 不描边 */
  outline: number;
  sat: number;
  light: number;
}

const STYLES: Record<FigureStyle, StyleParams> = {
  chibi: {
    headR: 0.262, headY: 0.97, headZ: 0.98, headLift: 0.78, neck: 0, neckR: 0.05,
    thigh: 0.2, shin: 0.2, footH: 0.1, torsoH: 0.62,
    hipR: 0.15, waistR: 0.128, chestR: 0.146, shoulderR: 0.136, zK: 0.8,
    armR: 0.047, foreR: 0.043, upperLen: 0.2, foreLen: 0.19, handR: 0.058, splay: 0.22,
    legR: 0.066, shinR: 0.056, shoeK: 1.3, skirtLen: 0.2,
    eye: 'big', blush: true, ears: true, outline: 0, sat: 1.18, light: 0.03,
  },
  clay: {
    headR: 0.238, headY: 0.94, headZ: 1, headLift: 0.74, neck: 0, neckR: 0.055,
    thigh: 0.18, shin: 0.18, footH: 0.11, torsoH: 0.64,
    hipR: 0.162, waistR: 0.148, chestR: 0.156, shoulderR: 0.142, zK: 0.88,
    armR: 0.055, foreR: 0.052, upperLen: 0.2, foreLen: 0.19, handR: 0.066, splay: 0.26,
    legR: 0.076, shinR: 0.068, shoeK: 1.4, skirtLen: 0.21,
    eye: 'dot', blush: true, ears: false, outline: 0, sat: 1.05, light: 0.06,
  },
  toon: {
    headR: 0.176, headY: 1.05, headZ: 0.98, headLift: 0.93, neck: 0.055, neckR: 0.042,
    thigh: 0.37, shin: 0.35, footH: 0.08, torsoH: 0.5,
    hipR: 0.148, waistR: 0.112, chestR: 0.132, shoulderR: 0.136, zK: 0.7,
    armR: 0.04, foreR: 0.035, upperLen: 0.27, foreLen: 0.25, handR: 0.044, splay: 0.12,
    legR: 0.068, shinR: 0.05, shoeK: 1, skirtLen: 0.3,
    eye: 'anime', blush: false, ears: true, outline: 0.011, sat: 1.12, light: 0.02,
  },
};

type MatKind = 'cloth' | 'skin' | 'hair' | 'gloss' | 'matte';
const matCache = new Map<string, THREE.Material>();
let toonRamp: THREE.DataTexture | null = null;
let outlineMaterial: THREE.MeshBasicMaterial | null = null;

function getToonRamp(): THREE.DataTexture {
  if (!toonRamp) {
    toonRamp = new THREE.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, THREE.RedFormat);
    toonRamp.minFilter = THREE.NearestFilter;
    toonRamp.magFilter = THREE.NearestFilter;
    toonRamp.needsUpdate = true;
  }
  return toonRamp;
}

function getOutlineMaterial(): THREE.MeshBasicMaterial {
  if (!outlineMaterial) {
    outlineMaterial = new THREE.MeshBasicMaterial({ color: 0x1c1a22, side: THREE.BackSide });
  }
  return outlineMaterial;
}

function makeMat(style: FigureStyle, kind: MatKind, hex: number): THREE.Material {
  const color = new THREE.Color(hex);
  if (style === 'toon') {
    return new THREE.MeshToonMaterial({ color, gradientMap: getToonRamp() });
  }
  const rough = style === 'clay' ? 0.96 : kind === 'hair' ? 0.66 : kind === 'gloss' ? 0.3 : kind === 'skin' ? 0.6 : 0.75;
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
  if (kind === 'skin') {
    m.emissive = color.clone().multiplyScalar(style === 'clay' ? 0.14 : 0.1);
  }
  return m;
}

function sharedMat(style: FigureStyle, kind: MatKind, hex: number): THREE.Material {
  const key = `${style}:${kind}:${hex}`;
  let m = matCache.get(key);
  if (!m) {
    m = makeMat(style, kind, hex);
    matCache.set(key, m);
  }
  return m;
}

/** 配色提亮：饱和度乘 sat，明度加 light */
function boost(hex: number, sat: number, light: number): number {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(1, hsl.s * sat), Math.min(0.92, hsl.l + light));
  return c.getHex();
}

function squash(geo: THREE.BufferGeometry, zK: number): THREE.BufferGeometry {
  if (zK === 1) return geo;
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, pos.getZ(i) * zK);
    const nx = nor.getX(i);
    const ny = nor.getY(i);
    const nz = nor.getZ(i) / zK;
    const len = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i, nx / len, ny / len, nz / len);
  }
  return geo;
}

/** 按材质合并几何体；描边风格额外生成一层沿法线外扩的反向外壳 */
class Part {
  private readonly buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  constructor(private readonly outline = 0) {}

  addQ(
    mat: THREE.Material,
    geo: THREE.BufferGeometry,
    pos: [number, number, number] = [0, 0, 0],
    quat = new THREE.Quaternion(),
    scale: [number, number, number] = [1, 1, 1],
  ): this {
    geo.applyMatrix4(
      new THREE.Matrix4().compose(new THREE.Vector3(...pos), quat, new THREE.Vector3(...scale)),
    );
    const list = this.buckets.get(mat) ?? [];
    list.push(geo);
    this.buckets.set(mat, list);
    return this;
  }

  add(
    mat: THREE.Material,
    geo: THREE.BufferGeometry,
    pos: [number, number, number] = [0, 0, 0],
    rot: [number, number, number] = [0, 0, 0],
    scale: [number, number, number] = [1, 1, 1],
  ): this {
    return this.addQ(mat, geo, pos, new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), scale);
  }

  private merged(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
    const list = geos.some((g) => !g.index) ? geos.map((g) => (g.index ? g.toNonIndexed() : g)) : geos;
    return list.length === 1 ? list[0] : (mergeGeometries(list, false) ?? list[0]);
  }

  build(target: THREE.Group, receive: boolean): void {
    for (const [mat, geos] of this.buckets) {
      const geo = this.merged(geos);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = receive && mat.side !== THREE.DoubleSide;
      target.add(mesh);
      if (this.outline > 0) {
        const hull = geo.clone();
        const p = hull.getAttribute('position');
        const n = hull.getAttribute('normal');
        for (let i = 0; i < p.count; i++) {
          p.setXYZ(i, p.getX(i) + n.getX(i) * this.outline, p.getY(i) + n.getY(i) * this.outline, p.getZ(i) + n.getZ(i) * this.outline);
        }
        target.add(new THREE.Mesh(hull, getOutlineMaterial()));
      }
    }
  }

  /** 单一材质的部件合并成一个可动画的网格 */
  buildMesh(target: THREE.Group, y: number): THREE.Mesh {
    const [[mat, geos]] = [...this.buckets];
    const mesh = new THREE.Mesh(this.merged(geos), mat);
    mesh.position.y = y;
    target.add(mesh);
    return mesh;
  }
}

const v2 = (r: number, y: number) => new THREE.Vector2(r, y);
const UNIT = (w: number, h: number) => new THREE.SphereGeometry(1, w, h);

export function buildStylizedFigure(spec: HumanSpec, style: FigureStyle): HumanFigure {
  const P = STYLES[style];
  const seg = (n: number) => Math.max(6, Math.round(n * spec.detail));
  const receive = spec.detail >= 1;
  const child = spec.build === 'child';
  const bk = child ? 0.88 : spec.build === 'slim' ? 0.93 : spec.build === 'sturdy' ? 1.12 : 1;
  const female = spec.female;
  const hipR = P.hipR * bk * (female ? 1.03 : 1);
  const waistR = P.waistR * bk * (female ? 0.95 : 1.05);
  const chestR = P.chestR * bk;
  const shoulderR = P.shoulderR * (female ? 0.94 : 1.04) * (child ? 0.92 : 1);
  const T = P.torsoH;
  const hipY = P.thigh + P.shin + P.footH + 0.01;
  const has = (a: Accessory) => spec.accessories.includes(a);
  const outline = P.outline;
  /** 躯干正面在横向偏移 x 处的 z */
  const frontZ = (x: number, r: number) => P.zK * Math.sqrt(Math.max(0, r * r - x * x));

  const skin = sharedMat(style, 'skin', spec.skinHex);
  const hairMat = sharedMat(style, 'hair', boost(spec.hairHex, P.sat, P.light * 0.4));
  const topMat = makeMat(style, 'cloth', boost(spec.topHex, P.sat, P.light));
  const bottomMat = sharedMat(style, 'cloth', boost(spec.bottomHex, P.sat, P.light));
  const innerMat = sharedMat(style, 'cloth', spec.innerHex);
  const accentMat = sharedMat(style, 'cloth', boost(spec.accentHex, P.sat, P.light));
  const darkMat = sharedMat(style, 'matte', 0x23262b);
  const shoeMat = sharedMat(style, 'gloss', spec.shoeHex);
  const soleMat = sharedMat(style, 'matte', spec.shoes === 'sneaker' ? 0xf4f2ec : 0x1c1e22);
  const eyeMat = sharedMat(style, 'gloss', 0x2b1d1a);
  const whiteMat = sharedMat(style, 'matte', 0xffffff);
  const mouthMat = sharedMat(style, 'matte', 0x9a4a4a);
  const noseMat = sharedMat(style, 'skin', new THREE.Color(spec.skinHex).multiplyScalar(0.86).getHex());
  const highlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const blushMat = new THREE.MeshBasicMaterial({
    color: 0xf08a8a,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });

  const root = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = hipY;
  root.add(body);

  // ── 躯干：圆润车削体，上装略大一圈压在裤腰/裙腰上 ──
  const layer = spec.top === 'jacket' || spec.top === 'coat' ? 0.012 : 0.006;
  const bodyPart = new Part(outline);
  bodyPart.add(
    topMat,
    squash(
      new THREE.LatheGeometry(
        [
          v2(waistR + layer + 0.012, T * 0.2),
          v2(waistR + layer, T * 0.3),
          v2(chestR + layer, T * 0.6),
          v2(shoulderR + layer, T * 0.8),
          v2(shoulderR * 0.8 + layer, T * 0.92),
          v2(shoulderR * 0.45, T * 0.99),
          v2(0.001, T * 1.02),
        ],
        seg(18),
      ),
      P.zK,
    ),
  );

  const skirtLen = spec.hem ? spec.hem * (P.skirtLen / 0.3) : P.skirtLen;
  if (spec.bottom === 'trousers' || spec.bottom === 'shorts') {
    bodyPart.add(
      bottomMat,
      squash(
        new THREE.LatheGeometry(
          [
            v2(hipR * 0.5, -0.06),
            v2(hipR * 0.93 + 0.004, -0.02),
            v2(hipR + 0.004, 0.05),
            v2(waistR + 0.004, T * 0.26),
          ],
          seg(16),
        ),
        P.zK,
      ),
    );
  } else {
    const skirtMat = spec.bottom === 'dress' ? topMat : bottomMat;
    const hemR = hipR + 0.02 + skirtLen * 0.3;
    bodyPart.add(
      skirtMat,
      squash(
        new THREE.LatheGeometry(
          [
            v2(0.001, -skirtLen),
            v2(hemR - 0.02, -skirtLen),
            v2(hemR, -skirtLen + 0.02),
            v2(hipR + 0.012, 0.02),
            v2(waistR + 0.005, T * 0.24),
          ],
          seg(18),
        ),
        P.zK * 1.05,
      ),
    );
  }
  if (spec.top === 'coat') {
    const coatLen = skirtLen + 0.08;
    bodyPart.add(
      topMat,
      squash(
        new THREE.LatheGeometry(
          [
            v2(0.001, -coatLen),
            v2(hipR + 0.03, -coatLen),
            v2(hipR + 0.02, 0.02),
            v2(waistR + 0.014, T * 0.24),
          ],
          seg(18),
        ),
        P.zK * 1.05,
      ),
    );
  }

  // 敞开的前襟 / 衬衫门襟
  const open = spec.top === 'jacket' || spec.top === 'coat';
  if (open || spec.top === 'shirt') {
    const w = open ? 0.42 : 0.22;
    bodyPart.add(
      innerMat,
      squash(
        new THREE.LatheGeometry(
          [
            v2(waistR + layer + 0.006, T * 0.24),
            v2(chestR + layer + 0.006, T * 0.6),
            v2(shoulderR + layer + 0.006, T * 0.8),
            v2(shoulderR * 0.8 + layer + 0.004, T * 0.92),
          ],
          seg(6),
          -w / 2,
          w,
        ),
        P.zK,
      ),
    );
  }
  if (P.neck > 0) {
    const tube = (spec.top === 'sweater' ? 0.022 : 0.011) * (style === 'toon' ? 0.8 : 1.1);
    bodyPart.add(topMat, new THREE.TorusGeometry(P.neckR * 1.5, tube, 8, seg(16)), [0, T * 0.99, 0], [Math.PI / 2, 0, 0]);
  }
  if (spec.hood) {
    bodyPart.add(topMat, UNIT(seg(12), seg(8)), [0, T * 0.9, -(chestR * P.zK + 0.02)], [0, 0, 0], [shoulderR * 0.8, T * 0.16, 0.07]);
  }
  if (has('scarf')) {
    const sr = P.neck > 0 ? P.neckR * 2 : shoulderR * 1.05;
    bodyPart.add(accentMat, new THREE.TorusGeometry(sr, 0.034, 8, seg(18)), [0, T * (P.neck > 0 ? 1.02 : 0.9), 0], [Math.PI / 2, 0, 0]);
    bodyPart.add(accentMat, new RoundedBoxGeometry(0.075, T * 0.34, 0.03, 2, 0.012), [sr * 0.5, T * 0.68, frontZ(sr * 0.5, chestR) + 0.012], [0.08, 0, 0]);
  }
  if (has('badge')) {
    const bx = chestR * 0.45;
    bodyPart.add(whiteMat, new RoundedBoxGeometry(0.052, 0.072, 0.01, 2, 0.004), [bx, T * 0.62, frontZ(bx, chestR + layer) + 0.006]);
    bodyPart.add(darkMat, new RoundedBoxGeometry(0.018, 0.022, 0.012, 2, 0.003), [bx, T * 0.62 + 0.02, frontZ(bx, chestR + layer) + 0.008]);
  }
  if (has('bag')) {
    if (spec.bag === 'backpack') {
      const bd = 0.13;
      bodyPart.add(accentMat, new RoundedBoxGeometry(shoulderR * 1.5, T * 0.55, bd, 3, 0.04), [0, T * 0.52, -(chestR * P.zK + bd * 0.45)]);
      for (const s of [-1, 1]) {
        const sx = s * shoulderR * 0.55;
        bodyPart.add(accentMat, new RoundedBoxGeometry(0.034, T * 0.5, 0.014, 2, 0.006), [sx, T * 0.62, frontZ(sx, chestR + layer) + 0.008]);
      }
    } else {
      const big = style === 'toon' ? 1 : 1.2;
      const bagW = 0.09 * big;
      const bagX = -(hipR + bagW * 0.5 + 0.004);
      const bagY = T * 0.08;
      bodyPart.add(accentMat, new RoundedBoxGeometry(bagW, 0.2 * big, 0.24 * big, 3, 0.035), [bagX, bagY, 0]);
      const sx = shoulderR * 0.7;
      const sy = T * 0.9;
      const dx = sx - bagX;
      const dy = sy - bagY;
      const len = Math.hypot(dx, dy);
      for (const s of [-1, 1]) {
        bodyPart.add(
          accentMat,
          new RoundedBoxGeometry(0.024, len, 0.012, 2, 0.005),
          [(sx + bagX) / 2, (sy + bagY) / 2, s * (frontZ(0, chestR) * 0.92 + 0.014)],
          [0, 0, -Math.atan2(dx, dy)],
        );
      }
    }
  }
  bodyPart.build(body, receive);

  // ── 腿：胶囊体，髋/膝双枢轴 ──
  const legMat = spec.bottom === 'trousers' || spec.bottom === 'shorts' ? bottomMat : skin;
  const footY = -(P.shin + P.footH);
  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * hipR * 0.5, -0.01, 0);
    body.add(hip);
    const thigh = new Part(outline);
    thigh.add(legMat, new THREE.CapsuleGeometry(P.legR, P.thigh, 4, seg(12)), [0, -P.thigh / 2, 0]);
    if (spec.bottom === 'shorts') {
      thigh.add(bottomMat, new THREE.CapsuleGeometry(P.legR + 0.008, P.thigh * 0.5, 4, seg(12)), [0, -P.thigh * 0.25, 0]);
    }
    thigh.build(hip, receive);

    const knee = new THREE.Group();
    knee.position.y = -P.thigh;
    hip.add(knee);
    const shin = new Part(outline);
    shin.add(legMat, new THREE.CapsuleGeometry(P.shinR, P.shin, 4, seg(12)), [0, -P.shin / 2, 0]);
    const sk = P.shoeK;
    shin.add(shoeMat, UNIT(seg(14), seg(10)), [0, footY + 0.05 * sk, 0.03 * sk], [0, 0, 0], [0.058 * sk, 0.05 * sk, 0.118 * sk]);
    shin.add(soleMat, UNIT(seg(14), seg(8)), [0, footY + 0.014 * sk, 0.03 * sk], [0, 0, 0], [0.062 * sk, 0.016 * sk, 0.122 * sk]);
    shin.build(knee, receive);
    return { hip, knee };
  };
  const left = makeLeg(-1);
  const right = makeLeg(1);

  // ── 手臂：胶囊体，肩枢轴埋进肩线里，静止时微张 ──
  const longSleeve = spec.top !== 'tee';
  const sleeve = { tee: 0.008, shirt: 0.006, jacket: 0.01, sweater: 0.014, coat: 0.016 }[spec.top];
  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (shoulderR - P.armR * 0.2), T * 0.8, 0);
    shoulder.rotation.z = side * P.splay;
    body.add(shoulder);
    const upper = new Part(outline);
    if (longSleeve) {
      upper.add(topMat, new THREE.CapsuleGeometry(P.armR + sleeve, P.upperLen, 4, seg(12)), [0, -P.upperLen / 2, 0]);
    } else {
      upper.add(skin, new THREE.CapsuleGeometry(P.armR, P.upperLen, 4, seg(12)), [0, -P.upperLen / 2, 0]);
      upper.add(topMat, new THREE.CapsuleGeometry(P.armR + 0.008, P.upperLen * 0.45, 4, seg(12)), [0, -P.upperLen * 0.2, 0]);
    }
    upper.build(shoulder, receive);

    const elbow = new THREE.Group();
    elbow.position.y = -P.upperLen;
    shoulder.add(elbow);
    const fore = new Part(outline);
    const pad = longSleeve ? sleeve : 0;
    fore.add(longSleeve ? topMat : skin, new THREE.CapsuleGeometry(P.foreR + pad, P.foreLen, 4, seg(12)), [0, -P.foreLen / 2, 0]);
    if (longSleeve && (spec.top === 'sweater' || spec.top === 'coat' || spec.top === 'jacket')) {
      fore.add(topMat, new THREE.TorusGeometry(P.foreR + pad, 0.011, 6, seg(12)), [0, -P.foreLen + 0.006, 0], [Math.PI / 2, 0, 0]);
    }
    fore.add(skin, UNIT(seg(12), seg(10)), [0, -P.foreLen - P.handR * 0.55, 0], [0, 0, 0], [P.handR, P.handR * 1.08, P.handR * 0.8]);
    fore.build(elbow, receive);

    const hand = new THREE.Group();
    hand.position.y = -P.foreLen - P.handR * 0.55;
    elbow.add(hand);
    return { shoulder, elbow, hand };
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // ── 头：椭球头 + 贴面五官（眼睑/眉/嘴独立以便动画） ──
  const R = P.headR;
  const head = new THREE.Group();
  head.position.y = T;
  body.add(head);
  if (P.neck > 0) {
    const neckPart = new Part(outline);
    neckPart.add(skin, new THREE.CylinderGeometry(P.neckR, P.neckR * 1.1, P.neck + 0.08, seg(12)), [0, P.neck / 2 - 0.02, 0]);
    neckPart.build(head, receive);
  }

  const skull = new THREE.Group();
  head.add(skull);
  const hc = P.neck + R * P.headY * P.headLift;
  const onHead = (az: number, el: number, lift = 1): [number, number, number] => [
    Math.sin(az) * Math.cos(el) * R * lift,
    hc + Math.sin(el) * R * P.headY * lift,
    Math.cos(az) * Math.cos(el) * R * P.headZ * lift,
  ];
  const faceQ = (az: number, el: number, roll = 0) =>
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-el, az, roll, 'YXZ'));

  const headPart = new Part(outline);
  headPart.add(skin, UNIT(seg(24), seg(18)), [0, hc, 0], [0, 0, 0], [R, R * P.headY, R * P.headZ]);
  if (P.ears) {
    for (const s of [-1, 1]) {
      headPart.add(skin, UNIT(8, 6), [s * R * 0.97, hc - R * 0.05, -R * 0.04], [0, 0, 0], [R * 0.075, R * 0.15, R * 0.12]);
    }
  }
  headPart.build(skull, receive);

  const eyeAz = P.eye === 'dot' ? 0.36 : 0.38;
  const eyeEl = P.eye === 'anime' ? -0.08 : -0.1;
  const ew = R * (P.eye === 'big' ? 0.15 : P.eye === 'dot' ? 0.085 : 0.215);
  const eh = R * (P.eye === 'big' ? 0.2 : P.eye === 'dot' ? 0.085 : 0.255);
  const ed = R * (P.eye === 'dot' ? 0.07 : 0.045);
  const facePart = new Part();
  for (const s of [-1, 1]) {
    const az = s * eyeAz;
    const q = faceQ(az, eyeEl);
    if (P.eye === 'anime') {
      facePart.addQ(whiteMat, UNIT(seg(12), seg(10)), onHead(az, eyeEl), q, [ew, eh, ed]);
      facePart.addQ(eyeMat, UNIT(seg(12), seg(10)), onHead(az - s * 0.02, eyeEl - 0.01, 1.012), q, [ew * 0.72, eh * 0.8, ed]);
      facePart.addQ(highlightMat, UNIT(8, 6), onHead(az + 0.05, eyeEl + 0.08, 1.035), q, [ew * 0.26, eh * 0.22, ed * 0.5]);
      facePart.addQ(
        darkMat,
        new THREE.TorusGeometry(ew * 1.02, R * 0.02, 6, seg(12), Math.PI * 0.9),
        onHead(az, eyeEl + 0.02, 1.03),
        faceQ(az, eyeEl, Math.PI * 0.05),
        [1, (eh / ew) * 1.02, 1],
      );
    } else if (P.eye === 'big') {
      facePart.addQ(eyeMat, UNIT(seg(12), seg(10)), onHead(az, eyeEl), q, [ew, eh, ed]);
      facePart.addQ(highlightMat, UNIT(8, 6), onHead(az + 0.05, eyeEl + 0.085, 1.03), q, [ew * 0.36, eh * 0.26, ed * 0.6]);
      facePart.addQ(highlightMat, UNIT(8, 6), onHead(az - 0.03, eyeEl - 0.07, 1.03), q, [ew * 0.16, eh * 0.12, ed * 0.5]);
    } else {
      facePart.addQ(eyeMat, UNIT(seg(10), seg(8)), onHead(az, eyeEl, 0.97), q, [ew, eh, ed]);
    }
  }
  if (P.blush) {
    for (const s of [-1, 1]) {
      const el = eyeEl - 0.22;
      facePart.addQ(blushMat, UNIT(10, 8), onHead(s * 0.66, el), faceQ(s * 0.66, el), [R * 0.14, R * 0.085, R * 0.02]);
    }
  }
  if (P.eye === 'anime') {
    facePart.addQ(noseMat, UNIT(8, 6), onHead(0, -0.22), faceQ(0, -0.22), [R * 0.05, R * 0.06, R * 0.06]);
  }
  const lidPart = new Part();
  for (const s of [-1, 1]) {
    const p = onHead(s * eyeAz, eyeEl);
    lidPart.addQ(skin, UNIT(seg(10), seg(8)), [p[0], 0, p[2]], faceQ(s * eyeAz, eyeEl), [ew * 1.14, eh * 1.14, ed * 1.5]);
  }
  const eyelids = lidPart.buildMesh(skull, onHead(0, eyeEl)[1]);
  eyelids.scale.y = 0.001;

  const browGeo = new THREE.CapsuleGeometry(R * 0.022, ew * 1.1, 3, 6);
  browGeo.rotateZ(Math.PI / 2);
  const browEl = eyeEl + (P.eye === 'big' ? 0.36 : 0.3);
  const browL = new THREE.Mesh(browGeo, hairMat);
  browL.position.set(...onHead(-eyeAz, browEl));
  browL.rotation.set(-browEl, -eyeAz, 0, 'YXZ');
  const browR = new THREE.Mesh(browGeo, hairMat);
  browR.position.set(...onHead(eyeAz, browEl));
  browR.rotation.set(-browEl, eyeAz, 0, 'YXZ');

  const mouthGeo = new THREE.TorusGeometry(R * (P.eye === 'dot' ? 0.07 : 0.1), R * 0.016, 6, seg(12), Math.PI);
  mouthGeo.rotateZ(Math.PI);
  const mouthEl = P.eye === 'dot' ? -0.3 : -0.42;
  const mouth = new THREE.Mesh(mouthGeo, mouthMat);
  mouth.position.set(...onHead(0, mouthEl));
  mouth.rotation.set(-mouthEl, 0, 0, 'YXZ');
  skull.add(browL, browR, mouth);

  // ── 头发：闭合的后移发球露出脸，再叠刘海与发型部件 ──
  const hairPart = new Part(outline);
  const buzz = spec.hair === 'buzz';
  hairPart.add(
    hairMat,
    UNIT(seg(22), seg(16)),
    [0, hc + R * (buzz ? 0.06 : 0.12), -R * (buzz ? 0.1 : 0.17)],
    [0, 0, 0],
    [R * (buzz ? 1.03 : 1.06), R * (buzz ? 1.03 : 1.06) * P.headY * 1.03, R * (buzz ? 1.03 : 1.06) * 1.03],
  );
  if (!buzz) {
    const bang = (phiStart: number, phiLength: number, thetaLen: number) =>
      hairPart.add(
        hairMat,
        new THREE.SphereGeometry(R * 1.075, seg(8), seg(5), phiStart, phiLength, 0.02 * Math.PI, thetaLen),
        [0, hc, 0],
        [0, 0, 0],
        [1, P.headY, P.headZ],
      );
    bang(Math.PI / 2 - 0.42 * Math.PI, 0.47 * Math.PI, 0.37 * Math.PI);
    bang(Math.PI / 2 + 0.05 * Math.PI, 0.37 * Math.PI, 0.31 * Math.PI);
  }
  if (spec.hair === 'messy') {
    const tufts: Array<[number, number, number, number, number]> = [
      [0, 1.28, 0.1, 0.5, 0.2],
      [0.3, 1.2, 0, -0.3, 0.5],
      [-0.3, 1.2, 0.05, 0.3, -0.5],
      [0.12, 1.22, -0.3, -0.6, 0.1],
      [-0.18, 1.24, -0.2, -0.5, -0.3],
    ];
    for (const [x, y, z, rx, rz] of tufts) {
      hairPart.add(hairMat, new THREE.ConeGeometry(R * 0.16, R * 0.34, 6), [x * R, hc + y * R * P.headY, z * R], [rx, 0, rz]);
    }
  } else if (spec.hair === 'bob') {
    hairPart.add(hairMat, UNIT(seg(18), seg(12)), [0, hc - R * 0.25, -R * 0.22], [0, 0, 0], [R * 1.1, R * 0.9, R * 1.05]);
  } else if (spec.hair === 'bun') {
    hairPart.add(hairMat, UNIT(seg(12), seg(10)), [0, hc + R * P.headY * 0.95, -R * 0.5], [0, 0, 0], [R * 0.36, R * 0.36, R * 0.36]);
  } else if (spec.hair === 'lowTail') {
    hairPart.add(hairMat, new THREE.CapsuleGeometry(R * 0.17, R * 0.55, 4, seg(8)), [0, hc - R * 0.75, -R * 1.0], [0.45, 0, 0]);
  } else if (spec.hair === 'highTail') {
    hairPart.add(hairMat, new THREE.CapsuleGeometry(R * 0.18, R * 0.9, 4, seg(8)), [0, hc + R * 0.35, -R * 1.25], [0.75, 0, 0]);
  } else if (spec.hair === 'long') {
    hairPart.add(hairMat, new THREE.CapsuleGeometry(R * 0.9, R, 6, seg(16)), [0, hc - R * 0.75, -R * 0.55], [0, 0, 0], [1, 1, 0.5]);
  }

  if (has('glasses')) {
    const gr = Math.max(ew, eh) * 1.25;
    for (const s of [-1, 1]) {
      facePart.addQ(darkMat, new THREE.TorusGeometry(gr, R * 0.022, 6, seg(14)), onHead(s * eyeAz, eyeEl, 1.07), faceQ(s * eyeAz, eyeEl));
    }
    facePart.add(darkMat, new RoundedBoxGeometry(gr * 0.8, R * 0.03, R * 0.03, 2, 0.004), onHead(0, eyeEl, 1.07));
  }
  if (has('hat')) {
    hairPart.add(accentMat, new THREE.SphereGeometry(R * 1.17, seg(16), seg(8), 0, Math.PI * 2, 0, 0.42 * Math.PI), [0, hc + R * 0.1, -R * 0.03], [0, 0, 0], [1, P.headY, 1.03]);
    hairPart.add(accentMat, UNIT(seg(14), seg(8)), [0, hc + R * 0.38, R * 0.95], [0.12, 0, 0], [R * 0.7, R * 0.05, R * 0.5]);
  }
  if (has('headphones')) {
    hairPart.add(darkMat, new THREE.TorusGeometry(R * 1.13, R * 0.06, 6, seg(16), Math.PI), [0, hc, -R * 0.02]);
    for (const s of [-1, 1]) {
      hairPart.add(darkMat, new THREE.CylinderGeometry(R * 0.3, R * 0.3, R * 0.16, seg(12)), [s * R * 1.1, hc - R * 0.05, 0], [0, 0, Math.PI / 2]);
    }
  }
  if (has('headband')) {
    hairPart.add(accentMat, new THREE.TorusGeometry(R * 1.1, R * 0.055, 6, seg(18), Math.PI), [0, hc, -R * 0.05], [-0.35, 0, 0]);
  }
  facePart.build(skull, false);
  hairPart.build(skull, receive);

  root.scale.setScalar(spec.heightScale);
  const topY = hipY + T + hc + R * P.headY * 1.2;
  return {
    root,
    body,
    head,
    skull,
    leftLeg: left.hip,
    rightLeg: right.hip,
    leftKnee: left.knee,
    rightKnee: right.knee,
    leftArm: leftArm.shoulder,
    rightArm: rightArm.shoulder,
    leftElbow: leftArm.elbow,
    rightElbow: rightArm.elbow,
    leftHand: leftArm.hand,
    rightHand: rightArm.hand,
    eyelids,
    browL,
    browR,
    mouth,
    topMat: topMat as unknown as THREE.MeshPhysicalMaterial,
    dispose: () => {
      topMat.dispose();
      highlightMat.dispose();
      blushMat.dispose();
    },
    hipY,
    stoopRad: spec.stoop * 0.16,
    heightM: topY * spec.heightScale,
  };
}
