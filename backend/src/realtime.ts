import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import {
  CHAT_NEARBY_RADIUS_PX,
  CHAT_WHISPER_RADIUS_PX,
  HONOR_BILLBOARD_DURATION_MS,
  HONOR_FIREWORKS_DURATION_MS,
  HONOR_PENDING_TTL_MS,
  INTERACT_RADIUS_PX,
  MAX_MOVE_SPEED_PX_S,
  PLAYER_DISCONNECT_GRACE_MS,
  PLAYER_IDLE_OFFLINE_MS,
  deriveInteractionSlots,
  extractMentionedAccountIds,
  getArcadeVenue,
  isValidPlayerPosture,
  mapToGlbMeters,
  resolveCircleMovement,
  type ArcadeVenueId,
  type CinemaMarqueeState,
  type HonorBoardSlotSpec,
  type HonorWorldState,
  type InteractionSlot,
  type LiveStageRadioState,
  type OutfitColorId,
  type PhoneMessage,
  type PlayerArcadeActivity,
  type PlayerFollowNoticeEvent,
  type PlayerPresenceEvent,
  type PlayerSnapshot,
  type RecordCelebrationEvent,
  type ResidentSnapshot,
  type TownMap,
} from '@aitown/shared';
import type { TownDatabase } from './db.js';
import { KartRoomManager } from './kartRooms.js';
import type { LlmConfig } from './llmClient.js';
import { StreetNotesService } from './notesService.js';
import { ResidentEngine } from './residentEngine.js';
import { StreetLifeEngine, type PedestrianProbe } from './streetLifeEngine.js';
import type { UrlReaderFn } from './urlReader.js';
import type { WebSearchFn } from './webSearch.js';

interface OnlinePlayer extends PlayerSnapshot {
  socketId: string;
  lastMoveAt: number;
  lastActiveAt: number;
  /** Soft-offline (ADR-0031): WS stays connected, street avatar hidden, followers notified offline. */
  idleOffline: boolean;
}

interface PhoneThreadRemovedPayload {
  threadId: string;
  title: string;
  reason: 'kicked' | 'disbanded' | 'left';
}

interface PendingCelebration extends Omit<RecordCelebrationEvent, 'startedAt'> {
  stagedAt: number;
}

export interface HonorRecordInput {
  accountId: string;
  displayName: string;
  slot: HonorBoardSlotSpec;
  score: number;
  metricLabel: string;
  prevRecordScore: number;
  prevChampionName: string | null;
  isSlotNewRecord: boolean;
}

/** REST layer -> realtime fan-out for phone threads & follow notifications (kept behind an interface to avoid a cycle). */
export interface PhoneNotifier {
  upsertThread(threadId: string, accountIds: string[]): void;
  removeThread(accountIds: string[], payload: PhoneThreadRemovedPayload): void;
  message(msg: PhoneMessage, targetAccountIds: string[] | null): void;
  notifyFollowed(targetAccountId: string, followerAccountId: string, followerDisplayName: string): void;
  getOnlineAccountIds(): Set<string>;
  markActive(accountId: string): void;
}

export class TownRealtime {
  readonly io: SocketIOServer;
  readonly residents: ResidentEngine;
  private readonly kartRooms: KartRoomManager;
  /** 街坊笔记（事件帖/补位帖/NPC 评论），REST 层通过它接收真人评论 */
  notes: StreetNotesService | null = null;
  private db: TownDatabase;
  private map: TownMap;
  private slots = new Map<string, InteractionSlot>();
  private slotOccupants = new Map<string, string>(); // slotId -> accountId | residentId
  private players = new Map<string, OnlinePlayer>(); // accountId -> OnlinePlayer
  private getCinemaMarquee?: () => CinemaMarqueeState;
  private getMusicRadioState?: () => LiveStageRadioState;
  private onMusicTick?: (nowMs: number) => void;
  private dirty = false;
  /** Last broadcast JSON per entity, so the 20Hz tick only sends what changed (see emitWorldDelta). */
  private sentPlayerJson = new Map<string, string>();
  private sentResidentJson = new Map<string, string>();
  private sentSlotsJson = '';
  private tickTimer: ReturnType<typeof setInterval>;
  private lastTickAtMs = Date.now();
  private readonly residentTickEnabled: boolean;
  private readonly streetLife = new StreetLifeEngine();
  private streetTickCount = 0;
  private idleSweepTickCount = 0;
  private readonly pedProbeBuf: PedestrianProbe[] = [];
  private pendingCelebrations = new Map<string, PendingCelebration>();
  private activeCelebration: RecordCelebrationEvent | null = null;
  /** Pending 10s disconnect grace timers keyed by accountId (cleared on rapid reconnect / refresh). */
  private disconnectGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Active online accounts (excludes idleOffline; includes accounts inside the 10s reconnect grace window). */
  getOnlineAccountIds(): Set<string> {
    const ids = new Set<string>();
    for (const p of this.players.values()) {
      if (!p.idleOffline) ids.add(p.accountId);
    }
    for (const id of this.disconnectGraceTimers.keys()) {
      ids.add(id);
    }
    return ids;
  }

  /** Push online/offline state transitions strictly to accounts that follow `accountId` (ADR-0031). */
  private notifyFollowersPresence(accountId: string, displayName: string, online: boolean): void {
    const payload: PlayerPresenceEvent = { accountId, displayName, online };
    for (const followerId of this.db.listFollowerIds(accountId)) {
      const follower = this.players.get(followerId);
      if (follower) this.io.to(follower.socketId).emit('player:presence', payload);
    }
  }

  notifyPlayerFollowed(
    targetAccountId: string,
    followerAccountId: string,
    followerDisplayName: string,
  ): void {
    const target = this.players.get(targetAccountId);
    if (!target) return;
    const payload: PlayerFollowNoticeEvent = { followerAccountId, followerDisplayName };
    this.io.to(target.socketId).emit('player:followed', payload);
  }

