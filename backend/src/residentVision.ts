/**
 * 街坊视野（ADR 0018）：视距 + 120° 正面锥 + 楼体遮挡。
 *
 * 全部几何都在「米」空间 (u, w) 里计算，朝向约定与引擎一致：yaw = atan2(du, dw)。
 * 视觉是第三条感知通道，与听觉（12m 大声说话）、真人 GPS 并列，三者互不要求。
 */

/** 视距：认得出是谁、在做什么动作的最大距离 */
export const VISION_RANGE_M = 25;
/** 注意力被占用（打电话 / 托腮思考）时的视距 */
export const VISION_DISTRACTED_RANGE_M = 12;
/** 正面视野锥夹角 */
export const VISION_CONE_DEG = 120;
/** 看得见玩家才主动打招呼的距离 */
export const VISION_GREET_RANGE_M = 8;
/** 提示词里最多列出的人数，其余概括为「更远处还有 N 个人」 */
export const VISION_MAX_PEOPLE = 6;
/** 视野扫描频率 */
export const VISION_SCAN_INTERVAL_MS = 1000;

export type VisionAction =
  | '走路'
  | '奔跑'
  | '站着'
  | '坐着'
  | '打电话'
  | '托腮思考'
  | '正在跟人说话';

export interface MeterPoint {
  u: number;
  w: number;
}

export interface SightObserver extends MeterPoint {
  floor: number;
  yawRad: number;
  /** 正在打电话或托腮思考 */
  distracted: boolean;
}

export interface SightTarget extends MeterPoint {
  id: string;
  name: string;
  kind: 'resident' | 'player';
  floor: number;
  yawRad: number;
  action: VisionAction;
}

export interface Sighting {
  id: string;
  name: string;
  kind: 'resident' | 'player';
  distanceM: number;
  action: VisionAction;
  /** 对方是否面朝观察者 */
  facingMe: boolean;
  /** 相对观察者的方位（不做左右，避免镜像歧义） */
  bearing: '正前方' | '斜前方';
}

export type HiddenReason = '太远' | '背对着' | '被楼挡住';

const HALF_CONE_RAD = ((VISION_CONE_DEG / 2) * Math.PI) / 180;
const STRAIGHT_AHEAD_RAD = (30 * Math.PI) / 180;

export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function segmentsIntersect(
  p1: MeterPoint,
  p2: MeterPoint,
  p3: MeterPoint,
  p4: MeterPoint,
): boolean {
  const d1 = cross(p4.u - p3.u, p4.w - p3.w, p1.u - p3.u, p1.w - p3.w);
  const d2 = cross(p4.u - p3.u, p4.w - p3.w, p2.u - p3.u, p2.w - p3.w);
  const d3 = cross(p2.u - p1.u, p2.w - p1.w, p3.u - p1.u, p3.w - p1.w);
  const d4 = cross(p2.u - p1.u, p2.w - p1.w, p4.u - p1.u, p4.w - p1.w);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function pointInPolygon(p: MeterPoint, poly: MeterPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.w > p.w !== b.w > p.w && p.u < ((b.u - a.u) * (p.w - a.w)) / (b.w - a.w) + a.u) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 观察者与目标之间是否被楼体挡住。
 * 端点本身就在某栋楼内（站在门洞走廊、透视内景商铺里）时，那栋楼不算遮挡。
 */
export function isSightBlocked(a: MeterPoint, b: MeterPoint, blockers: MeterPoint[][]): boolean {
  for (const poly of blockers) {
    if (poly.length < 3) continue;
    if (pointInPolygon(a, poly) || pointInPolygon(b, poly)) continue;
    for (let i = 0; i < poly.length; i++) {
      if (segmentsIntersect(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
    }
  }
  return false;
}

export function visionRangeM(observer: SightObserver): number {
  return observer.distracted ? VISION_DISTRACTED_RANGE_M : VISION_RANGE_M;
}

/** 看不见的原因；看得见返回 null */
export function whyCannotSee(
  observer: SightObserver,
  target: SightTarget,
  blockers: MeterPoint[][],
): HiddenReason | null {
  if (target.floor !== observer.floor) return '太远';
  const du = target.u - observer.u;
  const dw = target.w - observer.w;
  if (Math.hypot(du, dw) > visionRangeM(observer)) return '太远';
  if (Math.abs(wrapAngle(Math.atan2(du, dw) - observer.yawRad)) > HALF_CONE_RAD) return '背对着';
  if (isSightBlocked(observer, target, blockers)) return '被楼挡住';
  return null;
}

/** 目标是否面朝观察者（同样按 120° 正面锥判断） */
export function isFacing(observer: MeterPoint, target: SightTarget): boolean {
  const dir = Math.atan2(observer.u - target.u, observer.w - target.w);
  return Math.abs(wrapAngle(dir - target.yawRad)) <= HALF_CONE_RAD;
}

/** 观察者此刻看得见的人，按距离从近到远 */
export function scanSightings(
  observer: SightObserver,
  targets: SightTarget[],
  blockers: MeterPoint[][],
): Sighting[] {
  const out: Sighting[] = [];
  for (const t of targets) {
    if (whyCannotSee(observer, t, blockers)) continue;
    const dir = Math.atan2(t.u - observer.u, t.w - observer.w);
    const off = Math.abs(wrapAngle(dir - observer.yawRad));
    out.push({
      id: t.id,
      name: t.name,
      kind: t.kind,
      distanceM: Math.hypot(t.u - observer.u, t.w - observer.w),
      action: t.action,
      facingMe: isFacing(observer, t),
      bearing: off <= STRAIGHT_AHEAD_RAD ? '正前方' : '斜前方',
    });
  }
  out.sort((a, b) => a.distanceM - b.distanceM);
  return out;
}
