import crypto from 'node:crypto';
import path from 'node:path';
import {
  ADULT_WALK_SPEED_MPS,
  DEFAULT_RESIDENTS,
  DIORAMA_INDOORS_LANDMARK_IDS,
  DIORAMA_PX_PER_METER,
  ELDER_WALK_SPEED_MPS,
  IDLE_DORMANCY_MS,
  MultiFloorNavigator,
  PUBLIC_GROUP_ID,
  RESIDENT_ELDER_HURRY_SPEED_MPS,
  RESIDENT_HURRY_RUN_SPEED_MPS,
  RIDER_RESIDENT_ID,
  RIDER_SCOOTER_SPEED_SCALE,
  dioramaPushOutOfCollider,
  findBuildingFloorAtPoint,
  formatTownClock,
  getActiveScheduleBlock,
  getSystemTownClock,
  glbWorldToMap,
  isInsideMainRoadway,
  isPedestrianRedAtCurb,
  isRomanceEligible,
  mapToGlbMeters,
  resolveDioramaSolidCollisions,
  type AgeGroup,
  type FamiliarityLabel,
  type ResidentActionPose,
  type ResidentSnapshot,
  type RomanceLabel,
  type StreetFeedItem,
  type TownClockState,
  type TownMap,
} from '@aitown/shared';
import type { TownDatabase } from './db.js';
import { TownLifeDirector, type DirectorAction, type DirectorFeedPost } from './lifeDirector.js';
import { ResidentLlmClient, type LlmCacheStatsSnapshot } from './llmClient.js';
import { SalienceBudgetGate, formatPerceptionFrame } from './agentPerception.js';
import { canPreemptSlot, type ActionSlotKind } from './actionRunner.js';
import { VISION_SCAN_INTERVAL_MS, type MeterPoint } from './residentVision.js';
import {
  ResidentMemoryStore,
  deriveMoodCue,
  type DecisionLogEntry,
  type LifeSummaryRecord,
  type ResidentLifeState,
} from './residentMemory.js';
import { fetchUrlForResident, type UrlReaderFn } from './urlReader.js';
import { searchWebLive, type WebSearchFn } from './webSearch.js';
import {
  type PendingCommitment,
  type ResidentRuntime,
  type ResidentEngineHooks,
  type ResidentEngineOptions,
  CO_SEAT_DEFAULT_MS,
  type PendingPhoneTrigger,
  type ActiveDeliveryTask,
} from './residentEngine/helpers.js';
import { applyMixins } from './mixins.js';
import { perceptionMethods } from './residentEngine/perception.js';
import { movementMethods } from './residentEngine/movement.js';
import { socialMethods } from './residentEngine/social.js';
import { commitmentsMethods } from './residentEngine/commitments.js';
import { humanDialogueMethods } from './residentEngine/humanDialogue.js';
import { phoneMethods } from './residentEngine/phone.js';
import { deliveryMethods } from './residentEngine/delivery.js';
import { romanceMethods } from './residentEngine/romance.js';
import { arcadeMethods } from './residentEngine/arcade.js';

type ResidentEngineModules = typeof perceptionMethods &
  typeof movementMethods &
  typeof socialMethods &
  typeof commitmentsMethods &
  typeof humanDialogueMethods &
  typeof phoneMethods &
  typeof deliveryMethods &
  typeof romanceMethods &
  typeof arcadeMethods;

// Domain methods live in ./residentEngine/*.ts and are installed on the prototype below.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ResidentEngine extends ResidentEngineModules {}