  /** Refresh a player's activity timestamp and seamlessly wake them if currently in Idle Offline. */
  markPlayerActive(accountId: string, now = Date.now()): void {
    const cur = this.players.get(accountId);
    if (!cur) return;
    cur.lastActiveAt = now;
    this.residents.markHumanActivity(now);
    if (!cur.idleOffline) return;
    cur.idleOffline = false;
    this.syncOnlinePlayersToResidents();
    this.dirty = true;
    const snap = this.toSnapshot(cur);
    const sock = this.io.sockets.sockets.get(cur.socketId);
    if (sock) {
      sock.broadcast.emit('player:joined', { player: snap });
    } else {
      this.io.emit('player:joined', { player: snap });
    }
    this.notifyFollowersPresence(cur.accountId, cur.displayName, true);
  }

  private sweepIdlePlayers(now: number): void {
    for (const p of this.players.values()) {
      if (p.idleOffline) continue;
      if (now - p.lastActiveAt < PLAYER_IDLE_OFFLINE_MS) continue;
      p.idleOffline = true;
      p.moving = false;
      p.sprinting = false;
      this.db.saveAccountPosition(p.accountId, p.x, p.y, p.floor);
      this.kartRooms.leaveByAccount(p.accountId);
      this.releaseSeat(p);
      this.syncOnlinePlayersToResidents();
      this.dirty = true;
      const sock = this.io.sockets.sockets.get(p.socketId);
      if (sock) {
        sock.broadcast.emit('player:left', { accountId: p.accountId });
      } else {
        this.io.emit('player:left', { accountId: p.accountId });
      }
      this.notifyFollowersPresence(p.accountId, p.displayName, false);
    }
  }

  /** Viewer-aware thread push: each recipient gets their own title / unread count. */
  upsertThread(threadId: string, accountIds: string[]): void {
    for (const accountId of accountIds) {
      const target = this.players.get(accountId);
      if (!target) continue;
      const thread = this.db.getPhoneThreadForAccount(accountId, threadId);
      if (thread) this.io.to(target.socketId).emit('phone:thread:upsert', thread);
    }
  }

  removeThread(accountIds: string[], payload: PhoneThreadRemovedPayload): void {
    for (const accountId of accountIds) {
      const target = this.players.get(accountId);
      if (target) this.io.to(target.socketId).emit('phone:thread:removed', payload);
    }
  }

  message(msg: PhoneMessage, targetAccountIds: string[] | null): void {
    let enriched = msg;
    if (msg.senderKind !== 'system' && msg.content.includes('@')) {
      const candidates =
        targetAccountIds === null
          ? this.db.listRegisteredPhoneContacts()
          : targetAccountIds
              .map((id) => this.db.getPlayerContact(id))
              .filter((c): c is NonNullable<typeof c> => Boolean(c));
      const mentioned = extractMentionedAccountIds(msg.content, candidates, {
        requireAt: true,
        excludeAccountId: msg.senderKind === 'player' ? msg.senderId : undefined,
      });
      if (mentioned.length > 0) {
        enriched = { ...msg, mentionedAccountIds: mentioned };
      }
    }
    if (targetAccountIds === null) {
      this.io.emit('phone:message', enriched);
      return;
    }
    for (const accountId of targetAccountIds) {
      const target = this.players.get(accountId);
      if (target) this.io.to(target.socketId).emit('phone:message', enriched);
    }
  }

