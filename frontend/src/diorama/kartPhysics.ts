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

export const KART_ROAD_Y = 0.06;
export const KART_CORNER_R = 10.5;
export const KART_ASPHALT_HALF_W = 5.6;
export const KART_WALL_HALF_W = 6.45;
export const KART_START_S = 110; // 北大街万象汇大直道起点（朝 +X 正东）
export const KART_COUNTDOWN_SEC = 2.7;
const KART_SUBSTEP = 1 / 120;
const KART_RADIUS = 1.05;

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
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  yaw: number;
  curvature: number;
  streetName: string;
  inCorner: boolean;
  turnSign: number;
}

export interface KartBoostPadSpec {
  id: number;
  s: number;
  lateralD: number;
  width: number;
  length: number;
  x: number;
  z: number;
  yaw: number;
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

export function wrapTrackS(s: number): number {
  const m = s % KART_LAP_LENGTH;
  return m < 0 ? m + KART_LAP_LENGTH : m;
}

export function signedDeltaS(delta: number): number {
  let d = delta % KART_LAP_LENGTH;
  if (d > KART_LAP_LENGTH * 0.5) d -= KART_LAP_LENGTH;
  if (d < -KART_LAP_LENGTH * 0.5) d += KART_LAP_LENGTH;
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

export function sampleKartTrack(rawS: number, lateralD = 0): KartTrackSample {
  const s = wrapTrackS(rawS);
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
    z: cz + rz * lateralD,
    tx,
    tz,
    rx,
    rz,
    yaw: Math.atan2(tx, tz),
    curvature,
    streetName: seg.streetName,
    inCorner,
    turnSign: seg.turnSign,
  };
}

export interface TrackProjection {
  segIndex: number;
  trackS: number;
  lateralD: number;
  centerX: number;
  centerZ: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  yaw: number;
  streetName: string;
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
    centerZ,
    tx,
    tz,
    rx,
    rz,
    yaw: Math.atan2(tx, tz),
    streetName: seg.streetName,
    distSq: ex * ex + ez * ez,
  };
}

export function projectToKartTrack(x: number, z: number, hintSegIndex?: number): TrackProjection {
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
      z: sample.z,
      yaw: sample.yaw,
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

  // 位置与运动
  x: number;
  z: number;
  hopY: number;
  hopTimer: number;
  speed: number;
  moveYaw: number;
  slipAngle: number;
  steerVisual: number;
  wheelSpin: number;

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
}): KartRacerState {
  const s = wrapTrackS(KART_START_S + params.gridOffsetS);
  const sample = sampleKartTrack(s, params.gridLateralD);
  return {
    id: params.id,
    name: params.name,
    isPlayer: params.isPlayer,
    isRemote: params.isRemote,
    presetId: params.presetId,
    driverId: params.driverId,
    aiProfile: params.aiProfile,

    x: sample.x,
    z: sample.z,
    hopY: 0,
    hopTimer: 0,
    speed: 0,
    moveYaw: sample.yaw,
    slipAngle: 0,
    steerVisual: 0,
    wheelSpin: 0,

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

    padCooldowns: new Array(KART_BOOST_PADS.length).fill(0),
    aiLaneBias: params.gridLateralD * 0.4,
    aiDriftLockTimer: 0,
  };
}

