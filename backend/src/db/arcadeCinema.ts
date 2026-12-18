/** TownDatabase — arcade scores/leaderboards and cinema catalog. */
import type { TownDatabase } from '../db.js';
import {
  HONOR_BOARD_SLOTS,
  type ArcadeGameId,
  type ArcadeLeaderboardEntry,
  type CinemaEpisodeItem,
  type CinemaMediaItem,
  type CinemaMediaKind,
  type HonorChampionSlot,
  type HonorPersonalBestEntry,
  type HonorSlotId,
  type KartGhostReplayData,
  type KartGhostSampleTuple,
  type KartModeKey,
  type KartPresetIdShared,
} from '@aitown/shared';

interface GhostRow {
  mode_key: string;
  account_id: string;
  display_name: string;
  preset_id: string;
  finish_time_ms: number;
  samples_json: string;
  updated_at: number;
}

function parseGhostRow(row: GhostRow | undefined): KartGhostReplayData | null {
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.samples_json);
    if (!Array.isArray(parsed) || parsed.length < 2) return null;
    const presetId: KartPresetIdShared =
      row.preset_id === 'bamboo' || row.preset_id === 'thunder' ? row.preset_id : 'crimson';
    const modeKey: KartModeKey = row.mode_key === 'coaster_1lap' ? 'coaster_1lap' : 'pinwheel_1lap';
    return {
      modeKey,
      accountId: row.account_id,
      displayName: row.display_name,
      presetId,
      finishTimeMs: row.finish_time_ms,
      updatedAt: row.updated_at,
      samples: parsed as KartGhostSampleTuple[],
    };
  } catch {
    return null;
  }
}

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

  getHonorSlotTop(
    this: TownDatabase,
    gameId: ArcadeGameId,
    modeKeys: readonly string[],
    minScore: number,
    limit = 3,
  ): ArcadeLeaderboardEntry[] {
    if (modeKeys.length === 0) return [];
    const ph = modeKeys.map(() => '?').join(', ');
    const rows = this
      .stmt(
        `SELECT s.account_id, s.display_name, s.score, s.metric_label, s.earned_cash, s.created_at
         FROM arcade_scores s
         INNER JOIN (
           SELECT account_id, MAX(score) AS max_score
           FROM arcade_scores
           WHERE game_id = ? AND mode_key IN (${ph}) AND score >= ?
           GROUP BY account_id
         ) best
           ON s.account_id = best.account_id AND s.score = best.max_score
         WHERE s.game_id = ? AND s.mode_key IN (${ph}) AND s.score >= ?
         GROUP BY s.account_id
         ORDER BY s.score DESC, s.created_at ASC
         LIMIT ?`,
      )
      .all(
        gameId,
        ...modeKeys,
        minScore,
        gameId,
        ...modeKeys,
        minScore,
        Math.max(1, Math.min(10, limit)),
      ) as Array<{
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

  getHonorBoardSlots(this: TownDatabase): HonorChampionSlot[] {
    return HONOR_BOARD_SLOTS.map((slot) => {
      const top3 = this.getHonorSlotTop(slot.gameId, slot.modeKeys, slot.minRecordScore, 3);
      return {
        slotId: slot.id,
        champion: top3[0] ?? null,
        top3,
      };
    });
  },

  getHonorPersonalBests(
    this: TownDatabase,
    accountId: string,
  ): Partial<Record<HonorSlotId, HonorPersonalBestEntry>> {
    const out: Partial<Record<HonorSlotId, HonorPersonalBestEntry>> = {};
    for (const slot of HONOR_BOARD_SLOTS) {
      const ph = slot.modeKeys.map(() => '?').join(', ');
      const row = this
        .stmt(
          `SELECT score, metric_label
           FROM arcade_scores
           WHERE account_id = ? AND game_id = ? AND mode_key IN (${ph})
           ORDER BY score DESC, created_at ASC
           LIMIT 1`,
        )
        .get(accountId, slot.gameId, ...slot.modeKeys) as
        | { score: number; metric_label: string }
        | undefined;
      if (row) {
        out[slot.id] = { score: row.score, metricLabel: row.metric_label };
      }
    }
    return out;
  },

  upsertArcadeGhostIfBest(
    this: TownDatabase,
    input: {
      gameId: ArcadeGameId;
      modeKey: KartModeKey;
      accountId: string;
      displayName: string;
      presetId: KartPresetIdShared;
      score: number;
      finishTimeMs: number;
      samples: KartGhostSampleTuple[];
    },
  ): boolean {
    const existing = this
      .stmt(
        `SELECT score FROM arcade_ghosts
         WHERE game_id = ? AND mode_key = ? AND account_id = ?`,
      )
      .get(input.gameId, input.modeKey, input.accountId) as { score: number } | undefined;
    const cleanScore = Math.max(0, Math.floor(input.score));
    if (existing && cleanScore <= existing.score) {
      return false;
    }
    this
      .stmt(
        `INSERT INTO arcade_ghosts
          (game_id, mode_key, account_id, display_name, preset_id, score, finish_time_ms, samples_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(game_id, mode_key, account_id) DO UPDATE SET
          display_name = excluded.display_name,
          preset_id = excluded.preset_id,
          score = excluded.score,
          finish_time_ms = excluded.finish_time_ms,
          samples_json = excluded.samples_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.gameId,
        input.modeKey,
        input.accountId,
        input.displayName.slice(0, 32),
        input.presetId,
        cleanScore,
        Math.max(1000, Math.round(input.finishTimeMs)),
        JSON.stringify(input.samples),
        Date.now(),
      );
    return true;
  },

  getArcadeGhosts(
    this: TownDatabase,
    accountId: string,
    gameId: ArcadeGameId,
    modeKey: KartModeKey,
  ): { personalBest: KartGhostReplayData | null; worldRecord: KartGhostReplayData | null } {
    const personalRow = this
      .stmt(
        `SELECT mode_key, account_id, display_name, preset_id, finish_time_ms, samples_json, updated_at
         FROM arcade_ghosts
         WHERE game_id = ? AND mode_key = ? AND account_id = ?`,
      )
      .get(gameId, modeKey, accountId) as GhostRow | undefined;
    const worldRow = this
      .stmt(
        `SELECT mode_key, account_id, display_name, preset_id, finish_time_ms, samples_json, updated_at
         FROM arcade_ghosts
         WHERE game_id = ? AND mode_key = ?
         ORDER BY score DESC, updated_at ASC
         LIMIT 1`,
      )
      .get(gameId, modeKey) as GhostRow | undefined;
    return {
      personalBest: parseGhostRow(personalRow),
      worldRecord: parseGhostRow(worldRow),
    };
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
