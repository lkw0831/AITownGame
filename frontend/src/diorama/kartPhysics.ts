// =============================================================================
// 蓉城卡丁车（Chengdu Kart）纯 TypeScript 物理、赛道与 AI 引擎（零 Three.js 依赖）
// =============================================================================
// 坐标系符号铁律（与 Three.js 右手系 +Y 朝上严格对齐，全局仅通过 fwdOf/rightOf 使用）：
//   fwdOf(yaw)   = ( sin(yaw),  cos(yaw))   // yaw=0 朝 +Z，yaw=+π/2 朝 +X(东)
//   rightOf(yaw) = (-cos(yaw),  sin(yaw))   // fwd × +Y = (-tz, tx)
//   steerInput   = -1 左转(A/←)，+1 右转(D/→)
//   yaw 更新     = moveYaw -= steerInput * turnRate * dt（左转增 yaw，右转减 yaw）
//   driftDir     = -1 左漂，+1 右漂；视觉横滑角 slipAngle = -driftDir * rad（车头指向弯心）
// =============================================================================

import type {
  KartGhostSampleTuple,
  KartModeKey,
  KartTrackId,
} from '@aitown/shared';

export type { KartTrackId };

export const KART_ROAD_Y = 0.06;
export const KART_CORNER_R = 10.5;
export const KART_ASPHALT_HALF_W = 5.6;
export const KART_WALL_HALF_W = 6.45;
export const KART_COASTER_ASPHALT_HALF_W = 4.15;
export const KART_COASTER_WALL_HALF_W = 4.6;
export const KART_START_S = 110; // 北大街万象汇大直道起点（朝 +X 正东）
export const KART_COUNTDOWN_SEC = 2.7;
const KART_SUBSTEP = 1 / 120;
const KART_RADIUS = 0.88;

export function getKartAsphaltHalfW(trackId: KartTrackId = 'pinwheel'): number {
  return trackId === 'coaster' ? KART_COASTER_ASPHALT_HALF_W : KART_ASPHALT_HALF_W;
}

export function getKartWallHalfW(trackId: KartTrackId = 'pinwheel'): number {
  return trackId === 'coaster' ? KART_COASTER_WALL_HALF_W : KART_WALL_HALF_W;
}

export interface KartTrackSpec {
  id: KartTrackId;
  modeKey: KartModeKey;
  name: string;
  subtitle: string;
  badge: string;
  accentHex: string;
}

export const KART_TRACKS: readonly KartTrackSpec[] = [
  {
    id: 'pinwheel',
    modeKey: 'pinwheel_1lap',
    name: '蓉城大风车',
    subtitle: '实景主干道 · 12 弯经典漂移',
    badge: '默认',
    accentHex: '#f59e0b',
  },
  {
    id: 'coaster',
    modeKey: 'coaster_1lap',
    name: '锦官云霄',
    subtitle: '42m 高空过山车 · 侧倾弯 · 腾空特技喷',
    badge: '高空刺激',
    accentHex: '#22d3ee',
  },
] as const;

export function getKartTrackSpec(id: KartTrackId): KartTrackSpec {
  return KART_TRACKS.find((t) => t.id === id) ?? KART_TRACKS[0];
}

export type KartPresetId = 'crimson' | 'bamboo' | 'thunder';
export type DriftTier = 0 | 1 | 2 | 3;

export interface KartPresetSpec {
  id: KartPresetId;
  name: string;
  tagline: string;
  maxSpeed: number;
  accel: number;
  driftTurnMul: number;
  chargeRate: number;
  nitroDur: number;
  bodyHex: string;
  secondaryHex: string;
  stripeHex: string;
  numberLabel: string;
  /** 1..100 UI bar values */
  statSpeed: number;
  statDrift: number;
  statNitro: number;
}

export const KART_PRESETS: readonly KartPresetSpec[] = [
  {
    id: 'crimson',
    name: '烟火赤焰',
    tagline: '全能均衡（推荐）',
    maxSpeed: 33.0,
    accel: 21.5,
    driftTurnMul: 1.0,
    chargeRate: 1.0,
    nitroDur: 2.6,
    bodyHex: '#e11d48',
    secondaryHex: '#111827',
    stripeHex: '#f59e0b',
    numberLabel: '01',
    statSpeed: 84,
    statDrift: 85,
    statNitro: 82,
  },
  {
    id: 'bamboo',
    name: '青竹疾风',
    tagline: '漂移灵活 · 蓄力极快',
    maxSpeed: 32.0,
    accel: 23.0,
    driftTurnMul: 1.12,
    chargeRate: 1.18,
    nitroDur: 2.5,
    bodyHex: '#0d9488',
    secondaryHex: '#f8fafc',
    stripeHex: '#22d3ee',
    numberLabel: '07',
    statSpeed: 78,
    statDrift: 96,
    statNitro: 86,
  },
  {
    id: 'thunder',
    name: '锦官雷霆',
    tagline: '极速直道 · 氮气持久',
    maxSpeed: 34.6,
    accel: 19.8,
    driftTurnMul: 0.94,
    chargeRate: 0.94,
    nitroDur: 2.95,
    bodyHex: '#2563eb',
    secondaryHex: '#cbd5e1',
    stripeHex: '#facc15',
    numberLabel: '88',
    statSpeed: 96,
    statDrift: 78,
    statNitro: 95,
  },
] as const;

export function getKartPreset(id: KartPresetId): KartPresetSpec {
  return KART_PRESETS.find((p) => p.id === id) ?? KART_PRESETS[0];
}

export function fwdOf(yaw: number): { x: number; z: number } {
  return { x: Math.sin(yaw), z: Math.cos(yaw) };
}

