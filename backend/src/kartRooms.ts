import type { Server as SocketIOServer, Socket } from 'socket.io';
import {
  DEFAULT_KART_TRACK_ID,
  KART_MP_MAX_PLAYERS,
  type KartAiStanding,
  type KartDriverIdShared,
  type KartPresetIdShared,
  type KartRoomInvite,
  type KartRoomMember,
  type KartRoomSnapshot,
  type KartTelemetryPacket,
  type KartTrackId,
} from '@aitown/shared';

const VALID_PRESETS = new Set<KartPresetIdShared>(['crimson', 'bamboo', 'thunder']);
const VALID_DRIVERS = new Set<KartDriverIdShared>(['shino', 'male', 'dark']);
const VALID_TRACKS = new Set<KartTrackId>(['pinwheel', 'coaster']);
const COUNTDOWN_DURATION_MS = 2700;
const START_LEAD_MS = 400;
const INVITE_COOLDOWN_MS = 8_000;

function minFinishMsForTrack(trackId: KartTrackId): number {
  return trackId === 'coaster' ? 34_000 : 38_000;
}

interface KartRoomInternal {
  roomId: string;
  hostAccountId: string;
  trackId: KartTrackId;
  status: 'lobby' | 'racing' | 'finished';
  members: KartRoomMember[];
  gridOrder: string[];
  countdownStartServerMs: number | null;
  aiFiller: KartAiStanding | null;
  lastInviteAt: number;
  graceTimer: ReturnType<typeof setTimeout> | null;
}

export interface KartOnlinePlayerLookup {
  accountId: string;
  displayName: string;
  socketId: string;
}

function sanitizePreset(v: unknown, fallback: KartPresetIdShared = 'crimson'): KartPresetIdShared {
  return typeof v === 'string' && VALID_PRESETS.has(v as KartPresetIdShared)
    ? (v as KartPresetIdShared)
    : fallback;
}

function sanitizeDriver(v: unknown, fallback: KartDriverIdShared = 'shino'): KartDriverIdShared {
  return typeof v === 'string' && VALID_DRIVERS.has(v as KartDriverIdShared)
    ? (v as KartDriverIdShared)
    : fallback;
}

function sanitizeTrack(v: unknown, fallback: KartTrackId = DEFAULT_KART_TRACK_ID): KartTrackId {
  return typeof v === 'string' && VALID_TRACKS.has(v as KartTrackId)
    ? (v as KartTrackId)
    : fallback;
}

function pickDistinctAiSpec(members: KartRoomMember[]): KartAiStanding {
  const usedPresets = new Set(members.map((m) => m.presetId));
  const usedDrivers = new Set(members.map((m) => m.driverId));
  const presetId: KartPresetIdShared =
    (['thunder', 'bamboo', 'crimson'] as const).find((p) => !usedPresets.has(p)) ?? 'thunder';
  const driverId: KartDriverIdShared =
    (['dark', 'male', 'shino'] as const).find((d) => !usedDrivers.has(d)) ?? 'dark';
  return {
    id: 'ai_rival',
    name: '蓉城漂移王',
    presetId,
    driverId,
    finished: false,
    finishTimeMs: null,
  };
}

function socketRoomKey(roomId: string): string {
  return `kart_room:${roomId}`;
}

export class KartRoomManager {
  private readonly rooms = new Map<string, KartRoomInternal>();
  private readonly accountToRoom = new Map<string, string>();
  private roomSeq = 1;

  constructor(
    private readonly io: SocketIOServer,
    private readonly getPlayer: (accountId: string) => KartOnlinePlayerLookup | undefined,
    private readonly getAllPlayers: () => Iterable<KartOnlinePlayerLookup>,
  ) {}

