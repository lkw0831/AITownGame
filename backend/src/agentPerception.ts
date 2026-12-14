import type { ResidentActionPose } from '@aitown/shared';
import type { Sighting } from './residentVision.js';
import type { ResidentLifeState } from './residentMemory.js';

/** Player-Focus LOD radius (meters): autonomous salience only evaluates residents near online players. */
export const PLAYER_FOCUS_LOD_M = 42;
/** Restrained sighting radius (meters): notice approaching humans within normal street gaze range. */
export const SALIENCE_SIGHTING_RANGE_M = 14;
/** Cooldown per (resident, player) sighting reaction so NPCs react once and stay naturally calm (Q6). */
export const SIGHTING_REACTION_COOLDOWN_MS = 4 * 60_000;
/** Minimum gap between two autonomous idle/salience calls for the same resident. */
export const AUTONOMOUS_RESIDENT_MIN_GAP_MS = 75_000;

/** Sliding-window autonomous LLM budgets (NEVER block human direct talk / mention / DM / <3m facing talk). */
export const AUTONOMOUS_HOURLY_LIMIT_PER_RESIDENT = 6;
export const AUTONOMOUS_GLOBAL_PER_MINUTE_LIMIT = 4;

export interface PerceptionFrame {
  clockText: string;
  areaName: string;
  floor: number;
  activityLabel: string;
  moving: boolean;
  seatSlotId: string | null;
  actionPose: ResidentActionPose;
  lifeState: ResidentLifeState;
  followingPlayerName: string | null;
  pendingCommitmentDesc: string | null;
  sightings: Sighting[];
  speakerVisibility?: {
    visible: boolean;
    reason: string | null;
    distanceM: number;
  };
  auditoryEvents: string[];
  lastActions: string[];
  triggerSummary: string;
}

/**
 * Format a compact, deterministic Chinese Perception Frame (< 360 chars) shared across
 * face-to-face talk, phone chat, nearby loud-speech screening, autonomous salience, and F9 inspector.
 */
export function formatPerceptionFrame(frame: PerceptionFrame): string {
  const selfFlags: string[] = [];
  if (frame.seatSlotId) selfFlags.push('坐着');
  else if (frame.moving) selfFlags.push('走动中');
  else selfFlags.push('站着');
  if (frame.actionPose === 'phone') selfFlags.push('看手机');
  else if (frame.actionPose === 'think') selfFlags.push('在琢磨');
  if (frame.followingPlayerName) selfFlags.push(`跟着${frame.followingPlayerName}`);
  if (frame.pendingCommitmentDesc) selfFlags.push(`有约:${frame.pendingCommitmentDesc}`);

  const lines: string[] = [
    `此刻:${frame.clockText}｜位置:${frame.areaName}(${frame.floor}F)｜状态:${frame.activityLabel}(${selfFlags.join('·')})`,
  ];

  const moodBits: string[] = [];
  if (frame.lifeState.mood !== 'calm') moodBits.push(`心情:${frame.lifeState.mood}`);
  if (frame.lifeState.bodyCondition !== 'healthy') moodBits.push(`身体:${frame.lifeState.bodyCondition}`);
  if (frame.lifeState.obsession) moodBits.push(`挂念:${frame.lifeState.obsession}`);
  if (moodBits.length > 0) {
    lines.push(`身心:${moodBits.join('｜')}`);
  }

  if (frame.sightings.length > 0) {
    const seen = frame.sightings
      .slice(0, 5)
      .map((s) => `${s.name}(${Math.round(s.distanceM)}m${s.bearing}·${s.action}${s.facingMe ? '·面向你' : ''})`)
      .join('、');
    const extra = frame.sightings.length > 5 ? `等${frame.sightings.length}人` : '';
    lines.push(`视线:${seen}${extra}`);
  } else {
    lines.push('视线:周围暂未见熟人');
  }

  if (frame.speakerVisibility) {
    if (!frame.speakerVisibility.visible) {
      lines.push(
        `说话人可见性:没看见对方(${frame.speakerVisibility.reason ?? '遮挡/背对'}，距离约${Math.round(frame.speakerVisibility.distanceM)}m)`,
      );
    } else {
      lines.push(`说话人可见性:清晰可见(约${Math.round(frame.speakerVisibility.distanceM)}m)`);
    }
  }

  if (frame.auditoryEvents.length > 0) {
    lines.push(`听见:${frame.auditoryEvents.slice(-2).join('；')}`);
  }
  if (frame.lastActions.length > 0) {
    lines.push(`刚做过:${frame.lastActions.slice(-3).join(' → ')}`);
  }
  if (frame.triggerSummary) {
    lines.push(`触发:${frame.triggerSummary}`);
  }
  return lines.join('\n');
}