export function rightOf(yaw: number): { x: number; z: number } {
  return { x: -Math.cos(yaw), z: Math.sin(yaw) };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function wrapAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

// =============================================================================
// 1. 2,026m 蓉城大风车全城闭环赛道（复用社区全部 4 条 312m 主干道与 ±156m 外环）
// =============================================================================

export interface KartWaypoint {
  x: number;
  z: number;
  streetName: string;
}

export const KART_PINWHEEL_WAYPOINTS: readonly KartWaypoint[] = [
  { x: -156, z: -52, streetName: '北大街 · 万象汇 / IMAX 影城' },
  { x: 156, z: -52, streetName: '东外环 · 音乐厅花坛绿道' },
  { x: 156, z: -156, streetName: '北外环 · 川西红墙花坛' },
  { x: 52, z: -156, streetName: '东大街 · 音乐厅 / 滨水公园' },
  { x: 52, z: 156, streetName: '南外环 · 滨水湖畔花墙' },
  { x: 156, z: 156, streetName: '东外环 · 烟火老街绿道' },
  { x: 156, z: 52, streetName: '南大街 · 梧桐公寓 / 南巷洋房' },
  { x: -156, z: 52, streetName: '西外环 · 书香红墙绿道' },
  { x: -156, z: 156, streetName: '南外环 · 南巷花园大道' },
  { x: -52, z: 156, streetName: '西大街 · 老火锅街 / 梧桐社区' },
  { x: -52, z: -156, streetName: '北外环 · 银杏林荫红墙' },
  { x: -156, z: -156, streetName: '西外环 · 梧桐西墙花道' },
];

export interface KartRouteSegment {
  index: number;
  kind: 'straight' | 'arc';
  sStart: number;
  length: number;
  streetName: string;
  // Straight
  ax: number;
  az: number;
  tx: number;
  tz: number;
  // Arc
  cx: number;
  cz: number;
  tinX: number;
  tinZ: number;
  toutX: number;
  toutZ: number;
  turnSign: number; // +1 右转, -1 左转
  vertexX: number;
  vertexZ: number;
}

export interface KartTrackSample {
  segIndex: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  yaw: number;
  pitch: number; // 上坡 > 0, 下坡 < 0 (rad)
  bankAngle: number; // 向右弯内倾 > 0 (右低左高, rad)
  curvature: number;
  streetName: string;
  inCorner: boolean;
  turnSign: number;
  jumpBoost: number; // >0 表示驼峰腾空起跳点（给定竖直起跳速度系数）
}

export interface KartBoostPadSpec {
  id: number;
  s: number;
  lateralD: number;
  width: number;
  length: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  bankAngle: number;
}

function buildKartCircuit(waypoints: readonly KartWaypoint[], radius: number): {
  segments: KartRouteSegment[];
  totalLength: number;
} {
  const n = waypoints.length;
  const dirs = waypoints.map((p, i) => {
    const next = waypoints[(i + 1) % n];
    const dx = next.x - p.x;
    const dz = next.z - p.z;
    const len = Math.hypot(dx, dz);
    return { tx: dx / len, tz: dz / len, len };
  });

  const segments: KartRouteSegment[] = [];
  let cursor = 0;
  const arcLen = (Math.PI / 2) * radius;

  for (let i = 0; i < n; i++) {
    const p = waypoints[i];
    const next = waypoints[(i + 1) % n];
    const dIn = dirs[i];
    const dOut = dirs[(i + 1) % n];

    const straightLen = Math.max(1, dIn.len - 2 * radius);
    segments.push({
      index: segments.length,
      kind: 'straight',
      sStart: cursor,
      length: straightLen,
      streetName: p.streetName,
      ax: p.x + dIn.tx * radius,
      az: p.z + dIn.tz * radius,
      tx: dIn.tx,
      tz: dIn.tz,
      cx: 0,
      cz: 0,
      tinX: 0,
      tinZ: 0,
      toutX: 0,
      toutZ: 0,
      turnSign: 0,
      vertexX: next.x,
      vertexZ: next.z,
    });
    cursor += straightLen;

    const cx = next.x - dIn.tx * radius + dOut.tx * radius;
    const cz = next.z - dIn.tz * radius + dOut.tz * radius;
    const rightDotOut = -dIn.tz * dOut.tx + dIn.tx * dOut.tz;
    segments.push({
      index: segments.length,
      kind: 'arc',
      sStart: cursor,
      length: arcLen,
      streetName: next.streetName,
      ax: 0,
      az: 0,
      tx: 0,
      tz: 0,
      cx,
      cz,
      tinX: dIn.tx,
      tinZ: dIn.tz,
      toutX: dOut.tx,
      toutZ: dOut.tz,
      turnSign: rightDotOut >= 0 ? 1 : -1,
      vertexX: next.x,
      vertexZ: next.z,
    });
    cursor += arcLen;
  }

  return { segments, totalLength: cursor };
}

export const KART_CIRCUIT = buildKartCircuit(KART_PINWHEEL_WAYPOINTS, KART_CORNER_R);
export const KART_LAP_LENGTH = KART_CIRCUIT.totalLength;

// =============================================================================
// 1B. 「锦官云霄」3D 高空过山车闭环赛道（闭环 Catmull-Rom 样条 -> 等弧长 LUT）
// =============================================================================

interface CoasterControlPoint {
  x: number;
  y: number;
  z: number;
  streetName: string;
  jumpBoost?: number;
}

const KART_COASTER_START_Y = 12.0; // 高空发车台净空 12m（彻底越过下方路口红绿灯、行道树与车辆，100% 物理自洽）

const COASTER_CONTROL_POINTS: readonly CoasterControlPoint[] = [
  { x: -105, y: KART_COASTER_START_Y, z: -52, streetName: '北大街云霄 · 终点极速直道' },
  { x: -60, y: KART_COASTER_START_Y, z: -52, streetName: '北大街云霄 · 12m 高空发车台' },
  { x: -15, y: KART_COASTER_START_Y, z: -52, streetName: '北大街云霄 · 万象汇直道' },
  { x: 35, y: 13.5, z: -52, streetName: '北大街云霄 · 高空爬坡入口' },
  { x: 85, y: 20.5, z: -52, streetName: '云霄引桥 · 急升入云' },
  { x: 135, y: 30.0, z: -52, streetName: '万象汇高空 · 30m 攀升' },
  { x: 164, y: 35.5, z: -72, streetName: '东外环云顶 · 入弯俯瞰' },
  { x: 154, y: 37.5, z: -124, streetName: '音乐厅云顶 · 侧倾大弯' },
  { x: 104, y: 36.5, z: -148, streetName: '北外环云霄 · 高空观景环' },
  { x: 58, y: 32.0, z: -118, streetName: '东大街高架 · 折返入口' },
  { x: 52, y: 23.0, z: -56, streetName: '东大街高架 · 极速俯冲' },
  { x: 52, y: 13.5, z: 16, streetName: '东大街高架 · 冲向滨水湖' },
  { x: 76, y: 9.0, z: 82, streetName: '滨水公园 · 掠水高架弯' },
  { x: 124, y: 9.0, z: 124, streetName: '滨水大湖 · 9m 贴水极速' },
  { x: 128, y: 13.5, z: 154, streetName: '南外环 · 驼峰引桥' },
  { x: 82, y: 19.5, z: 156, streetName: '南畔一号驼峰 · 腾空跳台', jumpBoost: 1.0 },
  { x: 30, y: 11.0, z: 156, streetName: '南畔落差谷底 · 冲刺直道' },
  { x: -24, y: 21.8, z: 156, streetName: '南畔二号驼峰 · 腾空跳台', jumpBoost: 1.08 },
  { x: -82, y: 12.5, z: 156, streetName: '南巷花园 · 高空谷底' },
  { x: -140, y: 21.0, z: 140, streetName: '西南云阶 · 螺旋起攀' },
  { x: -158, y: 32.5, z: 80, streetName: '西外环云顶 · 33m 高架' },
  { x: -134, y: 41.0, z: 16, streetName: '锦官之巅 · 41m 云端回环' },
  { x: -76, y: 42.0, z: -16, streetName: '锦官之巅 · 42m 全城全景弯' },
  { x: -54, y: 38.2, z: -88, streetName: '中轴云桥 · 凌空飞跃台', jumpBoost: 0.92 },
  { x: -92, y: 33.5, z: -144, streetName: '西北云顶 · 侧倾大回环' },
  { x: -146, y: 26.5, z: -140, streetName: '西北云霄 · 终极俯冲口' },
  { x: -156, y: 17.5, z: -94, streetName: '西外环 · 30m 极速大俯冲' },
  { x: -144, y: 12.4, z: -56, streetName: '北大街云霄 · 并线冲刺' },
];

export interface CoasterLutNode {
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  yaw: number;
  pitch: number;
  bankAngle: number;
  curvature: number;
  streetName: string;
  inCorner: boolean;
  turnSign: number;
  jumpBoost: number;
}

interface CoasterCircuitData {
  nodes: CoasterLutNode[];
  totalLength: number;
  startS: number;
  stepS: number;
  boostPads: KartBoostPadSpec[];
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function buildCoasterCircuit(): CoasterCircuitData {
  const pts = COASTER_CONTROL_POINTS;
  const n = pts.length;
  const subPerSpan = 28;
  const dense: Array<{ x: number; y: number; z: number; streetName: string; jumpBoost: number }> = [];

  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let k = 0; k < subPerSpan; k++) {
      const t = k / subPerSpan;
      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const y = Math.max(8.5, catmullRom(p0.y, p1.y, p2.y, p3.y, t));
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      // 发车区平直段锁定高空发车台高度与直线对齐
      const inStartFlat = i === 0 || i === 1;
      const jumpBoost =
        p1.jumpBoost && t < 0.24
          ? p1.jumpBoost
          : p2.jumpBoost && t > 0.78
            ? p2.jumpBoost
            : 0;
      dense.push({
        x,
        y: inStartFlat ? KART_COASTER_START_Y : y,
        z: inStartFlat ? -52 : z,
        streetName: t < 0.5 ? p1.streetName : p2.streetName,
        jumpBoost,
      });
    }
  }

  // 计算累计 3D 弧长
  const m = dense.length;
  const cumS = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) {
    const a = dense[i];
    const b = dense[(i + 1) % m];
    cumS[i + 1] = cumS[i] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  const totalLength = cumS[m];
  const nodeCount = Math.max(480, Math.round(totalLength / 1.8));
  const stepS = totalLength / nodeCount;

  // 等弧长重采样
  const rawNodes: Array<{
    s: number;
    x: number;
    y: number;
    z: number;
    streetName: string;
    jumpBoost: number;
  }> = [];
  let cursor = 0;
  for (let i = 0; i < nodeCount; i++) {
    const targetS = i * stepS;
    while (cursor < m - 1 && cumS[cursor + 1] < targetS) cursor++;
    const a = dense[cursor];
    const b = dense[(cursor + 1) % m];
    const span = Math.max(1e-6, cumS[cursor + 1] - cumS[cursor]);
    const frac = clamp01((targetS - cumS[cursor]) / span);
    rawNodes.push({
      s: targetS,
      x: a.x + (b.x - a.x) * frac,
      y: a.y + (b.y - a.y) * frac,
      z: a.z + (b.z - a.z) * frac,
      streetName: frac < 0.5 ? a.streetName : b.streetName,
      jumpBoost: Math.max(a.jumpBoost, b.jumpBoost),
    });
  }

  // 一阶切线、纵坡与曲率
  const nodes: CoasterLutNode[] = new Array(nodeCount);
  const rawBank = new Float64Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const prev = rawNodes[(i - 2 + nodeCount) % nodeCount];
    const next = rawNodes[(i + 2) % nodeCount];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const hLen = Math.max(1e-5, Math.hypot(dx, dz));
    const tx = dx / hLen;
    const tz = dz / hLen;
    const rx = -tz;
    const rz = tx;
    const yaw = Math.atan2(tx, tz);
    const pitch = clamp(Math.atan2(dy, hLen), -0.46, 0.46);

    const prev2 = rawNodes[(i - 4 + nodeCount) % nodeCount];
    const cur = rawNodes[i];
    const next2 = rawNodes[(i + 4) % nodeCount];
    const yawA = Math.atan2(cur.x - prev2.x, cur.z - prev2.z);
    const yawB = Math.atan2(next2.x - cur.x, next2.z - cur.z);
    const dYaw = wrapAngle(yawB - yawA);
    // 右转 dYaw < 0, 左转 dYaw > 0 -> curvature 右转为正
    const curvature = -dYaw / (stepS * 8);
    // 高空路段自动倾斜（最大 ~29°），地面起落区平缓归零
    const altitudeFactor = clamp01((cur.y - 3.5) / 10);
    rawBank[i] = clamp(curvature * 13.5, -0.52, 0.52) * altitudeFactor;

    nodes[i] = {
      s: cur.s,
      x: cur.x,
      y: cur.y,
      z: cur.z,
      tx,
      tz,
      rx,
      rz,
      yaw,
      pitch,
      bankAngle: 0,
      curvature,
      streetName: cur.streetName,
      inCorner: Math.abs(curvature) > 0.015,
      turnSign: curvature > 0.012 ? 1 : curvature < -0.012 ? -1 : 0,
      jumpBoost: cur.jumpBoost,
    };
  }

  // 对 bankAngle 做平滑窗口滤波，让进出弯侧倾丝滑无突变
  const smoothWin = 7;
  for (let i = 0; i < nodeCount; i++) {
    let sum = 0;
    for (let k = -smoothWin; k <= smoothWin; k++) {
      sum += rawBank[(i + k + nodeCount) % nodeCount];
    }
    nodes[i].bankAngle = sum / (smoothWin * 2 + 1);
  }

  // 找到最接近北大街起跑龙门 (-35.5, 0.06, -52) 的弧长 s 作为 startS
  let startS = 70;
  let bestStartDist = Infinity;
  for (let i = 0; i < Math.min(nodeCount, 120); i++) {
    const nd = nodes[i];
    const d2 = (nd.x - -35.5) ** 2 + (nd.z - -52) ** 2;
    if (d2 < bestStartDist) {
      bestStartDist = d2;
      startS = nd.s;
    }
  }

  // 10 块高空过山车发光加速带（起坡前、俯冲谷底、掠水直道、驼峰落地后、终极大俯冲）
  const padRatios: Array<[number, number]> = [
    [0.055, 0.0], // 引桥起坡冲刺
    [0.145, -1.8], // 万象汇高空爬升助推
    [0.265, 1.6], // 音乐厅高空出弯
    [0.365, 0.0], // 东大街高架俯冲加速
    [0.445, 0.0], // 滨水大湖贴水极速
    [0.545, -1.6], // 一号驼峰落地谷底
    [0.645, 1.6], // 二号驼峰落地谷底
    [0.745, 0.0], // 锦官之巅 42m 冲刺
    [0.855, -1.5], // 西北回环出弯
    [0.935, 0.0], // 40m 终极大俯冲冲线加速
  ];
  const boostPads: KartBoostPadSpec[] = padRatios.map(([ratio, lateralD], id) => {
    const s = (startS + totalLength * ratio) % totalLength;
    const smp = sampleCoasterNodes(nodes, totalLength, stepS, s, lateralD);
    return {
      id,
      s,
      lateralD,
      width: 3.2,
      length: 5.4,
      x: smp.x,
      y: smp.y,
      z: smp.z,
      yaw: smp.yaw,
      pitch: smp.pitch,
      bankAngle: smp.bankAngle,
    };
  });

  return { nodes, totalLength, startS, stepS, boostPads };
}