  constructor(
    httpServer: HttpServer,
    db: TownDatabase,
    initialMap: TownMap,
    options: {
      dataDir: string;
      llmConfig?: LlmConfig;
      webSearch?: WebSearchFn;
      urlReader?: UrlReaderFn;
      phoneTypingDelayMs?: number;
      disableResidentTimers?: boolean;
      getCinemaMarquee?: () => CinemaMarqueeState;
      getMusicRadioState?: () => LiveStageRadioState;
      onMusicTick?: (nowMs: number) => void;
    },
  ) {
    this.db = db;
    this.map = initialMap;
    this.getCinemaMarquee = options.getCinemaMarquee;
    this.getMusicRadioState = options.getMusicRadioState;
    this.onMusicTick = options.onMusicTick;
    this.rebuildSlots(initialMap);

    this.io = new SocketIOServer(httpServer, {
      cors: { origin: true, credentials: true },
    });

    this.kartRooms = new KartRoomManager(
      this.io,
      (accountId) => this.players.get(accountId),
      () => this.players.values(),
    );

    this.residentTickEnabled = !options.disableResidentTimers;
    this.residents = new ResidentEngine({
      dataDir: options.dataDir,
      db,
      initialMap,
      llmConfig: options.llmConfig,
      webSearch: options.webSearch,
      urlReader: options.urlReader,
      phoneTypingDelayMs: options.phoneTypingDelayMs,
      disableTimers: true,
      hooks: {
        findFreeSlot: (prefixOrLandmarkId, floor, refX, refY) => {
          let best: InteractionSlot | null = null;
          let bestDist = Infinity;
          for (const s of this.slots.values()) {
            if (s.floor !== floor) continue;
            if (this.slotOccupants.has(s.id)) continue;
            const matches =
              s.id.startsWith(prefixOrLandmarkId) || s.sourceId === prefixOrLandmarkId;
            if (!matches) continue;
            const d = Math.hypot(s.x - refX, s.y - refY);
            if (d < bestDist) {
              bestDist = d;
              best = s;
            }
          }
          return best;
        },
        acquireSlot: (slotId, occupantId) => {
          const slot = this.slots.get(slotId);
          if (!slot) return null;
          const cur = this.slotOccupants.get(slotId);
          if (cur && cur !== occupantId) return null;
          this.slotOccupants.set(slotId, occupantId);
          this.dirty = true;
          return slot;
        },
        releaseSlot: (slotId, occupantId) => {
          if (this.slotOccupants.get(slotId) === occupantId) {
            this.slotOccupants.delete(slotId);
            this.dirty = true;
          }
        },
        onResidentsDirty: () => {
          this.dirty = true;
        },
        onClockTick: (clock) => {
          if (this.players.size > 0) {
            this.io.emit('world:clock', clock);
          }
        },
        onResidentSpeak: (payload) => {
          if (payload.channel === 'whisper') {
            if (!payload.targetAccountId) return;
            const target = this.players.get(payload.targetAccountId);
            if (!target || target.idleOffline) return;
            const msg = {
              id: -Date.now() - Math.floor(Math.random() * 1000),
              accountId: payload.residentId,
              displayName: payload.displayName,
              channel: payload.channel,
              targetId: payload.targetAccountId,
              targetName: payload.targetName ?? null,
              floor: payload.floor,
              x: Math.round(payload.x),
              y: Math.round(payload.y),
              content: payload.content,
              createdAt: Date.now(),
            };
            this.io.to(target.socketId).emit('chat:message', msg);
            return;
          }
          const nearbyHumans: OnlinePlayer[] = [];
          for (const p of this.players.values()) {
            if (p.idleOffline) continue;
            const inRange =
              p.floor === payload.floor &&
              Math.hypot(p.x - payload.x, p.y - payload.y) <= CHAT_NEARBY_RADIUS_PX;
            if (inRange) nearbyHumans.push(p);
          }
          if (nearbyHumans.length === 0) return;
          const mentioned = new Set(
            extractMentionedAccountIds(payload.content, nearbyHumans, { requireAt: false }),
          );
          if (payload.targetAccountId) mentioned.add(payload.targetAccountId);
          const mentionedAccountIds = Array.from(mentioned);
          const msg = {
            id: -Date.now() - Math.floor(Math.random() * 1000),
            accountId: payload.residentId,
            displayName: payload.displayName,
            channel: payload.channel,
            targetId: payload.targetAccountId ?? null,
            targetName: payload.targetName ?? null,
            ...(mentionedAccountIds.length > 0 ? { mentionedAccountIds } : {}),
            floor: payload.floor,
            x: Math.round(payload.x),
            y: Math.round(payload.y),
            content: payload.content,
            createdAt: Date.now(),
          };
          for (const p of nearbyHumans) {
            this.io.to(p.socketId).emit('chat:message', msg);
          }
        },
        onPhoneMessage: (msg, targetAccountIds) => this.message(msg, targetAccountIds),
        onPhoneTyping: (evt, targetAccountIds) => {
          if (targetAccountIds === null) {
            this.io.emit('phone:typing', evt);
            return;
          }
          for (const accountId of targetAccountIds) {
            const target = this.players.get(accountId);
            if (target) this.io.to(target.socketId).emit('phone:typing', evt);
          }
        },
        onStreetFeed: (item) => {
          this.io.emit('street:feed', item);
          void this.notes?.publishEventNote(item);
        },
        onFamiliarityChange: (accountId, residentId, familiarity) => {
          const target = this.players.get(accountId);
          if (target) {
            this.io.to(target.socketId).emit('resident:familiarity', { residentId, familiarity });
          }
        },
        onRomanceChange: (accountId, residentId, romance, event) => {
          const target = this.players.get(accountId);
          if (target) {
            this.io.to(target.socketId).emit('resident:romance', { residentId, romance, event });
          }
        },
        getPlayerPosition: (accountId) => {
          const p = this.players.get(accountId);
          return p && !p.idleOffline
            ? {
                x: p.x,
                y: p.y,
                floor: p.floor,
                online: true,
                seatSlotId: p.seatSlotId,
                yawRad: p.yawRad,
              }
            : null;
        },
        onDeliveryUpdate: (order) => {
          this.io.emit('delivery:order:update', order);
        },
        onDeliveryReceived: (accountId, payload) => {
          const target = this.players.get(accountId);
          if (target) {
            this.io.to(target.socketId).emit('delivery:received', payload);
          }
        },
        getTrafficContext: () => ({
          sig: this.streetLife.getSignals(),
          vehicleBoxes: this.streetLife.getVehicleBoxes(),
        }),
      },
    });

    this.notes = new StreetNotesService(
      db,
      this.residents,
      () => this.map,
      (msg, targetAccountIds) => this.message(msg, targetAccountIds),
      { disableTimers: options.disableResidentTimers },
    );

    this.io.use((socket, next) => {
      const token =
        typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
      const accountId = this.db.verifyToken(token);
      if (!accountId) {
        next(new Error('UNAUTHORIZED'));
        return;
      }
      const account = this.db.getAccountById(accountId);
      if (!account) {
        next(new Error('UNAUTHORIZED'));
        return;
      }
      socket.data.accountId = account.id;
      next();
    });

    this.io.on('connection', (socket) => this.handleConnection(socket));

    // Single lockstep 20Hz simulation & snapshot loop (0 CPU / 0 packets when nobody is online)
    this.tickTimer = setInterval(() => {
      const now = Date.now();
      const realDt = Math.max(0.01, Math.min(0.15, (now - this.lastTickAtMs) / 1000));
      this.lastTickAtMs = now;
      if (this.players.size === 0) return;

      this.idleSweepTickCount = (this.idleSweepTickCount + 1) % 20;
      if (this.idleSweepTickCount === 0) {
        this.sweepIdlePlayers(now);
      }

      this.pedProbeBuf.length = 0;
      let courtOccupied = false;
      for (const p of this.players.values()) {
        if (p.idleOffline) continue;
        if (p.arcade?.venueId === 'basketball') courtOccupied = true;
        if (p.floor !== 1 || p.arcade) continue;
        const m = mapToGlbMeters(this.map, p.x, p.y);
        this.pedProbeBuf.push({ x: m.u, z: m.w, isPlayer: true });
      }
      for (const r of this.residents.getSnapshots()) {
        if (r.floor !== 1 || r.indoors) continue;
        const m = mapToGlbMeters(this.map, r.x, r.y);
        this.pedProbeBuf.push({ x: m.u, z: m.w, isPlayer: false });
      }
      this.streetLife.step(realDt, this.pedProbeBuf, courtOccupied);
      this.onMusicTick?.(now);
      if (this.residentTickEnabled) {
        this.residents.step(now);
      }
      this.streetTickCount = (this.streetTickCount + 1) % 2;
      if (this.streetTickCount === 0) {
        this.io.emit('world:street', this.streetLife.getSnapshot());
      }

      if (!this.dirty) return;
      this.dirty = false;
      this.emitWorldDelta();
    }, 50);
  }

