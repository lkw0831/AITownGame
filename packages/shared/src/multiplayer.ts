import { isoToScreenExact, screenToIso } from './iso.js';
import type { Facing, InteractionType, TownMap } from './schema.js';

export const OUTFIT_COLORS = [
  { id: 'olive', label: '橄榄绿夹克', hex: '#4b5843' },
  { id: 'navy', label: '藏青工装', hex: '#2f4159' },
  { id: 'brick', label: '砖红卫衣', hex: '#8c3b32' },
  { id: 'khaki', label: '卡其风衣', hex: '#8f7a56' },
  { id: 'charcoal', label: '炭黑外套', hex: '#333840' },
  { id: 'cream', label: '米白针织', hex: '#c8bfb0' },
] as const;

export type OutfitColorId = (typeof OUTFIT_COLORS)[number]['id'];

export function getOutfitHex(id: string): number {
  const found = OUTFIT_COLORS.find((c) => c.id === id) ?? OUTFIT_COLORS[0];
  return parseInt(found.hex.slice(1), 16);
}

export function isValidOutfitColor(id: string): id is OutfitColorId {
  return OUTFIT_COLORS.some((c) => c.id === id);
}

export type Gender = 'male' | 'female';

export function isValidGender(v: unknown): v is Gender {
  return v === 'male' || v === 'female';
}

export type ChatChannel = 'nearby' | 'whisper';

export interface AccountProfile {
  id: string;
  username: string;
  displayName: string;
  gender: Gender;
  outfitColor: OutfitColorId;
  lastX: number;
  lastY: number;
  lastFloor: number;
}

export interface PlayerSnapshot {
  accountId: string;
  displayName: string;
  outfitColor: OutfitColorId;
  x: number;
  y: number;
  floor: number;
  yawRad: number;
  moving: boolean;
  sprinting: boolean;
  seatSlotId: string | null;
  seatStatus: string | null;
}

export interface ChatMessage {
  id: number;
  accountId: string;
  displayName: string;
  channel: ChatChannel;
  targetId?: string | null;
  targetName?: string | null;
  floor: number;
  x: number;
  y: number;
  content: string;
  createdAt: number;
}

export interface InteractionSlot {
  id: string;
  label: string;
  statusText: string;
  kind: Exclude<InteractionType, 'walk'>;
  sourceKind: 'prop' | 'landmark';
  sourceId: string;
  buildingId: string | null;
  floor: number;
  x: number;
  y: number;
  /** World-space 3D facing yaw in radians (matching Three.js Avatar3D.rotation.y). */
  yawRad: number;
}

export const CHAT_NEARBY_RADIUS_PX = 480;
export const CHAT_WHISPER_RADIUS_PX = 360;
export const CHAT_APPROACH_MAX_METERS = 1.0;
export const CHAT_APPROACH_STOP_METERS = 0.85;
export const INTERACT_RADIUS_PX = 76;
export const MAX_MOVE_SPEED_PX_S = 320;

const FACING_TO_YAW: Record<Facing, number> = {
  down: Math.atan2(0.5, 0.85),
  up: Math.atan2(-0.5, -0.85),
  right: Math.atan2(0.95, -0.2),
  left: Math.atan2(-0.95, 0.2),
};

function statusTextForLandmark(name: string, kind: Exclude<InteractionType, 'walk'>): string {
  if (kind === 'mahjong') return '搓麻将摆龙门阵';
  if (kind === 'bed') return '在家歇脚';
  if (kind === 'counter') return '办事买东西';
  if (name.includes('电影')) return '看电影中';
  if (name.includes('火锅')) return '涮重庆老火锅';
  if (name.includes('工位')) return '摸鱼办公';
  if (name.includes('医院') || name.includes('中医')) return '候诊看病';
  if (name.includes('调解')) return '喝茶调解';
  return '歇脚聊天';
}

/**
 * Pure single-source-of-truth derivation of all sit/interact slots from `TownMap`:
 * - Every `bench` prop auto-derives 2 rotated seats along its local X axis.
 * - Every `mahjong_table` prop auto-derives 4 rotated seats (东/南/西/北) facing inward.
 * - Every interactive `Landmark` (`seat | counter | bed | mahjong`) derives up to `capacity` discrete slots.
 */
export interface ApproachResult {
  point: { x: number; y: number };
  distMeters: number;
}

/**
 * Compute a natural face-to-face standing point within 1 meter of a target person
 * (default 0.85m along the line toward the speaker so avatars stand close without overlapping).
 */