function sampleCoasterNodes(
  nodes: readonly CoasterLutNode[],
  totalLength: number,
  stepS: number,
  rawS: number,
  lateralD: number,
): KartTrackSample {
  const n = nodes.length;
  let s = rawS % totalLength;
  if (s < 0) s += totalLength;
  const exactIdx = s / stepS;
  const i0 = Math.floor(exactIdx) % n;
  const i1 = (i0 + 1) % n;
  const f = exactIdx - Math.floor(exactIdx);
  const a = nodes[i0];
  const b = nodes[i1];

  const cx = a.x + (b.x - a.x) * f;
  const cy = a.y + (b.y - a.y) * f;
  const cz = a.z + (b.z - a.z) * f;
  const txRaw = a.tx + (b.tx - a.tx) * f;
  const tzRaw = a.tz + (b.tz - a.tz) * f;
  const tLen = Math.max(1e-5, Math.hypot(txRaw, tzRaw));
  const tx = txRaw / tLen;
  const tz = tzRaw / tLen;
  const rx = -tz;
  const rz = tx;
  const pitch = a.pitch + (b.pitch - a.pitch) * f;
  const bankAngle = a.bankAngle + (b.bankAngle - a.bankAngle) * f;
  const curvature = a.curvature + (b.curvature - a.curvature) * f;
  const cosB = Math.cos(bankAngle);
  const sinB = Math.sin(bankAngle);

  return {
    segIndex: i0,
    x: cx + rx * lateralD * cosB,
    y: cy - lateralD * sinB,
    z: cz + rz * lateralD * cosB,
    tx,
    tz,
    rx,
    rz,
    yaw: Math.atan2(tx, tz),
    pitch,
    bankAngle,
    curvature,
    streetName: f < 0.5 ? a.streetName : b.streetName,
    inCorner: Math.abs(curvature) > 0.015,
    turnSign: curvature > 0.012 ? 1 : curvature < -0.012 ? -1 : 0,
    jumpBoost: Math.max(a.jumpBoost, b.jumpBoost),
  };
}

export const KART_COASTER_CIRCUIT = buildCoasterCircuit();

// =============================================================================
// 1.5 云霄接地匝道（B9 东南入口 + B1 西北出口）与 3D 可行走坡面采样（双游戏共享）
// =============================================================================

export interface SkyCoasterRampNode {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  s: number;
  halfW: number;
  /** True along the side-by-side merge/diverge apron where the inner (side=-1) guardrail opens onto the main deck */
  openInner: boolean;
}

export interface SkyCoasterRampSpec {
  id: 'entry' | 'exit';
  title: string;
  subtitle: string;
  halfW: number;
  nodes: SkyCoasterRampNode[];
  /** Main-track LUT node index range [minIdx, maxIdx] whose left (side=-1) guardrail opens into this ramp */
  mainGapRange: readonly [number, number];
  /** Center & tangent of the Kart-race holographic barrier along the open main-track seam */
  junctionX: number;
  junctionY: number;
  junctionZ: number;
  junctionTx: number;
  junctionTz: number;
  junctionLen: number;
}

/**
 * Sample a smooth Catmull-Rom polyline between ctrlPts[1 .. n-2] (ctrlPts[0] and ctrlPts[n-1] are ghost tangent guides).
 */
function sampleGuidedSpline(
  guidedPts: ReadonlyArray<{ x: number; y: number; z: number }>,
  steps: number,
): Array<{ x: number; y: number; z: number }> {
  const segCount = guidedPts.length - 3;
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const u = (i / steps) * segCount;
    const seg = Math.min(segCount - 1, Math.floor(u));
    const t = u - seg;
    const p0 = guidedPts[seg];
    const p1 = guidedPts[seg + 1];
    const p2 = guidedPts[seg + 2];
    const p3 = guidedPts[seg + 3];
    out.push({
      x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
      y: Math.max(KART_ROAD_Y, catmullRom(p0.y, p1.y, p2.y, p3.y, t)),
      z: catmullRom(p0.z, p1.z, p2.z, p3.z, t),
    });
  }
  return out;
}

function finalizeRampNodes(
  raw: Array<{ x: number; y: number; z: number; halfW: number; openInner: boolean; tx?: number; tz?: number }>,
): SkyCoasterRampNode[] {
  const out: SkyCoasterRampNode[] = [];
  let accumS = 0;
  for (let i = 0; i < raw.length; i++) {
    const prev = raw[Math.max(0, i - 1)];
    const cur = raw[i];
    const next = raw[Math.min(raw.length - 1, i + 1)];
    if (i > 0) {
      accumS += Math.hypot(cur.x - raw[i - 1].x, cur.y - raw[i - 1].y, cur.z - raw[i - 1].z);
    }
    let tx = cur.tx;
    let tz = cur.tz;
    if (tx === undefined || tz === undefined) {
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const hLen = Math.max(1e-5, Math.hypot(dx, dz));
      tx = dx / hLen;
      tz = dz / hLen;
    }
    out.push({
      x: cur.x,
      y: cur.y,
      z: cur.z,
      tx,
      tz,
      rx: -tz,
      rz: tx,
      s: accumS,
      halfW: cur.halfW,
      openInner: cur.openInner,
    });
  }
  return out;
}

function buildSkyCoasterRamps(): readonly SkyCoasterRampSpec[] {
  const mainNodes = KART_COASTER_CIRCUIT.nodes;
  const mainHalfW = KART_COASTER_WALL_HALF_W + 0.1; // matches kartAssets.ts exact visual edge (4.7m)
  const rampHalfW = 2.4;

  // Helper: build an exact flush side-by-side station on the main track's outer left (side=-1) edge
  const makeParallelStation = (mainIdx: number, curHalfW: number) => {
    const nd = mainNodes[mainIdx];
    const edgeX = nd.x - nd.rx * mainHalfW;
    const edgeZ = nd.z - nd.rz * mainHalfW;
    const edgeY = nd.y + Math.sin(nd.bankAngle) * mainHalfW;
    return {
      x: edgeX - nd.rx * curHalfW,
      y: edgeY,
      z: edgeZ - nd.rz * curHalfW,
      tx: -nd.tx,
      tz: -nd.tz,
      halfW: curHalfW,
      openInner: true,
    };
  };

  // --- 1. B9 SE Entry Ramp (parallel tangential on-ramp along outer east corridor -> flush merge at #390..#378) ---
  const seGapMin = 378;
  const seGapMax = 390;
  const seDock = makeParallelStation(seGapMax, rampHalfW);
  const seDockPrev = makeParallelStation(seGapMax - 2, rampHalfW);
  const seApproachPts = sampleGuidedSpline(
    [
      { x: 150.5, y: KART_ROAD_Y, z: 158.0 }, // ghost guide behind ground portal (heading North)
      { x: 150.5, y: KART_ROAD_Y, z: 145.5 }, // ground start beside B9 SE Breakout spawn
      { x: 149.8, y: 2.75, z: 129.5 },        // smooth climb North along East Ave (19m clear of main loop)
      { x: 141.5, y: 5.85, z: 117.0 },        // wide sweeping curve NW (17m clear of main track, 22m S of Gym)
      { x: 128.5, y: 8.05, z: 110.2 },        // leveling parallel to main track
      { x: seDock.x, y: seDock.y, z: seDock.z }, // exact flush dock beside #390
      { x: seDockPrev.x, y: seDockPrev.y, z: seDockPrev.z }, // ghost tangent guide matching parallel apron
    ],
    26,
  );
  seApproachPts[0].y = KART_ROAD_Y;
  const entryRaw: Array<{ x: number; y: number; z: number; halfW: number; openInner: boolean; tx?: number; tz?: number }> = [];
  // Omit the final point of approach because seDock starts the parallel apron identically
  for (let i = 0; i < seApproachPts.length - 1; i++) {
    entryRaw.push({ ...seApproachPts[i], halfW: rampHalfW, openInner: false });
  }
  // Exact flush parallel merge lane (#390 -> #382 full width, #380 -> #378 tapered highway gore)
  for (let k = seGapMax; k >= seGapMin; k -= 2) {
    const w = k === seGapMin ? 0.08 : k === seGapMin + 2 ? rampHalfW * 0.52 : rampHalfW;
    entryRaw.push(makeParallelStation(k, w));
  }
  const entryNodes = finalizeRampNodes(entryRaw);
  const seMid = mainNodes[Math.round((seGapMin + seGapMax) * 0.5)];
  const seStart = mainNodes[seGapMin];
  const seEnd = mainNodes[seGapMax];

  // --- 2. B1 NW Exit Ramp (flush diverge at #24..#12 on flat z=-52 straight -> smooth curve to B1 Lift Plaza) ---
  const nwGapMin = 12;
  const nwGapMax = 24;
  const nwLeave = makeParallelStation(nwGapMin, rampHalfW);
  const nwLeavePrev = makeParallelStation(nwGapMin + 2, rampHalfW);
  const exitRaw: Array<{ x: number; y: number; z: number; halfW: number; openInner: boolean; tx?: number; tz?: number }> = [];
  // Exact flush parallel deceleration lane (#24 -> #20 tapered gore out, #20 -> #12 full width)
  for (let k = nwGapMax; k >= nwGapMin; k -= 2) {
    const w = k === nwGapMax ? 0.08 : k === nwGapMax - 2 ? rampHalfW * 0.52 : rampHalfW;
    exitRaw.push(makeParallelStation(k, w));
  }
  const nwDescentPts = sampleGuidedSpline(
    [
      { x: nwLeavePrev.x, y: nwLeavePrev.y, z: nwLeavePrev.z }, // ghost tangent guide matching parallel apron
      { x: nwLeave.x, y: nwLeave.y, z: nwLeave.z },             // exact flush exit at #12 (-83.4, 12.0, -59.1)
      { x: -101.5, y: 8.2, z: -61.8 },                          // clear N of main deck, S of B1 Fountain, 5.7m over kiosk
      { x: -120.5, y: 4.1, z: -64.0 },                          // clearing fountain west corner & parked bikes
      { x: -133.5, y: 1.4, z: -71.5 },                          // sweeping north into wide-open B1 West Plaza
      { x: -133.5, y: KART_ROAD_Y, z: -80.8 },                  // lands straight facing Tower Sightseeing Lift (-132.5, -96.2)
      { x: -133.5, y: KART_ROAD_Y, z: -92.0 },                  // ghost guide aiming straight at Tower Lift
    ],
    26,
  );
  nwDescentPts[nwDescentPts.length - 1].y = KART_ROAD_Y;
  // Skip index 0 because nwLeave was already added as the last station of the parallel apron
  for (let i = 1; i < nwDescentPts.length; i++) {
    exitRaw.push({ ...nwDescentPts[i], halfW: rampHalfW, openInner: false });
  }
  const exitNodes = finalizeRampNodes(exitRaw);
  const nwMid = mainNodes[Math.round((nwGapMin + nwGapMax) * 0.5)];
  const nwStart = mainNodes[nwGapMin];
  const nwEnd = mainNodes[nwGapMax];

  return [
    {
      id: 'entry',
      title: '云霄入口 · ON RAMP',
      subtitle: '高空轨道地面入口 · 沿坡直上云霄赛道',
      halfW: rampHalfW,
      nodes: entryNodes,
      mainGapRange: [seGapMin, seGapMax],
      junctionX: seMid.x - seMid.rx * mainHalfW,
      junctionY: seMid.y + Math.sin(seMid.bankAngle) * mainHalfW,
      junctionZ: seMid.z - seMid.rz * mainHalfW,
      junctionTx: seMid.tx,
      junctionTz: seMid.tz,
      junctionLen: Math.hypot(seEnd.x - seStart.x, seEnd.z - seStart.z) + 1.2,
    },
    {
      id: 'exit',
      title: '云霄出口 · OFF RAMP',
      subtitle: '直通 B1 天府科创中心与观光电梯',
      halfW: rampHalfW,
      nodes: exitNodes,
      mainGapRange: [nwGapMin, nwGapMax],
      junctionX: nwMid.x - nwMid.rx * mainHalfW,
      junctionY: nwMid.y + Math.sin(nwMid.bankAngle) * mainHalfW,
      junctionZ: nwMid.z - nwMid.rz * mainHalfW,
      junctionTx: nwMid.tx,
      junctionTz: nwMid.tz,
      junctionLen: Math.hypot(nwEnd.x - nwStart.x, nwEnd.z - nwStart.z) + 1.2,
    },
  ];
}

