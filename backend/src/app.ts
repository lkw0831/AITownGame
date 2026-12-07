import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import type { TownMap } from '@aitown/shared';
import { TownDatabase } from './db.js';
import type { LlmConfig } from './llmClient.js';
import { loadOrSeedMap, saveMapAtomically } from './mapStore.js';
import { TownRealtime } from './realtime.js';
import { createWriteGuard, detectImageFormat } from './security.js';

export interface AppOptions {
  dataDir: string;
  editorToken?: string;
  staticDir?: string;
  inviteCode?: string;
  authSecret?: string;
  llmConfig?: LlmConfig;
  disableResidentTimers?: boolean;
  db?: TownDatabase;
  onMapSaved?: (map: TownMap) => void;
  getResidentDebug?: (residentId: string) => unknown;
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

  // Hot-serve user-dropped .glb models & optional ambient audio directly (zero rebuild needed!)
  app.use(
    '/assets/models',
    express.static(path.resolve(process.cwd(), 'frontend/public/assets/models')),
  );
  app.use(
    '/assets/audio',
    express.static(path.resolve(process.cwd(), 'frontend/public/assets/audio')),
  );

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
      const body = req.body as { displayName?: string; outfitColor?: string };
      const account = db.updateAccountProfile(accountId, {
        displayName: body?.displayName,
        outfitColor: body?.outfitColor,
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
      path.resolve(process.cwd(), 'frontend/public/assets', subDir),
      path.resolve(process.cwd(), 'frontend/dist/assets', subDir),
      ...(options.staticDir ? [path.join(options.staticDir, 'assets', subDir)] : []),
    ];
    const found = new Set<string>();
    for (const dir of candidateDirs) {
      try {
        const entries = await fs.readdir(dir);
        for (const name of entries) {
          const lower = name.toLowerCase();
          if (exts.some((ext) => lower.endsWith(ext))) {
            found.add(`/assets/${subDir}/${name}`);
          }
        }
      } catch {
        // Directory absent in some environments
      }
    }
    return Array.from(found).sort();
  };

  app.get('/api/models', async (_req, res) => {
    res.json({ models: await scanAssetDir('models', ['.glb']) });
  });

  app.get('/api/audio', async (_req, res) => {
    res.json({ audio: await scanAssetDir('audio', ['.mp3', '.ogg', '.wav']) });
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
    app.use(express.static(options.staticDir));
    app.get(/^(?!\/api\/|\/uploads\/|\/socket\.io\/).*/, (_req, res) => {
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
  const initialMap = await loadOrSeedMap(path.join(options.dataDir, 'town_map.json'));

  let realtimeRef: TownRealtime | null = null;
  const app = createApp({
    ...options,
    db,
    onMapSaved: (saved) => {
      realtimeRef?.reloadMap(saved);
      options.onMapSaved?.(saved);
    },
    getResidentDebug: (residentId) => realtimeRef?.residents.getResidentDebug(residentId) ?? null,
  });

  const httpServer = http.createServer(app);
  const realtime = new TownRealtime(httpServer, db, initialMap, {
    dataDir: options.dataDir,
    llmConfig: options.llmConfig,
    disableResidentTimers: options.disableResidentTimers,
  });
  realtimeRef = realtime;

  return {
    httpServer,
    db,
    realtime,
    close: async () => {
      realtime.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      db.close();
    },
  };
}