  /**
   * Diff current world state against the last broadcast and return only changed entities.
   * Players that left are dropped from the baseline (clients learn about them via `player:left`).
   */
  private collectWorldChanges(): {
    players: PlayerSnapshot[];
    residents: ResidentSnapshot[];
    occupiedSlots?: Record<string, string>;
  } {
    const players: PlayerSnapshot[] = [];
    const seenPlayers = new Set<string>();
    for (const snap of this.getSnapshots()) {
      seenPlayers.add(snap.accountId);
      const json = JSON.stringify(snap);
      if (this.sentPlayerJson.get(snap.accountId) !== json) {
        this.sentPlayerJson.set(snap.accountId, json);
        players.push(snap);
      }
    }
    for (const id of this.sentPlayerJson.keys()) {
      if (!seenPlayers.has(id)) this.sentPlayerJson.delete(id);
    }
    const residents: ResidentSnapshot[] = [];
    for (const snap of this.residents.getSnapshots()) {
      const json = JSON.stringify(snap);
      if (this.sentResidentJson.get(snap.residentId) !== json) {
        this.sentResidentJson.set(snap.residentId, json);
        residents.push(snap);
      }
    }
    const slots = Object.fromEntries(this.slotOccupants);
    const slotsJson = JSON.stringify(slots);
    const slotsChanged = slotsJson !== this.sentSlotsJson;
    this.sentSlotsJson = slotsJson;
    return { players, residents, occupiedSlots: slotsChanged ? slots : undefined };
  }

  /** 20Hz tick: broadcast only entities whose snapshot changed since the last broadcast. */
  private emitWorldDelta(): void {
    const delta = this.collectWorldChanges();
    if (delta.players.length === 0 && delta.residents.length === 0 && !delta.occupiedSlots) return;
    this.io.emit('world:delta', delta);
  }

  /** Immediate full-state broadcast (seat/arcade changes); also refreshes the delta baseline. */
  private emitWorldSnapshot(): void {
    this.collectWorldChanges();
    this.io.emit('world:snapshot', {
      players: this.getSnapshots(),
      residents: this.residents.getSnapshots(),
      occupiedSlots: Object.fromEntries(this.slotOccupants),
    });
  }

  broadcastCinemaMarquee(state: CinemaMarqueeState): void {
    this.io.emit('cinema:marquee', state);
  }

  broadcastMusicState(state: LiveStageRadioState): void {
    this.io.emit('music:state', state);
  }

  getHonorWorldState(now = Date.now()): HonorWorldState {
    if (this.activeCelebration && now - this.activeCelebration.startedAt >= this.activeCelebration.billboardDurationMs) {
      this.activeCelebration = null;
    }
    return {
      slots: this.db.getHonorBoardSlots(),
      activeCelebration: this.activeCelebration,
      serverNowMs: now,
    };
  }

  /** Updates the 11-slot billboard immediately; stages celebrations until protagonist exits via `arcade:leave`. */
  handleHonorScoreRecorded(input: HonorRecordInput): void {
    const now = Date.now();
    this.io.emit('honor:board', {
      slots: this.db.getHonorBoardSlots(),
      updatedAt: now,
    });
    if (!input.isSlotNewRecord) return;

    const candidate: PendingCelebration = {
      id: `cel_${now}_${Math.random().toString(36).slice(2, 7)}`,
      slotId: input.slot.id,
      venueId: input.slot.venueId,
      gameId: input.slot.gameId,
      slotTitle: input.slot.title,
      shortTitle: input.slot.shortTitle,
      icon: input.slot.icon,
      accentHex: input.slot.accentHex,
      accountId: input.accountId,
      displayName: input.displayName,
      score: input.score,
      metricLabel: input.metricLabel,
      prevRecordScore: input.prevRecordScore,
      prevChampionName: input.prevChampionName,
      billboardDurationMs: HONOR_BILLBOARD_DURATION_MS,
      fireworksDurationMs: HONOR_FIREWORKS_DURATION_MS,
      stagedAt: now,
    };

    const player = this.players.get(input.accountId);
    if (player && player.arcade) {
      // Hold until protagonist returns to sandbox so everyone sees the exact same frame-synced celebration
      this.pendingCelebrations.set(input.accountId, candidate);
      return;
    }
    this.launchRecordCelebration(candidate);
  }

  private releasePendingCelebration(accountId: string): void {
    const pending = this.pendingCelebrations.get(accountId);
    if (!pending) return;
    this.pendingCelebrations.delete(accountId);
    if (Date.now() - pending.stagedAt > HONOR_PENDING_TTL_MS) return;
    this.launchRecordCelebration(pending);
  }