export const SKY_COASTER_RAMPS: readonly SkyCoasterRampSpec[] = buildSkyCoasterRamps();

export interface CoasterDeckWalkHit {
  deckY: number;
  centerX: number;
  centerZ: number;
  rx: number;
  rz: number;
  lateral: number;
  halfW: number;
  onRamp: boolean;
  /** True when the left (-rx) guardrail is omitted here (open merge/diverge seam onto adjacent deck) */
  openLeft: boolean;
  /** True when the right (+rx) guardrail is omitted here */
  openRight: boolean;
}

/**
 * 供「社畜突围」FPS 步行与高空敌军定位使用的精确连续桥面高度采样。
 * 对每个轨道/匝道线段做精确 2D 垂足投影与线性插值，彻底消除离散节点滞后导致的下陷/漂浮感。
 */
export function sampleWalkableCoasterDeck(
  x: number,
  curY: number,
  z: number,
): CoasterDeckWalkHit | null {
  let best: CoasterDeckWalkHit | null = null;
  let bestScore = Infinity;

  const evalSegment = (
    ax: number,
    ay: number,
    az: number,
    arx: number,
    arz: number,
    aBank: number,
    aHalfW: number,
    bx: number,
    by: number,
    bz: number,
    brx: number,
    brz: number,
    bBank: number,
    bHalfW: number,
    onRamp: boolean,
    openLeft: boolean,
    openRight: boolean,
  ) => {
    const segDx = bx - ax;
    const segDz = bz - az;
    const segLenSq = segDx * segDx + segDz * segDz;
    if (segLenSq < 1e-6) return;

    // Quick bounding reject
    const pad = Math.max(aHalfW, bHalfW) + 1.2;
    if (
      x < Math.min(ax, bx) - pad ||
      x > Math.max(ax, bx) + pad ||
      z < Math.min(az, bz) - pad ||
      z > Math.max(az, bz) + pad
    ) {
      return;
    }

    const t = clamp01(((x - ax) * segDx + (z - az) * segDz) / segLenSq);
    const cx = ax + segDx * t;
    const cy = ay + (by - ay) * t;
    const cz = az + segDz * t;

    const rxRaw = arx + (brx - arx) * t;
    const rzRaw = arz + (brz - arz) * t;
    const rLen = Math.max(1e-5, Math.hypot(rxRaw, rzRaw));
    const rx = rxRaw / rLen;
    const rz = rzRaw / rLen;

    const dx = x - cx;
    const dz = z - cz;
    const lateral = dx * rx + dz * rz;
    const halfW = aHalfW + (bHalfW - aHalfW) * t;
    const edgeTol = (openLeft && lateral < 0) || (openRight && lateral > 0) ? 0.45 : 0.3;
    if (Math.abs(lateral) > halfW + edgeTol) return;

    // Also reject points sticking far past open ends of a ramp
    const perpD2 = dx * dx + dz * dz - lateral * lateral;
    if (perpD2 > 0.64) return;

    const bankAngle = aBank + (bBank - aBank) * t;
    const deckY = cy - Math.sin(bankAngle) * lateral;

    // Reachable vertically: stepping onto ramp/deck (up to +1.8m) or landing from above (down to -4.0m)
    if (curY < deckY - 1.8 || curY > deckY + 4.0) return;

    // Rank strictly by on-segment containment (perpD2=0 beats neighbor endpoints, inside deck beats overhang)
    const outsidePenalty = Math.max(0, Math.abs(lateral) - halfW) * 12;
    const score = outsidePenalty + perpD2 * 10 + (Math.abs(lateral) / Math.max(0.5, halfW)) * 0.15 + Math.abs(curY - deckY) * 0.02;
    if (score < bestScore) {
      bestScore = score;
      best = { deckY, centerX: cx, centerZ: cz, rx, rz, lateral, halfW, onRamp, openLeft, openRight };
    }
  };

  for (const ramp of SKY_COASTER_RAMPS) {
    const rNodes = ramp.nodes;
    for (let i = 0; i < rNodes.length - 1; i++) {
      const a = rNodes[i];
      const b = rNodes[i + 1];
      evalSegment(
        a.x, a.y, a.z, a.rx, a.rz, 0, a.halfW,
        b.x, b.y, b.z, b.rx, b.rz, 0, b.halfW,
        true,
        a.openInner || b.openInner,
        false,
      );
    }
  }

  const nodes = KART_COASTER_CIRCUIT.nodes;
  const n = nodes.length;
  const mainHalfW = KART_COASTER_WALL_HALF_W + 0.1;
  for (let i = 0; i < n; i += 2) {
    const a = nodes[i];
    const b = nodes[(i + 2) % n];
    const openLeft = SKY_COASTER_RAMPS.some(
      (r) => i >= r.mainGapRange[0] && i < r.mainGapRange[1],
    );
    evalSegment(
      a.x, a.y, a.z, a.rx, a.rz, a.bankAngle, mainHalfW,
      b.x, b.y, b.z, b.rx, b.rz, b.bankAngle, mainHalfW,
      false,
      openLeft,
      false,
    );
  }

  return best;
}

/** 非游戏日常模式下，阻止行人与市民步入接地匝道入口（被水马围挡拦住的区域） */
export function isBlockedBySkyCoasterRampFootprint(wx: number, wz: number): boolean {
  for (const ramp of SKY_COASTER_RAMPS) {
    const rNodes = ramp.nodes;
    for (let i = 0; i < rNodes.length - 1; i++) {
      const a = rNodes[i];
      const b = rNodes[i + 1];
      if (Math.min(a.y, b.y) > 2.2) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-6) continue;
      const t = clamp01(((wx - a.x) * dx + (wz - a.z) * dz) / lenSq);
      const cx = a.x + dx * t;
      const cz = a.z + dz * t;
      const dist = Math.hypot(wx - cx, wz - cz);
      if (dist <= ramp.halfW + 0.65) return true;
    }
  }
  return false;
}

export function getKartLapLength(trackId: KartTrackId = 'pinwheel'): number {
  return trackId === 'coaster' ? KART_COASTER_CIRCUIT.totalLength : KART_LAP_LENGTH;
}

export function getKartStartS(trackId: KartTrackId = 'pinwheel'): number {
  return trackId === 'coaster' ? KART_COASTER_CIRCUIT.startS : KART_START_S;
}

export function getKartBoostPads(trackId: KartTrackId = 'pinwheel'): readonly KartBoostPadSpec[] {
  return trackId === 'coaster' ? KART_COASTER_CIRCUIT.boostPads : KART_BOOST_PADS;
}

export function wrapTrackS(s: number, trackId: KartTrackId = 'pinwheel'): number {
  const len = getKartLapLength(trackId);
  const m = s % len;
  return m < 0 ? m + len : m;
}

export function signedDeltaS(delta: number, trackId: KartTrackId = 'pinwheel'): number {
  const len = getKartLapLength(trackId);
  let d = delta % len;
  if (d > len * 0.5) d -= len;
  if (d < -len * 0.5) d += len;
  return d;
}

function findSegmentByS(sWrapped: number): KartRouteSegment {
  const segs = KART_CIRCUIT.segments;
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid].sStart <= sWrapped) lo = mid;
    else hi = mid - 1;
  }
  return segs[lo];
}

export function sampleKartTrack(
  rawS: number,
  lateralD = 0,
  trackId: KartTrackId = 'pinwheel',
): KartTrackSample {
  if (trackId === 'coaster') {
    return sampleCoasterNodes(
      KART_COASTER_CIRCUIT.nodes,
      KART_COASTER_CIRCUIT.totalLength,
      KART_COASTER_CIRCUIT.stepS,
      rawS,
      lateralD,
    );
  }
  const s = wrapTrackS(rawS, 'pinwheel');
  const seg = findSegmentByS(s);
  const local = s - seg.sStart;
  let cx = 0;
  let cz = 0;
  let tx = 0;
  let tz = 0;
  let curvature = 0;
  let inCorner = false;

  if (seg.kind === 'straight') {
    cx = seg.ax + seg.tx * local;
    cz = seg.az + seg.tz * local;
    tx = seg.tx;
    tz = seg.tz;
  } else {
    inCorner = true;
    const phi = (local / seg.length) * (Math.PI / 2);
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    cx = seg.cx + (-seg.toutX * cp + seg.tinX * sp) * KART_CORNER_R;
    cz = seg.cz + (-seg.toutZ * cp + seg.tinZ * sp) * KART_CORNER_R;
    tx = seg.tinX * cp + seg.toutX * sp;
    tz = seg.tinZ * cp + seg.toutZ * sp;
    curvature = seg.turnSign / KART_CORNER_R;
  }

  const rx = -tz;
  const rz = tx;
  return {
    segIndex: seg.index,
    x: cx + rx * lateralD,
    y: KART_ROAD_Y,
    z: cz + rz * lateralD,
    tx,
    tz,
    rx,
    rz,
    yaw: Math.atan2(tx, tz),
    pitch: 0,
    bankAngle: 0,
    curvature,
    streetName: seg.streetName,
    inCorner,
    turnSign: seg.turnSign,
    jumpBoost: 0,
  };
}

export interface TrackProjection {
  segIndex: number;
  trackS: number;
  lateralD: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  yaw: number;
  pitch: number;
  bankAngle: number;
  streetName: string;
  jumpBoost: number;
  distSq: number;
}