export class ResidentEngine {
  db: TownDatabase;
  map: TownMap;
  mapLookupsFor: TownMap | null = null;
  mapLookups: {
    lmById: Map<string, TownMap['landmarks'][number]>;
    bldgById: Map<string, TownMap['buildings'][number]>;
  } = { lmById: new Map(), bldgById: new Map() };
  navigator: MultiFloorNavigator;
  hooks: ResidentEngineHooks;
  llm: ResidentLlmClient;
  webSearch: WebSearchFn;
  urlReader: UrlReaderFn;
  phoneTypingDelayMs: number;
  coSeatTickMs: number;
  director: TownLifeDirector;
  activePhoneThreads = new Set<string>();
  pendingPhoneTriggers = new Map<string, PendingPhoneTrigger>();
  lastArcadeHighlightBroadcastAt = 0;
  residents = new Map<string, ResidentRuntime>();
  residentOrder: string[] = [];

  day: number;
  minuteOfDay: number;
  onlineHumanCount = 0;
  onlinePlayers: Array<{ accountId: string; displayName: string }> = [];
  lastHumanActivityAt = Date.now();
  lastTickAt = Date.now();
  lastClockEmitAt = 0;
  lastScheduleCheckAt = 0;
  lastGreetCheckAt = 0;
  lastFollowCheckAt = 0;
  lastSalienceScanAt = 0;
  lastSocialScanAt = 0;
  lastCoSeatScanAt = 0;
  nextProactiveTopicAt = 0;
  nextProactiveRomanceDmAt = 0;
  recentProactiveSeedIds: string[] = [];
  coSeatAccumMs = new Map<string, number>();
  coSeatDailyCount = new Map<string, { day: number; count: number }>();
  proactiveRomanceDmAt = new Map<string, number>();
  jealousyTriggeredAt = new Map<string, number>();
  recentRomanceDeliveries = new Map<
    string,
    Array<{ residentId: string; residentName: string; itemName: string; at: number }>
  >();
  salienceCursor = 0;
  salienceGate = new SalienceBudgetGate();
  pairCooldowns = new Map<string, number>();
  activeDelivery: ActiveDeliveryTask | null = null;

  /** 楼体轮廓（米空间），视线遮挡只算楼体（ADR 0018） */
  visionBlockers: MeterPoint[][] = [];
  lastVisionScanAt = 0;
  /** 真人上一拍的位置，用于推断走/跑（玩家状态里没有移动标记） */
  playerMoveSamples = new Map<string, { u: number; w: number; at: number }>();

  simTimer: ReturnType<typeof setInterval> | null = null;
  closed = false;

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

