import crypto from 'node:crypto';
import path from 'node:path';
import {
  CHAT_NEARBY_RADIUS_PX,
  CHAT_WHISPER_RADIUS_PX,
  DEFAULT_RESIDENTS,
  IDLE_DORMANCY_MS,
  MAX_MENTION_RESPONDERS,
  MultiFloorNavigator,
  PUBLIC_GROUP_ID,
  advanceTownClock,
  extractFirstHttpUrl,
  formatTownClock,
  getActiveScheduleBlock,
  hasResidentPhone,
  isNightMinute,
  resolveResidentLandmark,
  screenToIso,
  type ChatChannel,
  type FamiliarityLabel,
  type InteractionSlot,
  type PhoneMessage,
  type PhoneThread,
  type PhoneTypingEvent,
  type Point,
  type ResidentActionPose,
  type ResidentProfile,
  type ResidentSnapshot,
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
import { ResidentLlmClient, type DialogueDecision, type LlmConfig } from './llmClient.js';
import {
  ResidentMemoryStore,
  deriveMoodCue,
  mentionsBeyondRetention,
} from './residentMemory.js';
import { fetchUrlForResident, type UrlReadResult, type UrlReaderFn } from './urlReader.js';
import { searchWebLive, type WebSearchFn } from './webSearch.js';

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
  currentScheduleKey: string;
  route: RouteStep[];
  waypoints: Point[];
  pendingSlotId: string | null;
  thinking: boolean;
  actionPose: ResidentActionPose;
  talkingToName: string | null;
  talkingUntil: number;
  lastSpokeAt: number;
  recentTurns: Array<{ speaker: string; text: string }>;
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
  disableTimers?: boolean;
}

const RESIDENT_WALK_SPEED = 112;
const PAIR_COOLDOWN_MS = 8 * 60 * 1000;
const NEARBY_REPLY_COOLDOWN_MS = 22_000;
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

export class ResidentEngine {
  private db: TownDatabase;
  private map: TownMap;
  private navigator: MultiFloorNavigator;
  private hooks: ResidentEngineHooks;
  private llm: ResidentLlmClient;
  private webSearch: WebSearchFn;
  private urlReader: UrlReaderFn;
  private phoneTypingDelayMs: number;
  private director: TownLifeDirector;
  private activePhoneThreads = new Set<string>();
  private pendingPhoneTriggers = new Map<string, PendingPhoneTrigger>();
  private residents = new Map<string, ResidentRuntime>();
  private residentOrder: string[] = [];

  private day: number;
  private minuteOfDay: number;
  private onlineHumanCount = 0;
  private lastHumanActivityAt = Date.now();
  private lastTickAt = Date.now();
  private lastClockSaveAt = Date.now();
  private lastClockEmitAt = 0;
  private lastScheduleCheckAt = 0;
  private lastMacroLlmAt = 0;
  private lastSocialScanAt = 0;
  private macroCursor = 0;
  private pairCooldowns = new Map<string, number>();