function projectToSegment(seg: KartRouteSegment, x: number, z: number): TrackProjection {
  let centerX = 0;
  let centerZ = 0;
  let tx = 0;
  let tz = 0;
  let local = 0;

  if (seg.kind === 'straight') {
    const dx = x - seg.ax;
    const dz = z - seg.az;
    local = clamp(dx * seg.tx + dz * seg.tz, 0, seg.length);
    centerX = seg.ax + seg.tx * local;
    centerZ = seg.az + seg.tz * local;
    tx = seg.tx;
    tz = seg.tz;
  } else {
    const vx = x - seg.cx;
    const vz = z - seg.cz;
    const a = vx * -seg.toutX + vz * -seg.toutZ;
    const b = vx * seg.tinX + vz * seg.tinZ;
    const phi = clamp(Math.atan2(b, a), 0, Math.PI / 2);
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    local = (phi / (Math.PI / 2)) * seg.length;
    centerX = seg.cx + (-seg.toutX * cp + seg.tinX * sp) * KART_CORNER_R;
    centerZ = seg.cz + (-seg.toutZ * cp + seg.tinZ * sp) * KART_CORNER_R;
    tx = seg.tinX * cp + seg.toutX * sp;
    tz = seg.tinZ * cp + seg.toutZ * sp;
  }

  const rx = -tz;
  const rz = tx;
  const ex = x - centerX;
  const ez = z - centerZ;
  return {
    segIndex: seg.index,
    trackS: seg.sStart + local,
    lateralD: ex * rx + ez * rz,
    centerX,
    centerY: KART_ROAD_Y,
    centerZ,
    tx,
    tz,
    rx,
    rz,
    yaw: Math.atan2(tx, tz),
    pitch: 0,
    bankAngle: 0,
    streetName: seg.streetName,
    jumpBoost: 0,
    distSq: ex * ex + ez * ez,
  };
}

function projectToCoasterTrack(x: number, z: number, hintIdx?: number): TrackProjection {
  const { nodes, stepS, totalLength } = KART_COASTER_CIRCUIT;
  const n = nodes.length;

  let bestIdx = 0;
  let bestDistSq = Infinity;
  if (hintIdx !== undefined) {
    for (let offset = -18; offset <= 24; offset++) {
      const idx = ((hintIdx + offset) % n + n) % n;
      const nd = nodes[idx];
      const dx = x - nd.x;
      const dz = z - nd.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = idx;
      }
    }
  }
  if (bestDistSq > 450) {
    for (let i = 0; i < n; i++) {
      const nd = nodes[i];
      const dx = x - nd.x;
      const dz = z - nd.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
  }

  const base = nodes[bestIdx];
  const ex0 = x - base.x;
  const ez0 = z - base.z;
  const along = clamp(ex0 * base.tx + ez0 * base.tz, -stepS, stepS);
  const refinedS = wrapTrackS(base.s + along, 'coaster');
  const smp = sampleCoasterNodes(nodes, totalLength, stepS, refinedS, 0);
  const ex = x - smp.x;
  const ez = z - smp.z;
  const cosB = Math.max(0.5, Math.cos(smp.bankAngle));
  const lateralD = (ex * smp.rx + ez * smp.rz) / cosB;
  return {
    segIndex: smp.segIndex,
    trackS: refinedS,
    lateralD,
    centerX: smp.x,
    centerY: smp.y,
    centerZ: smp.z,
    tx: smp.tx,
    tz: smp.tz,
    rx: smp.rx,
    rz: smp.rz,
    yaw: smp.yaw,
    pitch: smp.pitch,
    bankAngle: smp.bankAngle,
    streetName: smp.streetName,
    jumpBoost: smp.jumpBoost,
    distSq: ex * ex + ez * ez,
  };
}

export function projectToKartTrack(
  x: number,
  z: number,
  hintSegIndex?: number,
  trackId: KartTrackId = 'pinwheel',
): TrackProjection {
  if (trackId === 'coaster') {
    return projectToCoasterTrack(x, z, hintSegIndex);
  }
  const segs = KART_CIRCUIT.segments;
  const n = segs.length;
  let best: TrackProjection | null = null;

  if (hintSegIndex !== undefined) {
    for (let offset = -3; offset <= 4; offset++) {
      const idx = ((hintSegIndex + offset) % n + n) % n;
      const proj = projectToSegment(segs[idx], x, z);
      if (!best || proj.distSq < best.distSq) best = proj;
    }
    if (best && best.distSq <= 400) return best;
  }

  for (let i = 0; i < n; i++) {
    const proj = projectToSegment(segs[i], x, z);
    if (!best || proj.distSq < best.distSq) best = proj;
  }
  return best!;
}

/** 10 块路面发光加速带：均匀分布在 4 条 312m 主干道与 2 条外环直道上，横向交错鼓励走黄金线 */
export const KART_BOOST_PADS: readonly KartBoostPadSpec[] = (() => {
  const defs: Array<[number, number, number]> = [
    // [straightSegIndex, localRatio, lateralD]
    [0, 0.58, 0.0], // 北大街起跑后 60m
    [0, 0.84, -2.4], // 北大街末段偏左切弯前
    [4, 0.5, 0.0], // 北外环
    [6, 0.28, 2.4], // 东大街前段
    [6, 0.72, 0.0], // 东大街后段
    [12, 0.28, -2.4], // 南大街前段
    [12, 0.72, 2.4], // 南大街后段
    [16, 0.5, 0.0], // 南外环
    [18, 0.28, 0.0], // 西大街前段
    [18, 0.74, -2.4], // 西大街后段
  ];
  return defs.map(([segIdx, ratio, lateralD], id) => {
    const seg = KART_CIRCUIT.segments[segIdx];
    const s = seg.sStart + seg.length * ratio;
    const sample = sampleKartTrack(s, lateralD);
    return {
      id,
      s,
      lateralD,
      width: 3.0,
      length: 5.2,
      x: sample.x,
      y: KART_ROAD_Y,
      z: sample.z,
      yaw: sample.yaw,
      pitch: 0,
      bankAngle: 0,
    };
  });
})();

// =============================================================================
// 2. 赛车手状态、输入与事件
// =============================================================================

export interface KartInput {
  throttle: boolean;
  brake: boolean;
  steer: number; // [-1, 1] 左负右正
  drift: boolean;
  nitro: boolean;
}

export type KartPhysicsEvent =
  | { type: 'hop'; racerId: string }
  | { type: 'drift_tier'; racerId: string; tier: 1 | 2 | 3 }
  | { type: 'mini_turbo'; racerId: string; tier: 1 | 2 | 3 }
  | { type: 'counter_snap'; racerId: string }
  | { type: 'nitro'; racerId: string }
  | { type: 'pad_boost'; racerId: string }
  | { type: 'air_launch'; racerId: string }
  | { type: 'air_trick'; racerId: string }
  | { type: 'trick_land'; racerId: string }
  | { type: 'rocket_start'; racerId: string }
  | { type: 'draft_boost'; racerId: string }
  | { type: 'wall_scrape'; racerId: string }
  | { type: 'auto_reset'; racerId: string }
  | { type: 'finish'; racerId: string; finishTimeMs: number; place: 1 | 2 | 3 };

export interface KartRacerState {
  id: string;
  name: string;
  isPlayer: boolean;
  isRemote?: boolean;
  presetId: KartPresetId;
  driverId: string;
  aiProfile?: 'steady' | 'rival';

  // 位置与 3D 姿态
  x: number;
  y: number;
  z: number;
  hopY: number;
  hopTimer: number;
  speed: number;
  moveYaw: number;
  pitch: number;
  bankAngle: number;
  slipAngle: number;
  steerVisual: number;
  wheelSpin: number;

  // 高空驼峰腾空与特技喷
  airborne: boolean;
  airY: number;
  airVy: number;
  airCooldown: number;
  trickDone: boolean;
  trickBoostTimer: number;
  trickAnimTimer: number;

  // 漂移与蓄力
  drifting: boolean;
  driftDir: -1 | 0 | 1;
  driftCharge: number;
  driftTier: DriftTier;
  postDriftWindow: number;
  lastDriftDir: -1 | 0 | 1;
  counterSnapUsed: boolean;

  // 加速与氮气
  miniTurboTimer: number;
  miniTurboBonus: number;
  nitroCharges: number; // 0 | 1 | 2
  nitroGauge: number; // 0..100
  nitroTimer: number;
  padBoostTimer: number;
  draftTimer: number;
  draftBoostTimer: number;
  rocketReady: number;
  rocketEarlyHeld: number;
  spinoutPenalty: number;

  // 赛道进度
  segIndex: number;
  trackS: number;
  progressS: number;
  lateralD: number;
  streetName: string;
  passedCheckpoint: number; // 0..12
  wrongWayTimer: number;
  stuckTimer: number;
  ghostTimer: number;
  onCurb: boolean;
  finished: boolean;
  finishTimeMs: number;
  place: 1 | 2 | 3;

  // 内部单块加速带冷却（padId -> remainingSec）
  padCooldowns: number[];
  // AI 记忆
  aiLaneBias: number;
  aiDriftLockTimer: number;
}

export function createKartRacer(params: {
  id: string;
  name: string;
  isPlayer: boolean;
  isRemote?: boolean;
  presetId: KartPresetId;
  driverId: string;
  aiProfile?: 'steady' | 'rival';
  gridOffsetS: number; // 相对 START_S 的前后偏移（负值在起跑线后）
  gridLateralD: number;
  trackId?: KartTrackId;
}): KartRacerState {
  const trackId = params.trackId ?? 'pinwheel';
  const s = wrapTrackS(getKartStartS(trackId) + params.gridOffsetS, trackId);
  const sample = sampleKartTrack(s, params.gridLateralD, trackId);
  const pads = getKartBoostPads(trackId);
  return {
    id: params.id,
    name: params.name,
    isPlayer: params.isPlayer,
    isRemote: params.isRemote,
    presetId: params.presetId,
    driverId: params.driverId,
    aiProfile: params.aiProfile,

    x: sample.x,
    y: sample.y,
    z: sample.z,
    hopY: 0,
    hopTimer: 0,
    speed: 0,
    moveYaw: sample.yaw,
    pitch: sample.pitch,
    bankAngle: sample.bankAngle,
    slipAngle: 0,
    steerVisual: 0,
    wheelSpin: 0,

    airborne: false,
    airY: 0,
    airVy: 0,
    airCooldown: 0,
    trickDone: false,
    trickBoostTimer: 0,
    trickAnimTimer: 0,

    drifting: false,
    driftDir: 0,
    driftCharge: 0,
    driftTier: 0,
    postDriftWindow: 0,
    lastDriftDir: 0,
    counterSnapUsed: false,

    miniTurboTimer: 0,
    miniTurboBonus: 0,
    nitroCharges: 0,
    nitroGauge: 0,
    nitroTimer: 0,
    padBoostTimer: 0,
    draftTimer: 0,
    draftBoostTimer: 0,
    rocketReady: 0,
    rocketEarlyHeld: 0,
    spinoutPenalty: 0,

    segIndex: sample.segIndex,
    trackS: s,
    progressS: params.gridOffsetS,
    lateralD: params.gridLateralD,
    streetName: sample.streetName,
    passedCheckpoint: 0,
    wrongWayTimer: 0,
    stuckTimer: 0,
    ghostTimer: 0,
    onCurb: false,
    finished: false,
    finishTimeMs: 0,
    place: 1,

    padCooldowns: new Array(pads.length).fill(0),
    aiLaneBias: params.gridLateralD * 0.4,
    aiDriftLockTimer: 0,
  };
}

