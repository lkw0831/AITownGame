/** HTTP routes — Town phone threads, DMs and groups. */
import type { Express } from 'express';

import type { RouteContext } from './context.js';

export function registerPhoneRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, requireAuthAccountId } = ctx;

  // === Town Phone (Groups, DMs, Messages) & Public Street Feed API ===

  app.get('/api/phone/threads', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    res.json({
      ok: true,
      threads: db.listPhoneThreadsForAccount(accId),
      contacts: db.listRegisteredPhoneContacts(accId, options.phoneNotifier?.getOnlineAccountIds()),
      streetFeed: db.getRecentStreetFeed(20),
    });
  });

  app.post('/api/phone/follows/:targetAccountId', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    try {
      const targetId = String(req.params.targetAccountId ?? '');
      const { created } = db.followPlayer(accId, targetId);
      options.phoneNotifier?.markActive(accId);
      if (created) {
        const follower = db.getAccountById(accId);
        if (follower) {
          options.phoneNotifier?.notifyFollowed(targetId, accId, follower.displayName);
        }
      }
      res.json({
        ok: true,
        contacts: db.listRegisteredPhoneContacts(accId, options.phoneNotifier?.getOnlineAccountIds()),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '关注失败' });
    }
  });

  app.delete('/api/phone/follows/:targetAccountId', (req, res) => {
    const accId = requireAuthAccountId(req, res);
    if (!accId) return;
    const targetId = String(req.params.targetAccountId ?? '');
    db.unfollowPlayer(accId, targetId);
    options.phoneNotifier?.markActive(accId);
    res.json({
      ok: true,
      contacts: db.listRegisteredPhoneContacts(accId, options.phoneNotifier?.getOnlineAccountIds()),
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
}
