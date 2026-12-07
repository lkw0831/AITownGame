import fsSync from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MEMORY_RETENTION_DAYS,
  getFamiliarityLabel,
  type AgeGroup,
  type FamiliarityLabel,
} from '@aitown/shared';

export interface MemoryEntry {
  id: number;
  kind: 'conversation' | 'event' | 'reflection';
  partnerId: string | null;
  partnerName: string | null;
  summary: string;
  privateNote: string | null;
  importance: number;
  createdAt: number;
}

export interface SocialRelationship {
  targetId: string;
  targetName: string;
  affinity: number; // -100..100
  face: number; // 0..100
  favors: string[];
  updatedAt: number;
}

interface MemoryRow {
  id: number;
  kind: string;
  partner_id: string | null;
  partner_name: string | null;
  summary: string;
  private_note: string | null;
  importance: number;
  created_at: number;
}

interface RelationshipRow {
  target_id: string;
  target_name: string;
  affinity: number;
  face: number;
  favors_json: string;
  updated_at: number;
}

const DAY_MS = 86_400_000;

export function formatTimeAgo(createdAt: number, nowMs: number): string {
  const diffMs = Math.max(0, nowMs - createdAt);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 3) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  const days = Math.floor(hours / 24);
  return `${days}天前`;
}

/** Detect if a speaker asks about a timeframe older than this resident's age-based memory window. */
export function mentionsBeyondRetention(text: string, retentionDays: number): boolean {
  if (/去年|前年|很久以前|好多年前|上个月|一个月前/.test(text)) {
    return retentionDays < 35;
  }
  if (/半个月前|两周前|两个星期前/.test(text)) {
    return retentionDays < 15;
  }
  const dayMatch = text.match(/(\d+)\s*天前/);
  if (dayMatch) {
    return Number(dayMatch[1]) > retentionDays;
  }
  return false;
}

/**
 * Isolated per-resident SQLite database (`data/residents/<residentId>.db`).
 * Prunes expired episodic/conversation memories by real calendar days according to ageGroup
 * (young: 30d, middle: 20d, elderly: 10d) while retaining long-term relationship impressions & favors.
 */
export class ResidentMemoryStore {
  readonly residentId: string;
  readonly retentionDays: number;
  readonly dbPath: string;
  private db: DatabaseSync;