  private simTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: ResidentEngineOptions) {
    this.db = options.db;
    this.map = options.initialMap;
    this.navigator = new MultiFloorNavigator(options.initialMap);
    this.hooks = options.hooks;
    this.llm = new ResidentLlmClient(options.llmConfig);
    this.webSearch = options.webSearch ?? searchWebLive;
    this.urlReader = options.urlReader ?? fetchUrlForResident;
    this.phoneTypingDelayMs = options.phoneTypingDelayMs ?? 1500;
    this.director = new TownLifeDirector(options.db);

    const savedClock = this.db.getTownClock();
    this.day = savedClock.day;
    this.minuteOfDay = savedClock.minuteOfDay;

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
        areaName: lm?.name ?? '玉林广场',
        currentScheduleKey: `${activeBlock.startHour}_${activeBlock.landmarkId}`,
        route: [],
        waypoints: [],
        pendingSlotId: null,
        thinking: false,
        actionPose: null,
        talkingToName: null,
        talkingUntil: 0,
        lastSpokeAt: 0,
        recentTurns: [],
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
        content: '【幸福路派出所便民提醒】近期冒充亲戚借钱、高息保健品理财骗局抬头，各位大爷嬢嬢转账前一定先核实，有事随时到农商行旁派出所找我！',
        landmarkId: 'lm_bulletin_board',
        landmarkName: '社区失信通报栏',
        residentIds: ['res_zhou_pianjing'],
        createdAt: Date.now(),
        clockText: formatTownClock({ day: this.day, minuteOfDay: this.minuteOfDay }),
      });
    }

    if (!options.disableTimers) {
      this.simTimer = setInterval(() => this.step(Date.now()), 100);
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

  getDirector(): TownLifeDirector {
    return this.director;
  }

  triggerLifeEvent(eventId: string, nowMs = Date.now()): DirectorAction[] {
    const actions = this.director.triggerPersonalEventById(
      eventId,
      this.day,
      this.minuteOfDay,
      nowMs,
      (id) => this.residents.get(id)?.memory ?? null,
    );
    this.applyDirectorActions(actions);
    return actions;
  }

  startMiniArc(arcId: string, nowMs = Date.now()): DirectorAction[] {
    const actions = this.director.startArcById(
      arcId,
      this.day,
      this.minuteOfDay,
      nowMs,
      (id) => this.residents.get(id)?.memory ?? null,
    );
    this.applyDirectorActions(actions);
    return actions;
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
      clockText: formatTownClock({ day: this.day, minuteOfDay: this.minuteOfDay }),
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

  private applyDirectorActions(actions: DirectorAction[]): void {
    for (const act of actions) {
      if (act.feedPost) {
        this.publishFeedPost(act.feedPost);
      }
      const r = this.residents.get(act.residentId);
      if (!r || r.thinking || r.talkingToName) continue;
      r.currentScheduleKey = `override_${act.overrideLandmarkId}_${act.overrideActivity}`;
      this.planResidentDestination(r, act.overrideLandmarkId, act.overrideActivity);
    }
    if (actions.length > 0) {
      this.hooks.onResidentsDirty();
    }
  }

  getClockState(now = Date.now()): TownClockState {
    return {
      day: this.day,
      minuteOfDay: Math.floor(this.minuteOfDay),
      paused: this.onlineHumanCount <= 0,
      dormant: this.isDormant(now),
      isNightByClock: isNightMinute(this.minuteOfDay),
    };
  }

  reloadMap(nextMap: TownMap): void {
    this.map = nextMap;
    this.navigator.rebuildAll(nextMap);
  }

  getSnapshots(): ResidentSnapshot[] {
    const now = Date.now();
    return this.residentOrder.map((id) => {
      const r = this.residents.get(id)!;
      const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
      return {
        residentId: r.profile.id,
        name: r.profile.name,
        nickname: r.profile.nickname,
        ageGroup: r.profile.ageGroup,
        occupation: r.profile.occupation,
        appearance: r.profile.appearance,
        x: Math.round(r.x),
        y: Math.round(r.y),
        floor: r.floor,
        yawRad: r.yawRad,
        moving: r.moving,
        seatSlotId: r.seatSlotId,
        activityLabel: r.activityLabel,
        areaName: r.areaName,
        thinking: r.thinking,
        actionPose: r.actionPose,
        moodCue: deriveMoodCue(life),
        talkingToName: r.talkingToName,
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

  getResidentDebug(residentId: string, nowMs = Date.now()) {
    const r = this.residents.get(residentId);
    if (!r) return null;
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
      ...r.memory.getDebugDump(nowMs),
    };
  }

  getMemoryStore(residentId: string): ResidentMemoryStore | null {
    return this.residents.get(residentId)?.memory ?? null;
  }

  private releaseResidentSeat(r: ResidentRuntime): void {
    if (!r.seatSlotId) return;
    this.hooks.releaseSlot(r.seatSlotId, r.profile.id);
    r.seatSlotId = null;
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
    const candidateSlot = this.hooks.findFreeSlot(
      preferSlotPrefix ?? lm.id,
      lm.floor,
      lm.x,
      lm.y,
    );
    const destX = candidateSlot ? candidateSlot.x : lm.x;
    const destY = candidateSlot ? candidateSlot.y : lm.y;

    const steps = this.navigator.planRoute(
      { x: r.x, y: r.y, floor: r.floor },
      { x: destX, y: destY, floor: lm.floor },
    );
    r.activityLabel = activityLabel;
    r.areaName = lm.name;
    r.pendingSlotId = candidateSlot?.id ?? null;

    if (steps && steps.length > 0) {
      r.route = [...steps];
      r.waypoints = [];
      const first = r.route.shift();
      if (first?.type === 'walk') r.waypoints = [...first.waypoints];
      else if (first?.type === 'portal') r.route.unshift(first);
      r.moving = true;
    } else {
      // Fallback: already at destination or direct place
      r.route = [];
      r.waypoints = [];
      r.moving = false;
      this.trySitAtPendingSlot(r);
    }
    this.hooks.onResidentsDirty();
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
    }
  }

  /** Simulation tick (exposed for deterministic unit tests too). */
  step(now = Date.now()): void {
    const rawDtMs = Math.max(0, Math.min(2000, now - this.lastTickAt));
    this.lastTickAt = now;

    // 0 humans online -> completely paused (zero clock advance, zero movement, zero LLM)
    if (this.onlineHumanCount <= 0) return;

    // Advance virtual town clock
    const nextClock = advanceTownClock(this.day, this.minuteOfDay, rawDtMs);
    this.day = nextClock.day;
    this.minuteOfDay = nextClock.minuteOfDay;

    if (now - this.lastClockSaveAt >= 30_000) {
      this.lastClockSaveAt = now;
      this.db.saveTownClock(this.day, this.minuteOfDay);
    }
    if (now - this.lastClockEmitAt >= 4_000) {
      this.lastClockEmitAt = now;
      this.hooks.onClockTick(this.getClockState(now));
    }

    const dt = rawDtMs / 1000;
    let movedAny = false;

    // Step resident walking along A* waypoints (runs even when idle-dormant so street stays alive)
    for (const r of this.residents.values()) {
      if (r.talkingUntil > 0 && now >= r.talkingUntil && !r.thinking) {
        r.talkingToName = null;
        r.talkingUntil = 0;
        movedAny = true;
      }

      if (r.thinking || r.talkingToName) {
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
        continue;
      }

      const dx = wp.x - r.x;
      const dy = wp.y - r.y;
      const dist = Math.hypot(dx, dy);
      const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
      const speedScale = life.bodyCondition === 'limping' ? 0.58 : 1;
      const stepDist = RESIDENT_WALK_SPEED * speedScale * dt;
      const prevIso = screenToIso(r.x, r.y);
      if (dist <= stepDist + 2) {
        r.x = wp.x;
        r.y = wp.y;
        r.waypoints.shift();
        if (r.waypoints.length === 0 && r.route.length === 0) {
          r.moving = false;
          this.trySitAtPendingSlot(r);
        }
      } else {
        r.x += (dx / dist) * stepDist;
        r.y += (dy / dist) * stepDist;
        r.moving = true;
      }
      const nextIso = screenToIso(r.x, r.y);
      if (Math.hypot(nextIso.u - prevIso.u, nextIso.w - prevIso.w) > 1e-4) {
        r.yawRad = Math.atan2(nextIso.u - prevIso.u, nextIso.w - prevIso.w);
      }
      movedAny = true;
    }

    if (movedAny) {
      this.hooks.onResidentsDirty();
    }

    // Zero-token Life Director + rule-based hourly schedule transitions (0 LLM tokens!)
    if (now - this.lastScheduleCheckAt >= 5_000) {
      this.lastScheduleCheckAt = now;
      const directorActions = this.director.tick({
        day: this.day,
        minuteOfDay: this.minuteOfDay,
        nowMs: now,
        getMemory: (id) => this.residents.get(id)?.memory ?? null,
      });
      this.applyDirectorActions(directorActions);

      for (const r of this.residents.values()) {
        if (r.thinking || r.talkingToName) continue;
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

    // Track 1 low-frequency macro LLM decision (1 resident every 90s; saves >75% idle tokens!)
    if (now - this.lastMacroLlmAt >= 90_000) {
      this.lastMacroLlmAt = now;
      void this.runMacroHeartbeat(now);
    }

    // Track 2 autonomous NPC-to-NPC social proximity encounter (checked every 14s)
    if (now - this.lastSocialScanAt >= 14_000) {
      this.lastSocialScanAt = now;
      void this.tryAutonomousNpcChat(now);
    }
  }

  private async runMacroHeartbeat(now: number): Promise<void> {
    if (this.isDormant(now) || this.residentOrder.length === 0) return;
    const id = this.residentOrder[this.macroCursor++ % this.residentOrder.length];
    const r = this.residents.get(id);
    if (!r || r.moving || r.thinking || r.talkingToName) return;
    // Skip routine idle LLM calls while resident is already acting out a 0-token Life Event or Mini-Arc
    const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
    if (life.overrideLandmarkId) return;

    const recentMemories = r.memory.retrieve(r.areaName, null, 4, now);
    const availablePlaces = this.map.landmarks.map((l) => l.name);
    const decision = await this.llm.generateIdleDecision({
      resident: r.profile,
      retentionDays: r.memory.retentionDays,
      clockText: formatTownClock({ day: this.day, minuteOfDay: this.minuteOfDay }),
      currentArea: r.areaName,
      availablePlaces,
      recentMemories,
    });
    if (!decision || this.isDormant()) return;

    if (decision.activityLabel) {
      r.activityLabel = decision.activityLabel;
      this.hooks.onResidentsDirty();
    }
    if (decision.goToPlace) {
      const target = resolveResidentLandmark(decision.goToPlace, this.map);
      if (target && target.name !== r.areaName) {
        this.planResidentDestination(
          r,
          target.id,
          decision.activityLabel ?? `去${target.name}`,
        );
      }
    }
    if (decision.mutter && now - r.lastSpokeAt >= 45_000) {
      r.lastSpokeAt = now;
      // Record autonomous resident thoughts/events in private memory only; never push unsolicited to players
      r.memory.addMemory({
        kind: 'event',
        summary: `在${r.areaName}${r.activityLabel}时念叨：“${decision.mutter}”`,
        importance: 4,
      });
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
    const isoA = screenToIso(a.x, a.y);
    const isoB = screenToIso(b.x, b.y);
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
    const clockText = formatTownClock({ day: this.day, minuteOfDay: this.minuteOfDay });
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
      if (lifeA.obsession && lifeA.obsessionImportance >= 7) {
        const rumor = buildSecondhandGossip(a.profile.nickname, lifeA.obsessionKey, lifeA.obsession);
        const isGossipHub =
          b.profile.id === 'res_zhang_niangniang' || b.profile.id === 'res_wang_laoban';
        b.memory.addGossipIfNew({
          sourceId: a.profile.id,
          sourceName: a.profile.nickname,
          dedupToken: lifeA.obsessionKey ?? rumor.slice(0, 20),
          summary: rumor,
          importance: isGossipHub ? 9 : 7,
        });
      }
      if (lifeB.obsession && lifeB.obsessionImportance >= 7) {
        const rumor = buildSecondhandGossip(b.profile.nickname, lifeB.obsessionKey, lifeB.obsession);
        const isGossipHub =
          a.profile.id === 'res_zhang_niangniang' || a.profile.id === 'res_wang_laoban';
        a.memory.addGossipIfNew({
          sourceId: b.profile.id,
          sourceName: b.profile.nickname,
          dedupToken: lifeB.obsessionKey ?? rumor.slice(0, 20),
          summary: rumor,
          importance: isGossipHub ? 9 : 7,
        });
      }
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
   * Direct human-to-resident conversation (highest LLM priority).
   * Returns ONLY spoken `speech` + qualitative `familiarity` — NEVER exposes privateNote or numbers.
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
    if (r.thinking) {
      return { ok: false, error: `${r.profile.nickname}正在想怎么回你呢` };
    }

    // 0-second immediate response state: stop walking, turn toward human, show "…" bubble
    if (!r.seatSlotId) {
      const isoR = screenToIso(r.x, r.y);
      const isoH = screenToIso(params.speakerX, params.speakerY);
      r.yawRad = Math.atan2(isoH.u - isoR.u, isoH.w - isoR.w);
    }
    r.moving = false;
    r.thinking = true;
    r.talkingToName = params.displayName;
    r.talkingUntil = Date.now() + 45_000;
    this.hooks.onResidentsDirty();

    let finalDecision: DialogueDecision;
    try {
      const now = Date.now();
      const memories = r.memory.retrieve(params.utterance, params.accountId, 6, now);
      const askedBeyondRetention = mentionsBeyondRetention(params.utterance, r.memory.retentionDays);
      const rel = r.memory.getRelationship(params.accountId, params.displayName);
      const lifeState = r.memory.getLifeState(now, this.day, this.minuteOfDay);
      const clockText = formatTownClock({ day: this.day, minuteOfDay: this.minuteOfDay });

      finalDecision = await this.llm.generateDialogue({
        resident: r.profile,
        retentionDays: r.memory.retentionDays,
        speakerName: params.displayName,
        speakerIsHuman: true,
        utterance: params.utterance,
        clockText,
        areaName: r.areaName,
        activityLabel: r.activityLabel,
        relationship: rel,
        memories,
        askedBeyondRetention,
        recentTurns: r.recentTurns.slice(-4),
        lifeState,
        allowWebSearch: r.profile.cognitive.lookupStyle !== 'no_phone',
      });

      // Two-stage live lookup performance (Stage 1 hold line + 3D phone/think pose -> live WebSearch -> Stage 2)
      if (
        finalDecision.needSearch &&
        finalDecision.searchQuery &&
        r.profile.cognitive.lookupStyle !== 'no_phone'
      ) {
        const lookupMode: 'phone' | 'think' =
          finalDecision.lookupMode === 'think' ? 'think' : 'phone';
        const holdLine = finalDecision.speech;
        r.actionPose = lookupMode;
        r.thinking = true;
        r.lastSpokeAt = Date.now();
        this.hooks.onResidentSpeak({
          residentId: r.profile.id,
          displayName: r.profile.nickname,
          channel,
          floor: r.floor,
          x: r.x,
          y: r.y,
          content: holdLine,
          targetAccountId: params.accountId,
          targetName: params.displayName,
        });
        this.hooks.onResidentsDirty();

        const searchResults = await this.webSearch(finalDecision.searchQuery, 4).catch(() => []);
        finalDecision = await this.llm.generatePostSearchDialogue({
          resident: r.profile,
          retentionDays: r.memory.retentionDays,
          speakerName: params.displayName,
          utterance: params.utterance,
          holdLine,
          searchQuery: finalDecision.searchQuery,
          lookupMode,
          results: searchResults,
          clockText,
          areaName: r.areaName,
          relationship: rel,
          lifeState,
        });
      }
    } finally {
      r.actionPose = null;
      r.thinking = false;
      this.hooks.onResidentsDirty();
    }

    const finishedAt = Date.now();
    r.lastSpokeAt = finishedAt;
    r.talkingUntil = finishedAt + 45_000;
    r.recentTurns = [
      ...r.recentTurns.slice(-4),
      { speaker: params.displayName, text: params.utterance },
      { speaker: r.profile.nickname, text: finalDecision.speech },
    ];

    this.applyDialogueLifeEffect(r, finalDecision, finishedAt, params.displayName);
    this.recordOutcome(r, params.accountId, params.displayName, finalDecision);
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

    return { ok: true, speech: finalDecision.speech, familiarity };
  }

  /** Nearby loud human chat (~13m) naturally triggers at most 1 closest idle resident to chime in. */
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
    let best: ResidentRuntime | null = null;
    let bestDist = CHAT_NEARBY_RADIUS_PX;
    for (const r of this.residents.values()) {
      if (r.floor !== params.floor || r.thinking) continue;
      if (now - r.lastSpokeAt < NEARBY_REPLY_COOLDOWN_MS) continue;
      const d = Math.hypot(r.x - params.x, r.y - params.y);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    if (!best) return;
    await this.handleHumanTalk({
      accountId: params.accountId,
      displayName: params.displayName,
      residentId: best.profile.id,
      utterance: params.content,
      speakerX: params.x,
      speakerY: params.y,
      speakerFloor: params.floor,
      channel: 'nearby',
    });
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

        this.hooks.onPhoneTyping?.(
          {
            threadId: thread.id,
            residentId: r.profile.id,
            residentName: r.profile.nickname,
            typing: true,
          },
          targetAccountIds,
        );
        r.actionPose = 'phone';
        this.hooks.onResidentsDirty();

        try {
          if (this.phoneTypingDelayMs > 0) {
            const jitter = Math.round(this.phoneTypingDelayMs * (0.7 + Math.random() * 0.7));
            await new Promise((resolve) => setTimeout(resolve, jitter));
          }

          const now = Date.now();
          const memories = r.memory.retrieve(content, accountId, 6, now);
          const askedBeyondRetention = mentionsBeyondRetention(content, r.memory.retentionDays);
          const rel = r.memory.getRelationship(accountId, displayName);
          const lifeState = r.memory.getLifeState(now, this.day, this.minuteOfDay);
          const clockText = formatTownClock({ day: this.day, minuteOfDay: this.minuteOfDay });

          let decision = await this.llm.generateDialogue({
            resident: r.profile,
            retentionDays: r.memory.retentionDays,
            speakerName: displayName,
            speakerIsHuman: true,
            utterance: content,
            clockText,
            areaName: r.areaName,
            activityLabel: r.activityLabel,
            relationship: rel,
            memories,
            askedBeyondRetention,
            recentTurns: rollingTurns.slice(-6),
            lifeState,
            allowWebSearch: !urlReading,
            phoneContext: {
              threadTitle: thread.title,
              isGroup: thread.kind !== 'dm',
              groupMemberNames: memberNames,
              urlReading,
            },
          });

          if (!urlReading && decision.needSearch && decision.searchQuery) {
            const holdLine = decision.speech;
            const searchResults = await this.webSearch(decision.searchQuery, 4).catch(() => []);
            decision = await this.llm.generatePostSearchDialogue({
              resident: r.profile,
              retentionDays: r.memory.retentionDays,
              speakerName: displayName,
              utterance: content,
              holdLine,
              searchQuery: decision.searchQuery,
              lookupMode: 'phone',
              results: searchResults,
              clockText,
              areaName: r.areaName,
              relationship: rel,
              lifeState,
            });
          }

          const finishedAt = Date.now();
          r.lastSpokeAt = finishedAt;
          this.applyDialogueLifeEffect(r, decision, finishedAt, displayName);
          this.recordOutcome(r, accountId, displayName, decision);
          const familiarity = r.memory.getFamiliarity(accountId);
          this.hooks.onFamiliarityChange?.(accountId, r.profile.id, familiarity);

          const replyMsg = this.db.savePhoneMessage({
            threadId: thread.id,
            senderKind: 'resident',
            senderId: r.profile.id,
            senderName: r.profile.nickname,
            content: decision.speech,
            createdAt: finishedAt,
          });
          emitted.push(replyMsg);
          rollingTurns.push({ speaker: r.profile.nickname, text: decision.speech });
          this.hooks.onPhoneMessage?.(replyMsg, targetAccountIds);
        } finally {
          r.actionPose = null;
          this.hooks.onPhoneTyping?.(
            {
              threadId: thread.id,
              residentId: r.profile.id,
              residentName: r.profile.nickname,
              typing: false,
            },
            targetAccountIds,
          );
          this.hooks.onResidentsDirty();
        }
      }

      return emitted;
    } finally {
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
  }

  private hasExplicitResidentMention(thread: PhoneThread, content: string): boolean {
    return thread.memberIds.some((id) => {
      const profile = this.residents.get(id)?.profile;
      if (!profile) return false;
      return content.includes(`@${profile.nickname}`) || content.includes(`@${profile.name}`);
    });
  }

  close(): void {
    if (this.simTimer) clearInterval(this.simTimer);
    this.db.saveTownClock(this.day, this.minuteOfDay);
    for (const r of this.residents.values()) {
      r.memory.close();
    }
  }
}
