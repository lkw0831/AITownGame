import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEFAULT_RESIDENTS, type ResidentAppearance } from '@aitown/shared';

type HairStyle = 'short' | 'messy' | 'buzz' | 'bob' | 'bun' | 'lowTail' | 'highTail' | 'long';
type TopKind = 'tee' | 'jersey' | 'shirt' | 'jacket' | 'sweater' | 'coat';
type BottomKind = 'trousers' | 'shorts' | 'skirt' | 'dress';
type ShoeKind = 'sneaker' | 'leather' | 'flat';
type BagKind = 'shoulder' | 'backpack';
type Accessory = 'glasses' | 'hat' | 'scarf' | 'bag' | 'headphones' | 'badge' | 'headband';
export type Build = 'slim' | 'normal' | 'sturdy' | 'child';

export interface HumanSpec {
  heightScale: number;
  build: Build;
  female: boolean;
  skinHex: number;
  hairHex: number;
  hair: HairStyle;
  top: TopKind;
  topHex: number;
  /** 衬衫门襟、夹克大衣敞开处与袖口露出的内搭色 */
  innerHex: number;
  bottom: BottomKind;
  bottomHex: number;
  shoes: ShoeKind;
  shoeHex: number;
  accessories: Accessory[];
  bag: BagKind;
  hood: boolean;
  /** 裙摆/大衣下摆长度（米），0 表示按款式取默认值 */
  hem: number;
  accentHex: number;
  /** 0..1，驼背与前倾程度 */
  stoop: number;
  /** 1 = 具名街坊，0.6 = 路人（降低分段数） */
  detail: number;
}

export interface HumanFigure {
  root: THREE.Group;
  /** 髋部枢轴 */
  body: THREE.Group;
  /** 颈部枢轴（转头） */
  head: THREE.Group;
  /** 随头身比缩放的头部内层，挂头盔/眼镜等随头缩放的道具 */
  skull: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  eyelids: THREE.Mesh;
  browL: THREE.Mesh;
  browR: THREE.Mesh;
  mouth: THREE.Mesh;
  /** 每个 figure 独占的上装材质，供 setOutfitHex 改色 */
  topMat: THREE.MeshPhysicalMaterial;
  /** 释放独占材质（共享材质与几何体由模块缓存持有，不随单个 figure 释放） */
  dispose: () => void;
  /** 未缩放的髋枢轴高度，坐姿/骑行偏移以它为基准 */
  hipY: number;
  stoopRad: number;
  /** 实际身高（米），名牌与气泡按它定位 */
  heightM: number;
}

const SKIN_TONES = [0xf2cfb1, 0xe8be9c, 0xdfb18d];
const HAIR_TONES = [0x241f1d, 0x3d2c23, 0x1b1c20];

type MatKind = 'cloth' | 'clothOpen' | 'skin' | 'hair' | 'leather' | 'matte';
const sharedMats = new Map<string, THREE.Material>();

function makeMat(kind: MatKind, hex: number): THREE.MeshPhysicalMaterial {
  const color = new THREE.Color(hex);
  switch (kind) {
    case 'cloth':
      return new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.84,
        sheen: 0.55,
        sheenRoughness: 0.55,
        sheenColor: color.clone().lerp(new THREE.Color(0xffffff), 0.35),
      });
    case 'clothOpen':
      return new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.84,
        sheen: 0.55,
        sheenRoughness: 0.55,
        sheenColor: color.clone().lerp(new THREE.Color(0xffffff), 0.35),
        side: THREE.DoubleSide,
        shadowSide: THREE.BackSide,
      });
    case 'skin':
      return new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.62,
        emissive: color.clone().multiplyScalar(0.07),
      });
    case 'hair':
      return new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.58,
        side: THREE.DoubleSide,
        shadowSide: THREE.BackSide,
      });
    case 'leather':
      return new THREE.MeshPhysicalMaterial({ color, roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.35 });
    case 'matte':
      return new THREE.MeshPhysicalMaterial({ color, roughness: 0.72 });
  }
}

function sharedMat(kind: MatKind, hex: number): THREE.MeshPhysicalMaterial {
  const key = `${kind}:${hex}`;
  let m = sharedMats.get(key);
  if (!m) {
    m = makeMat(kind, hex);
    sharedMats.set(key, m);
  }
  return m as THREE.MeshPhysicalMaterial;
}