  constructor(residentsDir: string, residentId: string, ageGroup: AgeGroup) {
    this.residentId = residentId;
    this.retentionDays = MEMORY_RETENTION_DAYS[ageGroup];
    fsSync.mkdirSync(residentsDir, { recursive: true });
    this.dbPath = path.join(residentsDir, `${residentId}.db`);
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        partner_id TEXT,
        partner_name TEXT,
        summary TEXT NOT NULL,
        private_note TEXT,
        importance INTEGER NOT NULL DEFAULT 5,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mem_created ON memories(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_mem_partner ON memories(partner_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS relationships (
        target_id TEXT PRIMARY KEY,
        target_name TEXT NOT NULL,
        affinity INTEGER NOT NULL DEFAULT 0,
        face INTEGER NOT NULL DEFAULT 50,
        favors_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );
    `);
  }

  /** Delete episodic & conversation rows older than `retentionDays` real calendar days. */
  pruneExpired(nowMs = Date.now()): number {
    const cutoff = nowMs - this.retentionDays * DAY_MS;
    const res = this.db.prepare('DELETE FROM memories WHERE created_at < ?').run(cutoff);
    return Number(res.changes ?? 0);
  }

  addMemory(input: {
    kind: MemoryEntry['kind'];
    partnerId?: string | null;
    partnerName?: string | null;
    summary: string;
    privateNote?: string | null;
    importance?: number;
    createdAt?: number;
  }): number {
    const now = input.createdAt ?? Date.now();
    const imp = Math.max(1, Math.min(10, Math.round(input.importance ?? 5)));
    const res = this.db
      .prepare(
        `INSERT INTO memories (kind, partner_id, partner_name, summary, private_note, importance, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.kind,
        input.partnerId ?? null,
        input.partnerName ?? null,
        input.summary.trim().slice(0, 220),
        input.privateNote ? input.privateNote.trim().slice(0, 180) : null,
        imp,
        now,
      );
    return Number(res.lastInsertRowid);
  }

  retrieve(
    query: string,
    partnerId: string | null,
    limit = 6,
    nowMs = Date.now(),
  ): Array<MemoryEntry & { timeAgo: string }> {
    this.pruneExpired(nowMs);
    const rows = this.db
      .prepare('SELECT * FROM memories ORDER BY created_at DESC LIMIT 80')
      .all() as unknown as MemoryRow[];

    const tokens = query
      .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    // Also sample 2-char Chinese bigrams for lightweight zero-dep relevance matching
    const bigrams: string[] = [];
    const han = query.replace(/[^\u4e00-\u9fa5]/g, '');
    for (let i = 0; i + 1 < han.length && bigrams.length < 16; i += 2) {
      bigrams.push(han.slice(i, i + 2));
    }
    const keywords = Array.from(new Set([...tokens, ...bigrams]));

    const scored = rows.map((r) => {
      const ageDays = Math.max(0, (nowMs - r.created_at) / DAY_MS);
      const recency = Math.exp(-ageDays / Math.max(3, this.retentionDays * 0.45));
      const importanceScore = r.importance / 10;
      const partnerBoost = partnerId && r.partner_id === partnerId ? 0.35 : 0;
      let matchHits = 0;
      const hay = `${r.summary} ${r.private_note ?? ''} ${r.partner_name ?? ''}`;
      for (const kw of keywords) {
        if (hay.includes(kw)) matchHits += 1;
      }
      const relevance = keywords.length > 0 ? Math.min(1, matchHits / Math.min(4, keywords.length)) : 0;
      const score = recency * 0.38 + importanceScore * 0.32 + relevance * 0.3 + partnerBoost;
      return { row: r, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(({ row }) => ({
      id: row.id,
      kind:
        row.kind === 'reflection' || row.kind === 'event' ? row.kind : 'conversation',
      partnerId: row.partner_id,
      partnerName: row.partner_name,
      summary: row.summary,
      privateNote: row.private_note,
      importance: row.importance,
      createdAt: row.created_at,
      timeAgo: formatTimeAgo(row.created_at, nowMs),
    }));
  }

  getRelationship(targetId: string, fallbackName = '街坊'): SocialRelationship {
    const row = this.db
      .prepare('SELECT * FROM relationships WHERE target_id = ?')
      .get(targetId) as RelationshipRow | undefined;
    if (!row) {
      return {
        targetId,
        targetName: fallbackName,
        affinity: 0,
        face: 50,
        favors: [],
        updatedAt: Date.now(),
      };
    }
    let favors: string[] = [];
    try {
      const parsed = JSON.parse(row.favors_json);
      if (Array.isArray(parsed)) favors = parsed.map(String).slice(-8);
    } catch {
      favors = [];
    }
    return {
      targetId: row.target_id,
      targetName: row.target_name,
      affinity: row.affinity,
      face: row.face,
      favors,
      updatedAt: row.updated_at,
    };
  }

  getFamiliarity(targetId: string): FamiliarityLabel {
    const rel = this.getRelationship(targetId);
    return getFamiliarityLabel(rel.affinity, rel.face);
  }

  applyRelationshipDelta(input: {
    targetId: string;
    targetName: string;
    affinityDelta?: number;
    faceDelta?: number;
    addFavor?: string | null;
    nowMs?: number;
  }): SocialRelationship {
    const cur = this.getRelationship(input.targetId, input.targetName);
    const nextAffinity = Math.max(
      -100,
      Math.min(100, cur.affinity + Math.max(-15, Math.min(15, Math.round(input.affinityDelta ?? 0)))),
    );
    const nextFace = Math.max(
      0,
      Math.min(100, cur.face + Math.max(-15, Math.min(15, Math.round(input.faceDelta ?? 0)))),
    );
    const favors = [...cur.favors];
    if (input.addFavor && input.addFavor.trim()) {
      favors.push(input.addFavor.trim().slice(0, 60));
    }
    const trimmedFavors = favors.slice(-6);
    const now = input.nowMs ?? Date.now();

    this.db
      .prepare(
        `INSERT INTO relationships (target_id, target_name, affinity, face, favors_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(target_id) DO UPDATE SET
           target_name = excluded.target_name,
           affinity = excluded.affinity,
           face = excluded.face,
           favors_json = excluded.favors_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.targetId,
        input.targetName,
        nextAffinity,
        nextFace,
        JSON.stringify(trimmedFavors),
        now,
      );

    return {
      targetId: input.targetId,
      targetName: input.targetName,
      affinity: nextAffinity,
      face: nextFace,
      favors: trimmedFavors,
      updatedAt: now,
    };
  }

  /** Localhost developer diagnostic dump only (NEVER sent to normal game clients). */
  getDebugDump(nowMs = Date.now()) {
    this.pruneExpired(nowMs);
    const memories = this.db
      .prepare('SELECT * FROM memories ORDER BY created_at DESC LIMIT 40')
      .all() as unknown as MemoryRow[];
    const rels = this.db
      .prepare('SELECT * FROM relationships ORDER BY updated_at DESC')
      .all() as unknown as RelationshipRow[];
    return {
      residentId: this.residentId,
      retentionDays: this.retentionDays,
      memoryCount: memories.length,
      memories: memories.map((r) => ({
        id: r.id,
        kind: r.kind,
        partnerName: r.partner_name,
        summary: r.summary,
        privateNote: r.private_note,
        importance: r.importance,
        timeAgo: formatTimeAgo(r.created_at, nowMs),
      })),
      relationships: rels.map((r) => ({
        targetId: r.target_id,
        targetName: r.target_name,
        affinity: r.affinity,
        face: r.face,
        familiarity: getFamiliarityLabel(r.affinity, r.face),
        favors: JSON.parse(r.favors_json || '[]'),
      })),
    };
  }

  close(): void {
    this.db.close();
  }
}
