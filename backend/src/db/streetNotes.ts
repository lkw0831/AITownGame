/** TownDatabase — street feed and street notes (posts, comments, likes). */
import type { TownDatabase } from '../db.js';
import type {
  NoteAuthorKind,
  StreetFeedCategory,
  StreetFeedItem,
  StreetNote,
  StreetNoteComment,
} from '@aitown/shared';

type StreetNoteRow = {
  id: string;
  author_id: string;
  author_name: string;
  title: string;
  body: string;
  tags: string;
  landmark_id: string | null;
  landmark_name: string | null;
  clock_text: string;
  created_at: number;
};

export const streetNotesMethods = {
  addStreetFeedItem(this: TownDatabase, item: StreetFeedItem): void {
    this
      .stmt(
        `INSERT OR REPLACE INTO street_feed
          (id, category, author_id, author_name, content, landmark_id, landmark_name, resident_ids, clock_text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id,
        item.category,
        item.authorId,
        item.authorName,
        item.content,
        item.landmarkId,
        item.landmarkName,
        JSON.stringify(item.residentIds),
        item.clockText,
        item.createdAt,
      );
    this
      .stmt(
        `DELETE FROM street_feed WHERE id NOT IN (
           SELECT id FROM street_feed ORDER BY created_at DESC LIMIT 40
         )`,
      )
      .run();
  },

  getRecentStreetFeed(this: TownDatabase, limit = 20): StreetFeedItem[] {
    const rows = this
      .stmt(`SELECT * FROM street_feed ORDER BY created_at DESC LIMIT ?`)
      .all(limit) as Array<{
      id: string;
      category: string;
      author_id: string;
      author_name: string;
      content: string;
      landmark_id: string | null;
      landmark_name: string | null;
      resident_ids: string;
      clock_text: string;
      created_at: number;
    }>;
    return rows.map((r) => {
      let residentIds: string[] = [];
      try {
        const p = JSON.parse(r.resident_ids);
        if (Array.isArray(p)) residentIds = p.filter((v): v is string => typeof v === 'string');
      } catch {
        residentIds = [];
      }
      return {
        id: r.id,
        category: r.category as StreetFeedCategory,
        authorId: r.author_id,
        authorName: r.author_name,
        content: r.content,
        landmarkId: r.landmark_id,
        landmarkName: r.landmark_name,
        residentIds,
        clockText: r.clock_text,
        createdAt: r.created_at,
      };
    });
  },

  insertStreetNote(this: TownDatabase, note: {
    id: string;
    authorId: string;
    authorName: string;
    title: string;
    body: string;
    tags: string[];
    landmarkId: string | null;
    landmarkName: string | null;
    clockText: string;
    townDay: number;
    createdAt: number;
  }): void {
    this
      .stmt(
        `INSERT INTO street_notes
          (id, author_id, author_name, title, body, tags, landmark_id, landmark_name, clock_text, town_day, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        note.id,
        note.authorId,
        note.authorName,
        note.title,
        note.body,
        JSON.stringify(note.tags),
        note.landmarkId,
        note.landmarkName,
        note.clockText,
        note.townDay,
        note.createdAt,
      );
  },

  mapStreetNoteRow(
    this: TownDatabase,
    row: StreetNoteRow,
    comments: StreetNoteComment[],
    likeCount: number,
    likedByMe: boolean,
  ): StreetNote {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(row.tags);
      if (Array.isArray(parsed)) tags = parsed.filter((v): v is string => typeof v === 'string');
    } catch {
      tags = [];
    }
    return {
      id: row.id,
      authorId: row.author_id,
      authorName: row.author_name,
      title: row.title,
      body: row.body,
      tags,
      landmarkId: row.landmark_id,
      landmarkName: row.landmark_name,
      clockText: row.clock_text,
      createdAt: row.created_at,
      likeCount,
      likedByMe,
      comments,
    };
  },

  listStreetNotes(this: TownDatabase, opts: {
    viewerAccountId: string;
    limit: number;
    before?: number;
    authorId?: string;
    landmarkId?: string;
    tag?: string;
  }): StreetNote[] {
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (opts.before) {
      clauses.push('created_at < ?');
      args.push(opts.before);
    }
    if (opts.authorId) {
      clauses.push('author_id = ?');
      args.push(opts.authorId);
    }
    if (opts.landmarkId) {
      clauses.push('landmark_id = ?');
      args.push(opts.landmarkId);
    }
    if (opts.tag) {
      clauses.push('tags LIKE ?');
      args.push(`%"${opts.tag.replace(/["%]/g, '')}"%`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM street_notes ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...args, opts.limit) as StreetNoteRow[];
    return this.attachStreetNoteExtras(rows, opts.viewerAccountId);
  },

  getStreetNote(this: TownDatabase, noteId: string, viewerAccountId: string): StreetNote | null {
    const row = this.stmt('SELECT * FROM street_notes WHERE id = ?').get(noteId) as
      | Parameters<TownDatabase['mapStreetNoteRow']>[0]
      | undefined;
    if (!row) return null;
    return this.attachStreetNoteExtras([row], viewerAccountId)[0];
  },

  attachStreetNoteExtras(
    this: TownDatabase,
    rows: StreetNoteRow[],
    viewerAccountId: string,
  ): StreetNote[] {
    if (rows.length === 0) return [];
    const marks = rows.map(() => '?').join(',');
    const ids = rows.map((r) => r.id);
    const commentsByNote = new Map<string, StreetNoteComment[]>();
    const commentRows = this.db
      .prepare(
        `SELECT id, note_id, parent_id, author_kind, author_id, author_name, content, created_at
         FROM street_note_comments WHERE note_id IN (${marks}) ORDER BY id ASC`,
      )
      .all(...ids) as Array<{
      id: number;
      note_id: string;
      parent_id: number | null;
      author_kind: string;
      author_id: string;
      author_name: string;
      content: string;
      created_at: number;
    }>;
    for (const c of commentRows) {
      const list = commentsByNote.get(c.note_id) ?? [];
      list.push({
        id: c.id,
        noteId: c.note_id,
        parentId: c.parent_id,
        authorKind: c.author_kind as NoteAuthorKind,
        authorId: c.author_id,
        authorName: c.author_name,
        content: c.content,
        createdAt: c.created_at,
      });
      commentsByNote.set(c.note_id, list);
    }

    const likeCounts = new Map<string, number>();
    for (const row of this.db
      .prepare(
        `SELECT note_id, COUNT(*) AS cnt FROM street_note_likes
         WHERE note_id IN (${marks}) GROUP BY note_id`,
      )
      .all(...ids) as Array<{ note_id: string; cnt: number }>) {
      likeCounts.set(row.note_id, Number(row.cnt));
    }

    const liked = new Set(
      (
        this.db
          .prepare(
            `SELECT note_id FROM street_note_likes
             WHERE account_id = ? AND note_id IN (${marks})`,
          )
          .all(viewerAccountId, ...ids) as Array<{ note_id: string }>
      ).map((r) => r.note_id),
    );

    return rows.map((row) =>
      this.mapStreetNoteRow(
        row,
        commentsByNote.get(row.id) ?? [],
        likeCounts.get(row.id) ?? 0,
        liked.has(row.id),
      ),
    );
  },

  addStreetNoteComment(this: TownDatabase, input: {
    noteId: string;
    parentId: number | null;
    authorKind: NoteAuthorKind;
    authorId: string;
    authorName: string;
    content: string;
  }): StreetNoteComment {
    const createdAt = Date.now();
    const info = this
      .stmt(
        `INSERT INTO street_note_comments
          (note_id, parent_id, author_kind, author_id, author_name, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.noteId,
        input.parentId,
        input.authorKind,
        input.authorId,
        input.authorName,
        input.content,
        createdAt,
      );
    return { id: Number(info.lastInsertRowid), ...input, createdAt };
  },

  deleteStreetNoteComment(this: TownDatabase, commentId: number, accountId: string): boolean {
    const info = this
      .stmt('DELETE FROM street_note_comments WHERE id = ? AND author_kind = ? AND author_id = ?')
      .run(commentId, 'player', accountId);
    return Number(info.changes) > 0;
  },

  countStreetNoteComments(this: TownDatabase, noteId: string, authorKind?: NoteAuthorKind): number {
    const row = authorKind
      ? (this
          .stmt(
            'SELECT COUNT(*) AS cnt FROM street_note_comments WHERE note_id = ? AND author_kind = ?',
          )
          .get(noteId, authorKind) as { cnt: number })
      : (this
          .stmt('SELECT COUNT(*) AS cnt FROM street_note_comments WHERE note_id = ?')
          .get(noteId) as { cnt: number });
    return Number(row?.cnt ?? 0);
  },

  toggleStreetNoteLike(this: TownDatabase, noteId: string, accountId: string): { liked: boolean; likeCount: number } {
    const exists = this
      .stmt('SELECT 1 FROM street_note_likes WHERE note_id = ? AND account_id = ?')
      .get(noteId, accountId);
    if (exists) {
      this
        .stmt('DELETE FROM street_note_likes WHERE note_id = ? AND account_id = ?')
        .run(noteId, accountId);
    } else {
      this
        .stmt('INSERT INTO street_note_likes (note_id, account_id, created_at) VALUES (?, ?, ?)')
        .run(noteId, accountId, Date.now());
    }
    const row = this
      .stmt('SELECT COUNT(*) AS cnt FROM street_note_likes WHERE note_id = ?')
      .get(noteId) as { cnt: number };
    return { liked: !exists, likeCount: Number(row?.cnt ?? 0) };
  },

  countStreetNotesSince(this: TownDatabase, since: number): number {
    const row = this
      .stmt('SELECT COUNT(*) AS cnt FROM street_notes WHERE created_at > ?')
      .get(since) as { cnt: number };
    return Number(row?.cnt ?? 0);
  },

  countStreetNotesByAuthorOnDay(this: TownDatabase, authorId: string, townDay: number): number {
    const row = this
      .stmt('SELECT COUNT(*) AS cnt FROM street_notes WHERE author_id = ? AND town_day = ?')
      .get(authorId, townDay) as { cnt: number };
    return Number(row?.cnt ?? 0);
  },

  countStreetNotesOnDay(this: TownDatabase, townDay: number): number {
    const row = this
      .stmt('SELECT COUNT(*) AS cnt FROM street_notes WHERE town_day = ?')
      .get(townDay) as { cnt: number };
    return Number(row?.cnt ?? 0);
  },
};
