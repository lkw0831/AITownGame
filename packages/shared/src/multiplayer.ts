import { DIORAMA_PX_PER_METER } from './dioramaWorld.js';
import type { PlayerArcadeActivity } from './arcade.js';
import type { InteractionType, TownMap } from './schema.js';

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

export const GENDER_OPTIONS = [
  { id: 'male', label: '男' },
  { id: 'female', label: '女' },
] as const;

export type Gender = (typeof GENDER_OPTIONS)[number]['id'];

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
  pocketCash: number;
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
  arcade?: PlayerArcadeActivity | null;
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
  const dx = from.x - target.x;
  const dy = from.y - target.y;
  const distPx = Math.hypot(dx, dy);
  const distMeters = distPx / DIORAMA_PX_PER_METER;
  if (distMeters <= CHAT_APPROACH_MAX_METERS) {
    return { point: { x: from.x, y: from.y }, distMeters };
  }
  const dirX = distPx > 1e-4 ? dx / distPx : 0;
  const dirY = distPx > 1e-4 ? dy / distPx : 1;
  const stopPx = stopMeters * DIORAMA_PX_PER_METER;
  return {
    point: {
      x: Math.round(target.x + dirX * stopPx),
      y: Math.round(target.y + dirY * stopPx),
    },
    distMeters,
  };
}

/**
 * Derive sit/interact slots for the diorama: only real physical benches so avatars never sit in mid-air.
 */
export function deriveInteractionSlots(map: TownMap): InteractionSlot[] {
  const slots: InteractionSlot[] = [];
  for (const prop of map.props) {
    if (prop.preset !== 'bench') continue;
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
  return slots;
}