/** 把一个刚体部件里的几何体按材质合并成少量网格，46 人同屏时把 draw call 压到最低 */
class Part {
  private readonly buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(
    mat: THREE.Material,
    geo: THREE.BufferGeometry,
    pos: [number, number, number] = [0, 0, 0],
    rot: [number, number, number] = [0, 0, 0],
    scale: [number, number, number] = [1, 1, 1],
  ): this {
    geo.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...pos),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
        new THREE.Vector3(...scale),
      ),
    );
    const list = this.buckets.get(mat) ?? [];
    list.push(geo);
    this.buckets.set(mat, list);
    return this;
  }

  private merge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
    if (geos.length === 1) return geos[0];
    const merged = mergeGeometries(geos, false);
    if (!merged) {
      for (let i = 1; i < geos.length; i++) geos[i].dispose();
      return geos[0];
    }
    for (const g of geos) g.dispose();
    return merged;
  }

  build(target: THREE.Group, receiveShadow: boolean): void {
    for (const [mat, geos] of this.buckets) {
      const mesh = new THREE.Mesh(this.merge(geos), mat);
      // 动态角色不写入阴影贴图（否则贴图必须高频重渲染），改用脚下的接触阴影贴片
      mesh.castShadow = false;
      // 薄壳（裙摆、大衣下摆、头发）双面渲染时前后表面深度几乎相同，接收阴影必然出现条纹
      mesh.receiveShadow = receiveShadow && mat.side !== THREE.DoubleSide;
      target.add(mesh);
    }
  }

  /** 单一材质的部件合并成一个可动画的网格 */
  buildMesh(target: THREE.Group, y: number): THREE.Mesh {
    const [[mat, geos]] = [...this.buckets];
    const mesh = new THREE.Mesh(this.merge(geos), mat);
    mesh.position.y = y;
    target.add(mesh);
    return mesh;
  }
}

/** 车削体压成椭圆截面；颈部以上逐渐恢复正圆，避免脖子从领口前后穿出 */
function squashZ(geo: THREE.BufferGeometry, zK: number, y0 = 0.5, y1 = 0.572): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const k = y <= y0 ? zK : zK + (1 - zK) * Math.min(1, (y - y0) / Math.max(1e-6, y1 - y0));
    pos.setZ(i, pos.getZ(i) * k);
    const nx = nor.getX(i);
    const ny = nor.getY(i);
    const nz = nor.getZ(i) / k;
    const len = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(i, nx / len, ny / len, nz / len);
  }
  return geo;
}

/** 身高越矮头越大：0.93 以上 7 头身，0.87 约 6.2 头身，0.62 约 5.2 头身 */
function headScaleFor(heightScale: number): number {
  if (heightScale >= 0.93) return 1;
  if (heightScale >= 0.87) return 1 + ((0.93 - heightScale) / 0.06) * 0.18;
  return 1.18 + ((0.87 - heightScale) / 0.25) * 0.17;
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

/** 脚下的软接触阴影：所有角色共用一张径向渐变贴片，代替写入阴影贴图 */
let blobGeo: THREE.PlaneGeometry | null = null;
let blobMat: THREE.MeshBasicMaterial | null = null;
export function addBlobShadow(root: THREE.Group): void {
  if (!blobGeo || !blobMat) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(32, 32, 3, 32, 32, 32);
      grad.addColorStop(0, 'rgba(0,0,0,0.6)');
      grad.addColorStop(0.6, 'rgba(0,0,0,0.26)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    }
    blobGeo = new THREE.PlaneGeometry(1.15, 1.15);
    blobGeo.rotateX(-Math.PI / 2);
    blobMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
      toneMapped: false,
    });
  }
  const blob = new THREE.Mesh(blobGeo, blobMat);
  blob.position.y = 0.025;
  blob.renderOrder = 2;
  root.add(blob);
}