  bindSocket(socket: Socket, accountId: string): void {
    socket.on(
      'kart:lobby:query',
      (
        ack?: (res: {
          ok: boolean;
          myRoom: KartRoomSnapshot | null;
          openLobby: KartRoomInvite | null;
        }) => void,
      ) => {
        if (!this.isActiveSocket(socket, accountId)) return;
        const myRoomId = this.accountToRoom.get(accountId);
        const myRoom = myRoomId ? this.rooms.get(myRoomId) : undefined;
        ack?.({
          ok: true,
          myRoom: myRoom ? this.toSnapshot(myRoom) : null,
          openLobby: this.getOpenLobbyInvite(),
        });
      },
    );

    socket.on(
      'kart:room:create',
      (
        payload: { presetId?: unknown; driverId?: unknown; trackId?: unknown } | undefined,
        ack?: (res: { ok: boolean; room?: KartRoomSnapshot; invitedCount?: number; error?: string }) => void,
      ) => {
        const player = this.getActivePlayer(socket, accountId);
        if (!player) return;

        // If already in a room, return it
        const existingId = this.accountToRoom.get(accountId);
        if (existingId) {
          const existing = this.rooms.get(existingId);
          if (existing) {
            ack?.({ ok: true, room: this.toSnapshot(existing), invitedCount: 0 });
            return;
          }
          this.accountToRoom.delete(accountId);
        }

        const presetId = sanitizePreset(payload?.presetId);
        const driverId = sanitizeDriver(payload?.driverId);
        const trackId = sanitizeTrack(payload?.trackId);
        const roomId = `kart_${Date.now().toString(36)}_${this.roomSeq++}`;
        const room: KartRoomInternal = {
          roomId,
          hostAccountId: accountId,
          trackId,
          status: 'lobby',
          members: [
            {
              accountId,
              displayName: player.displayName,
              presetId,
              driverId,
              ready: true,
              finished: false,
              finishTimeMs: null,
              place: null,
              dnf: false,
            },
          ],
          gridOrder: [],
          countdownStartServerMs: null,
          aiFiller: null,
          lastInviteAt: Date.now(),
          graceTimer: null,
        };
        this.rooms.set(roomId, room);
        this.accountToRoom.set(accountId, roomId);
        void socket.join(socketRoomKey(roomId));

        const invitedCount = this.broadcastInvite(room);
        this.emitRoomUpdate(room);
        this.broadcastOpenLobbySummary();
        ack?.({ ok: true, room: this.toSnapshot(room), invitedCount });
      },
    );

    socket.on(
      'kart:room:invite',
      (ack?: (res: { ok: boolean; invitedCount?: number; error?: string }) => void) => {
        if (!this.isActiveSocket(socket, accountId)) return;
        const room = this.getMemberRoom(accountId);
        if (!room || room.status !== 'lobby') {
          ack?.({ ok: false, error: '当前不在候场房内' });
          return;
        }
        if (room.hostAccountId !== accountId) {
          ack?.({ ok: false, error: '仅房主可再次发送约战弹窗' });
          return;
        }
        const now = Date.now();
        if (now - room.lastInviteAt < INVITE_COOLDOWN_MS) {
          const waitSec = Math.ceil((INVITE_COOLDOWN_MS - (now - room.lastInviteAt)) / 1000);
          ack?.({ ok: false, error: `请 ${waitSec} 秒后再发送约战` });
          return;
        }
        room.lastInviteAt = now;
        const invitedCount = this.broadcastInvite(room);
        ack?.({ ok: true, invitedCount });
      },
    );

    socket.on(
      'kart:room:join',
      (
        payload: { roomId?: unknown; presetId?: unknown; driverId?: unknown } | undefined,
        ack?: (res: { ok: boolean; room?: KartRoomSnapshot; error?: string }) => void,
      ) => {
        const player = this.getActivePlayer(socket, accountId);
        if (!player) return;

        const targetRoomId = typeof payload?.roomId === 'string' ? payload.roomId : null;
        let room = targetRoomId ? this.rooms.get(targetRoomId) : this.findOpenLobbyRoom();

        // Already in this room
        const curRoomId = this.accountToRoom.get(accountId);
        if (curRoomId) {
          if (room && curRoomId === room.roomId) {
            ack?.({ ok: true, room: this.toSnapshot(room) });
            return;
          }
          this.leaveByAccount(accountId);
          room = targetRoomId ? this.rooms.get(targetRoomId) : this.findOpenLobbyRoom();
        }

        if (!room || room.status !== 'lobby') {
          ack?.({ ok: false, error: '该卡丁车联机房已开赛或已解散' });
          return;
        }
        if (room.members.length >= KART_MP_MAX_PLAYERS) {
          ack?.({ ok: false, error: '该卡丁车房间已满（3/3）' });
          return;
        }

        const presetId = sanitizePreset(payload?.presetId);
        const driverId = sanitizeDriver(payload?.driverId);
        room.members.push({
          accountId,
          displayName: player.displayName,
          presetId,
          driverId,
          ready: true,
          finished: false,
          finishTimeMs: null,
          place: null,
          dnf: false,
        });
        this.accountToRoom.set(accountId, room.roomId);
        void socket.join(socketRoomKey(room.roomId));

        this.emitRoomUpdate(room);
        this.broadcastOpenLobbySummary();
        ack?.({ ok: true, room: this.toSnapshot(room) });
      },
    );

    socket.on(
      'kart:room:update',
      (payload: { presetId?: unknown; driverId?: unknown; ready?: unknown; trackId?: unknown } | undefined) => {
        if (!this.isActiveSocket(socket, accountId)) return;
        const room = this.getMemberRoom(accountId);
        if (!room || room.status !== 'lobby') return;
        const member = room.members.find((m) => m.accountId === accountId);
        if (!member) return;
        if (payload?.presetId !== undefined) member.presetId = sanitizePreset(payload.presetId, member.presetId);
        if (payload?.driverId !== undefined) member.driverId = sanitizeDriver(payload.driverId, member.driverId);
        if (typeof payload?.ready === 'boolean') member.ready = payload.ready;
        let trackChanged = false;
        if (payload?.trackId !== undefined && room.hostAccountId === accountId) {
          const nextTrack = sanitizeTrack(payload.trackId, room.trackId);
          if (nextTrack !== room.trackId) {
            room.trackId = nextTrack;
            trackChanged = true;
          }
        }
        this.emitRoomUpdate(room);
        if (trackChanged) {
          this.broadcastOpenLobbySummary();
        }
      },
    );

    socket.on('kart:room:start', (ack?: (res: { ok: boolean; error?: string }) => void) => {
      if (!this.isActiveSocket(socket, accountId)) return;
      const room = this.getMemberRoom(accountId);
      if (!room || room.status !== 'lobby') {
        ack?.({ ok: false, error: '当前不在候场房内' });
        return;
      }
      if (room.hostAccountId !== accountId) {
        ack?.({ ok: false, error: '仅房主可以发起同步发车' });
        return;
      }
      if (room.members.length < 2) {
        ack?.({ ok: false, error: '至少需要 2 位真人玩家才能开启联机赛' });
        return;
      }
      const unready = room.members.find((m) => m.accountId !== room.hostAccountId && !m.ready);
      if (unready) {
        ack?.({ ok: false, error: `${unready.displayName} 尚未准备` });
        return;
      }

      room.status = 'racing';
      room.countdownStartServerMs = Date.now() + START_LEAD_MS;
      room.aiFiller = room.members.length === 2 ? pickDistinctAiSpec(room.members) : null;
      for (const m of room.members) {
        m.finished = false;
        m.finishTimeMs = null;
        m.place = null;
        m.dnf = false;
      }

      // Grid order: P1 (front) -> P3 (back). Put AI at P1 when 2 humans race so both humans chase & battle.
      const humanIds = room.members.map((m) => m.accountId);
      room.gridOrder = room.aiFiller ? [room.aiFiller.id, ...humanIds] : humanIds;

      this.io.emit('kart:invite:closed', { roomId: room.roomId });
      this.emitRoomUpdate(room);
      this.broadcastOpenLobbySummary();
      ack?.({ ok: true });
    });

    socket.on('kart:state', (payload: { frames?: unknown } | undefined) => {
      if (!this.isActiveSocket(socket, accountId)) return;
      const room = this.getMemberRoom(accountId);
      if (!room || room.status !== 'racing') return;
      const rawFrames = Array.isArray(payload?.frames) ? payload.frames : [];
      if (rawFrames.length === 0) return;

      const accepted: KartTelemetryPacket[] = [];
      for (const f of rawFrames) {
        if (!f || typeof f !== 'object') continue;
        const p = f as Partial<KartTelemetryPacket>;
        const isSelf = p.racerId === accountId;
        const isHostAi = p.racerId === 'ai_rival' && room.hostAccountId === accountId && room.aiFiller !== null;
        if (!isSelf && !isHostAi) continue;
        if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || !Number.isFinite(p.moveYaw)) continue;
        accepted.push({
          racerId: p.racerId!,
          x: Number(p.x),
          y: Number.isFinite(p.y) ? Number(p.y) : 0.06,
          z: Number(p.z),
          hopY: Number.isFinite(p.hopY) ? Number(p.hopY) : 0,
          moveYaw: Number(p.moveYaw),
          pitch: Number.isFinite(p.pitch) ? Number(p.pitch) : 0,
          bankAngle: Number.isFinite(p.bankAngle) ? Number(p.bankAngle) : 0,
          slipAngle: Number.isFinite(p.slipAngle) ? Number(p.slipAngle) : 0,
          speed: Number.isFinite(p.speed) ? Number(p.speed) : 0,
          steerVisual: Number.isFinite(p.steerVisual) ? Number(p.steerVisual) : 0,
          wheelSpin: Number.isFinite(p.wheelSpin) ? Number(p.wheelSpin) : 0,
          drifting: Boolean(p.drifting),
          driftDir: p.driftDir === -1 || p.driftDir === 1 ? p.driftDir : 0,
          driftTier: p.driftTier === 1 || p.driftTier === 2 || p.driftTier === 3 ? p.driftTier : 0,
          boostKind:
            p.boostKind === 'mt1' ||
            p.boostKind === 'mt2' ||
            p.boostKind === 'mt3' ||
            p.boostKind === 'nitro' ||
            p.boostKind === 'pad' ||
            p.boostKind === 'trick'
              ? p.boostKind
              : 'none',
          drafting: Boolean(p.drafting),
          onCurb: Boolean(p.onCurb),
          airborne: Boolean(p.airborne),
          ghost: Boolean(p.ghost),
          progressS: Number.isFinite(p.progressS) ? Number(p.progressS) : 0,
          lateralD: Number.isFinite(p.lateralD) ? Number(p.lateralD) : 0,
          finished: Boolean(p.finished),
          finishTimeMs: Number.isFinite(p.finishTimeMs) ? Math.max(0, Math.round(Number(p.finishTimeMs))) : 0,
        });
      }
      if (accepted.length > 0) {
        socket.to(socketRoomKey(room.roomId)).emit('kart:state', {
          roomId: room.roomId,
          serverNowMs: Date.now(),
          frames: accepted,
        });
      }
    });