  publishFeedPost(post: DirectorFeedPost): void {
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

  applyDirectorActions(actions: DirectorAction[], nowMs = Date.now()): void {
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

  toMeters(x: number, y: number): { u: number; w: number } {
    return mapToGlbMeters(this.map, x, y);
  }

  pxPerMeter(): number {
    return this.map.meta.glbScene?.pxPerMeter ?? DIORAMA_PX_PER_METER;
  }

  /** Landmark/building id lookups, rebuilt only when the map object is swapped (getSnapshots runs at 20Hz). */
  getMapLookups(): { lmById: Map<string, TownMap["landmarks"][number]>; bldgById: Map<string, TownMap["buildings"][number]>; } {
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

  getResidentDebug(residentId: string, nowMs = Date.now()): { residentId: string; retentionDays: number; lifeState: ResidentLifeState; lifeSummary: LifeSummaryRecord | null; memoryCount: number; decisionLogs: DecisionLogEntry[]; memories: { id: number; kind: string; partnerName: string | null; summary: string; privateNote: string | null; importance: number; timeAgo: string; }[]; relationships: { targetId: string; targetName: string; affinity: number; face: number; familiarity: FamiliarityLabel; romance: number; romanceCommitted: boolean; romanceLabel: RomanceLabel | null; jealousyStrikes: number; romanceNote: string | null; favors: any; }[]; profile: { id: string; name: string; nickname: string; age: number; ageGroup: AgeGroup; occupation: string; }; clock: TownClockState; pendingCommitment: PendingCommitment | null; activeState: { areaName: string; activityLabel: string; moving: boolean; seatSlotId: string | null; actionPose: ResidentActionPose; actionSlot: ActionSlotKind | null; talkingWithName: string | null; followingPlayerName: string | null; lastActions: string[]; }; perceptionPreview: string; budget: { autonomousHourCalls: number; autonomousHourLimit: number; globalAutonomousMinuteCalls: number; globalAutonomousMinuteLimit: number; }; cacheStats: LlmCacheStatsSnapshot; } | null {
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

  isActiveCommitmentHours(): boolean {
    return this.minuteOfDay >= 7 * 60 && this.minuteOfDay < 23 * 60;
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

      const traffic = this.hooks.getTrafficContext?.();
      const outdoorGround = r.floor === 1 && !this.isHiddenIndoors(r, now);
      const prevIso = this.toMeters(r.x, r.y);
      if (outdoorGround && traffic) {
        const wpIso = this.toMeters(wp.x, wp.y);
        const stepDx = wpIso.u - prevIso.u;
        const stepDz = wpIso.w - prevIso.w;
        const stepLen = Math.hypot(stepDx, stepDz);
        if (stepLen > 1e-4 && isPedestrianRedAtCurb(prevIso.u, prevIso.w, stepDx / stepLen, stepDz / stepLen, traffic.sig)) {
          const faceYaw = Math.atan2(stepDx, stepDz);
          if (r.moving || Math.abs(r.yawRad - faceYaw) > 0.05) {
            r.moving = false;
            r.yawRad = faceYaw;
            movedAny = true;
          }
          continue;
        }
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
      let speedMps =
        r.vehicle === 'delivery_scooter'
          ? ADULT_WALK_SPEED_MPS * RIDER_SCOOTER_SPEED_SCALE
          : life.bodyCondition === 'limping'
            ? baseMps * 0.58
            : r.hurrying
              ? r.profile.age >= 60
                ? RESIDENT_ELDER_HURRY_SPEED_MPS
                : RESIDENT_HURRY_RUN_SPEED_MPS
              : baseMps;
      // Already mid-crossing when light changes: briskly finish crossing out of the roadway
      if (outdoorGround && traffic && isInsideMainRoadway(prevIso.u, prevIso.w)) {
        const wpIso = this.toMeters(wp.x, wp.y);
        const alongX = Math.abs(wpIso.u - prevIso.u) >= Math.abs(wpIso.w - prevIso.w);
        const pedGreen = alongX ? traffic.sig.ew === 'green' : traffic.sig.ns === 'green';
        if (!pedGreen) {
          speedMps = Math.max(speedMps, r.profile.age >= 60 ? 1.8 : 2.35);
        }
      }
      // Carry remaining distance across consecutive waypoints so corner turns never stall for a tick
      let remaining = speedMps * this.pxPerMeter() * dt;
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
      if (outdoorGround && this.map.meta.glbScene) {
        let curIso = this.toMeters(r.x, r.y);
        let pushed = false;
        if (traffic) {
          for (const vb of traffic.vehicleBoxes) {
            const res = dioramaPushOutOfCollider(vb, curIso.u, curIso.w, 0.42);
            if (res) {
              curIso = { u: res.x, w: res.z };
              pushed = true;
            }
          }
        }
        const solid = resolveDioramaSolidCollisions(curIso.u, curIso.w, 0.32);
        if (solid.hit) {
          curIso = { u: solid.x, w: solid.z };
          pushed = true;
        }
        if (pushed) {
          const mp = glbWorldToMap(this.map.meta.glbScene, curIso.u, curIso.w);
          r.x = mp.x;
          r.y = mp.y;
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

  // ==================== Real-Human ↔ Single-NPC Romance & Multi-Timing Jealousy ====================

  lastArcadeMemoryAt = new Map<string, number>();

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

applyMixins(ResidentEngine, [
  perceptionMethods,
  movementMethods,
  socialMethods,
  commitmentsMethods,
  humanDialogueMethods,
  phoneMethods,
  deliveryMethods,
  romanceMethods,
  arcadeMethods,
]);