export function buildHumanFigure(spec: HumanSpec): HumanFigure {
  const seg = (n: number) => Math.max(6, Math.round(n * spec.detail));
  const receive = spec.detail >= 1;
  const headScale = headScaleFor(spec.heightScale);
  const hipY = 0.86 - (headScale - 1) * 0.245;
  const legK = (hipY - 0.02) / 0.84;
  const thighLen = 0.4 * legK;
  const shinLen = 0.37 * legK;
  /** 膝枢轴坐标下的地面高度 */
  const groundY = -(shinLen + 0.07 * legK);

  const female = spec.female;
  const sturdy = spec.build === 'sturdy';
  const buildK = spec.build === 'slim' ? 0.9 : sturdy ? 1.14 : 1;
  const hipR = (female ? 0.172 : 0.164) * (sturdy ? 1.08 : buildK);
  const waistR = (female ? 0.124 : 0.146) * buildK;
  const chestR = (female ? 0.142 : 0.158) * (sturdy ? 1.06 : 1);
  const shoulderR = (female ? 0.136 : 0.16) * (sturdy ? 1.05 : 1);
  const neckR = female ? 0.046 : 0.053;
  const zK = female ? 0.64 : 0.6;
  const frontZ = chestR * zK;
  const has = (a: Accessory) => spec.accessories.includes(a);

  const skin = sharedMat('skin', spec.skinHex);
  const hairMat = sharedMat('hair', spec.hairHex);
  const topMat = makeMat('cloth', spec.topHex);
  const topOpen = spec.bottom === 'dress' || spec.top === 'coat' ? makeMat('clothOpen', spec.topHex) : null;
  const bottomMat = sharedMat('cloth', spec.bottomHex);
  const innerMat = sharedMat('cloth', spec.innerHex);
  const accentMat = sharedMat('cloth', spec.accentHex);
  const darkMat = sharedMat('matte', 0x1f2328);
  const shoeMat =
    spec.shoes === 'leather' ? sharedMat('leather', spec.shoeHex) : sharedMat('matte', spec.shoeHex);
  const soleMat = sharedMat('matte', spec.shoes === 'sneaker' ? 0xf2f0ea : 0x1c1e22);

  const root = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = hipY;
  root.add(body);
  addBlobShadow(root);

  // ── 躯干：车削椭圆截面，腰线/胸腔/肩线一次成型 ──
  const profile: Array<[number, number]> = [
    [-0.09, hipR * 0.78],
    [-0.03, hipR * 0.96],
    [0.04, hipR],
    [0.13, (hipR + waistR) / 2],
    [0.21, waistR],
    [0.31, (waistR + chestR) / 2],
    [0.4, chestR],
    [0.47, shoulderR],
    [0.515, shoulderR * 0.74],
    [0.548, neckR * 1.55],
    [0.572, neckR * 1.02],
  ];
  const v2 = (r: number, y: number) => new THREE.Vector2(r, y);
  const layered = spec.top === 'jacket' || spec.top === 'coat' ? 0.01 : 0;
  const upperPts = profile.filter(([y]) => y >= 0.21);
  const bodyPart = new Part();
  bodyPart.add(
    topMat,
    squashZ(
      new THREE.LatheGeometry(
        [v2(waistR + 0.004 + layered, 0.15), ...upperPts.map(([y, r]) => v2(r + layered, y))],
        seg(16),
      ),
      zK,
    ),
  );

  const hem = spec.hem || (spec.bottom === 'dress' ? 0.5 : spec.bottom === 'skirt' ? 0.4 : 0.3);
  if (spec.bottom === 'trousers' || spec.bottom === 'shorts') {
    const pantsPts = [
      ...profile.filter(([y]) => y <= 0.13).map(([y, r]) => v2(r + 0.006, y)),
      v2(waistR + 0.007, 0.17),
    ];
    bodyPart.add(bottomMat, squashZ(new THREE.LatheGeometry(pantsPts, seg(16)), zK));
  } else {
    const skirtMat =
      spec.bottom === 'dress' ? (topOpen ?? topMat) : sharedMat('clothOpen', spec.bottomHex);
    const skirtPts = [
      v2(waistR + 0.008, 0.17),
      v2(hipR + 0.018, 0.03),
      v2(hipR + 0.06, -hem * 0.55),
      v2(hipR + 0.09, -hem),
    ];
    bodyPart.add(skirtMat, squashZ(new THREE.LatheGeometry(skirtPts, seg(18)), 0.84, 9, 9));
  }
  if (spec.top === 'coat' && topOpen) {
    const coatPts = [v2(waistR + 0.014, 0.17), v2(hipR + 0.03, 0), v2(hipR + 0.05, -hem)];
    bodyPart.add(topOpen, squashZ(new THREE.LatheGeometry(coatPts, seg(18)), 0.78, 9, 9));
  }

  // 敞开的前襟 / 衬衫门襟：贴合躯干曲面的局部车削面片
  const frontPts = upperPts.filter(([y]) => y <= 0.515);
  if (spec.top === 'jacket' || spec.top === 'coat') {
    bodyPart.add(
      innerMat,
      squashZ(
        new THREE.LatheGeometry(
          frontPts.map(([y, r]) => v2(r + layered + 0.004, y)),
          seg(6),
          -0.2,
          0.4,
        ),
        zK,
      ),
    );
  } else if (spec.top === 'shirt') {
    bodyPart.add(
      innerMat,
      squashZ(
        new THREE.LatheGeometry(
          frontPts.map(([y, r]) => v2(r + 0.004, y)),
          seg(4),
          -0.12,
          0.24,
        ),
        zK,
      ),
    );
  }

  const collarTube = spec.top === 'sweater' ? 0.024 : spec.top === 'tee' || spec.top === 'jersey' ? 0.011 : 0.015;
  bodyPart.add(
    spec.top === 'jersey' ? accentMat : topMat,
    new THREE.TorusGeometry(neckR * 1.3, collarTube, 8, seg(16)),
    [0, spec.top === 'sweater' ? 0.578 : 0.562, 0],
    [Math.PI / 2, 0, 0],
  );
  if (spec.top === 'jersey') {
    for (const s of [-1, 1]) {
      bodyPart.add(
        accentMat,
        new THREE.TorusGeometry(0.068, 0.009, 6, seg(12)),
        [s * (shoulderR + 0.004), 0.455, 0],
        [0, Math.PI / 2, 0],
      );
    }
  }
  if (spec.hood) {
    bodyPart.add(
      topMat,
      new THREE.SphereGeometry(0.09, seg(12), seg(8)),
      [0, 0.548, -0.092],
      [0, 0, 0],
      [1.15, 0.72, 0.75],
    );
  }

  if (has('scarf')) {
    bodyPart.add(
      accentMat,
      new THREE.TorusGeometry(neckR * 1.65, 0.032, 8, seg(16)),
      [0, 0.566, 0.004],
      [Math.PI / 2, 0, 0],
    );
    bodyPart.add(accentMat, new THREE.BoxGeometry(0.075, 0.2, 0.028), [0.055, 0.45, frontZ + 0.012], [0.08, 0, 0]);
  }
  if (has('badge')) {
    bodyPart.add(sharedMat('matte', 0xf4f4f0), new THREE.BoxGeometry(0.052, 0.072, 0.008), [0.078, 0.4, frontZ + 0.004]);
    bodyPart.add(darkMat, new THREE.BoxGeometry(0.016, 0.022, 0.01), [0.078, 0.442, frontZ + 0.005]);
  }
  if (has('bag')) {
    if (spec.bag === 'backpack') {
      bodyPart.add(accentMat, new THREE.BoxGeometry(0.27, 0.36, 0.15), [0, 0.33, -(frontZ + 0.075)]);
      for (const s of [-1, 1]) {
        bodyPart.add(accentMat, new THREE.BoxGeometry(0.036, 0.34, 0.012), [s * 0.088, 0.38, frontZ + 0.006]);
      }
    } else {
      const bagX = -(hipR + 0.055);
      const strapMat = sharedMat('leather', spec.accentHex);
      const dx = 0.12 - bagX;
      bodyPart.add(strapMat, new THREE.BoxGeometry(0.09, 0.24, 0.26), [bagX, 0, 0]);
      bodyPart.add(
        strapMat,
        new THREE.BoxGeometry(0.022, Math.hypot(dx, 0.4), 0.012),
        [(0.12 + bagX) / 2, 0.3, frontZ + 0.006],
        [0, 0, -Math.atan2(dx, 0.4)],
      );
    }
  }
  bodyPart.build(body, receive);

  // ── 腿：髋/膝双枢轴，关节处用球体遮住接缝 ──
  const bareLegShorts = spec.bottom === 'shorts' && spec.top === 'jersey';
  const legMat = spec.bottom === 'trousers' || (spec.bottom === 'shorts' && !bareLegShorts) ? bottomMat : skin;
  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * hipR * 0.52, -0.02, 0);
    body.add(hip);
    const thigh = new Part();
    thigh.add(bareLegShorts ? bottomMat : legMat, new THREE.SphereGeometry(0.084, seg(12), seg(8)));
    thigh.add(legMat, new THREE.CylinderGeometry(0.084, 0.066, thighLen, seg(12)), [0, -thighLen / 2, 0]);
    if (spec.bottom === 'shorts') {
      thigh.add(
        bottomMat,
        new THREE.CylinderGeometry(0.094, 0.088, thighLen * (bareLegShorts ? 0.72 : 0.55), seg(12)),
        [0, -thighLen * (bareLegShorts ? 0.34 : 0.275), 0],
      );
    }
    thigh.build(hip, receive);

    const knee = new THREE.Group();
    knee.position.y = -thighLen;
    hip.add(knee);
    const shin = new Part();
    shin.add(legMat, new THREE.SphereGeometry(0.066, seg(12), seg(8)));
    shin.add(legMat, new THREE.CylinderGeometry(0.064, 0.05, shinLen, seg(12)), [0, -shinLen / 2, 0]);
    if (bareLegShorts) {
      shin.add(sharedMat('cloth', 0xf8fafc), new THREE.CylinderGeometry(0.056, 0.052, shinLen * 0.34, seg(10)), [0, -shinLen * 0.83, 0]);
    }
    if (spec.shoes === 'sneaker') {
      shin.add(shoeMat, new THREE.SphereGeometry(1, seg(12), seg(8)), [0, groundY + 0.042, 0.035], [0, 0, 0], [0.052, 0.042, 0.125]);
      shin.add(soleMat, new THREE.BoxGeometry(0.104, 0.024, 0.256), [0, groundY + 0.012, 0.035]);
    } else if (spec.shoes === 'leather') {
      shin.add(shoeMat, new THREE.SphereGeometry(1, seg(12), seg(8)), [0, groundY + 0.036, 0.038], [0, 0, 0], [0.049, 0.038, 0.128]);
      shin.add(soleMat, new THREE.BoxGeometry(0.096, 0.016, 0.25), [0, groundY + 0.008, 0.038]);
    } else {
      shin.add(shoeMat, new THREE.SphereGeometry(1, seg(12), seg(8)), [0, groundY + 0.03, 0.032], [0, 0, 0], [0.047, 0.03, 0.118]);
      shin.add(soleMat, new THREE.BoxGeometry(0.092, 0.012, 0.232), [0, groundY + 0.006, 0.032]);
    }
    shin.build(knee, receive);
    return { hip, knee };
  };
  const left = makeLeg(-1);
  const right = makeLeg(1);

  // ── 手臂：肩/肘双枢轴 ──
  const sleeve = { tee: 0.008, jersey: 0, shirt: 0.006, jacket: 0.01, sweater: 0.014, coat: 0.016 }[spec.top];
  const longSleeve = spec.top !== 'tee' && spec.top !== 'jersey';
  const upperLen = 0.29;
  const foreLen = 0.26;
  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (shoulderR + 0.03), 0.455, 0);
    body.add(shoulder);
    const upper = new Part();
    upper.add(spec.top === 'jersey' ? skin : topMat, new THREE.SphereGeometry(0.052 + sleeve * 0.5, seg(12), seg(8)));
    if (longSleeve) {
      upper.add(topMat, new THREE.CylinderGeometry(0.05 + sleeve, 0.044 + sleeve, upperLen, seg(10)), [0, -upperLen / 2, 0]);
    } else {
      upper.add(skin, new THREE.CylinderGeometry(0.048, 0.043, upperLen, seg(10)), [0, -upperLen / 2, 0]);
      if (spec.top === 'tee') {
        upper.add(topMat, new THREE.CylinderGeometry(0.057, 0.054, upperLen * 0.48, seg(10)), [0, -upperLen * 0.24, 0]);
      }
    }
    upper.build(shoulder, receive);

    const elbow = new THREE.Group();
    elbow.position.y = -upperLen;
    shoulder.add(elbow);
    const pad = longSleeve ? sleeve : 0;
    const fore = new Part();
    fore.add(longSleeve ? topMat : skin, new THREE.SphereGeometry(0.046 + pad, seg(10), seg(8)));
    fore.add(longSleeve ? topMat : skin, new THREE.CylinderGeometry(0.044 + pad, 0.036 + pad, foreLen, seg(10)), [0, -foreLen / 2, 0]);
    if (spec.top === 'shirt') {
      fore.add(innerMat, new THREE.CylinderGeometry(0.043, 0.043, 0.028, seg(10)), [0, -foreLen + 0.014, 0]);
    }
    fore.add(skin, new THREE.SphereGeometry(1, seg(10), seg(8)), [0, -foreLen - 0.04, 0], [0, 0, 0], [0.038, 0.052, 0.028]);
    fore.build(elbow, receive);

    const hand = new THREE.Group();
    hand.position.y = -foreLen - 0.04;
    elbow.add(hand);
    return { shoulder, elbow, hand };
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // ── 头颈：头骨 + 下颌 + 耳鼻，眼白瞳孔并入头部网格，眼睑/眉/嘴独立以便动画 ──
  const head = new THREE.Group();
  head.position.y = 0.572;
  body.add(head);
  const neckPart = new Part();
  neckPart.add(skin, new THREE.CylinderGeometry(neckR, neckR * 1.08, 0.13, seg(12)), [0, 0.03, 0]);
  neckPart.build(head, receive);

  const skull = new THREE.Group();
  skull.scale.setScalar(headScale);
  head.add(skull);
  const headPart = new Part();
  headPart.add(skin, new THREE.SphereGeometry(0.115, seg(20), seg(14)), [0, 0.185, 0], [0, 0, 0], [0.82, 1.08, 0.98]);
  headPart.add(skin, new THREE.SphereGeometry(0.085, seg(14), seg(10)), [0, 0.118, 0.012], [0, 0, 0], [0.8, 0.92, 0.94]);
  for (const s of [-1, 1]) {
    headPart.add(skin, new THREE.SphereGeometry(0.028, 8, 6), [s * 0.092, 0.178, -0.004], [0, 0, 0], [0.42, 1, 0.7]);
    headPart.add(sharedMat('matte', 0xf6f4ef), new THREE.SphereGeometry(0.021, seg(10), seg(8)), [s * 0.037, 0.2, 0.098], [0, 0, 0], [1, 0.85, 0.5]);
    headPart.add(sharedMat('matte', 0x1b1a19), new THREE.SphereGeometry(0.011, 8, 6), [s * 0.037, 0.2, 0.106], [0, 0, 0], [1, 1, 0.6]);
  }
  headPart.add(skin, new THREE.SphereGeometry(0.017, 8, 6), [0, 0.162, 0.112], [0, 0, 0], [0.75, 1.15, 1.1]);

  // 发套整体后倾，露出额头与五官
  const buzz = spec.hair === 'buzz';
  headPart.add(
    hairMat,
    new THREE.SphereGeometry(buzz ? 0.117 : 0.122, seg(18), seg(10), 0, Math.PI * 2, 0, Math.PI * (buzz ? 0.5 : 0.56)),
    [0, 0.19, -0.008],
    [buzz ? -0.55 : -0.62, 0, 0],
    [0.85, 1.08, 1.04],
  );
  if (spec.hair === 'messy') {
    const tufts: Array<[number, number, number, number, number]> = [
      [0, 0.318, 0.02, 0.5, 0.2],
      [0.05, 0.305, 0, -0.3, 0.5],
      [-0.05, 0.305, 0.01, 0.3, -0.5],
      [0.02, 0.31, -0.05, -0.6, 0.1],
      [-0.03, 0.312, -0.03, -0.5, -0.3],
      [0, 0.3, 0.06, 0.9, 0],
    ];
    for (const [x, y, z, rx, rz] of tufts) {
      headPart.add(hairMat, new THREE.ConeGeometry(0.03, 0.06, 6), [x, y, z], [rx, 0, rz]);
    }
  } else if (spec.hair === 'bob') {
    headPart.add(
      hairMat,
      new THREE.SphereGeometry(0.126, seg(16), seg(8), (5 * Math.PI) / 6, (4 * Math.PI) / 3, 0.3 * Math.PI, 0.42 * Math.PI),
      [0, 0.185, -0.004],
      [0, 0, 0],
      [0.87, 1.05, 1.02],
    );
  } else if (spec.hair === 'bun') {
    headPart.add(hairMat, new THREE.SphereGeometry(0.052, seg(12), seg(10)), [0, 0.3, -0.055]);
  } else if (spec.hair === 'lowTail') {
    headPart.add(hairMat, new THREE.CapsuleGeometry(0.034, 0.1, 4, seg(8)), [0, 0.105, -0.118], [0.5, 0, 0]);
  } else if (spec.hair === 'highTail') {
    headPart.add(hairMat, new THREE.CapsuleGeometry(0.036, 0.2, 4, seg(8)), [0, 0.245, -0.15], [0.75, 0, 0]);
  } else if (spec.hair === 'long') {
    headPart.add(
      hairMat,
      new THREE.SphereGeometry(0.128, seg(16), seg(10), (5 * Math.PI) / 6 - 0.15, (4 * Math.PI) / 3 + 0.3, 0.28 * Math.PI, 0.56 * Math.PI),
      [0, 0.185, -0.006],
      [0, 0, 0],
      [0.89, 1.5, 1.0],
    );
  }

  if (has('glasses')) {
    for (const s of [-1, 1]) {
      headPart.add(darkMat, new THREE.TorusGeometry(0.027, 0.0045, 6, seg(14)), [s * 0.038, 0.2, 0.109]);
    }
    headPart.add(darkMat, new THREE.BoxGeometry(0.024, 0.005, 0.005), [0, 0.203, 0.111]);
  }
  if (has('hat')) {
    headPart.add(
      accentMat,
      new THREE.SphereGeometry(0.134, seg(16), seg(8), 0, Math.PI * 2, 0, 0.48 * Math.PI),
      [0, 0.225, -0.004],
      [0, 0, 0],
      [0.87, 0.95, 1.03],
    );
    headPart.add(accentMat, new THREE.BoxGeometry(0.15, 0.012, 0.11), [0, 0.245, 0.145], [0.12, 0, 0]);
  }
  if (has('headphones')) {
    headPart.add(darkMat, new THREE.TorusGeometry(0.118, 0.011, 6, seg(16), Math.PI), [0, 0.185, 0]);
    for (const s of [-1, 1]) {
      headPart.add(darkMat, new THREE.CylinderGeometry(0.042, 0.042, 0.03, seg(12)), [s * 0.106, 0.18, 0], [0, 0, Math.PI / 2]);
    }
  }
  if (has('headband')) {
    headPart.add(accentMat, new THREE.TorusGeometry(0.098, 0.012, 6, seg(18)), [0, 0.25, -0.004], [Math.PI / 2 - 0.1, 0, 0]);
  }
  headPart.build(skull, receive);

  const lidPart = new Part();
  for (const s of [-1, 1]) {
    lidPart.add(skin, new THREE.SphereGeometry(0.023, 8, 6), [s * 0.037, 0, 0.099], [0, 0, 0], [1.05, 0.95, 0.62]);
  }
  const eyelids = lidPart.buildMesh(skull, 0.2);
  eyelids.scale.y = 0.02;
  const browGeo = new THREE.BoxGeometry(0.038, 0.009, 0.012);
  const browL = new THREE.Mesh(browGeo, hairMat);
  browL.position.set(-0.038, 0.234, 0.1);
  const browR = new THREE.Mesh(browGeo, hairMat);
  browR.position.set(0.038, 0.234, 0.1);
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.008, 0.01), sharedMat('matte', 0x9a4a4a));
  mouth.position.set(0, 0.126, 0.103);
  skull.add(browL, browR, mouth);

  root.scale.setScalar(spec.heightScale);
  const topY = hipY + 0.572 + 0.309 * headScale;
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
    topMat,
    dispose: () => {
      topMat.dispose();
      topOpen?.dispose();
      // 几何体每个 figure 独立创建，被 VRM 替换时必须释放；脚下的接触阴影贴片是全局共用的
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry !== blobGeo) mesh.geometry.dispose();
      });
    },
    hipY,
    stoopRad: spec.stoop * 0.16,
    heightM: topY * spec.heightScale,
  };
}