export function resetKartToCenterline(
  racer: KartRacerState,
  trackId: KartTrackId = 'pinwheel',
): void {
  const sample = sampleKartTrack(racer.trackS, 0, trackId);
  racer.x = sample.x;
  racer.y = sample.y;
  racer.z = sample.z;
  racer.hopY = 0;
  racer.hopTimer = 0;
  racer.airborne = false;
  racer.airY = 0;
  racer.airVy = 0;
  racer.trickDone = false;
  racer.trickAnimTimer = 0;
  racer.moveYaw = sample.yaw;
  racer.pitch = sample.pitch;
  racer.bankAngle = sample.bankAngle;
  racer.slipAngle = 0;
  racer.speed = Math.max(10, Math.min(racer.speed, 18));
  racer.lateralD = 0;
  racer.drifting = false;
  racer.driftDir = 0;
  racer.driftCharge = 0;
  racer.driftTier = 0;
  racer.stuckTimer = 0;
  racer.wrongWayTimer = 0;
  racer.ghostTimer = 2.0;
}

// =============================================================================
// 3. 倒计时起跑完美喷蓄力 + 固定子步核心物理
// =============================================================================

export function stepCountdownRocket(
  racer: KartRacerState,
  throttle: boolean,
  remainingSec: number,
  dt: number,
): void {
  if (!throttle) return;
  if (remainingSec > 1.5) {
    racer.rocketEarlyHeld += dt;
  } else if (remainingSec <= 1.0 && remainingSec >= 0) {
    racer.rocketReady += dt;
  }
}

export function resolveRaceStart(racers: KartRacerState[], events: KartPhysicsEvent[]): void {
  const isMultiplayer = racers.some((r) => r.isRemote);
  for (const r of racers) {
    if (isMultiplayer) {
      r.ghostTimer = 3.0;
    }
    if (r.isRemote) {
      r.rocketReady = 0;
      r.rocketEarlyHeld = 0;
      continue;
    }
    if (r.isPlayer) {
      if (r.rocketReady >= 0.45 && r.rocketEarlyHeld < 0.75) {
        r.miniTurboTimer = 1.1;
        r.miniTurboBonus = 8.0;
        r.speed = 11.0;
        events.push({ type: 'rocket_start', racerId: r.id });
      } else if (r.rocketEarlyHeld >= 1.1) {
        r.spinoutPenalty = 0.3;
      }
    } else if (r.aiProfile === 'rival') {
      // 漂移王偶尔小幅抢跑，但不抢过完美起跑的玩家
      r.miniTurboTimer = 0.45;
      r.miniTurboBonus = 3.5;
      r.speed = 5.5;
    }
    r.rocketReady = 0;
    r.rocketEarlyHeld = 0;
  }
}

/** 计算 AI 车手输入：与玩家跑同一套 stepKartPhysics，主动进弯漂移、踩加速带、腾空做特技、直道爆氮气 */
export function computeAiKartInput(
  ai: KartRacerState,
  player: KartRacerState,
  dt: number,
  trackId: KartTrackId = 'pinwheel',
): { input: KartInput; paceMul: number } {
  const isRival = ai.aiProfile === 'rival';

  // 克制防断层橡皮筋：领先过多温和让速，落后严禁作弊加速（<= +0.025）
  const gap = ai.progressS - player.progressS;
  let paceMul = isRival ? 0.975 : 0.89;
  if (gap > 40) {
    paceMul -= 0.11 * clamp01((gap - 40) / 90);
  } else if (gap < -20) {
    paceMul += 0.025 * clamp01((-gap - 20) / 80);
  }

  // 检测前方 18..34m 是否即将入弯
  const nearSample = sampleKartTrack(ai.trackS + 20, 0, trackId);
  const midSample = sampleKartTrack(ai.trackS + 32, 0, trackId);
  const upcomingArc = nearSample.inCorner ? nearSample : midSample.inCorner ? midSample : null;

  // 目标横向偏移：过弯贴内弯心（Apex），直道微瞄临近加速带
  const boostPads = getKartBoostPads(trackId);
  let targetD = ai.aiLaneBias;
  if (upcomingArc) {
    targetD = upcomingArc.turnSign * (isRival ? 3.2 : 2.3);
  } else {
    for (const pad of boostPads) {
      const ds = signedDeltaS(pad.s - ai.trackS, trackId);
      if (ds > 8 && ds < 44 && Math.abs(pad.lateralD - ai.lateralD) < 4.5) {
        targetD = pad.lateralD;
        break;
      }
    }
  }

  const lookAhead = 14 + Math.max(0, ai.speed) * 0.35;
  const target = sampleKartTrack(ai.trackS + lookAhead, targetD, trackId);
  const desiredYaw = Math.atan2(target.x - ai.x, target.z - ai.z);
  const yawErr = wrapAngle(desiredYaw - ai.moveYaw);

  // 注意坐标系：desiredYaw > moveYaw 需要左转 (steer < 0)
  const steer = clamp(-yawErr * 1.95, -1, 1);

  // 主动漂移决策 + 空中特技触发
  ai.aiDriftLockTimer = Math.max(0, ai.aiDriftLockTimer - dt);
  let drift = false;
  if (ai.airborne && !ai.trickDone && isRival) {
    drift = true;
  } else if (ai.drifting) {
    const exitStraight = !nearSample.inCorner && !sampleKartTrack(ai.trackS + 8, 0, trackId).inCorner;
    const minTier = isRival ? 2 : 1;
    if (exitStraight && (ai.driftTier >= minTier || ai.aiDriftLockTimer <= 0)) {
      drift = false;
    } else {
      drift = true;
    }
  } else if (upcomingArc && ai.speed > 22 && Math.abs(steer) > 0.22) {
    drift = true;
    ai.aiDriftLockTimer = isRival ? 0.95 : 0.75;
  }

  // 直道满氮气释放（不在弯道内乱喷撞墙）
  const onLongStraight = !nearSample.inCorner && !sampleKartTrack(ai.trackS + 55, 0, trackId).inCorner;
  const nitro =
    ai.nitroCharges > 0 &&
    ai.nitroTimer <= 0.1 &&
    onLongStraight &&
    (isRival || ai.nitroCharges >= 2);

  return {
    input: {
      throttle: !ai.finished,
      brake: false,
      steer,
      drift,
      nitro,
    },
    paceMul,
  };
}

