/** TownDatabase — accounts, auth tokens, positions, pocket cash and chat log. */
import type { TownDatabase } from '../db.js';
import crypto from 'node:crypto';
import {
  isValidGender,
  isValidOutfitColor,
  type AccountProfile,
  type ChatChannel,
  type ChatMessage,
  type Gender,
  type OutfitColorId,
} from '@aitown/shared';
import { type AccountRow, rowToProfile, hashPassword, verifyPassword } from './helpers.js';

export const accountsMethods = {
  signToken(this: TownDatabase, accountId: string): string {
    const payload = Buffer.from(
      JSON.stringify({ sub: accountId, iat: Date.now() }),
      'utf8',
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.authSecret)
      .update(payload)
      .digest('base64url');
    return `${payload}.${sig}`;
  },

  verifyToken(this: TownDatabase, token: string): string | null {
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
  },

  registerAccount(this: TownDatabase, input: {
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

    const exists = this
      .stmt('SELECT id FROM accounts WHERE username = ?')
      .get(username) as { id: string } | undefined;
    if (exists) {
      throw new Error('该用户名已被占用，请换一个');
    }

    const id = `acc_${crypto.randomBytes(8).toString('hex')}`;
    const now = Date.now();
    this
      .stmt(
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
  },

  loginAccount(this: TownDatabase, username: string, password: string): AccountProfile | null {
    const row = this
      .stmt('SELECT * FROM accounts WHERE username = ?')
      .get(username.trim()) as AccountRow | undefined;
    if (!row || !verifyPassword(password, row.password_hash)) return null;
    return rowToProfile(row);
  },

  getAccountById(this: TownDatabase, id: string): AccountProfile | null {
    const row = this
      .stmt('SELECT * FROM accounts WHERE id = ?')
      .get(id) as AccountRow | undefined;
    return row ? rowToProfile(row) : null;
  },

  updateAccountProfile(
    this: TownDatabase,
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
    this
      .stmt(
        'UPDATE accounts SET display_name = ?, gender = ?, outfit_color = ?, updated_at = ? WHERE id = ?',
      )
      .run(nextName, nextGender, nextColor, Date.now(), id);
    return { ...current, displayName: nextName, gender: nextGender, outfitColor: nextColor };
  },

  /** Internal helper for server-side matchmaking & romance gender checks (never exposed publicly). */
  listAccountsForRomance(this: TownDatabase): Array<{ id: string; displayName: string; gender: Gender }> {
    const rows = this
      .stmt('SELECT id, display_name, gender FROM accounts ORDER BY created_at ASC')
      .all() as Array<{ id: string; display_name: string; gender?: string }>;
    return rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      gender: isValidGender(r.gender) ? r.gender : 'male',
    }));
  },

  saveAccountPosition(this: TownDatabase, id: string, x: number, y: number, floor: number): void {
    this
      .stmt('UPDATE accounts SET last_x = ?, last_y = ?, last_floor = ?, updated_at = ? WHERE id = ?')
      .run(Math.round(x), Math.round(y), floor, Date.now(), id);
  },

  insertChatMessage(this: TownDatabase, input: {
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
    const res = this
      .stmt(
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
  },

  addPocketCash(this: TownDatabase, accountId: string, delta: number): number {
    const safeDelta = Math.max(0, Math.floor(delta));
    if (safeDelta > 0) {
      this
        .stmt('UPDATE accounts SET pocket_cash = COALESCE(pocket_cash, 0) + ?, updated_at = ? WHERE id = ?')
        .run(safeDelta, Date.now(), accountId);
    }
    const row = this
      .stmt('SELECT pocket_cash FROM accounts WHERE id = ?')
      .get(accountId) as { pocket_cash?: number } | undefined;
    return Math.max(0, Math.floor(row?.pocket_cash ?? 0));
  },
};
