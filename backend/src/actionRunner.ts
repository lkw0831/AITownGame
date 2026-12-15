/**
 * Single-slot ActionRunner priority model and tracked-walk state (ADR 0019).
 *
 * Priority order (strictly enforced):
 * human_interaction (6) > delivery (5) > follow (4) > commitment_or_phone (3) > autonomous (2) > stroll (1)
 */
export type ActionSlotKind =
  | 'human_interaction'
  | 'delivery'
  | 'follow'
  | 'commitment_or_phone'
  | 'autonomous'
  | 'stroll';

export const ACTION_SLOT_PRIORITY: Record<ActionSlotKind, number> = {
  human_interaction: 6,
  delivery: 5,
  follow: 4,
  commitment_or_phone: 3,
  autonomous: 2,
  stroll: 1,
};

/** Moving-target chase stop-loss distance (Q9): if player moves > 20m away, abort chase & cancel un-spoken speech. */
export const WALK_CHASE_STOP_LOSS_M = 20;
/** Max distance allowed for embodied `walk_and_observe` ReAct tool (Q8). */
export const WALK_AND_OBSERVE_MAX_M = 40;
/** Repath cadence for moving player target during `walkTo(player)` / `walk_and_observe(player)`. */
export const WALK_CHASE_REPATH_INTERVAL_MS = 1_200;
/** Gesture visual pulse duration before clearing transient gesture field. */
export const GESTURE_DURATION_MS = 1_600;
/** Minimum human-reflex turn/pause gap before face-to-face speech fires (only pads if LLM < 600ms). */
export const REFLEX_MIN_SPEECH_GAP_MS = 600;
/** Hard wall-clock cap for one ReAct Episode (search + walk_and_observe + perform_turn). */
export const REACT_EPISODE_TIMEOUT_MS = 45_000;
/** Max LLM tool steps inside one ReAct Episode. */
export const REACT_MAX_STEPS = 3;

export function canPreemptSlot(
  current: ActionSlotKind | null,
  incoming: ActionSlotKind,
): boolean {
  if (!current) return true;
  return ACTION_SLOT_PRIORITY[incoming] >= ACTION_SLOT_PRIORITY[current];
}

export interface WalkArrivalOutcome {
  arrived: boolean;
  reason: string;
}

export interface TrackedWalkState {
  kind: 'player' | 'landmark' | 'resident' | 'point';
  targetId?: string;
  targetName: string;
  floor: number;
  destX: number;
  destY: number;
  lastRepathAt: number;
  /** True when the walk was issued by `walk_and_observe` or pre-speech approach. */
  awaitingPromise: boolean;
  /** Distance (m) beyond which a player chase aborts; 0 disables stop-loss for promised meetups. */
  stopLossM?: number;
  resolve?: (outcome: WalkArrivalOutcome) => void;
}
