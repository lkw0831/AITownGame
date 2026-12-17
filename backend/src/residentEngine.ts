import crypto from 'node:crypto';
import path from 'node:path';
import {
  ADULT_WALK_SPEED_MPS,
  CHAT_NEARBY_RADIUS_PX,
  CHAT_WHISPER_RADIUS_PX,
  DEFAULT_RESIDENTS,
  DELIVERY_ARRIVE_RADIUS_PX,
  DELIVERY_DROPOFF_WAIT_MS,
  DELIVERY_NOTE_MAX_LEN,
  DELIVERY_PICKUP_WAIT_MS,
  DELIVERY_REPATH_DRIFT_PX,
  DELIVERY_REPATH_INTERVAL_MS,
  DELIVERY_TIMEOUT_MS,
  DIORAMA_INDOORS_LANDMARK_IDS,
  DIORAMA_PX_PER_METER,
  ELDER_WALK_SPEED_MPS,
  IDLE_DORMANCY_MS,
  MAX_ACTIVE_ORDERS_PER_ACCOUNT,
  MAX_GLOBAL_ACTIVE_ORDERS,
  MAX_MENTION_RESPONDERS,
  MultiFloorNavigator,
  PUBLIC_GROUP_ID,
  RESIDENT_ELDER_HURRY_SPEED_MPS,
  RESIDENT_HURRY_RUN_SPEED_MPS,
  RIDER_RESIDENT_ID,
  RIDER_SCOOTER_SPEED_SCALE,
  extractFirstHttpUrl,
  findBuildingFloorAtPoint,
  formatTownClock,
  getActiveScheduleBlock,
  getArcadeVenue,
  getArcadeVenueMapPos,
  getDeliveryMenuItem,
  getSystemTownClock,
  hasResidentPhone,
  isRomanceEligible,
  mapToGlbMeters,
  resolveResidentLandmark,
  type ArcadeVenueId,
  type ChatChannel,
  type DeliveryMenuItem,
  type DeliveryOrder,
  type DeliveryReceivedPayload,
  type DeliveryRecipientKind,
  type FamiliarityLabel,
  type InteractionSlot,
  type Landmark,
  type PhoneMessage,
  type PhoneThread,
  type PhoneTypingEvent,
  type Point,
  type ResidentActionPose,
  type ResidentGestureKind,
  type ResidentGestureState,
  type ResidentProfile,
  type ResidentSnapshot,
  type RomanceLabel,
  type RouteStep,
  type StreetFeedItem,
  type TownClockState,
  type TownMap,
} from '@aitown/shared';
import type { TownDatabase } from './db.js';
import {
  TownLifeDirector,
  buildResolvedFeedPost,
  buildSecondhandGossip,
  type DirectorAction,
  type DirectorFeedPost,
} from './lifeDirector.js';
import {
  ResidentLlmClient,
  extractSpeechDelayMinutes,
  isAbortError,
  type ChatTurnMessage,
  type DialogueDecision,
  type LlmConfig,
  type ResidentMicroAction,
  type RomancePromptContext,
} from './llmClient.js';
import {
  PLAYER_FOCUS_LOD_M,
  SALIENCE_SIGHTING_RANGE_M,
  SalienceBudgetGate,
  formatPerceptionFrame,
  isWithinPlayerFocusLod,
  type PerceptionFrame,
} from './agentPerception.js';
import {
  GESTURE_DURATION_MS,
  REACT_EPISODE_TIMEOUT_MS,
  REACT_MAX_STEPS,
  REFLEX_MIN_SPEECH_GAP_MS,
  WALK_AND_OBSERVE_MAX_M,
  WALK_CHASE_REPATH_INTERVAL_MS,
  WALK_CHASE_STOP_LOSS_M,
  canPreemptSlot,
  type ActionSlotKind,
  type TrackedWalkState,
  type WalkArrivalOutcome,
} from './actionRunner.js';
import { pickProactiveTopicSeed } from './proactiveTopics.js';
import {
  VISION_GREET_RANGE_M,
  VISION_MAX_PEOPLE,
  VISION_SCAN_INTERVAL_MS,
  isSightBlocked,
  scanSightings,
  whyCannotSee,
  type HiddenReason,
  type MeterPoint,
  type SightObserver,
  type SightTarget,
  type Sighting,
  type VisionAction,
} from './residentVision.js';
import {
  ResidentMemoryStore,
  deriveMoodCue,
  mentionsBeyondRetention,
  type ResidentLifeState,
} from './residentMemory.js';
import { fetchUrlForResident, type UrlReadResult, type UrlReaderFn } from './urlReader.js';
import { searchWebLive, type WebSearchFn } from './webSearch.js';

const PROACTIVE_GROUP_MIN_INTERVAL_MS = 3 * 60_000;
const PROACTIVE_GROUP_MAX_INTERVAL_MS = 5 * 60_000;
const PROACTIVE_GROUP_QUIET_MS = 2 * 60_000;
const PROACTIVE_MENTION_PLAYER_PROB = 0.25;
const BUBBLE_PAUSE_MIN_MS = 800;
const BUBBLE_PAUSE_MAX_MS = 2200;

interface PendingCommitment {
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

interface ResidentRuntime {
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

interface RomanceChangeEvent {
  kind: 'stage' | 'confession' | 'jealous' | 'soothed';
  residentName: string;
  detail: string;
}

interface ResidentEngineHooks {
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
}

interface ResidentEngineOptions {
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

const PAIR_COOLDOWN_MS = 8 * 60 * 1000;
const HURRY_DISTANCE_PX = 100 * DIORAMA_PX_PER_METER;
/** 街坊主动打招呼：看得见玩家（8m 内、玩家面朝自己）才触发，同一对人 10 分钟内不重复 */
const GREET_COOLDOWN_MS = 10 * 60 * 1000;
/** 真人明确要求跟随 / 明确喊停（关键词兜底，LLM 不可用时也生效） */
const FOLLOW_RE = /跟着我|跟我走|跟我来|跟在我|跟上我|跟我逛|陪我走|陪我逛|跟着你走|跟紧我/;
const STOP_FOLLOW_RE = /不用跟|别跟|不要跟|不用再跟|别跟着|你可以走了|不用跟着|各走各的|自己逛/;

function pickGreetingLine(age: number, playerName: string, areaName: string): string {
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
const CO_SEAT_RADIUS_PX = 260;
const EYEWITNESS_RADIUS_PX = 420;
const CO_SEAT_DEFAULT_MS = 2 * 60 * 1000;
const PROACTIVE_ROMANCE_DM_MIN_MS = 12 * 60 * 1000;
const PROACTIVE_ROMANCE_DM_MAX_MS = 18 * 60 * 1000;
const PROACTIVE_ROMANCE_PAIR_COOLDOWN_MS = 4 * 3600_000;
const JEALOUSY_RETRIGGER_COOLDOWN_MS = 2 * 3600_000;
const GOSSIP_WITNESS_IDS = new Set([
  'res_zhang_niangniang',
  'res_zhao_jie',
  'res_wang_laoban',
  'res_liu_daye',
]);
/** ≥2 distinct humans chatting within this window counts as "多真人连聊". */
const MULTI_HUMAN_WINDOW_MS = 60_000;
/** During a multi-human burst, NPCs stay quiet unless they spoke this recently. */
const MULTI_HUMAN_NPC_COOLDOWN_MS = 45_000;
const MULTI_HUMAN_NPC_SPEAK_CHANCE = 0.2;

interface PendingPhoneTrigger {
  accountId: string;
  displayName: string;
  content: string;
}

interface ActiveDeliveryTask {
  orderId: string;
  phase: 'picking_up' | 'waiting_pickup' | 'delivering' | 'waiting_dropoff';
  phaseStartedAt: number;
  lastRepathAt: number;
  targetX: number;
  targetY: number;
  targetFloor: number;
  waitUntil: number;
}

export class ResidentEngine {
  private db: TownDatabase;
  private map: TownMap;
  private mapLookupsFor: TownMap | null = null;
  private mapLookups: {
    lmById: Map<string, TownMap['landmarks'][number]>;
    bldgById: Map<string, TownMap['buildings'][number]>;
  } = { lmById: new Map(), bldgById: new Map() };
  private navigator: MultiFloorNavigator;
  private hooks: ResidentEngineHooks;
  private llm: ResidentLlmClient;
  private webSearch: WebSearchFn;
  private urlReader: UrlReaderFn;
  private phoneTypingDelayMs: number;
  private coSeatTickMs: number;
  private director: TownLifeDirector;
  private activePhoneThreads = new Set<string>();
  private pendingPhoneTriggers = new Map<string, PendingPhoneTrigger>();
  private lastArcadeHighlightBroadcastAt = 0;
  private residents = new Map<string, ResidentRuntime>();
  private residentOrder: string[] = [];

  private day: number;
  private minuteOfDay: number;
  private onlineHumanCount = 0;
  private onlinePlayers: Array<{ accountId: string; displayName: string }> = [];
  private lastHumanActivityAt = Date.now();
  private lastTickAt = Date.now();
  private lastClockEmitAt = 0;
  private lastScheduleCheckAt = 0;
  private lastGreetCheckAt = 0;
  private lastFollowCheckAt = 0;
  private lastSalienceScanAt = 0;
  private lastSocialScanAt = 0;
  private lastCoSeatScanAt = 0;
  private nextProactiveTopicAt = 0;
  private nextProactiveRomanceDmAt = 0;
  private recentProactiveSeedIds: string[] = [];
  private coSeatAccumMs = new Map<string, number>();
  private coSeatDailyCount = new Map<string, { day: number; count: number }>();
  private proactiveRomanceDmAt = new Map<string, number>();
  private jealousyTriggeredAt = new Map<string, number>();
  private recentRomanceDeliveries = new Map<
    string,
    Array<{ residentId: string; residentName: string; itemName: string; at: number }>
  >();
  private salienceCursor = 0;
  private salienceGate = new SalienceBudgetGate();
  private pairCooldowns = new Map<string, number>();
  private activeDelivery: ActiveDeliveryTask | null = null;

  /** 楼体轮廓（米空间），视线遮挡只算楼体（ADR 0018） */
  private visionBlockers: MeterPoint[][] = [];
  private lastVisionScanAt = 0;
  /** 真人上一拍的位置，用于推断走/跑（玩家状态里没有移动标记） */
  private playerMoveSamples = new Map<string, { u: number; w: number; at: number }>();

  private simTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(options: ResidentEngineOptions) {
    this.db = options.db;
    this.map = options.initialMap;
    this.navigator = new MultiFloorNavigator(options.initialMap);
    this.rebuildVisionBlockers();
    this.hooks = options.hooks;
    this.llm = new ResidentLlmClient(options.llmConfig);
    this.llm.setTownMapProvider(() => this.map);
    this.webSearch = options.webSearch ?? searchWebLive;
    this.urlReader = options.urlReader ?? fetchUrlForResident;
    this.phoneTypingDelayMs = options.phoneTypingDelayMs ?? 1500;
    this.coSeatTickMs = options.coSeatTickMs ?? CO_SEAT_DEFAULT_MS;
    this.director = new TownLifeDirector(options.db);

    const initClock = getSystemTownClock();
    this.day = initClock.day;
    this.minuteOfDay = initClock.minuteOfDay;

    const residentsDir = path.join(options.dataDir, 'residents');
    for (const profile of DEFAULT_RESIDENTS) {
      const store = new ResidentMemoryStore(residentsDir, profile.id, profile.ageGroup);
      store.pruneExpired();

      const activeBlock = getActiveScheduleBlock(profile, this.minuteOfDay);
      const lm =
        this.map.landmarks.find((l) => l.id === activeBlock.landmarkId) ??
        this.map.landmarks.find((l) => l.id === profile.homeLandmarkId) ??
        this.map.landmarks[0];

      // Slight deterministic jitter around landmark so multiple residents at same area don't stack
      const idx = this.residentOrder.length;
      const offsetX = ((idx % 3) - 1) * 24;
      const offsetY = (Math.floor(idx / 3) - 1) * 18;

      const runtime: ResidentRuntime = {
        profile,
        memory: store,
        x: Math.round((lm?.x ?? 1998) + offsetX),
        y: Math.round((lm?.y ?? 1649) + offsetY),
        floor: lm?.floor ?? 1,
        yawRad: 0,
        moving: false,
        seatSlotId: null,
        activityLabel: activeBlock.activityLabel,
        areaName: lm?.name ?? '口袋公园广场',
        currentLandmarkId: activeBlock.landmarkId,
        summonedOutdoorsUntilMs: 0,
        currentScheduleKey: `${activeBlock.startHour}_${activeBlock.landmarkId}`,
        route: [],
        waypoints: [],
        pendingSlotId: null,
        pendingCommitment: null,
        commitmentUntilMs: 0,
        hurrying: false,
        thinking: false,
        actionPose: null,
        gesture: null,
        gestureSeq: 0,
        gestureUntilMs: 0,
        actionSlot: null,
        activeWalk: null,
        lastActions: [],
        recentAuditory: [],
        activeTurnAbort: null,
        activeTurnSeq: 0,
        pendingHumanUtterances: [],
        lifeSummaryRefreshing: false,
        vehicle: null,
        talkingToName: null,
        talkingUntil: 0,
        lastSpokeAt: 0,
        recentTurns: [],
        zone: null,
        destX: Math.round((lm?.x ?? 1998) + offsetX),
        destY: Math.round((lm?.y ?? 1649) + offsetY),
        nextStrollAt: 0,
        greetedAt: {},
        followAccountId: null,
        sightings: [],
      };

      // Try claiming a matching free seat slot immediately on spawn
      const spawnSlot = this.hooks.findFreeSlot(
        activeBlock.preferSlotPrefix ?? activeBlock.landmarkId,
        runtime.floor,
        runtime.x,
        runtime.y,
      );
      if (spawnSlot && Math.hypot(spawnSlot.x - runtime.x, spawnSlot.y - runtime.y) <= 220) {
        const acquired = this.hooks.acquireSlot(spawnSlot.id, profile.id);
        if (acquired) {
          runtime.seatSlotId = acquired.id;
          runtime.x = acquired.x;
          runtime.y = acquired.y;
          runtime.yawRad = acquired.yawRad;
        }
      }

      this.residents.set(profile.id, runtime);
      this.residentOrder.push(profile.id);
    }

    if (this.db.getRecentStreetFeed(1).length === 0) {
      this.db.addStreetFeedItem({
        id: 'feed_seed_police_tip',
        category: 'police_tip',
        authorId: 'res_zhou_pianjing',
        authorName: '周片警',
        content: '【社区派出所便民提醒】近期冒充亲戚借钱、高息保健品理财骗局抬头，各位大爷嬢嬢转账前一定先核实，有事随时到农商行旁社区派出所找我！',
        landmarkId: 'lm_bulletin_board',
        landmarkName: '社区失信通报栏',
        residentIds: ['res_zhou_pianjing'],
        createdAt: Date.now(),
        clockText: formatTownClock(initClock),
      });
    }

    if (!options.disableTimers) {
      this.simTimer = setInterval(() => this.step(Date.now()), 50);
    }
  }

  setOnlineHumanCount(count: number, now = Date.now()): void {
    const prev = this.onlineHumanCount;
    this.onlineHumanCount = Math.max(0, count);
    if (count > 0 && prev === 0) {
      this.lastHumanActivityAt = now;
      this.lastTickAt = now;
    }
    this.hooks.onClockTick(this.getClockState(now));
  }

  setOnlinePlayers(players: Array<{ accountId: string; displayName: string }>, now = Date.now()): void {
    this.onlinePlayers = players.map((p) => ({
      accountId: p.accountId,
      displayName: p.displayName,
    }));
    this.setOnlineHumanCount(players.length, now);
  }

  markHumanActivity(now = Date.now()): void {
    const wasDormant = this.isDormant(now);
    this.lastHumanActivityAt = now;
    if (wasDormant) {
      this.hooks.onClockTick(this.getClockState(now));
    }
  }

  isDormant(now = Date.now()): boolean {
    if (this.onlineHumanCount <= 0) return true;
    return now - this.lastHumanActivityAt > IDLE_DORMANCY_MS;
  }

  getLlmClient(): ResidentLlmClient {
    return this.llm;
  }

  private publishFeedPost(post: DirectorFeedPost): void {
    const now = Date.now();
    const lm = post.landmarkId
      ? this.map.landmarks.find((l) => l.id === post.landmarkId) ?? null
      : null;
    const item: StreetFeedItem = {
      id: `feed_${crypto.randomBytes(6).toString('hex')}`,
      category: post.category,
      authorId: post.authorId,
      authorName: post.authorName,
      content: post.content,
      landmarkId: post.landmarkId,
      landmarkName: lm?.name ?? null,
      residentIds: post.residentIds,
      createdAt: now,
      clockText: formatTownClock(this.getClockState(now)),
    };
    this.db.addStreetFeedItem(item);
    this.hooks.onStreetFeed?.(item);

    // Push into server-wide official group "幸福巷一家亲" (0 LLM tokens!)
    const pubMsg = this.db.savePhoneMessage({
      threadId: PUBLIC_GROUP_ID,
      senderKind: 'resident',
      senderId: post.authorId,
      senderName: post.authorName,
      content: post.content,
      landmarkId: post.landmarkId,
      createdAt: now,
    });
    this.hooks.onPhoneMessage?.(pubMsg, null);

    // Q8: Also drop a 0-token private venting line in any player's custom group containing this resident
    if (post.privateVent) {
      const vent = post.privateVent;
      const groups = this.db.listCustomGroupsContainingResident(vent.residentId);
      for (const grp of groups) {
        const ventMsg = this.db.savePhoneMessage({
          threadId: grp.id,
          senderKind: 'resident',
          senderId: vent.residentId,
          senderName: vent.residentName,
          content: vent.content,
          landmarkId: post.landmarkId,
          createdAt: now + 5,
        });
        this.hooks.onPhoneMessage?.(ventMsg, grp.playerMemberIds);
      }
    }
  }

  private applyDirectorActions(actions: DirectorAction[], nowMs = Date.now()): void {
    for (const act of actions) {
      if (act.npcDeliveryOrder) {
        try {
          this.placeDeliveryOrder({
            orderedByKind: 'resident',
            orderedById: act.npcDeliveryOrder.residentId,
            itemId: act.npcDeliveryOrder.itemId,
            recipientKind: 'resident',
            recipientId: act.npcDeliveryOrder.residentId,
            note: act.npcDeliveryOrder.note,
          });
        } catch {
          // Ignore if queue filled up concurrently
        }
        if (!act.overrideLandmarkId) continue;
      }
      if (act.feedPost) {
        this.publishFeedPost(act.feedPost);
      }
      const r = this.residents.get(act.residentId);
      if (!r || r.thinking || r.talkingToName) continue;
      if (r.pendingCommitment || nowMs < r.commitmentUntilMs) continue;
      if (r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery) continue;
      r.currentScheduleKey = `override_${act.overrideLandmarkId}_${act.overrideActivity}`;
      this.planResidentDestination(r, act.overrideLandmarkId, act.overrideActivity);
    }
    if (actions.length > 0) {
      this.hooks.onResidentsDirty();
    }
  }

  getClockState(now = Date.now()): TownClockState {
    return getSystemTownClock(now, this.isDormant(now));
  }

  reloadMap(nextMap: TownMap): void {
    this.map = nextMap;
    this.navigator.rebuildAll(nextMap);
    this.rebuildVisionBlockers();
  }

  /** 把楼体 footprint 换算到米空间，作为视线遮挡物（只算楼体） */
  private rebuildVisionBlockers(): void {
    this.visionBlockers = this.map.buildings
      .filter((b) => (b.basePolygon?.length ?? 0) >= 3)
      .map((b) => b.basePolygon!.map((p) => this.toMeters(p.x, p.y)));
  }

  private describeResidentAction(r: ResidentRuntime): VisionAction {
    if (r.talkingToName) return '正在跟人说话';
    if (r.actionPose === 'phone') return '打电话';
    if (r.actionPose === 'think') return '托腮思考';
    if (r.seatSlotId) return '坐着';
    if (r.moving) return r.hurrying ? '奔跑' : '走路';
    return '站着';
  }

  /** 真人没有移动标记，用两次 1Hz 扫描之间的位移推断走/跑（只在扫描时更新采样） */
  private describePlayerAction(
    accountId: string,
    pos: { u: number; w: number; seatSlotId?: string | null },
    now: number,
    updateSample: boolean,
  ): VisionAction {
    const prev = this.playerMoveSamples.get(accountId);
    if (updateSample) this.playerMoveSamples.set(accountId, { u: pos.u, w: pos.w, at: now });
    if (pos.seatSlotId) return '坐着';
    if (!prev) return '站着';
    const dt = (now - prev.at) / 1000;
    if (dt <= 0 || dt > 3) return '站着';
    const speed = Math.hypot(pos.u - prev.u, pos.w - prev.w) / dt;
    if (speed > 2.6) return '奔跑';
    if (speed > 0.4) return '走路';
    return '站着';
  }

  private sightObserver(r: ResidentRuntime): SightObserver {
    const at = this.toMeters(r.x, r.y);
    return {
      u: at.u,
      w: at.w,
      floor: r.floor,
      yawRad: r.yawRad,
      distracted: r.actionPose === 'phone' || r.actionPose === 'think',
    };
  }

  /** 视野里的候选对象：同楼层、在户外的其它街坊与在线真人 */
  private collectSightTargets(r: ResidentRuntime, now: number, updateSamples: boolean): SightTarget[] {
    const targets: SightTarget[] = [];
    for (const other of this.residents.values()) {
      if (other === r || other.floor !== r.floor) continue;
      if (this.isHiddenIndoors(other, now)) continue;
      const at = this.toMeters(other.x, other.y);
      targets.push({
        id: other.profile.id,
        name: other.profile.nickname,
        kind: 'resident',
        u: at.u,
        w: at.w,
        floor: other.floor,
        yawRad: other.yawRad,
        action: this.describeResidentAction(other),
      });
    }
    if (this.hooks.getPlayerPosition) {
      for (const p of this.onlinePlayers) {
        const pos = this.hooks.getPlayerPosition(p.accountId);
        if (!pos?.online || pos.floor !== r.floor) continue;
        const at = this.toMeters(pos.x, pos.y);
        targets.push({
          id: p.accountId,
          name: p.displayName,
          kind: 'player',
          u: at.u,
          w: at.w,
          floor: pos.floor,
          yawRad: pos.yawRad ?? 0,
          action: this.describePlayerAction(
            p.accountId,
            { ...at, seatSlotId: pos.seatSlotId },
            now,
            updateSamples,
          ),
        });
      }
    }
    return targets;
  }

  /** 街坊此刻看得见的人（实时计算，不依赖 1Hz 缓存） */
  private scanSightingsFor(r: ResidentRuntime, now: number, updateSamples = false): Sighting[] {
    return scanSightings(
      this.sightObserver(r),
      this.collectSightTargets(r, now, updateSamples),
      this.visionBlockers,
    );
  }

  /** 统一感知帧（ADR 0019）：当面对话、手机微聊、12m 旁听筛选、自主唤醒与 F9 透视共用同一份事实源 */
  private buildPerceptionFrame(
    r: ResidentRuntime,
    opts: {
      now: number;
      triggerSummary: string;
      speaker?: { accountId: string; displayName: string; x: number; y: number; floor: number } | null;
      freshVision?: boolean;
    },
  ): PerceptionFrame {
    const sightingsRaw = opts.freshVision
      ? this.scanSightingsFor(r, opts.now)
      : r.sightings;
    const sightings = opts.speaker
      ? sightingsRaw.filter((s) => !(s.kind === 'player' && s.id === opts.speaker!.accountId))
      : sightingsRaw;
    const speakerVisibility = opts.speaker
      ? this.speakerVisibility(r, opts.speaker)
      : undefined;
    const lifeState = r.memory.getLifeState(opts.now, this.day, this.minuteOfDay);
    const followPlayerName = r.followAccountId
      ? this.onlinePlayers.find((p) => p.accountId === r.followAccountId)?.displayName ?? null
      : null;
    const pendingCommitmentDesc = r.pendingCommitment
      ? `${r.pendingCommitment.landmarkName}(${r.pendingCommitment.activityLabel})`
      : null;
    const cutoff = opts.now - 90_000;
    const auditoryEvents = r.recentAuditory
      .filter((a) => a.at >= cutoff)
      .slice(-3)
      .map((a) => a.text);

    return {
      clockText: formatTownClock(this.getClockState(opts.now)),
      areaName: r.areaName,
      floor: r.floor,
      activityLabel: r.activityLabel,
      moving: r.moving,
      seatSlotId: r.seatSlotId,
      actionPose: r.actionPose,
      lifeState,
      followingPlayerName: followPlayerName,
      pendingCommitmentDesc,
      sightings: sightings.slice(0, VISION_MAX_PEOPLE),
      speakerVisibility,
      auditoryEvents,
      lastActions: r.lastActions.slice(-3),
      triggerSummary: opts.triggerSummary,
    };
  }

  private pushLastAction(r: ResidentRuntime, text: string): void {
    const clean = text.trim().slice(0, 48);
    if (!clean) return;
    r.lastActions = [...r.lastActions.slice(-4), clean];
  }

  private recordAuditory(r: ResidentRuntime, text: string, now = Date.now()): void {
    const clean = text.trim().slice(0, 64);
    if (!clean) return;
    r.recentAuditory = [...r.recentAuditory.filter((a) => now - a.at <= 90_000).slice(-3), { text: clean, at: now }];
  }

  private acquireActionSlot(r: ResidentRuntime, slot: ActionSlotKind): boolean {
    if (!canPreemptSlot(r.actionSlot, slot)) return false;
    r.actionSlot = slot;
    return true;
  }

  private releaseActionSlot(r: ResidentRuntime, slot: ActionSlotKind): void {
    if (r.actionSlot === slot) {
      r.actionSlot = r.followAccountId ? 'follow' : null;
    }
  }

  private triggerGesture(r: ResidentRuntime, kind: ResidentGestureKind, now = Date.now()): void {
    r.gestureSeq += 1;
    r.gesture = { kind, seq: r.gestureSeq };
    r.gestureUntilMs = now + GESTURE_DURATION_MS;
    const label = kind === 'nod' ? '点了点头' : kind === 'wave' ? '招了招手' : '摇了摇头';
    this.pushLastAction(r, label);
    this.hooks.onResidentsDirty();
  }

  private facePoint(r: ResidentRuntime, x: number, y: number): void {
    if (r.seatSlotId) return;
    const from = this.toMeters(r.x, r.y);
    const to = this.toMeters(x, y);
    if (Math.hypot(to.u - from.u, to.w - from.w) > 1e-4) {
      r.yawRad = Math.atan2(to.u - from.u, to.w - from.w);
    }
  }

  private cancelActiveWalk(r: ResidentRuntime, reason: string): void {
    const walk = r.activeWalk;
    if (!walk) return;
    r.activeWalk = null;
    r.route = [];
    r.waypoints = [];
    r.moving = false;
    r.hurrying = false;
    if (reason) this.pushLastAction(r, reason);
    walk.resolve?.({ arrived: false, reason });
    this.hooks.onResidentsDirty();
  }

  private finishActiveWalk(r: ResidentRuntime): void {
    const walk = r.activeWalk;
    if (!walk) return;
    r.activeWalk = null;
    const note = `走到${walk.targetName}`;
    this.pushLastAction(r, note);
    if (walk.kind === 'player' && walk.targetId) {
      const pos = this.hooks.getPlayerPosition?.(walk.targetId);
      if (pos?.online && pos.floor === r.floor) this.facePoint(r, pos.x, pos.y);
    }
    walk.resolve?.({ arrived: true, reason: note });
  }

  private resolveActionTarget(
    targetRaw: string | undefined,
    speaker?: { accountId: string; displayName: string; x: number; y: number; floor: number } | null,
  ):
    | { kind: 'player'; id: string; name: string; x: number; y: number; floor: number }
    | { kind: 'resident'; id: string; name: string; x: number; y: number; floor: number }
    | { kind: 'landmark'; id: string; name: string; x: number; y: number; floor: number }
    | null {
    const raw = (targetRaw ?? '').trim();
    if (!raw || raw === 'player' || raw === '对方' || raw === '真人' || (speaker && raw === speaker.displayName)) {
      if (!speaker) return null;
      const live = this.hooks.getPlayerPosition?.(speaker.accountId);
      return {
        kind: 'player',
        id: speaker.accountId,
        name: speaker.displayName,
        x: live?.online ? live.x : speaker.x,
        y: live?.online ? live.y : speaker.y,
        floor: live?.online ? live.floor : speaker.floor,
      };
    }
    const targetRes = Array.from(this.residents.values()).find(
      (o) => o.profile.nickname === raw || o.profile.name === raw || o.profile.id === raw,
    );
    if (targetRes) {
      return {
        kind: 'resident',
        id: targetRes.profile.id,
        name: targetRes.profile.nickname,
        x: targetRes.x,
        y: targetRes.y,
        floor: targetRes.floor,
      };
    }
    const lm = resolveResidentLandmark(raw, this.map);
    if (lm) {
      return {
        kind: 'landmark',
        id: lm.id,
        name: lm.name,
        x: lm.x,
        y: lm.y,
        floor: lm.floor,
      };
    }
    return null;
  }

  private isBuildingBetween(ax: number, ay: number, bx: number, by: number): boolean {
    return isSightBlocked(this.toMeters(ax, ay), this.toMeters(bx, by), this.visionBlockers);
  }

  private lastWalkWaypoint(steps: RouteStep[] | null, fallback: Point): Point {
    if (!steps) return fallback;
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      if (s.type === 'walk' && s.waypoints.length > 0) {
        return s.waypoints[s.waypoints.length - 1];
      }
    }
    return fallback;
  }

  /**
   * Plan a tracked walk with moving-target stop-loss (Q9) and optional arrival promise (used by
   * `walk_and_observe` and pre-speech `walkTo(player)`).
   */
  private startTrackedWalk(
    r: ResidentRuntime,
    target: { kind: 'player' | 'resident' | 'landmark'; id: string; name: string; x: number; y: number; floor: number },
    opts: { maxDistM?: number; stopLossM?: number; awaitArrival?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<WalkArrivalOutcome> {
    const ppm = this.pxPerMeter();
    if (target.floor !== r.floor) {
      return Promise.resolve({ arrived: false, reason: `${target.name}不在同一楼层` });
    }
    const distM = Math.hypot(target.x - r.x, target.y - r.y) / ppm;
    if (opts.maxDistM && distM > opts.maxDistM) {
      return Promise.resolve({
        arrived: false,
        reason: `离${target.name}约${Math.round(distM)}m（超过${opts.maxDistM}m）`,
      });
    }
    if (distM <= 2.4 && !this.isBuildingBetween(r.x, r.y, target.x, target.y)) {
      this.facePoint(r, target.x, target.y);
      this.pushLastAction(r, `就在${target.name}附近`);
      this.hooks.onResidentsDirty();
      return Promise.resolve({ arrived: true, reason: `就在${target.name}身边` });
    }

    if (r.activeWalk) {
      this.cancelActiveWalk(r, '');
    }

    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;
    r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, Date.now() + 2 * 60_000);

    const spot = this.pickZoneSpot(r, target.x, target.y, target.floor, 1.4 * ppm, 2.6 * ppm);
    const steps =
      spot.steps ??
      this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: target.x, y: target.y, floor: target.floor },
        80,
      ) ??
      this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: target.x, y: target.y, floor: target.floor },
        240,
      );
    if (!steps || steps.length === 0) {
      return Promise.resolve({ arrived: false, reason: `暂时绕不过去${target.name}` });
    }

