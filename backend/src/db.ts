import fsSync from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { DEFAULT_RESIDENTS, hasResidentPhone } from '@aitown/shared';
import { loadOrCreateAuthSecret, type StoredLlmConfig, type StoredCinemaConfig } from './db/helpers.js';
import { applyMixins } from './mixins.js';
import { accountsMethods } from './db/accounts.js';
import { phoneMethods } from './db/phone.js';
import { streetNotesMethods } from './db/streetNotes.js';
import { deliveryMethods } from './db/delivery.js';
import { arcadeCinemaMethods } from './db/arcadeCinema.js';
export { type StoredCinemaConfig } from './db/helpers.js';

type TownDatabaseModules = typeof accountsMethods &
  typeof phoneMethods &
  typeof streetNotesMethods &
  typeof deliveryMethods &
  typeof arcadeCinemaMethods;

// Domain methods live in ./db/*.ts and are installed on the prototype below.
export interface TownDatabase extends TownDatabaseModules {}

export class TownDatabase {
  db: DatabaseSync;
  readonly stmtCache = new Map<string, StatementSync>();

  /** Prepare once and reuse: node:sqlite recompiles SQL on every prepare() call. */
  stmt(sql: string): StatementSync {
    let cached = this.stmtCache.get(sql);
    if (!cached) {
      cached = this.db.prepare(sql);
      this.stmtCache.set(sql, cached);
    }
    return cached;
  }
  authSecret: string;

