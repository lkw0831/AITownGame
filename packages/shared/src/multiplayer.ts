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

export type PlayerPosture = 'stand' | 'crouch' | 'slide' | 'jump' | 'fall';

export function isValidPlayerPosture(v: unknown): v is PlayerPosture {
  return v === 'stand' || v === 'crouch' || v === 'slide' || v === 'jump' || v === 'fall';
}

/**
 * Single source of truth for human player locomotion shared by community roaming
 * (1st-person & 3rd-person) and Breakout ("社畜突围").
 */
export const PLAYER_LOCOMOTION = {
  walkSpeedMps: 5.6,
  sprintSpeedMps: 8.4,
  crouchSpeedMps: 3.4,
  slideDurationSec: 0.56,
  slideTriggerSpeedMps: 5.8,
  slideBaseSpeedMps: 6.2,
  slideBonusSpeedMps: 5.6,
  jumpVelocityMps: 6.6,
  gravityMps2: 18.5,
  groundAccel: 15.0,
  airAccel: 4.2,
  standEyeM: 1.66,
  crouchEyeM: 1.04,
  slideEyeM: 0.78,
  baseFovDeg: 74,
  slideFovDeg: 82,
  walkStepIntervalSec: 0.43,
  sprintStepIntervalSec: 0.31,
  crouchStepIntervalSec: 0.52,
} as const;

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
  /** Vertical jump elevation above current ground/roof floor in meters (omitted/0 when grounded). */
  elevationM?: number;
  /** Non-default locomotion posture for 3rd-person and multiplayer animation sync. */
  posture?: PlayerPosture;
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
  /** Online human account IDs explicitly addressed in this street message (e.g. nearby @mention or name call). */
  mentionedAccountIds?: string[];
  floor: number;
  x: number;
  y: number;
  content: string;
  createdAt: number;
}

export interface PlayerPresenceEvent {
  accountId: string;
  displayName: string;
  online: boolean;
}

export interface PlayerFollowNoticeEvent {
  followerAccountId: string;
  followerDisplayName: string;
}

export const PLAYER_IDLE_OFFLINE_MS = 5 * 60 * 1000;
export const PLAYER_DISCONNECT_GRACE_MS = 10_000;

/**
 * Extract human account IDs explicitly mentioned in text.
 * Longest displayName matches first and consumes the span so prefix names do not double-match.
 */
export function extractMentionedAccountIds(
  content: string,
  candidates: ReadonlyArray<{ accountId: string; displayName: string }>,
  options?: { requireAt?: boolean; excludeAccountId?: string },
): string[] {
  if (!content) return [];
  const requireAt = options?.requireAt ?? true;
  const excludeId = options?.excludeAccountId;
  const sorted = [...candidates]
    .filter((c) => c.displayName.trim().length > 0 && c.accountId !== excludeId)
    .sort((a, b) => b.displayName.length - a.displayName.length);

  let remaining = content;
  const matched = new Set<string>();

  for (const c of sorted) {
    const token = `@${c.displayName}`;
    if (remaining.includes(token)) {
      matched.add(c.accountId);
      remaining = remaining.split(token).join('\0');
    }
  }
  if (!requireAt) {
    for (const c of sorted) {
      if (matched.has(c.accountId) || c.displayName.length < 2) continue;
      if (remaining.includes(c.displayName)) {
        matched.add(c.accountId);
        remaining = remaining.split(c.displayName).join('\0');
      }
    }
  }
  return Array.from(matched);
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
export const MAX_MOVE_SPEED_PX_S = 520;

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
