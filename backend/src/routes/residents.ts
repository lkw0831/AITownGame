/** HTTP routes — Resident door knocks and debug inspection. */
import type { Express } from 'express';

import { extractBearerToken } from './context.js';
import type { RouteContext } from './context.js';

export function registerResidentsRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, writeGuard } = ctx;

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
}
