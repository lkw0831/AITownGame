/** HTTP routes — Map and asset manifests. */
import type { Express } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadOrSeedMap } from '../mapStore.js';
import type { RouteContext } from './context.js';

export function registerAssetsRoutes(app: Express, ctx: RouteContext): void {
  const { options, mapFilePath, repoPublicAssets } = ctx;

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
}
