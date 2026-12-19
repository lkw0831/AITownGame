/** TownDatabase — phone threads, groups and messages. */
import { TownDatabase } from '../db.js';
import crypto from 'node:crypto';
import {
  DEFAULT_RESIDENTS,
  MAX_CUSTOM_GROUPS_PER_ACCOUNT,
  MAX_PHONE_MESSAGES_PER_THREAD,
  PUBLIC_GROUP_ID,
  PUBLIC_GROUP_NAME,
  dmThreadIdFor,
  hasResidentPhone,
  isValidOutfitColor,
  playerDmThreadIdFor,
  type PhoneMessage,
  type PhonePlayerContact,
  type PhoneSenderKind,
  type PhoneThread,
  type PhoneThreadKind,
} from '@aitown/shared';
import { type PhoneThreadRow, type PhoneMessageRow, rowToPhoneMessage } from './helpers.js';

export const phoneMethods = {
  getPlayerContact(this: TownDatabase, accountId: string): PhonePlayerContact | null {
    const row = this
      .stmt('SELECT id, display_name, outfit_color FROM accounts WHERE id = ?')
      .get(accountId) as { id: string; display_name: string; outfit_color: string } | undefined;
    if (!row) return null;
    return {
      accountId: row.id,
      displayName: row.display_name,
      outfitColor: isValidOutfitColor(row.outfit_color) ? row.outfit_color : 'olive',
    };
  },

  /**
   * Registered real players for Town Phone contacts.
   * Per ADR-0031, `online` is ONLY populated for players the viewer follows; unfollowed players never expose online status.
   */
  listRegisteredPhoneContacts(
    this: TownDatabase,
    excludeAccountId?: string,
    onlineAccountIds?: ReadonlySet<string>,
  ): PhonePlayerContact[] {
    const rows = this
      .stmt('SELECT id, display_name, outfit_color FROM accounts ORDER BY display_name ASC')
      .all() as Array<{ id: string; display_name: string; outfit_color: string }>;
    const followingSet = excludeAccountId
      ? new Set(this.listFollowingIds(excludeAccountId))
      : null;
    const followedBySet = excludeAccountId
      ? new Set(this.listFollowerIds(excludeAccountId))
      : null;
    const out: PhonePlayerContact[] = [];
    for (const row of rows) {
      if (excludeAccountId && row.id === excludeAccountId) continue;
      const following = followingSet ? followingSet.has(row.id) : false;
      const followedBy = followedBySet ? followedBySet.has(row.id) : false;
      const contact: PhonePlayerContact = {
        accountId: row.id,
        displayName: row.display_name,
        outfitColor: isValidOutfitColor(row.outfit_color) ? row.outfit_color : 'olive',
      };
      if (excludeAccountId) {
        contact.following = following;
        contact.followedBy = followedBy;
        if (following) {
          contact.online = Boolean(onlineAccountIds?.has(row.id));
        }
      }
      out.push(contact);
    }
    if (excludeAccountId) {
      out.sort((a, b) => {
        const aFollow = a.following ? 1 : 0;
        const bFollow = b.following ? 1 : 0;
        if (aFollow !== bFollow) return bFollow - aFollow;
        if (a.following && b.following) {
          const aOn = a.online ? 1 : 0;
          const bOn = b.online ? 1 : 0;
          if (aOn !== bOn) return bOn - aOn;
        }
        return a.displayName.localeCompare(b.displayName, 'zh-CN');
      });
    }
    return out;
  },

  followPlayer(this: TownDatabase, followerId: string, targetId: string): { created: boolean } {
    if (followerId === targetId) throw new Error('不能关注自己');
    if (!this.getAccountById(targetId)) throw new Error('没找到这位镇上居民');
    const info = this
      .stmt(
        'INSERT OR IGNORE INTO player_follows (follower_id, target_id, created_at) VALUES (?, ?, ?)',
      )
      .run(followerId, targetId, Date.now());
    return { created: Number(info.changes) > 0 };
  },

  unfollowPlayer(this: TownDatabase, followerId: string, targetId: string): boolean {
    const info = this
      .stmt('DELETE FROM player_follows WHERE follower_id = ? AND target_id = ?')
      .run(followerId, targetId);
    return Number(info.changes) > 0;
  },

  listFollowingIds(this: TownDatabase, accountId: string): string[] {
    const rows = this
      .stmt('SELECT target_id FROM player_follows WHERE follower_id = ?')
      .all(accountId) as Array<{ target_id: string }>;
    return rows.map((r) => r.target_id);
  },

  listFollowerIds(this: TownDatabase, accountId: string): string[] {
    const rows = this
      .stmt('SELECT follower_id FROM player_follows WHERE target_id = ?')
      .all(accountId) as Array<{ follower_id: string }>;
    return rows.map((r) => r.follower_id);
  },

  getThreadPlayerAccountIds(this: TownDatabase, threadId: string): string[] {
    const rows = this
      .stmt(
        'SELECT account_id FROM phone_thread_players WHERE thread_id = ? ORDER BY joined_at ASC',
      )
      .all(threadId) as Array<{ account_id: string }>;
    return rows.map((r) => r.account_id);
  },

  getThreadJoinedAt(this: TownDatabase, threadId: string, accountId: string): number | null {
    const row = this
      .stmt('SELECT joined_at FROM phone_thread_players WHERE thread_id = ? AND account_id = ?')
      .get(threadId, accountId) as { joined_at: number } | undefined;
    return row ? row.joined_at : null;
  },

  mapPhoneThreadRow(this: TownDatabase, row: PhoneThreadRow, viewerAccountId: string | null): PhoneThread {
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
    const last = this
      .stmt(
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
      const readRow = this
        .stmt(
          'SELECT last_read_message_id FROM phone_thread_reads WHERE account_id = ? AND thread_id = ?',
        )
        .get(viewerAccountId, row.id) as { last_read_message_id: number } | undefined;
      const lastRead = readRow?.last_read_message_id ?? 0;
      const cnt = this
        .stmt(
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
  },

  ensurePublicGroup(this: TownDatabase): PhoneThread {
    const allPhoneIds = DEFAULT_RESIDENTS.filter((r) => hasResidentPhone(r)).map((r) => r.id);
    const existing = this
      .stmt('SELECT * FROM phone_threads WHERE id = ?')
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
        this
          .stmt('UPDATE phone_threads SET member_ids = ? WHERE id = ?')
          .run(nextJson, PUBLIC_GROUP_ID);
        return this.mapPhoneThreadRow({ ...existing, member_ids: nextJson }, null);
      }
      return this.mapPhoneThreadRow(existing, null);
    }
    const now = Date.now();
    this
      .stmt(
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
  },

  listPhoneThreadsForAccount(this: TownDatabase, accountId: string): PhoneThread[] {
    this.ensurePublicGroup();
    const rows = this
      .stmt(
        `SELECT * FROM phone_threads
         WHERE kind = 'public_group' OR owner_account_id = ?
            OR id IN (SELECT thread_id FROM phone_thread_players WHERE account_id = ?)
         ORDER BY CASE WHEN kind = 'public_group' THEN 0 ELSE 1 END, updated_at DESC`,
      )
      .all(accountId, accountId) as unknown as PhoneThreadRow[];
    return rows.map((r) => this.mapPhoneThreadRow(r, accountId));
  },

  getPhoneThreadForAccount(this: TownDatabase, accountId: string, threadId: string): PhoneThread | null {
    const row = this
      .stmt(
        `SELECT * FROM phone_threads
         WHERE id = ? AND (
           kind = 'public_group'
           OR owner_account_id = ?
           OR id IN (SELECT thread_id FROM phone_thread_players WHERE account_id = ?)
         )`,
      )
      .get(threadId, accountId, accountId) as PhoneThreadRow | undefined;
    return row ? this.mapPhoneThreadRow(row, accountId) : null;
  },

  ensureDmThread(this: TownDatabase, accountId: string, residentId: string): PhoneThread {
    const resident = DEFAULT_RESIDENTS.find((r) => r.id === residentId);
    if (!resident) throw new Error('没找到这位街坊');
    if (!hasResidentPhone(resident)) {
      throw new Error(`${resident.nickname}没有手机，去街上或找张嬢嬢联系吧`);
    }
    const id = dmThreadIdFor(accountId, residentId);
    const now = Date.now();
    this
      .stmt(
        `INSERT OR IGNORE INTO phone_threads (id, kind, title, owner_account_id, member_ids, created_at, updated_at)
         VALUES (?, 'dm', ?, ?, ?, ?, ?)`,
      )
      .run(id, resident.nickname, accountId, JSON.stringify([residentId]), now, now);
    this
      .stmt(
        `INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
         VALUES (?, ?, 0)`,
      )
      .run(id, accountId);
    return this.getPhoneThreadForAccount(accountId, id)!;
  },

  /** Canonical shared 1v1 thread between two real players (never touches NPC / LLM routing). */
  ensurePlayerDmThread(this: TownDatabase, accountId: string, targetAccountId: string): PhoneThread {
    if (accountId === targetAccountId) throw new Error('不能和自己私聊');
    const target = this.getAccountById(targetAccountId);
    if (!target) throw new Error('没找到这位镇上居民');
    const id = playerDmThreadIdFor(accountId, targetAccountId);
    const existing = this.getPhoneThreadForAccount(accountId, id);
    if (existing) return existing;
    const now = Date.now();
    this
      .stmt(
        `INSERT INTO phone_threads (id, kind, title, owner_account_id, member_ids, created_at, updated_at)
         VALUES (?, 'player_dm', ?, NULL, '[]', ?, ?)`,
      )
      .run(id, target.displayName, now, now);
    const insert = this.stmt(
      `INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
       VALUES (?, ?, ?)`,
    );
    insert.run(id, accountId, now);
    insert.run(id, targetAccountId, now);
    return this.getPhoneThreadForAccount(accountId, id)!;
  },

  createCustomGroup(
    this: TownDatabase,
    ownerId: string,
    rawTitle: string,
    rawResidentIds: string[],
    rawPlayerIds: string[] = [],
  ): PhoneThread {
    const countRow = this
      .stmt(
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

    this
      .stmt(
        `INSERT INTO phone_threads (id, kind, title, owner_account_id, member_ids, created_at, updated_at)
         VALUES (?, 'custom_group', ?, ?, ?, ?, ?)`,
      )
      .run(id, title, ownerId, JSON.stringify(memberIds), now, now);

    const insertPlayer = this.stmt(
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
  },

  updateCustomGroup(
    this: TownDatabase,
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
    this
      .stmt(
        `UPDATE phone_threads SET title = ?, member_ids = ?, updated_at = ?
         WHERE id = ? AND owner_account_id = ?`,
      )
      .run(nextTitle, JSON.stringify(nextMembers), now, threadId, ownerId);

    const addedPlayerIds = nextPlayerIds.filter((id) => !currentPlayerIds.includes(id));
    const removedPlayerIds = currentPlayerIds.filter((id) => !nextPlayerIds.includes(id));
    const insertPlayer = this.stmt(
      `INSERT OR IGNORE INTO phone_thread_players (thread_id, account_id, joined_at)
       VALUES (?, ?, ?)`,
    );
    for (const pid of addedPlayerIds) insertPlayer.run(threadId, pid, now);
    for (const pid of removedPlayerIds) {
      this
        .stmt('DELETE FROM phone_thread_players WHERE thread_id = ? AND account_id = ?')
        .run(threadId, pid);
      this
        .stmt('DELETE FROM phone_thread_reads WHERE thread_id = ? AND account_id = ?')
        .run(threadId, pid);
    }

    return {
      thread: this.getPhoneThreadForAccount(ownerId, threadId)!,
      addedPlayerIds,
      removedPlayerIds,
    };
  },

  /** Non-owner members may leave; the owner must disband instead. */
  leaveCustomGroup(this: TownDatabase, accountId: string, threadId: string): PhoneMessage {
    const existing = this.getPhoneThreadForAccount(accountId, threadId);
    if (!existing || existing.kind !== 'custom_group') {
      throw new Error('群聊不存在或无权访问');
    }
    if (existing.ownerAccountId === accountId) {
      throw new Error('群主只能解散群聊，不能退出');
    }
    const displayName = this.getPlayerContact(accountId)?.displayName ?? '某位居民';
    this
      .stmt('DELETE FROM phone_thread_players WHERE thread_id = ? AND account_id = ?')
      .run(threadId, accountId);
    this
      .stmt('DELETE FROM phone_thread_reads WHERE thread_id = ? AND account_id = ?')
      .run(threadId, accountId);
    return this.savePhoneMessage({
      threadId,
      senderKind: 'system',
      senderId: 'system',
      senderName: '系统',
      content: `${displayName} 退出了群聊`,
    });
  },

  /** Returns the player account ids (owner excluded) that must be notified before deletion. */
  deleteCustomGroup(this: TownDatabase, ownerId: string, threadId: string): string[] | null {
    const existing = this.getPhoneThreadForAccount(ownerId, threadId);
    if (!existing || existing.kind !== 'custom_group' || existing.ownerAccountId !== ownerId) {
      return null;
    }
    const playerIds = this.getThreadPlayerAccountIds(threadId).filter((id) => id !== ownerId);
    this.stmt('DELETE FROM phone_messages WHERE thread_id = ?').run(threadId);
    this.stmt('DELETE FROM phone_thread_players WHERE thread_id = ?').run(threadId);
    this.stmt('DELETE FROM phone_thread_reads WHERE thread_id = ?').run(threadId);
    this
      .stmt(`DELETE FROM phone_threads WHERE id = ? AND owner_account_id = ?`)
      .run(threadId, ownerId);
    return playerIds;
  },

  markPhoneThreadRead(this: TownDatabase, accountId: string, threadId: string, upToMessageId?: number): number {
    let target = upToMessageId;
    if (target === undefined) {
      const row = this
        .stmt('SELECT MAX(id) AS max_id FROM phone_messages WHERE thread_id = ?')
        .get(threadId) as { max_id: number | null };
      target = row.max_id ?? 0;
    }
    this
      .stmt(
        `INSERT INTO phone_thread_reads (account_id, thread_id, last_read_message_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id, thread_id) DO UPDATE SET
           last_read_message_id = MAX(phone_thread_reads.last_read_message_id, excluded.last_read_message_id),
           updated_at = excluded.updated_at`,
      )
      .run(accountId, threadId, target, Date.now());
    return target;
  },

  listCustomGroupsContainingResident(this: TownDatabase, residentId: string): PhoneThread[] {
    const rows = this
      .stmt(`SELECT * FROM phone_threads WHERE kind = 'custom_group'`)
      .all() as unknown as PhoneThreadRow[];
    return rows
      .map((r) => this.mapPhoneThreadRow(r, null))
      .filter((t) => t.memberIds.includes(residentId));
  },

  /** Returns the official public group plus custom groups that have at least one online human member. */
  listProactiveEligibleGroups(this: TownDatabase, onlineAccountIds: string[]): PhoneThread[] {
    const onlineSet = new Set(onlineAccountIds);
    const rows = this
      .stmt(`SELECT * FROM phone_threads WHERE kind IN ('public_group', 'custom_group')`)
      .all() as unknown as PhoneThreadRow[];
    return rows
      .map((r) => this.mapPhoneThreadRow(r, null))
      .filter((t) => {
        if (t.kind === 'public_group') return true;
        if (onlineSet.size === 0) return false;
        return t.playerMemberIds.some((id) => onlineSet.has(id));
      });
  },

  savePhoneMessage(this: TownDatabase, input: {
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
    const info = this
      .stmt(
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

    this
      .stmt('UPDATE phone_threads SET updated_at = ? WHERE id = ?')
      .run(createdAt, input.threadId);

    // Keep at most MAX_PHONE_MESSAGES_PER_THREAD messages per thread
    this
      .stmt(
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
  },

  getPhoneMessages(this: TownDatabase, threadId: string, limit = 80): PhoneMessage[] {
    return this.queryPhoneMessages(threadId, limit);
  },

  /** Viewer-aware message list: custom-group members only see messages since they joined. */
  getPhoneMessagesForAccount(this: TownDatabase, accountId: string, threadId: string, limit = 100): PhoneMessage[] {
    const joinedAt = this.getThreadJoinedAt(threadId, accountId);
    if (joinedAt === null) return this.getPhoneMessages(threadId, limit);
    return this.queryPhoneMessages(threadId, limit, joinedAt);
  },

  queryPhoneMessages(this: TownDatabase, threadId: string, limit: number, joinedAt?: number): PhoneMessage[] {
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
  },
};