  private launchRecordCelebration(pending: PendingCelebration): void {
    const now = Date.now();
    const { stagedAt: _ignored, ...base } = pending;
    const event: RecordCelebrationEvent = {
      ...base,
      startedAt: now,
    };
    this.activeCelebration = event;
    this.io.emit('honor:celebration', {
      celebration: event,
      serverNowMs: now,
    });
  }

  reloadMap(nextMap: TownMap): void {
    this.map = nextMap;
    this.rebuildSlots(nextMap);
    this.residents.reloadMap(nextMap);
    for (const [slotId, accId] of this.slotOccupants) {
      if (!this.slots.has(slotId)) {
        this.slotOccupants.delete(slotId);
        const p = this.players.get(accId);
        if (p && p.seatSlotId === slotId) {
          p.seatSlotId = null;
          p.seatStatus = null;
        }
      }
    }
    this.dirty = true;
  }

  private rebuildSlots(map: TownMap): void {
    this.slots.clear();
    for (const s of deriveInteractionSlots(map)) {
      this.slots.set(s.id, s);
    }
  }

  private toSnapshot(p: OnlinePlayer): PlayerSnapshot {
    return {
      accountId: p.accountId,
      displayName: p.displayName,
      outfitColor: p.outfitColor,
      x: p.x,
      y: p.y,
      floor: p.floor,
      yawRad: p.yawRad,
      moving: p.moving,
      sprinting: p.sprinting,
      ...(p.elevationM && p.elevationM > 0.01 ? { elevationM: Math.round(p.elevationM * 100) / 100 } : {}),
      ...(p.posture && p.posture !== 'stand' ? { posture: p.posture } : {}),
      seatSlotId: p.seatSlotId,
      seatStatus: p.seatStatus,
      arcade: p.arcade ?? null,
    };
  }

  private getSnapshots(): PlayerSnapshot[] {
    const out: PlayerSnapshot[] = [];
    for (const p of this.players.values()) {
      if (!p.idleOffline) out.push(this.toSnapshot(p));
    }
    return out;
  }

  private releaseSeat(player: OnlinePlayer): void {
    if (!player.seatSlotId) return;
    if (this.slotOccupants.get(player.seatSlotId) === player.accountId) {
      this.slotOccupants.delete(player.seatSlotId);
    }
    player.seatSlotId = null;
    player.seatStatus = null;
    this.dirty = true;
  }

