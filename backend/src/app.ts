import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import {
  DEFAULT_RESIDENTS,
  DELIVERY_MENU,
  NOTE_PAGE_SIZE,
  type DeliveryRecipientKind,
  type TownMap,
} from '@aitown/shared';
import { CinemaNowShowingService } from './cinemaBoard.js';
import { TownDatabase } from './db.js';
import type { LlmConfig } from './llmClient.js';
import { loadOrSeedMap, saveMapAtomically, type WorldMode } from './mapStore.js';
import type { StreetNotesService } from './notesService.js';
import { TownRealtime, type PhoneNotifier } from './realtime.js';
import type { ResidentEngine } from './residentEngine.js';
import { createWriteGuard, detectImageFormat } from './security.js';
import { DEFAULT_TTS_CONFIG, ResidentTtsClient } from './ttsClient.js';
import type { UrlReaderFn } from './urlReader.js';
import type { WebSearchFn } from './webSearch.js';

export interface AppOptions {
  dataDir: string;
  worldMode?: WorldMode;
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
  onMapSaved?: (map: TownMap) => void;
  getResidentDebug?: (residentId: string) => unknown;
  getLlmClient?: () => {
    enabled: boolean;
    getConfig: () => { baseUrl: string; apiKey: string; model: string };
    updateConfig: (next: { baseUrl: string; apiKey: string; model: string }) => void;
    testConnection: (override?: {
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    }) => Promise<{ ok: boolean; latencyMs: number; preview?: string; error?: string }>;
  } | null;
  ttsClient?: ResidentTtsClient;
  cinemaBoard?: CinemaNowShowingService;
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

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

export function createApp(options: AppOptions) {
  const app = express();
  const mapFilePath = path.join(options.dataDir, 'town_map.json');
  const uploadsDir = path.join(options.dataDir, 'uploads');
  const writeGuard = createWriteGuard(options.editorToken);
  const db = options.db ?? new TownDatabase(options.dataDir, { authSecret: options.authSecret });
  const tts = options.ttsClient ?? new ResidentTtsClient(db.loadTtsConfig() ?? undefined);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES },
  });

  app.use(express.json({ limit: '5mb' }));

  app.use(
    '/uploads',
    (_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      next();
    },
    express.static(uploadsDir),
  );

  // Hot-serve user-dropped .glb models & scene GLBs directly (zero rebuild needed!)
  const repoPublicDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../frontend/public');
  const repoPublicAssets = path.join(repoPublicDir, 'assets');
  app.use('/assets/models', express.static(path.join(repoPublicAssets, 'models')));
  app.use('/assets/audio', express.static(path.join(repoPublicAssets, 'audio')));
  app.use('/models/scenes', express.static(path.join(repoPublicDir, 'models/scenes')));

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
      const map = await loadOrSeedMap(mapFilePath, options.worldMode ?? 'diorama');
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

  // === Map & Asset Manifests ===

  app.get('/api/map', async (_req, res, next) => {
    try {
      const map = await loadOrSeedMap(mapFilePath, options.worldMode ?? 'diorama');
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

  app.get('/api/models', async (_req, res) => {
    res.json({ models: await scanAssetDir('models', ['.glb']) });
  });

  app.get('/api/audio', async (_req, res) => {
    res.json({ audio: await scanAssetDir('audio', ['.mp3', '.ogg', '.wav']) });
  });

  // Localhost / EDITOR_TOKEN runtime LLM config (hot-reloaded + persisted in SQLite town_meta)
  app.get('/api/llm-config', writeGuard, (_req, res) => {
    const llm = options.getLlmClient?.();
    const cfg = llm?.getConfig() ?? db.loadLlmConfig() ?? { baseUrl: '', apiKey: '', model: '' };
    res.json({
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      hasApiKey: Boolean(cfg.apiKey),
      apiKeyMasked: maskApiKey(cfg.apiKey),
      enabled: Boolean(cfg.baseUrl && cfg.apiKey && cfg.model),
    });
  });

  app.put('/api/llm-config', writeGuard, (req, res) => {
    const body = (req.body ?? {}) as {
      baseUrl?: unknown;
      apiKey?: unknown;
      model?: unknown;
      clearApiKey?: unknown;
    };
    const llm = options.getLlmClient?.();
    const prev = llm?.getConfig() ?? db.loadLlmConfig() ?? { baseUrl: '', apiKey: '', model: '' };
    const nextBaseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : prev.baseUrl;
    const nextModel = typeof body.model === 'string' ? body.model.trim() : prev.model;
    const incomingKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const nextApiKey = body.clearApiKey === true ? '' : incomingKey || prev.apiKey;
    const nextCfg = { baseUrl: nextBaseUrl, apiKey: nextApiKey, model: nextModel };

    llm?.updateConfig(nextCfg);
    db.saveLlmConfig(nextCfg);
    res.json({
      ok: true,
      baseUrl: nextCfg.baseUrl,
      model: nextCfg.model,
      hasApiKey: Boolean(nextCfg.apiKey),
      apiKeyMasked: maskApiKey(nextCfg.apiKey),
      enabled: Boolean(nextCfg.baseUrl && nextCfg.apiKey && nextCfg.model),
    });
  });

  app.post('/api/llm-config/test', writeGuard, async (req, res) => {
    const llm = options.getLlmClient?.();
    if (!llm) {
      res.status(503).json({ ok: false, latencyMs: 0, error: 'LLM 引擎未初始化' });
      return;
    }
    const body = (req.body ?? {}) as { baseUrl?: unknown; apiKey?: unknown; model?: unknown };
    const result = await llm.testConnection({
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

  // Public real-time Chengdu now-showing movies & SSRF-safe poster proxy for cinema entrance marquee
  app.get('/api/cinema/now-showing', async (_req, res) => {
    if (!options.cinemaBoard) {
      res.json({ movies: [], updatedAt: 0 });
      return;
    }
    res.json(await options.cinemaBoard.ensureFresh());
  });

  app.get('/api/cinema/poster/:movieId', async (req, res) => {
    if (!options.cinemaBoard) {
      res.status(404).end();
      return;
    }
    const movieId = String(req.params.movieId ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
    const img = movieId ? await options.cinemaBoard.getPosterImage(movieId) : null;
    if (!img) {
      res.status(404).end();
      return;
    }
    res.setHeader('content-type', img.contentType);
    res.setHeader('cache-control', 'public, max-age=1800');
    res.send(img.buf);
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

  app.put('/api/map', writeGuard, async (req, res, next) => {
    try {
      const saved = await saveMapAtomically(mapFilePath, req.body);
      options.onMapSaved?.(saved);
      res.json({ ok: true, map: saved });
    } catch (err) {
      if (err instanceof ZodError) {
        res.status(400).json({
          ok: false,
          error: 'Invalid town_map.json payload',
          issues: err.issues,
        });
        return;
      }
      next(err);
    }
  });

  app.post(
    '/api/uploads',
    writeGuard,
    upload.single('file'),
    async (req, res, next) => {
      try {
        if (!req.file) {
          res.status(400).json({ ok: false, error: 'Missing file field' });
          return;
        }
        const format = detectImageFormat(req.file.buffer);
        if (!format) {
          res.status(400).json({
            ok: false,
            error: 'Only valid PNG or WebP images are allowed',
          });
          return;
        }
        await fs.mkdir(uploadsDir, { recursive: true });
        const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${format}`;
        await fs.writeFile(path.join(uploadsDir, filename), req.file.buffer);
        res.json({
          ok: true,
          url: `/uploads/${filename}`,
          format,
          size: req.file.size,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  if (options.staticDir && fsSync.existsSync(options.staticDir)) {
    const assetsDir = path.join(options.staticDir, 'assets');
    if (fsSync.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, { maxAge: '30d', immutable: true }));
    }
    app.use(express.static(options.staticDir, { maxAge: 0 }));
    app.get(/^(?!\/api\/|\/uploads\/|\/socket\.io\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(options.staticDir!, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ ok: false, error: 'Image exceeds 5MB limit' });
      return;
    }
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
  const initialMap = await loadOrSeedMap(
    path.join(options.dataDir, 'town_map.json'),
    options.worldMode ?? 'diorama',
  );
  const savedLlm = db.loadLlmConfig();
  const initialLlmConfig = options.llmConfig ?? (savedLlm
    ? { baseUrl: savedLlm.baseUrl, apiKey: savedLlm.apiKey, model: savedLlm.model }
    : undefined);

  let realtimeRef: TownRealtime | null = null;
  const cinemaBoard =
    options.cinemaBoard ??
    new CinemaNowShowingService({
      webSearch: options.webSearch,
      disableTimers: options.disableResidentTimers,
      onUpdate: (state) => realtimeRef?.broadcastCinemaMarquee(state),
    });

  const app = createApp({
    ...options,
    db,
    cinemaBoard,
    phoneNotifier: realtimeRef ?? undefined,
    onMapSaved: (saved) => {
      realtimeRef?.reloadMap(saved);
      options.onMapSaved?.(saved);
    },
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
    getCinemaMarquee: () => cinemaBoard.getState(),
  });
  realtime.residents.getLlmClient().setCinemaMoviesProvider(() => cinemaBoard.getState().movies);
  realtimeRef = realtime;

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
