/** Constants, runtime types and pure helpers shared by ResidentEngine and its domain modules. */
import {
  DIORAMA_PX_PER_METER,
  type ChatChannel,
  type DeliveryOrder,
  type DeliveryReceivedPayload,
  type DioramaCollider,
  type FamiliarityLabel,
  type InteractionSlot,
  type PhoneMessage,
  type PhoneTypingEvent,
  type Point,
  type ResidentActionPose,
  type ResidentGestureState,
  type ResidentProfile,
  type RomanceLabel,
  type RouteStep,
  type StreetFeedItem,
  type TownClockState,
  type TownMap,
  type TrafficSignalStates,
} from '@aitown/shared';
import type { TownDatabase } from '../db.js';
import type { LlmConfig } from '../llmClient.js';
import type { ActionSlotKind, TrackedWalkState } from '../actionRunner.js';
import type { Sighting } from '../residentVision.js';
import { ResidentMemoryStore } from '../residentMemory.js';
import type { UrlReaderFn } from '../urlReader.js';
import type { WebSearchFn } from '../webSearch.js';

export const PROACTIVE_GROUP_MIN_INTERVAL_MS = 3 * 60_000;
export const PROACTIVE_GROUP_MAX_INTERVAL_MS = 5 * 60_000;
export const PROACTIVE_GROUP_QUIET_MS = 2 * 60_000;
export const PROACTIVE_MENTION_PLAYER_PROB = 0.25;
export const BUBBLE_PAUSE_MIN_MS = 800;
export const BUBBLE_PAUSE_MAX_MS = 2200;

export interface PendingCommitment {
  kind: 'landmark' | 'player' | 'nearby_move';
  landmarkId: string | null;
  landmarkName: string;
  targetAccountId?: string;
  fallbackPoint?: { x: number; y: number; floor: number };
  activityLabel: string;
  departAtMs: number;
  stayMinutes: number;
  partnerName: string;
  urgent?: boolean;
}

export interface ResidentRuntime {
  profile: ResidentProfile;
  memory: ResidentMemoryStore;
  x: number;
  y: number;
  floor: number;
  yawRad: number;
  moving: boolean;
  seatSlotId: string | null;
  activityLabel: string;
  areaName: string;
  currentLandmarkId: string;
  summonedOutdoorsUntilMs: number;
  currentScheduleKey: string;
  route: RouteStep[];
  waypoints: Point[];
  pendingSlotId: string | null;
  pendingCommitment: PendingCommitment | null;
  /** Real-time timestamp until which a human-promised outing must not be hijacked by LifeDirector. */
  commitmentUntilMs: number;
  /** True when jogging to a promised destination > 100m away; cleared on arrival. */
  hurrying: boolean;
  thinking: boolean;
  actionPose: ResidentActionPose;
  /** Transient gesture trigger mirrored to 3D frontend; auto-clears after GESTURE_DURATION_MS. */
  gesture: ResidentGestureState | null;
  gestureSeq: number;
  gestureUntilMs: number;
  /** Single-slot ActionRunner priority owner (ADR 0019). */
  actionSlot: ActionSlotKind | null;
  /** Active tracked walk (used by `walk_and_observe` & moving-target stop-loss). */
  activeWalk: TrackedWalkState | null;
  /** Last executed / aborted physical actions fed back into the next Perception Frame. */
  lastActions: string[];
  /** Recent overheard / auditory lines kept briefly for Perception Frame context. */
  recentAuditory: Array<{ text: string; at: number }>;
  /** Active human ReAct turn cancellation & follow-up burst merge state (Q2). */
  activeTurnAbort: AbortController | null;
  activeTurnSeq: number;
  pendingHumanUtterances: Array<{ accountId: string; displayName: string; text: string; at: number }>;
  lifeSummaryRefreshing: boolean;
  vehicle: 'delivery_scooter' | null;
  talkingToName: string | null;
  talkingUntil: number;
  lastSpokeAt: number;
  recentTurns: Array<{ speaker: string; text: string }>;
  /** 目的地区域：到达后在这个范围内踱步，而不是钉死在一个坐标上 */
  zone: { x: number; y: number; floor: number; radiusPx: number } | null;
  /** 已规划的目的地落点（用于其它街坊避让，防止几个人叠在一起） */
  destX: number;
  destY: number;
  nextStrollAt: number;
  /** 主动打招呼冷却：accountId -> 上次问候时间戳 */
  greetedAt: Record<string, number>;
  /** 正在跟随的真人账号（明确喊停或真人离线前一直跟） */
  followAccountId: string | null;
  /** 1Hz 视野扫描结果：此刻看得见的人，按距离从近到远（ADR 0018） */
  sightings: Sighting[];
}

export interface RomanceChangeEvent {
  kind: 'stage' | 'confession' | 'jealous' | 'soothed';
  residentName: string;
  detail: string;
}