  private handleConnection(socket: Socket): void {
    const accountId = socket.data.accountId as string;
    const account = this.db.getAccountById(accountId);
    if (!account) {
      socket.disconnect(true);
      return;
    }

    const existing = this.players.get(accountId);
    const wasIdleOffline = existing?.idleOffline ?? false;
    const graceTimer = this.disconnectGraceTimers.get(accountId);
    const resumedWithinGrace = Boolean(graceTimer);
    if (graceTimer) {
      clearTimeout(graceTimer);
      this.disconnectGraceTimers.delete(accountId);
    }
    if (existing) {
      this.pendingCelebrations.delete(accountId);
      this.releaseSeat(existing);
      const oldSocket = this.io.sockets.sockets.get(existing.socketId);
      if (oldSocket) {
        oldSocket.emit('session:kicked', { reason: '账号已在别处登录' });
        oldSocket.disconnect(true);
      }
    }

    const now = Date.now();
    const player: OnlinePlayer = {
      accountId: account.id,
      displayName: account.displayName,
      outfitColor: account.outfitColor,
      x: account.lastX,
      y: account.lastY,
      floor: account.lastFloor,
      yawRad: 0,
      moving: false,
      sprinting: false,
      seatSlotId: null,
      seatStatus: null,
      arcade: null,
      socketId: socket.id,
      lastMoveAt: now,
      lastActiveAt: now,
      idleOffline: false,
    };
    this.players.set(accountId, player);
    this.syncOnlinePlayersToResidents();
    this.residents.markHumanActivity(now);

    const onlineAccountIds = this.getOnlineAccountIds();
    socket.emit('world:init', {
      self: {
        accountId: player.accountId,
        displayName: player.displayName,
        outfitColor: player.outfitColor,
        x: player.x,
        y: player.y,
        floor: player.floor,
        yawRad: player.yawRad,
        moving: false,
        sprinting: false,
        seatSlotId: null,
        seatStatus: null,
      },
      players: this.getSnapshots(),
      residents: this.residents.getSnapshots(),
      familiarity: this.residents.getFamiliarityMap(accountId),
      romance: this.residents.getRomanceMap(accountId),
      clock: this.residents.getClockState(),
      occupiedSlots: Object.fromEntries(this.slotOccupants),
      phoneThreads: this.db.listPhoneThreadsForAccount(accountId),
      phoneContacts: this.db.listRegisteredPhoneContacts(accountId, onlineAccountIds),
      streetFeed: this.db.getRecentStreetFeed(20),
      deliveryOrders: this.db.listDeliveryOrdersForAccount(accountId),
      pendingDeliveries: this.db.listUnacknowledgedDeliveriesForPlayer(accountId),
      cinema: this.getCinemaMarquee?.() ?? { movies: [], updatedAt: 0 },
      music: this.getMusicRadioState?.() ?? {
        configured: false,
        trackCount: 0,
        currentTrack: null,
        startedAtMs: 0,
        serverNowMs: now,
        trackSeq: 0,
        lastSyncAt: 0,
        lastSyncError: '',
      },
      honor: this.getHonorWorldState(),
      streetLife: this.streetLife.getSnapshot(),
    });

    socket.broadcast.emit('player:joined', {
      player: this.toSnapshot(player),
    });

    if (!resumedWithinGrace && (!existing || wasIdleOffline)) {
      this.notifyFollowersPresence(accountId, player.displayName, true);
    }

    this.bindMovementHandlers(socket, accountId);
    this.bindConversationHandlers(socket, accountId);
    this.bindPhoneHandlers(socket, accountId);
    this.bindProfileAndArcadeHandlers(socket, accountId);
    this.kartRooms.bindSocket(socket, accountId);

    socket.on('player:activity', () => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id) return;
      this.markPlayerActive(accountId);
    });

    socket.on('player:logout', () => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id) return;
      socket.data.explicitLogout = true;
      this.handleSocketDeparture(accountId, socket.id, true);
    });

    socket.on('disconnect', () => {
      this.handleSocketDeparture(accountId, socket.id, Boolean(socket.data.explicitLogout));
    });
  }

  private handleSocketDeparture(accountId: string, socketId: string, explicitLogout: boolean): void {
    const cur = this.players.get(accountId);
    if (!cur || cur.socketId !== socketId) return;
    const wasIdleOffline = cur.idleOffline;
    const displayName = cur.displayName;
    this.pendingCelebrations.delete(accountId);
    this.kartRooms.leaveByAccount(accountId);
    this.db.saveAccountPosition(accountId, cur.x, cur.y, cur.floor);
    this.releaseSeat(cur);
    this.players.delete(accountId);
    this.syncOnlinePlayersToResidents();
    this.io.emit('player:left', { accountId });

    const existingGrace = this.disconnectGraceTimers.get(accountId);
    if (existingGrace) {
      clearTimeout(existingGrace);
      this.disconnectGraceTimers.delete(accountId);
    }

    if (wasIdleOffline) return;
    if (explicitLogout) {
      this.notifyFollowersPresence(accountId, displayName, false);
      return;
    }
    const timer = setTimeout(() => {
      this.disconnectGraceTimers.delete(accountId);
      if (!this.players.has(accountId)) {
        this.notifyFollowersPresence(accountId, displayName, false);
      }
    }, PLAYER_DISCONNECT_GRACE_MS);
    this.disconnectGraceTimers.set(accountId, timer);
  }

  /** Movement, portals and bench seats. */
  private bindMovementHandlers(socket: Socket, accountId: string): void {
    socket.on(
      'player:move',
      (payload: {
        x?: unknown;
        y?: unknown;
        floor?: unknown;
        yawRad?: unknown;
        moving?: unknown;
        sprinting?: unknown;
        elevationM?: unknown;
        posture?: unknown;
        teleport?: unknown;
      }) => {
        const cur = this.players.get(accountId);
        if (!cur || cur.socketId !== socket.id) return;
        const tx = Number(payload?.x);
        const ty = Number(payload?.y);
        const floor = Number(payload?.floor);
        if (!Number.isFinite(tx) || !Number.isFinite(ty) || ![1, 2, 3].includes(floor)) return;

        const prevX = cur.x;
        const prevY = cur.y;
        const prevFloor = cur.floor;

        const now = Date.now();
        const dtSec = Math.max(0.05, Math.min(1.5, (now - cur.lastMoveAt) / 1000));
        cur.lastMoveAt = now;

        if (payload?.teleport === true || floor !== cur.floor) {
          cur.x = Math.max(20, Math.min(this.map.meta.canvasWidth - 20, tx));
          cur.y = Math.max(20, Math.min(this.map.meta.canvasHeight - 20, ty));
          cur.floor = floor;
        } else {
          const dx = tx - cur.x;
          const dy = ty - cur.y;
          const dist = Math.hypot(dx, dy);
          const maxDist = MAX_MOVE_SPEED_PX_S * dtSec + 42;
          const clampedX = dist > maxDist ? cur.x + (dx / dist) * maxDist : tx;
          const clampedY = dist > maxDist ? cur.y + (dy / dist) * maxDist : ty;

          const resolved = resolveCircleMovement(
            cur.x,
            cur.y,
            clampedX,
            clampedY,
            this.map.meta.avatarRadiusPx,
            cur.floor,
            this.map,
          );
          cur.x = resolved.x;
          cur.y = resolved.y;
        }

        if (
          Math.hypot(cur.x - prevX, cur.y - prevY) > 1.5 ||
          cur.floor !== prevFloor ||
          Boolean(payload?.moving)
        ) {
          this.markPlayerActive(accountId, now);
        }

        if (
          cur.seatSlotId &&
          Math.hypot(cur.x - tx, cur.y - ty) < 60 &&
          (payload?.moving || (payload?.posture && payload.posture !== 'stand'))
        ) {
          this.releaseSeat(cur);
        }

        if (Number.isFinite(Number(payload?.yawRad))) cur.yawRad = Number(payload.yawRad);
        cur.moving = Boolean(payload?.moving);
        cur.sprinting = Boolean(payload?.sprinting);
        const elev = Number(payload?.elevationM);
        cur.elevationM = Number.isFinite(elev) && elev > 0.01 ? Math.min(3.0, elev) : 0;
        cur.posture = isValidPlayerPosture(payload?.posture) ? payload.posture : 'stand';
        this.dirty = true;
      },
    );

    socket.on('player:portal', (payload: { portalId?: unknown }) => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id || typeof payload?.portalId !== 'string') return;
      const src = this.map.portals.find((p) => p.id === payload.portalId);
      if (!src || src.floor !== cur.floor) return;
      if (Math.hypot(src.x - cur.x, src.y - cur.y) > 96) return;
      const dest = this.map.portals.find((p) => p.id === src.targetPortalId);
      if (!dest) return;
      this.markPlayerActive(accountId);
      this.releaseSeat(cur);
      cur.floor = dest.floor;
      cur.x = dest.x;
      cur.y = dest.y;
      cur.moving = false;
      this.dirty = true;
      socket.emit('player:teleported', { x: dest.x, y: dest.y, floor: dest.floor });
    });

    socket.on(
      'interact:sit',
      (
        payload: { slotId?: unknown },
        ack?: (res: { ok: boolean; error?: string; slot?: InteractionSlot }) => void,
      ) => {
        const cur = this.players.get(accountId);
        if (!cur || cur.socketId !== socket.id || typeof payload?.slotId !== 'string') {
          ack?.({ ok: false, error: '无效的交互槽位' });
          return;
        }
        const slot = this.slots.get(payload.slotId);
        if (!slot) {
          ack?.({ ok: false, error: '该座位不存在' });
          return;
        }
        if (slot.floor !== cur.floor) {
          ack?.({ ok: false, error: '不在同一楼层' });
          return;
        }
        if (Math.hypot(slot.x - cur.x, slot.y - cur.y) > INTERACT_RADIUS_PX + 36) {
          ack?.({ ok: false, error: '离得太远，再走近点' });
          return;
        }
        const occupant = this.slotOccupants.get(slot.id);
        if (occupant && occupant !== accountId) {
          ack?.({ ok: false, error: '这个位置有人坐咯' });
          return;
        }

        this.markPlayerActive(accountId);
        this.releaseSeat(cur);
        this.slotOccupants.set(slot.id, accountId);
        cur.seatSlotId = slot.id;
        cur.seatStatus = slot.statusText;
        cur.x = slot.x;
        cur.y = slot.y;
        cur.yawRad = slot.yawRad;
        cur.moving = false;
        cur.sprinting = false;
        this.dirty = true;
        ack?.({ ok: true, slot });
        this.emitWorldSnapshot();
      },
    );

    socket.on('interact:stand', (ack?: (res: { ok: boolean }) => void) => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id) return;
      this.markPlayerActive(accountId);
      this.releaseSeat(cur);
      ack?.({ ok: true });
    });
  }

  /** Talking to residents and public/nearby chat. */
  private bindConversationHandlers(socket: Socket, accountId: string): void {
    socket.on(
      'resident:talk',
      async (
        payload: { residentId?: unknown; content?: unknown },
        ack?: (res: { ok: boolean; error?: string; speech?: string; familiarity?: string }) => void,
      ) => {
        const cur = this.players.get(accountId);
        if (!cur || cur.socketId !== socket.id) {
          ack?.({ ok: false, error: '连接已刷新，请再说一次' });
          return;
        }
        const residentId = typeof payload?.residentId === 'string' ? payload.residentId : '';
        const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
        if (!residentId || content.length === 0 || content.length > 200) {
          ack?.({ ok: false, error: '说点什么再发吧（1~200字）' });
          return;
        }
        const snap = this.residents.getSnapshots().find((r) => r.residentId === residentId);
        if (!snap) {
          ack?.({ ok: false, error: '没找到这位街坊' });
          return;
        }
        if (snap.floor !== cur.floor) {
          ack?.({ ok: false, error: `${snap.nickname}在 ${snap.floor}F，先上楼再聊吧` });
          return;
        }
        if (Math.hypot(snap.x - cur.x, snap.y - cur.y) > CHAT_WHISPER_RADIUS_PX) {
          ack?.({ ok: false, error: `离${snap.nickname}有点远，再走近点吧` });
          return;
        }
        if (snap.thinking) {
          ack?.({ ok: false, error: `${snap.nickname}正在想怎么回你呢` });
          return;
        }

        this.markPlayerActive(accountId);

        // Whisper to resident: only the speaking player hears their own line and the resident's reply
        const msg = this.db.insertChatMessage({
          accountId: cur.accountId,
          displayName: cur.displayName,
          channel: 'whisper',
          targetId: snap.residentId,
          targetName: snap.nickname,
          floor: cur.floor,
          x: cur.x,
          y: cur.y,
          content,
        });
        socket.emit('chat:message', msg);

        try {
          const res = await this.residents.handleHumanTalk({
            accountId: cur.accountId,
            displayName: cur.displayName,
            residentId,
            utterance: content,
            speakerX: cur.x,
            speakerY: cur.y,
            speakerFloor: cur.floor,
            channel: 'whisper',
          });
          if (res.ok && res.familiarity) {
            socket.emit('resident:familiarity', {
              residentId,
              familiarity: res.familiarity,
            });
          }
          ack?.(res);
        } catch {
          ack?.({ ok: false, error: `${snap.nickname}刚才走神了，再说一遍嘛` });
        }
      },
    );

    socket.on(
      'chat:send',
      (
        payload: { channel?: unknown; targetId?: unknown; content?: unknown },
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        const cur = this.players.get(accountId);
        if (!cur || cur.socketId !== socket.id) return;
        const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
        if (content.length === 0 || content.length > 200) {
          ack?.({ ok: false, error: '消息长度需为 1~200 字' });
          return;
        }
        this.markPlayerActive(accountId);

        if (payload?.channel === 'whisper') {
          const targetId = typeof payload?.targetId === 'string' ? payload.targetId : '';
          const target = targetId && targetId !== cur.accountId ? this.players.get(targetId) : undefined;
          if (!target || target.idleOffline) {
            ack?.({ ok: false, error: '对方已离开或不在线' });
            return;
          }
          if (
            target.floor !== cur.floor ||
            Math.hypot(target.x - cur.x, target.y - cur.y) > CHAT_WHISPER_RADIUS_PX
          ) {
            ack?.({ ok: false, error: `离${target.displayName}太远了，走近点再小声说` });
            return;
          }
          const msg = this.db.insertChatMessage({
            accountId: cur.accountId,
            displayName: cur.displayName,
            channel: 'whisper',
            targetId: target.accountId,
            targetName: target.displayName,
            floor: cur.floor,
            x: cur.x,
            y: cur.y,
            content,
          });
          this.io.to(cur.socketId).emit('chat:message', msg);
          this.io.to(target.socketId).emit('chat:message', msg);
          ack?.({ ok: true });
          return;
        }

        const msg = this.db.insertChatMessage({
          accountId: cur.accountId,
          displayName: cur.displayName,
          channel: 'nearby',
          floor: cur.floor,
          x: cur.x,
          y: cur.y,
          content,
        });
        const nearbyOthers: OnlinePlayer[] = [];
        for (const p of this.players.values()) {
          if (p.accountId === cur.accountId || p.idleOffline) continue;
          const inRange =
            p.floor === cur.floor &&
            Math.hypot(p.x - cur.x, p.y - cur.y) <= CHAT_NEARBY_RADIUS_PX;
          if (inRange) nearbyOthers.push(p);
        }
        const mentionedAccountIds = extractMentionedAccountIds(content, nearbyOthers, {
          requireAt: false,
          excludeAccountId: cur.accountId,
        });
        const outbound =
          mentionedAccountIds.length > 0 ? { ...msg, mentionedAccountIds } : msg;
        this.io.to(cur.socketId).emit('chat:message', outbound);
        for (const p of nearbyOthers) {
          this.io.to(p.socketId).emit('chat:message', outbound);
        }
        // Nearby loud speech (~13m) lets at most 1 closest idle resident naturally chime in
        void this.residents.handleHumanNearbyChat({
          accountId: cur.accountId,
          displayName: cur.displayName,
          content,
          x: cur.x,
          y: cur.y,
          floor: cur.floor,
        });
        ack?.({ ok: true });
      },
    );
  }

  /** Town phone messages and read receipts. */
  private bindPhoneHandlers(socket: Socket, accountId: string): void {
    socket.on(
      'phone:send',
      (
        payload: { threadId?: unknown; content?: unknown },
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        const cur = this.players.get(accountId);
        if (!cur || cur.socketId !== socket.id) return;
        const threadId = typeof payload?.threadId === 'string' ? payload.threadId : '';
        const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
        if (!threadId || content.length === 0 || content.length > 800) {
          ack?.({ ok: false, error: '消息长度需为 1~800 字' });
          return;
        }
        const res = this.residents.handlePhoneSendMessage({
          accountId: cur.accountId,
          displayName: cur.displayName,
          threadId,
          content,
        });
        if (res.ok) this.markPlayerActive(accountId);
        ack?.({ ok: res.ok, error: res.error });
      },
    );

    socket.on(
      'phone:read',
      (payload: { threadId?: unknown; lastReadMessageId?: unknown }) => {
        const cur = this.players.get(accountId);
        if (!cur || cur.socketId !== socket.id) return;
        const threadId = typeof payload?.threadId === 'string' ? payload.threadId : '';
        if (!threadId || !this.db.getPhoneThreadForAccount(accountId, threadId)) return;
        this.markPlayerActive(accountId);
        const upTo = Number(payload?.lastReadMessageId);
        this.db.markPhoneThreadRead(
          accountId,
          threadId,
          Number.isFinite(upTo) && upTo > 0 ? Math.floor(upTo) : undefined,
        );
      },
    );
  }

  /** Profile sync and arcade venue presence. */
  private bindProfileAndArcadeHandlers(socket: Socket, accountId: string): void {
    socket.on('profile:sync', (payload: { displayName?: string; outfitColor?: OutfitColorId }) => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id) return;
      this.markPlayerActive(accountId);
      if (payload.displayName) cur.displayName = payload.displayName;
      if (payload.outfitColor) cur.outfitColor = payload.outfitColor;
      this.dirty = true;
    });

    socket.on('arcade:enter', (payload: { venueId?: unknown }) => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id) return;
      const venue = typeof payload?.venueId === 'string' ? getArcadeVenue(payload.venueId) : undefined;
      if (!venue || !venue.available) return;
      this.markPlayerActive(accountId);
      this.releaseSeat(cur);
      cur.moving = false;
      cur.sprinting = false;
      cur.arcade = { venueId: venue.id as ArcadeVenueId, label: venue.statusText };
      this.dirty = true;
      this.residents.attractArcadeSpectators(venue.id, cur.displayName);
      this.emitWorldSnapshot();
    });

    socket.on('arcade:update', (payload: { label?: unknown; streak?: unknown }) => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id || !cur.arcade) return;
      this.markPlayerActive(accountId);
      const next: PlayerArcadeActivity = { ...cur.arcade };
      if (typeof payload?.label === 'string' && payload.label.trim()) {
        next.label = payload.label.trim().slice(0, 32);
      }
      if (typeof payload?.streak === 'number' && Number.isFinite(payload.streak)) {
        next.streak = Math.max(0, Math.floor(payload.streak));
      }
      cur.arcade = next;
      this.dirty = true;
    });

    socket.on('arcade:leave', () => {
      const cur = this.players.get(accountId);
      if (!cur || cur.socketId !== socket.id) return;
      this.markPlayerActive(accountId);
      this.kartRooms.leaveByAccount(accountId);
      if (!cur.arcade) return;
      cur.arcade = null;
      this.dirty = true;
      this.releasePendingCelebration(accountId);
    });
  }

  private syncOnlinePlayersToResidents(): void {
    this.residents.setOnlinePlayers(
      [...this.players.values()]
        .filter((p) => !p.idleOffline)
        .map((p) => ({
          accountId: p.accountId,
          displayName: p.displayName,
        })),
    );
  }

  close(): void {
    clearInterval(this.tickTimer);
    for (const timer of this.disconnectGraceTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectGraceTimers.clear();
    this.kartRooms.close();
    for (const p of this.players.values()) {
      this.db.saveAccountPosition(p.accountId, p.x, p.y, p.floor);
    }
    this.residents.close();
    this.notes?.dispose();
    this.io.close();
  }
}
