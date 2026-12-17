import type { Server as SocketIOServer, Socket } from 'socket.io';
import {
  DIORAMA_MECHA_SILO,
  type MechaEnemyKind,
  type MechaEnemySyncItem,
  type MechaShockwaveEvent,
  type MechaWorldPhase,
  type MechaWorldSnapshot,
} from '@aitown/shared';

const VALID_PHASES = new Set<MechaWorldPhase>([
  'idle',
  'rising',
  'fighting',
  'victory',
  'defeat',
  'descending',
]);
const VALID_ENEMY_KINDS = new Set<MechaEnemyKind>(['meteor', 'bird', 'kaiju', 'boss']);
const PILOT_HEARTBEAT_TIMEOUT_MS = 8_000;
const MAX_SYNC_ENEMIES = 36;

export interface MechaPlayerLookup {
  accountId: string;
  displayName: string;
  socketId: string;
}

function makeIdleSnapshot(now = Date.now()): MechaWorldSnapshot {
  return {
    phase: 'idle',
    pilotAccountId: null,
    pilotName: null,
    hatchOpen: 0,
    x: DIORAMA_MECHA_SILO.cx,
    y: -11.4,
    z: DIORAMA_MECHA_SILO.cz,
    yaw: 0,
    aimYaw: 0,
    walkCycle: 0,
    moving: false,
    dashing: false,
    punchTimer: 0,
    fireBreathActive: false,
    fireTargetX: DIORAMA_MECHA_SILO.cx,
    fireTargetY: 10,
    fireTargetZ: DIORAMA_MECHA_SILO.cz + 20,
    wave: 0,
    cityIntegrity: 100,
    mechaHpRatio: 1,
    score: 0,
    bossHpRatio: 0,
    enemies: [],
    shockwave: null,
    serverNowMs: now,
  };
}

function finiteNum(v: unknown, fallback: number, min = -220, max = 220): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

/**
 * Authoritative single-pilot exclusive cockpit lock + 15Hz live world-scale mecha broadcast (ADR 0023).
 */
