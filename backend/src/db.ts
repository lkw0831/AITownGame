import crypto from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_RESIDENTS,
  MAX_CUSTOM_GROUPS_PER_ACCOUNT,
  MAX_PHONE_MESSAGES_PER_THREAD,
  PUBLIC_GROUP_ID,
  PUBLIC_GROUP_NAME,
  dmThreadIdFor,
  hasResidentPhone,
  isValidGender,
  isValidOutfitColor,
  playerDmThreadIdFor,
  type AccountProfile,
  type ArcadeGameId,
  type ArcadeLeaderboardEntry,
  type ChatChannel,
  type ChatMessage,
  type CinemaEpisodeItem,
  type CinemaMediaItem,
  type CinemaMediaKind,
  type DeliveryItemId,
  type DeliveryOrder,
  type DeliveryOrderStatus,
  type DeliveryRecipientKind,
  type Gender,
  type OutfitColorId,
  type PhoneMessage,
  type PhonePlayerContact,
  type PhoneSenderKind,
  type PhoneThread,
  type PhoneThreadKind,
  type NoteAuthorKind,
  type StreetFeedCategory,
  type StreetFeedItem,
  type StreetNote,
  type StreetNoteComment,
} from '@aitown/shared';

interface AccountRow {
  id: string;
  username: string;
  password_hash: string;
  display_name: string;
  gender?: string;
  outfit_color: string;
  last_x: number;
  last_y: number;
  last_floor: number;
  pocket_cash?: number;
}

interface PhoneThreadRow {
  id: string;
  kind: string;
  title: string;
  owner_account_id: string | null;
  member_ids: string;
  created_at: number;
  updated_at: number;
}

interface PhoneMessageRow {
  id: number;
  thread_id: string;
  sender_kind: string;
  sender_id: string;
  sender_name: string;
  content: string;
  landmark_id: string | null;
  created_at: number;
}

function rowToPhoneMessage(row: PhoneMessageRow): PhoneMessage {
  return {
    id: row.id,
    threadId: row.thread_id,
    senderKind: row.sender_kind as PhoneSenderKind,
    senderId: row.sender_id,
    senderName: row.sender_name,
    content: row.content,
    landmarkId: row.landmark_id,
    createdAt: row.created_at,
  };
}

function rowToProfile(row: AccountRow): AccountProfile {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    gender: isValidGender(row.gender) ? row.gender : 'male',
    outfitColor: isValidOutfitColor(row.outfit_color) ? row.outfit_color : 'olive',
    lastX: row.last_x,
    lastY: row.last_y,
    lastFloor: row.last_floor,
    pocketCash: Math.max(0, Math.floor(row.pocket_cash ?? 0)),
  };
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function loadOrCreateAuthSecret(dataDir: string, envSecret?: string): string {
  if (envSecret && envSecret.length >= 16) return envSecret;
  fsSync.mkdirSync(dataDir, { recursive: true });
  const secretPath = path.join(dataDir, '.auth_secret');
  if (fsSync.existsSync(secretPath)) {
    const saved = fsSync.readFileSync(secretPath, 'utf8').trim();
    if (saved.length >= 32) return saved;
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  fsSync.writeFileSync(secretPath, fresh, { mode: 0o600 });
  return fresh;
}

export interface StoredLlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Optional dedicated dialogue LLM (chat tier); empty fields inherit from behavior LLM above. */
  chatBaseUrl?: string;
  chatApiKey?: string;
  chatModel?: string;
}

export interface StoredTtsConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  dialectPrompt: string;
  defaultVoice: string;
}

export interface StoredCinemaConfig {
  baseUrl: string;
  username: string;
  password: string;
  token: string;
  moviePaths: string;
  tvPaths: string;
}

export class TownDatabase {
  private db: DatabaseSync;
  private authSecret: string;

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

  private ensureAccountGenderColumn(): void {
    const cols = this.db.prepare('PRAGMA table_info(accounts)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'gender')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN gender TEXT NOT NULL DEFAULT 'male'`);
    }
    this.db.exec(`UPDATE accounts SET gender = 'male' WHERE gender IS NULL OR gender NOT IN ('male', 'female')`);
  }

  private ensureAccountPocketCashColumn(): void {
    const cols = this.db.prepare('PRAGMA table_info(accounts)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'pocket_cash')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN pocket_cash INTEGER NOT NULL DEFAULT 0`);
    }
  }

  private backfillOwnedPhoneThreadPlayers(): void {
    this.db.exec(`
      INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
      SELECT id, owner_account_id, 0
      FROM phone_threads
      WHERE kind IN ('dm', 'custom_group') AND owner_account_id IS NOT NULL
    `);
  }

  private ensureChatTargetColumns(): void {
    const cols = this.db.prepare('PRAGMA table_info(chat_messages)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('target_id')) {
      this.db.exec('ALTER TABLE chat_messages ADD COLUMN target_id TEXT');
    }
    if (!names.has('target_name')) {
      this.db.exec('ALTER TABLE chat_messages ADD COLUMN target_name TEXT');
    }
  }

