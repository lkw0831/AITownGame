/** HTTP routes — Street notes (街坊笔记). */
import type { Express } from 'express';
import { NOTE_PAGE_SIZE } from '@aitown/shared';
import type { RouteContext } from './context.js';

export function registerNotesRoutes(app: Express, ctx: RouteContext): void {
  const { options, db, requireAuthAccountId } = ctx;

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
}