    const endPt = this.lastWalkWaypoint(steps, spot.steps ? { x: spot.x, y: spot.y } : target);
    r.destX = endPt.x;
    r.destY = endPt.y;
    r.hurrying = distM > 14;
    if (target.kind === 'landmark') {
      r.areaName = target.name;
      r.currentLandmarkId = target.id;
    }
    this.applyPlannedSteps(r, steps);
    this.hooks.onResidentsDirty();

    const walkState: TrackedWalkState = {
      kind: target.kind,
      targetId: target.id,
      targetName: target.name,
      floor: target.floor,
      destX: r.destX,
      destY: r.destY,
      lastRepathAt: Date.now(),
      awaitingPromise: Boolean(opts.awaitArrival),
      stopLossM: opts.stopLossM,
    };
    r.activeWalk = walkState;

    if (!opts.awaitArrival) {
      return Promise.resolve({ arrived: true, reason: `正走向${target.name}` });
    }

    return new Promise<WalkArrivalOutcome>((resolve) => {
      let settled = false;
      const done = (outcome: WalkArrivalOutcome) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        resolve(outcome);
      };
      const onAbort = () => {
        if (r.activeWalk === walkState) {
          this.cancelActiveWalk(r, '走动被打断停下了');
        }
        done({ arrived: false, reason: '走动被打断停下了' });
      };
      walkState.resolve = done;
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const timer =
        opts.timeoutMs && opts.timeoutMs > 0
          ? setTimeout(() => {
              if (r.activeWalk === walkState) {
                this.cancelActiveWalk(r, `走向${target.name}超时停下了`);
              }
              done({ arrived: false, reason: `走向${target.name}超时停下了` });
            }, opts.timeoutMs)
          : null;
    });
  }

  /** Moving-target stop-loss tick (Q9): repaths every 1.2s, aborts if player > 20m / floor changed / offline. */
  private updateTrackedWalks(now: number): void {
    const ppm = this.pxPerMeter();
    for (const r of this.residents.values()) {
      const walk = r.activeWalk;
      if (!walk || walk.kind !== 'player' || !walk.targetId) continue;
      if (now - walk.lastRepathAt < WALK_CHASE_REPATH_INTERVAL_MS) continue;
      walk.lastRepathAt = now;

      const pos = this.hooks.getPlayerPosition?.(walk.targetId);
      if (!pos?.online || pos.floor !== r.floor) {
        this.cancelActiveWalk(r, '刚走过去对方已经走远了');
        continue;
      }
      const distM = Math.hypot(pos.x - r.x, pos.y - r.y) / ppm;
      const stopLossM = walk.stopLossM ?? WALK_CHASE_STOP_LOSS_M;
      if (stopLossM > 0 && distM > stopLossM) {
        this.cancelActiveWalk(r, '刚走过去对方已经走远了');
        continue;
      }
      if (distM <= 2.4 && !this.isBuildingBetween(r.x, r.y, pos.x, pos.y)) {
        r.route = [];
        r.waypoints = [];
        r.moving = false;
        r.hurrying = false;
        this.finishActiveWalk(r);
        this.hooks.onResidentsDirty();
        continue;
      }
      const driftM = Math.hypot(pos.x - walk.destX, pos.y - walk.destY) / ppm;
      const destBlocked = this.isBuildingBetween(walk.destX, walk.destY, pos.x, pos.y);
      if (driftM > 2.2 || destBlocked) {
        const spot = this.pickZoneSpot(r, pos.x, pos.y, pos.floor, 1.4 * ppm, 2.4 * ppm);
        const steps =
          spot.steps ??
          this.navigator.planRoute(
            { x: r.x, y: r.y, floor: r.floor },
            { x: pos.x, y: pos.y, floor: pos.floor },
            80,
          ) ??
          this.navigator.planRoute(
            { x: r.x, y: r.y, floor: r.floor },
            { x: pos.x, y: pos.y, floor: pos.floor },
            240,
          );
        if (steps && steps.length > 0) {
          const endPt = this.lastWalkWaypoint(steps, spot.steps ? { x: spot.x, y: spot.y } : pos);
          if (Math.hypot(endPt.x - r.x, endPt.y - r.y) >= 0.5 * ppm) {
            walk.destX = endPt.x;
            walk.destY = endPt.y;
            r.destX = walk.destX;
            r.destY = walk.destY;
            this.applyPlannedSteps(r, steps);
            this.hooks.onResidentsDirty();
            continue;
          }
        }
      }
      if (!r.moving && r.waypoints.length === 0 && r.route.length === 0) {
        this.finishActiveWalk(r);
        this.hooks.onResidentsDirty();
      }
    }
  }

  /** Execute ordered lightweight actions emitted by `perform_turn` or autonomous salience decisions. */
  private executeAgentActions(
    r: ResidentRuntime,
    actions: ResidentMicroAction[] | undefined,
    opts: {
      channel: 'face' | 'phone' | 'autonomous';
      speaker?: { accountId: string; displayName: string; x: number; y: number; floor: number } | null;
      now: number;
      skipWalkTo?: boolean;
    },
  ): void {
    if (!actions || actions.length === 0) return;
    for (const act of actions) {
      if (opts.channel === 'phone' && act.type !== 'walkTo') {
        // Phone channel disables face-to-face stop/turn/gesture/sit (Q4)
        continue;
      }
      if (act.type === 'stop') {
        this.cancelActiveWalk(r, '');
        r.route = [];
        r.waypoints = [];
        r.moving = false;
        r.hurrying = false;
        this.pushLastAction(r, '停下了脚步');
        this.hooks.onResidentsDirty();
      } else if (act.type === 'turn') {
        const target = this.resolveActionTarget(act.target, opts.speaker);
        if (target && target.floor === r.floor) {
          this.facePoint(r, target.x, target.y);
          this.pushLastAction(r, `转身面向${target.name}`);
          this.hooks.onResidentsDirty();
        }
      } else if (act.type === 'gesture' && act.gesture) {
        this.triggerGesture(r, act.gesture, opts.now);
      } else if (act.type === 'sit') {
        const targetLm = act.target ? resolveResidentLandmark(act.target, this.map) : null;
        const slot = this.hooks.findFreeSlot(
          targetLm?.id ?? r.currentLandmarkId,
          targetLm?.floor ?? r.floor,
          targetLm?.x ?? r.x,
          targetLm?.y ?? r.y,
        );
        if (slot) {
          const distM = Math.hypot(slot.x - r.x, slot.y - r.y) / this.pxPerMeter();
          if (distM <= 3.5 && slot.floor === r.floor) {
            this.releaseResidentSeat(r);
            const acquired = this.hooks.acquireSlot(slot.id, r.profile.id);
            if (acquired) {
              r.seatSlotId = acquired.id;
              r.x = acquired.x;
              r.y = acquired.y;
              r.yawRad = acquired.yawRad;
              r.moving = false;
              this.pushLastAction(r, '找了张凳子坐下');
              this.hooks.onResidentsDirty();
            }
          } else {
            this.planResidentDestination(r, targetLm?.id ?? r.currentLandmarkId, r.activityLabel, slot.id);
            this.pushLastAction(r, '过去找座坐下');
          }
        }
      } else if (act.type === 'walkTo' && !opts.skipWalkTo) {
        const target = this.resolveActionTarget(act.target, opts.speaker);
        if (target) {
          if (target.kind === 'landmark') {
            this.planResidentDestination(r, target.id, `去${target.name}`);
            this.pushLastAction(r, `动身去${target.name}`);
          } else {
            void this.startTrackedWalk(r, target, {
              awaitArrival: false,
              stopLossM: opts.channel === 'phone' ? 0 : undefined,
            });
          }
        }
      }
    }
  }

  /** Q10: Lazy routine-model refresh of a resident's ~200-char own life-arc summary snapshot. */
  private maybeRefreshLifeSummaryAsync(r: ResidentRuntime, now = Date.now()): void {
    if (r.lifeSummaryRefreshing || this.closed || this.isDormant(now) || !this.llm.enabled) return;
    const total = r.memory.getMemoryCount();
    const existing = r.memory.getLifeSummary();
    const shouldRefresh =
      (total >= 5 && !existing) ||
      (existing !== null && total - existing.memoryCountAtBuild >= 8);
    if (!shouldRefresh) return;

    r.lifeSummaryRefreshing = true;
    const recentMemories = r.memory.retrieve('', null, 12, now);
    const lifeState = r.memory.getLifeState(now, this.day, this.minuteOfDay);
    void this.llm
      .refreshLifeSummary({
        resident: r.profile,
        retentionDays: r.memory.retentionDays,
        prevSummary: existing?.summary ?? null,
        recentMemories,
        lifeState,
      })
      .then((summary) => {
        if (summary && !this.closed) {
          r.memory.saveLifeSummary(summary, total, Date.now());
        }
      })
      .catch(() => {
        // Non-critical background snapshot refresh
      })
      .finally(() => {
        r.lifeSummaryRefreshing = false;
      });
  }

  /** 说话人（真人）在这位街坊眼里看不看得见；看不见时给出原因 */
  private speakerVisibility(
    r: ResidentRuntime,
    speaker: { accountId: string; displayName: string; x: number; y: number; floor: number },
  ): { visible: boolean; reason: HiddenReason | null; distanceM: number } {
    const observer = this.sightObserver(r);
    const at = this.toMeters(speaker.x, speaker.y);
    const target: SightTarget = {
      id: speaker.accountId,
      name: speaker.displayName,
      kind: 'player',
      u: at.u,
      w: at.w,
      floor: speaker.floor,
      yawRad: 0,
      action: '站着',
    };
    const reason = whyCannotSee(observer, target, this.visionBlockers);
    return {
      visible: reason === null,
      reason,
      distanceM: Math.hypot(at.u - observer.u, at.w - observer.w),
    };
  }

  private toMeters(x: number, y: number): { u: number; w: number } {
    return mapToGlbMeters(this.map, x, y);
  }

  private pxPerMeter(): number {
    return this.map.meta.glbScene?.pxPerMeter ?? DIORAMA_PX_PER_METER;
  }

  knockResidentOutdoors(residentId: string, playerName: string): { ok: boolean; message?: string; error?: string } {
    const r = this.residents.get(residentId);
    if (!r) return { ok: false, error: '未找到该街坊' };
    const now = Date.now();
    r.summonedOutdoorsUntilMs = now + 5 * 60_000;
    this.markHumanActivity(now);
    const greet = r.profile.age >= 50
      ? `来喽来喽，${playerName}哇，稍等我披件衣裳就出来摆！`
      : `来了来了！${playerName}你等我两秒，马上推门出来！`;
    this.hooks.onResidentSpeak({
      residentId: r.profile.id,
      displayName: r.profile.nickname,
      channel: 'nearby',
      floor: r.floor,
      x: r.x,
      y: r.y,
      content: greet,
    });
    this.hooks.onResidentsDirty();
    return { ok: true, message: `已敲门叫出${r.profile.nickname}` };
  }

  /** Landmark/building id lookups, rebuilt only when the map object is swapped (getSnapshots runs at 20Hz). */
  private getMapLookups() {
    if (this.mapLookupsFor !== this.map) {
      this.mapLookupsFor = this.map;
      this.mapLookups = {
        lmById: new Map(this.map.landmarks.map((l) => [l.id, l])),
        bldgById: new Map(this.map.buildings.map((b) => [b.id, b])),
      };
    }
    return this.mapLookups;
  }

  getSnapshots(): ResidentSnapshot[] {
    const now = Date.now();
    const { lmById, bldgById } = this.getMapLookups();
    return this.residentOrder.map((id) => {
      const r = this.residents.get(id)!;
      const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
      let indoors = false;
      let indoorsBuildingId: string | null = null;
      let indoorsBuildingName: string | null = null;
      // 已经走出门（离地标门口 3m 以上）或正在跟随真人时，绝不能再判定为「在楼里」而隐身
      const lm = lmById.get(r.currentLandmarkId);
      const awayFromDoor =
        !lm || Math.hypot(r.x - lm.x, r.y - lm.y) > 3 * this.pxPerMeter();
      // 被真人叫出来 / 正在赴约或跟随：只要真人就在 8m 内，就必须看得见
      let nearHuman = false;
      if (r.followAccountId || now < r.commitmentUntilMs || r.summonedOutdoorsUntilMs > 0) {
        const radiusPx = 8 * this.pxPerMeter();
        for (const p of this.onlinePlayers) {
          const pos = this.hooks.getPlayerPosition?.(p.accountId);
          if (
            pos?.online &&
            pos.floor === r.floor &&
            Math.hypot(pos.x - r.x, pos.y - r.y) <= radiusPx
          ) {
            nearHuman = true;
            break;
          }
        }
      }
      if (
        !r.moving &&
        !r.talkingToName &&
        !r.followAccountId &&
        !awayFromDoor &&
        !nearHuman &&
        now >= r.summonedOutdoorsUntilMs &&
        DIORAMA_INDOORS_LANDMARK_IDS.has(r.currentLandmarkId)
      ) {
        const host = lm?.buildingId ? bldgById.get(lm.buildingId) : null;
        if (host) {
          indoors = true;
          indoorsBuildingId = host.id;
          indoorsBuildingName = host.name;
        }
      }
      return {
        residentId: r.profile.id,
        name: r.profile.name,
        nickname: r.profile.nickname,
        ageGroup: r.profile.ageGroup,
        occupation: r.profile.occupation,
        appearance: r.profile.appearance,
        x: Math.round(r.x * 10) / 10,
        y: Math.round(r.y * 10) / 10,
        floor: r.floor,
        yawRad: r.yawRad,
        moving: r.moving,
        seatSlotId: r.seatSlotId,
        activityLabel: r.activityLabel,
        areaName: r.areaName,
        thinking: r.thinking,
        actionPose: r.actionPose,
        gesture: r.gesture,
        moodCue: deriveMoodCue(life),
        talkingToName: r.talkingToName,
        vehicle: r.vehicle,
        ...(indoors ? { indoors, indoorsBuildingId, indoorsBuildingName } : {}),
      };
    });
  }

  getFamiliarityMap(accountId: string): Record<string, FamiliarityLabel> {
    const out: Record<string, FamiliarityLabel> = {};
    for (const r of this.residents.values()) {
      out[r.profile.id] = r.memory.getFamiliarity(accountId);
    }
    return out;
  }

  /** Private per-account romance badges (NEVER broadcast to other players; zero raw numbers). */
  getRomanceMap(accountId: string, nowMs = Date.now()): Record<string, RomanceLabel> {
    const account = this.db.getAccountById(accountId);
    if (!account) return {};
    const out: Record<string, RomanceLabel> = {};
    for (const r of this.residents.values()) {
      if (!isRomanceEligible(r.profile, account.gender)) continue;
      const label = r.memory.getRomanceLabel(accountId, nowMs);
      if (label) out[r.profile.id] = label;
    }
    return out;
  }

  getResidentDebug(residentId: string, nowMs = Date.now()) {
    const r = this.residents.get(residentId);
    if (!r) return null;
    const perception = this.buildPerceptionFrame(r, {
      now: nowMs,
      triggerSummary: '开发者检视此刻感知',
    });
    const followPlayerName = r.followAccountId
      ? this.onlinePlayers.find((p) => p.accountId === r.followAccountId)?.displayName ?? r.followAccountId
      : null;
    return {
      profile: {
        id: r.profile.id,
        name: r.profile.name,
        nickname: r.profile.nickname,
        age: r.profile.age,
        ageGroup: r.profile.ageGroup,
        occupation: r.profile.occupation,
      },
      clock: this.getClockState(nowMs),
      pendingCommitment: r.pendingCommitment,
      activeState: {
        areaName: r.areaName,
        activityLabel: r.activityLabel,
        moving: r.moving,
        seatSlotId: r.seatSlotId,
        actionPose: r.actionPose,
        actionSlot: r.actionSlot,
        talkingWithName: r.talkingToName,
        followingPlayerName: followPlayerName,
        lastActions: r.lastActions.slice(-5),
      },
      perceptionPreview: formatPerceptionFrame(perception),
      budget: this.salienceGate.getBudgetSnapshot(r.profile.id, nowMs),
      cacheStats: this.llm.getCacheStats(),
      ...r.memory.getDebugDump(nowMs),
    };
  }

  getMemoryStore(residentId: string): ResidentMemoryStore | null {
    return this.residents.get(residentId)?.memory ?? null;
  }

  private isActiveCommitmentHours(): boolean {
    return this.minuteOfDay >= 7 * 60 && this.minuteOfDay < 23 * 60;
  }

  private releaseResidentSeat(r: ResidentRuntime): void {
    if (!r.seatSlotId) return;
    this.hooks.releaseSlot(r.seatSlotId, r.profile.id);
    r.seatSlotId = null;
  }

  private applyPlannedSteps(r: ResidentRuntime, steps: RouteStep[] | null): boolean {
    if (steps && steps.length > 0) {
      r.route = [...steps];
      r.waypoints = [];
      const first = r.route.shift();
      if (first?.type === 'walk') r.waypoints = [...first.waypoints];
      else if (first?.type === 'portal') r.route.unshift(first);
      r.moving = true;
      return true;
    }
    r.route = [];
    r.waypoints = [];
    r.moving = false;
    return false;
  }

  private planResidentDestination(
    r: ResidentRuntime,
    landmarkId: string,
    activityLabel: string,
    preferSlotPrefix?: string,
  ): void {
    const lm = this.map.landmarks.find((l) => l.id === landmarkId);
    if (!lm) return;

    this.releaseResidentSeat(r);
    r.actionPose = null;
    const candidateSlot = this.hooks.findFreeSlot(
      preferSlotPrefix ?? lm.id,
      lm.floor,
      lm.x,
      lm.y,
    );

    const ppm = this.pxPerMeter();
    const zone = { x: lm.x, y: lm.y, floor: lm.floor, radiusPx: 5 * ppm };
    let destX = lm.x;
    let destY = lm.y;
    let pendingSlotId: string | null = null;
    let steps: RouteStep[] | null = null;

    if (candidateSlot) {
      destX = candidateSlot.x;
      destY = candidateSlot.y;
      pendingSlotId = candidateSlot.id;
      steps = this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: destX, y: destY, floor: lm.floor },
      );
    } else {
      // 没有空座位：落点随机撒在地标周围 1.2~5m 的区域里，并避开其它街坊
      const spot = this.pickZoneSpot(r, lm.x, lm.y, lm.floor, 1.2 * ppm, zone.radiusPx);
      destX = spot.x;
      destY = spot.y;
      steps = spot.steps;
    }
    if (!steps) {
      // 座位被挡或随机落点不可达时退回地标中心
      steps = this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x: lm.x, y: lm.y, floor: lm.floor },
        360,
      );
      pendingSlotId = null;
      destX = lm.x;
      destY = lm.y;
    }

    r.activityLabel = activityLabel;
    r.areaName = lm.name;
    r.currentLandmarkId = lm.id;
    r.pendingSlotId = pendingSlotId;
    r.zone = pendingSlotId ? null : zone;
    r.destX = destX;
    r.destY = destY;
    r.nextStrollAt = Date.now() + 5_000 + Math.random() * 6_000;

    if (!this.applyPlannedSteps(r, steps)) {
      this.trySitAtPendingSlot(r);
    }
    this.hooks.onResidentsDirty();
  }

  /** 在目标点周围随机挑一个能走到、不被楼挡住、且不与其它街坊挤在一起的落点 */
  private pickZoneSpot(
    r: ResidentRuntime,
    cx: number,
    cy: number,
    floor: number,
    minRadiusPx: number,
    maxRadiusPx: number,
  ): { x: number; y: number; steps: RouteStep[] | null } {
    const spacingPx = 1.5 * this.pxPerMeter();
    const grid = this.navigator.getGrid(floor);
    const baseAngle = Math.random() * Math.PI * 2;
    for (let i = 0; i < 8; i++) {
      const angle = baseAngle + (i * Math.PI) / 4;
      const radius = minRadiusPx + Math.random() * Math.max(0, maxRadiusPx - minRadiusPx);
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      if (grid) {
        const cell = grid.worldToCell(x, y);
        if (!grid.isCellWalkable(cell.c, cell.r)) continue;
      }
      if (this.isBuildingBetween(x, y, cx, cy)) continue;
      if (!this.isSpotFree(x, y, floor, r.profile.id, spacingPx)) continue;
      const steps = this.navigator.planRoute(
        { x: r.x, y: r.y, floor: r.floor },
        { x, y, floor },
        0,
      );
      if (steps && steps.length > 0) {
        const endPt = this.lastWalkWaypoint(steps, { x, y });
        return { x: endPt.x, y: endPt.y, steps };
      }
    }
    return { x: cx, y: cy, steps: null };
  }

  private isSpotFree(
    x: number,
    y: number,
    floor: number,
    selfId: string,
    spacingPx: number,
  ): boolean {
    for (const o of this.residents.values()) {
      if (o.profile.id === selfId || o.floor !== floor) continue;
      if (Math.hypot(o.x - x, o.y - y) < spacingPx) return false;
      if (Math.hypot(o.destX - x, o.destY - y) < spacingPx) return false;
    }
    return true;
  }

  private planResidentToPoint(
    r: ResidentRuntime,
    dest: { x: number; y: number; floor: number },
    areaName: string,
    activityLabel: string,
    fallbackLandmarkId: string | null,
  ): boolean {
    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;

    // 不钉死在一个坐标：在目标点周围 1.4~3.2m 的区域里随机落位，并避开其它街坊
    const ppm = this.pxPerMeter();
    const zone = { x: dest.x, y: dest.y, floor: dest.floor, radiusPx: 3.2 * ppm };
    const spot = this.pickZoneSpot(r, dest.x, dest.y, dest.floor, 1.4 * ppm, zone.radiusPx);
    let tx = spot.x;
    let ty = spot.y;
    let steps = spot.steps;
    if (!steps) {
      steps =
        this.navigator.planRoute(
          { x: r.x, y: r.y, floor: r.floor },
          { x: dest.x, y: dest.y, floor: dest.floor },
          80,
        ) ??
        this.navigator.planRoute(
          { x: r.x, y: r.y, floor: r.floor },
          { x: dest.x, y: dest.y, floor: dest.floor },
          240,
        );
      const endPt = this.lastWalkWaypoint(steps, dest);
      tx = endPt.x;
      ty = endPt.y;
    }

    if ((!steps || steps.length === 0) && fallbackLandmarkId) {
      this.planResidentDestination(r, fallbackLandmarkId, activityLabel);
      return r.moving;
    }

    r.activityLabel = activityLabel;
    r.areaName = areaName;
    r.zone = zone;
    r.destX = tx;
    r.destY = ty;
    r.nextStrollAt = Date.now() + 5_000 + Math.random() * 6_000;
    const moved = this.applyPlannedSteps(r, steps);
    this.hooks.onResidentsDirty();
    return moved;
  }

  private planResidentNearbyMove(
    r: ResidentRuntime,
    activityLabel: string,
    run: boolean,
  ): boolean {
    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;

    const ppm = this.pxPerMeter();
    const minTravelPx = 4 * ppm;
    const startAngle = Math.random() * Math.PI * 2;
    let bestSteps: RouteStep[] | null = null;

    for (const meters of [12, 7]) {
      const radiusPx = meters * ppm;
      for (let i = 0; i < 8; i++) {
        const angle = startAngle + (i * Math.PI) / 4;
        const steps = this.navigator.planRoute(
          { x: r.x, y: r.y, floor: r.floor },
          { x: r.x + Math.cos(angle) * radiusPx, y: r.y + Math.sin(angle) * radiusPx, floor: r.floor },
          120,
        );
        const firstWalk = steps?.[0];
        const lastWp =
          firstWalk?.type === 'walk' && firstWalk.waypoints.length > 0
            ? firstWalk.waypoints[firstWalk.waypoints.length - 1]
            : null;
        if (lastWp && Math.hypot(lastWp.x - r.x, lastWp.y - r.y) >= minTravelPx) {
          bestSteps = steps;
          break;
        }
      }
      if (bestSteps) break;
    }

    r.hurrying = run;
    r.activityLabel = activityLabel;
    r.zone = null;
    r.destX = r.x;
    r.destY = r.y;
    const moved = this.applyPlannedSteps(r, bestSteps);
    this.hooks.onResidentsDirty();
    return moved;
  }

  private trySitAtPendingSlot(r: ResidentRuntime): void {
    if (!r.pendingSlotId) return;
    const acquired = this.hooks.acquireSlot(r.pendingSlotId, r.profile.id);
    r.pendingSlotId = null;
    if (acquired) {
      r.seatSlotId = acquired.id;
      r.x = acquired.x;
      r.y = acquired.y;
      r.floor = acquired.floor;
      r.yawRad = acquired.yawRad;
      r.moving = false;
      r.zone = null;
      r.destX = acquired.x;
      r.destY = acquired.y;
    }
  }

  /** 到达目的地区域后，每隔几秒在区域里换个位置踱步，别像木头一样杵着 */
  private maybeStrollInZone(r: ResidentRuntime, now: number): void {
    if (!r.zone || r.seatSlotId || r.thinking || r.talkingToName || r.activeWalk) return;
    if (!canPreemptSlot(r.actionSlot, 'stroll')) return;
    if (r.pendingCommitment) return;
    if (r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery) return;
    if (this.isHiddenIndoors(r, now)) return;
    if (now < r.nextStrollAt) return;
    r.nextStrollAt = now + 6_000 + Math.random() * 8_000;

    const ppm = this.pxPerMeter();
    const spot = this.pickZoneSpot(r, r.zone.x, r.zone.y, r.zone.floor, 0.8 * ppm, r.zone.radiusPx);
    if (!spot.steps) return;
    r.hurrying = false;
    r.destX = spot.x;
    r.destY = spot.y;
    this.applyPlannedSteps(r, spot.steps);
    this.hooks.onResidentsDirty();
  }

  /** 真人让街坊跟着走：记下跟随对象，并保持户外可见 */
  private startFollowing(
    r: ResidentRuntime,
    accountId: string,
    partnerName: string,
    nowMs: number,
  ): void {
    this.releaseResidentSeat(r);
    r.actionPose = null;
    r.pendingSlotId = null;
    r.pendingCommitment = null;
    r.followAccountId = accountId;
    r.zone = null;
    r.activityLabel = `跟着${partnerName}`.slice(0, 14);
    r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, nowMs + 30 * 60_000);
    r.commitmentUntilMs = Math.max(r.commitmentUntilMs, nowMs + 30 * 60_000);
    this.hooks.onResidentsDirty();
  }

  /** 跟随中的街坊：始终知道真人 GPS，落后超过 3~5m 就重新规划到真人身后 */
  private updateFollowers(now: number): void {
    for (const r of this.residents.values()) {
      if (!r.followAccountId || r.thinking || r.talkingToName) continue;
      const pos = this.hooks.getPlayerPosition?.(r.followAccountId);
      if (!pos?.online) {
        r.followAccountId = null;
        continue;
      }
      r.commitmentUntilMs = Math.max(r.commitmentUntilMs, now + 30 * 60_000);
      r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, now + 30 * 60_000);

      const ppm = this.pxPerMeter();
      const dist = r.floor === pos.floor ? Math.hypot(r.x - pos.x, r.y - pos.y) : Infinity;
      if (dist <= 3.2 * ppm && !this.isBuildingBetween(r.x, r.y, pos.x, pos.y)) {
        if (r.moving) {
          r.route = [];
          r.waypoints = [];
          r.moving = false;
          r.hurrying = false;
          this.hooks.onResidentsDirty();
        }
        continue;
      }
      if (r.moving && dist <= 6 * ppm) continue;

      // 落点取真人身后约 3.6m，再加一点随机偏移并避开其它街坊
      const yaw = pos.yawRad ?? 0;
      const bx = pos.x - Math.sin(yaw) * 3.6 * ppm;
      const by = pos.y - Math.cos(yaw) * 3.6 * ppm;
      const spot = this.pickZoneSpot(r, bx, by, pos.floor, 0, 1.4 * ppm);
      if (!spot.steps) continue;
      r.zone = null;
      r.destX = spot.x;
      r.destY = spot.y;
      r.hurrying = dist > 12 * ppm;
      this.applyPlannedSteps(r, spot.steps);
      this.hooks.onResidentsDirty();
    }
  }

  /** 微缩沙盘里，街坊走进封闭楼体后是隐身态，乱走会让人物在门口闪进闪出 */
  private isHiddenIndoors(r: ResidentRuntime, now: number): boolean {
    return now >= r.summonedOutdoorsUntilMs && DIORAMA_INDOORS_LANDMARK_IDS.has(r.currentLandmarkId);
  }

  /** 街坊看得见玩家（8m 内、玩家面朝自己、无遮挡）时主动打招呼（0 token 模板，每人每玩家 10 分钟冷却） */
  private scanProactiveGreetings(now: number): void {
    if (this.onlinePlayers.length === 0 || !this.hooks.getPlayerPosition) return;
    for (const p of this.onlinePlayers) {
      const pos = this.hooks.getPlayerPosition(p.accountId);
      if (!pos?.online) continue;
      for (const r of this.residents.values()) {
        if (r.thinking || r.talkingToName || r.floor !== pos.floor) continue;
        if (now - (r.greetedAt[p.accountId] ?? 0) < GREET_COOLDOWN_MS) continue;
        if (this.isHiddenIndoors(r, now)) continue;
        // 看得见才打招呼：玩家在 8m 内、双方互相看得见（街坊视野锥 + 玩家面朝街坊 + 无楼体遮挡）
        const seen = r.sightings.find((s) => s.kind === 'player' && s.id === p.accountId);
        if (!seen || seen.distanceM > VISION_GREET_RANGE_M || !seen.facingMe) continue;
        r.greetedAt[p.accountId] = now;
        const from = this.toMeters(r.x, r.y);
        const to = this.toMeters(pos.x, pos.y);
        if (Math.hypot(to.u - from.u, to.w - from.w) > 1e-4) {
          r.yawRad = Math.atan2(to.u - from.u, to.w - from.w);
        }
        this.hooks.onResidentSpeak({
          residentId: r.profile.id,
          displayName: r.profile.nickname,
          channel: 'nearby',
          floor: r.floor,
          x: r.x,
          y: r.y,
          content: pickGreetingLine(r.profile.age, p.displayName, r.areaName),
        });
        this.hooks.onResidentsDirty();
      }
    }
  }

  /** Simulation tick (exposed for deterministic unit tests too). */
  step(now = Date.now()): void {
    const rawDtMs = Math.max(0, Math.min(2000, now - this.lastTickAt));
    this.lastTickAt = now;

    // 0 humans online -> completely paused (zero clock advance, zero movement, zero LLM)
    if (this.onlineHumanCount <= 0) return;

    // Sync 1:1 real-time system town clock
    const nextClock = getSystemTownClock(now, this.isDormant(now));
    this.day = nextClock.day;
    this.minuteOfDay = nextClock.minuteOfDay;

    if (now - this.lastClockEmitAt >= 4_000) {
      this.lastClockEmitAt = now;
      this.hooks.onClockTick(nextClock);
    }

    const dt = rawDtMs / 1000;
    let movedAny = false;

    // Step resident walking along A* waypoints (runs even when idle-dormant so street stays alive)
    for (const r of this.residents.values()) {
      // Auto-clear expired transient gesture pulse
      if (r.gesture && r.gestureUntilMs > 0 && now >= r.gestureUntilMs) {
        r.gesture = null;
        r.gestureUntilMs = 0;
        movedAny = true;
      }

      // Honor promised delayed departures (e.g. "3分钟后出发去火锅楼") on exact due time
      if (
        r.pendingCommitment &&
        now >= r.pendingCommitment.departAtMs &&
        !r.thinking &&
        !r.activeWalk &&
        canPreemptSlot(r.actionSlot, 'commitment_or_phone') &&
        !(r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery)
      ) {
        const commitment = r.pendingCommitment;
        r.pendingCommitment = null;
        this.executeCommitmentDeparture(r, commitment, now);
        movedAny = true;
      }

      if (r.talkingUntil > 0 && now >= r.talkingUntil && !r.thinking && !r.activeWalk) {
        r.talkingToName = null;
        r.talkingUntil = 0;
        this.releaseActionSlot(r, 'human_interaction');
        movedAny = true;
      }

      // Allow embodied `walk_and_observe` / `walkTo` even during an active conversation;
      // pause walking only when thinking/talking with no active tracked walk.
      if (!r.activeWalk && (r.thinking || r.talkingToName)) {
        if (r.moving) {
          r.moving = false;
          movedAny = true;
        }
        continue;
      }

      if (r.waypoints.length === 0 && r.route.length > 0) {
        const nextStep = r.route.shift()!;
        if (nextStep.type === 'portal') {
          r.floor = nextStep.toFloor;
          r.x = nextStep.toX;
          r.y = nextStep.toY;
          movedAny = true;
          continue;
        }
        r.waypoints = [...nextStep.waypoints];
      }

      const wp = r.waypoints[0];
      if (!wp) {
        if (r.moving) {
          r.moving = false;
          this.trySitAtPendingSlot(r);
          movedAny = true;
        }
        if (r.activeWalk) {
          this.finishActiveWalk(r);
          movedAny = true;
        }
        this.maybeStrollInZone(r, now);
        continue;
      }

      const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
      const isRiderWaiting =
        r.profile.id === RIDER_RESIDENT_ID &&
        (this.activeDelivery?.phase === 'waiting_pickup' ||
          this.activeDelivery?.phase === 'waiting_dropoff');
      const isRiderOutdoor =
        r.profile.id === RIDER_RESIDENT_ID &&
        r.floor === 1 &&
        !findBuildingFloorAtPoint(r.x, r.y, this.map);
      const nextVehicle: 'delivery_scooter' | null =
        isRiderOutdoor && !isRiderWaiting ? 'delivery_scooter' : null;
      if (r.vehicle !== nextVehicle) {
        r.vehicle = nextVehicle;
        movedAny = true;
      }
      const baseMps =
        r.profile.age >= 60 ? ELDER_WALK_SPEED_MPS : ADULT_WALK_SPEED_MPS;
      const speedMps =
        r.vehicle === 'delivery_scooter'
          ? ADULT_WALK_SPEED_MPS * RIDER_SCOOTER_SPEED_SCALE
          : life.bodyCondition === 'limping'
            ? baseMps * 0.58
            : r.hurrying
              ? r.profile.age >= 60
                ? RESIDENT_ELDER_HURRY_SPEED_MPS
                : RESIDENT_HURRY_RUN_SPEED_MPS
              : baseMps;
      // Carry remaining distance across consecutive waypoints so corner turns never stall for a tick
      let remaining = speedMps * this.pxPerMeter() * dt;
      const prevIso = this.toMeters(r.x, r.y);
      while (remaining > 0 && r.waypoints.length > 0) {
        const curWp = r.waypoints[0];
        const dx = curWp.x - r.x;
        const dy = curWp.y - r.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= remaining) {
          r.x = curWp.x;
          r.y = curWp.y;
          r.waypoints.shift();
          remaining -= dist;
        } else {
          r.x += (dx / dist) * remaining;
          r.y += (dy / dist) * remaining;
          remaining = 0;
        }
      }
      if (r.waypoints.length === 0 && r.route.length === 0) {
        r.moving = false;
        r.hurrying = false;
        this.trySitAtPendingSlot(r);
        if (r.activeWalk) {
          const walk = r.activeWalk;
          const livePos =
            walk.kind === 'player' && walk.targetId
              ? this.hooks.getPlayerPosition?.(walk.targetId)
              : null;
          const ppm = this.pxPerMeter();
          const shouldContinueChase =
            Boolean(livePos?.online && livePos.floor === r.floor) &&
            (Math.hypot(livePos!.x - walk.destX, livePos!.y - walk.destY) / ppm > 2.2 ||
              this.isBuildingBetween(r.x, r.y, livePos!.x, livePos!.y));
          if (shouldContinueChase) {
            walk.lastRepathAt = 0;
          } else {
            this.finishActiveWalk(r);
          }
        }
      } else {
        r.moving = true;
      }
      const nextIso = this.toMeters(r.x, r.y);
      if (Math.hypot(nextIso.u - prevIso.u, nextIso.w - prevIso.w) > 1e-4) {
        r.yawRad = Math.atan2(nextIso.u - prevIso.u, nextIso.w - prevIso.w);
      }
      movedAny = true;
    }

    if (now - this.lastVisionScanAt >= VISION_SCAN_INTERVAL_MS) {
      this.lastVisionScanAt = now;
      for (const r of this.residents.values()) {
        r.sightings = this.scanSightingsFor(r, now, true);
      }
    }

    if (now - this.lastGreetCheckAt >= 1_000) {
      this.lastGreetCheckAt = now;
      this.scanProactiveGreetings(now);
    }

    if (now - this.lastFollowCheckAt >= 1_200) {
      this.lastFollowCheckAt = now;
      this.updateFollowers(now);
    }

    this.updateTrackedWalks(now);

    if (this.stepDeliveryDispatch(now)) {
      movedAny = true;
    }

    if (movedAny) {
      this.hooks.onResidentsDirty();
    }

    // Zero-token Life Director (paused in dormancy) + rule-based hourly schedule transitions
    if (now - this.lastScheduleCheckAt >= 5_000) {
      this.lastScheduleCheckAt = now;
      if (!this.isDormant(now)) {
        const directorActions = this.director.tick({
          day: this.day,
          minuteOfDay: this.minuteOfDay,
          nowMs: now,
          getMemory: (id) => this.residents.get(id)?.memory ?? null,
          isResidentBusy: (id) => {
            const res = this.residents.get(id);
            return Boolean(res && (res.pendingCommitment || now < res.commitmentUntilMs));
          },
          activeDeliveryCount: this.db.countActiveDeliveryOrdersGlobal(),
        });
        this.applyDirectorActions(directorActions, now);
      }

      for (const r of this.residents.values()) {
        if (r.thinking || r.talkingToName || r.activeWalk) continue;
        if (r.actionSlot === 'human_interaction' || r.actionSlot === 'delivery') continue;
        if (r.pendingCommitment || now < r.commitmentUntilMs) continue;
        if (r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery) continue;
        const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
        if (life.overrideLandmarkId && life.overrideActivity) {
          const overrideKey = `override_${life.overrideLandmarkId}_${life.overrideActivity}`;
          if (overrideKey !== r.currentScheduleKey) {
            r.currentScheduleKey = overrideKey;
            this.planResidentDestination(r, life.overrideLandmarkId, life.overrideActivity);
          }
          continue;
        }
        const block = getActiveScheduleBlock(r.profile, this.minuteOfDay);
        const key = `${block.startHour}_${block.landmarkId}`;
        if (key !== r.currentScheduleKey) {
          r.currentScheduleKey = key;
          this.planResidentDestination(
            r,
            block.landmarkId,
            block.activityLabel,
            block.preferSlotPrefix,
          );
        }
      }
    }

    // Dormant guard: NO LLM calls when all humans are idle > 5 min!
    if (this.isDormant(now)) return;

    // Track 1 Player-Focus LOD (42m) + Salience + Budget Gate autonomous thinking (replaces blind 90s rotation)
    if (now - this.lastSalienceScanAt >= 18_000) {
      this.lastSalienceScanAt = now;
      void this.runSalienceHeartbeat(now);
    }

    // Track 2 autonomous NPC-to-NPC social proximity encounter (checked every 14s)
    if (now - this.lastSocialScanAt >= 14_000) {
      this.lastSocialScanAt = now;
      void this.tryAutonomousNpcChat(now);
    }

    // Track 3 active-only proactive group icebreaker (every 3-5 real min, 0 tokens when dormant)
    if (this.nextProactiveTopicAt === 0) {
      this.nextProactiveTopicAt = now + this.nextProactiveDelayMs();
    } else if (now >= this.nextProactiveTopicAt) {
      this.nextProactiveTopicAt = now + this.nextProactiveDelayMs();
      void this.runProactiveGroupTopic(now);
    }

    // Track 4 0-token 3D co-seating date & eyewitness jealousy scan (every 15s when active)
    if (now - this.lastCoSeatScanAt >= 15_000) {
      const elapsed =
        this.lastCoSeatScanAt > 0 ? Math.min(30_000, now - this.lastCoSeatScanAt) : 15_000;
      this.lastCoSeatScanAt = now;
      this.scanCoSeatingDates(now, elapsed);
    }

    // Track 5 active-only proactive romance 1v1 DM (every 12-18 real min, 0 tokens when dormant)
    if (this.nextProactiveRomanceDmAt === 0) {
      this.nextProactiveRomanceDmAt = now + this.nextProactiveRomanceDelayMs();
    } else if (now >= this.nextProactiveRomanceDmAt) {
      this.nextProactiveRomanceDmAt = now + this.nextProactiveRomanceDelayMs();
      void this.runProactiveRomanceDm(now);
    }
  }

  private nextProactiveRomanceDelayMs(): number {
    return (
      PROACTIVE_ROMANCE_DM_MIN_MS +
      Math.round(Math.random() * (PROACTIVE_ROMANCE_DM_MAX_MS - PROACTIVE_ROMANCE_DM_MIN_MS))
    );
  }

  private nextProactiveDelayMs(): number {
    return (
      PROACTIVE_GROUP_MIN_INTERVAL_MS +
      Math.round(Math.random() * (PROACTIVE_GROUP_MAX_INTERVAL_MS - PROACTIVE_GROUP_MIN_INTERVAL_MS))
    );
  }

  /**
   * Player-Focus LOD (42m) + Salience + Budget Gate autonomous loop (ADR 0019 / Q6):
   * - Only evaluates residents within 42m of online players (outside 42m: 0 autonomous LLM tokens).
   * - Restrained realism: sighting an approaching player triggers at most 1 reaction per 4 minutes,
   *   then stays naturally calm.
   * - Enforces per-resident (6/hr) & global (4/min) autonomous budgets (never touches human interaction).
   */
  private async runSalienceHeartbeat(now: number): Promise<void> {
    if (this.isDormant(now) || this.residentOrder.length === 0 || !this.llm.enabled) return;

    const playerPositions: Array<{ accountId: string; displayName: string; x: number; y: number; floor: number; online: boolean }> = [];
    for (const p of this.onlinePlayers) {
      const pos = this.hooks.getPlayerPosition?.(p.accountId);
      if (pos?.online) {
        playerPositions.push({
          accountId: p.accountId,
          displayName: p.displayName,
          x: pos.x,
          y: pos.y,
          floor: pos.floor,
          online: true,
        });
      }
    }
    if (playerPositions.length === 0) return;

    const ppm = this.pxPerMeter();
    const eligible: Array<{
      r: ResidentRuntime;
      salienceScore: number;
      triggerKind: 'salience_sighting' | 'salience_idle';
      triggerSummary: string;
      sightedPlayerId?: string;
      sightedPlayerPos?: { accountId: string; displayName: string; x: number; y: number; floor: number };
    }> = [];

    const total = this.residentOrder.length;
    const startIdx = this.salienceCursor++ % total;
    for (let offset = 0; offset < total; offset++) {
      const id = this.residentOrder[(startIdx + offset) % total];
      const r = this.residents.get(id);
      if (
        !r ||
        r.moving ||
        r.thinking ||
        r.talkingToName ||
        r.activeWalk ||
        r.pendingCommitment ||
        now < r.commitmentUntilMs ||
        this.isHiddenIndoors(r, now) ||
        !canPreemptSlot(r.actionSlot, 'autonomous')
      ) {
        continue;
      }
      if (r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery) continue;
      if (!isWithinPlayerFocusLod(r, playerPositions, ppm, PLAYER_FOCUS_LOD_M)) continue;

      const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
      if (life.overrideLandmarkId) continue;

      // Priority 1: newly spotted a player within restrained gaze range (14m, 4-min cooldown per player)
      const freshPlayerSighting = r.sightings.find(
        (s) =>
          s.kind === 'player' &&
          s.distanceM <= SALIENCE_SIGHTING_RANGE_M &&
          this.salienceGate.canReactToPlayerSighting(r.profile.id, s.id, now),
      );
      if (freshPlayerSighting && this.salienceGate.canSpendAutonomous(r.profile.id, now, true)) {
        const pPos = playerPositions.find((p) => p.accountId === freshPlayerSighting.id);
        eligible.push({
          r,
          salienceScore: 100 - freshPlayerSighting.distanceM,
          triggerKind: 'salience_sighting',
          triggerSummary: `在视线里看到真人${freshPlayerSighting.name}（约${Math.round(freshPlayerSighting.distanceM)}m，${freshPlayerSighting.action}），可克制地决定是否打个招呼、招招手或继续忙自己的`,
          sightedPlayerId: freshPlayerSighting.id,
          sightedPlayerPos: pPos,
        });
        continue;
      }

      // Priority 2: ordinary ambient autonomous decision inside player focus LOD
      if (this.salienceGate.canSpendAutonomous(r.profile.id, now, false)) {
        eligible.push({
          r,
          salienceScore: 10,
          triggerKind: 'salience_idle',
          triggerSummary: '在当前区域闲着，根据此刻所见决定要不要换个小活动、做个动作或溜达一下',
        });
      }
    }

    if (eligible.length === 0) return;
    eligible.sort((a, b) => b.salienceScore - a.salienceScore);
    const chosen = eligible[0];
    const r = chosen.r;

    if (!this.acquireActionSlot(r, 'autonomous')) return;
    this.salienceGate.recordAutonomous(r.profile.id, now);
    if (chosen.sightedPlayerId) {
      this.salienceGate.markPlayerSightingReacted(r.profile.id, chosen.sightedPlayerId, now);
    }

    try {
      const frame = this.buildPerceptionFrame(r, {
        now,
        triggerSummary: chosen.triggerSummary,
        freshVision: true,
      });
      const perceptionText = formatPerceptionFrame(frame);
      const recentMemories = r.memory.retrieve(r.areaName, null, 4, now);
      const availablePlaces = this.map.landmarks.map((l) => l.name);
      const { decision, metrics } = await this.llm.generateIdleDecision({
        resident: r.profile,
        retentionDays: r.memory.retentionDays,
        lifeSummary: r.memory.getLifeSummary()?.summary ?? null,
        clockText: frame.clockText,
        currentArea: r.areaName,
        availablePlaces,
        recentMemories,
        perceptionFrameText: perceptionText,
        salienceReason: chosen.triggerSummary,
      });

      if (metrics) {
        r.memory.recordDecisionLog({
          triggerKind: chosen.triggerKind,
          model: metrics.model,
          tier: metrics.tier,
          promptTokens: metrics.promptTokens,
          cacheHitTokens: metrics.cacheHitTokens,
          thinkingTokens: metrics.thinkingTokens,
          completionTokens: metrics.completionTokens,
          latencyMs: metrics.latencyMs,
          tools: [
            ...(decision?.actions?.map((a) => `idle:${a.type}`) ?? []),
            ...(decision?.goToPlace ? [`goTo:${decision.goToPlace}`] : []),
          ],
          speech: decision?.mutter ?? null,
          error: metrics.error ?? null,
          perceptionPreview: perceptionText,
        });
      }

      if (
        !decision ||
        this.closed ||
        this.isDormant() ||
        r.thinking ||
        r.talkingToName ||
        r.pendingCommitment ||
        Date.now() < r.commitmentUntilMs
      ) {
        return;
      }

      if (decision.activityLabel) {
        r.activityLabel = decision.activityLabel;
        this.hooks.onResidentsDirty();
      }
      if (decision.actions && decision.actions.length > 0) {
        this.executeAgentActions(r, decision.actions, {
          channel: 'autonomous',
          speaker: chosen.sightedPlayerPos ?? null,
          now: Date.now(),
        });
      }
      if (decision.goToPlace) {
        const target = resolveResidentLandmark(decision.goToPlace, this.map);
        if (target && target.name !== r.areaName) {
          this.planResidentDestination(
            r,
            target.id,
            decision.activityLabel ?? `去${target.name}`,
          );
          this.pushLastAction(r, `溜达去${target.name}`);
        }
      }
      if (decision.mutter && now - r.lastSpokeAt >= 45_000) {
        r.lastSpokeAt = Date.now();
        // Record autonomous resident thoughts/events in private memory only; never push unsolicited chat spam
        r.memory.addMemory({
          kind: 'event',
          summary: `在${r.areaName}${r.activityLabel}时念叨：“${decision.mutter}”`,
          importance: 4,
        });
      }
      this.maybeRefreshLifeSummaryAsync(r, Date.now());
    } finally {
      this.releaseActionSlot(r, 'autonomous');
    }
  }

  private async tryAutonomousNpcChat(now: number): Promise<void> {
    if (this.isDormant(now)) return;
    const list = Array.from(this.residents.values()).filter(
      (r) => !r.moving && !r.thinking && !r.talkingToName,
    );
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.floor !== b.floor) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) > 210) continue;

        const pairKey = [a.profile.id, b.profile.id].sort().join('::');
        const nextAllowed = this.pairCooldowns.get(pairKey) ?? 0;
        if (now < nextAllowed) continue;

        this.pairCooldowns.set(pairKey, now + PAIR_COOLDOWN_MS);
        await this.runNpcConversation(a, b);
        return;
      }
    }
  }

  private faceEachOther(a: ResidentRuntime, b: ResidentRuntime): void {
    const isoA = this.toMeters(a.x, a.y);
    const isoB = this.toMeters(b.x, b.y);
    if (!a.seatSlotId) a.yawRad = Math.atan2(isoB.u - isoA.u, isoB.w - isoA.w);
    if (!b.seatSlotId) b.yawRad = Math.atan2(isoA.u - isoB.u, isoA.w - isoB.w);
  }

  /** Trigger a background NPC-to-NPC conversation (recorded to both residents' memories, never pushed to players). */
  async runNpcEncounterBetween(idA: string, idB: string): Promise<boolean> {
    const a = this.residents.get(idA);
    const b = this.residents.get(idB);
    if (!a || !b || a === b) return false;
    await this.runNpcConversation(a, b);
    return true;
  }

  private async runNpcConversation(a: ResidentRuntime, b: ResidentRuntime): Promise<void> {
    this.faceEachOther(a, b);
    const now = Date.now();
    a.talkingToName = b.profile.nickname;
    b.talkingToName = a.profile.nickname;
    a.talkingUntil = now + 45_000;
    b.talkingUntil = now + 45_000;

    const history: Array<{ speaker: string; text: string }> = [];
    const clockText = formatTownClock(this.getClockState(now));
    const lifeA = a.memory.getLifeState(now, this.day, this.minuteOfDay);
    const lifeB = b.memory.getLifeState(now, this.day, this.minuteOfDay);

    // Background NPC-to-NPC exchange never sets r.thinking so it never leaks a fake
    // "正在想怎么回你…" state to players or blocks direct human talk.
    try {
      // Turn 1: A opens casually to B (vents about hot life event / mini-arc when present!)
      const openPrompt = lifeA.obsession
        ? `（你们正好在${a.areaName}碰面，主动和${b.profile.nickname}打声招呼，顺口聊聊你此刻正挂念的事）`
        : `（你们正好在${a.areaName}碰面，主动和${b.profile.nickname}打声招呼聊两句）`;
      const openDecision = await this.llm.generateDialogue({
        resident: a.profile,
        retentionDays: a.memory.retentionDays,
        speakerName: b.profile.nickname,
        speakerIsHuman: false,
        utterance: openPrompt,
        clockText,
        areaName: a.areaName,
        activityLabel: a.activityLabel,
        relationship: a.memory.getRelationship(b.profile.id, b.profile.nickname),
        memories: a.memory.retrieve(b.profile.nickname, b.profile.id, 4),
        askedBeyondRetention: false,
        recentTurns: [],
        lifeState: lifeA,
      });
      if (this.closed) return;
      a.lastSpokeAt = Date.now();
      history.push({ speaker: a.profile.nickname, text: openDecision.speech });

      // Turn 2: B replies to A
      const replyDecision = await this.llm.generateDialogue({
        resident: b.profile,
        retentionDays: b.memory.retentionDays,
        speakerName: a.profile.nickname,
        speakerIsHuman: false,
        utterance: openDecision.speech,
        clockText,
        areaName: b.areaName,
        activityLabel: b.activityLabel,
        relationship: b.memory.getRelationship(a.profile.id, a.profile.nickname),
        memories: b.memory.retrieve(openDecision.speech, a.profile.id, 4),
        askedBeyondRetention: false,
        recentTurns: history,
        lifeState: lifeB,
      });
      if (this.closed) return;
      b.lastSpokeAt = Date.now();

      // Persist full NPC-to-NPC exchange in backend memories so players only learn about it if they ask
      const aSummary =
        openDecision.memorySummary ??
        `在${a.areaName}遇到${b.profile.nickname}聊了几句：我说“${openDecision.speech.slice(0, 50)}”，${b.profile.nickname}回“${replyDecision.speech.slice(0, 50)}”`;
      const bSummary =
        replyDecision.memorySummary ??
        `在${b.areaName}遇到${a.profile.nickname}聊了几句：${a.profile.nickname}说“${openDecision.speech.slice(0, 50)}”，我回“${replyDecision.speech.slice(0, 50)}”`;
      this.recordOutcome(a, b.profile.id, b.profile.nickname, {
        ...openDecision,
        memorySummary: aSummary,
      });
      this.recordOutcome(b, a.profile.id, a.profile.nickname, {
        ...replyDecision,
        memorySummary: bSummary,
      });

      // Organic street gossip propagation (0 extra tokens!): salient life twists become secondhand rumors
      this.recordSecondhandGossip(b, a, lifeA);
      this.recordSecondhandGossip(a, b, lifeB);
    } finally {
      a.talkingUntil = Date.now() + 8_000;
      b.talkingUntil = Date.now() + 8_000;
      this.hooks.onResidentsDirty();
    }
  }

  private recordOutcome(
    r: ResidentRuntime,
    partnerId: string,
    partnerName: string,
    decision: {
      privateNote: string | null;
      memorySummary: string | null;
      importance: number;
      affinityDelta: number;
      faceDelta: number;
      addFavor: string | null;
    },
  ): void {
    if (decision.memorySummary || decision.privateNote) {
      r.memory.addMemory({
        kind: 'conversation',
        partnerId,
        partnerName,
        summary: decision.memorySummary ?? `和${partnerName}聊了几句`,
        privateNote: decision.privateNote,
        importance: decision.importance,
      });
    }
    r.memory.applyRelationshipDelta({
      targetId: partnerId,
      targetName: partnerName,
      affinityDelta: decision.affinityDelta,
      faceDelta: decision.faceDelta,
      addFavor: decision.addFavor,
    });
  }

  private recordSecondhandGossip(
    listener: ResidentRuntime,
    speaker: ResidentRuntime,
    life: ResidentLifeState,
  ): void {
    if (!life.obsession || life.obsessionImportance < 7) return;
    const rumor = buildSecondhandGossip(speaker.profile.nickname, life.obsessionKey, life.obsession);
    const isGossipHub =
      listener.profile.id === 'res_zhang_niangniang' ||
      listener.profile.id === 'res_wang_laoban';
    listener.memory.addGossipIfNew({
      sourceId: speaker.profile.id,
      sourceName: speaker.profile.nickname,
      dedupToken: life.obsessionKey ?? rumor.slice(0, 20),
      summary: rumor,
      importance: isGossipHub ? 9 : 7,
    });
  }

  private resolvePositionLandmark(
    pos: { x: number; y: number; floor: number } | null | undefined,
  ): Landmark | null {
    if (!pos) return null;
    const bldg = findBuildingFloorAtPoint(pos.x, pos.y, this.map);
    if (bldg) {
      const sameFloor = this.map.landmarks.filter(
        (l) => l.buildingId === bldg.buildingId && l.floor === pos.floor,
      );
      const pool =
        sameFloor.length > 0
          ? sameFloor
          : this.map.landmarks.filter((l) => l.buildingId === bldg.buildingId);
      if (pool.length > 0) {
        return pool.reduce((best, cur) =>
          Math.hypot(cur.x - pos.x, cur.y - pos.y) < Math.hypot(best.x - pos.x, best.y - pos.y)
            ? cur
            : best,
        );
      }
    }
    const floorLandmarks = this.map.landmarks.filter((l) => l.floor === pos.floor);
    if (floorLandmarks.length === 0) return null;
    return floorLandmarks.reduce((best, cur) =>
      Math.hypot(cur.x - pos.x, cur.y - pos.y) < Math.hypot(best.x - pos.x, best.y - pos.y)
        ? cur
        : best,
    );
  }

  private resolveCommitmentDestination(params: {
    commitPlace: string | null;
    strongHumanRequest: boolean;
    withinActiveHours: boolean;
    fullSpeech: string;
    utterance: string;
    recentTurns: Array<{ speaker: string; text: string }>;
    speakerPos: { x: number; y: number; floor: number } | null;
    speakerLandmark: Landmark | null;
  }):
    | {
        kind: 'landmark';
        landmark: Landmark;
        source: 'llm' | 'speech_fallback' | 'strong_request';
      }
    | {
        kind: 'player';
        point: { x: number; y: number; floor: number };
        fallbackLandmark: Landmark | null;
        source: 'llm' | 'speech_fallback' | 'strong_request';
      }
    | {
        kind: 'nearby_move';
        run: boolean;
        source: 'llm' | 'speech_fallback' | 'strong_request';
      }
    | null {
    const RELATIVE_PLACE_RE =
      /对方位置|对方那|你那|他那|那边|这边|过来|找你|楼下|楼上|外面|外头|门口|东门|西门|南门|北门|出来|见你/;
    const NEARBY_MOVE_RE =
      /附近活动|附近(?:走|跑|逛|转)|跑[几两]步|走[几两]步|小跑|慢跑|转一圈|活动一下|动一[下动]/;
    const COME_TO_PLAYER_RE =
      /出来|下来|上来|过来|来找我|找我|在外面|在外头|在门口|在楼下|在楼上|见一面|出来一下|下来一下/;

    // 1. Explicit structured commitPlace from LLM
    if (params.commitPlace) {
      if (NEARBY_MOVE_RE.test(params.commitPlace)) {
        return {
          kind: 'nearby_move',
          run: /跑/.test(`${params.commitPlace} ${params.utterance}`),
          source: 'llm',
        };
      }
      if (RELATIVE_PLACE_RE.test(params.commitPlace)) {
        if (params.speakerPos) {
          return {
            kind: 'player',
            point: params.speakerPos,
            fallbackLandmark: params.speakerLandmark,
            source: 'llm',
          };
        }
        if (params.speakerLandmark) {
          return { kind: 'landmark', landmark: params.speakerLandmark, source: 'llm' };
        }
      }
      const direct = resolveResidentLandmark(params.commitPlace, this.map);
      if (direct) {
        // LLM 在微信里常顺手抄写 speakerLocationName；只要玩家话里没点具体地标且该地标就在玩家附近，就走向玩家真实坐标
        const utteranceLandmark = resolveResidentLandmark(params.utterance, this.map);
        const nearPlayer =
          params.speakerPos !== null &&
          direct.floor === params.speakerPos.floor &&
          Math.hypot(direct.x - params.speakerPos.x, direct.y - params.speakerPos.y) <=
            35 * this.pxPerMeter();
        if (
          params.speakerPos &&
          !utteranceLandmark &&
          (nearPlayer || params.speakerLandmark?.id === direct.id)
        ) {
          return {
            kind: 'player',
            point: params.speakerPos,
            fallbackLandmark: direct,
            source: 'llm',
          };
        }
        return { kind: 'landmark', landmark: direct, source: 'llm' };
      }
    }

    // 2. Strong human insistence (during 07:00-23:00) or deterministic verbal-promise safety net
    const speech = params.fullSpeech;
    const forcedByStrong = Boolean(params.strongHumanRequest && params.withinActiveHours);
    if (!forcedByStrong) {
      const REFUSAL_RE =
        /(?<!哪能|怎能|怎么会|不可能|不会)(?:不去|不去了|不出来|不过去|不下来|不跑)|去不了|来不了|出不来|没空|走不开|改天|下次|明天再|算了|太远了|懒得去|懒得动|待会再说|再说吧|太晚了|都睡了|不方便出去/;
      if (REFUSAL_RE.test(speech)) return null;

      const SELF_DEPART_RE =
        /(?:马上|立刻|现在|这哈|这就|待会|一会儿|等下|等哈|等我|忙完|弄完|理完|理到一半|收拾|甩了|喝完|做完).{0,16}(?:就?绕?过去|就?绕?过来|就?出来|就?出去|就?下来|就?上去|就?来|就?去|出发|动身|下楼|上楼|跑[几两]步|走[几两]步)|(?:行吧|好吧|好的|行|成|可以|没问题)[，,、\s]*(?:我)?(?:这就|马上|现在|待会|一会儿|等下|(?:\d{1,2}|[一二两三四五六七八九十])\s*分钟)?[，,、\s]*(?:我)?(?:从.{1,10})?(?:绕?过去|绕?过来|出来|出去|下楼|上楼|下来|上去|跑[几两]步|走[几两]步|来找你|去)|来了来了|这就来|这就去|这就出来|马上来|马上到|马上过去|马上出来|马上下来|甩了就过去|哪能不去|已经出门|出门了|走了走了|我(?:这就|这哈|现在|待会|一会儿|马上|等下|先)(?:从.{1,10})?(?:绕?过去|绕?过来|出来|出去|下楼|上楼|下来|上去|去那|来找你|找你)|我(?:从.{1,10})?(?:绕过去|绕过来|过去找你|过来找你|来找你)|(?:\d{1,2}|[一二两三四五六七八九十])\s*分钟.{0,14}(?:出发|绕?过去|绕?过来|出来|出去|下来|下楼|上去|上楼|到|去|来)/;
      // 玩家明确喊「过来/找我」且街坊自称「到了/在找你」时，若实际隔墙或未到跟前，仍补发走向玩家坐标
      const claimedArrivedForPlayer =
        params.speakerPos !== null &&
        COME_TO_PLAYER_RE.test(params.utterance) &&
        /到了|刚拐进|在门口|在路上|找过去|找你/.test(speech);
      if (!SELF_DEPART_RE.test(speech) && !claimedArrivedForPlayer) return null;
    }

    const source: 'speech_fallback' | 'strong_request' = forcedByStrong
      ? 'strong_request'
      : 'speech_fallback';
    const fromUtterance = resolveResidentLandmark(params.utterance, this.map);
    if (NEARBY_MOVE_RE.test(params.utterance) && !fromUtterance) {
      return {
        kind: 'nearby_move',
        run: /跑/.test(`${params.utterance} ${speech}`),
        source,
      };
    }
    const utteranceNearPlayer =
      !fromUtterance ||
      (params.speakerPos !== null &&
        fromUtterance.floor === params.speakerPos.floor &&
        Math.hypot(fromUtterance.x - params.speakerPos.x, fromUtterance.y - params.speakerPos.y) <=
          30 * this.pxPerMeter());
    if (params.speakerPos && COME_TO_PLAYER_RE.test(params.utterance) && utteranceNearPlayer) {
      return {
        kind: 'player',
        point: params.speakerPos,
        fallbackLandmark: params.speakerLandmark,
        source,
      };
    }
    if (fromUtterance) return { kind: 'landmark', landmark: fromUtterance, source };

    if (
      params.speakerPos &&
      /来找你|找你|绕过去|绕过来|出来|下楼|下来/.test(speech)
    ) {
      return {
        kind: 'player',
        point: params.speakerPos,
        fallbackLandmark: params.speakerLandmark,
        source,
      };
    }

    const fromSpeech = resolveResidentLandmark(speech, this.map);
    if (fromSpeech) return { kind: 'landmark', landmark: fromSpeech, source };

    for (let i = params.recentTurns.length - 1; i >= 0; i--) {
      const fromTurn = resolveResidentLandmark(params.recentTurns[i].text, this.map);
      if (fromTurn) return { kind: 'landmark', landmark: fromTurn, source };
    }
    if (params.speakerPos) {
      return {
        kind: 'player',
        point: params.speakerPos,
        fallbackLandmark: params.speakerLandmark,
        source,
      };
    }
    if (params.speakerLandmark) {
      return { kind: 'landmark', landmark: params.speakerLandmark, source };
    }
    return null;
  }

  private executeCommitmentDeparture(
    r: ResidentRuntime,
    commitment: PendingCommitment,
    nowMs: number,
  ): void {
    r.talkingToName = null;
    r.talkingUntil = 0;
    r.actionPose = null;
    r.commitmentUntilMs = Math.max(r.commitmentUntilMs, nowMs + commitment.stayMinutes * 60_000);

    if (commitment.kind === 'nearby_move') {
      console.info(
        `[resident:commit] ${r.profile.nickname} nearby move (${commitment.activityLabel}${commitment.urgent ? ', running' : ''})`,
      );
      this.planResidentNearbyMove(r, commitment.activityLabel, Boolean(commitment.urgent));
      return;
    }

    if (commitment.kind === 'player') {
      const livePos = commitment.targetAccountId
        ? this.hooks.getPlayerPosition?.(commitment.targetAccountId)
        : null;
      const pt = livePos ?? commitment.fallbackPoint;
      if (pt) {
        const nearLm = this.resolvePositionLandmark(pt);
        r.hurrying = Boolean(
          commitment.urgent || Math.hypot(pt.x - r.x, pt.y - r.y) > HURRY_DISTANCE_PX,
        );
        console.info(
          `[resident:commit] ${r.profile.nickname} departing -> ${commitment.partnerName} (${Math.round(pt.x)},${Math.round(pt.y)} ${pt.floor}F${r.hurrying ? ', hurrying' : ''})`,
        );
        if (r.activeWalk) {
          this.cancelActiveWalk(r, '');
        }
        r.summonedOutdoorsUntilMs = Math.max(
          r.summonedOutdoorsUntilMs,
          nowMs + commitment.stayMinutes * 60_000,
        );
        const moved = this.planResidentToPoint(
          r,
          pt,
          nearLm?.name ?? commitment.landmarkName,
          commitment.activityLabel,
          commitment.landmarkId,
        );
        if (moved && commitment.targetAccountId) {
          r.activeWalk = {
            kind: 'player',
            targetId: commitment.targetAccountId,
            targetName: commitment.partnerName,
            floor: pt.floor,
            destX: r.destX,
            destY: r.destY,
            lastRepathAt: nowMs,
            awaitingPromise: false,
            stopLossM: 0,
          };
        }
        return;
      }
      if (!commitment.landmarkId) return;
    }

    if (!commitment.landmarkId) return;
    const endTotal = this.day * 1440 + this.minuteOfDay + commitment.stayMinutes;
    r.memory.updateLifeState(
      {
        overrideLandmarkId: commitment.landmarkId,
        overrideActivity: commitment.activityLabel,
        overrideUntilDay: Math.floor(endTotal / 1440),
        overrideUntilMinute: endTotal % 1440,
      },
      nowMs,
    );
    r.currentScheduleKey = `override_${commitment.landmarkId}_${commitment.activityLabel}`;
    const destLm = this.map.landmarks.find((l) => l.id === commitment.landmarkId);
    r.hurrying = Boolean(
      commitment.urgent ||
        (destLm && Math.hypot(destLm.x - r.x, destLm.y - r.y) > HURRY_DISTANCE_PX),
    );
    console.info(
      `[resident:commit] ${r.profile.nickname} departing -> ${commitment.landmarkName} (${commitment.activityLabel}${r.hurrying ? ', hurrying' : ''})`,
    );
    this.planResidentDestination(r, commitment.landmarkId, commitment.activityLabel);
  }

  private applyDialogueCommitment(
    r: ResidentRuntime,
    decision: DialogueDecision,
    partnerName: string,
    nowMs: number,
    context?: {
      accountId?: string;
      utterance: string;
      recentTurns: Array<{ speaker: string; text: string }>;
      speakerPos?: { x: number; y: number; floor: number } | null;
      speakerLandmark: Landmark | null;
    },
  ): boolean {
    // 真人明确要求跟随 / 喊停：优先于任何赴约逻辑（关系不对付的街坊可以拒绝）
    if (context?.accountId) {
      const utterance = context.utterance ?? '';
      const hostile = r.memory.getFamiliarity(context.accountId) === '有点不对付';
      if (STOP_FOLLOW_RE.test(utterance) || decision.stopFollow) {
        r.followAccountId = null;
        this.hooks.onResidentsDirty();
      } else if ((FOLLOW_RE.test(utterance) || decision.followPlayer) && !hostile) {
        this.startFollowing(r, context.accountId, partnerName, nowMs);
        return true;
      }
    }

    const withinActiveHours = this.isActiveCommitmentHours();
    if (!withinActiveHours && !decision.commitPlace) {
      return false;
    }
    const fullSpeech =
      decision.bubbles && decision.bubbles.length > 0
        ? decision.bubbles.join(' ')
        : decision.speech;
    let resolved = this.resolveCommitmentDestination({
      commitPlace: decision.commitPlace ?? null,
      strongHumanRequest: Boolean(decision.strongHumanRequest),
      withinActiveHours,
      fullSpeech,
      utterance: context?.utterance ?? '',
      recentTurns: context?.recentTurns ?? [],
      speakerPos: context?.speakerPos ?? null,
      speakerLandmark: context?.speakerLandmark ?? null,
    });
    if (!resolved) return false;

    if (resolved.kind === 'landmark') {
      const lm = resolved.landmark;
      if (r.floor === lm.floor && Math.hypot(r.x - lm.x, r.y - lm.y) <= 120) {
        return false;
      }
    } else if (resolved.kind === 'player') {
      const pt = resolved.point;
      if (
        r.floor === pt.floor &&
        Math.hypot(r.x - pt.x, r.y - pt.y) <= 120 &&
        !this.isBuildingBetween(r.x, r.y, pt.x, pt.y)
      ) {
        if (/跑|走|动|转/.test(context?.utterance ?? '')) {
          resolved = {
            kind: 'nearby_move',
            run: /跑/.test(context?.utterance ?? ''),
            source: resolved.source,
          };
        } else {
          return false;
        }
      }
    }

    let delayMin = Math.max(0, Math.min(10, Math.round(decision.commitDelayMinutes ?? 0)));
    if (delayMin === 0) {
      const spokenMin = extractSpeechDelayMinutes(fullSpeech);
      if (spokenMin > 0) {
        delayMin = spokenMin;
      } else if (
        resolved.source === 'speech_fallback' &&
        /忙完|弄完|理到一半|理完|甩了就|喝完|收拾|待会|一会儿|等下|等哈/.test(fullSpeech) &&
        !/这哈就|现在就|立刻/.test(fullSpeech)
      ) {
        delayMin = 1;
      }
    }

    const defaultLabel =
      resolved.kind === 'landmark'
        ? `去${resolved.landmark.name}`
        : resolved.kind === 'nearby_move'
          ? resolved.run
            ? '附近慢跑几步'
            : '附近走动一下'
          : `去找${partnerName}`;
    const activityLabel = (decision.commitActivity?.trim() || defaultLabel).slice(0, 14);
    const commitment: PendingCommitment =
      resolved.kind === 'landmark'
        ? {
            kind: 'landmark',
            landmarkId: resolved.landmark.id,
            landmarkName: resolved.landmark.name,
            activityLabel,
            departAtMs: nowMs + delayMin * 60_000,
            stayMinutes: 30,
            partnerName,
            urgent: Boolean(decision.strongHumanRequest),
          }
        : resolved.kind === 'nearby_move'
          ? {
              kind: 'nearby_move',
              landmarkId: null,
              landmarkName: r.areaName,
              activityLabel,
              departAtMs: nowMs + delayMin * 60_000,
              stayMinutes: 2,
              partnerName,
              urgent: resolved.run,
            }
          : {
              kind: 'player',
              landmarkId: resolved.fallbackLandmark?.id ?? null,
              landmarkName: resolved.fallbackLandmark?.name ?? `${partnerName}那儿`,
              targetAccountId: context?.accountId,
              fallbackPoint: resolved.point,
              activityLabel,
              departAtMs: nowMs + delayMin * 60_000,
              stayMinutes: 15,
              partnerName,
              urgent: Boolean(decision.strongHumanRequest),
            };

    if (delayMin <= 0) {
      r.pendingCommitment = null;
      this.executeCommitmentDeparture(r, commitment, nowMs);
    } else {
      r.pendingCommitment = commitment;
      r.commitmentUntilMs = commitment.departAtMs + commitment.stayMinutes * 60_000;
      r.activityLabel = `${delayMin}分钟后出发`.slice(0, 14);
      this.hooks.onResidentsDirty();
      console.info(
        `[resident:commit] ${r.profile.nickname} scheduled -> ${commitment.landmarkName} (${commitment.kind}) in ${delayMin}m (${resolved.source})`,
      );
    }
    return true;
  }

  private applyDialogueLifeEffect(
    r: ResidentRuntime,
    decision: DialogueDecision,
    nowMs: number,
    helperName?: string,
  ): void {
    if (!decision.moodShift && !decision.resolveObsession) return;
    if (decision.resolveObsession) {
      const prevLife = r.memory.getLifeState(nowMs, this.day, this.minuteOfDay);
      const hadObsession = Boolean(prevLife.obsession);
      const prevLandmark = prevLife.overrideLandmarkId;
      r.memory.updateLifeState(
        {
          mood: decision.moodShift ?? 'happy',
          moodUntilMs: nowMs + 90 * 60_000,
          obsession: null,
          obsessionKey: null,
          obsessionImportance: 0,
          obsessionUntilMs: 0,
          overrideLandmarkId: null,
          overrideActivity: null,
          overrideUntilDay: 0,
          overrideUntilMinute: 0,
        },
        nowMs,
      );
      r.currentScheduleKey = '';
      if (hadObsession && helperName) {
        this.publishFeedPost(
          buildResolvedFeedPost(
            r.profile.id,
            r.profile.nickname,
            helperName,
            r.areaName,
            prevLandmark,
          ),
        );
      }
      return;
    }
    if (decision.moodShift) {
      r.memory.updateLifeState(
        {
          mood: decision.moodShift,
          moodUntilMs: decision.moodShift === 'calm' ? 0 : nowMs + 90 * 60_000,
        },
        nowMs,
      );
    }
  }

  /**
   * Unified 3-Tool ReAct Episode Runner (ADR 0019):
   * Shared by face-to-face human talk (`channel: 'face'`) and phone chat (`channel: 'phone'`).
   * Uses `tier: 'chat'` + `lane: 'human'` with append-only prefix-cached tool turns (max 3 steps / 45s cap).
   */
  private async runHumanReActEpisode(params: {
    r: ResidentRuntime;
    channel: 'face' | 'phone';
    triggerKind: string;
    accountId: string;
    displayName: string;
    utterance: string;
    speaker: { accountId: string; displayName: string; x: number; y: number; floor: number } | null;
    speakerLocationName: string | null;
    recentTurns: Array<{ speaker: string; text: string }>;
    phoneContext?: {
      threadTitle: string;
      isGroup: boolean;
      groupMemberNames: string[];
      urlReading: UrlReadResult | null;
    };
    speakChannel?: ChatChannel;
    signal?: AbortSignal;
    now: number;
  }): Promise<{ decision: DialogueDecision; hadObsession: boolean; aborted: boolean }> {
    const { r, channel, accountId, displayName, utterance, now } = params;
    const memories = r.memory.retrieve(utterance, accountId, 6, now);
    const askedBeyondRetention = mentionsBeyondRetention(utterance, r.memory.retentionDays);
    const rel = r.memory.getRelationship(accountId, displayName);
    const lifeState = r.memory.getLifeState(now, this.day, this.minuteOfDay);
    const hadObsession = Boolean(lifeState.obsession);
    const romanceContext = this.buildRomanceContext(r, accountId, now);
    const lifeSummary = r.memory.getLifeSummary()?.summary ?? null;

    const initialFrame = this.buildPerceptionFrame(r, {
      now,
      triggerSummary:
        channel === 'phone'
          ? `手机「${params.phoneContext?.threadTitle ?? '微聊'}」里${displayName}发来消息`
          : `真人${displayName}当面对你说话`,
      speaker: channel === 'face' ? params.speaker : null,
      freshVision: channel === 'face',
    });
    const perceptionText = formatPerceptionFrame(initialFrame);

    const allowWebSearch =
      r.profile.cognitive.lookupStyle !== 'no_phone' && !params.phoneContext?.urlReading;
    const allowWalkObserve = channel === 'face';

    const userPrompt = this.llm.buildDialogueUserPrompt({
      resident: r.profile,
      retentionDays: r.memory.retentionDays,
      lifeSummary,
      speakerName: displayName,
      speakerLocationName: params.speakerLocationName,
      withinActiveHours: this.isActiveCommitmentHours(),
      utterance,
      clockText: initialFrame.clockText,
      areaName: r.areaName,
      activityLabel: r.activityLabel,
      relationship: rel,
      memories,
      askedBeyondRetention,
      recentTurns: params.recentTurns,
      lifeState,
      perceptionFrameText: perceptionText,
      allowWebSearch,
      allowWalkObserve,
      romanceContext,
      phoneContext: params.phoneContext,
    });

    const fallbackInput = {
      resident: r.profile,
      speakerName: displayName,
      areaName: r.areaName,
      askedBeyondRetention,
      lifeState,
      phoneContext: params.phoneContext,
    };

    if (!this.llm.enabled) {
      return {
        decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
        hadObsession,
        aborted: false,
      };
    }

    const episodeDeadline = Date.now() + REACT_EPISODE_TIMEOUT_MS;
    const messages: ChatTurnMessage[] = [{ role: 'user', content: userPrompt }];
    let holdSpoken = false;
    let observedOnce = false;
    let searchedOnce = false;

    const emitHoldSpeech = (content: string) => {
      if (holdSpoken || !content) return;
      holdSpoken = true;
      r.lastSpokeAt = Date.now();
      this.hooks.onResidentSpeak({
        residentId: r.profile.id,
        displayName: r.profile.nickname,
        channel: params.speakChannel ?? 'whisper',
        floor: r.floor,
        x: r.x,
        y: r.y,
        content,
        targetAccountId: accountId,
        targetName: displayName,
      });
    };

    for (let step = 0; step < REACT_MAX_STEPS; step++) {
      if (params.signal?.aborted || this.closed) {
        return {
          decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
          hadObsession,
          aborted: true,
        };
      }

      const remainingMs = episodeDeadline - Date.now();
      const forceTerminal = step === REACT_MAX_STEPS - 1 || remainingMs <= 6_000;
      const stepRes = await this.llm.runAgentToolStep({
        resident: r.profile,
        retentionDays: r.memory.retentionDays,
        messages,
        tier: 'chat',
        lane: 'human',
        priority: 10,
        triggerKind: `${params.triggerKind}#${step + 1}`,
        speakerName: displayName,
        speakerIsHuman: true,
        utterance,
        areaName: r.areaName,
        isPhone: channel === 'phone',
        hasUrlReading: Boolean(params.phoneContext?.urlReading),
        allowWebSearch: !forceTerminal && allowWebSearch && !searchedOnce,
        allowWalkObserve: !forceTerminal && allowWalkObserve && !observedOnce,
        hasRomanceFields: Boolean(romanceContext?.eligible),
        signal: params.signal,
      });

      if (params.signal?.aborted || this.closed) {
        return {
          decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
          hadObsession,
          aborted: true,
        };
      }

      if (!stepRes) {
        return {
          decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
          hadObsession,
          aborted: false,
        };
      }

      if (stepRes.metrics) {
        const speechForLog =
          stepRes.kind === 'perform_turn'
            ? stepRes.decision.speech
            : stepRes.holdSpeech || null;
        r.memory.recordDecisionLog({
          triggerKind: `${params.triggerKind}#${step + 1}`,
          model: stepRes.metrics.model,
          tier: stepRes.metrics.tier,
          promptTokens: stepRes.metrics.promptTokens,
          cacheHitTokens: stepRes.metrics.cacheHitTokens,
          thinkingTokens: stepRes.metrics.thinkingTokens,
          completionTokens: stepRes.metrics.completionTokens,
          latencyMs: stepRes.metrics.latencyMs,
          tools: [
            stepRes.kind,
            ...(stepRes.kind === 'perform_turn' && stepRes.decision.actions
              ? stepRes.decision.actions.map((a) => `act:${a.type}`)
              : []),
          ],
          speech: speechForLog,
          error: stepRes.metrics.error ?? null,
          perceptionPreview: step === 0 ? perceptionText : null,
        });
      }

      if (stepRes.kind === 'perform_turn') {
        return { decision: stepRes.decision, hadObsession, aborted: false };
      }

      if (stepRes.kind === 'phone_search') {
        searchedOnce = true;
        let toolOutput: string;
        if (r.profile.cognitive.lookupStyle === 'no_phone') {
          toolOutput = '你平时不用手机上网查资料，请直接凭生活经验通过 perform_turn 回答对方。';
        } else {
          const lookupMode: 'phone' | 'think' = stepRes.lookupMode === 'think' ? 'think' : 'phone';
          r.actionPose = lookupMode;
          this.hooks.onResidentsDirty();
          if (channel === 'face') emitHoldSpeech(stepRes.holdSpeech);

          const maybeUrl = extractFirstHttpUrl(stepRes.query);
          if (maybeUrl) {
            const urlRes = await this.urlReader(maybeUrl).catch(() => null);
            this.pushLastAction(r, '看了网页链接');
            toolOutput = urlRes?.ok
              ? `网页标题：${urlRes.title ?? '无'}\n正文摘要：${(urlRes.excerpt ?? '').slice(0, 600)}`
              : `网页暂时打不开（${urlRes?.reason ?? '网络异常'}），请自然说明没刷出来并用 perform_turn 回复。`;
          } else {
            const hits = await this.webSearch(stepRes.query, 4).catch(() => []);
            this.pushLastAction(r, `查了“${stepRes.query.slice(0, 14)}”`);
            toolOutput =
              hits.length > 0
                ? hits
                    .map((h, idx) => `${idx + 1}. ${h.title}：${h.snippet.slice(0, 140)}`)
                    .join('\n')
                : `没查到“${stepRes.query}”的明确结果，请自然说句没查明白并用 perform_turn 回复。`;
          }
        }

        if (params.signal?.aborted) {
          return {
            decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
            hadObsession,
            aborted: true,
          };
        }

        messages.push(stepRes.assistantMessage);
        if (stepRes.toolCallId) {
          messages.push({
            role: 'tool',
            tool_call_id: stepRes.toolCallId,
            content: `${toolOutput}\n（现在请直接调用 perform_turn 完成回复与结算。）`,
          });
        } else {
          messages.push({
            role: 'user',
            content: `【查证结果】\n${toolOutput}\n请直接输出最终 perform_turn JSON 完成回复与结算。`,
          });
        }
        continue;
      }

      if (stepRes.kind === 'walk_and_observe') {
        let toolOutput: string;
        if (channel === 'phone') {
          toolOutput = '当前是手机微聊，不用当场走去观察；如果要赴约请直接在 perform_turn 里填 commitLandmark。';
        } else if (observedOnce) {
          toolOutput = '本回合已经走过去观察过一次了，请直接调用 perform_turn 回复对方。';
        } else {
          observedOnce = true;
          const resolved = this.resolveActionTarget(stepRes.target, params.speaker);
          if (!resolved) {
            toolOutput = `没找到目标“${stepRes.target}”，请直接调用 perform_turn 回复对方。`;
          } else {
            emitHoldSpeech(stepRes.holdSpeech);
            const walkBudgetMs = Math.max(4_000, Math.min(22_000, episodeDeadline - Date.now() - 8_000));
            const outcome = await this.startTrackedWalk(r, resolved, {
              maxDistM: WALK_AND_OBSERVE_MAX_M,
              awaitArrival: true,
              timeoutMs: walkBudgetMs,
              signal: params.signal,
            });
            if (params.signal?.aborted) {
              return {
                decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
                hadObsession,
                aborted: true,
              };
            }
            const postFrame = this.buildPerceptionFrame(r, {
              now: Date.now(),
              triggerSummary: outcome.arrived
                ? `刚走到${resolved.name}观察了一圈，现在向${displayName}汇报所见`
                : `尝试走去${resolved.name}未果（${outcome.reason}），现在回复${displayName}`,
              speaker: params.speaker,
              freshVision: true,
            });
            toolOutput = `${outcome.reason}\n此刻新的感知帧：\n${formatPerceptionFrame(postFrame)}\n（现在请直接调用 perform_turn 给出最终回复与结算。）`;
          }
        }

        messages.push(stepRes.assistantMessage);
        if (stepRes.toolCallId) {
          messages.push({
            role: 'tool',
            tool_call_id: stepRes.toolCallId,
            content: toolOutput,
          });
        } else {
          messages.push({
            role: 'user',
            content: `【走近观察结果】\n${toolOutput}\n请直接输出最终 perform_turn JSON 完成回复与结算。`,
          });
        }
      }
    }

    return {
      decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
      hadObsession,
      aborted: false,
    };
  }

  /**
   * Direct human-to-resident conversation (hard-passthrough, never blocked by autonomous budget).
   * - Layer 0 (0-token reflex): immediately stops walking, turns toward human, shows thinking state.
   * - Q2 follow-up interruption: cancels any in-flight turn / un-spoken walk and silently merges follow-up.
   * - Q8/Q9: executes 3-tool ReAct Episode with moving-target stop-loss and ordered actions.
   */
  async handleHumanTalk(params: {
    accountId: string;
    displayName: string;
    residentId: string;
    utterance: string;
    speakerX: number;
    speakerY: number;
    speakerFloor: number;
    channel?: ChatChannel;
  }): Promise<{
    ok: boolean;
    error?: string;
    speech?: string;
    familiarity?: FamiliarityLabel;
  }> {
    this.markHumanActivity();
    const channel: ChatChannel = params.channel ?? 'whisper';
    const maxRange = channel === 'nearby' ? CHAT_NEARBY_RADIUS_PX : CHAT_WHISPER_RADIUS_PX;
    const r = this.residents.get(params.residentId);
    if (!r) return { ok: false, error: '没找到这位街坊' };
    if (r.floor !== params.speakerFloor) {
      return { ok: false, error: `${r.profile.nickname}在 ${r.floor}F，先上楼再聊吧` };
    }
    if (Math.hypot(r.x - params.speakerX, r.y - params.speakerY) > maxRange) {
      return { ok: false, error: `离${r.profile.nickname}有点远，再走近点吧` };
    }

    const reflexAtMs = Date.now();

    // Q2: Follow-up interruption — abort in-flight turn & un-spoken walk, silently merge utterances within 15s
    if (r.activeTurnAbort) {
      r.activeTurnAbort.abort();
      r.activeTurnAbort = null;
    }
    if (r.activeWalk) {
      this.cancelActiveWalk(r, '对方又说话了，先停下听');
    }
    r.activeTurnSeq += 1;
    const mySeq = r.activeTurnSeq;
    const abortController = new AbortController();
    r.activeTurnAbort = abortController;

    const recentBurst = r.pendingHumanUtterances.filter(
      (u) => u.accountId === params.accountId && reflexAtMs - u.at <= 15_000,
    );
    recentBurst.push({
      accountId: params.accountId,
      displayName: params.displayName,
      text: params.utterance,
      at: reflexAtMs,
    });
    r.pendingHumanUtterances = recentBurst.slice(-3);
    const mergedUtterance =
      r.pendingHumanUtterances.length > 1
        ? r.pendingHumanUtterances
            .map((u, idx) => (idx === 0 ? u.text : `（紧接着又补了一句）${u.text}`))
            .join('；')
        : params.utterance;

    // Layer 0 (0-token reflex): immediate stop + smooth turn toward human + acquire highest priority slot
    this.acquireActionSlot(r, 'human_interaction');
    this.facePoint(r, params.speakerX, params.speakerY);
    r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, reflexAtMs + 2 * 60_000);
    r.route = [];
    r.waypoints = [];
    r.moving = false;
    r.thinking = true;
    r.talkingToName = params.displayName;
    r.talkingUntil = reflexAtMs + 45_000;
    this.recordAuditory(r, `${params.displayName}说：“${params.utterance.slice(0, 40)}”`, reflexAtMs);
    this.hooks.onResidentsDirty();

    const speakerInfo = {
      accountId: params.accountId,
      displayName: params.displayName,
      x: params.speakerX,
      y: params.speakerY,
      floor: params.speakerFloor,
    };

    let finalDecision: DialogueDecision;
    let hadObsession = false;
    let aborted = false;
    try {
      const speakerLandmark = this.resolvePositionLandmark(
        this.hooks.getPlayerPosition?.(params.accountId) ?? {
          x: params.speakerX,
          y: params.speakerY,
          floor: params.speakerFloor,
        },
      );
      const episode = await this.runHumanReActEpisode({
        r,
        channel: 'face',
        triggerKind: channel === 'nearby' ? 'nearby_talk' : 'human_talk',
        accountId: params.accountId,
        displayName: params.displayName,
        utterance: mergedUtterance,
        speaker: speakerInfo,
        speakerLocationName: speakerLandmark?.name ?? null,
        recentTurns: r.recentTurns.slice(-4),
        speakChannel: channel,
        signal: abortController.signal,
        now: reflexAtMs,
      });
      finalDecision = episode.decision;
      hadObsession = episode.hadObsession;
      aborted = episode.aborted;
    } catch (err) {
      if (isAbortError(err) || abortController.signal.aborted || mySeq !== r.activeTurnSeq) {
        aborted = true;
        finalDecision = this.llm.buildFallbackDialogueDecision({
          resident: r.profile,
          speakerName: params.displayName,
          areaName: r.areaName,
          askedBeyondRetention: false,
          lifeState: r.memory.getLifeState(reflexAtMs, this.day, this.minuteOfDay),
        });
      } else {
        throw err;
      }
    } finally {
      if (r.activeTurnSeq === mySeq) {
        r.actionPose = null;
        r.thinking = false;
        if (r.activeTurnAbort === abortController) {
          r.activeTurnAbort = null;
        }
        this.hooks.onResidentsDirty();
      }
    }

    // Superseded by a newer follow-up message: exit silently without emitting stale speech
    if (aborted || r.activeTurnSeq !== mySeq || this.closed) {
      return { ok: true };
    }

    // Clear merged burst once this turn takes ownership of replying
    r.pendingHumanUtterances = [];

    // Reflex minimum natural turn-to-speak gap (only pads if LLM answered faster than 600ms)
    const elapsedSinceReflex = Date.now() - reflexAtMs;
    if (elapsedSinceReflex < REFLEX_MIN_SPEECH_GAP_MS) {
      await new Promise((resolve) => setTimeout(resolve, REFLEX_MIN_SPEECH_GAP_MS - elapsedSinceReflex));
      if (r.activeTurnSeq !== mySeq || abortController.signal.aborted || this.closed) {
        return { ok: true };
      }
    }

    // Q9: If perform_turn explicitly puts `walkTo(player)` first while player is >3.5m away, walk closer
    // with moving-target stop-loss; if player walks >20m away, abort & cancel un-spoken face-to-face speech!
    let preWalkCancelledSpeech = false;
    const firstAct = finalDecision.actions?.[0];
    let skipWalkToInActions = false;
    if (firstAct?.type === 'walkTo') {
      const target = this.resolveActionTarget(firstAct.target, speakerInfo);
      if (target && target.kind === 'player' && target.floor === r.floor) {
        const distM = Math.hypot(target.x - r.x, target.y - r.y) / this.pxPerMeter();
        if (distM > 3.5 && distM <= WALK_CHASE_STOP_LOSS_M) {
          skipWalkToInActions = true;
          const outcome = await this.startTrackedWalk(r, target, {
            maxDistM: WALK_CHASE_STOP_LOSS_M,
            awaitArrival: true,
            timeoutMs: 12_000,
            signal: abortController.signal,
          });
          if (r.activeTurnSeq !== mySeq || abortController.signal.aborted || this.closed) {
            return { ok: true };
          }
          if (!outcome.arrived) {
            preWalkCancelledSpeech = true;
          }
        }
      }
    }

    const finishedAt = Date.now();
    this.executeAgentActions(r, finalDecision.actions, {
      channel: 'face',
      speaker: speakerInfo,
      now: finishedAt,
      skipWalkTo: skipWalkToInActions,
    });

    if (preWalkCancelledSpeech) {
      // Q9 stop-loss triggered: do not emit un-spoken face-to-face speech into thin air
      this.releaseActionSlot(r, 'human_interaction');
      r.talkingToName = null;
      r.talkingUntil = 0;
      this.hooks.onResidentsDirty();
      return { ok: true };
    }

    r.lastSpokeAt = finishedAt;
    r.talkingUntil = finishedAt + 45_000;
    r.recentTurns = [
      ...r.recentTurns.slice(-4),
      { speaker: params.displayName, text: mergedUtterance },
      { speaker: r.profile.nickname, text: finalDecision.speech },
    ];

    this.applyDialogueLifeEffect(r, finalDecision, finishedAt, params.displayName);
    this.recordOutcome(r, params.accountId, params.displayName, finalDecision);
    const speakerPosAfter = this.hooks.getPlayerPosition?.(params.accountId) ?? {
      x: params.speakerX,
      y: params.speakerY,
      floor: params.speakerFloor,
    };
    const speakerLandmarkAfter = this.resolvePositionLandmark(speakerPosAfter);
    const committedMove = this.applyDialogueCommitment(
      r,
      finalDecision,
      params.displayName,
      finishedAt,
      {
        accountId: params.accountId,
        utterance: mergedUtterance,
        recentTurns: r.recentTurns.slice(-4),
        speakerPos: speakerPosAfter,
        speakerLandmark: speakerLandmarkAfter,
      },
    );
    this.applyRomanceOutcome({
      r,
      accountId: params.accountId,
      displayName: params.displayName,
      decision: finalDecision,
      resolvedObsessionBonus: Boolean(hadObsession && finalDecision.resolveObsession),
      isPublicGroup: false,
      skipDateMove: committedMove,
      nowMs: finishedAt,
    });
    const familiarity = r.memory.getFamiliarity(params.accountId);

    this.hooks.onResidentSpeak({
      residentId: r.profile.id,
      displayName: r.profile.nickname,
      channel,
      floor: r.floor,
      x: r.x,
      y: r.y,
      content: finalDecision.speech,
      targetAccountId: params.accountId,
      targetName: params.displayName,
    });
    this.hooks.onResidentsDirty();
    this.maybeRefreshLifeSummaryAsync(r, finishedAt);

    return { ok: true, speech: finalDecision.speech, familiarity };
  }

  /**
   * 真人当街大声说话（Q3）：
   * - 12m 内同楼层被直接点名（nickname/name）的街坊走硬直通，免筛选直接回应；
   * - 其余 12m 听众合并一次 routine-model `judgeNearbyRelevance` 批量筛选（带统一感知帧摘要），
   *   总共最多唤醒 3 位街坊（永不消耗自主预算）。
   */
  async handleHumanNearbyChat(params: {
    accountId: string;
    displayName: string;
    content: string;
    x: number;
    y: number;
    floor: number;
  }): Promise<void> {
    this.markHumanActivity();
    const now = Date.now();

    const namedResponders: ResidentRuntime[] = [];
    const listeners: Array<{ r: ResidentRuntime; affinity: number }> = [];
    for (const r of this.residents.values()) {
      if (r.floor !== params.floor) continue;
      if (Math.hypot(r.x - params.x, r.y - params.y) > CHAT_NEARBY_RADIUS_PX) continue;
      this.recordAuditory(r, `附近${params.displayName}大声说：“${params.content.slice(0, 36)}”`, now);
      const isNamed =
        params.content.includes(r.profile.nickname) || params.content.includes(r.profile.name);
      if (isNamed) {
        namedResponders.push(r);
        continue;
      }
      if (r.thinking) continue;
      const rel = r.memory.getRelationship(params.accountId, params.displayName);
      listeners.push({ r, affinity: rel.affinity });
    }

    const responderIds = namedResponders.slice(0, 3).map((r) => r.profile.id);
    const remainingSlots = Math.max(0, 3 - responderIds.length);

    if (remainingSlots > 0 && listeners.length > 0) {
      const speakerInfo = {
        accountId: params.accountId,
        displayName: params.displayName,
        x: params.x,
        y: params.y,
        floor: params.floor,
      };
      const verdicts = await this.llm.judgeNearbyRelevance({
        speakerName: params.displayName,
        utterance: params.content,
        clockText: formatTownClock(this.getClockState(now)),
        listeners: listeners.map(({ r, affinity }) => {
          const vis = this.speakerVisibility(r, speakerInfo);
          const frame = this.buildPerceptionFrame(r, {
            now,
            triggerSummary: `附近${Math.round(vis.distanceM)}m听到${params.displayName}大声说话`,
            speaker: speakerInfo,
          });
          return {
            residentId: r.profile.id,
            nickname: r.profile.nickname,
            occupation: r.profile.occupation,
            activityLabel: r.activityLabel,
            areaName: r.areaName,
            affinity,
            talkingToSpeaker: r.talkingToName === params.displayName,
            distanceM: vis.distanceM,
            seesSpeaker: vis.visible,
            speakerHiddenReason: vis.reason,
            perceptionSummary: formatPerceptionFrame(frame).replace(/\n/g, '｜').slice(0, 180),
          };
        }),
      });

      // 无关的人：不插话，但可能有个小动作（掏手机看 / 托腮琢磨）
      for (const v of verdicts) {
        if (v.relevant || !v.action) continue;
        const r = this.residents.get(v.residentId);
        if (!r) continue;
        r.actionPose = v.action;
        this.hooks.onResidentsDirty();
      }

      for (const v of verdicts.filter((item) => item.relevant).slice(0, remainingSlots)) {
        if (!responderIds.includes(v.residentId)) {
          responderIds.push(v.residentId);
        }
      }
    }

    if (responderIds.length === 0) return;

    await Promise.all(
      responderIds.map((residentId) =>
        this.handleHumanTalk({
          accountId: params.accountId,
          displayName: params.displayName,
          residentId,
          utterance: params.content,
          speakerX: params.x,
          speakerY: params.y,
          speakerFloor: params.floor,
          channel: 'nearby',
        }),
      ),
    );
  }

  /**
   * 0-Token natural group chat router:
   * - Explicit @mention or name call -> guaranteed reply (capped at MAX_MENTION_RESPONDERS = 3)
   * - Otherwise score members by active life events, expertise keywords, chatty hub role, & recent speakers
   *   and pick 1~2 natural responders so group chats never turn into 10-bot spam.
   */
  selectPhoneResponders(
    thread: PhoneThread,
    content: string,
    recentMsgs: PhoneMessage[],
    nowMs = Date.now(),
  ): { responderIds: string[]; explicitMentions: string[] } {
    // Real-player 1v1 chats and pure-human groups never trigger NPCs / LLM.
    if (thread.kind === 'player_dm') return { responderIds: [], explicitMentions: [] };
    const candidates = thread.memberIds
      .map((id) => this.residents.get(id))
      .filter((r): r is ResidentRuntime => Boolean(r && hasResidentPhone(r.profile)));

    if (candidates.length === 0) return { responderIds: [], explicitMentions: [] };
    if (thread.kind === 'dm') {
      return { responderIds: [candidates[0].profile.id], explicitMentions: [candidates[0].profile.id] };
    }

    const humanNames = (thread.playerMembers ?? [])
      .map((p) => p.displayName)
      .filter((name) => name.length > 0);
    const mentionsHuman = humanNames.some((name) => content.includes(`@${name}`));

    const explicit: string[] = [];
    for (const r of candidates) {
      const nick = r.profile.nickname;
      const name = r.profile.name;
      const shortAlias = nick.length >= 4 ? nick.slice(-2) : null;
      if (
        content.includes(`@${nick}`) ||
        content.includes(`@${name}`) ||
        content.includes(nick) ||
        content.includes(name) ||
        (shortAlias && (content.includes(`@${shortAlias}`) || content.includes(shortAlias)))
      ) {
        explicit.push(r.profile.id);
      }
    }
    if (explicit.length > 0) {
      return {
        responderIds: explicit.slice(0, MAX_MENTION_RESPONDERS),
        explicitMentions: explicit.slice(0, MAX_MENTION_RESPONDERS),
      };
    }
    // Explicitly talking to a real player: NPCs never butt in, even with a URL.
    if (mentionsHuman) return { responderIds: [], explicitMentions: [] };

    const recentSpeakerIds = new Set(
      recentMsgs
        .slice(-4)
        .filter((m) => m.senderKind === 'resident')
        .map((m) => m.senderId),
    );
    const hasUrl = Boolean(extractFirstHttpUrl(content));

    if (!hasUrl && this.isMultiHumanBurst(recentMsgs, nowMs)) {
      if (Math.random() >= MULTI_HUMAN_NPC_SPEAK_CHANCE) {
        return { responderIds: [], explicitMentions: [] };
      }
    }

    const scored = candidates.map((r) => {
      let score = Math.random() * 12;
      const life = r.memory.getLifeState(nowMs, this.day, this.minuteOfDay);
      if (life.obsession) score += 28;
      if (recentSpeakerIds.has(r.profile.id)) score += 18;
      if (
        r.profile.id === 'res_zhang_niangniang' ||
        r.profile.id === 'res_wang_laoban' ||
        r.profile.id === 'res_xiaobao'
      ) {
        score += 14;
      }
      // Keyword affinity against occupation & cognitive domain expertise
      const expertiseTokens = `${r.profile.occupation} ${r.profile.cognitive.domainExpertise}`
        .split(/[、，。,\s()（）/]+/)
        .filter((w) => w.length >= 2);
      for (const tok of expertiseTokens) {
        if (content.includes(tok)) {
          score += 24;
          break;
        }
      }
      // Tech/code links naturally attract Xiao Chen
      if (hasUrl && /github|arxiv|docs|ai|code|技术|代码|框架/i.test(content) && r.profile.id === 'res_chen_hao') {
        score += 35;
      }
      if (hasUrl && /银行|存款|利率|理财|防诈|骗/i.test(content) && (r.profile.id === 'res_sun_ting' || r.profile.id === 'res_zhou_pianjing')) {
        score += 30;
      }
      if (hasUrl && /医|药|养生|体检|病|健康/i.test(content) && r.profile.id === 'res_li_daifu') {
        score += 30;
      }
      return { id: r.profile.id, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const wantTwo = !hasUrl && scored.length >= 2 && (content.length >= 10 || Math.random() < 0.45);
    return {
      responderIds: scored.slice(0, wantTwo ? 2 : 1).map((s) => s.id),
      explicitMentions: [],
    };
  }

  /** ≥2 distinct humans chatting within the window AND an NPC spoke recently -> NPCs lay low. */
  private isMultiHumanBurst(recentMsgs: PhoneMessage[], nowMs: number): boolean {
    const humanIds = new Set<string>();
    let lastResidentAt = -Infinity;
    for (const m of recentMsgs) {
      if (m.senderKind === 'player' && nowMs - m.createdAt <= MULTI_HUMAN_WINDOW_MS) {
        humanIds.add(m.senderId);
      } else if (m.senderKind === 'resident') {
        lastResidentAt = Math.max(lastResidentAt, m.createdAt);
      }
    }
    return (
      humanIds.size >= 2 && nowMs - lastResidentAt < MULTI_HUMAN_NPC_COOLDOWN_MS
    );
  }

  /**
   * Handle sending a Town Phone message (public group, custom group, or 1v1 DM).
   * Persists immediately and triggers natural staggered resident replies (incl. live SSRF-safe URL reading).
   */
  handlePhoneSendMessage(params: {
    accountId: string;
    displayName: string;
    threadId: string;
    content: string;
  }): {
    ok: boolean;
    error?: string;
    message?: PhoneMessage;
    repliesDone?: Promise<PhoneMessage[]>;
  } {
    const trimmed = params.content.trim();
    if (!trimmed) return { ok: false, error: '消息不能为空' };

    const thread = this.db.getPhoneThreadForAccount(params.accountId, params.threadId);
    if (!thread) return { ok: false, error: '会话不存在或无权访问' };

    this.markHumanActivity();
    const targetAccountIds = thread.kind === 'public_group' ? null : thread.playerMemberIds;

    const saved = this.db.savePhoneMessage({
      threadId: thread.id,
      senderKind: 'player',
      senderId: params.accountId,
      senderName: params.displayName,
      content: trimmed,
    });
    this.hooks.onPhoneMessage?.(saved, targetAccountIds);

    const repliesDone = this.dispatchPhoneReplies(thread, params.accountId, params.displayName, trimmed);
    return { ok: true, message: saved, repliesDone };
  }

  private async dispatchPhoneReplies(
    thread: PhoneThread,
    accountId: string,
    displayName: string,
    content: string,
  ): Promise<PhoneMessage[]> {
    // One reply burst per thread; a concurrent message is queued (explicit @resident wins) instead of dropped.
    if (this.activePhoneThreads.has(thread.id)) {
      const pending = this.pendingPhoneTriggers.get(thread.id);
      const urgent = this.hasExplicitResidentMention(thread, content);
      if (!pending || urgent) {
        this.pendingPhoneTriggers.set(thread.id, { accountId, displayName, content });
      }
      return [];
    }
    this.activePhoneThreads.add(thread.id);

    const emitted: PhoneMessage[] = [];
    try {
      const recentMsgs = this.db.getPhoneMessages(thread.id, 10);
      const targetAccountIds = thread.kind === 'public_group' ? null : thread.playerMemberIds;
      const { responderIds } = this.selectPhoneResponders(thread, content, recentMsgs);
      if (responderIds.length === 0) return [];

      // Live, zero-cache URL read ONCE per message (shared across responders in group)
      const url = extractFirstHttpUrl(content);
      let urlReading: UrlReadResult | null = null;
      if (url) {
        const firstRes = this.residents.get(responderIds[0]);
        if (firstRes) {
          this.hooks.onPhoneTyping?.(
            {
              threadId: thread.id,
              residentId: firstRes.profile.id,
              residentName: firstRes.profile.nickname,
              typing: true,
            },
            targetAccountIds,
          );
          firstRes.actionPose = 'phone';
          this.hooks.onResidentsDirty();
        }
        urlReading = await this.urlReader(url);
      }

      const memberNames = thread.memberIds
        .map((id) => this.residents.get(id)?.profile.nickname)
        .filter((v): v is string => Boolean(v))
        .concat((thread.playerMembers ?? []).map((p) => p.displayName));

      const rollingTurns: Array<{ speaker: string; text: string }> = recentMsgs
        .slice(-6)
        .map((m) => ({ speaker: m.senderName, text: m.content }));

      for (let i = 0; i < responderIds.length; i++) {
        const resId = responderIds[i];
        const r = this.residents.get(resId);
        if (!r || !hasResidentPhone(r.profile)) continue;

        this.beginPhoneTyping(thread.id, r, targetAccountIds);

        try {
          await this.sleepPhoneTypingJitter(0.7, 0.7);

          const now = Date.now();
          const speakerPos = this.hooks.getPlayerPosition?.(accountId) ?? null;
          const speakerLandmark = this.resolvePositionLandmark(speakerPos);
          this.acquireActionSlot(r, 'commitment_or_phone');

          const episode = await this.runHumanReActEpisode({
            r,
            channel: 'phone',
            triggerKind: thread.kind === 'dm' ? 'phone_dm' : 'phone_group',
            accountId,
            displayName,
            utterance: content,
            speaker: speakerPos
              ? {
                  accountId,
                  displayName,
                  x: speakerPos.x,
                  y: speakerPos.y,
                  floor: speakerPos.floor,
                }
              : null,
            speakerLocationName: speakerLandmark?.name ?? null,
            recentTurns: rollingTurns.slice(-6),
            phoneContext: {
              threadTitle: thread.title,
              isGroup: thread.kind !== 'dm',
              groupMemberNames: memberNames,
              urlReading,
            },
            now,
          });
          const decision = episode.decision;
          const hadObsession = episode.hadObsession;

          const finishedAt = Date.now();
          r.lastSpokeAt = finishedAt;
          this.applyDialogueLifeEffect(r, decision, finishedAt, displayName);
          this.recordOutcome(r, accountId, displayName, decision);
          const speakerPosAfter = this.hooks.getPlayerPosition?.(accountId) ?? speakerPos;
          const committedMove = this.applyDialogueCommitment(
            r,
            decision,
            displayName,
            finishedAt,
            {
              accountId,
              utterance: content,
              recentTurns: rollingTurns.slice(-6),
              speakerPos: speakerPosAfter,
              speakerLandmark: this.resolvePositionLandmark(speakerPosAfter) ?? speakerLandmark,
            },
          );
          if (!committedMove && decision.actions && decision.actions.length > 0) {
            this.executeAgentActions(r, decision.actions, {
              channel: 'phone',
              speaker: speakerPosAfter
                ? {
                    accountId,
                    displayName,
                    x: speakerPosAfter.x,
                    y: speakerPosAfter.y,
                    floor: speakerPosAfter.floor,
                  }
                : null,
              now: finishedAt,
            });
          }
          this.applyRomanceOutcome({
            r,
            accountId,
            displayName,
            decision,
            resolvedObsessionBonus: Boolean(hadObsession && decision.resolveObsession),
            isPublicGroup: thread.id === PUBLIC_GROUP_ID,
            skipDateMove: committedMove,
            nowMs: finishedAt,
          });
          const familiarity = r.memory.getFamiliarity(accountId);
          this.hooks.onFamiliarityChange?.(accountId, r.profile.id, familiarity);

          const bubbles =
            decision.bubbles && decision.bubbles.length > 0 ? decision.bubbles : [decision.speech];
          await this.emitResidentPhoneBubbles({
            thread,
            resident: r,
            bubbles,
            targetAccountIds,
            emitted,
            rollingTurns,
          });
          this.maybeRefreshLifeSummaryAsync(r, finishedAt);
        } finally {
          this.clearPhoneTyping(thread.id, r, targetAccountIds, true);
        }
      }

      return emitted;
    } finally {
      this.finishPhoneThreadDispatch(thread);
    }
  }

  private beginPhoneTyping(
    threadId: string,
    r: ResidentRuntime,
    targetAccountIds: string[] | null,
  ): void {
    this.hooks.onPhoneTyping?.(
      {
        threadId,
        residentId: r.profile.id,
        residentName: r.profile.nickname,
        typing: true,
      },
      targetAccountIds,
    );
    r.actionPose = 'phone';
    this.hooks.onResidentsDirty();
  }

  private async sleepPhoneTypingJitter(baseFactor: number, spanFactor: number): Promise<void> {
    if (this.phoneTypingDelayMs <= 0) return;
    const jitter = Math.round(this.phoneTypingDelayMs * (baseFactor + Math.random() * spanFactor));
    await new Promise((resolve) => setTimeout(resolve, jitter));
  }

  private clearPhoneTyping(
    threadId: string,
    r: ResidentRuntime,
    targetAccountIds: string[] | null,
    releaseSlot = false,
  ): void {
    r.actionPose = null;
    if (releaseSlot) this.releaseActionSlot(r, 'commitment_or_phone');
    this.hooks.onPhoneTyping?.(
      {
        threadId,
        residentId: r.profile.id,
        residentName: r.profile.nickname,
        typing: false,
      },
      targetAccountIds,
    );
    this.hooks.onResidentsDirty();
  }

  private finishPhoneThreadDispatch(thread: PhoneThread): void {
    this.activePhoneThreads.delete(thread.id);
    const pending = this.pendingPhoneTriggers.get(thread.id);
    if (pending) {
      this.pendingPhoneTriggers.delete(thread.id);
      void this.dispatchPhoneReplies(
        thread,
        pending.accountId,
        pending.displayName,
        pending.content,
      );
    }
  }

  /**
   * Emit 1-3 human-like chunked phone bubbles sequentially from one resident turn,
   * keeping `phone:typing` active during the 0.8-2.2s inter-bubble pause (skipped when phoneTypingDelayMs === 0).
   */
  private async emitResidentPhoneBubbles(params: {
    thread: PhoneThread;
    resident: ResidentRuntime;
    bubbles: string[];
    targetAccountIds: string[] | null;
    emitted: PhoneMessage[];
    rollingTurns: Array<{ speaker: string; text: string }>;
  }): Promise<void> {
    const clean = params.bubbles
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (clean.length === 0) return;

    for (let idx = 0; idx < clean.length; idx++) {
      if (idx > 0 && this.phoneTypingDelayMs > 0) {
        const pauseMs = Math.round(
          BUBBLE_PAUSE_MIN_MS + Math.random() * (BUBBLE_PAUSE_MAX_MS - BUBBLE_PAUSE_MIN_MS),
        );
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
      }
      const msg = this.db.savePhoneMessage({
        threadId: params.thread.id,
        senderKind: 'resident',
        senderId: params.resident.profile.id,
        senderName: params.resident.profile.nickname,
        content: clean[idx],
        createdAt: Date.now(),
      });
      params.emitted.push(msg);
      params.rollingTurns.push({ speaker: params.resident.profile.nickname, text: clean[idx] });
      this.hooks.onPhoneMessage?.(msg, params.targetAccountIds);
    }
  }

  /**
   * Active-only proactive group icebreaker: picks 1 quiet eligible group (public or online player's custom group),
   * has 1 resident start a diverse topic (occasionally @mentioning a familiar online player),
   * then allows 0-2 other group residents to chime in once before auto-stopping.
   */
  async runProactiveGroupTopic(
    now = Date.now(),
    options?: {
      threadId?: string;
      force?: boolean;
      mentionPlayer?: boolean;
      replyCount?: number;
      starterResidentId?: string;
    },
  ): Promise<PhoneMessage[]> {
    if (!options?.force && this.isDormant(now)) return [];

    const onlineAccountIds = this.onlinePlayers.map((p) => p.accountId);
    const eligibleGroups = this.db.listProactiveEligibleGroups(onlineAccountIds).filter((g) => {
      if (options?.threadId && g.id !== options.threadId) return false;
      if (this.activePhoneThreads.has(g.id)) return false;
      const hasAvailableResident = g.memberIds.some((id) => {
        const r = this.residents.get(id);
        return Boolean(r && hasResidentPhone(r.profile) && !r.thinking);
      });
      if (!hasAvailableResident) return false;
      if (!options?.force) {
        const latest = this.db.getPhoneMessages(g.id, 1);
        if (latest.length > 0 && now - latest[latest.length - 1].createdAt < PROACTIVE_GROUP_QUIET_MS) {
          return false;
        }
      }
      return true;
    });

    if (eligibleGroups.length === 0) return [];
    const thread = eligibleGroups[Math.floor(Math.random() * eligibleGroups.length)];
    const targetAccountIds = thread.kind === 'public_group' ? null : thread.playerMemberIds;

    this.activePhoneThreads.add(thread.id);
    const emitted: PhoneMessage[] = [];
    try {
      const availableResidents = thread.memberIds
        .map((id) => this.residents.get(id))
        .filter((r): r is ResidentRuntime => Boolean(r && hasResidentPhone(r.profile) && !r.thinking));
      if (availableResidents.length === 0) return [];

      const starter =
        (options?.starterResidentId
          ? availableResidents.find((r) => r.profile.id === options.starterResidentId)
          : undefined) ?? availableResidents[Math.floor(Math.random() * availableResidents.length)];

      const seed = pickProactiveTopicSeed(
        starter.profile,
        this.minuteOfDay / 60,
        this.recentProactiveSeedIds,
      );
      this.recentProactiveSeedIds.push(seed.id);
      if (this.recentProactiveSeedIds.length > 10) {
        this.recentProactiveSeedIds.splice(0, this.recentProactiveSeedIds.length - 10);
      }

      // ~25% chance to @mention an online player in this group (preferring familiar players)
      const groupOnlinePlayers =
        thread.kind === 'public_group'
          ? this.onlinePlayers
          : this.onlinePlayers.filter((p) => thread.playerMemberIds.includes(p.accountId));
      let mentionPlayerName: string | null = null;
      const shouldMention =
        groupOnlinePlayers.length > 0 &&
        (options?.mentionPlayer === true ||
          (options?.mentionPlayer !== false && Math.random() < PROACTIVE_MENTION_PLAYER_PROB));
      if (shouldMention) {
        const friendly = groupOnlinePlayers
          .map((p) => ({
            player: p,
            familiarity: starter.memory.getFamiliarity(p.accountId),
            affinity: starter.memory.getRelationship(p.accountId, p.displayName).affinity,
          }))
          .filter((entry) => entry.familiarity !== '有点不对付')
          .sort((a, b) => b.affinity - a.affinity);
        const pool = friendly.length > 0 ? friendly.slice(0, 3).map((e) => e.player) : groupOnlinePlayers;
        mentionPlayerName = pool[Math.floor(Math.random() * pool.length)].displayName;
      }

      const memberNames = thread.memberIds
        .map((id) => this.residents.get(id)?.profile.nickname)
        .filter((v): v is string => Boolean(v))
        .concat((thread.playerMembers ?? []).map((p) => p.displayName));

      const recentMsgs = this.db.getPhoneMessages(thread.id, 6);
      const rollingTurns: Array<{ speaker: string; text: string }> = recentMsgs.map((m) => ({
        speaker: m.senderName,
        text: m.content,
      }));
      const clockText = formatTownClock(this.getClockState(now));

      // Step 1: Starter opens the topic (1-2 chunked bubbles)
      this.hooks.onPhoneTyping?.(
        {
          threadId: thread.id,
          residentId: starter.profile.id,
          residentName: starter.profile.nickname,
          typing: true,
        },
        targetAccountIds,
      );
      starter.actionPose = 'phone';
      this.hooks.onResidentsDirty();
      let openerSpeech = '';
      try {
        if (this.phoneTypingDelayMs > 0) {
          const jitter = Math.round(this.phoneTypingDelayMs * (0.6 + Math.random() * 0.6));
          await new Promise((resolve) => setTimeout(resolve, jitter));
        }
        const opener = await this.llm.generateProactiveGroupOpener({
          resident: starter.profile,
          retentionDays: starter.memory.retentionDays,
          threadTitle: thread.title,
          groupMemberNames: memberNames,
          clockText,
          areaName: starter.areaName,
          activityLabel: starter.activityLabel,
          topicCategory: seed.category,
          topicAngle: seed.angle,
          fallbackBubbles: seed.fallbackBubbles,
          mentionPlayerName,
          recentTurns: rollingTurns.slice(-4),
          lifeState: starter.memory.getLifeState(Date.now(), this.day, this.minuteOfDay),
        });
        openerSpeech = opener.bubbles.join(' ');
        starter.lastSpokeAt = Date.now();
        starter.memory.addMemory({
          kind: 'event',
          summary: opener.memorySummary,
          importance: 4,
        });
        await this.emitResidentPhoneBubbles({
          thread,
          resident: starter,
          bubbles: opener.bubbles,
          targetAccountIds,
          emitted,
          rollingTurns,
        });
      } finally {
        starter.actionPose = null;
        this.hooks.onPhoneTyping?.(
          {
            threadId: thread.id,
            residentId: starter.profile.id,
            residentName: starter.profile.nickname,
            typing: false,
          },
          targetAccountIds,
        );
        this.hooks.onResidentsDirty();
      }

      // Step 2: 0-2 other group residents chime in once (strictly bounded, yields immediately if a player joins)
      const otherResidents = availableResidents.filter((r) => r.profile.id !== starter.profile.id);
      const desiredReplies =
        options?.replyCount !== undefined
          ? Math.max(0, Math.min(2, options.replyCount))
          : Math.floor(Math.random() * 3);
      const responders = otherResidents
        .sort(() => Math.random() - 0.5)
        .slice(0, Math.min(desiredReplies, otherResidents.length));

      for (const responder of responders) {
        if (this.pendingPhoneTriggers.has(thread.id)) break;
        if (!options?.force && this.isDormant(Date.now())) break;

        this.beginPhoneTyping(thread.id, responder, targetAccountIds);
        try {
          await this.sleepPhoneTypingJitter(0.8, 0.8);
          const turnNow = Date.now();
          const lastSpeaker = rollingTurns[rollingTurns.length - 1]?.speaker ?? starter.profile.nickname;
          const lastText = rollingTurns[rollingTurns.length - 1]?.text ?? openerSpeech;
          const rel = responder.memory.getRelationship(starter.profile.id, starter.profile.nickname);
          const decision = await this.llm.generateDialogue({
            resident: responder.profile,
            retentionDays: responder.memory.retentionDays,
            speakerName: lastSpeaker,
            speakerIsHuman: false,
            utterance: lastText,
            clockText: formatTownClock(this.getClockState(turnNow)),
            areaName: responder.areaName,
            activityLabel: responder.activityLabel,
            relationship: rel,
            memories: responder.memory.retrieve(lastText, starter.profile.id, 4, turnNow),
            askedBeyondRetention: false,
            recentTurns: rollingTurns.slice(-6),
            lifeState: responder.memory.getLifeState(turnNow, this.day, this.minuteOfDay),
            allowWebSearch: false,
            phoneContext: {
              threadTitle: thread.title,
              isGroup: true,
              groupMemberNames: memberNames,
              urlReading: null,
            },
          });
          responder.lastSpokeAt = Date.now();
          responder.memory.addMemory({
            kind: 'conversation',
            summary: `在「${thread.title}」群里接了${lastSpeaker}的话：${decision.speech.slice(0, 64)}`,
            partnerId: starter.profile.id,
            partnerName: starter.profile.nickname,
            importance: 4,
          });
          const replyBubbles =
            decision.bubbles && decision.bubbles.length > 0 ? decision.bubbles : [decision.speech];
          await this.emitResidentPhoneBubbles({
            thread,
            resident: responder,
            bubbles: replyBubbles.slice(0, 2),
            targetAccountIds,
            emitted,
            rollingTurns,
          });
        } finally {
          this.clearPhoneTyping(thread.id, responder, targetAccountIds);
        }
      }

      return emitted;
    } finally {
      this.finishPhoneThreadDispatch(thread);
    }
  }

  /** Create a Town Delivery order (human or NPC self-order) and immediately dispatch rider if idle. */
  placeDeliveryOrder(params: {
    orderedByKind: 'player' | 'resident';
    orderedById: string;
    itemId: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    note?: string;
    nowMs?: number;
  }): DeliveryOrder {
    const item = getDeliveryMenuItem(params.itemId);
    if (!item) throw new Error('菜品不存在');

    const now = params.nowMs ?? Date.now();
    const cleanNote = String(params.note ?? '').trim().slice(0, DELIVERY_NOTE_MAX_LEN);

    let orderedByName = '';
    if (params.orderedByKind === 'player') {
      const acc = this.db.getAccountById(params.orderedById);
      if (!acc) throw new Error('下单账号不存在');
      orderedByName = acc.displayName;
      if (this.db.countActiveDeliveryOrdersByAccount(params.orderedById) >= MAX_ACTIVE_ORDERS_PER_ACCOUNT) {
        throw new Error(`每人同时最多下 ${MAX_ACTIVE_ORDERS_PER_ACCOUNT} 笔未完成外卖，等阿飞送完再点吧`);
      }
      if (this.db.countActiveDeliveryOrdersGlobal() >= MAX_GLOBAL_ACTIVE_ORDERS) {
        throw new Error('当前爆单啦，稍等阿飞送完一两单再下单');
      }
    } else {
      const res = this.residents.get(params.orderedById);
      if (!res) throw new Error('下单街坊不存在');
      if (this.db.countActiveDeliveryOrdersGlobal() > 1) {
        throw new Error('骑手忙碌，跳过街坊自点');
      }
      orderedByName = res.profile.nickname;
    }

    let recipientName = '';
    if (params.recipientKind === 'resident') {
      const target = this.residents.get(params.recipientId);
      if (!target) throw new Error('收件街坊不存在');
      recipientName = target.profile.nickname;
    } else {
      const acc = this.db.getAccountById(params.recipientId);
      if (!acc) throw new Error('收件居民不存在');
      recipientName = acc.displayName;
    }

    const order = this.db.insertDeliveryOrder({
      itemId: item.id,
      itemName: item.name,
      priceYuan: item.priceYuan,
      merchantName: item.merchantName,
      orderedByKind: params.orderedByKind,
      orderedById: params.orderedById,
      orderedByName,
      recipientKind: params.recipientKind,
      recipientId: params.recipientId,
      recipientName,
      note: cleanNote,
      createdAt: now,
    });
    this.hooks.onDeliveryUpdate?.(order);

    if (!this.activeDelivery) {
      this.startNextDelivery(now);
    }
    return this.db.getDeliveryOrder(order.id) ?? order;
  }

  private resolvePickupPoint(item: DeliveryMenuItem): { x: number; y: number; floor: number; label: string } {
    if (item.pickupPropId) {
      const prop = this.map.props.find((p) => p.id === item.pickupPropId);
      if (prop) return { x: prop.x, y: prop.y, floor: prop.floor, label: item.merchantName };
    }
    if (item.pickupLandmarkId) {
      const lm = this.map.landmarks.find((l) => l.id === item.pickupLandmarkId);
      if (lm) return { x: lm.x, y: lm.y, floor: lm.floor, label: item.merchantName };
    }
    const fallback = this.map.landmarks[0];
    return { x: fallback?.x ?? 1998, y: fallback?.y ?? 1649, floor: fallback?.floor ?? 1, label: item.merchantName };
  }

  private resolveRecipientTarget(order: DeliveryOrder): { x: number; y: number; floor: number } | null {
    if (order.recipientKind === 'resident') {
      const target = this.residents.get(order.recipientId);
      return target ? { x: target.x, y: target.y, floor: target.floor } : null;
    }
    const onlinePos = this.hooks.getPlayerPosition?.(order.recipientId);
    if (onlinePos) return { x: onlinePos.x, y: onlinePos.y, floor: onlinePos.floor };
    const acc = this.db.getAccountById(order.recipientId);
    return acc ? { x: acc.lastX, y: acc.lastY, floor: acc.lastFloor } : null;
  }

  private planRiderToPoint(
    rider: ResidentRuntime,
    destX: number,
    destY: number,
    destFloor: number,
    activityLabel: string,
    areaName: string,
  ): void {
    this.releaseResidentSeat(rider);
    rider.pendingSlotId = null;
    rider.activityLabel = activityLabel;
    rider.areaName = areaName;
    const steps = this.navigator.planRoute(
      { x: rider.x, y: rider.y, floor: rider.floor },
      { x: destX, y: destY, floor: destFloor },
    );
    if (steps && steps.length > 0) {
      rider.route = [...steps];
      rider.waypoints = [];
      const first = rider.route.shift();
      if (first?.type === 'walk') rider.waypoints = [...first.waypoints];
      else if (first?.type === 'portal') rider.route.unshift(first);
      rider.moving = true;
    } else {
      rider.route = [];
      rider.waypoints = [];
      rider.moving = false;
    }
    const outdoor = rider.floor === 1 && !findBuildingFloorAtPoint(rider.x, rider.y, this.map);
    rider.vehicle = outdoor ? 'delivery_scooter' : null;
  }

  private startNextDelivery(now: number): boolean {
    const rider = this.residents.get(RIDER_RESIDENT_ID);
    if (!rider) return false;
    const active = this.db.listActiveDeliveryOrders();
    const next = active[0];
    if (!next) {
      if (rider.vehicle) {
        rider.vehicle = null;
        return true;
      }
      return false;
    }
    const item = getDeliveryMenuItem(next.itemId);
    if (!item) {
      this.db.updateDeliveryOrderStatus(next.id, 'delivered', now);
      return false;
    }
    // Resume straight to delivering if already picked up prior to restart
    if (next.status === 'delivering') {
      const target = this.resolveRecipientTarget(next);
      if (!target) {
        this.completeDelivery(next, now);
        return true;
      }
      this.activeDelivery = {
        orderId: next.id,
        phase: 'delivering',
        phaseStartedAt: now,
        lastRepathAt: now,
        targetX: target.x,
        targetY: target.y,
        targetFloor: target.floor,
        waitUntil: 0,
      };
      this.planRiderToPoint(
        rider,
        target.x,
        target.y,
        target.floor,
        `配送给${next.recipientName}：${next.itemName}`,
        next.recipientName,
      );
      return true;
    }

    const updated = this.db.updateDeliveryOrderStatus(next.id, 'picking_up') ?? next;
    const pickup = this.resolvePickupPoint(item);
    this.activeDelivery = {
      orderId: updated.id,
      phase: 'picking_up',
      phaseStartedAt: now,
      lastRepathAt: now,
      targetX: pickup.x,
      targetY: pickup.y,
      targetFloor: pickup.floor,
      waitUntil: 0,
    };
    this.planRiderToPoint(
      rider,
      pickup.x,
      pickup.y,
      pickup.floor,
      `去${pickup.label}取餐：${item.name}`,
      pickup.label,
    );
    this.hooks.onDeliveryUpdate?.(updated);
    return true;
  }

  private stepDeliveryDispatch(now: number): boolean {
    const rider = this.residents.get(RIDER_RESIDENT_ID);
    if (!rider) return false;

    if (!this.activeDelivery) {
      const outdoor = rider.floor === 1 && !findBuildingFloorAtPoint(rider.x, rider.y, this.map);
      const nextVehicle: 'delivery_scooter' | null = outdoor && rider.moving ? 'delivery_scooter' : null;
      let changed = false;
      if (rider.vehicle !== nextVehicle) {
        rider.vehicle = nextVehicle;
        changed = true;
      }
      if (this.db.countActiveDeliveryOrdersGlobal() > 0) {
        return this.startNextDelivery(now) || changed;
      }
      return changed;
    }

    const task = this.activeDelivery;
    const order = this.db.getDeliveryOrder(task.orderId);
    if (!order || order.status === 'delivered') {
      this.activeDelivery = null;
      return this.startNextDelivery(now);
    }

    // Update rider scooter visibility continuously (dismount indoors/upstairs or during pickup/dropoff wait)
    const outdoor = rider.floor === 1 && !findBuildingFloorAtPoint(rider.x, rider.y, this.map);
    const ridingPhase = task.phase === 'picking_up' || task.phase === 'delivering';
    const nextVehicle: 'delivery_scooter' | null = outdoor && ridingPhase ? 'delivery_scooter' : null;
    let dirty = false;
    if (rider.vehicle !== nextVehicle) {
      rider.vehicle = nextVehicle;
      dirty = true;
    }

    if (task.phase === 'picking_up') {
      const arrived =
        (rider.floor === task.targetFloor &&
          Math.hypot(rider.x - task.targetX, rider.y - task.targetY) <= DELIVERY_ARRIVE_RADIUS_PX) ||
        (rider.waypoints.length === 0 && rider.route.length === 0) ||
        now - task.phaseStartedAt >= DELIVERY_TIMEOUT_MS;
      if (arrived) {
        rider.route = [];
        rider.waypoints = [];
        rider.moving = false;
        rider.vehicle = null;
        rider.activityLabel = `在${order.merchantName}等出餐：${order.itemName}`;
        task.phase = 'waiting_pickup';
        task.waitUntil = now + DELIVERY_PICKUP_WAIT_MS;
        return true;
      }
      return dirty;
    }

    if (task.phase === 'waiting_pickup') {
      if (now < task.waitUntil) return dirty;
      const updated = this.db.updateDeliveryOrderStatus(order.id, 'delivering') ?? order;
      this.hooks.onDeliveryUpdate?.(updated);
      const target = this.resolveRecipientTarget(updated);
      if (!target) {
        this.completeDelivery(updated, now);
        return true;
      }
      task.phase = 'delivering';
      task.phaseStartedAt = now;
      task.lastRepathAt = now;
      task.targetX = target.x;
      task.targetY = target.y;
      task.targetFloor = target.floor;
      this.planRiderToPoint(
        rider,
        target.x,
        target.y,
        target.floor,
        `配送给${updated.recipientName}：${updated.itemName}`,
        updated.recipientName,
      );
      return true;
    }

    if (task.phase === 'waiting_dropoff') {
      if (now < task.waitUntil) return dirty;
      this.completeDelivery(order, now);
      return true;
    }

    // phase === 'delivering'
    const target = this.resolveRecipientTarget(order);
    if (!target) {
      this.completeDelivery(order, now);
      return true;
    }
    const distToTarget =
      rider.floor === target.floor ? Math.hypot(rider.x - target.x, rider.y - target.y) : Infinity;
    const arrived =
      distToTarget <= DELIVERY_ARRIVE_RADIUS_PX ||
      now - task.phaseStartedAt >= DELIVERY_TIMEOUT_MS ||
      (rider.waypoints.length === 0 && rider.route.length === 0 && now - task.phaseStartedAt >= 2000);
    if (arrived) {
      rider.route = [];
      rider.waypoints = [];
      rider.moving = false;
      rider.vehicle = null;
      const rIso = this.toMeters(rider.x, rider.y);
      const tIso = this.toMeters(target.x, target.y);
      if (Math.hypot(tIso.u - rIso.u, tIso.w - rIso.w) > 1e-4) {
        rider.yawRad = Math.atan2(tIso.u - rIso.u, tIso.w - rIso.w);
      }
      rider.activityLabel = `敲门送餐给${order.recipientName}：${order.itemName}`;
      task.phase = 'waiting_dropoff';
      task.waitUntil = now + DELIVERY_DROPOFF_WAIT_MS;
      return true;
    }

    // Dynamic target repath if moving recipient drifted >120px or switched floor
    if (now - task.lastRepathAt >= DELIVERY_REPATH_INTERVAL_MS) {
      task.lastRepathAt = now;
      const drift = Math.hypot(target.x - task.targetX, target.y - task.targetY);
      if (target.floor !== task.targetFloor || drift > DELIVERY_REPATH_DRIFT_PX) {
        task.targetX = target.x;
        task.targetY = target.y;
        task.targetFloor = target.floor;
        this.planRiderToPoint(
          rider,
          target.x,
          target.y,
          target.floor,
          `配送给${order.recipientName}：${order.itemName}`,
          order.recipientName,
        );
        return true;
      }
    }

    return dirty;
  }

  private completeDelivery(order: DeliveryOrder, now: number): void {
    const rider = this.residents.get(RIDER_RESIDENT_ID);
    const done = this.db.updateDeliveryOrderStatus(order.id, 'delivered', now) ?? {
      ...order,
      status: 'delivered' as const,
      deliveredAt: now,
    };
    this.activeDelivery = null;

    const hour = Math.floor((this.minuteOfDay % 1440) / 60);
    const isLateNight = hour >= 23 || hour < 6;
    const noteSuffix = done.note ? `（备注：${done.note}）` : '';
    const senderTag =
      done.orderedByKind === done.recipientKind && done.orderedById === done.recipientId
        ? ''
        : `${done.orderedByName}给您点的，`;

    if (rider) {
      rider.route = [];
      rider.waypoints = [];
      rider.moving = false;
      rider.currentScheduleKey = '';
      rider.activityLabel = `送达${done.recipientName}的${done.itemName}`;
      const line = isLateNight
        ? `大晚上还点「${done.itemName}」啊，${senderTag}热乎送到了，给个五星好评哈！${noteSuffix}`
        : `您的淘金闪购「${done.itemName}」送到啦！${senderTag}刚出锅还热乎，慢用哈！${noteSuffix}`;
      this.hooks.onResidentSpeak({
        residentId: rider.profile.id,
        displayName: rider.profile.nickname,
        channel: 'nearby',
        floor: rider.floor,
        x: rider.x,
        y: rider.y,
        content: line,
      });
      rider.memory.addMemory({
        kind: 'event',
        summary: `把淘金闪购「${done.itemName}」送到了${done.recipientName}手边${done.note ? `，备注：${done.note}` : ''}`,
        importance: 5,
        createdAt: now,
      });
    }

    if (done.recipientKind === 'resident') {
      const target = this.residents.get(done.recipientId);
      if (target) {
        const isSelfOrder = done.orderedByKind === 'resident' && done.orderedById === target.profile.id;
        target.memory.updateLifeState({ mood: 'happy', moodUntilMs: now + 60 * 60_000 }, now);
        target.memory.addMemory({
          kind: 'event',
          summary: isSelfOrder
            ? `自己点了份淘金闪购「${done.itemName}」，骑手阿飞热乎送到手边，巴适得很`
            : `${done.orderedByName}在淘金闪购给我点了「${done.itemName}」${done.note ? `，还留了言「${done.note}」` : ''}，骑手阿飞刚送来`,
          importance: isSelfOrder ? 5 : 8,
          createdAt: now,
        });

        if (done.orderedByKind === 'player') {
          const sender = this.db.getAccountById(done.orderedById);
          const romanceEligible = Boolean(sender && isRomanceEligible(target.profile, sender.gender));
          const prevRomanceLabel = romanceEligible
            ? target.memory.getRomanceLabel(done.orderedById, now)
            : null;
          const romanceBoost = romanceEligible ? (done.note.trim() ? 9 : 6) : 0;
          target.memory.applyRelationshipDelta({
            targetId: done.orderedById,
            targetName: done.orderedByName,
            affinityDelta: 8,
            faceDelta: 4,
            addFavor: `请我吃了淘金闪购「${done.itemName}」`,
            romanceDelta: romanceBoost,
            sootheJealousy: romanceEligible,
            romanceNote: romanceEligible
              ? `专门给我点了「${done.itemName}」${done.note.trim() ? `，还留了句「${done.note.trim().slice(0, 24)}」` : ''}，挺贴心的`
              : undefined,
            nowMs: now,
          });
          this.hooks.onFamiliarityChange?.(
            done.orderedById,
            target.profile.id,
            target.memory.getFamiliarity(done.orderedById),
          );
          if (romanceEligible) {
            const nextRomanceLabel = target.memory.getRomanceLabel(done.orderedById, now);
            this.emitRomanceChangeIfNeeded(
              done.orderedById,
              target,
              prevRomanceLabel,
              nextRomanceLabel,
              false,
            );
            this.trackDeliveryMultiTimingSlip(
              done.orderedById,
              done.orderedByName,
              target,
              done.itemName,
              now,
            );
          }
        }

        if (!hasResidentPhone(target.profile)) {
          // Phoneless resident (e.g. Lele): cheerful in-world reaction only, no WeChat DM
          this.hooks.onResidentSpeak({
            residentId: target.profile.id,
            displayName: target.profile.nickname,
            channel: 'nearby',
            floor: target.floor,
            x: target.x,
            y: target.y,
            content: `哇！是香喷喷的${done.itemName}！谢谢${isSelfOrder ? '阿飞哥哥' : done.orderedByName}，我最喜欢吃这个啦！`,
          });
        } else if (done.orderedByKind === 'player') {
          this.hooks.onResidentSpeak({
            residentId: target.profile.id,
            displayName: target.profile.nickname,
            channel: 'nearby',
            floor: target.floor,
            x: target.x,
            y: target.y,
            content: `哎呀谢谢${done.orderedByName}给我点的${done.itemName}，阿飞刚送到还热乎着呢！`,
          });
          const dm = this.db.ensureDmThread(done.orderedById, target.profile.id);
          const thankMsg = this.db.savePhoneMessage({
            threadId: dm.id,
            senderKind: 'resident',
            senderId: target.profile.id,
            senderName: target.profile.nickname,
            content: done.note
              ? `刚收到阿飞送来的「${done.itemName}」啦！看到你写的「${done.note}」，太有心咯，谢谢${done.orderedByName}！`
              : `刚收到阿飞送来的「${done.itemName}」啦！还热乎着呢，谢谢${done.orderedByName}这么客气！`,
          });
          this.hooks.onPhoneMessage?.(thankMsg, [done.orderedById]);
        } else {
          this.hooks.onResidentSpeak({
            residentId: target.profile.id,
            displayName: target.profile.nickname,
            channel: 'nearby',
            floor: target.floor,
            x: target.x,
            y: target.y,
            content: `谢啦阿飞！刚好饿了，这会儿吃份${done.itemName}正巴适。`,
          });
        }
      }
    } else if (done.recipientKind === 'player') {
      this.hooks.onDeliveryReceived?.(done.recipientId, {
        order: done,
        isSelf: done.orderedByKind === 'player' && done.orderedById === done.recipientId,
      });
    }

    this.hooks.onDeliveryUpdate?.(done);
    this.startNextDelivery(now);
  }

  // ==================== Real-Human ↔ Single-NPC Romance & Multi-Timing Jealousy ====================

  private buildRomanceContext(
    r: ResidentRuntime,
    speakerAccountId: string,
    nowMs: number,
  ): RomancePromptContext | null {
    if (!r.profile.romanceOpen) return null;
    const accounts = this.db.listAccountsForRomance();
    const speaker = accounts.find((a) => a.id === speakerAccountId);
    const eligible = Boolean(speaker && isRomanceEligible(r.profile, speaker.gender));
    const candidatePlayerNames = accounts
      .filter((a) => a.id !== speakerAccountId && isRomanceEligible(r.profile, a.gender))
      .map((a) => a.displayName)
      .slice(0, 6);
    return { eligible, candidatePlayerNames, nowMs };
  }

  private emitRomanceChangeIfNeeded(
    accountId: string,
    r: ResidentRuntime,
    prevLabel: RomanceLabel | null,
    nextLabel: RomanceLabel | null,
    justConfessed: boolean,
  ): void {
    if (prevLabel === nextLabel && !justConfessed) return;
    let event: RomanceChangeEvent | undefined;
    if (justConfessed || (nextLabel === '恋爱中' && prevLabel !== '恋爱中')) {
      event = {
        kind: 'confession',
        residentName: r.profile.nickname,
        detail: `你和${r.profile.nickname}正式在一起了`,
      };
    } else if (prevLabel === '吃醋中' && nextLabel !== '吃醋中') {
      event = {
        kind: 'soothed',
        residentName: r.profile.nickname,
        detail: `${r.profile.nickname}消气了，愿意继续好好聊`,
      };
    } else if (nextLabel && nextLabel !== '吃醋中') {
      event = {
        kind: 'stage',
        residentName: r.profile.nickname,
        detail: `你和${r.profile.nickname}的关系进入「${nextLabel}」`,
      };
    }
    this.hooks.onRomanceChange?.(accountId, r.profile.id, nextLabel, event);
  }

  private applyRomanceOutcome(params: {
    r: ResidentRuntime;
    accountId: string;
    displayName: string;
    decision: DialogueDecision;
    resolvedObsessionBonus: boolean;
    isPublicGroup: boolean;
    skipDateMove?: boolean;
    nowMs: number;
  }): void {
    const {
      r,
      accountId,
      displayName,
      decision,
      resolvedObsessionBonus,
      isPublicGroup,
      skipDateMove,
      nowMs,
    } = params;
    if (!r.profile.romanceOpen) return;

    const accounts = this.db.listAccountsForRomance();
    const speaker = accounts.find((a) => a.id === accountId);

    // 1) Direct romance evolution with opposite-gender real human
    if (speaker && isRomanceEligible(r.profile, speaker.gender)) {
      const prevRel = r.memory.getRelationship(accountId, displayName);
      const prevLabel = r.memory.getRomanceLabel(accountId, nowMs);
      const totalDelta = (decision.romanceDelta ?? 0) + (resolvedObsessionBonus ? 12 : 0);
      const hasMutation =
        totalDelta !== 0 ||
        Boolean(decision.romanceNote) ||
        Boolean(decision.acceptConfession) ||
        Boolean(decision.sootheJealousy);

      if (hasMutation) {
        const nextRel = r.memory.applyRelationshipDelta({
          targetId: accountId,
          targetName: displayName,
          romanceDelta: totalDelta,
          romanceNote: decision.romanceNote,
          acceptConfession: decision.acceptConfession,
          sootheJealousy: decision.sootheJealousy,
          nowMs,
        });
        const nextLabel = r.memory.getRomanceLabel(accountId, nowMs);
        const justConfessed = !prevRel.romanceCommitted && nextRel.romanceCommitted;
        if (justConfessed) {
          r.memory.addMemory({
            kind: 'reflection',
            partnerId: accountId,
            partnerName: displayName,
            summary: `和${displayName}表白确认了心意，正式开始谈恋爱`,
            importance: 10,
            createdAt: nowMs,
          });
        }
        this.emitRomanceChangeIfNeeded(accountId, r, prevLabel, nextLabel, justConfessed);
      }

      // 2) Date invite acceptance -> walk to landmark for 30 minutes
      if (!skipDateMove && decision.acceptDateLandmark) {
        const lm = this.map.landmarks.find((l) => l.id === decision.acceptDateLandmark);
        if (lm) {
          this.executeCommitmentDeparture(
            r,
            {
              kind: 'landmark',
              landmarkId: lm.id,
              landmarkName: lm.name,
              activityLabel: `赴${displayName}的约`,
              departAtMs: nowMs,
              stayMinutes: 30,
              partnerName: displayName,
            },
            nowMs,
          );
        }
      }

      // 3) Public group flirt eyewitness check (Q3: real evidence in shared group)
      if (isPublicGroup && (decision.romanceDelta ?? 0) >= 3) {
        for (const other of this.findOtherAmbiguousResidents(accountId, r.profile.id)) {
          if (!hasResidentPhone(other.profile)) continue;
          this.triggerMultiTimingJealousy(
            other,
            accountId,
            displayName,
            `在街坊大群里当众跟${r.profile.nickname}眉来眼去`,
            nowMs,
          );
        }
      }
    }

    // 4) Third-party matchmaking propagation (capped at romance = 25 so it sparks interest naturally)
    const imp = decision.matchmakeImpression;
    if (imp) {
      const target =
        accounts.find((a) => a.id !== accountId && a.displayName === imp.targetName) ??
        accounts.find(
          (a) =>
            a.id !== accountId &&
            (a.displayName.includes(imp.targetName) || imp.targetName.includes(a.displayName)),
        );
      if (target && isRomanceEligible(r.profile, target.gender)) {
        const prevLabel = r.memory.getRomanceLabel(target.id, nowMs);
        r.memory.applyRelationshipDelta({
          targetId: target.id,
          targetName: target.displayName,
          romanceDelta: imp.romanceDelta,
          maxRomanceCap: 25,
          romanceNote: imp.note,
          nowMs,
        });
        r.memory.addMemory({
          kind: 'gossip',
          partnerId: target.id,
          partnerName: target.displayName,
          summary: `听${displayName}说起${target.displayName}：${imp.note}`,
          importance: 7,
          createdAt: nowMs,
        });
        const nextLabel = r.memory.getRomanceLabel(target.id, nowMs);
        this.emitRomanceChangeIfNeeded(target.id, r, prevLabel, nextLabel, false);
      }
    }
  }

  private findOtherAmbiguousResidents(accountId: string, excludeResidentId: string): ResidentRuntime[] {
    const out: ResidentRuntime[] = [];
    for (const r of this.residents.values()) {
      if (!r.profile.romanceOpen || r.profile.id === excludeResidentId) continue;
      const rel = r.memory.getRelationship(accountId);
      if (rel.romance >= 35) out.push(r);
    }
    return out;
  }

  /**
   * Real-evidence jealousy trigger (no psychic omniscient detection).
   * Deducts romance, enters temporary cold-shoulder state, records memory, and sends a light-comedy DM.
   */
  triggerMultiTimingJealousy(
    jealousResident: ResidentRuntime,
    accountId: string,
    displayName: string,
    reason: string,
    nowMs = Date.now(),
  ): boolean {
    const key = `${accountId}:${jealousResident.profile.id}`;
    const lastAt = this.jealousyTriggeredAt.get(key) ?? 0;
    if (nowMs - lastAt < JEALOUSY_RETRIGGER_COOLDOWN_MS) return false;
    const cur = jealousResident.memory.getRelationship(accountId, displayName);
    if (cur.romance < 35 || cur.jealousUntilMs > nowMs) return false;

    this.jealousyTriggeredAt.set(key, nowMs);
    const repeat = cur.jealousyStrikes > 0;
    jealousResident.memory.applyRelationshipDelta({
      targetId: accountId,
      targetName: displayName,
      romanceDelta: repeat ? -22 : -16,
      triggerJealousyMs: repeat ? 2 * 3600_000 : 45 * 60_000,
      romanceNote: `发现${displayName}${reason.slice(0, 32)}，心里很不爽`,
      nowMs,
    });
    jealousResident.memory.addMemory({
      kind: 'event',
      partnerId: accountId,
      partnerName: displayName,
      summary: `吃醋抓包：发现${displayName}${reason}`,
      privateNote: repeat ? '又是老毛病，这人太花心了' : '嘴上不说，心里酸得很',
      importance: 9,
      createdAt: nowMs,
    });
    jealousResident.memory.updateLifeState(
      { mood: 'annoyed', moodUntilMs: nowMs + 45 * 60_000 },
      nowMs,
    );

    this.hooks.onRomanceChange?.(accountId, jealousResident.profile.id, '吃醋中', {
      kind: 'jealous',
      residentName: jealousResident.profile.nickname,
      detail: `${jealousResident.profile.nickname}吃醋了：${reason}`,
    });

    if (hasResidentPhone(jealousResident.profile)) {
      void this.sendProactiveRomanceDmInternal(jealousResident, accountId, displayName, 'jealous', reason, nowMs);
    }
    return true;
  }

  private trackDeliveryMultiTimingSlip(
    accountId: string,
    displayName: string,
    recipient: ResidentRuntime,
    itemName: string,
    nowMs: number,
  ): void {
    const cutoff = nowMs - 24 * 3600_000;
    const prev = (this.recentRomanceDeliveries.get(accountId) ?? []).filter((d) => d.at >= cutoff);
    prev.push({
      residentId: recipient.profile.id,
      residentName: recipient.profile.nickname,
      itemName,
      at: nowMs,
    });
    this.recentRomanceDeliveries.set(accountId, prev.slice(-8));

    const distinctOtherIds = Array.from(
      new Set(prev.filter((d) => d.residentId !== recipient.profile.id).map((d) => d.residentId)),
    );
    if (distinctOtherIds.length === 0) return;

    const triggeredNames: string[] = [];
    for (const otherId of distinctOtherIds) {
      const other = this.residents.get(otherId);
      if (!other) continue;
      const ok = this.triggerMultiTimingJealousy(
        other,
        accountId,
        displayName,
        `今天刚给自己送完外卖，转头又给${recipient.profile.nickname}点了「${itemName}」（骑手阿飞说漏嘴了）`,
        nowMs,
      );
      if (ok) triggeredNames.push(other.profile.nickname);
    }

    if (triggeredNames.length > 0) {
      const rider = this.residents.get(RIDER_RESIDENT_ID);
      if (rider) {
        const msg = this.db.savePhoneMessage({
          threadId: PUBLIC_GROUP_ID,
          senderKind: 'resident',
          senderId: rider.profile.id,
          senderName: rider.profile.nickname,
          content: `刚给${recipient.profile.nickname}送完「${itemName}」回来，今天净跑${displayName}的暖心单了，一会儿给${triggeredNames[0]}送一会儿给${recipient.profile.nickname}送，老板生意照顾得真周到哈哈！`,
        });
        this.hooks.onPhoneMessage?.(msg, null);
      }
    }
  }

  /**
   * 0-Token 3D Co-Seating Date & Eyewitness Jealousy scan.
   * Publicly callable in tests so unit tests can verify deterministic progression without timers.
   */
  scanCoSeatingDates(nowMs = Date.now(), elapsedMs = 15_000): void {
    if (!this.hooks.getPlayerPosition) return;
    const activeKeys = new Set<string>();

    for (const p of this.onlinePlayers) {
      const pos = this.hooks.getPlayerPosition(p.accountId);
      if (!pos?.online || !pos.seatSlotId) continue;
      const account = this.db.getAccountById(p.accountId);
      if (!account) continue;

      for (const r of this.residents.values()) {
        if (!isRomanceEligible(r.profile, account.gender)) continue;
        if (!r.seatSlotId || r.floor !== pos.floor) continue;
        if (Math.hypot(r.x - pos.x, r.y - pos.y) > CO_SEAT_RADIUS_PX) continue;

        const pairKey = `${p.accountId}:${r.profile.id}`;
        activeKeys.add(pairKey);

        // 1) Accumulate co-seating date time (every coSeatTickMs -> romance +6, max 2/day)
        const daily = this.coSeatDailyCount.get(pairKey);
        const usedToday = daily && daily.day === this.day ? daily.count : 0;
        const nextMs = (this.coSeatAccumMs.get(pairKey) ?? 0) + elapsedMs;
        if (usedToday < 2 && nextMs >= this.coSeatTickMs) {
          this.coSeatAccumMs.set(pairKey, 0);
          this.coSeatDailyCount.set(pairKey, { day: this.day, count: usedToday + 1 });
          const prevLabel = r.memory.getRomanceLabel(p.accountId, nowMs);
          r.memory.applyRelationshipDelta({
            targetId: p.accountId,
            targetName: p.displayName,
            affinityDelta: 3,
            romanceDelta: 6,
            romanceNote: `在${r.areaName}并排坐着一块儿呆了会儿，气氛挺舒服的`,
            nowMs,
          });
          r.memory.addMemory({
            kind: 'event',
            partnerId: p.accountId,
            partnerName: p.displayName,
            summary: `和${p.displayName}一起坐在${r.areaName}约会聊天，感觉挺自然舒心`,
            importance: 7,
            createdAt: nowMs,
          });
          const nextLabel = r.memory.getRomanceLabel(p.accountId, nowMs);
          this.emitRomanceChangeIfNeeded(p.accountId, r, prevLabel, nextLabel, false);
        } else {
          this.coSeatAccumMs.set(pairKey, nextMs);
        }

        // 2) 3D Eyewitness jealousy check (same floor within 420px)
        const others = this.findOtherAmbiguousResidents(p.accountId, r.profile.id);
        for (const other of others) {
          const otherSaw =
            other.floor === pos.floor && Math.hypot(other.x - pos.x, other.y - pos.y) <= EYEWITNESS_RADIUS_PX;
          const gossipWitness = !otherSaw
            ? Array.from(this.residents.values()).find(
                (w) =>
                  GOSSIP_WITNESS_IDS.has(w.profile.id) &&
                  w.floor === pos.floor &&
                  Math.hypot(w.x - pos.x, w.y - pos.y) <= EYEWITNESS_RADIUS_PX,
              )
            : null;
          if (!otherSaw && !gossipWitness) continue;

          const reason = otherSaw
            ? `在${r.areaName}亲眼撞见你和${r.profile.nickname}并排坐在一起`
            : `${gossipWitness!.profile.nickname}在${r.areaName}撞见你和${r.profile.nickname}一起约会并传开了`;
          const triggered = this.triggerMultiTimingJealousy(
            other,
            p.accountId,
            p.displayName,
            reason,
            nowMs,
          );
          if (triggered && gossipWitness) {
            this.publishFeedPost({
              category: 'life_event',
              authorId: gossipWitness.profile.id,
              authorName: gossipWitness.profile.nickname,
              content: `刚才路过${r.areaName}，瞄到${p.displayName}和${r.profile.nickname}坐一块儿聊得正欢，咦，前两天不是还跟${other.profile.nickname}走得近嘛？`,
              landmarkId: null,
              residentIds: [gossipWitness.profile.id, r.profile.id, other.profile.id],
            });
          }
        }
      }
    }

    // Clear stale accumulators for pairs no longer co-seated
    for (const key of this.coSeatAccumMs.keys()) {
      if (!activeKeys.has(key)) this.coSeatAccumMs.delete(key);
    }
  }

  /** Active-only proactive 1v1 DM from an ambiguous/dating single NPC (0 tokens when dormant). */
  async runProactiveRomanceDm(nowMs = Date.now()): Promise<boolean> {
    if (this.isDormant(nowMs) || this.onlinePlayers.length === 0) return false;
    const candidates: Array<{ r: ResidentRuntime; accountId: string; displayName: string }> = [];
    for (const p of this.onlinePlayers) {
      const account = this.db.getAccountById(p.accountId);
      if (!account) continue;
      for (const r of this.residents.values()) {
        if (!isRomanceEligible(r.profile, account.gender) || !hasResidentPhone(r.profile)) continue;
        if (r.thinking) continue;
        const rel = r.memory.getRelationship(p.accountId, p.displayName);
        if (rel.romance < 35 || rel.jealousUntilMs > nowMs) continue;
        const pairKey = `${p.accountId}:${r.profile.id}`;
        const lastDm = this.proactiveRomanceDmAt.get(pairKey) ?? 0;
        if (nowMs - lastDm < PROACTIVE_ROMANCE_PAIR_COOLDOWN_MS) continue;
        candidates.push({ r, accountId: p.accountId, displayName: p.displayName });
      }
    }
    if (candidates.length === 0) return false;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    this.proactiveRomanceDmAt.set(`${picked.accountId}:${picked.r.profile.id}`, nowMs);
    await this.sendProactiveRomanceDmInternal(
      picked.r,
      picked.accountId,
      picked.displayName,
      'invite',
      undefined,
      nowMs,
    );
    return true;
  }

  private async sendProactiveRomanceDmInternal(
    r: ResidentRuntime,
    accountId: string,
    displayName: string,
    kind: 'invite' | 'jealous',
    jealousReason: string | undefined,
    nowMs: number,
  ): Promise<void> {
    const dm = this.db.ensureDmThread(accountId, r.profile.id);
    if (!dm) return;
    const targetAccountIds = [accountId];
    const rel = r.memory.getRelationship(accountId, displayName);
    const lifeState = r.memory.getLifeState(nowMs, this.day, this.minuteOfDay);
    const clockText = formatTownClock(this.getClockState(nowMs));
    const generated = await this.llm.generateProactiveRomanceDm({
      resident: r.profile,
      retentionDays: r.memory.retentionDays,
      targetName: displayName,
      clockText,
      areaName: r.areaName,
      activityLabel: r.activityLabel,
      relationship: rel,
      kind,
      jealousReason,
      lifeState,
    });
    if (this.closed) return;
    const emitted: PhoneMessage[] = [];
    const rollingTurns: Array<{ speaker: string; text: string }> = [];
    await this.emitResidentPhoneBubbles({
      thread: dm,
      resident: r,
      bubbles: generated.bubbles,
      targetAccountIds,
      emitted,
      rollingTurns,
    });
    r.memory.addMemory({
      kind: 'conversation',
      partnerId: accountId,
      partnerName: displayName,
      summary: generated.memorySummary,
      importance: kind === 'jealous' ? 8 : 6,
      createdAt: nowMs,
    });
  }

  private hasExplicitResidentMention(thread: PhoneThread, content: string): boolean {
    return thread.memberIds.some((id) => {
      const profile = this.residents.get(id)?.profile;
      if (!profile) return false;
      return content.includes(`@${profile.nickname}`) || content.includes(`@${profile.name}`);
    });
  }

  /**
   * 0-Token spectator attraction when a real player starts playing at a Community Arcade Venue.
   * Walks 1–2 nearest idle outdoor residents within 45m toward the venue sideline and cheers once.
   */
  attractArcadeSpectators(venueId: ArcadeVenueId, playerName: string): void {
    const venue = getArcadeVenue(venueId);
    if (!venue) return;
    const now = Date.now();
    const pos = getArcadeVenueMapPos(venue);
    const ppm = this.pxPerMeter();

    const candidates = [...this.residents.values()]
      .filter((r) => {
        if (r.floor !== 1 || r.thinking || r.activeWalk || r.followAccountId) return false;
        if (r.actionSlot && !canPreemptSlot(r.actionSlot, 'autonomous')) return false;
        const distM = Math.hypot(r.x - pos.x, r.y - pos.y) / ppm;
        return distM <= 45;
      })
      .sort((a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y))
      .slice(0, 2);

    const cheers =
      venueId === 'basketball'
        ? [
            `哟，${playerName}来球场展身手了，我站边上瞅两球！`,
            `${playerName}这手型巴适，投个空心让大家开开眼！`,
          ]
        : [
            `哇，${playerName}在${venue.shortName}开整了，过去看个热闹！`,
            `${playerName}加油哦，整巴适点！`,
          ];

    candidates.forEach((r, idx) => {
      if (!this.acquireActionSlot(r, 'autonomous')) return;
      r.activityLabel = `围观${playerName}${venue.shortName}`;
      this.triggerGesture(r, 'wave', now);
      void this.startTrackedWalk(
        r,
        { kind: 'landmark', id: venue.landmarkId, name: venue.shortName, x: pos.x, y: pos.y, floor: 1 },
        { maxDistM: 48, timeoutMs: 18_000 },
      ).finally(() => {
        this.releaseActionSlot(r, 'autonomous');
      });
      if (idx === 0 && now - r.lastSpokeAt > 15_000) {
        r.lastSpokeAt = now;
        const line = cheers[Math.floor(Math.random() * cheers.length)];
        this.hooks.onResidentSpeak({
          residentId: r.profile.id,
          displayName: r.profile.nickname,
          channel: 'nearby',
          floor: r.floor,
          x: r.x,
          y: r.y,
          content: line,
        });
      }
    });
  }

  private lastArcadeMemoryAt = new Map<string, number>();

  /**
   * Injects an Arcade Highlight / Community Sighting into residents' episodic memory (with time-of-day
   * context so residents can casually mention who played Parkour / Drone and roughly when!), and
   * optionally broadcasts genuine highlights at most once per 5 minutes to group chat & Street Feed.
   */
  recordArcadeHighlight(params: {
    venueId: ArcadeVenueId;
    playerName: string;
    summary: string;
    isNewRecord: boolean;
    wonRival?: string;
    broadcast?: boolean;
  }): boolean {
    const venue = getArcadeVenue(params.venueId);
    if (!venue) return false;
    const now = Date.now();
    const clockLabel = formatTownClock(this.getClockState(now));
    const memKey = `${params.playerName}:${venue.id}`;
    const prevMemAt = this.lastArcadeMemoryAt.get(memKey) ?? 0;
    const isTownWide = venue.gameId === 'parkour' || venue.gameId === 'drone';

    const pos = getArcadeVenueMapPos(venue);
    const sorted = [...this.residents.values()].sort(
      (a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y),
    );
    // Whole-community activities (Parkour across avenues / Drone overhead) are noticed by 2 nearby + 2 roaming residents
    const witnesses = sorted.slice(0, 2);
    if (isTownWide && sorted.length > 4) {
      const rest = sorted.slice(2).filter((r) => r.floor === 1);
      const pool = rest.length >= 2 ? rest : sorted.slice(2);
      for (let k = 0; k < 2 && pool.length > 0; k++) {
        const idx = Math.floor(Math.random() * pool.length);
        witnesses.push(pool.splice(idx, 1)[0]);
      }
    }

    // Throttle routine memory writes to once per 2 min per player/game (always write on new record)
    if (params.isNewRecord || now - prevMemAt >= 2 * 60_000) {
      this.lastArcadeMemoryAt.set(memKey, now);
      for (const r of witnesses) {
        r.memory.addMemory({
          kind: 'event',
          summary: `${clockLabel}左右，看到${params.playerName}在社区玩${venue.shortName}（${params.summary}）`,
          importance: params.isNewRecord ? 6 : isTownWide ? 4 : 5,
          createdAt: now,
        });
        this.pushLastAction(r, `看到${params.playerName}${params.summary}`);
      }
    }

    if (params.broadcast === false) return false;

    const HIGHLIGHT_COOLDOWN_MS = 5 * 60_000;
    if (now - this.lastArcadeHighlightBroadcastAt < HIGHLIGHT_COOLDOWN_MS) {
      return false;
    }
    const announcer = witnesses.find((r) => hasResidentPhone(r.profile)) ?? witnesses[0];
    if (!announcer) return false;
    this.lastArcadeHighlightBroadcastAt = now;

    const tag = params.isNewRecord
      ? '直接刷新了咱们社区榜首纪录！'
      : params.wonRival
        ? `把${params.wonRival}都赢下来了，硬是厉害！`
        : '围观的街坊都在拍手叫好！';
    const content = `刚在${venue.shortName}撞见${params.playerName}${params.summary}，${tag}`;
    const item: StreetFeedItem = {
      id: `arcade_${now}_${Math.random().toString(36).slice(2, 6)}`,
      category: 'life_event',
      authorId: announcer.profile.id,
      authorName: announcer.profile.nickname,
      content,
      landmarkId: venue.landmarkId,
      landmarkName: venue.name,
      residentIds: witnesses.map((r) => r.profile.id),
      createdAt: now,
      clockText: clockLabel,
    };
    this.db.addStreetFeedItem(item);
    this.hooks.onStreetFeed?.(item);
    const pubMsg = this.db.savePhoneMessage({
      threadId: PUBLIC_GROUP_ID,
      senderKind: 'resident',
      senderId: announcer.profile.id,
      senderName: announcer.profile.nickname,
      content,
      landmarkId: venue.landmarkId,
      createdAt: now,
    });
    this.hooks.onPhoneMessage?.(pubMsg, null);
    return true;
  }

  close(): void {
    this.closed = true;
    if (this.simTimer) clearInterval(this.simTimer);
    for (const r of this.residents.values()) {
      r.activeTurnAbort?.abort();
      r.activeTurnAbort = null;
      this.cancelActiveWalk(r, '');
      r.memory.close();
    }
  }
}
