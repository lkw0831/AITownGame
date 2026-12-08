import crypto from 'node:crypto';
import fsSync from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  isValidOutfitColor,
  type AccountProfile,
  type ChatChannel,
  type ChatMessage,
  type OutfitColorId,
} from '@aitown/shared';

interface AccountRow {
  id: string;
  username: string;
  password_hash: string;
  display_name: string;
  outfit_color: string;
  last_x: number;
  last_y: number;
  last_floor: number;
}

function rowToProfile(row: AccountRow): AccountProfile {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    outfitColor: isValidOutfitColor(row.outfit_color) ? row.outfit_color : 'olive',
    lastX: row.last_x,
    lastY: row.last_y,
    lastFloor: row.last_floor,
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
}

export interface StoredTtsConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  dialectPrompt: string;
  defaultVoice: string;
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
    `);
    this.ensureChatTargetColumns();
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

  getTownClock(): { day: number; minuteOfDay: number } {
    const row = this.db
      .prepare("SELECT value FROM town_meta WHERE key = 'town_clock'")
      .get() as { value: string } | undefined;
    if (row) {
      try {
        const parsed = JSON.parse(row.value) as { day?: number; minuteOfDay?: number };
        if (
          typeof parsed.day === 'number' &&
          Number.isFinite(parsed.day) &&
          typeof parsed.minuteOfDay === 'number' &&
          Number.isFinite(parsed.minuteOfDay)
        ) {
          return { day: Math.max(1, Math.floor(parsed.day)), minuteOfDay: parsed.minuteOfDay % 1440 };
        }
      } catch {
        // Fallback to Day 1 09:00
      }
    }
    return { day: 1, minuteOfDay: 9 * 60 };
  }

  saveTownClock(day: number, minuteOfDay: number): void {
    this.db
      .prepare(
        `INSERT INTO town_meta (key, value) VALUES ('town_clock', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(JSON.stringify({ day, minuteOfDay: Math.round(minuteOfDay * 100) / 100 }));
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
    outfitColor?: string;
    spawnX: number;
    spawnY: number;
    spawnFloor: number;
  }): AccountProfile {
    const username = input.username.trim();
    const displayName = input.displayName.trim();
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
          (id, username, password_hash, display_name, outfit_color, last_x, last_y, last_floor, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        username,
        hashPassword(input.password),
        displayName,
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
      outfitColor,
      lastX: input.spawnX,
      lastY: input.spawnY,
      lastFloor: input.spawnFloor,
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
    patch: { displayName?: string; outfitColor?: string },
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
    this.db
      .prepare('UPDATE accounts SET display_name = ?, outfit_color = ?, updated_at = ? WHERE id = ?')
      .run(nextName, nextColor, Date.now(), id);
    return { ...current, displayName: nextName, outfitColor: nextColor };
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
    const row = this.db
      .prepare(`SELECT value FROM town_meta WHERE key = 'llm_config'`)
      .get() as { value: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value) as Partial<StoredLlmConfig>;
      return {
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
        model: typeof parsed.model === 'string' ? parsed.model : '',
      };
    } catch {
      return null;
    }
  }

  saveLlmConfig(cfg: StoredLlmConfig): void {
    this.db
      .prepare(
        `INSERT INTO town_meta (key, value) VALUES ('llm_config', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(JSON.stringify(cfg));
  }

  loadTtsConfig(): StoredTtsConfig | null {
    const row = this.db
      .prepare(`SELECT value FROM town_meta WHERE key = 'tts_config'`)
      .get() as { value: string } | undefined;
    if (!row) return null;
    try {
      const p = JSON.parse(row.value) as Partial<StoredTtsConfig>;
      return {
        enabled: Boolean(p.enabled),
        baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
        apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
        model: typeof p.model === 'string' ? p.model : '',
        dialectPrompt: typeof p.dialectPrompt === 'string' ? p.dialectPrompt : '',
        defaultVoice: typeof p.defaultVoice === 'string' ? p.defaultVoice : '',
      };
    } catch {
      return null;
    }
  }

  saveTtsConfig(cfg: StoredTtsConfig): void {
    this.db
      .prepare(
        `INSERT INTO town_meta (key, value) VALUES ('tts_config', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(JSON.stringify(cfg));
  }

  close(): void {
    this.db.close();
  }
}