  constructor(dataDir: string, options?: { authSecret?: string }) {
    fsSync.mkdirSync(dataDir, { recursive: true });
    this.authSecret = loadOrCreateAuthSecret(dataDir, options?.authSecret);
    this.db = new DatabaseSync(path.join(dataDir, 'town.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        display_name TEXT NOT NULL,
        gender TEXT NOT NULL DEFAULT 'male',
        outfit_color TEXT NOT NULL DEFAULT 'olive',
        last_x REAL NOT NULL DEFAULT 1998,
        last_y REAL NOT NULL DEFAULT 1649,
        last_floor INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        channel TEXT NOT NULL,
        target_id TEXT,
        target_name TEXT,
        floor INTEGER NOT NULL,
        x REAL NOT NULL,
        y REAL NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_channel_time ON chat_messages(channel, id DESC);
      CREATE TABLE IF NOT EXISTS town_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS phone_threads (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        owner_account_id TEXT,
        member_ids TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_phone_threads_owner ON phone_threads(owner_account_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS phone_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id TEXT NOT NULL,
        sender_kind TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        content TEXT NOT NULL,
        landmark_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_phone_messages_thread ON phone_messages(thread_id, id DESC);
      CREATE TABLE IF NOT EXISTS phone_thread_players (
        thread_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        joined_at INTEGER NOT NULL,
        PRIMARY KEY (thread_id, account_id)
      );
      CREATE INDEX IF NOT EXISTS idx_phone_thread_players_acc
        ON phone_thread_players(account_id, thread_id);
      CREATE TABLE IF NOT EXISTS phone_thread_reads (
        account_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        last_read_message_id INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (account_id, thread_id)
      );
      CREATE TABLE IF NOT EXISTS player_follows (
        follower_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (follower_id, target_id)
      );
      CREATE INDEX IF NOT EXISTS idx_player_follows_target
        ON player_follows(target_id, follower_id);
      CREATE TABLE IF NOT EXISTS street_feed (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        content TEXT NOT NULL,
        landmark_id TEXT,
        landmark_name TEXT,
        resident_ids TEXT NOT NULL,
        clock_text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_street_feed_time ON street_feed(created_at DESC);
      CREATE TABLE IF NOT EXISTS street_notes (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        tags TEXT NOT NULL,
        landmark_id TEXT,
        landmark_name TEXT,
        clock_text TEXT NOT NULL,
        town_day INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_street_notes_time ON street_notes(created_at DESC);
      CREATE TABLE IF NOT EXISTS street_note_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id TEXT NOT NULL,
        parent_id INTEGER,
        author_kind TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_street_note_comments_note
        ON street_note_comments(note_id, id ASC);
      CREATE TABLE IF NOT EXISTS street_note_likes (
        note_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (note_id, account_id)
      );
      CREATE TABLE IF NOT EXISTS delivery_orders (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL,
        item_name TEXT NOT NULL,
        price_yuan INTEGER NOT NULL,
        merchant_name TEXT NOT NULL,
        ordered_by_kind TEXT NOT NULL,
        ordered_by_id TEXT NOT NULL,
        ordered_by_name TEXT NOT NULL,
        recipient_kind TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        recipient_name TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        acknowledged INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        delivered_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_delivery_orders_status ON delivery_orders(status, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_delivery_orders_recipient ON delivery_orders(recipient_kind, recipient_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS arcade_scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id TEXT NOT NULL,
        mode_key TEXT NOT NULL,
        account_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        score INTEGER NOT NULL,
        metric_label TEXT NOT NULL,
        earned_cash INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_arcade_scores_board ON arcade_scores(game_id, mode_key, score DESC, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_arcade_scores_player ON arcade_scores(account_id, game_id, mode_key, score DESC);
      CREATE TABLE IF NOT EXISTS arcade_ghosts (
        game_id TEXT NOT NULL,
        mode_key TEXT NOT NULL,
        account_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        preset_id TEXT NOT NULL DEFAULT 'crimson',
        score INTEGER NOT NULL,
        finish_time_ms INTEGER NOT NULL,
        samples_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (game_id, mode_key, account_id)
      );
      CREATE INDEX IF NOT EXISTS idx_arcade_ghosts_top ON arcade_ghosts(game_id, mode_key, score DESC, updated_at ASC);
      CREATE TABLE IF NOT EXISTS cinema_media (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        year TEXT NOT NULL DEFAULT '',
        score REAL,
        genres TEXT NOT NULL DEFAULT '',
        overview TEXT NOT NULL DEFAULT '',
        poster_file TEXT NOT NULL DEFAULT '',
        folder_path TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cinema_episodes (
        id TEXT PRIMARY KEY,
        media_id TEXT NOT NULL,
        season INTEGER NOT NULL DEFAULT 1,
        episode INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL,
        file_name TEXT NOT NULL,
        openlist_path TEXT NOT NULL,
        subtitle_path TEXT NOT NULL DEFAULT '',
        size_bytes INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_cinema_episodes_media ON cinema_episodes(media_id, season ASC, episode ASC);
    `);
    this.ensureAccountGenderColumn();
    this.ensureAccountPocketCashColumn();
    this.ensureChatTargetColumns();
    this.backfillOwnedPhoneThreadPlayers();
    this.ensurePublicGroup();
  }

  ensureAccountGenderColumn(): void {
    const cols = this.stmt('PRAGMA table_info(accounts)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'gender')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN gender TEXT NOT NULL DEFAULT 'male'`);
    }
    this.db.exec(`UPDATE accounts SET gender = 'male' WHERE gender IS NULL OR gender NOT IN ('male', 'female')`);
  }

  ensureAccountPocketCashColumn(): void {
    const cols = this.stmt('PRAGMA table_info(accounts)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'pocket_cash')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN pocket_cash INTEGER NOT NULL DEFAULT 0`);
    }
  }

  backfillOwnedPhoneThreadPlayers(): void {
    this.db.exec(`
      INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
      SELECT id, owner_account_id, 0
      FROM phone_threads
      WHERE kind IN ('dm', 'custom_group') AND owner_account_id IS NOT NULL
    `);
  }

  ensureChatTargetColumns(): void {
    const cols = this.stmt('PRAGMA table_info(chat_messages)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('target_id')) {
      this.db.exec('ALTER TABLE chat_messages ADD COLUMN target_id TEXT');
    }
    if (!names.has('target_name')) {
      this.db.exec('ALTER TABLE chat_messages ADD COLUMN target_name TEXT');
    }
  }

  loadLlmConfig(): StoredLlmConfig | null {
    const parsed = this.loadJsonMeta<Partial<StoredLlmConfig>>('llm_config');
    if (!parsed) return null;
    return {
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model: typeof parsed.model === 'string' ? parsed.model : '',
      chatBaseUrl: typeof parsed.chatBaseUrl === 'string' ? parsed.chatBaseUrl : '',
      chatApiKey: typeof parsed.chatApiKey === 'string' ? parsed.chatApiKey : '',
      chatModel: typeof parsed.chatModel === 'string' ? parsed.chatModel : '',
    };
  }

  saveLlmConfig(cfg: StoredLlmConfig): void {
    this.saveJsonMeta('llm_config', cfg);
  }

  loadCinemaConfig(): StoredCinemaConfig | null {
    const parsed = this.loadJsonMeta<Partial<StoredCinemaConfig>>('cinema_openlist_config');
    if (!parsed) return null;
    return {
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password: typeof parsed.password === 'string' ? parsed.password : '',
      token: typeof parsed.token === 'string' ? parsed.token : '',
      moviePaths: typeof parsed.moviePaths === 'string' ? parsed.moviePaths : '',
      tvPaths: typeof parsed.tvPaths === 'string' ? parsed.tvPaths : '',
      musicPaths: typeof parsed.musicPaths === 'string' ? parsed.musicPaths : '',
    };
  }

  saveCinemaConfig(cfg: StoredCinemaConfig): void {
    this.saveJsonMeta('cinema_openlist_config', cfg);
  }

  loadJsonMeta<T>(key: string): T | null {
    const row = this
      .stmt('SELECT value FROM town_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  saveJsonMeta(key: string, value: unknown): void {
    this
      .stmt(
        `INSERT INTO town_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, JSON.stringify(value));
  }

  // === Town Phone (Threads, Messages) & Public Street Feed ===

  static sanitizePhoneResidentIds(ids: string[]): string[] {
    const valid = new Set(
      DEFAULT_RESIDENTS.filter((r) => hasResidentPhone(r)).map((r) => r.id),
    );
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ids) {
      if (valid.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }

  static sanitizePhonePlayerIds(
    self: TownDatabase,
    ids: string[],
    ownerId: string,
  ): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ids) {
      if (id === ownerId || seen.has(id)) continue;
      if (!self.getAccountById(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  // === Street Notes (街坊笔记) ===

  close(): void {
    this.db.close();
  }
}

applyMixins(TownDatabase, [
  accountsMethods,
  phoneMethods,
  streetNotesMethods,
  deliveryMethods,
  arcadeCinemaMethods,
]);