export function computeApproachPoint(
  from: { x: number; y: number },
  target: { x: number; y: number },
  stopMeters = CHAT_APPROACH_STOP_METERS,
): ApproachResult {
  const isoFrom = screenToIso(from.x, from.y);
  const isoTarget = screenToIso(target.x, target.y);
  const du = isoFrom.u - isoTarget.u;
  const dw = isoFrom.w - isoTarget.w;
  const distMeters = Math.hypot(du, dw);
  if (distMeters <= CHAT_APPROACH_MAX_METERS) {
    return { point: { x: from.x, y: from.y }, distMeters };
  }
  const dirU = distMeters > 1e-4 ? du / distMeters : 0;
  const dirW = distMeters > 1e-4 ? dw / distMeters : 1;
  const pt = isoToScreenExact(isoTarget.u + dirU * stopMeters, isoTarget.w + dirW * stopMeters);
  return {
    point: { x: Math.round(pt.x), y: Math.round(pt.y) },
    distMeters,
  };
}

export function deriveInteractionSlots(map: TownMap): InteractionSlot[] {
  const slots: InteractionSlot[] = [];
  const isGlb = (map.meta.sceneMode === 'glb' || map.meta.sceneMode === 'diorama') && Boolean(map.meta.glbScene);
  const isDiorama = map.meta.sceneMode === 'diorama' && Boolean(map.meta.glbScene);

  for (const prop of map.props) {
    if (isGlb) {
      if (prop.preset === 'bench') {
        const rotRad = ((prop.rotationDeg ?? 0) * Math.PI) / 180;
        slots.push({
          id: `slot_${prop.id}_0`,
          label: prop.name,
          statusText: '路边歇脚',
          kind: 'seat',
          sourceKind: 'prop',
          sourceId: prop.id,
          buildingId: prop.buildingId,
          floor: prop.floor,
          x: Math.round(prop.x),
          y: Math.round(prop.y),
          yawRad: rotRad,
        });
      }
      continue;
    }
    const center = screenToIso(prop.x, prop.y);
    const rotRad = ((prop.rotationDeg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rotRad);
    const sin = Math.sin(rotRad);

    if (prop.preset === 'bench') {
      const seats: ReadonlyArray<[string, number]> = [
        ['左位', -0.45 * prop.scale],
        ['右位', 0.45 * prop.scale],
      ];
      for (const [idx, [sideLabel, localU]] of seats.entries()) {
        const u = center.u + localU * cos;
        const w = center.w + localU * sin + 0.12;
        const pt = isoToScreenExact(u, w);
        slots.push({
          id: `slot_${prop.id}_${idx}`,
          label: `${prop.name}（${sideLabel}）`,
          statusText: '路边歇脚',
          kind: 'seat',
          sourceKind: 'prop',
          sourceId: prop.id,
          buildingId: prop.buildingId,
          floor: prop.floor,
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          yawRad: rotRad,
        });
      }
    } else if (prop.preset === 'mahjong_table') {
      const r = 0.92 * prop.scale;
      const sides: ReadonlyArray<[string, number, number]> = [
        ['南位', 0, r],
        ['北位', 0, -r],
        ['东位', r, 0],
        ['西位', -r, 0],
      ];
      for (const [idx, [dirLabel, lu, lw]] of sides.entries()) {
        const du = lu * cos - lw * sin;
        const dw = lu * sin + lw * cos;
        const pt = isoToScreenExact(center.u + du, center.w + dw);
        slots.push({
          id: `slot_${prop.id}_${idx}`,
          label: `${prop.name}（${dirLabel}）`,
          statusText: '喝茶搓麻将',
          kind: 'mahjong',
          sourceKind: 'prop',
          sourceId: prop.id,
          buildingId: prop.buildingId,
          floor: prop.floor,
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          // Face inward toward the table center
          yawRad: Math.atan2(-du, -dw),
        });
      }
    }
  }

  // Indoor / landmark slots (skip outdoor mahjong landmarks since mahjong_table props already derive 4 seats in legacy mode)
  // 沙盘（diorama）里地标门口没有实体凳子，只保留真实长椅座位，避免人物悬空坐下
  for (const lm of map.landmarks) {
    if (isDiorama) break;
    if (lm.interactionType === 'walk') continue;
    if (!isGlb && lm.interactionType === 'mahjong' && lm.buildingId === null) continue;
    const count = Math.min(4, Math.max(1, lm.capacity));
    const spacing = 26;
    const startOffset = -((count - 1) * spacing) / 2;
    for (let i = 0; i < count; i++) {
      slots.push({
        id: `slot_${lm.id}_${i}`,
        label: count > 1 ? `${lm.name} #${i + 1}` : lm.name,
        statusText: statusTextForLandmark(lm.name, lm.interactionType),
        kind: lm.interactionType,
        sourceKind: 'landmark',
        sourceId: lm.id,
        buildingId: lm.buildingId,
        floor: lm.floor,
        x: Math.round(lm.x + startOffset + i * spacing),
        y: Math.round(lm.y),
        yawRad: FACING_TO_YAW[lm.facing],
      });
    }
  }

  return slots;
}