    socket.on(
      'kart:finish',
      (payload: { finishTimeMs?: unknown; aiFinishTimeMs?: unknown } | undefined) => {
        if (!this.isActiveSocket(socket, accountId)) return;
        const room = this.getMemberRoom(accountId);
        if (!room || room.status !== 'racing' || room.countdownStartServerMs === null) return;

        const minFinishMs = minFinishMsForTrack(room.trackId);
        const serverRaceElapsed = Math.max(
          minFinishMs,
          Date.now() - (room.countdownStartServerMs + COUNTDOWN_DURATION_MS),
        );

        let changed = false;

        // Host may also report AI filler finish
        if (
          room.hostAccountId === accountId &&
          room.aiFiller &&
          !room.aiFiller.finished &&
          typeof payload?.aiFinishTimeMs === 'number' &&
          Number.isFinite(payload.aiFinishTimeMs) &&
          payload.aiFinishTimeMs >= minFinishMs
        ) {
          room.aiFiller.finished = true;
          room.aiFiller.finishTimeMs = Math.round(payload.aiFinishTimeMs);
          changed = true;
        }

        const member = room.members.find((m) => m.accountId === accountId);
        if (member && !member.finished && !member.dnf && typeof payload?.finishTimeMs === 'number') {
          const clientMs = Math.round(payload.finishTimeMs);
          // Clamp client finish time within +/-1.5s of authoritative server race clock
          const authMs =
            Number.isFinite(clientMs) && Math.abs(clientMs - serverRaceElapsed) <= 1500
              ? Math.max(minFinishMs, clientMs)
              : serverRaceElapsed;
          member.finished = true;
          member.finishTimeMs = authMs;
          changed = true;
        }

        if (!changed) return;

        this.recomputePlaces(room);

        const activeHumans = room.members.filter((m) => !m.dnf);
        const allHumansFinished = activeHumans.every((m) => m.finished);
        if (allHumansFinished) {
          this.finalizeRoomRace(room);
        } else {
          // Start 15s grace timer once the first human crosses the finish line
          if (!room.graceTimer) {
            room.graceTimer = setTimeout(() => {
              room.graceTimer = null;
              if (room.status === 'racing') {
                this.finalizeRoomRace(room);
              }
            }, 15_000);
          }
          this.emitRoomUpdate(room);
        }
      },
    );