/** 20 位街坊的造型表：款式与配饰按职业年龄定，配色沿用后端 appearance */
const RESIDENT_STYLES: Record<string, Partial<HumanSpec>> = {
  res_zhang_niangniang: { hair: 'bun', top: 'sweater', bottom: 'trousers', shoes: 'flat', accessories: ['glasses'], build: 'sturdy', accentHex: 0x7a4b3a },
  res_wang_laoban: { hair: 'short', top: 'shirt', bottom: 'trousers', shoes: 'leather', accessories: [], build: 'sturdy', accentHex: 0x4a3b2c },
  res_li_daifu: { hair: 'short', top: 'coat', bottom: 'trousers', shoes: 'leather', accessories: ['glasses'], build: 'normal', accentHex: 0x9fb4c7, hem: 0.45 },
  res_zhou_pianjing: { hair: 'short', top: 'jacket', bottom: 'trousers', shoes: 'leather', accessories: ['badge'], build: 'sturdy', accentHex: 0x1f2f4d },
  res_lin_xiaoyu: { hair: 'long', top: 'sweater', bottom: 'skirt', shoes: 'leather', accessories: ['bag'], bag: 'shoulder', build: 'slim', accentHex: 0x8a5a44 },
  res_chen_hao: { hair: 'messy', top: 'jacket', hood: true, bottom: 'trousers', shoes: 'sneaker', accessories: ['headphones', 'bag'], bag: 'backpack', build: 'normal', accentHex: 0x2f3b4c },
  res_zhao_jie: { hair: 'bun', top: 'jacket', bottom: 'trousers', shoes: 'flat', accessories: ['badge'], build: 'normal', accentHex: 0x2f5a48 },
  res_liu_daye: { hair: 'short', top: 'jacket', bottom: 'trousers', shoes: 'flat', accessories: ['hat'], build: 'normal', accentHex: 0x3b4a3f },
  res_sun_ting: { hair: 'lowTail', top: 'shirt', bottom: 'skirt', shoes: 'leather', accessories: ['badge'], build: 'slim', accentHex: 0x2b3f5c },
  res_wu_xiaobao: { hair: 'short', top: 'tee', bottom: 'shorts', shoes: 'sneaker', accessories: ['hat'], build: 'slim', accentHex: 0xd94f3d },
  res_lele: { hair: 'short', top: 'tee', bottom: 'shorts', shoes: 'sneaker', accessories: ['bag'], bag: 'backpack', build: 'child', accentHex: 0x2f6fb5 },
  res_lu_fei: { hair: 'short', top: 'jacket', bottom: 'trousers', shoes: 'sneaker', accessories: [], build: 'normal', accentHex: 0xf59e0b },
  res_liao_laoban: { hair: 'short', top: 'shirt', bottom: 'trousers', shoes: 'leather', accessories: [], build: 'sturdy', accentHex: 0x5c1f1f },
  res_lao_tan: { hair: 'short', top: 'sweater', bottom: 'trousers', shoes: 'leather', accessories: ['glasses'], build: 'normal', accentHex: 0x4a4038 },
  res_zhao_xiaoman: { hair: 'highTail', top: 'jacket', bottom: 'trousers', shoes: 'sneaker', accessories: ['bag', 'headphones'], bag: 'backpack', build: 'slim', accentHex: 0x3c5a80 },
  res_tang_tang: { hair: 'long', top: 'shirt', bottom: 'skirt', shoes: 'flat', accessories: ['bag'], bag: 'shoulder', build: 'normal', accentHex: 0xc9b79c },
  res_shen_wei: { hair: 'long', top: 'coat', bottom: 'trousers', shoes: 'leather', accessories: ['scarf'], build: 'slim', accentHex: 0x8c2f39 },
  res_he_laoshi: { hair: 'bun', top: 'shirt', bottom: 'skirt', shoes: 'flat', accessories: ['glasses'], build: 'normal', accentHex: 0x9aa5a0 },
  res_chen_erjie: { hair: 'bun', top: 'jacket', bottom: 'trousers', shoes: 'flat', accessories: [], build: 'sturdy', accentHex: 0x6b3a2a },
  res_wu_popo: { hair: 'bun', top: 'coat', bottom: 'trousers', shoes: 'flat', accessories: ['scarf'], build: 'slim', stoop: 1, accentHex: 0x7d6a8a },
};