export class MechaEventManager {
  private state: MechaWorldSnapshot = makeIdleSnapshot();
  private lastPilotHeartbeatAt = 0;
  private watchdogTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly io: SocketIOServer,
    private readonly getPlayer: (accountId: string) => MechaPlayerLookup | undefined,
  ) {
    this.watchdogTimer = setInterval(() => {
      if (
        this.state.pilotAccountId &&
        Date.now() - this.lastPilotHeartbeatAt > PILOT_HEARTBEAT_TIMEOUT_MS
      ) {
        this.releaseByAccount(this.state.pilotAccountId);
      }
    }, 2_000);
  }

  getSnapshot(): MechaWorldSnapshot {
    return { ...this.state, serverNowMs: Date.now() };
  }

  bindSocket(socket: Socket, accountId: string): void {
    // Sync current live mecha world event immediately upon joining
    socket.emit('mecha:state', this.getSnapshot());

    socket.on('mecha:query', (ack?: (res: { ok: boolean; snapshot: MechaWorldSnapshot }) => void) => {
      ack?.({ ok: true, snapshot: this.getSnapshot() });
    });

    socket.on(
      'mecha:claim',
      (ack?: (res: { ok: boolean; error?: string; snapshot: MechaWorldSnapshot }) => void) => {
        const player = this.getPlayer(accountId);
        if (!player || player.socketId !== socket.id) {
          ack?.({ ok: false, error: '连接状态异常', snapshot: this.getSnapshot() });
          return;
        }
        if (this.state.pilotAccountId && this.state.pilotAccountId !== accountId) {
          ack?.({
            ok: false,
            error: `当前由「${this.state.pilotName ?? '街坊'}」正在驾驶猎人机甲，请先在街上围观！`,
            snapshot: this.getSnapshot(),
          });
          return;
        }

        const now = Date.now();
        this.lastPilotHeartbeatAt = now;
        this.state = {
          ...makeIdleSnapshot(now),
          phase: 'rising',
          pilotAccountId: accountId,
          pilotName: player.displayName,
          wave: 1,
        };
        this.io.emit('mecha:state', this.state);
        ack?.({ ok: true, snapshot: this.state });
      },
    );

    socket.on('mecha:telemetry', (raw: Partial<MechaWorldSnapshot> | null | undefined) => {
      if (!raw || this.state.pilotAccountId !== accountId) return;
      const player = this.getPlayer(accountId);
      if (!player || player.socketId !== socket.id) return;

      const now = Date.now();
      this.lastPilotHeartbeatAt = now;
      const phase: MechaWorldPhase =
        typeof raw.phase === 'string' && VALID_PHASES.has(raw.phase as MechaWorldPhase)
          ? (raw.phase as MechaWorldPhase)
          : this.state.phase;

      const enemies: MechaEnemySyncItem[] = [];
      if (Array.isArray(raw.enemies)) {
        for (const item of raw.enemies) {
          if (enemies.length >= MAX_SYNC_ENEMIES) break;
          if (!item || typeof item !== 'object') continue;
          const kind = VALID_ENEMY_KINDS.has(item.kind) ? item.kind : 'meteor';
          enemies.push({
            id: Math.max(0, Math.floor(finiteNum(item.id, 0, 0, 1_000_000))),
            kind,
            x: finiteNum(item.x, 0),
            y: finiteNum(item.y, 10, -20, 180),
            z: finiteNum(item.z, 0),
            yaw: finiteNum(item.yaw, 0, -20, 20),
            hpRatio: finiteNum(item.hpRatio, 1, 0, 1),
            hitFlash: Boolean(item.hitFlash),
          });
        }
      }

      let shockwave: MechaShockwaveEvent | null = null;
      if (raw.shockwave && typeof raw.shockwave === 'object') {
        const sk = raw.shockwave;
        const kind =
          sk.kind === 'stomp' || sk.kind === 'punch' || sk.kind === 'meteor' || sk.kind === 'fire'
            ? sk.kind
            : 'stomp';
        shockwave = {
          seq: Math.max(0, Math.floor(finiteNum(sk.seq, 0, 0, 1_000_000))),
          x: finiteNum(sk.x, this.state.x),
          z: finiteNum(sk.z, this.state.z),
          radius: finiteNum(sk.radius, 14, 2, 32),
          power: finiteNum(sk.power, 1, 0.2, 2.5),
          kind,
        };
      }

      this.state = {
        phase,
        pilotAccountId: accountId,
        pilotName: player.displayName,
        hatchOpen: finiteNum(raw.hatchOpen, this.state.hatchOpen, 0, 1),
        x: finiteNum(raw.x, this.state.x),
        y: finiteNum(raw.y, this.state.y, -15, 60),
        z: finiteNum(raw.z, this.state.z),
        yaw: finiteNum(raw.yaw, this.state.yaw, -20, 20),
        aimYaw: finiteNum(raw.aimYaw, this.state.aimYaw, -20, 20),
        walkCycle: finiteNum(raw.walkCycle, this.state.walkCycle, 0, 100_000),
        moving: Boolean(raw.moving),
        dashing: Boolean(raw.dashing),
        punchTimer: finiteNum(raw.punchTimer, 0, 0, 2),
        fireBreathActive: Boolean(raw.fireBreathActive),
        fireTargetX: finiteNum(raw.fireTargetX, this.state.fireTargetX),
        fireTargetY: finiteNum(raw.fireTargetY, this.state.fireTargetY, -10, 160),
        fireTargetZ: finiteNum(raw.fireTargetZ, this.state.fireTargetZ),
        wave: Math.max(0, Math.min(10, Math.floor(finiteNum(raw.wave, this.state.wave, 0, 10)))),
        cityIntegrity: Math.round(finiteNum(raw.cityIntegrity, this.state.cityIntegrity, 0, 100)),
        mechaHpRatio: finiteNum(raw.mechaHpRatio, this.state.mechaHpRatio, 0, 1),
        score: Math.max(0, Math.floor(finiteNum(raw.score, this.state.score, 0, 500_000))),
        bossHpRatio: finiteNum(raw.bossHpRatio, 0, 0, 1),
        enemies,
        shockwave,
        serverNowMs: now,
      };
      // Broadcast to all online spectators (pilot already renders locally at 60fps)
      socket.broadcast.emit('mecha:state', this.state);
    });

    socket.on('mecha:release', () => {
      this.releaseByAccount(accountId);
    });

    socket.on('mecha:tease', (payload: { kind?: unknown }) => {
      if (this.state.phase !== 'idle') return;
      const kind = payload?.kind;
      if (kind !== 'glow' && kind !== 'steam' && kind !== 'siren') return;
      socket.broadcast.emit('mecha:tease', { kind });
    });
  }

  releaseByAccount(accountId: string): void {
    if (this.state.pilotAccountId !== accountId) return;
    this.state = makeIdleSnapshot();
    this.io.emit('mecha:state', this.state);
  }

  close(): void {
    clearInterval(this.watchdogTimer);
  }
}
