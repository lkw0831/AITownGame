/** TownDatabase — arcade scores/leaderboards and cinema catalog. */
import type { TownDatabase } from '../db.js';
import type {
  ArcadeGameId,
  ArcadeLeaderboardEntry,
  CinemaEpisodeItem,
  CinemaMediaItem,
  CinemaMediaKind,
} from '@aitown/shared';

export const arcadeCinemaMethods = {
  recordArcadeScore(this: TownDatabase, input: {
    gameId: ArcadeGameId;
    modeKey: string;
    accountId: string;
    displayName: string;
    score: number;
    metricLabel: string;
    earnedCash: number;
  }): void {
    this
      .stmt(
        `INSERT INTO arcade_scores
          (game_id, mode_key, account_id, display_name, score, metric_label, earned_cash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.gameId,
        input.modeKey,
        input.accountId,
        input.displayName,
        Math.max(0, Math.floor(input.score)),
        input.metricLabel.slice(0, 48),
        Math.max(0, Math.floor(input.earnedCash)),
        Date.now(),
      );
  },

  getArcadePersonalBest(this: TownDatabase, accountId: string, gameId: ArcadeGameId, modeKey: string): number {
    const row = this
      .stmt(
        `SELECT MAX(score) AS best FROM arcade_scores
         WHERE account_id = ? AND game_id = ? AND mode_key = ?`,
      )
      .get(accountId, gameId, modeKey) as { best?: number | null } | undefined;
    return Math.max(0, Math.floor(row?.best ?? 0));
  },

  getArcadeLeaderboard(this: TownDatabase, gameId: ArcadeGameId, modeKey: string, limit = 10): ArcadeLeaderboardEntry[] {
    // Best score per player (SQLite keeps the highest score row per account_id)
    const rows = this
      .stmt(
        `SELECT s.account_id, s.display_name, s.score, s.metric_label, s.earned_cash, s.created_at
         FROM arcade_scores s
         INNER JOIN (
           SELECT account_id, MAX(score) AS max_score
           FROM arcade_scores
           WHERE game_id = ? AND mode_key = ?
           GROUP BY account_id
         ) best
           ON s.account_id = best.account_id AND s.score = best.max_score
         WHERE s.game_id = ? AND s.mode_key = ?
         GROUP BY s.account_id
         ORDER BY s.score DESC, s.created_at ASC
         LIMIT ?`,
      )
      .all(gameId, modeKey, gameId, modeKey, Math.max(1, Math.min(20, limit))) as Array<{
      account_id: string;
      display_name: string;
      score: number;
      metric_label: string;
      earned_cash: number;
      created_at: number;
    }>;
    return rows.map((r, idx) => ({
      rank: idx + 1,
      accountId: r.account_id,
      displayName: r.display_name,
      score: r.score,
      metricLabel: r.metric_label,
      earnedCash: r.earned_cash,
      createdAt: r.created_at,
    }));
  },

  replaceCinemaCatalog(
    this: TownDatabase,
    items: Array<Omit<CinemaMediaItem, 'posterPath'> & { posterFile: string }>,
  ): void {
    this.db.exec('BEGIN');
    try {
      this.stmt('DELETE FROM cinema_episodes').run();
      this.stmt('DELETE FROM cinema_media').run();
      const insMedia = this.stmt(
        `INSERT INTO cinema_media
         (id, kind, title, year, score, genres, overview, poster_file, folder_path, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insEp = this.stmt(
        `INSERT INTO cinema_episodes
         (id, media_id, season, episode, title, file_name, openlist_path, subtitle_path, size_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of items) {
        insMedia.run(
          item.id,
          item.kind,
          item.title,
          item.year,
          item.score,
          item.genres,
          item.overview,
          item.posterFile,
          item.folderPath,
          item.updatedAt,
        );
        for (const ep of item.episodes) {
          insEp.run(
            ep.id,
            item.id,
            ep.season,
            ep.episode,
            ep.title,
            ep.fileName,
            ep.openlistPath,
            ep.subtitlePath,
            ep.sizeBytes,
          );
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  },

  listCinemaCatalog(this: TownDatabase): Array<CinemaMediaItem & { posterFile: string }> {
    const mediaRows = this
      .stmt(
        `SELECT id, kind, title, year, score, genres, overview, poster_file, folder_path, updated_at
         FROM cinema_media
         ORDER BY kind ASC, updated_at DESC, title ASC`,
      )
      .all() as Array<{
      id: string;
      kind: string;
      title: string;
      year: string;
      score: number | null;
      genres: string;
      overview: string;
      poster_file: string;
      folder_path: string;
      updated_at: number;
    }>;
    const epRows = this
      .stmt(
        `SELECT id, media_id, season, episode, title, file_name, openlist_path, subtitle_path, size_bytes
         FROM cinema_episodes
         ORDER BY season ASC, episode ASC, file_name ASC`,
      )
      .all() as Array<{
      id: string;
      media_id: string;
      season: number;
      episode: number;
      title: string;
      file_name: string;
      openlist_path: string;
      subtitle_path: string;
      size_bytes: number;
    }>;
    const epsByMedia = new Map<string, CinemaEpisodeItem[]>();
    for (const r of epRows) {
      const list = epsByMedia.get(r.media_id) ?? [];
      list.push({
        id: r.id,
        mediaId: r.media_id,
        season: r.season,
        episode: r.episode,
        title: r.title,
        fileName: r.file_name,
        openlistPath: r.openlist_path,
        subtitlePath: r.subtitle_path,
        sizeBytes: r.size_bytes,
      });
      epsByMedia.set(r.media_id, list);
    }
    return mediaRows.map((m) => ({
      id: m.id,
      kind: (m.kind === 'series' ? 'series' : 'movie') as CinemaMediaKind,
      title: m.title,
      year: m.year,
      score: m.score,
      genres: m.genres,
      overview: m.overview,
      posterFile: m.poster_file,
      posterPath: m.poster_file ? `/api/cinema/poster/${m.id}` : '',
      folderPath: m.folder_path,
      episodes: epsByMedia.get(m.id) ?? [],
      updatedAt: m.updated_at,
    }));
  },

  getCinemaEpisode(this: TownDatabase, id: string): CinemaEpisodeItem | null {
    const r = this
      .stmt(
        `SELECT id, media_id, season, episode, title, file_name, openlist_path, subtitle_path, size_bytes
         FROM cinema_episodes WHERE id = ?`,
      )
      .get(id) as
      | {
          id: string;
          media_id: string;
          season: number;
          episode: number;
          title: string;
          file_name: string;
          openlist_path: string;
          subtitle_path: string;
          size_bytes: number;
        }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      mediaId: r.media_id,
      season: r.season,
      episode: r.episode,
      title: r.title,
      fileName: r.file_name,
      openlistPath: r.openlist_path,
      subtitlePath: r.subtitle_path,
      sizeBytes: r.size_bytes,
    };
  },

  getCinemaPosterFile(this: TownDatabase, mediaId: string): string | null {
    const r = this
      .stmt('SELECT poster_file FROM cinema_media WHERE id = ?')
      .get(mediaId) as { poster_file?: string } | undefined;
    return r?.poster_file || null;
  },
};