export function resetKartToCenterline(racer: KartRacerState): void {
  const sample = sampleKartTrack(racer.trackS, 0);
  racer.x = sample.x;
  racer.z = sample.z;
  racer.hopY = 0;
  racer.hopTimer = 0;
  racer.moveYaw = sample.yaw;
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

/** 计算 AI 车手输入：与玩家跑同一套 stepKartPhysics，主动进弯漂移、踩加速带、直道爆氮气 */
export function computeAiKartInput(
  ai: KartRacerState,
  player: KartRacerState,
  dt: number,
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
  const nearSample = sampleKartTrack(ai.trackS + 20, 0);
  const midSample = sampleKartTrack(ai.trackS + 32, 0);
  const upcomingArc = nearSample.inCorner ? nearSample : midSample.inCorner ? midSample : null;

  // 目标横向偏移：过弯贴内弯心（Apex），直道微瞄临近加速带
  let targetD = ai.aiLaneBias;
  if (upcomingArc) {
    targetD = upcomingArc.turnSign * (isRival ? 3.2 : 2.3);
  } else {
    for (const pad of KART_BOOST_PADS) {
      const ds = signedDeltaS(pad.s - ai.trackS);
      if (ds > 8 && ds < 44 && Math.abs(pad.lateralD - ai.lateralD) < 4.5) {
        targetD = pad.lateralD;
        break;
      }
    }
  }

  const lookAhead = 14 + Math.max(0, ai.speed) * 0.35;
  const target = sampleKartTrack(ai.trackS + lookAhead, targetD);
  const desiredYaw = Math.atan2(target.x - ai.x, target.z - ai.z);
  const yawErr = wrapAngle(desiredYaw - ai.moveYaw);

  // 注意坐标系：desiredYaw > moveYaw 需要左转 (steer < 0)
  const steer = clamp(-yawErr * 1.95, -1, 1);

  // 主动漂移决策：进弯前起漂，出弯直道松漂放小喷
  ai.aiDriftLockTimer = Math.max(0, ai.aiDriftLockTimer - dt);
  let drift = false;
  if (ai.drifting) {
    const exitStraight = !nearSample.inCorner && !sampleKartTrack(ai.trackS + 8, 0).inCorner;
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
  const onLongStraight = !nearSample.inCorner && !sampleKartTrack(ai.trackS + 55, 0).inCorner;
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
): void {
  const preset = getKartPreset(racer.presetId);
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

  // 转向与漂移更新
  if (racer.drifting) {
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

      racer.speed *= 1 - 0.08 * dt;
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
    const speedFactor = clamp01(Math.abs(racer.speed) / 6);
    const turnRate = (2.15 - 0.55 * clamp01(Math.abs(racer.speed) / 36)) * speedFactor;
    const revSign = racer.speed < -0.5 ? -1 : 1;
    racer.moveYaw = wrapAngle(racer.moveYaw - steer * turnRate * revSign * dt);
    racer.slipAngle *= Math.exp(-12 * dt);
  }

  // 计算目标极速与各类加速叠加
  const mt = racer.miniTurboTimer > 0 ? racer.miniTurboBonus : 0;
  const n2o = racer.nitroTimer > 0 ? 10.5 : 0;
  const pad = racer.padBoostTimer > 0 ? 7.5 : 0;
  const draft = racer.draftBoostTimer > 0 ? 4.2 : 0;
  const primaryBoost = Math.max(mt, n2o, pad, draft);
  const secondarySum = mt + n2o + pad + draft - primaryBoost;
  const boostBonus = primaryBoost + 0.35 * secondarySum;

  let capSpeed = Math.min(47.5, preset.maxSpeed * paceMul + boostBonus);
  if (racer.onCurb) capSpeed *= 0.88;
  if (racer.spinoutPenalty > 0) capSpeed *= 0.45;
  if (racer.finished) capSpeed = 14;

  // 油门 / 刹车 / 滑行积分
  const boosting = primaryBoost > 0;
  if (input.throttle && !racer.finished) {
    if (racer.speed < capSpeed) {
      const ratio = clamp01(Math.max(0, racer.speed) / Math.max(1, capSpeed));
      const push = preset.accel * (1 - 0.55 * ratio) + (boosting ? 28 : 0);
      racer.speed = Math.min(capSpeed, racer.speed + push * dt);
    } else {
      racer.speed = Math.max(capSpeed, racer.speed - 14 * dt);
    }
  } else if (input.brake && !racer.finished) {
    if (racer.speed > 0.4) {
      racer.speed = Math.max(0, racer.speed - 28 * dt);
    } else {
      racer.speed = Math.max(-9, racer.speed - 12 * dt);
    }
  } else {
    if (racer.speed > 0) racer.speed = Math.max(0, racer.speed - 7.5 * dt);
    else if (racer.speed < 0) racer.speed = Math.min(0, racer.speed + 10 * dt);
  }

  // 推进平面坐标
  const f = fwdOf(racer.moveYaw);
  racer.x += f.x * racer.speed * dt;
  racer.z += f.z * racer.speed * dt;
  racer.wheelSpin += (racer.speed * dt) / 0.26;

  // 投影到赛道并处理弹性擦墙与进度
  const prevTrackS = racer.trackS;
  const proj = projectToKartTrack(racer.x, racer.z, racer.segIndex);
  racer.segIndex = proj.segIndex;
  racer.trackS = proj.trackS;
  racer.lateralD = proj.lateralD;
  racer.streetName = proj.streetName;
  racer.onCurb = Math.abs(proj.lateralD) > KART_ASPHALT_HALF_W;

  // 弹性护栏（严禁死停卡墙）
  if (Math.abs(proj.lateralD) > KART_WALL_HALF_W) {
    const wallSign = proj.lateralD > 0 ? 1 : -1;
    racer.x = proj.centerX + proj.rx * wallSign * KART_WALL_HALF_W;
    racer.z = proj.centerZ + proj.rz * wallSign * KART_WALL_HALF_W;
    racer.lateralD = wallSign * KART_WALL_HALF_W;

    const tangentDot = f.x * proj.tx + f.z * proj.tz;
    const forwardSpeed = Math.max(8, racer.speed * Math.max(0.35, tangentDot) * 0.86);
    if (racer.speed > 8) {
      racer.speed = forwardSpeed;
      events.push({ type: 'wall_scrape', racerId: racer.id });
    }
    const yawDiff = wrapAngle(proj.yaw - racer.moveYaw);
    racer.moveYaw = wrapAngle(racer.moveYaw + yawDiff * 0.35);
    // 只有猛撞外墙才安全中断漂移
    if (racer.drifting && Math.abs(yawDiff) > 0.38) {
      racer.drifting = false;
      racer.driftDir = 0;
      racer.driftCharge = 0;
      racer.driftTier = 0;
    }
  }

  // 路面加速带触发
  if (!racer.finished) {
    for (let i = 0; i < KART_BOOST_PADS.length; i++) {
      if (racer.padCooldowns[i] > 0) continue;
      const pad = KART_BOOST_PADS[i];
      if (Math.abs(signedDeltaS(racer.trackS - pad.s)) <= pad.length * 0.55) {
        if (Math.abs(racer.lateralD - pad.lateralD) <= pad.width * 0.55 + 0.5) {
          racer.padCooldowns[i] = 1.0;
          racer.padBoostTimer = 0.85;
          events.push({ type: 'pad_boost', racerId: racer.id });
        }
      }
    }
  }

  // 尾流检测（跟随任一前车 3.5..18m、横向偏差 < 2.1m、车速 >= 20）
  if (!racer.finished && racer.speed >= 20) {
    let drafting = false;
    for (const other of allRacers) {
      if (other.id === racer.id || other.finished) continue;
      const ds = other.progressS - racer.progressS;
      if (ds >= 3.5 && ds <= 18 && Math.abs(other.lateralD - racer.lateralD) < 2.1) {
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
      resetKartToCenterline(racer);
      events.push({ type: 'auto_reset', racerId: racer.id });
    }
  } else {
    racer.stuckTimer = 0;
  }

  // 单圈进度与 12 检查点防切弯完赛判定
  const ds = signedDeltaS(racer.trackS - prevTrackS);
  racer.progressS += ds;
  const cpStep = KART_LAP_LENGTH / 12;
  if (racer.passedCheckpoint < 11 && racer.progressS >= (racer.passedCheckpoint + 1) * cpStep) {
    racer.passedCheckpoint += 1;
  }
  if (!racer.finished && racer.passedCheckpoint >= 11 && racer.progressS >= KART_LAP_LENGTH) {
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
        stepSingleKartSubstep(r, playerInput, 1.0, racers, simTimeMs, h, events);
      } else {
        const ai = computeAiKartInput(r, player, h);
        stepSingleKartSubstep(r, ai.input, ai.paceMul, racers, simTimeMs, h, events);
      }
    }
    resolveKartCollisions(racers);
  }

  updatePlaces(racers);
  return events;
}
