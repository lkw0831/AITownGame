import { spawn, type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  DEFAULT_RESIDENTS,
  DELIVERY_MENU,
  NOTE_PAGE_SIZE,
  getArcadeVenue,
  type ArcadeGameId,
  type ArcadeSubmitRequest,
  type DeliveryRecipientKind,
} from '@aitown/shared';
import { CinemaNowShowingService } from './cinemaBoard.js';
import { TownDatabase } from './db.js';
import type { LlmConfig } from './llmClient.js';
import { loadOrSeedMap } from './mapStore.js';
import type { StreetNotesService } from './notesService.js';
import { OpenListCinemaService } from './openlistCinema.js';
import { TownRealtime, type PhoneNotifier } from './realtime.js';
import type { ResidentEngine } from './residentEngine.js';
import { createWriteGuard } from './security.js';
import { DEFAULT_TTS_CONFIG, ResidentTtsClient } from './ttsClient.js';
import type { UrlReaderFn } from './urlReader.js';
import type { WebSearchFn } from './webSearch.js';

export interface AppOptions {
  dataDir: string;
  editorToken?: string;
  staticDir?: string;
  inviteCode?: string;
  authSecret?: string;
  llmConfig?: LlmConfig;
  webSearch?: WebSearchFn;
  urlReader?: UrlReaderFn;
  phoneTypingDelayMs?: number;
  disableResidentTimers?: boolean;
  db?: TownDatabase;
  getResidentDebug?: (residentId: string) => unknown;
  getLlmClient?: () => {
    enabled: boolean;
    getConfig: () => {
      baseUrl: string;
      apiKey: string;
      model: string;
      chatBaseUrl: string;
      chatApiKey: string;
      chatModel: string;
    };
    updateConfig: (next: {
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      chatBaseUrl?: string;
      chatApiKey?: string;
      chatModel?: string;
    }) => void;
    testConnection: (override?: {
      tier?: 'routine' | 'chat';
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    }) => Promise<{ ok: boolean; latencyMs: number; preview?: string; error?: string }>;
  } | null;
  ttsClient?: ResidentTtsClient;
  cinemaBoard?: CinemaNowShowingService;
  openlistCinema?: OpenListCinemaService;
  /** Optional realtime fan-out for phone threads; absent in plain REST-only tests. */
  phoneNotifier?: PhoneNotifier;
  getResidentEngine?: () => ResidentEngine | null;
  getNotes?: () => StreetNotesService | null;
}