export interface ResidentEngineHooks {
  findFreeSlot: (prefixOrLandmarkId: string, floor: number, refX: number, refY: number) => InteractionSlot | null;
  acquireSlot: (slotId: string, occupantId: string) => InteractionSlot | null;
  releaseSlot: (slotId: string, occupantId: string) => void;
  onResidentsDirty: () => void;
  onClockTick: (clock: TownClockState) => void;
  onResidentSpeak: (payload: {
    residentId: string;
    displayName: string;
    channel: ChatChannel;
    floor: number;
    x: number;
    y: number;
    content: string;
    targetAccountId?: string;
    targetName?: string;
  }) => void;
  onPhoneMessage?: (msg: PhoneMessage, targetAccountIds: string[] | null) => void;
  onPhoneTyping?: (evt: PhoneTypingEvent, targetAccountIds: string[] | null) => void;
  onStreetFeed?: (item: StreetFeedItem) => void;
  onFamiliarityChange?: (accountId: string, residentId: string, familiarity: FamiliarityLabel) => void;
  onRomanceChange?: (
    accountId: string,
    residentId: string,
    romance: RomanceLabel | null,
    event?: RomanceChangeEvent,
  ) => void;
  getPlayerPosition?: (
    accountId: string,
  ) => {
    x: number;
    y: number;
    floor: number;
    online: boolean;
    seatSlotId?: string | null;
    yawRad?: number;
  } | null;
  onDeliveryUpdate?: (order: DeliveryOrder) => void;
  onDeliveryReceived?: (accountId: string, payload: DeliveryReceivedPayload) => void;
  getTrafficContext?: () => {
    sig: TrafficSignalStates;
    vehicleBoxes: readonly DioramaCollider[];
  };
}

export interface ResidentEngineOptions {
  dataDir: string;
  db: TownDatabase;
  initialMap: TownMap;
  hooks: ResidentEngineHooks;
  llmConfig?: LlmConfig;
  webSearch?: WebSearchFn;
  urlReader?: UrlReaderFn;
  phoneTypingDelayMs?: number;
  coSeatTickMs?: number;
  disableTimers?: boolean;
}

export const PAIR_COOLDOWN_MS = 8 * 60 * 1000;
export const HURRY_DISTANCE_PX = 100 * DIORAMA_PX_PER_METER;
/** 街坊主动打招呼：看得见玩家（8m 内、玩家面朝自己）才触发，同一对人 10 分钟内不重复 */
export const GREET_COOLDOWN_MS = 10 * 60 * 1000;
/** 真人明确要求跟随 / 明确喊停（关键词兜底，LLM 不可用时也生效） */
export const FOLLOW_RE = /跟着我|跟我走|跟我来|跟在我|跟上我|跟我逛|陪我走|陪我逛|跟着你走|跟紧我/;
export const STOP_FOLLOW_RE = /不用跟|别跟|不要跟|不用再跟|别跟着|你可以走了|不用跟着|各走各的|自己逛/;

export function pickGreetingLine(age: number, playerName: string, areaName: string): string {
  const sichuan = [
    `哎，${playerName}哇，搁这儿碰到你咯！`,
    `${playerName}，吃了没得？过来耍会儿嘛！`,
    `哟，${playerName}，今天吹啥子风把你吹来${areaName}咯？`,
  ];
  const mandarin = [
    `嗨，${playerName}，这么巧！`,
    `${playerName}，你也来${areaName}啦？`,
    `好久不见，${playerName}！`,
  ];
  const pool = age >= 50 ? sichuan : mandarin;
  return pool[Math.floor(Math.random() * pool.length)];
}
export const CO_SEAT_RADIUS_PX = 260;
export const EYEWITNESS_RADIUS_PX = 420;
export const CO_SEAT_DEFAULT_MS = 2 * 60 * 1000;
export const PROACTIVE_ROMANCE_DM_MIN_MS = 12 * 60 * 1000;
export const PROACTIVE_ROMANCE_DM_MAX_MS = 18 * 60 * 1000;
export const PROACTIVE_ROMANCE_PAIR_COOLDOWN_MS = 4 * 3600_000;
export const JEALOUSY_RETRIGGER_COOLDOWN_MS = 2 * 3600_000;
export const GOSSIP_WITNESS_IDS = new Set([
  'res_zhang_niangniang',
  'res_zhao_jie',
  'res_wang_laoban',
  'res_liu_daye',
]);
/** ≥2 distinct humans chatting within this window counts as "多真人连聊". */
export const MULTI_HUMAN_WINDOW_MS = 60_000;
/** During a multi-human burst, NPCs stay quiet unless they spoke this recently. */
export const MULTI_HUMAN_NPC_COOLDOWN_MS = 45_000;
export const MULTI_HUMAN_NPC_SPEAK_CHANCE = 0.2;

export interface PendingPhoneTrigger {
  accountId: string;
  displayName: string;
  content: string;
}

export interface ActiveDeliveryTask {
  orderId: string;
  phase: 'picking_up' | 'waiting_pickup' | 'delivering' | 'waiting_dropoff';
  phaseStartedAt: number;
  lastRepathAt: number;
  targetX: number;
  targetY: number;
  targetFloor: number;
  waitUntil: number;
}