const SHOE_HEX: Record<ShoeKind, number> = { sneaker: 0xf0eee8, leather: 0x2b211c, flat: 0x2a2d33 };

export function specForResident(residentId: string, appearance?: ResidentAppearance): HumanSpec {
  const profile = DEFAULT_RESIDENTS.find((r) => r.id === residentId);
  const style = RESIDENT_STYLES[residentId] ?? {};
  const female = profile?.gender === 'female';
  const ageGroup = profile?.ageGroup ?? 'young';
  const shoes = style.shoes ?? 'sneaker';
  return {
    heightScale: appearance?.heightScale ?? 1,
    build: style.build ?? 'normal',
    female,
    skinHex: SKIN_TONES[hash(residentId) % SKIN_TONES.length],
    hairHex: appearance?.hairHex ?? HAIR_TONES[0],
    hair: style.hair ?? (female ? 'long' : 'short'),
    top: style.top ?? 'jacket',
    topHex: appearance?.topHex ?? 0x4b5843,
    innerHex: 0xf1efe9,
    bottom: style.bottom ?? 'trousers',
    bottomHex: appearance?.bottomHex ?? 0x2c3035,
    shoes,
    shoeHex: SHOE_HEX[shoes],
    accessories: style.accessories ?? [],
    bag: style.bag ?? 'shoulder',
    hood: style.hood ?? false,
    hem: style.hem ?? 0,
    accentHex: style.accentHex ?? 0x394a5c,
    stoop: style.stoop ?? (ageGroup === 'elderly' ? 0.45 : ageGroup === 'middle' ? 0.12 : 0),
    detail: 1,
  };
}