function stepSingleKartSubstep(
  racer: KartRacerState,
  input: KartInput,
  paceMul: number,
  allRacers: KartRacerState[],
  raceElapsedMs: number,
  dt: number,
  events: KartPhysicsEvent[],
  trackId: KartTrackId,
): void {
  const preset = getKartPreset(racer.presetId);
  const lapLength = getKartLapLength(trackId);
  const boostPads = getKartBoostPads(trackId);
  const steer = clamp(input.steer, -1, 1);

  // 衰减各类计时器
  for (let i = 0; i < racer.padCooldowns.length; i++) {
    if (racer.padCooldowns[i] > 0) racer.padCooldowns[i] = Math.max(0, racer.padCooldowns[i] - dt);
  }
  if (racer.miniTurboTimer > 0) racer.miniTurboTimer = Math.max(0, racer.miniTurboTimer - dt);
  if (racer.miniTurboTimer <= 0) racer.miniTurboBonus = 0;
  if (racer.nitroTimer > 0) racer.nitroTimer = Math.max(0, racer.nitroTimer - dt);
  if (racer.padBoostTimer > 0) racer.padBoostTimer = Math.max(0, racer.padBoostTimer - dt);
  if (racer.draftBoostTimer > 0) racer.draftBoostTimer = Math.max(0, racer.draftBoostTimer - dt);
  if (racer.trickBoostTimer > 0) racer.trickBoostTimer = Math.max(0, racer.trickBoostTimer - dt);
  if (racer.trickAnimTimer > 0) racer.trickAnimTimer = Math.max(0, racer.trickAnimTimer - dt);
  if (racer.airCooldown > 0) racer.airCooldown = Math.max(0, racer.airCooldown - dt);
  if (racer.postDriftWindow > 0) racer.postDriftWindow = Math.max(0, racer.postDriftWindow - dt);
  if (racer.spinoutPenalty > 0) racer.spinoutPenalty = Math.max(0, racer.spinoutPenalty - dt);
  if (racer.ghostTimer > 0) racer.ghostTimer = Math.max(0, racer.ghostTimer - dt);

  // 视觉前轮/方向盘平滑转向
  racer.steerVisual += (steer - racer.steerVisual) * Math.min(1, dt * 14);

  // 手动大氮气触发
  if (input.nitro && racer.nitroCharges > 0 && racer.nitroTimer <= 0.15 && !racer.finished) {
    racer.nitroCharges -= 1;
    racer.nitroTimer = preset.nitroDur;
    events.push({ type: 'nitro', racerId: racer.id });
  }

  // 断位拉车头 + 衔接喷（松漂后 0.32s 内轻点反方向）
  if (
    !racer.airborne &&
    racer.postDriftWindow > 0 &&
    !racer.counterSnapUsed &&
    racer.lastDriftDir !== 0 &&
    steer * racer.lastDriftDir < -0.35
  ) {
    racer.counterSnapUsed = true;
    racer.slipAngle *= 0.25;
    racer.miniTurboTimer = Math.max(racer.miniTurboTimer, 0.35);
    racer.miniTurboBonus = Math.min(11.4, racer.miniTurboBonus + 2.2);
    events.push({ type: 'counter_snap', racerId: racer.id });
  }

  // 空中腾空特技输入触发（高度积分在投影取得新 surfaceY 后进行，保证与路面弯曲度严格吻合）
  if (racer.airborne) {
    if ((input.drift || input.nitro) && !racer.trickDone && !racer.finished) {
      racer.trickDone = true;
      racer.trickAnimTimer = 0.48;
      events.push({ type: 'air_trick', racerId: racer.id });
    }
  } else {
    // 起漂小跳（Hop）与漂移状态机
    if (!racer.drifting && racer.hopTimer <= 0 && input.drift && racer.speed >= 12 && !racer.finished) {
      racer.hopTimer = 0.14;
      events.push({ type: 'hop', racerId: racer.id });
    }
    if (racer.hopTimer > 0) {
      racer.hopTimer = Math.max(0, racer.hopTimer - dt);
      racer.hopY = Math.sin((1 - racer.hopTimer / 0.14) * Math.PI) * 0.34;
      if (racer.hopTimer <= 0) {
        racer.hopY = 0;
        if (input.drift && Math.abs(steer) > 0.12 && racer.speed >= 12 && !racer.finished) {
          racer.drifting = true;
          racer.driftDir = steer > 0 ? 1 : -1;
          racer.driftCharge = 0;
          racer.driftTier = 0;
        }
      }
    } else {
      racer.hopY = 0;
    }
  }

  // 转向与漂移更新
  if (racer.drifting && !racer.airborne) {
    if (!input.drift || racer.speed < 9 || racer.finished) {
      // 松漂出小喷
      const releaseTier = racer.driftTier;
      const releaseDir = racer.driftDir;
      racer.drifting = false;
      racer.driftDir = 0;
      racer.driftCharge = 0;
      racer.driftTier = 0;
      if (releaseTier === 1 || releaseTier === 2 || releaseTier === 3) {
        const bonus = releaseTier === 3 ? 9.2 : releaseTier === 2 ? 6.8 : 4.5;
        const dur = releaseTier === 3 ? 1.55 : releaseTier === 2 ? 1.05 : 0.65;
        racer.miniTurboBonus = Math.max(racer.miniTurboBonus, bonus);
        racer.miniTurboTimer = Math.max(racer.miniTurboTimer, dur);
        racer.postDriftWindow = 0.32;
        racer.lastDriftDir = releaseDir;
        racer.counterSnapUsed = false;
        events.push({ type: 'mini_turbo', racerId: racer.id, tier: releaseTier });
      }
    } else {
      const inward = steer * racer.driftDir; // +1 贴内弯, 0 自然滑, -1 反打拉宽
      const driftTurnRate = 1.28 * preset.driftTurnMul * (0.92 + 0.56 * inward);
      racer.moveYaw = wrapAngle(racer.moveYaw - racer.driftDir * driftTurnRate * dt);

      const targetSlip = -racer.driftDir * (0.34 + 0.12 * Math.max(0, inward));
      racer.slipAngle += (targetSlip - racer.slipAngle) * Math.min(1, dt * 11);

      racer.driftCharge += dt * (0.78 + 0.52 * Math.max(0, inward)) * preset.chargeRate;

      const nextTier: DriftTier =
        racer.driftCharge >= 2.55 ? 3 : racer.driftCharge >= 1.55 ? 2 : racer.driftCharge >= 0.75 ? 1 : 0;
      if (nextTier > racer.driftTier) {
        racer.driftTier = nextTier;
        events.push({ type: 'drift_tier', racerId: racer.id, tier: nextTier as 1 | 2 | 3 });
      }

      // 氮气同步充能（上限 2 管）
      if (racer.nitroCharges < 2) {
        racer.nitroGauge += dt * (26 + 15 * Math.max(0, inward));
        if (racer.nitroGauge >= 100) {
          racer.nitroCharges += 1;
          racer.nitroGauge = racer.nitroCharges >= 2 ? 0 : racer.nitroGauge - 100;
        }
      }
    }
  } else {
    const airSteerScale = racer.airborne ? 0.35 : 1.0;
    const speedFactor = clamp01(Math.abs(racer.speed) / 6);
    const turnRate = (2.15 - 0.55 * clamp01(Math.abs(racer.speed) / 36)) * speedFactor * airSteerScale;
    const revSign = racer.speed < -0.5 ? -1 : 1;
    racer.moveYaw = wrapAngle(racer.moveYaw - steer * turnRate * revSign * dt);
    racer.slipAngle *= Math.exp(-12 * dt);
  }

  // =========================================================================
  // 真实牛顿纵向动力学（参考 SuperTuxKart / Bullet / Godot VehicleBody 力平衡）：
  //   dv/dt = a_engine + a_boost + a_gravity(slope) - a_aero(v^2) - a_roll - a_brake
  // 绝不在超速时用硬天花板反踩刹车：下坡/加速获得的余速仅靠自然风阻与滚阻平滑衰减。
  // =========================================================================
  const mt = racer.miniTurboTimer > 0 ? racer.miniTurboBonus : 0;
  const n2o = racer.nitroTimer > 0 ? 10.5 : 0;
  const pad = racer.padBoostTimer > 0 ? 7.5 : 0;
  const draft = racer.draftBoostTimer > 0 ? 4.2 : 0;
  const trick = racer.trickBoostTimer > 0 ? 9.8 : 0;
  const primaryBoost = Math.max(mt, n2o, pad, draft, trick);
  const secondarySum = mt + n2o + pad + draft + trick - primaryBoost;
  const boostBonus = primaryBoost + 0.35 * secondarySum;
  const boosting = primaryBoost > 0;

  const v = racer.speed;
  const absV = Math.abs(v);
  const grounded = !racer.airborne;

  // 1. 空气阻力（二次方 v^2）+ 轮胎滚动阻力 + 漂移侧偏微阻（仅地面大风车红白路肩有额外滚阻，高空玻璃面无路肩惩罚）
  const aeroDragCoeff = 0.0024;
  const baseRollResist = grounded ? 1.15 : 0;
  const curbResist = grounded && trackId === 'pinwheel' && racer.onCurb ? 2.2 : 0;
  const driftResist = grounded && racer.drifting ? 0.045 * absV : 0;
  const totalDrag = aeroDragCoeff * v * absV + baseRollResist + curbResist + driftResist;

  // 2. 真实重力沿坡切线分量：下坡 (pitch < 0) 为纯正重力加速度，无论油门/滑行都越溜越快；上坡平滑转势能
  const slopeSin = Math.sin(racer.pitch);
  const gravityAccel = grounded
    ? slopeSin < 0
      ? -slopeSin * 13.5
      : -slopeSin * 9.0
    : 0;

  // 3. 发动机牵引力曲线 / 刹车 / 完赛自动巡航
  let driveAccel = 0;
  if (racer.finished) {
    const cruiseTarget = 14;
    driveAccel = v < cruiseTarget ? 5 : -(v - cruiseTarget) * 1.4;
  } else if (input.brake) {
    if (v > 0.35) {
      driveAccel = grounded ? -26 : 0;
    } else if (grounded && v > -9.0) {
      driveAccel = -10.5;
    }
  } else if (input.throttle && grounded) {
    let targetSpeed = preset.maxSpeed * paceMul + boostBonus;
    if (racer.spinoutPenalty > 0) targetSpeed *= 0.45;

    if (v < targetSpeed) {
      // 平路在 v = targetSpeed 时牵引力精确等于自然阻力，实现无硬墙的平滑极速平衡
      const eqDrag = baseRollResist + aeroDragCoeff * targetSpeed * targetSpeed;
      const ratio = clamp01(Math.max(0, v) / Math.max(1, targetSpeed));
      const torqueCurve = eqDrag + Math.max(2.0, preset.accel - eqDrag) * Math.pow(1 - ratio, 0.82);
      const boostPush = boosting ? 14.0 + primaryBoost * 0.9 : 0;
      driveAccel = torqueCurve + boostPush;
    } else {
      // 超过平路极速（如刚下陡坡、刚结束加速）：发动机不再反刹，仅保留极轻微维持油门，靠自然风阻平稳滑行
      driveAccel = 0;
    }
  }

  // 4. 合力积分（低速接近 0 时防止阻力反推导致倒滑抖动）
  const dragSigned = absV > 0.05 ? -Math.sign(v) * totalDrag : 0;
  let nextSpeed = v + (driveAccel + gravityAccel + dragSigned) * dt;
  if (!input.throttle && !input.brake && Math.abs(gravityAccel) < baseRollResist && v * nextSpeed < 0) {
    nextSpeed = 0;
  }
  racer.speed = clamp(nextSpeed, -9.5, 56.0);

  // 推进平面坐标（沿坡面切线投影至水平速度分量，3D 合成弧长严格等于 speed * dt）
  const f = fwdOf(racer.moveYaw);
  const horizScale = Math.cos(racer.pitch);
  racer.x += f.x * racer.speed * horizScale * dt;
  racer.z += f.z * racer.speed * horizScale * dt;
  racer.wheelSpin += (racer.speed * dt) / 0.175;

  // 投影到赛道并处理 3D 高程、姿态、驼峰切线腾空与弹性擦墙
  const prevTrackS = racer.trackS;
  const prevPitch = racer.pitch;
  const proj = projectToKartTrack(racer.x, racer.z, racer.segIndex, trackId);
  const asphaltHalfW = getKartAsphaltHalfW(trackId);
  const wallHalfW = getKartWallHalfW(trackId);
  racer.segIndex = proj.segIndex;
  racer.trackS = proj.trackS;
  racer.lateralD = proj.lateralD;
  racer.streetName = proj.streetName;
  racer.onCurb = trackId === 'pinwheel' && Math.abs(proj.lateralD) > asphaltHalfW;

  // 平滑贴合高程与倾角
  const surfaceY = proj.centerY - proj.lateralD * Math.sin(proj.bankAngle);
  racer.y = surfaceY;

  // 驼峰坡顶顺着上坡切线自然离地（仅在越过峰顶、路面开始向下弯曲时触发，绝不凭空朝天暴弹）
  if (
    !racer.airborne &&
    racer.airCooldown <= 0 &&
    proj.jumpBoost > 0 &&
    proj.pitch <= 0.08 &&
    proj.pitch < prevPitch + 0.02 &&
    racer.speed >= 22 &&
    !racer.finished
  ) {
    racer.airborne = true;
    racer.airY = surfaceY + 0.06;
    const launchSlope = Math.max(0.05, Math.min(0.24, Math.max(prevPitch, 0.08)));
    racer.airVy = clamp(racer.speed * Math.sin(launchSlope) * 0.65 + 1.4, 2.0, 4.2) * proj.jumpBoost;
    racer.trickDone = false;
    racer.drifting = false;
    racer.driftDir = 0;
    racer.driftCharge = 0;
    racer.driftTier = 0;
    events.push({ type: 'air_launch', racerId: racer.id });
  }

  // 在世界坐标系中沿柔和抛物线积分，自然随下方驼峰落坡汇合落地
  if (racer.airborne) {
    racer.airVy -= 21.0 * dt;
    racer.airY += racer.airVy * dt;
    const clearance = racer.airY - surfaceY;
    if (clearance <= 0) {
      racer.airY = 0;
      racer.airVy = 0;
      racer.hopY = 0;
      racer.airborne = false;
      racer.airCooldown = 1.4;
      if (racer.trickDone && !racer.finished) {
        racer.trickBoostTimer = 1.3;
        if (racer.nitroCharges < 2) {
          racer.nitroGauge += 24;
          if (racer.nitroGauge >= 100) {
            racer.nitroCharges += 1;
            racer.nitroGauge = racer.nitroCharges >= 2 ? 0 : racer.nitroGauge - 100;
          }
        }
        events.push({ type: 'trick_land', racerId: racer.id });
      }
      racer.trickDone = false;
    } else {
      racer.hopY = Math.min(2.1, clearance);
    }
  }

  const targetPitch = racer.airborne
    ? clamp(Math.atan2(racer.airVy, Math.max(14, racer.speed)), -0.32, 0.22)
    : proj.pitch;
  racer.pitch += (targetPitch - racer.pitch) * Math.min(1, dt * 14);
  racer.bankAngle += (proj.bankAngle - racer.bankAngle) * Math.min(1, dt * 10);

  // 连续物理滑动护栏（按法向撞击角 + dt 滑动摩擦扣速，彻底避免 120Hz 连乘粘墙锁死）
  if (Math.abs(proj.lateralD) > wallHalfW) {
    const wallSign = proj.lateralD > 0 ? 1 : -1;
    const cosB = Math.cos(proj.bankAngle);
    racer.x = proj.centerX + proj.rx * wallSign * wallHalfW * cosB;
    racer.z = proj.centerZ + proj.rz * wallSign * wallHalfW * cosB;
    racer.lateralD = wallSign * wallHalfW;
    racer.y = proj.centerY - racer.lateralD * Math.sin(proj.bankAngle);

    const tangentDot = clamp(f.x * proj.tx + f.z * proj.tz, -1, 1);
    const impactSin = Math.sqrt(Math.max(0, 1 - tangentDot * tangentDot));
    if (racer.speed > 6) {
      // 垂直撞角越大损耗越多；平行轻擦仅按 dt 施加柔和滑动摩擦
      const frictionDecay = Math.exp(-(1.35 + impactSin * 4.5) * dt);
      racer.speed = Math.max(6, racer.speed * frictionDecay);
      if (impactSin > 0.14) {
        events.push({ type: 'wall_scrape', racerId: racer.id });
      }
    }
    const yawDiff = wrapAngle(proj.yaw - racer.moveYaw);
    racer.moveYaw = wrapAngle(racer.moveYaw + yawDiff * Math.min(1, dt * 16));
    if (racer.drifting && Math.abs(yawDiff) > 0.52) {
      racer.drifting = false;
      racer.driftDir = 0;
      racer.driftCharge = 0;
      racer.driftTier = 0;
    }
  }

  // 路面加速带触发
  if (!racer.finished && !racer.airborne) {
    for (let i = 0; i < boostPads.length; i++) {
      if (racer.padCooldowns[i] > 0) continue;
      const padSpec = boostPads[i];
      if (Math.abs(signedDeltaS(racer.trackS - padSpec.s, trackId)) <= padSpec.length * 0.55) {
        if (Math.abs(racer.lateralD - padSpec.lateralD) <= padSpec.width * 0.55 + 0.5) {
          racer.padCooldowns[i] = 1.0;
          racer.padBoostTimer = 0.85;
          events.push({ type: 'pad_boost', racerId: racer.id });
        }
      }
    }
  }

  // 尾流检测（跟随任一前车 3.5..18m、横向偏差 < 2.1m、高度差 < 3.5m、车速 >= 20）
  if (!racer.finished && racer.speed >= 20) {
    let drafting = false;
    for (const other of allRacers) {
      if (other.id === racer.id || other.finished) continue;
      const ds = other.progressS - racer.progressS;
      if (
        ds >= 3.5 &&
        ds <= 18 &&
        Math.abs(other.lateralD - racer.lateralD) < 2.1 &&
        Math.abs(other.y - racer.y) < 3.5
      ) {
        drafting = true;
        break;
      }
    }
    if (drafting) {
      racer.draftTimer += dt;
      if (racer.draftTimer >= 1.1) {
        racer.draftTimer = 0;
        racer.draftBoostTimer = 1.4;
        events.push({ type: 'draft_boost', racerId: racer.id });
      }
    } else {
      racer.draftTimer = Math.max(0, racer.draftTimer - dt * 1.6);
    }
  } else {
    racer.draftTimer = 0;
  }

  // 逆行与卡滞自动复位检测
  const headingDot = f.x * proj.tx + f.z * proj.tz;
  if (!racer.finished && racer.speed > 4 && headingDot < -0.35) {
    racer.wrongWayTimer += dt;
  } else {
    racer.wrongWayTimer = 0;
  }

  if (!racer.finished && input.throttle && Math.abs(racer.speed) < 2.2) {
    racer.stuckTimer += dt;
    if (racer.stuckTimer >= 1.5) {
      resetKartToCenterline(racer, trackId);
      events.push({ type: 'auto_reset', racerId: racer.id });
    }
  } else {
    racer.stuckTimer = 0;
  }

  // 单圈进度与 12 检查点防切弯完赛判定
  const ds = signedDeltaS(racer.trackS - prevTrackS, trackId);
  racer.progressS += ds;
  const cpStep = lapLength / 12;
  if (racer.passedCheckpoint < 11 && racer.progressS >= (racer.passedCheckpoint + 1) * cpStep) {
    racer.passedCheckpoint += 1;
  }
  if (!racer.finished && racer.passedCheckpoint >= 11 && racer.progressS >= lapLength) {
    racer.passedCheckpoint = 12;
    racer.finished = true;
    racer.finishTimeMs = Math.max(1000, Math.round(raceElapsedMs));
    const finishedCount = allRacers.filter((o) => o.finished).length;
    racer.place = clamp(finishedCount, 1, 3) as 1 | 2 | 3;
    events.push({
      type: 'finish',
      racerId: racer.id,
      finishTimeMs: racer.finishTimeMs,
      place: racer.place,
    });
  }
}