  signToken(accountId: string): string {
    const payload = Buffer.from(
      JSON.stringify({ sub: accountId, iat: Date.now() }),
      'utf8',
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.authSecret)
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  verifyToken(token: string): string | null {
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = crypto
      .createHmac('sha256', this.authSecret)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sub?: unknown;
      };
      return typeof parsed.sub === 'string' && parsed.sub.length > 0 ? parsed.sub : null;
    } catch {
      return null;
    }
  }

  registerAccount(input: {
    username: string;
    password: string;
    displayName: string;
    gender: string;
    outfitColor?: string;
    spawnX: number;
    spawnY: number;
    spawnFloor: number;
  }): AccountProfile {
    const username = input.username.trim();
    const displayName = input.displayName.trim();
    if (!isValidGender(input.gender)) {
      throw new Error('请选择性别（男 / 女）');
    }
    const gender: Gender = input.gender;
    const outfitColor: OutfitColorId =
      input.outfitColor && isValidOutfitColor(input.outfitColor) ? input.outfitColor : 'olive';

    if (username.length < 2 || username.length > 24 || !/^[a-zA-Z0-9_\u4e00-\u9fa5-]+$/.test(username)) {
      throw new Error('用户名需为 2~24 位字母、数字、中文或下划线');
    }
    if (input.password.length < 4 || input.password.length > 64) {
      throw new Error('密码长度需为 4~64 位');
    }
    if (displayName.length < 1 || displayName.length > 16) {
      throw new Error('街坊花名需为 1~16 个字符');
    }

    const exists = this.db
      .prepare('SELECT id FROM accounts WHERE username = ?')
      .get(username) as { id: string } | undefined;
    if (exists) {
      throw new Error('该用户名已被占用，请换一个');
    }

    const id = `acc_${crypto.randomBytes(8).toString('hex')}`;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO accounts
          (id, username, password_hash, display_name, gender, outfit_color, last_x, last_y, last_floor, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        username,
        hashPassword(input.password),
        displayName,
        gender,
        outfitColor,
        input.spawnX,
        input.spawnY,
        input.spawnFloor,
        now,
        now,
      );

    return {
      id,
      username,
      displayName,
      gender,
      outfitColor,
      lastX: input.spawnX,
      lastY: input.spawnY,
      lastFloor: input.spawnFloor,
      pocketCash: 0,
    };
  }

  loginAccount(username: string, password: string): AccountProfile | null {
    const row = this.db
      .prepare('SELECT * FROM accounts WHERE username = ?')
      .get(username.trim()) as AccountRow | undefined;
    if (!row || !verifyPassword(password, row.password_hash)) return null;
    return rowToProfile(row);
  }

  getAccountById(id: string): AccountProfile | null {
    const row = this.db
      .prepare('SELECT * FROM accounts WHERE id = ?')
      .get(id) as AccountRow | undefined;
    return row ? rowToProfile(row) : null;
  }

  updateAccountProfile(
    id: string,
    patch: { displayName?: string; outfitColor?: string; gender?: string },
  ): AccountProfile | null {
    const current = this.getAccountById(id);
    if (!current) return null;
    const nextName =
      patch.displayName !== undefined ? patch.displayName.trim() : current.displayName;
    if (nextName.length < 1 || nextName.length > 16) {
      throw new Error('街坊花名需为 1~16 个字符');
    }
    const nextColor: OutfitColorId =
      patch.outfitColor && isValidOutfitColor(patch.outfitColor)
        ? patch.outfitColor
        : current.outfitColor;
    const nextGender: Gender =
      patch.gender !== undefined
        ? (() => {
            if (!isValidGender(patch.gender)) throw new Error('性别仅支持男或女');
            return patch.gender;
          })()
        : current.gender;
    this.db
      .prepare(
        'UPDATE accounts SET display_name = ?, gender = ?, outfit_color = ?, updated_at = ? WHERE id = ?',
      )
      .run(nextName, nextGender, nextColor, Date.now(), id);
    return { ...current, displayName: nextName, gender: nextGender, outfitColor: nextColor };
  }

  /** Internal helper for server-side matchmaking & romance gender checks (never exposed publicly). */
  listAccountsForRomance(): Array<{ id: string; displayName: string; gender: Gender }> {
    const rows = this.db
      .prepare('SELECT id, display_name, gender FROM accounts ORDER BY created_at ASC')
      .all() as Array<{ id: string; display_name: string; gender?: string }>;
    return rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      gender: isValidGender(r.gender) ? r.gender : 'male',
    }));
  }

  saveAccountPosition(id: string, x: number, y: number, floor: number): void {
    this.db
      .prepare('UPDATE accounts SET last_x = ?, last_y = ?, last_floor = ?, updated_at = ? WHERE id = ?')
      .run(Math.round(x), Math.round(y), floor, Date.now(), id);
  }

  insertChatMessage(input: {
    accountId: string;
    displayName: string;
    channel: ChatChannel;
    targetId?: string | null;
    targetName?: string | null;
    floor: number;
    x: number;
    y: number;
    content: string;
  }): ChatMessage {
    const createdAt = Date.now();
    const targetId = input.targetId ?? null;
    const targetName = input.targetName ?? null;
    const res = this.db
      .prepare(
        `INSERT INTO chat_messages
          (account_id, display_name, channel, target_id, target_name, floor, x, y, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.accountId,
        input.displayName,
        input.channel,
        targetId,
        targetName,
        input.floor,
        Math.round(input.x),
        Math.round(input.y),
        input.content,
        createdAt,
      );
    return {
      id: Number(res.lastInsertRowid),
      accountId: input.accountId,
      displayName: input.displayName,
      channel: input.channel,
      targetId,
      targetName,
      floor: input.floor,
      x: Math.round(input.x),
      y: Math.round(input.y),
      content: input.content,
      createdAt,
    };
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

  loadTtsConfig(): StoredTtsConfig | null {
    const parsed = this.loadJsonMeta<Partial<StoredTtsConfig>>('tts_config');
    if (!parsed) return null;
    return {
      enabled: Boolean(parsed.enabled),
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model: typeof parsed.model === 'string' ? parsed.model : '',
      dialectPrompt: typeof parsed.dialectPrompt === 'string' ? parsed.dialectPrompt : '',
      defaultVoice: typeof parsed.defaultVoice === 'string' ? parsed.defaultVoice : '',
    };
  }

  saveTtsConfig(cfg: StoredTtsConfig): void {
    this.saveJsonMeta('tts_config', cfg);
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
    };
  }

  saveCinemaConfig(cfg: StoredCinemaConfig): void {
    this.saveJsonMeta('cinema_openlist_config', cfg);
  }

  loadJsonMeta<T>(key: string): T | null {
    const row = this.db
      .prepare('SELECT value FROM town_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  saveJsonMeta(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO town_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, JSON.stringify(value));
  }

  // === Town Phone (Threads, Messages) & Public Street Feed ===

  private static sanitizePhoneResidentIds(ids: string[]): string[] {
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

  private getPlayerContact(accountId: string): PhonePlayerContact | null {
    const row = this.db
      .prepare('SELECT id, display_name, outfit_color FROM accounts WHERE id = ?')
      .get(accountId) as { id: string; display_name: string; outfit_color: string } | undefined;
    if (!row) return null;
    return {
      accountId: row.id,
      displayName: row.display_name,
      outfitColor: isValidOutfitColor(row.outfit_color) ? row.outfit_color : 'olive',
    };
  }

  /** All registered real players (display name + outfit color only, never online state or coordinates). */
  listRegisteredPhoneContacts(excludeAccountId?: string): PhonePlayerContact[] {
    const rows = this.db
      .prepare('SELECT id, display_name, outfit_color FROM accounts ORDER BY display_name ASC')
      .all() as Array<{ id: string; display_name: string; outfit_color: string }>;
    const out: PhonePlayerContact[] = [];
    for (const row of rows) {
      if (excludeAccountId && row.id === excludeAccountId) continue;
      out.push({
        accountId: row.id,
        displayName: row.display_name,
        outfitColor: isValidOutfitColor(row.outfit_color) ? row.outfit_color : 'olive',
      });
    }
    return out;
  }

  getThreadPlayerAccountIds(threadId: string): string[] {
    const rows = this.db
      .prepare(
        'SELECT account_id FROM phone_thread_players WHERE thread_id = ? ORDER BY joined_at ASC',
      )
      .all(threadId) as Array<{ account_id: string }>;
    return rows.map((r) => r.account_id);
  }

  private getThreadJoinedAt(threadId: string, accountId: string): number | null {
    const row = this.db
      .prepare('SELECT joined_at FROM phone_thread_players WHERE thread_id = ? AND account_id = ?')
      .get(threadId, accountId) as { joined_at: number } | undefined;
    return row ? row.joined_at : null;
  }

  private mapPhoneThreadRow(row: PhoneThreadRow, viewerAccountId: string | null): PhoneThread {
    let memberIds: string[] = [];
    try {
      const parsed = JSON.parse(row.member_ids);
      if (Array.isArray(parsed)) memberIds = parsed.filter((v): v is string => typeof v === 'string');
    } catch {
      memberIds = [];
    }
    const playerMemberIds = this.getThreadPlayerAccountIds(row.id);
    const playerMembers = playerMemberIds
      .map((id) => this.getPlayerContact(id))
      .filter((c): c is PhonePlayerContact => Boolean(c));
    const joinedAt = viewerAccountId ? this.getThreadJoinedAt(row.id, viewerAccountId) : null;
    const since = joinedAt ?? 0;
    const last = this.db
      .prepare(
        `SELECT sender_name, content, created_at FROM phone_messages
         WHERE thread_id = ? AND created_at >= ? ORDER BY id DESC LIMIT 1`,
      )
      .get(row.id, since) as { sender_name: string; content: string; created_at: number } | undefined;

    let title = row.title;
    if (row.kind === 'player_dm' && viewerAccountId) {
      const other = playerMembers.find((c) => c.accountId !== viewerAccountId);
      title = other?.displayName ?? row.title;
    }

    let unreadCount: number | undefined;
    if (viewerAccountId) {
      const readRow = this.db
        .prepare(
          'SELECT last_read_message_id FROM phone_thread_reads WHERE account_id = ? AND thread_id = ?',
        )
        .get(viewerAccountId, row.id) as { last_read_message_id: number } | undefined;
      const lastRead = readRow?.last_read_message_id ?? 0;
      const cnt = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM phone_messages
           WHERE thread_id = ? AND id > ? AND sender_id != ? AND created_at >= ?`,
        )
        .get(row.id, lastRead, viewerAccountId, since) as { cnt: number };
      unreadCount = cnt.cnt;
    }

    return {
      id: row.id,
      kind: row.kind as PhoneThreadKind,
      title,
      ownerAccountId: row.owner_account_id,
      memberIds,
      playerMemberIds,
      playerMembers,
      unreadCount,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastMessagePreview: last ? `${last.sender_name}: ${last.content.slice(0, 40)}` : undefined,
      lastMessageAt: last?.created_at ?? row.updated_at,
    };
  }

  ensurePublicGroup(): PhoneThread {
    const allPhoneIds = DEFAULT_RESIDENTS.filter((r) => hasResidentPhone(r)).map((r) => r.id);
    const existing = this.db
      .prepare('SELECT * FROM phone_threads WHERE id = ?')
      .get(PUBLIC_GROUP_ID) as PhoneThreadRow | undefined;
    if (existing) {
      let currentIds: string[] = [];
      try {
        const parsed = JSON.parse(existing.member_ids);
        if (Array.isArray(parsed)) currentIds = parsed.filter((v): v is string => typeof v === 'string');
      } catch {
        currentIds = [];
      }
      if (allPhoneIds.some((id) => !currentIds.includes(id))) {
        const merged = Array.from(new Set([...currentIds, ...allPhoneIds]));
        const nextJson = JSON.stringify(merged);
        this.db
          .prepare('UPDATE phone_threads SET member_ids = ? WHERE id = ?')
          .run(nextJson, PUBLIC_GROUP_ID);
        return this.mapPhoneThreadRow({ ...existing, member_ids: nextJson }, null);
      }
      return this.mapPhoneThreadRow(existing, null);
    }
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO phone_threads (id, kind, title, owner_account_id, member_ids, created_at, updated_at)
         VALUES (?, 'public_group', ?, NULL, ?, ?, ?)`,
      )
      .run(PUBLIC_GROUP_ID, PUBLIC_GROUP_NAME, JSON.stringify(allPhoneIds), now, now);
    // Seed a warm welcome note in the official group so players immediately feel the vibe
    this.savePhoneMessage({
      threadId: PUBLIC_GROUP_ID,
      senderKind: 'resident',
      senderId: 'res_wang_laoban',
      senderName: '王老板',
      content: '各位街坊进群咯！街面上有啥新鲜事、摆龙门阵、约茶局都在群里吼一声哈！',
      landmarkId: 'lm_teahouse_mj1',
    });
    return this.ensurePublicGroup();
  }

  listPhoneThreadsForAccount(accountId: string): PhoneThread[] {
    this.ensurePublicGroup();
    const rows = this.db
      .prepare(
        `SELECT * FROM phone_threads
         WHERE kind = 'public_group' OR owner_account_id = ?
            OR id IN (SELECT thread_id FROM phone_thread_players WHERE account_id = ?)
         ORDER BY CASE WHEN kind = 'public_group' THEN 0 ELSE 1 END, updated_at DESC`,
      )
      .all(accountId, accountId) as unknown as PhoneThreadRow[];
    return rows.map((r) => this.mapPhoneThreadRow(r, accountId));
  }

  getPhoneThreadForAccount(accountId: string, threadId: string): PhoneThread | null {
    const row = this.db
      .prepare(
        `SELECT * FROM phone_threads
         WHERE id = ? AND (
           kind = 'public_group'
           OR owner_account_id = ?
           OR id IN (SELECT thread_id FROM phone_thread_players WHERE account_id = ?)
         )`,
      )
      .get(threadId, accountId, accountId) as PhoneThreadRow | undefined;
    return row ? this.mapPhoneThreadRow(row, accountId) : null;
  }

  ensureDmThread(accountId: string, residentId: string): PhoneThread {
    const resident = DEFAULT_RESIDENTS.find((r) => r.id === residentId);
    if (!resident) throw new Error('没找到这位街坊');
    if (!hasResidentPhone(resident)) {
      throw new Error(`${resident.nickname}没有手机，去街上或找张嬢嬢联系吧`);
    }
    const id = dmThreadIdFor(accountId, residentId);
    const now = Date.now();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO phone_threads (id, kind, title, owner_account_id, member_ids, created_at, updated_at)
         VALUES (?, 'dm', ?, ?, ?, ?, ?)`,
      )
      .run(id, resident.nickname, accountId, JSON.stringify([residentId]), now, now);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
         VALUES (?, ?, 0)`,
      )
      .run(id, accountId);
    return this.getPhoneThreadForAccount(accountId, id)!;
  }

  /** Canonical shared 1v1 thread between two real players (never touches NPC / LLM routing). */
  ensurePlayerDmThread(accountId: string, targetAccountId: string): PhoneThread {
    if (accountId === targetAccountId) throw new Error('不能和自己私聊');
    const target = this.getAccountById(targetAccountId);
    if (!target) throw new Error('没找到这位镇上居民');
    const id = playerDmThreadIdFor(accountId, targetAccountId);
    const existing = this.getPhoneThreadForAccount(accountId, id);
    if (existing) return existing;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO phone_threads (id, kind, title, owner_account_id, member_ids, created_at, updated_at)
         VALUES (?, 'player_dm', ?, NULL, '[]', ?, ?)`,
      )
      .run(id, target.displayName, now, now);
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
       VALUES (?, ?, ?)`,
    );
    insert.run(id, accountId, now);
    insert.run(id, targetAccountId, now);
    return this.getPhoneThreadForAccount(accountId, id)!;
  }

  createCustomGroup(
    ownerId: string,
    rawTitle: string,
    rawResidentIds: string[],
    rawPlayerIds: string[] = [],
  ): PhoneThread {
    const countRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM phone_threads
         WHERE kind = 'custom_group' AND owner_account_id = ?`,
      )
      .get(ownerId) as { cnt: number };
    if (countRow.cnt >= MAX_CUSTOM_GROUPS_PER_ACCOUNT) {
      throw new Error(`每人最多创建 ${MAX_CUSTOM_GROUPS_PER_ACCOUNT} 个自建群，可以先解散不用的群`);
    }

    const memberIds = TownDatabase.sanitizePhoneResidentIds(rawResidentIds);
    const playerIds = TownDatabase.sanitizePhonePlayerIds(this, rawPlayerIds, ownerId);
    if (memberIds.length + playerIds.length < 1) {
      throw new Error('除自己外，请至少邀请 1 位有手机的街坊或镇上居民进群');
    }

    const playerNames = playerIds.map((id) => this.getPlayerContact(id)?.displayName ?? id);
    const defaultTitle = [
      ...memberIds.map((id) => DEFAULT_RESIDENTS.find((r) => r.id === id)?.nickname ?? id),
      ...playerNames,
    ]
      .slice(0, 3)
      .join('、');
    const title = (rawTitle.trim() || defaultTitle).slice(0, 24);
    const id = `grp_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO phone_threads (id, kind, title, owner_account_id, member_ids, created_at, updated_at)
         VALUES (?, 'custom_group', ?, ?, ?, ?, ?)`,
      )
      .run(id, title, ownerId, JSON.stringify(memberIds), now, now);

    const insertPlayer = this.db.prepare(
      `INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
       VALUES (?, ?, ?)`,
    );
    insertPlayer.run(id, ownerId, now);
    for (const pid of playerIds) insertPlayer.run(id, pid, now);

    const names = memberIds
      .map((mid) => DEFAULT_RESIDENTS.find((r) => r.id === mid)?.nickname ?? mid)
      .concat(playerNames)
      .join('、');
    this.savePhoneMessage({
      threadId: id,
      senderKind: 'system',
      senderId: 'system',
      senderName: '系统',
      content: `你邀请了 ${names} 加入群聊`,
    });

    return this.getPhoneThreadForAccount(ownerId, id)!;
  }

  private static sanitizePhonePlayerIds(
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

  updateCustomGroup(
    ownerId: string,
    threadId: string,
    patch: { title?: string; memberIds?: string[]; playerMemberIds?: string[] },
  ): { thread: PhoneThread; addedPlayerIds: string[]; removedPlayerIds: string[] } {
    const existing = this.getPhoneThreadForAccount(ownerId, threadId);
    if (!existing || existing.kind !== 'custom_group' || existing.ownerAccountId !== ownerId) {
      throw new Error('只能修改自己创建的群聊');
    }

    const nextTitle =
      patch.title !== undefined
        ? (patch.title.trim() || existing.title).slice(0, 24)
        : existing.title;
    const nextMembers =
      patch.memberIds !== undefined
        ? TownDatabase.sanitizePhoneResidentIds(patch.memberIds)
        : existing.memberIds;
    const currentPlayerIds = existing.playerMemberIds.filter((id) => id !== ownerId);
    const nextPlayerIds =
      patch.playerMemberIds !== undefined
        ? TownDatabase.sanitizePhonePlayerIds(this, patch.playerMemberIds, ownerId)
        : currentPlayerIds;

    if (nextMembers.length + nextPlayerIds.length < 1) {
      throw new Error('除群主外，群里至少需要保留 1 位有手机的街坊或镇上居民');
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE phone_threads SET title = ?, member_ids = ?, updated_at = ?
         WHERE id = ? AND owner_account_id = ?`,
      )
      .run(nextTitle, JSON.stringify(nextMembers), now, threadId, ownerId);

    const addedPlayerIds = nextPlayerIds.filter((id) => !currentPlayerIds.includes(id));
    const removedPlayerIds = currentPlayerIds.filter((id) => !nextPlayerIds.includes(id));
    const insertPlayer = this.db.prepare(
      `INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
       VALUES (?, ?, ?)`,
    );
    for (const pid of addedPlayerIds) insertPlayer.run(threadId, pid, now);
    for (const pid of removedPlayerIds) {
      this.db
        .prepare('DELETE FROM phone_thread_players WHERE thread_id = ? AND account_id = ?')
        .run(threadId, pid);
      this.db
        .prepare('DELETE FROM phone_thread_reads WHERE thread_id = ? AND account_id = ?')
        .run(threadId, pid);
    }

    return {
      thread: this.getPhoneThreadForAccount(ownerId, threadId)!,
      addedPlayerIds,
      removedPlayerIds,
    };
  }

  /** Non-owner members may leave; the owner must disband instead. */
  leaveCustomGroup(accountId: string, threadId: string): PhoneMessage {
    const existing = this.getPhoneThreadForAccount(accountId, threadId);
    if (!existing || existing.kind !== 'custom_group') {
      throw new Error('群聊不存在或无权访问');
    }
    if (existing.ownerAccountId === accountId) {
      throw new Error('群主只能解散群聊，不能退出');
    }
    const displayName = this.getPlayerContact(accountId)?.displayName ?? '某位居民';
    this.db
      .prepare('DELETE FROM phone_thread_players WHERE thread_id = ? AND account_id = ?')
      .run(threadId, accountId);
    this.db
      .prepare('DELETE FROM phone_thread_reads WHERE thread_id = ? AND account_id = ?')
      .run(threadId, accountId);
    return this.savePhoneMessage({
      threadId,
      senderKind: 'system',
      senderId: 'system',
      senderName: '系统',
      content: `${displayName} 退出了群聊`,
    });
  }

  /** Returns the player account ids (owner excluded) that must be notified before deletion. */
  deleteCustomGroup(ownerId: string, threadId: string): string[] | null {
    const existing = this.getPhoneThreadForAccount(ownerId, threadId);
    if (!existing || existing.kind !== 'custom_group' || existing.ownerAccountId !== ownerId) {
      return null;
    }
    const playerIds = this.getThreadPlayerAccountIds(threadId).filter((id) => id !== ownerId);
    this.db.prepare('DELETE FROM phone_messages WHERE thread_id = ?').run(threadId);
    this.db.prepare('DELETE FROM phone_thread_players WHERE thread_id = ?').run(threadId);
    this.db.prepare('DELETE FROM phone_thread_reads WHERE thread_id = ?').run(threadId);
    this.db
      .prepare(`DELETE FROM phone_threads WHERE id = ? AND owner_account_id = ?`)
      .run(threadId, ownerId);
    return playerIds;
  }

  markPhoneThreadRead(accountId: string, threadId: string, upToMessageId?: number): number {
    let target = upToMessageId;
    if (target === undefined) {
      const row = this.db
        .prepare('SELECT MAX(id) AS max_id FROM phone_messages WHERE thread_id = ?')
        .get(threadId) as { max_id: number | null };
      target = row.max_id ?? 0;
    }
    this.db
      .prepare(
        `INSERT INTO phone_thread_reads (account_id, thread_id, last_read_message_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id, thread_id) DO UPDATE SET
           last_read_message_id = MAX(phone_thread_reads.last_read_message_id, excluded.last_read_message_id),
           updated_at = excluded.updated_at`,
      )
      .run(accountId, threadId, target, Date.now());
    return target;
  }

  listCustomGroupsContainingResident(residentId: string): PhoneThread[] {
    const rows = this.db
      .prepare(`SELECT * FROM phone_threads WHERE kind = 'custom_group'`)
      .all() as unknown as PhoneThreadRow[];
    return rows
      .map((r) => this.mapPhoneThreadRow(r, null))
      .filter((t) => t.memberIds.includes(residentId));
  }

  /** Returns the official public group plus custom groups that have at least one online human member. */
  listProactiveEligibleGroups(onlineAccountIds: string[]): PhoneThread[] {
    const onlineSet = new Set(onlineAccountIds);
    const rows = this.db
      .prepare(`SELECT * FROM phone_threads WHERE kind IN ('public_group', 'custom_group')`)
      .all() as unknown as PhoneThreadRow[];
    return rows
      .map((r) => this.mapPhoneThreadRow(r, null))
      .filter((t) => {
        if (t.kind === 'public_group') return true;
        if (onlineSet.size === 0) return false;
        return t.playerMemberIds.some((id) => onlineSet.has(id));
      });
  }

  savePhoneMessage(input: {
    threadId: string;
    senderKind: PhoneSenderKind;
    senderId: string;
    senderName: string;
    content: string;
    landmarkId?: string | null;
    createdAt?: number;
  }): PhoneMessage {
    const createdAt = input.createdAt ?? Date.now();
    const content = input.content.trim().slice(0, 800);
    const info = this.db
      .prepare(
        `INSERT INTO phone_messages (thread_id, sender_kind, sender_id, sender_name, content, landmark_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.threadId,
        input.senderKind,
        input.senderId,
        input.senderName,
        content,
        input.landmarkId ?? null,
        createdAt,
      );

    this.db
      .prepare('UPDATE phone_threads SET updated_at = ? WHERE id = ?')
      .run(createdAt, input.threadId);

    // Keep at most MAX_PHONE_MESSAGES_PER_THREAD messages per thread
    this.db
      .prepare(
        `DELETE FROM phone_messages
         WHERE thread_id = ? AND id NOT IN (
           SELECT id FROM phone_messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?
         )`,
      )
      .run(input.threadId, input.threadId, MAX_PHONE_MESSAGES_PER_THREAD);

    return {
      id: Number(info.lastInsertRowid),
      threadId: input.threadId,
      senderKind: input.senderKind,
      senderId: input.senderId,
      senderName: input.senderName,
      content,
      landmarkId: input.landmarkId ?? null,
      createdAt,
    };
  }

  getPhoneMessages(threadId: string, limit = 80): PhoneMessage[] {
    return this.queryPhoneMessages(threadId, limit);
  }

  /** Viewer-aware message list: custom-group members only see messages since they joined. */
  getPhoneMessagesForAccount(accountId: string, threadId: string, limit = 100): PhoneMessage[] {
    const joinedAt = this.getThreadJoinedAt(threadId, accountId);
    if (joinedAt === null) return this.getPhoneMessages(threadId, limit);
    return this.queryPhoneMessages(threadId, limit, joinedAt);
  }

  private queryPhoneMessages(threadId: string, limit: number, joinedAt?: number): PhoneMessage[] {
    const cappedLimit = Math.min(limit, MAX_PHONE_MESSAGES_PER_THREAD);
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, sender_kind, sender_id, sender_name, content, landmark_id, created_at
         FROM phone_messages
         WHERE thread_id = ?${joinedAt === undefined ? '' : ' AND created_at >= ?'}
         ORDER BY id DESC LIMIT ?`,
      )
      .all(
        ...(joinedAt === undefined
          ? [threadId, cappedLimit]
          : [threadId, joinedAt, cappedLimit]),
      ) as unknown as PhoneMessageRow[];
    return rows.reverse().map(rowToPhoneMessage);
  }

  addStreetFeedItem(item: StreetFeedItem): void {
    this.db
      .prepare(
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
    this.db
      .prepare(
        `DELETE FROM street_feed WHERE id NOT IN (
           SELECT id FROM street_feed ORDER BY created_at DESC LIMIT 40
         )`,
      )
      .run();
  }

  getRecentStreetFeed(limit = 20): StreetFeedItem[] {
    const rows = this.db
      .prepare(`SELECT * FROM street_feed ORDER BY created_at DESC LIMIT ?`)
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
  }

  // === Street Notes (街坊笔记) ===

  insertStreetNote(note: {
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
    this.db
      .prepare(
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
  }

  private mapStreetNoteRow(
    row: {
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
    },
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
  }

  listStreetNotes(opts: {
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
      .all(...args, opts.limit) as Array<Parameters<TownDatabase['mapStreetNoteRow']>[0]>;
    return this.attachStreetNoteExtras(rows, opts.viewerAccountId);
  }

  getStreetNote(noteId: string, viewerAccountId: string): StreetNote | null {
    const row = this.db.prepare('SELECT * FROM street_notes WHERE id = ?').get(noteId) as
      | Parameters<TownDatabase['mapStreetNoteRow']>[0]
      | undefined;
    if (!row) return null;
    return this.attachStreetNoteExtras([row], viewerAccountId)[0];
  }

  private attachStreetNoteExtras(
    rows: Array<Parameters<TownDatabase['mapStreetNoteRow']>[0]>,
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
  }

  addStreetNoteComment(input: {
    noteId: string;
    parentId: number | null;
    authorKind: NoteAuthorKind;
    authorId: string;
    authorName: string;
    content: string;
  }): StreetNoteComment {
    const createdAt = Date.now();
    const info = this.db
      .prepare(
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
  }

  deleteStreetNoteComment(commentId: number, accountId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM street_note_comments WHERE id = ? AND author_kind = ? AND author_id = ?')
      .run(commentId, 'player', accountId);
    return Number(info.changes) > 0;
  }

  countStreetNoteComments(noteId: string, authorKind?: NoteAuthorKind): number {
    const row = authorKind
      ? (this.db
          .prepare(
            'SELECT COUNT(*) AS cnt FROM street_note_comments WHERE note_id = ? AND author_kind = ?',
          )
          .get(noteId, authorKind) as { cnt: number })
      : (this.db
          .prepare('SELECT COUNT(*) AS cnt FROM street_note_comments WHERE note_id = ?')
          .get(noteId) as { cnt: number });
    return Number(row?.cnt ?? 0);
  }

  toggleStreetNoteLike(noteId: string, accountId: string): { liked: boolean; likeCount: number } {
    const exists = this.db
      .prepare('SELECT 1 FROM street_note_likes WHERE note_id = ? AND account_id = ?')
      .get(noteId, accountId);
    if (exists) {
      this.db
        .prepare('DELETE FROM street_note_likes WHERE note_id = ? AND account_id = ?')
        .run(noteId, accountId);
    } else {
      this.db
        .prepare('INSERT INTO street_note_likes (note_id, account_id, created_at) VALUES (?, ?, ?)')
        .run(noteId, accountId, Date.now());
    }
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM street_note_likes WHERE note_id = ?')
      .get(noteId) as { cnt: number };
    return { liked: !exists, likeCount: Number(row?.cnt ?? 0) };
  }

  countStreetNotesSince(since: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM street_notes WHERE created_at > ?')
      .get(since) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  countStreetNotesByAuthorOnDay(authorId: string, townDay: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM street_notes WHERE author_id = ? AND town_day = ?')
      .get(authorId, townDay) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  countStreetNotesOnDay(townDay: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM street_notes WHERE town_day = ?')
      .get(townDay) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  private mapDeliveryRow(r: {
    id: string;
    item_id: string;
    item_name: string;
    price_yuan: number;
    merchant_name: string;
    ordered_by_kind: string;
    ordered_by_id: string;
    ordered_by_name: string;
    recipient_kind: string;
    recipient_id: string;
    recipient_name: string;
    note: string;
    status: string;
    acknowledged: number;
    created_at: number;
    delivered_at: number | null;
  }): DeliveryOrder {
    return {
      id: r.id,
      itemId: r.item_id as DeliveryItemId,
      itemName: r.item_name,
      priceYuan: r.price_yuan,
      merchantName: r.merchant_name,
      orderedByKind: r.ordered_by_kind as 'player' | 'resident',
      orderedById: r.ordered_by_id,
      orderedByName: r.ordered_by_name,
      recipientKind: r.recipient_kind as DeliveryRecipientKind,
      recipientId: r.recipient_id,
      recipientName: r.recipient_name,
      note: r.note,
      status: r.status as DeliveryOrderStatus,
      acknowledged: Boolean(r.acknowledged),
      createdAt: r.created_at,
      deliveredAt: r.delivered_at ?? null,
    };
  }

  insertDeliveryOrder(input: {
    itemId: DeliveryItemId;
    itemName: string;
    priceYuan: number;
    merchantName: string;
    orderedByKind: 'player' | 'resident';
    orderedById: string;
    orderedByName: string;
    recipientKind: DeliveryRecipientKind;
    recipientId: string;
    recipientName: string;
    note: string;
    createdAt?: number;
  }): DeliveryOrder {
    const id = `del_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const createdAt = input.createdAt ?? Date.now();
    this.db
      .prepare(
        `INSERT INTO delivery_orders
          (id, item_id, item_name, price_yuan, merchant_name, ordered_by_kind, ordered_by_id, ordered_by_name,
           recipient_kind, recipient_id, recipient_name, note, status, acknowledged, created_at, delivered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, NULL)`,
      )
      .run(
        id,
        input.itemId,
        input.itemName,
        input.priceYuan,
        input.merchantName,
        input.orderedByKind,
        input.orderedById,
        input.orderedByName,
        input.recipientKind,
        input.recipientId,
        input.recipientName,
        input.note,
        createdAt,
      );
    return this.getDeliveryOrder(id)!;
  }

  getDeliveryOrder(id: string): DeliveryOrder | null {
    const row = this.db.prepare('SELECT * FROM delivery_orders WHERE id = ?').get(id) as
      | Parameters<TownDatabase['mapDeliveryRow']>[0]
      | undefined;
    return row ? this.mapDeliveryRow(row) : null;
  }

  updateDeliveryOrderStatus(
    id: string,
    status: DeliveryOrderStatus,
    deliveredAt?: number | null,
  ): DeliveryOrder | null {
    if (deliveredAt !== undefined) {
      this.db
        .prepare('UPDATE delivery_orders SET status = ?, delivered_at = ? WHERE id = ?')
        .run(status, deliveredAt, id);
    } else {
      this.db.prepare('UPDATE delivery_orders SET status = ? WHERE id = ?').run(status, id);
    }
    return this.getDeliveryOrder(id);
  }

  /** Active queue ordered by: already in-progress first, then human orders ahead of NPC self-orders, FIFO. */
  listActiveDeliveryOrders(): DeliveryOrder[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM delivery_orders
         WHERE status IN ('queued', 'picking_up', 'delivering')
         ORDER BY
           CASE WHEN status IN ('picking_up', 'delivering') THEN 0 ELSE 1 END,
           CASE WHEN ordered_by_kind = 'player' THEN 0 ELSE 1 END,
           created_at ASC`,
      )
      .all() as Array<Parameters<TownDatabase['mapDeliveryRow']>[0]>;
    return rows.map((r, idx) => ({ ...this.mapDeliveryRow(r), queuePosition: idx + 1 }));
  }

  countActiveDeliveryOrdersByAccount(accountId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM delivery_orders
         WHERE ordered_by_kind = 'player' AND ordered_by_id = ?
           AND status IN ('queued', 'picking_up', 'delivering')`,
      )
      .get(accountId) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  countActiveDeliveryOrdersGlobal(): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM delivery_orders
         WHERE status IN ('queued', 'picking_up', 'delivering')`,
      )
      .get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  listDeliveryOrdersForAccount(accountId: string, limit = 30): DeliveryOrder[] {
    const active = this.listActiveDeliveryOrders();
    const queuePos = new Map(active.map((o) => [o.id, o.queuePosition]));
    const rows = this.db
      .prepare(
        `SELECT * FROM delivery_orders
         WHERE status IN ('queued', 'picking_up', 'delivering')
            OR (ordered_by_kind = 'player' AND ordered_by_id = ?)
            OR (recipient_kind = 'player' AND recipient_id = ?)
         ORDER BY
           CASE WHEN status IN ('queued', 'picking_up', 'delivering') THEN 0 ELSE 1 END,
           created_at DESC
         LIMIT ?`,
      )
      .all(accountId, accountId, limit) as Array<Parameters<TownDatabase['mapDeliveryRow']>[0]>;
    return rows.map((r) => {
      const o = this.mapDeliveryRow(r);
      const pos = queuePos.get(o.id);
      return pos !== undefined ? { ...o, queuePosition: pos } : o;
    });
  }

  listUnacknowledgedDeliveriesForPlayer(accountId: string): DeliveryOrder[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM delivery_orders
         WHERE recipient_kind = 'player' AND recipient_id = ?
           AND status = 'delivered' AND acknowledged = 0
         ORDER BY delivered_at ASC, created_at ASC`,
      )
      .all(accountId) as Array<Parameters<TownDatabase['mapDeliveryRow']>[0]>;
    return rows.map((r) => this.mapDeliveryRow(r));
  }

  acknowledgeDeliveriesForPlayer(accountId: string): void {
    this.db
      .prepare(
        `UPDATE delivery_orders SET acknowledged = 1
         WHERE recipient_kind = 'player' AND recipient_id = ?
           AND status = 'delivered' AND acknowledged = 0`,
      )
      .run(accountId);
  }

  addPocketCash(accountId: string, delta: number): number {
    const safeDelta = Math.max(0, Math.floor(delta));
    if (safeDelta > 0) {
      this.db
        .prepare('UPDATE accounts SET pocket_cash = COALESCE(pocket_cash, 0) + ?, updated_at = ? WHERE id = ?')
        .run(safeDelta, Date.now(), accountId);
    }
    const row = this.db
      .prepare('SELECT pocket_cash FROM accounts WHERE id = ?')
      .get(accountId) as { pocket_cash?: number } | undefined;
    return Math.max(0, Math.floor(row?.pocket_cash ?? 0));
  }

  recordArcadeScore(input: {
    gameId: ArcadeGameId;
    modeKey: string;
    accountId: string;
    displayName: string;
    score: number;
    metricLabel: string;
    earnedCash: number;
  }): void {
    this.db
      .prepare(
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
  }

  getArcadePersonalBest(accountId: string, gameId: ArcadeGameId, modeKey: string): number {
    const row = this.db
      .prepare(
        `SELECT MAX(score) AS best FROM arcade_scores
         WHERE account_id = ? AND game_id = ? AND mode_key = ?`,
      )
      .get(accountId, gameId, modeKey) as { best?: number | null } | undefined;
    return Math.max(0, Math.floor(row?.best ?? 0));
  }

  getArcadeLeaderboard(gameId: ArcadeGameId, modeKey: string, limit = 10): ArcadeLeaderboardEntry[] {
    // Best score per player (SQLite keeps the highest score row per account_id)
    const rows = this.db
      .prepare(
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
  }

  replaceCinemaCatalog(
    items: Array<Omit<CinemaMediaItem, 'posterPath'> & { posterFile: string }>,
  ): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM cinema_episodes').run();
      this.db.prepare('DELETE FROM cinema_media').run();
      const insMedia = this.db.prepare(
        `INSERT INTO cinema_media
         (id, kind, title, year, score, genres, overview, poster_file, folder_path, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insEp = this.db.prepare(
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
  }

  listCinemaCatalog(): Array<CinemaMediaItem & { posterFile: string }> {
    const mediaRows = this.db
      .prepare(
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
    const epRows = this.db
      .prepare(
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
  }

  getCinemaEpisode(id: string): CinemaEpisodeItem | null {
    const r = this.db
      .prepare(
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
  }

  getCinemaPosterFile(mediaId: string): string | null {
    const r = this.db
      .prepare('SELECT poster_file FROM cinema_media WHERE id = ?')
      .get(mediaId) as { poster_file?: string } | undefined;
    return r?.poster_file || null;
  }

  close(): void {
    this.db.close();
  }
}
