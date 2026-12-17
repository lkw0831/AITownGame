/** Shared context and helpers for the HTTP route modules registered by createApp(). */
import type { Request, RequestHandler, Response } from 'express';
import type { AppOptions } from '../app.js';
import type { TownDatabase } from '../db.js';

export interface RouteContext {
  options: AppOptions;
  db: TownDatabase;
  mapFilePath: string;
  writeGuard: RequestHandler;
  requireAuthAccountId: (req: Request, res: Response) => string | null;
  repoPublicAssets: string;
}

export function maskApiKey(key: string): string {
  const k = key.trim();
  if (!k) return '';
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 6)}••••${k.slice(-4)}`;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

/** Resolve the logged-in account id from the Bearer token, or answer 401 and return null. */
export function createRequireAuth(db: TownDatabase): RouteContext['requireAuthAccountId'] {
  return (req, res) => {
    const token = extractBearerToken(req);
    const accId = token ? db.verifyToken(token) : null;
    if (!accId) {
      res.status(401).json({ ok: false, error: '未登录或登录已过期' });
      return null;
    }
    return accId;
  };
}