function resolveKartCollisions(racers: KartRacerState[]): void {
  const minDist = KART_RADIUS * 2;
  const minDistSq = minDist * minDist;
  for (let i = 0; i < racers.length; i++) {
    for (let j = i + 1; j < racers.length; j++) {
      const a = racers[i];
      const b = racers[j];
      if (a.ghostTimer > 0 || b.ghostTimer > 0) continue;
      if (a.isRemote && b.isRemote) continue;
      if (Math.abs(a.y + a.hopY - (b.y + b.hopY)) > 2.2) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dSq = dx * dx + dz * dz;
      if (dSq >= minDistSq || dSq < 1e-6) continue;
      const d = Math.sqrt(dSq);
      const nx = dx / d;
      const nz = dz / d;

      // 联机软排斥：仅温和推开本地/AI 车并轻微掉速，绝不强改远端插值车坐标
      if (a.isRemote || b.isRemote) {
        const local = a.isRemote ? b : a;
        const sign = a.isRemote ? 1 : -1;
        const push = (minDist - d) * 0.65;
        local.x += nx * sign * push;
        local.z += nz * sign * push;
        local.speed *= 0.965;
        continue;
      }

      const push = (minDist - d) * 0.52;
      a.x -= nx * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.z += nz * push;
      // 轻度速度阻尼避免叠车鬼畜
      const avg = (a.speed + b.speed) * 0.5;
      a.speed = a.speed * 0.85 + avg * 0.15;
      b.speed = b.speed * 0.85 + avg * 0.15;
    }
  }
}

function updatePlaces(racers: KartRacerState[]): void {
  const sorted = [...racers].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTimeMs - b.finishTimeMs;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progressS - a.progressS;
  });
  sorted.forEach((r, idx) => {
    r.place = (idx + 1) as 1 | 2 | 3;
  });
}

/** 固定 120Hz 子步推进全部 3 辆卡丁车并返回本帧触发的事件列表 */
export function stepKartWorld(
  racers: KartRacerState[],
  playerInput: KartInput,
  raceElapsedMs: number,
  frameDt: number,
  trackId: KartTrackId = 'pinwheel',
): KartPhysicsEvent[] {
  const clampedDt = Math.min(0.05, Math.max(0, frameDt));
  const events: KartPhysicsEvent[] = [];
  const player = racers.find((r) => r.isPlayer) ?? racers[0];

  let rem = clampedDt;
  let simTimeMs = raceElapsedMs - clampedDt * 1000;

  while (rem > 1e-5) {
    const h = Math.min(KART_SUBSTEP, rem);
    rem -= h;
    simTimeMs += h * 1000;

    for (const r of racers) {
      if (r.isRemote) continue;
      if (r.isPlayer) {
        stepSingleKartSubstep(r, playerInput, 1.0, racers, simTimeMs, h, events, trackId);
      } else {
        const ai = computeAiKartInput(r, player, h, trackId);
        stepSingleKartSubstep(r, ai.input, ai.paceMul, racers, simTimeMs, h, events, trackId);
      }
    }
    resolveKartCollisions(racers);
  }

  updatePlaces(racers);
  return events;
}

// =============================================================================
// 4. 纪录幽灵车（Ghost Replay）紧凑采样与实时时间差计算
// =============================================================================

export interface GhostEvaluatedPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  bankAngle: number;
  slipAngle: number;
  progressS: number;
  finished: boolean;
}

/** 将玩家当前物理状态编码为一帧紧凑 8 元组 */
export function encodeGhostSample(elapsedMs: number, racer: KartRacerState): KartGhostSampleTuple {
  return [
    Math.max(0, Math.round(elapsedMs)),
    Math.round(racer.progressS * 10),
    Math.round(racer.lateralD * 100),
    Math.round((racer.y + racer.hopY) * 100),
    Math.round(racer.moveYaw * 1000),
    Math.round(racer.pitch * 1000),
    Math.round(racer.bankAngle * 1000),
    Math.round(racer.slipAngle * 1000),
  ];
}

/** 按当前局内流逝时间平滑插值幽灵车 3D 姿态 */
export function evaluateGhostReplay(
  samples: readonly KartGhostSampleTuple[],
  elapsedMs: number,
  trackId: KartTrackId,
): GhostEvaluatedPose | null {
  const n = samples.length;
  if (n < 2) return null;
  const startS = getKartStartS(trackId);
  const clampedT = Math.max(0, elapsedMs);
  const finished = clampedT >= samples[n - 1][0];

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid][0] <= clampedT) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(1, b[0] - a[0]);
  const f = finished ? 1 : clamp01((clampedT - a[0]) / span);

  const progressS = (a[1] + (b[1] - a[1]) * f) / 10;
  const lateralD = (a[2] + (b[2] - a[2]) * f) / 100;
  const y = (a[3] + (b[3] - a[3]) * f) / 100;
  const yawA = a[4] / 1000;
  const yawB = b[4] / 1000;
  const yaw = wrapAngle(yawA + wrapAngle(yawB - yawA) * f);
  const pitch = (a[5] + (b[5] - a[5]) * f) / 1000;
  const bankAngle = (a[6] + (b[6] - a[6]) * f) / 1000;
  const slipAngle = (a[7] + (b[7] - a[7]) * f) / 1000;

  const smp = sampleKartTrack(startS + progressS, lateralD, trackId);
  return {
    x: smp.x,
    y,
    z: smp.z,
    yaw,
    pitch,
    bankAngle,
    slipAngle,
    progressS,
    finished,
  };
}

/** 计算玩家在当前赛道弧长位置相对幽灵车的实时时间差（负值=领先幽灵车，正值=落后幽灵车） */
export function computeGhostDeltaMs(
  samples: readonly KartGhostSampleTuple[],
  playerProgressS: number,
  elapsedMs: number,
): number | null {
  const n = samples.length;
  if (n < 2 || playerProgressS < 15) return null;
  const targetS10 = playerProgressS * 10;
  if (targetS10 <= samples[0][1]) return Math.round(elapsedMs - samples[0][0]);
  if (targetS10 >= samples[n - 1][1]) return Math.round(elapsedMs - samples[n - 1][0]);

  for (let i = 0; i < n - 1; i++) {
    const sA = samples[i][1];
    const sB = samples[i + 1][1];
    if (targetS10 >= sA && targetS10 <= sB) {
      const frac = sB > sA ? (targetS10 - sA) / (sB - sA) : 0;
      const ghostTimeAtS = samples[i][0] + (samples[i + 1][0] - samples[i][0]) * frac;
      return Math.round(elapsedMs - ghostTimeAtS);
    }
  }
  return null;
}