/** 玩家化身与远程玩家：只有上装配色是已知的，其余按 seed 变化 */
export function specForPlayer(outfitHex: number, seed: number): HumanSpec {
  const female = seed % 2 === 1;
  const hairs: HairStyle[] = female ? ['long', 'bob', 'highTail', 'bun'] : ['short', 'messy', 'buzz', 'short'];
  const builds: Build[] = ['normal', 'slim', 'normal', 'sturdy'];
  return {
    heightScale: 1,
    build: builds[seed % builds.length],
    female,
    skinHex: SKIN_TONES[seed % SKIN_TONES.length],
    hairHex: HAIR_TONES[seed % HAIR_TONES.length],
    hair: hairs[seed % hairs.length],
    top: 'jacket',
    topHex: outfitHex,
    innerHex: 0xf1efe9,
    bottom: 'trousers',
    bottomHex: [0x2c3035, 0x344152, 0x26292e][seed % 3],
    shoes: 'sneaker',
    shoeHex: SHOE_HEX.sneaker,
    accessories: seed % 3 === 0 ? ['bag'] : [],
    bag: 'backpack',
    hood: seed % 5 === 0,
    hem: 0,
    accentHex: 0x394a5c,
    stoop: 0,
    detail: 1,
  };
}

export function specForPasserby(
  idx: number,
  topColor: string | number,
  bottomColor: string | number,
  hairIdx: number,
  prop: 'none' | 'bag' | 'backpack' | 'coffee',
  role: 'passerby' | 'jogger' | 'basketball',
): HumanSpec {
  const topHex = new THREE.Color(topColor).getHex();
  const bottomHex = new THREE.Color(bottomColor).getHex();
  const female = idx % 2 === 1;
  const hairByIdx: HairStyle[] = ['highTail', 'long', 'bun', 'short', 'lowTail', 'bob'];
  const accessories: Accessory[] = [];
  if (hairIdx === 3) accessories.push('hat');
  if (prop === 'bag' || prop === 'backpack') accessories.push('bag');
  if (role === 'jogger') accessories.push('headphones');
  if (role === 'basketball') accessories.push('headband');
  const sport = role !== 'passerby';
  return {
    heightScale: 0.95 + ((idx * 7) % 5) * 0.022,
    build: sport ? 'normal' : (['slim', 'normal', 'normal', 'sturdy'] as Build[])[idx % 4],
    female,
    skinHex: SKIN_TONES[idx % SKIN_TONES.length],
    hairHex: hairIdx === 5 ? 0xc7c5c0 : HAIR_TONES[idx % HAIR_TONES.length],
    hair: hairByIdx[hairIdx % hairByIdx.length],
    top: sport ? 'tee' : (['tee', 'shirt', 'jacket', 'sweater'] as TopKind[])[idx % 4],
    topHex,
    innerHex: 0xf1efe9,
    bottom: sport ? 'shorts' : (['trousers', 'trousers', 'skirt', 'shorts'] as BottomKind[])[idx % 4],
    bottomHex,
    shoes: 'sneaker',
    shoeHex: sport ? 0x2f6fb5 : SHOE_HEX.sneaker,
    accessories,
    bag: prop === 'backpack' ? 'backpack' : 'shoulder',
    hood: false,
    hem: 0,
    accentHex: [0x395570, 0xe08e48, 0x7f6bb3, 0x4a8ec2][idx % 4],
    stoop: 0,
    detail: 0.6,
  };
}