function maskApiKey(key: string): string {
  const k = key.trim();
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 6)}••••${k.slice(-4)}`;
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

export function createApp(options: AppOptions) {
  const app = express();
  const mapFilePath = path.join(options.dataDir, 'town_map.json');
  const writeGuard = createWriteGuard(options.editorToken);
  const db = options.db ?? new TownDatabase(options.dataDir, { authSecret: options.authSecret });
  const tts = options.ttsClient ?? new ResidentTtsClient(db.loadTtsConfig() ?? undefined);

  app.use(express.json({ limit: '5mb' }));

  // Hot-serve VRM avatar models & optional ambient audio directly
  const repoPublicDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../frontend/public');
  const repoPublicAssets = path.join(repoPublicDir, 'assets');
  app.use('/assets/models', express.static(path.join(repoPublicAssets, 'models')));
  app.use('/assets/audio', express.static(path.join(repoPublicAssets, 'audio')));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // === Auth API (Node 24 native SQLite) ===

  app.get('/api/auth/config', (_req, res) => {
    res.json({ inviteRequired: Boolean(options.inviteCode) });
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
      const body = req.body as {
        username?: unknown;
        password?: unknown;
        displayName?: unknown;
        gender?: unknown;
        outfitColor?: unknown;
        inviteCode?: unknown;
      };
      if (options.inviteCode && body?.inviteCode !== options.inviteCode) {
        res.status(403).json({ ok: false, error: '邀请码不正确' });
        return;
      }
      const map = await loadOrSeedMap(mapFilePath);
      const spawn = map.landmarks.find((l) => l.id === 'lm_plaza_center') ?? {
        x: 1998,
        y: 1649,
        floor: 1,
      };
      const account = db.registerAccount({
        username: String(body?.username ?? ''),
        password: String(body?.password ?? ''),
        displayName: String(body?.displayName ?? body?.username ?? ''),
        gender: typeof body?.gender === 'string' ? body.gender : '',
        outfitColor: typeof body?.outfitColor === 'string' ? body.outfitColor : undefined,
        spawnX: spawn.x,
        spawnY: spawn.y,
        spawnFloor: spawn.floor,
      });
      const token = db.signToken(account.id);
      res.status(201).json({ ok: true, token, account });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '注册失败',
      });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const body = req.body as { username?: unknown; password?: unknown };
    const account = db.loginAccount(String(body?.username ?? ''), String(body?.password ?? ''));
    if (!account) {
      res.status(401).json({ ok: false, error: '用户名或密码错误' });
      return;
    }
    const token = db.signToken(account.id);
    res.json({ ok: true, token, account });
  });

  app.get('/api/auth/me', (req, res) => {
    const token = extractBearerToken(req);
    const accountId = token ? db.verifyToken(token) : null;
    const account = accountId ? db.getAccountById(accountId) : null;
    if (!account) {
      res.status(401).json({ ok: false, error: '未登录或登录已过期' });
      return;
    }
    res.json({ ok: true, account });
  });

  app.patch('/api/auth/profile', (req, res) => {
    const token = extractBearerToken(req);
    const accountId = token ? db.verifyToken(token) : null;
    if (!accountId) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    try {
      const body = req.body as { displayName?: string; outfitColor?: string; gender?: string };
      const account = db.updateAccountProfile(accountId, {
        displayName: body?.displayName,
        outfitColor: body?.outfitColor,
        gender: body?.gender,
      });
      if (!account) {
        res.status(404).json({ ok: false, error: '账号不存在' });
        return;
      }
      res.json({ ok: true, account });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '更新失败' });
    }
  });

  // === Town Phone (Groups, DMs, Messages) & Public Street Feed API ===

  const requireAuthAccountId = (req: Request, res: Response): string | null => {
    const token = extractBearerToken(req);
    const accId = token ? db.verifyToken(token) : null;
    if (!accId) {
      res.status(401).json({ ok: false, error: '未登录或登录已过期' });
      return null;
    }
    return accId;
  };

  app.get('/api/phone/threads', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    res.json({
      ok: true,
      threads: db.listPhoneThreadsForAccount(accId),
      contacts: db.listRegisteredPhoneContacts(accId),
      streetFeed: db.getRecentStreetFeed(20),
    });
  });

  app.get('/api/phone/threads/:id/messages', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const thread = db.getPhoneThreadForAccount(accId, String(req.params.id ?? ''));
    if (!thread) {
      res.status(404).json({ ok: false, error: '会话不存在或无权访问' });
      return;
    }
    res.json({
      ok: true,
      thread,
      messages: db.getPhoneMessagesForAccount(accId, thread.id, 100),
    });
  });

  app.post('/api/phone/threads/:id/read', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const threadId = String(req.params.id ?? '');
    if (!db.getPhoneThreadForAccount(accId, threadId)) {
      res.status(404).json({ ok: false, error: '会话不存在或无权访问' });
      return;
    }
    const body = (req.body ?? {}) as { lastReadMessageId?: unknown };
    const upTo = Number(body.lastReadMessageId);
    const lastReadMessageId = db.markPhoneThreadRead(
      accId,
      threadId,
      Number.isFinite(upTo) && upTo > 0 ? Math.floor(upTo) : undefined,
    );
    res.json({ ok: true, threadId, lastReadMessageId });
  });

  app.post('/api/phone/dm', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    try {
      const body = (req.body ?? {}) as { residentId?: unknown; playerAccountId?: unknown };
      if (typeof body.playerAccountId === 'string' && body.playerAccountId) {
        const thread = db.ensurePlayerDmThread(accId, body.playerAccountId);
        options.phoneNotifier?.upsertThread(thread.id, thread.playerMemberIds);
        res.json({
          ok: true,
          thread,
          messages: db.getPhoneMessagesForAccount(accId, thread.id, 100),
        });
        return;
      }
      const residentId = String(body.residentId ?? '');
      const thread = db.ensureDmThread(accId, residentId);
      res.json({
        ok: true,
        thread,
        messages: db.getPhoneMessagesForAccount(accId, thread.id, 100),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '创建私聊失败' });
    }
  });

  app.post('/api/phone/groups', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    try {
      const body = (req.body ?? {}) as {
        title?: unknown;
        memberIds?: unknown;
        playerMemberIds?: unknown;
      };
      const memberIds = Array.isArray(body.memberIds)
        ? body.memberIds.filter((v): v is string => typeof v === 'string')
        : [];
      const playerMemberIds = Array.isArray(body.playerMemberIds)
        ? body.playerMemberIds.filter((v): v is string => typeof v === 'string')
        : [];
      const thread = db.createCustomGroup(
        accId,
        String(body.title ?? ''),
        memberIds,
        playerMemberIds,
      );
      options.phoneNotifier?.upsertThread(thread.id, thread.playerMemberIds);
      res.status(201).json({
        ok: true,
        thread,
        messages: db.getPhoneMessagesForAccount(accId, thread.id, 50),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '建群失败' });
    }
  });

  app.patch('/api/phone/groups/:id', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    try {
      const body = (req.body ?? {}) as {
        title?: unknown;
        memberIds?: unknown;
        playerMemberIds?: unknown;
      };
      const patch: { title?: string; memberIds?: string[]; playerMemberIds?: string[] } = {};
      if (typeof body.title === 'string') patch.title = body.title;
      if (Array.isArray(body.memberIds)) {
        patch.memberIds = body.memberIds.filter((v): v is string => typeof v === 'string');
      }
      if (Array.isArray(body.playerMemberIds)) {
        patch.playerMemberIds = body.playerMemberIds.filter(
          (v): v is string => typeof v === 'string',
        );
      }
      const threadId = String(req.params.id ?? '');
      const before = db.getPhoneThreadForAccount(accId, threadId);
      const { thread, addedPlayerIds, removedPlayerIds } = db.updateCustomGroup(
        accId,
        threadId,
        patch,
      );
      options.phoneNotifier?.upsertThread(thread.id, [
        ...thread.playerMemberIds,
        ...addedPlayerIds,
      ]);
      if (before) {
        options.phoneNotifier?.removeThread(removedPlayerIds, {
          threadId: thread.id,
          title: before.title,
          reason: 'kicked',
        });
      }
      res.json({ ok: true, thread });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '更新群聊失败' });
    }
  });

  app.post('/api/phone/groups/:id/leave', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    try {
      const threadId = String(req.params.id ?? '');
      const before = db.getPhoneThreadForAccount(accId, threadId);
      if (!before) {
        res.status(404).json({ ok: false, error: '群聊不存在或无权访问' });
        return;
      }
      const sysMsg = db.leaveCustomGroup(accId, threadId);
      options.phoneNotifier?.removeThread([accId], {
        threadId,
        title: before.title,
        reason: 'left',
      });
      options.phoneNotifier?.message(sysMsg, before.playerMemberIds);
      options.phoneNotifier?.upsertThread(threadId, before.playerMemberIds.filter((id) => id !== accId));
      res.json({ ok: true, threadId });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '退群失败' });
    }
  });

  app.delete('/api/phone/groups/:id', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const threadId = String(req.params.id ?? '');
    const before = db.getPhoneThreadForAccount(accId, threadId);
    const playerIds = db.deleteCustomGroup(accId, threadId);
    if (!playerIds) {
      res.status(404).json({ ok: false, error: '群聊不存在或不可解散' });
      return;
    }
    options.phoneNotifier?.removeThread(playerIds, {
      threadId,
      title: before?.title ?? '群聊',
      reason: 'disbanded',
    });
    res.json({ ok: true });
  });

  // === Street Notes (街坊笔记) ===

  app.get('/api/notes', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const q = req.query;
    const before = Number(q.before);
    const limit = Number(q.limit);
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v.length > 0 ? v : undefined;
    res.json({
      ok: true,
      notes: db.listStreetNotes({
        viewerAccountId: accId,
        limit: Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), 50) : NOTE_PAGE_SIZE,
        before: Number.isFinite(before) && before > 0 ? before : undefined,
        authorId: str(q.authorId),
        landmarkId: str(q.landmarkId),
        tag: str(q.tag),
      }),
    });
  });

  app.get('/api/notes/unread', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const since = Number(req.query.since);
    res.json({
      ok: true,
      count: db.countStreetNotesSince(Number.isFinite(since) && since > 0 ? since : 0),
    });
  });

  app.post('/api/notes/:id/comments', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const account = db.getAccountById(accId);
    const notes = options.getNotes?.();
    if (!account || !notes) {
      res.status(503).json({ ok: false, error: '街坊笔记服务未就绪' });
      return;
    }
    const body = (req.body ?? {}) as { content?: unknown; parentId?: unknown };
    const parentId = Number(body.parentId);
    const result = notes.addHumanComment({
      noteId: String(req.params.id ?? ''),
      accountId: accId,
      displayName: account.displayName,
      content: typeof body.content === 'string' ? body.content : '',
      parentId: Number.isFinite(parentId) && parentId > 0 ? Math.floor(parentId) : null,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  app.delete('/api/notes/:id/comments/:commentId', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const commentId = Number(req.params.commentId);
    const deleted =
      Number.isFinite(commentId) && db.deleteStreetNoteComment(Math.floor(commentId), accId);
    if (!deleted) {
      res.status(404).json({ ok: false, error: '评论不存在或不是你的' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/notes/:id/like', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const noteId = String(req.params.id ?? '');
    if (!db.getStreetNote(noteId, accId)) {
      res.status(404).json({ ok: false, error: '笔记不存在' });
      return;
    }
    res.json({ ok: true, ...db.toggleStreetNoteLike(noteId, accId) });
  });

  // === Town Delivery (淘金闪购) ===

  app.get('/api/delivery/menu', (_req, res) => {
    res.json({ ok: true, menu: DELIVERY_MENU });
  });

  app.get('/api/delivery/orders', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    res.json({
      ok: true,
      orders: db.listDeliveryOrdersForAccount(accId),
      pending: db.listUnacknowledgedDeliveriesForPlayer(accId),
    });
  });

  app.post('/api/delivery/orders', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const engine = options.getResidentEngine?.();
    if (!engine) {
      res.status(503).json({ ok: false, error: '骑手调度服务未就绪' });
      return;
    }
    try {
      const body = (req.body ?? {}) as {
        itemId?: unknown;
        recipientKind?: unknown;
        recipientId?: unknown;
        note?: unknown;
      };
      const recipientKind = String(body.recipientKind ?? '') as DeliveryRecipientKind;
      if (recipientKind !== 'player' && recipientKind !== 'resident') {
        res.status(400).json({ ok: false, error: '收件人类型无效' });
        return;
      }
      const order = engine.placeDeliveryOrder({
        orderedByKind: 'player',
        orderedById: accId,
        itemId: String(body.itemId ?? ''),
        recipientKind,
        recipientId: String(body.recipientId ?? ''),
        note: typeof body.note === 'string' ? body.note : '',
      });
      res.status(201).json({ ok: true, order });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '下单失败' });
    }
  });

  app.post('/api/delivery/ack', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    db.acknowledgeDeliveriesForPlayer(accId);
    res.json({ ok: true });
  });

  // === Community Arcade Venues (Authoritative Pocket Cash & Leaderboards) ===

  app.get('/api/arcade/leaderboard', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const gameId = String(req.query.gameId ?? '') as ArcadeGameId;
    const modeKey = String(req.query.modeKey ?? '').trim().slice(0, 32);
    if (!['basketball', 'fishing', 'rhythm', 'parkour'].includes(gameId) || !modeKey) {
      res.status(400).json({ ok: false, error: '无效的场馆排行榜参数' });
      return;
    }
    res.json({
      ok: true,
      leaderboard: db.getArcadeLeaderboard(gameId, modeKey, 10),
      personalBest: db.getArcadePersonalBest(accId, gameId, modeKey),
    });
  });

  app.post('/api/arcade/submit', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const account = db.getAccountById(accId);
    if (!account) {
      res.status(404).json({ ok: false, error: '账号不存在' });
      return;
    }
    const body = (req.body ?? {}) as Partial<ArcadeSubmitRequest>;
    const venue = typeof body.venueId === 'string' ? getArcadeVenue(body.venueId) : undefined;
    if (!venue || !venue.available) {
      res.status(400).json({ ok: false, error: '该娱乐场馆暂未开放' });
      return;
    }
    const modeKey = typeof body.modeKey === 'string' ? body.modeKey.trim().slice(0, 32) : '';
    const rawScore = Number(body.score);
    const durationSec = Number(body.durationSec);
    const streak = Number.isFinite(Number(body.streak)) ? Math.max(0, Math.min(30, Math.floor(Number(body.streak)))) : 0;
    if (!modeKey || !Number.isFinite(rawScore) || rawScore < 0 || !Number.isFinite(durationSec) || durationSec < 1) {
      res.status(400).json({ ok: false, error: '局内结算数据无效' });
      return;
    }

    // Server-authoritative score cap & Pocket Cash calculation (never trust raw client cash)
    let score = Math.floor(rawScore);
    let earnedCash = 0;
    const wonRival = typeof body.wonRival === 'string' && body.wonRival.trim() ? body.wonRival.trim().slice(0, 24) : undefined;

    if (venue.gameId === 'basketball') {
      if (modeKey === 'shootout_60s') {
        score = Math.min(120, score);
        earnedCash = score === 0 ? (durationSec >= 15 ? 4 : 0) : Math.min(55, Math.max(6, Math.round(score * 0.8 + streak * 1.5)));
      } else if (modeKey === 'duel_easy' || modeKey === 'duel_medium' || modeKey === 'duel_hard') {
        score = Math.min(30, score);
        const tierWin = modeKey === 'duel_hard' ? 48 : modeKey === 'duel_medium' ? 32 : 18;
        const tierLose = modeKey === 'duel_hard' ? 12 : modeKey === 'duel_medium' ? 9 : 6;
        earnedCash = wonRival ? tierWin : tierLose;
      } else {
        res.status(400).json({ ok: false, error: '不支持的篮球赛制' });
        return;
      }
    } else if (venue.gameId === 'fishing') {
      // modeKey = 'catch_weight' (score = weight in grams, up to 25,000g = 25kg giant koi)
      if (modeKey !== 'catch_weight') {
        res.status(400).json({ ok: false, error: '不支持的钓鱼结算模式' });
        return;
      }
      score = Math.min(25_000, score);
      // Rarity tier encoded cleanly in streak (0=junk, 1=common, 2=fine, 3=rare, 4=legendary)
      const rarityTier = Math.min(4, streak);
      if (rarityTier === 0) {
        earnedCash = 2;
      } else if (rarityTier === 1) {
        earnedCash = Math.min(18, Math.max(5, Math.round(5 + score / 280)));
      } else if (rarityTier === 2) {
        earnedCash = Math.min(38, Math.max(16, Math.round(14 + score / 220)));
      } else if (rarityTier === 3) {
        earnedCash = Math.min(82, Math.max(40, Math.round(36 + score / 180)));
      } else {
        earnedCash = Math.min(180, Math.max(110, Math.round(95 + score / 140)));
      }
    } else if (venue.gameId === 'rhythm') {
      // modeKey = `<trackId>_<easy|normal|hard>`, score = 0..1000000 rhythm score
      if (!/^[a-z0-9_]+_(easy|normal|hard)$/.test(modeKey)) {
        res.status(400).json({ ok: false, error: '不支持的音游曲目模式' });
        return;
      }
      score = Math.min(1_000_000, score);
      const diffMul = modeKey.endsWith('_hard') ? 1.45 : modeKey.endsWith('_normal') ? 1.18 : 1.0;
      const base = Math.round((score / 100_000) * 4.2 * diffMul);
      earnedCash = Math.min(68, Math.max(8, base + (streak >= 40 ? 6 : 0)));
    } else if (venue.gameId === 'parkour') {
      if (modeKey !== 'endless_loop') {
        res.status(400).json({ ok: false, error: '不支持的跑酷结算模式' });
        return;
      }
      score = Math.min(500_000, score);
      earnedCash =
        score < 120
          ? durationSec >= 10
            ? 4
            : 0
          : Math.min(72, Math.max(6, Math.round(score / 185) + Math.min(14, streak)));
    } else {
      res.status(400).json({ ok: false, error: '该场馆结算规则尚未启用' });
      return;
    }

    const prevBoard = db.getArcadeLeaderboard(venue.gameId, modeKey, 1);
    const prevTop = prevBoard[0]?.score ?? 0;
    const prevBest = db.getArcadePersonalBest(accId, venue.gameId, modeKey);
    const metricLabel =
      typeof body.metricLabel === 'string' && body.metricLabel.trim()
        ? body.metricLabel.trim().slice(0, 48)
        : `${score} 分`;

    db.recordArcadeScore({
      gameId: venue.gameId,
      modeKey,
      accountId: accId,
      displayName: account.displayName,
      score,
      metricLabel,
      earnedCash,
    });
    const pocketCash = db.addPocketCash(accId, earnedCash);
    const minRecordScore =
      venue.gameId === 'rhythm'
        ? 500_000
        : venue.gameId === 'fishing'
          ? 1500
          : venue.gameId === 'parkour'
            ? 1500
            : 12;
    const isNewRecord = score > prevTop && score >= minRecordScore;
    const personalBest = Math.max(prevBest, score);
    const leaderboard = db.getArcadeLeaderboard(venue.gameId, modeKey, 10);

    let highlightBroadcasted = false;
    const engine = options.getResidentEngine?.();
    const shouldHighlight =
      isNewRecord ||
      Boolean(wonRival) ||
      (venue.gameId === 'basketball' && streak >= 4) ||
      (venue.gameId === 'fishing' && (streak >= 3 || streak === 0)) ||
      (venue.gameId === 'rhythm' && score >= 880_000);
    if (engine && shouldHighlight) {
      const summary =
        typeof body.highlightSummary === 'string' && body.highlightSummary.trim()
          ? body.highlightSummary.trim().slice(0, 80)
          : `打出了 ${metricLabel}`;
      highlightBroadcasted = engine.recordArcadeHighlight({
        venueId: venue.id,
        playerName: account.displayName,
        summary,
        isNewRecord,
        wonRival,
      });
    }

    res.json({
      ok: true,
      earnedCash,
      pocketCash,
      isNewRecord,
      personalBest,
      leaderboard,
      highlightBroadcasted,
    });
  });

  // === Map & Asset Manifests ===

  app.get('/api/map', async (_req, res, next) => {
    try {
      const map = await loadOrSeedMap(mapFilePath);
      res.json(map);
    } catch (err) {
      next(err);
    }
  });

  const scanAssetDir = async (subDir: string, exts: string[]): Promise<string[]> => {
    const candidateDirs = [
      path.join(repoPublicAssets, subDir),
      path.resolve(process.cwd(), 'frontend/public/assets', subDir),
      path.resolve(process.cwd(), 'frontend/dist/assets', subDir),
      ...(options.staticDir ? [path.join(options.staticDir, 'assets', subDir)] : []),
    ];
    const found = new Set<string>();
    const walk = async (dir: string, relPrefix: string) => {
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            await walk(path.join(dir, entry.name), `${relPrefix}/${entry.name}`);
            continue;
          }
          const lower = entry.name.toLowerCase();
          if (exts.some((ext) => lower.endsWith(ext))) {
            found.add(`${relPrefix}/${entry.name}`);
          }
        }
      } catch {
        // Directory absent in some environments
      }
    };
    for (const dir of candidateDirs) {
      await walk(dir, `/assets/${subDir}`);
    }
    return Array.from(found).sort();
  };

  app.get('/api/audio', async (_req, res) => {
    res.json({ audio: await scanAssetDir('audio', ['.mp3', '.ogg', '.wav']) });
  });

  // Localhost / EDITOR_TOKEN runtime LLM config (hot-reloaded + persisted in SQLite town_meta)
  const formatLlmConfigResponse = (cfg: {
    baseUrl: string;
    apiKey: string;
    model: string;
    chatBaseUrl?: string;
    chatApiKey?: string;
    chatModel?: string;
  }) => {
    const chatBaseUrl = cfg.chatBaseUrl ?? '';
    const chatApiKey = cfg.chatApiKey ?? '';
    const chatModel = cfg.chatModel ?? '';
    const effectiveChatBase = chatBaseUrl || cfg.baseUrl;
    const effectiveChatKey = chatApiKey || cfg.apiKey;
    const effectiveChatModel = chatModel || cfg.model;
    return {
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      hasApiKey: Boolean(cfg.apiKey),
      apiKeyMasked: maskApiKey(cfg.apiKey),
      enabled: Boolean(cfg.baseUrl && cfg.apiKey && cfg.model),
      chatBaseUrl,
      chatModel,
      chatHasApiKey: Boolean(chatApiKey),
      chatApiKeyMasked: maskApiKey(chatApiKey),
      chatConfigured: Boolean(chatBaseUrl || chatApiKey || chatModel),
      chatEnabled: Boolean(effectiveChatBase && effectiveChatKey && effectiveChatModel),
      effectiveChatModel,
    };
  };

  app.get('/api/llm-config', writeGuard, (_req, res) => {
    const llm = options.getLlmClient?.();
    const cfg = llm?.getConfig() ??
      db.loadLlmConfig() ?? { baseUrl: '', apiKey: '', model: '', chatBaseUrl: '', chatApiKey: '', chatModel: '' };
    res.json(formatLlmConfigResponse(cfg));
  });

  app.put('/api/llm-config', writeGuard, (req, res) => {
    const body = (req.body ?? {}) as {
      baseUrl?: unknown;
      apiKey?: unknown;
      model?: unknown;
      clearApiKey?: unknown;
      chatBaseUrl?: unknown;
      chatApiKey?: unknown;
      chatModel?: unknown;
      clearChatApiKey?: unknown;
    };
    const llm = options.getLlmClient?.();
    const prev = llm?.getConfig() ??
      db.loadLlmConfig() ?? { baseUrl: '', apiKey: '', model: '', chatBaseUrl: '', chatApiKey: '', chatModel: '' };
    const nextBaseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : prev.baseUrl;
    const nextModel = typeof body.model === 'string' ? body.model.trim() : prev.model;
    const incomingKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const nextApiKey = body.clearApiKey === true ? '' : incomingKey || prev.apiKey;

    const nextChatBaseUrl =
      typeof body.chatBaseUrl === 'string' ? body.chatBaseUrl.trim() : (prev.chatBaseUrl ?? '');
    const nextChatModel =
      typeof body.chatModel === 'string' ? body.chatModel.trim() : (prev.chatModel ?? '');
    const incomingChatKey = typeof body.chatApiKey === 'string' ? body.chatApiKey.trim() : '';
    const nextChatApiKey =
      body.clearChatApiKey === true ? '' : incomingChatKey || (prev.chatApiKey ?? '');

    const nextCfg = {
      baseUrl: nextBaseUrl,
      apiKey: nextApiKey,
      model: nextModel,
      chatBaseUrl: nextChatBaseUrl,
      chatApiKey: nextChatApiKey,
      chatModel: nextChatModel,
    };

    llm?.updateConfig(nextCfg);
    db.saveLlmConfig(nextCfg);
    res.json({ ok: true, ...formatLlmConfigResponse(nextCfg) });
  });

  app.post('/api/llm-config/test', writeGuard, async (req, res) => {
    const llm = options.getLlmClient?.();
    if (!llm) {
      res.status(503).json({ ok: false, latencyMs: 0, error: 'LLM 引擎未初始化' });
      return;
    }
    const body = (req.body ?? {}) as {
      tier?: unknown;
      baseUrl?: unknown;
      apiKey?: unknown;
      model?: unknown;
    };
    const result = await llm.testConnection({
      tier: body.tier === 'chat' ? 'chat' : 'routine',
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      model: typeof body.model === 'string' ? body.model : undefined,
    });
    res.json(result);
  });

  // Localhost / EDITOR_TOKEN runtime Sichuan TTS config (hot-reloaded + persisted in SQLite town_meta)
  app.get('/api/tts-config', writeGuard, (_req, res) => {
    const cfg = tts.getConfig();
    res.json({
      enabled: cfg.enabled,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      dialectPrompt: cfg.dialectPrompt,
      defaultVoice: cfg.defaultVoice,
      hasApiKey: Boolean(cfg.apiKey),
      apiKeyMasked: maskApiKey(cfg.apiKey),
      ready: tts.ready,
    });
  });

  app.put('/api/tts-config', writeGuard, (req, res) => {
    const body = (req.body ?? {}) as {
      enabled?: unknown;
      baseUrl?: unknown;
      apiKey?: unknown;
      model?: unknown;
      dialectPrompt?: unknown;
      defaultVoice?: unknown;
      clearApiKey?: unknown;
    };
    const prev = tts.getConfig();
    const incomingKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const nextCfg = {
      enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
      baseUrl:
        typeof body.baseUrl === 'string'
          ? body.baseUrl.trim() || DEFAULT_TTS_CONFIG.baseUrl
          : prev.baseUrl,
      apiKey: body.clearApiKey === true ? '' : incomingKey || prev.apiKey,
      model:
        typeof body.model === 'string'
          ? body.model.trim() || DEFAULT_TTS_CONFIG.model
          : prev.model,
      dialectPrompt:
        typeof body.dialectPrompt === 'string' ? body.dialectPrompt : prev.dialectPrompt,
      defaultVoice:
        typeof body.defaultVoice === 'string' ? body.defaultVoice.trim() : prev.defaultVoice,
    };
    tts.updateConfig(nextCfg);
    db.saveTtsConfig(nextCfg);
    res.json({
      ok: true,
      enabled: nextCfg.enabled,
      baseUrl: nextCfg.baseUrl,
      model: nextCfg.model,
      dialectPrompt: nextCfg.dialectPrompt,
      defaultVoice: nextCfg.defaultVoice,
      hasApiKey: Boolean(nextCfg.apiKey),
      apiKeyMasked: maskApiKey(nextCfg.apiKey),
      ready: tts.ready,
    });
  });

  app.post('/api/tts-config/preview', writeGuard, async (req, res) => {
    const body = (req.body ?? {}) as {
      text?: unknown;
      baseUrl?: unknown;
      apiKey?: unknown;
      model?: unknown;
      dialectPrompt?: unknown;
      defaultVoice?: unknown;
    };
    try {
      const audio = await tts.synthesize({
        text:
          typeof body.text === 'string' && body.text.trim()
            ? body.text.trim()
            : '今天的鸡蛋，相因得很哦，来买撒！',
        override: {
          baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
          apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
          model: typeof body.model === 'string' ? body.model : undefined,
          dialectPrompt: typeof body.dialectPrompt === 'string' ? body.dialectPrompt : undefined,
          defaultVoice: typeof body.defaultVoice === 'string' ? body.defaultVoice : undefined,
        },
      });
      res.setHeader('content-type', 'audio/mpeg');
      res.setHeader('cache-control', 'no-store');
      res.send(audio);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : '语音试听失败',
      });
    }
  });

  // Public status check so logged-in players know whether to request resident speech audio
  app.get('/api/tts/status', (_req, res) => {
    res.json({ ready: tts.ready });
  });

  const openlistCinema =
    options.openlistCinema ?? new OpenListCinemaService({ db, dataDir: options.dataDir });
  // Track at most 1 live ffmpeg transcode per account so seeking/switching kills old jobs instantly
  const activeTranscodes = new Map<string, ChildProcess>();

  // Public real-time Chengdu now-showing movies & SSRF-safe poster proxy for cinema entrance marquee
  app.get('/api/cinema/now-showing', async (_req, res) => {
    const ownMovies = openlistCinema.getMarqueeMovies(3);
    if (ownMovies.length > 0) {
      res.json({ movies: ownMovies, updatedAt: Date.now() });
      return;
    }
    if (!options.cinemaBoard) {
      res.json({ movies: [], updatedAt: 0 });
      return;
    }
    res.json(await options.cinemaBoard.ensureFresh());
  });

  app.get('/api/cinema/poster/:movieId', async (req, res) => {
    const movieId = String(req.params.movieId ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!movieId) {
      res.status(404).end();
      return;
    }
    const localImg = openlistCinema.getLocalPosterBuffer(movieId);
    if (localImg) {
      res.setHeader('content-type', localImg.contentType);
      res.setHeader('cache-control', 'public, max-age=86400');
      res.send(localImg.buf);
      return;
    }
    if (!options.cinemaBoard) {
      res.status(404).end();
      return;
    }
    const img = await options.cinemaBoard.getPosterImage(movieId);
    if (!img) {
      res.status(404).end();
      return;
    }
    res.setHeader('content-type', img.contentType);
    res.setHeader('cache-control', 'public, max-age=1800');
    res.send(img.buf);
  });

  // OpenList Cinema catalog, config, directory browser, subtitle, and Quark-safe Range 206 streaming
  app.get('/api/cinema/catalog', (req, res) => {
    const token = extractBearerToken(req);
    if (!token || !db.verifyToken(token)) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    res.json(openlistCinema.getCatalog());
  });

  // Admin-only OpenList configuration, folder browsing, and catalog sync (protected by writeGuard / EDITOR_TOKEN)
  app.get('/api/cinema/config', writeGuard, (_req, res) => {
    res.json(openlistCinema.getPublicConfig());
  });

  app.put('/api/cinema/config', writeGuard, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = openlistCinema.updateConfig({
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      username: typeof body.username === 'string' ? body.username : undefined,
      password: typeof body.password === 'string' ? body.password : undefined,
      token: typeof body.token === 'string' ? body.token : undefined,
      moviePaths: typeof body.moviePaths === 'string' ? body.moviePaths : undefined,
      tvPaths: typeof body.tvPaths === 'string' ? body.tvPaths : undefined,
      clearToken: Boolean(body.clearToken),
      clearPassword: Boolean(body.clearPassword),
    });
    res.json({ ok: true, config: updated });
  });

  app.post('/api/cinema/browse', writeGuard, async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dirPath = typeof body.path === 'string' ? body.path : '/';
    try {
      const entries = await openlistCinema.browseDirectory(dirPath, {
        baseUrl: typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl : undefined,
        username: typeof body.username === 'string' && body.username.trim() ? body.username : undefined,
        password: typeof body.password === 'string' && body.password ? body.password : undefined,
        token: typeof body.token === 'string' && body.token.trim() ? body.token : undefined,
      });
      res.json({ ok: true, path: dirPath || '/', entries });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/cinema/sync', writeGuard, async (_req, res) => {
    try {
      const catalog = await openlistCinema.syncCatalog();
      res.json({ ok: true, catalog });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/cinema/subtitle/:episodeId', async (req, res) => {
    const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : '');
    if (!token || !db.verifyToken(token)) {
      res.status(401).end();
      return;
    }
    const ep = db.getCinemaEpisode(String(req.params.episodeId ?? ''));
    if (!ep?.subtitlePath) {
      res.status(404).end();
      return;
    }
    const vtt = await openlistCinema.fetchSubtitleVtt(ep.subtitlePath);
    if (!vtt) {
      res.status(404).end();
      return;
    }
    res.setHeader('content-type', 'text/vtt; charset=utf-8');
    res.setHeader('cache-control', 'private, max-age=3600');
    res.send(vtt);
  });

  app.get('/api/cinema/meta/:episodeId', async (req, res) => {
    const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : '');
    if (!token || !db.verifyToken(token)) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    const ep = db.getCinemaEpisode(String(req.params.episodeId ?? ''));
    if (!ep) {
      res.status(404).json({ ok: false, error: '影片文件不存在' });
      return;
    }
    const durationSec = await openlistCinema.probeDurationSec(ep.openlistPath);
    res.json({ ok: true, durationSec });
  });

  app.get('/api/cinema/stream/:episodeId', async (req, res) => {
    const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : '');
    const accountId = token ? db.verifyToken(token) : null;
    if (!accountId) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    const ep = db.getCinemaEpisode(String(req.params.episodeId ?? ''));
    if (!ep) {
      res.status(404).json({ ok: false, error: '影片文件不存在' });
      return;
    }

    let source: { rawUrl: string; headers: Record<string, string>; size: number; name: string };
    try {
      source = await openlistCinema.resolvePlayableFile(ep.openlistPath);
    } catch (err) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : '获取播放链接失败' });
      return;
    }

    // Real-time universal web transcode (H.264 yuv420p 720p + Stereo AAC) with fast ?t=<sec> seeking
    if (req.query.compat === '1' && openlistCinema.isFfmpegAvailable()) {
      const prevProc = activeTranscodes.get(accountId);
      if (prevProc && !prevProc.killed) {
        prevProc.kill('SIGKILL');
      }
      const startSec = Math.max(0, Math.floor(Number(req.query.t) || 0));
      const headerStr = Object.entries(source.headers)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n');
      const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '3',
        ...(headerStr ? ['-headers', `${headerStr}\r\n`] : []),
        ...(startSec > 0 ? ['-ss', String(startSec)] : []),
        '-i',
        source.rawUrl,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        "scale='min(1280,iw)':-2",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '48',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-ac',
        '2',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        '-f',
        'mp4',
        'pipe:1',
      ];
      res.setHeader('content-type', 'video/mp4');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-accel-buffering', 'no');
      const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] });
      activeTranscodes.set(accountId, ff);
      ff.stdout.pipe(res);
      const cleanup = () => {
        if (activeTranscodes.get(accountId) === ff) activeTranscodes.delete(accountId);
        if (!ff.killed) ff.kill('SIGKILL');
      };
      ff.on('exit', () => {
        if (activeTranscodes.get(accountId) === ff) activeTranscodes.delete(accountId);
      });
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    // Direct streaming Range 206 proxy (injects Quark Referer/UA/Cookie cleanly, zero buffering)
    const ac = new AbortController();
    req.on('close', () => ac.abort());
    const upstreamHeaders: Record<string, string> = { ...source.headers };
    if (typeof req.headers.range === 'string') {
      upstreamHeaders.Range = req.headers.range;
    }
    try {
      const upstream = await fetch(source.rawUrl, {
        headers: upstreamHeaders,
        redirect: 'follow',
        signal: ac.signal,
      });
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }
      const ext = path.posix.extname(ep.fileName).toLowerCase();
      const guessedMime =
        ext === '.mkv'
          ? 'video/x-matroska'
          : ext === '.webm'
            ? 'video/webm'
            : ext === '.mov'
              ? 'video/quicktime'
              : 'video/mp4';
      const upstreamCt = (upstream.headers.get('content-type') || '').toLowerCase();
      const ct = upstreamCt.startsWith('video/') ? upstreamCt : guessedMime;

      res.status(upstream.status);
      res.setHeader('content-type', ct);
      res.setHeader('x-accel-buffering', 'no');
      res.setHeader('accept-ranges', upstream.headers.get('accept-ranges') || 'bytes');
      const cl = upstream.headers.get('content-length');
      if (cl) res.setHeader('content-length', cl);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('content-range', cr);

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeReadableStream);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  // Authenticated player endpoint to synthesize a resident's spoken line (cached & voice-mapped)
  app.post('/api/tts/speak', async (req, res) => {
    const token = extractBearerToken(req);
    const accountId = token ? db.verifyToken(token) : null;
    if (!accountId) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    if (!tts.ready) {
      res.status(204).end();
      return;
    }
    const body = (req.body ?? {}) as { residentId?: unknown; text?: unknown };
    const residentId = typeof body.residentId === 'string' ? body.residentId : '';
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!DEFAULT_RESIDENTS.some((r) => r.id === residentId) || !text) {
      res.status(400).json({ ok: false, error: '无效的街坊或语音文本' });
      return;
    }
    try {
      const audio = await tts.synthesize({ residentId, text });
      res.setHeader('content-type', 'audio/mpeg');
      res.setHeader('cache-control', 'private, max-age=300');
      res.send(audio);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : '语音合成失败',
      });
    }
  });

  // Knock on a closed GLB building door to summon an indoors resident outside
  app.post('/api/residents/:id/knock', (req, res) => {
    const token = extractBearerToken(req);
    const accountId = token ? db.verifyToken(token) : null;
    if (!accountId) {
      res.status(401).json({ ok: false, error: '未登录' });
      return;
    }
    const account = db.getAccountById(accountId);
    const engine = options.getResidentEngine?.();
    if (!account || !engine) {
      res.status(503).json({ ok: false, error: '街坊引擎未就绪' });
      return;
    }
    const id = String(req.params.id ?? '');
    const result = engine.knockResidentOutdoors(id, account.displayName);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  // Localhost / EDITOR_TOKEN diagnostic-only inspection of a resident's private SQLite memory DB
  app.get('/api/residents/:id/debug', writeGuard, (req, res) => {
    const id = String(req.params.id ?? '');
    const dump = options.getResidentDebug?.(id);
    if (!dump) {
      res.status(404).json({ ok: false, error: 'Resident not found' });
      return;
    }
    res.json({ ok: true, resident: dump });
  });

  if (options.staticDir && fsSync.existsSync(options.staticDir)) {
    const assetsDir = path.join(options.staticDir, 'assets');
    if (fsSync.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, { maxAge: '30d', immutable: true }));
    }
    app.use(express.static(options.staticDir, { maxAge: 0 }));
    app.get(/^(?!\/api\/|\/socket\.io\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(options.staticDir!, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[backend]', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  });

  return app;
}

export async function createTownServer(options: AppOptions): Promise<{
  httpServer: http.Server;
  db: TownDatabase;
  realtime: TownRealtime;
  close: () => Promise<void>;
}> {
  const db = options.db ?? new TownDatabase(options.dataDir, { authSecret: options.authSecret });
  const initialMap = await loadOrSeedMap(path.join(options.dataDir, 'town_map.json'));
  const savedLlm = db.loadLlmConfig();
  const initialLlmConfig =
    options.llmConfig ??
    (savedLlm
      ? {
          baseUrl: savedLlm.baseUrl,
          apiKey: savedLlm.apiKey,
          model: savedLlm.model,
          chatBaseUrl: savedLlm.chatBaseUrl,
          chatApiKey: savedLlm.chatApiKey,
          chatModel: savedLlm.chatModel,
        }
      : undefined);

  let realtimeRef: TownRealtime | null = null;
  const openlistCinema = new OpenListCinemaService({
    db,
    dataDir: options.dataDir,
    onCatalogUpdated: () => {
      const own = openlistCinema.getMarqueeMovies(3);
      if (own.length > 0) {
        realtimeRef?.broadcastCinemaMarquee({ movies: own, updatedAt: Date.now() });
      }
    },
  });
  const cinemaBoard =
    options.cinemaBoard ??
    new CinemaNowShowingService({
      webSearch: options.webSearch,
      disableTimers: options.disableResidentTimers,
      onUpdate: (state) => {
        if (openlistCinema.getMarqueeMovies(1).length === 0) {
          realtimeRef?.broadcastCinemaMarquee(state);
        }
      },
    });
  const getActiveMarquee = () => {
    const own = openlistCinema.getMarqueeMovies(3);
    return own.length > 0 ? { movies: own, updatedAt: Date.now() } : cinemaBoard.getState();
  };

  const app = createApp({
    ...options,
    db,
    cinemaBoard,
    openlistCinema,
    phoneNotifier: realtimeRef ?? undefined,
    getResidentDebug: (residentId) => realtimeRef?.residents.getResidentDebug(residentId) ?? null,
    getResidentEngine: () => realtimeRef?.residents ?? null,
    getNotes: () => realtimeRef?.notes ?? null,
    getLlmClient: () => realtimeRef?.residents.getLlmClient() ?? null,
  });

  const httpServer = http.createServer(app);
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  const realtime = new TownRealtime(httpServer, db, initialMap, {
    dataDir: options.dataDir,
    llmConfig: initialLlmConfig,
    webSearch: options.webSearch,
    urlReader: options.urlReader,
    phoneTypingDelayMs: options.phoneTypingDelayMs,
    disableResidentTimers: options.disableResidentTimers,
    getCinemaMarquee: getActiveMarquee,
  });
  realtime.residents.getLlmClient().setCinemaMoviesProvider(() => getActiveMarquee().movies);
  realtimeRef = realtime;

  // If OpenList is configured via .env/DB and catalog is empty on boot, trigger one background initial scan
  if (
    !options.disableResidentTimers &&
    openlistCinema.isConfigured() &&
    openlistCinema.getCatalog().items.length === 0
  ) {
    void openlistCinema.syncCatalog().catch((err) => {
      console.warn('[cinema] initial OpenList sync failed:', err instanceof Error ? err.message : err);
    });
  }

  return {
    httpServer,
    db,
    realtime,
    close: async () => {
      cinemaBoard.close();
      realtime.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      db.close();
    },
  };
}