/**
 * Sliding-window autonomous budget gate + restrained per-(resident, player) sighting cooldown.
 * Human direct interaction ALWAYS bypasses this gate and never consumes autonomous budget.
 */
export class SalienceBudgetGate {
  private residentHourly = new Map<string, number[]>();
  private globalPerMinute: number[] = [];
  private residentLastAutoAt = new Map<string, number>();
  private sightingCooldowns = new Map<string, number>();

  private prune(now: number): void {
    const minCutoff = now - 60_000;
    while (this.globalPerMinute.length > 0 && this.globalPerMinute[0] < minCutoff) {
      this.globalPerMinute.shift();
    }
    const hourCutoff = now - 3_600_000;
    for (const [id, stamps] of this.residentHourly) {
      while (stamps.length > 0 && stamps[0] < hourCutoff) stamps.shift();
      if (stamps.length === 0) this.residentHourly.delete(id);
    }
  }

  canSpendAutonomous(residentId: string, now = Date.now(), ignoreMinGap = false): boolean {
    this.prune(now);
    if (this.globalPerMinute.length >= AUTONOMOUS_GLOBAL_PER_MINUTE_LIMIT) return false;
    const perRes = this.residentHourly.get(residentId)?.length ?? 0;
    if (perRes >= AUTONOMOUS_HOURLY_LIMIT_PER_RESIDENT) return false;
    if (!ignoreMinGap) {
      const lastAt = this.residentLastAutoAt.get(residentId) ?? 0;
      if (now - lastAt < AUTONOMOUS_RESIDENT_MIN_GAP_MS) return false;
    }
    return true;
  }

  recordAutonomous(residentId: string, now = Date.now()): void {
    this.prune(now);
    this.globalPerMinute.push(now);
    const list = this.residentHourly.get(residentId) ?? [];
    list.push(now);
    this.residentHourly.set(residentId, list);
    this.residentLastAutoAt.set(residentId, now);
  }

  canReactToPlayerSighting(residentId: string, accountId: string, now = Date.now()): boolean {
    const key = `${residentId}::${accountId}`;
    const last = this.sightingCooldowns.get(key) ?? 0;
    return now - last >= SIGHTING_REACTION_COOLDOWN_MS;
  }

  markPlayerSightingReacted(residentId: string, accountId: string, now = Date.now()): void {
    this.sightingCooldowns.set(`${residentId}::${accountId}`, now);
  }

  getBudgetSnapshot(residentId: string, now = Date.now()): {
    autonomousHourCalls: number;
    autonomousHourLimit: number;
    globalAutonomousMinuteCalls: number;
    globalAutonomousMinuteLimit: number;
  } {
    this.prune(now);
    return {
      autonomousHourCalls: this.residentHourly.get(residentId)?.length ?? 0,
      autonomousHourLimit: AUTONOMOUS_HOURLY_LIMIT_PER_RESIDENT,
      globalAutonomousMinuteCalls: this.globalPerMinute.length,
      globalAutonomousMinuteLimit: AUTONOMOUS_GLOBAL_PER_MINUTE_LIMIT,
    };
  }
}

export function isWithinPlayerFocusLod(
  resident: { x: number; y: number; floor: number },
  playerPositions: Array<{ x: number; y: number; floor: number; online: boolean }>,
  pxPerMeter: number,
  lodMeters = PLAYER_FOCUS_LOD_M,
): boolean {
  const maxDistPx = lodMeters * pxPerMeter;
  for (const p of playerPositions) {
    if (!p.online || p.floor !== resident.floor) continue;
    if (Math.hypot(p.x - resident.x, p.y - resident.y) <= maxDistPx) {
      return true;
    }
  }
  return false;
}