    socket.on('kart:room:rematch', (ack?: (res: { ok: boolean; error?: string }) => void) => {
      if (!this.isActiveSocket(socket, accountId)) return;
      const room = this.getMemberRoom(accountId);
      if (!room) {
        ack?.({ ok: false, error: '已不在联机房内' });
        return;
      }
      if (room.status !== 'finished') {
        ack?.({ ok: false, error: '比赛尚未结束' });
        return;
      }
      this.clearGraceTimer(room);
      room.status = 'lobby';
      room.countdownStartServerMs = null;
      room.gridOrder = [];
      room.aiFiller = null;
      room.members = room.members.filter((m) => !m.dnf);
      for (const m of room.members) {
        m.ready = true;
        m.finished = false;
        m.finishTimeMs = null;
        m.place = null;
        m.dnf = false;
      }
      if (room.members.length === 0) {
        this.deleteRoom(room);
        ack?.({ ok: false, error: '房间已解散' });
        return;
      }
      if (!room.members.some((m) => m.accountId === room.hostAccountId)) {
        room.hostAccountId = room.members[0].accountId;
      }
      this.emitRoomUpdate(room);
      this.broadcastOpenLobbySummary();
      ack?.({ ok: true });
    });

    socket.on('kart:room:leave', () => {
      if (!this.isActiveSocket(socket, accountId)) return;
      this.leaveByAccount(accountId);
    });
  }

  leaveByAccount(accountId: string): void {
    const roomId = this.accountToRoom.get(accountId);
    if (!roomId) return;
    this.accountToRoom.delete(accountId);

    const player = this.getPlayer(accountId);
    if (player) {
      const sock = this.io.sockets.sockets.get(player.socketId);
      if (sock) void sock.leave(socketRoomKey(roomId));
    }

    const room = this.rooms.get(roomId);
    if (!room) return;

    if (room.status === 'lobby') {
      room.members = room.members.filter((m) => m.accountId !== accountId);
      if (room.members.length === 0) {
        this.deleteRoom(room);
      } else {
        if (room.hostAccountId === accountId) {
          room.hostAccountId = room.members[0].accountId;
        }
        this.emitRoomUpdate(room);
      }
      this.broadcastOpenLobbySummary();
      return;
    }

    // Racing or finished: mark DNF, hand over host if needed
    const member = room.members.find((m) => m.accountId === accountId);
    if (member) {
      member.dnf = true;
    }
    const remainingActive = room.members.filter((m) => !m.dnf);
    if (remainingActive.length === 0) {
      this.deleteRoom(room);
      return;
    }
    if (room.hostAccountId === accountId) {
      room.hostAccountId = remainingActive[0].accountId;
    }
    if (room.status === 'racing' && remainingActive.every((m) => m.finished)) {
      this.finalizeRoomRace(room);
    } else {
      this.emitRoomUpdate(room);
    }
  }

  close(): void {
    for (const room of this.rooms.values()) {
      this.clearGraceTimer(room);
    }
    this.rooms.clear();
    this.accountToRoom.clear();
  }

  private clearGraceTimer(room: KartRoomInternal): void {
    if (room.graceTimer) {
      clearTimeout(room.graceTimer);
      room.graceTimer = null;
    }
  }

  private deleteRoom(room: KartRoomInternal): void {
    this.clearGraceTimer(room);
    this.rooms.delete(room.roomId);
    for (const m of room.members) {
      if (this.accountToRoom.get(m.accountId) === room.roomId) {
        this.accountToRoom.delete(m.accountId);
      }
    }
    this.io.emit('kart:invite:closed', { roomId: room.roomId });
  }

  private recomputePlaces(room: KartRoomInternal): void {
    const entries: Array<{ key: string; finished: boolean; finishTimeMs: number }> = [];
    for (const m of room.members) {
      if (m.finished && m.finishTimeMs !== null) {
        entries.push({ key: m.accountId, finished: true, finishTimeMs: m.finishTimeMs });
      }
    }
    if (room.aiFiller && room.aiFiller.finished && room.aiFiller.finishTimeMs !== null) {
      entries.push({ key: room.aiFiller.id, finished: true, finishTimeMs: room.aiFiller.finishTimeMs });
    }
    entries.sort((a, b) => a.finishTimeMs - b.finishTimeMs);
    entries.forEach((e, idx) => {
      const m = room.members.find((mem) => mem.accountId === e.key);
      if (m) m.place = Math.min(3, idx + 1) as 1 | 2 | 3;
    });
  }

  private finalizeRoomRace(room: KartRoomInternal): void {
    this.clearGraceTimer(room);
    room.status = 'finished';
    this.recomputePlaces(room);
    this.emitRoomUpdate(room);
  }

  private isActiveSocket(socket: Socket, accountId: string): boolean {
    const cur = this.getPlayer(accountId);
    return Boolean(cur && cur.socketId === socket.id);
  }

  private getActivePlayer(socket: Socket, accountId: string): KartOnlinePlayerLookup | null {
    const cur = this.getPlayer(accountId);
    if (!cur || cur.socketId !== socket.id) return null;
    return cur;
  }

  private getMemberRoom(accountId: string): KartRoomInternal | undefined {
    const roomId = this.accountToRoom.get(accountId);
    return roomId ? this.rooms.get(roomId) : undefined;
  }

  private findOpenLobbyRoom(): KartRoomInternal | undefined {
    for (const r of this.rooms.values()) {
      if (r.status === 'lobby' && r.members.length < KART_MP_MAX_PLAYERS) {
        return r;
      }
    }
    return undefined;
  }

  private getOpenLobbyInvite(): KartRoomInvite | null {
    const room = this.findOpenLobbyRoom();
    if (!room) return null;
    const host = room.members.find((m) => m.accountId === room.hostAccountId) ?? room.members[0];
    return {
      roomId: room.roomId,
      hostAccountId: room.hostAccountId,
      hostName: host?.displayName ?? '街坊车手',
      trackId: room.trackId,
      memberCount: room.members.length,
      maxPlayers: KART_MP_MAX_PLAYERS,
      createdAt: room.lastInviteAt,
    };
  }

  private broadcastInvite(room: KartRoomInternal): number {
    const host = room.members.find((m) => m.accountId === room.hostAccountId) ?? room.members[0];
    const invite: KartRoomInvite = {
      roomId: room.roomId,
      hostAccountId: room.hostAccountId,
      hostName: host?.displayName ?? '街坊车手',
      trackId: room.trackId,
      memberCount: room.members.length,
      maxPlayers: KART_MP_MAX_PLAYERS,
      createdAt: Date.now(),
    };
    const memberIds = new Set(room.members.map((m) => m.accountId));
    let count = 0;
    for (const p of this.getAllPlayers()) {
      if (memberIds.has(p.accountId)) continue;
      this.io.to(p.socketId).emit('kart:invite', invite);
      count += 1;
    }
    return count;
  }

  private broadcastOpenLobbySummary(): void {
    this.io.emit('kart:lobby:summary', { openLobby: this.getOpenLobbyInvite() });
  }

  private emitRoomUpdate(room: KartRoomInternal): void {
    this.io.to(socketRoomKey(room.roomId)).emit('kart:room:update', this.toSnapshot(room));
  }

  private toSnapshot(room: KartRoomInternal): KartRoomSnapshot {
    return {
      roomId: room.roomId,
      hostAccountId: room.hostAccountId,
      trackId: room.trackId,
      status: room.status,
      maxPlayers: KART_MP_MAX_PLAYERS,
      members: room.members.map((m) => ({ ...m })),
      gridOrder: [...room.gridOrder],
      countdownStartServerMs: room.countdownStartServerMs,
      serverNowMs: Date.now(),
      aiFiller: room.aiFiller ? { ...room.aiFiller } : null,
    };
  }
}
