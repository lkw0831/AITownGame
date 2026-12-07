import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { loadOrSeedMap, saveMapAtomically } from './mapStore.js';
import { createWriteGuard, detectImageFormat } from './security.js';

export interface AppOptions {
  dataDir: string;
  editorToken?: string;
  staticDir?: string;
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export function createApp(options: AppOptions) {
  const app = express();
  const mapFilePath = path.join(options.dataDir, 'town_map.json');
  const uploadsDir = path.join(options.dataDir, 'uploads');
  const writeGuard = createWriteGuard(options.editorToken);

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

  // Hot-serve user-dropped .glb files directly from frontend/public/assets/models (zero rebuild needed!)
  app.use(
    '/assets/models',
    express.static(path.resolve(process.cwd(), 'frontend/public/assets/models')),
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/map', async (_req, res, next) => {
    try {
      const map = await loadOrSeedMap(mapFilePath);
      res.json(map);
    } catch (err) {
      next(err);
    }
  });

  /** List available .glb 3D models on disk so Three.js loads only existing files with zero 404 noise. */
  app.get('/api/models', async (_req, res) => {
    const candidateDirs = [
      path.resolve(process.cwd(), 'frontend/public/assets/models'),
      path.resolve(process.cwd(), 'frontend/dist/assets/models'),
      ...(options.staticDir ? [path.join(options.staticDir, 'assets/models')] : []),
    ];
    const found = new Set<string>();
    for (const dir of candidateDirs) {
      try {
        const entries = await fs.readdir(dir);
        for (const name of entries) {
          if (name.toLowerCase().endsWith('.glb')) {
            found.add(`/assets/models/${name}`);
          }
        }
      } catch {
        // Directory absent in some environments
      }
    }
    res.json({ models: Array.from(found).sort() });
  });

  app.put('/api/map', writeGuard, async (req, res, next) => {
    try {
      const saved = await saveMapAtomically(mapFilePath, req.body);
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

  // Serve built frontend bundle when available (production / packaged mode)
  if (options.staticDir && fsSync.existsSync(path.join(options.staticDir, 'index.html'))) {
    const indexHtml = path.join(options.staticDir, 'index.html');
    app.use(express.static(options.staticDir));
    app.use((req, res, next) => {
      if (
        req.method === 'GET' &&
        !req.path.startsWith('/api') &&
        !req.path.startsWith('/uploads')
      ) {
        res.sendFile(indexHtml);
        return;
      }
      next();
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ ok: false, error: 'File exceeds 5MB limit' });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ ok: false, error: message });
  });

  return app;
}
