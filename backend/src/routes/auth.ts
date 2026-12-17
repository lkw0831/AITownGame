/** HTTP routes — Auth: register, login, session and profile. */
import type { Express } from 'express';
import { loadOrSeedMap } from '../mapStore.js';
import { extractBearerToken } from './context.js';
import type { RouteContext } from './context.js';

export function registerAuthRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, mapFilePath } = ctx;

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
}
