import fsSync from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MEMORY_RETENTION_DAYS,
  getFamiliarityLabel,
  getRomanceLabel,
  type AgeGroup,
  type BodyCondition,
  type FamiliarityLabel,
  type MoodKind,
  type ResidentMoodCue,
  type RomanceLabel,
} from '@aitown/shared';

export interface MemoryEntry {
  id: number;
  kind: 'conversation' | 'event' | 'reflection' | 'gossip';
  partnerId: string | null;
  partnerName: string | null;
  summary: string;
  privateNote: string | null;
  importance: number;
  createdAt: number;
}

export interface ResidentLifeState {
  mood: MoodKind;
  moodUntilMs: number;
  bodyCondition: BodyCondition;
  bodyUntilMs: number;
  /** The single salient thing currently on this resident's mind (event / quarrel / arc beat). */
  obsession: string | null;
  obsessionKey: string | null;
  obsessionImportance: number;
  obsessionUntilMs: number;
  /** Optional schedule override (e.g., ditching work to sit at teahouse or limping to clinic). */
  overrideLandmarkId: string | null;
  overrideActivity: string | null;
  overrideUntilDay: number;
  overrideUntilMinute: number;
  /** Optional active multi-character mini-arc context injected cleanly into dialogue prompt. */
  activeArcId: string | null;
  activeArcSummary: string | null;
  updatedAt: number;
}

export function deriveMoodCue(state: ResidentLifeState): ResidentMoodCue {
  if (state.bodyCondition === 'limping' || state.bodyCondition === 'cut_finger' || state.bodyCondition === 'cold') {
    return 'injured';
  }
  if (state.mood === 'calm') return null;
  return state.mood;
}

export interface SocialRelationship {
  targetId: string;
  targetName: string;
  affinity: number; // -100..100
  face: number; // 0..100
  favors: string[];
  romance: number; // 0..100
  romanceCommitted: boolean;
  jealousUntilMs: number;
  jealousyStrikes: number;
  romanceNote: string | null;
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
  romance?: number;
  romance_committed?: number;
  jealous_until_ms?: number;
  jealousy_strikes?: number;
  romance_note?: string | null;
  updated_at: number;
}

interface LifeStateRow {
  mood: string;
  mood_until_ms: number;
  body_condition: string;
  body_until_ms: number;
  obsession: string | null;
  obsession_key: string | null;
  obsession_importance: number;
  obsession_until_ms: number;
  override_landmark_id: string | null;
  override_activity: string | null;
  override_until_day: number;
  override_until_minute: number;
  active_arc_id: string | null;
  active_arc_summary: string | null;
  updated_at: number;
}

export interface DecisionLogEntry {
  id: number;
  createdAt: number;
  triggerKind: string;
  model: string;
  tier: string;
  promptTokens: number;
  cacheHitTokens: number;
  thinkingTokens: number;
  completionTokens: number;
  latencyMs: number;
  tools: string[];
  speech: string | null;
  error: string | null;
  perceptionPreview: string | null;
}

export interface LifeSummaryRecord {
  summary: string;
  memoryCountAtBuild: number;
  updatedAt: number;
}

interface DecisionLogRow {
  id: number;
  created_at: number;
  trigger_kind: string;
  model: string;
  tier: string;
  prompt_tokens: number;
  cache_hit_tokens: number;
  thinking_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  tools_json: string;
  speech: string | null;
  error: string | null;
  perception_preview: string | null;
}

const DAY_MS = 86_400_000;
const MAX_DECISION_LOGS = 200;

function formatTimeAgo(createdAt: number, nowMs: number): string {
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
        romance INTEGER NOT NULL DEFAULT 0,
        romance_committed INTEGER NOT NULL DEFAULT 0,
        jealous_until_ms INTEGER NOT NULL DEFAULT 0,
        jealousy_strikes INTEGER NOT NULL DEFAULT 0,
        romance_note TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS life_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mood TEXT NOT NULL DEFAULT 'calm',
        mood_until_ms INTEGER NOT NULL DEFAULT 0,
        body_condition TEXT NOT NULL DEFAULT 'healthy',
        body_until_ms INTEGER NOT NULL DEFAULT 0,
        obsession TEXT,
        obsession_key TEXT,
        obsession_importance INTEGER NOT NULL DEFAULT 0,
        obsession_until_ms INTEGER NOT NULL DEFAULT 0,
        override_landmark_id TEXT,
        override_activity TEXT,
        override_until_day INTEGER NOT NULL DEFAULT 0,
        override_until_minute INTEGER NOT NULL DEFAULT 0,
        active_arc_id TEXT,
        active_arc_summary TEXT,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS decision_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at INTEGER NOT NULL,
        trigger_kind TEXT NOT NULL,
        model TEXT NOT NULL,
        tier TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        cache_hit_tokens INTEGER NOT NULL DEFAULT 0,
        thinking_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        tools_json TEXT NOT NULL DEFAULT '[]',
        speech TEXT,
        error TEXT,
        perception_preview TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_decision_logs_created ON decision_logs(created_at DESC);
      CREATE TABLE IF NOT EXISTS resident_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.ensureRomanceColumns();
  }

  private ensureRomanceColumns(): void {
    const cols = this.db.prepare('PRAGMA table_info(relationships)').all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => c.name));
    if (!existing.has('romance')) {
      this.db.exec('ALTER TABLE relationships ADD COLUMN romance INTEGER NOT NULL DEFAULT 0');
    }
    if (!existing.has('romance_committed')) {
      this.db.exec('ALTER TABLE relationships ADD COLUMN romance_committed INTEGER NOT NULL DEFAULT 0');
    }
    if (!existing.has('jealous_until_ms')) {
      this.db.exec('ALTER TABLE relationships ADD COLUMN jealous_until_ms INTEGER NOT NULL DEFAULT 0');
    }
    if (!existing.has('jealousy_strikes')) {
      this.db.exec('ALTER TABLE relationships ADD COLUMN jealousy_strikes INTEGER NOT NULL DEFAULT 0');
    }
    if (!existing.has('romance_note')) {
      this.db.exec('ALTER TABLE relationships ADD COLUMN romance_note TEXT');
    }
  }

  getLifeState(nowMs = Date.now(), virtualDay?: number, virtualMinute?: number): ResidentLifeState {
    const row = this.db
      .prepare('SELECT * FROM life_state WHERE id = 1')
      .get() as LifeStateRow | undefined;
    if (!row) {
      return {
        mood: 'calm',
        moodUntilMs: 0,
        bodyCondition: 'healthy',
        bodyUntilMs: 0,
        obsession: null,
        obsessionKey: null,
        obsessionImportance: 0,
        obsessionUntilMs: 0,
        overrideLandmarkId: null,
        overrideActivity: null,
        overrideUntilDay: 0,
        overrideUntilMinute: 0,
        activeArcId: null,
        activeArcSummary: null,
        updatedAt: 0,
      };
    }

    const validMoods: MoodKind[] = ['happy', 'calm', 'annoyed', 'upset', 'angry', 'exhausted'];
    const validBodies: BodyCondition[] = ['healthy', 'limping', 'cut_finger', 'tired', 'cold'];
    const rawMood = validMoods.includes(row.mood as MoodKind) ? (row.mood as MoodKind) : 'calm';
    const rawBody = validBodies.includes(row.body_condition as BodyCondition)
      ? (row.body_condition as BodyCondition)
      : 'healthy';

    const moodActive = rawMood !== 'calm' && (row.mood_until_ms === 0 || nowMs < row.mood_until_ms);
    const bodyActive =
      rawBody !== 'healthy' && (row.body_until_ms === 0 || nowMs < row.body_until_ms);
    const obsActive =
      Boolean(row.obsession) && (row.obsession_until_ms === 0 || nowMs < row.obsession_until_ms);

    let overrideActive = Boolean(row.override_landmark_id);
    if (
      overrideActive &&
      virtualDay !== undefined &&
      virtualMinute !== undefined &&
      row.override_until_day > 0
    ) {
      const curTotal = virtualDay * 1440 + virtualMinute;
      const endTotal = row.override_until_day * 1440 + row.override_until_minute;
      if (curTotal >= endTotal) overrideActive = false;
    }

    return {
      mood: moodActive ? rawMood : 'calm',
      moodUntilMs: moodActive ? row.mood_until_ms : 0,
      bodyCondition: bodyActive ? rawBody : 'healthy',
      bodyUntilMs: bodyActive ? row.body_until_ms : 0,
      obsession: obsActive ? row.obsession : null,
      obsessionKey: obsActive ? row.obsession_key : null,
      obsessionImportance: obsActive ? row.obsession_importance : 0,
      obsessionUntilMs: obsActive ? row.obsession_until_ms : 0,
      overrideLandmarkId: overrideActive ? row.override_landmark_id : null,
      overrideActivity: overrideActive ? row.override_activity : null,
      overrideUntilDay: overrideActive ? row.override_until_day : 0,
      overrideUntilMinute: overrideActive ? row.override_until_minute : 0,
      activeArcId: row.active_arc_id ?? null,
      activeArcSummary: row.active_arc_summary ?? null,
      updatedAt: row.updated_at,
    };
  }

  updateLifeState(patch: Partial<ResidentLifeState>, nowMs = Date.now()): ResidentLifeState {
    const cur = this.getLifeState(nowMs);
    const next: ResidentLifeState = {
      ...cur,
      ...patch,
      updatedAt: nowMs,
    };
    this.db
      .prepare(
        `INSERT INTO life_state (
           id, mood, mood_until_ms, body_condition, body_until_ms,
           obsession, obsession_key, obsession_importance, obsession_until_ms,
           override_landmark_id, override_activity, override_until_day, override_until_minute,
           active_arc_id, active_arc_summary, updated_at
         ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           mood = excluded.mood,
           mood_until_ms = excluded.mood_until_ms,
           body_condition = excluded.body_condition,
           body_until_ms = excluded.body_until_ms,
           obsession = excluded.obsession,
           obsession_key = excluded.obsession_key,
           obsession_importance = excluded.obsession_importance,
           obsession_until_ms = excluded.obsession_until_ms,
           override_landmark_id = excluded.override_landmark_id,
           override_activity = excluded.override_activity,
           override_until_day = excluded.override_until_day,
           override_until_minute = excluded.override_until_minute,
           active_arc_id = excluded.active_arc_id,
           active_arc_summary = excluded.active_arc_summary,
           updated_at = excluded.updated_at`,
      )
      .run(
        next.mood,
        next.moodUntilMs,
        next.bodyCondition,
        next.bodyUntilMs,
        next.obsession,
        next.obsessionKey,
        next.obsessionImportance,
        next.obsessionUntilMs,
        next.overrideLandmarkId,
        next.overrideActivity,
        next.overrideUntilDay,
        next.overrideUntilMinute,
        next.activeArcId,
        next.activeArcSummary,
        next.updatedAt,
      );
    return next;
  }

  /** Record a secondhand street gossip memory if not already known recently (deduped by key snippet). */
  addGossipIfNew(input: {
    sourceId: string;
    sourceName: string;
    dedupToken: string;
    summary: string;
    importance?: number;
    nowMs?: number;
  }): boolean {
    const existing = this.db
      .prepare('SELECT id FROM memories WHERE summary LIKE ? LIMIT 1')
      .get(`%${input.dedupToken.slice(0, 24)}%`) as { id: number } | undefined;
    if (existing) return false;
    this.addMemory({
      kind: 'gossip',
      partnerId: input.sourceId,
      partnerName: input.sourceName,
      summary: input.summary,
      importance: input.importance ?? 7,
      createdAt: input.nowMs,
    });
    return true;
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
        row.kind === 'reflection' || row.kind === 'event' || row.kind === 'gossip'
          ? row.kind
          : 'conversation',
      partnerId: row.partner_id,
      partnerName: row.partner_name,
      summary: row.summary,
      privateNote: row.private_note,
      importance: row.importance,
      createdAt: row.created_at,
      timeAgo: formatTimeAgo(row.created_at, nowMs),
    }));
  }

  private rowToRelationship(row: RelationshipRow): SocialRelationship {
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
      romance: Number(row.romance ?? 0),
      romanceCommitted: Boolean(row.romance_committed),
      jealousUntilMs: Number(row.jealous_until_ms ?? 0),
      jealousyStrikes: Number(row.jealousy_strikes ?? 0),
      romanceNote: row.romance_note ?? null,
      updatedAt: row.updated_at,
    };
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
        romance: 0,
        romanceCommitted: false,
        jealousUntilMs: 0,
        jealousyStrikes: 0,
        romanceNote: null,
        updatedAt: Date.now(),
      };
    }
    return this.rowToRelationship(row);
  }

  getFamiliarity(targetId: string): FamiliarityLabel {
    const rel = this.getRelationship(targetId);
    return getFamiliarityLabel(rel.affinity, rel.face);
  }

  getRomanceLabel(targetId: string, nowMs = Date.now()): RomanceLabel | null {
    const rel = this.getRelationship(targetId);
    return getRomanceLabel(rel.romance, rel.romanceCommitted, rel.jealousUntilMs > nowMs);
  }

  listActiveRomances(minRomance = 35): SocialRelationship[] {
    const rows = this.db
      .prepare('SELECT * FROM relationships WHERE romance >= ? ORDER BY romance DESC, updated_at DESC')
      .all(minRomance) as unknown as RelationshipRow[];
    return rows.map((r) => this.rowToRelationship(r));
  }

  applyRelationshipDelta(input: {
    targetId: string;
    targetName: string;
    affinityDelta?: number;
    faceDelta?: number;
    addFavor?: string | null;
    romanceDelta?: number;
    maxRomanceCap?: number;
    romanceNote?: string | null;
    acceptConfession?: boolean;
    triggerJealousyMs?: number;
    sootheJealousy?: boolean;
    nowMs?: number;
  }): SocialRelationship {
    const now = input.nowMs ?? Date.now();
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

    let nextJealousUntil = cur.jealousUntilMs;
    let nextStrikes = cur.jealousyStrikes;
    if (input.triggerJealousyMs && input.triggerJealousyMs > 0) {
      nextJealousUntil = Math.max(nextJealousUntil, now + input.triggerJealousyMs);
      nextStrikes += 1;
    } else if (input.sootheJealousy && cur.jealousUntilMs > now && cur.jealousyStrikes <= 3) {
      nextJealousUntil = 0;
    }

    const isJealous = nextJealousUntil > now;
    const rawRomanceDelta = Math.max(-25, Math.min(15, Math.round(input.romanceDelta ?? 0)));
    // Block positive romance gain while actively jealous
    const effectiveRomanceDelta = isJealous && rawRomanceDelta > 0 ? 0 : rawRomanceDelta;
    let nextRomance = Math.max(0, Math.min(100, cur.romance + effectiveRomanceDelta));
    if (input.maxRomanceCap !== undefined && effectiveRomanceDelta > 0) {
      nextRomance = Math.min(nextRomance, Math.max(cur.romance, input.maxRomanceCap));
    }

    let nextCommitted = cur.romanceCommitted;
    if (input.acceptConfession && !isJealous && nextRomance >= 75) {
      nextCommitted = true;
      nextRomance = Math.max(nextRomance, 85);
    }
    if (nextRomance < 45) {
      nextCommitted = false;
    }

    const nextRomanceNote =
      input.romanceNote && input.romanceNote.trim()
        ? input.romanceNote.trim().slice(0, 80)
        : cur.romanceNote;

    this.db
      .prepare(
        `INSERT INTO relationships (
           target_id, target_name, affinity, face, favors_json,
           romance, romance_committed, jealous_until_ms, jealousy_strikes, romance_note, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(target_id) DO UPDATE SET
           target_name = excluded.target_name,
           affinity = excluded.affinity,
           face = excluded.face,
           favors_json = excluded.favors_json,
           romance = excluded.romance,
           romance_committed = excluded.romance_committed,
           jealous_until_ms = excluded.jealous_until_ms,
           jealousy_strikes = excluded.jealousy_strikes,
           romance_note = excluded.romance_note,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.targetId,
        input.targetName,
        nextAffinity,
        nextFace,
        JSON.stringify(trimmedFavors),
        nextRomance,
        nextCommitted ? 1 : 0,
        nextJealousUntil,
        nextStrikes,
        nextRomanceNote,
        now,
      );

    return {
      targetId: input.targetId,
      targetName: input.targetName,
      affinity: nextAffinity,
      face: nextFace,
      favors: trimmedFavors,
      romance: nextRomance,
      romanceCommitted: nextCommitted,
      jealousUntilMs: nextJealousUntil,
      jealousyStrikes: nextStrikes,
      romanceNote: nextRomanceNote,
      updatedAt: now,
    };
  }

  recordDecisionLog(input: {
    triggerKind: string;
    model: string;
    tier: string;
    promptTokens?: number;
    cacheHitTokens?: number;
    thinkingTokens?: number;
    completionTokens?: number;
    latencyMs?: number;
    tools?: string[];
    speech?: string | null;
    error?: string | null;
    perceptionPreview?: string | null;
    nowMs?: number;
  }): void {
    const now = input.nowMs ?? Date.now();
    this.db
      .prepare(
        `INSERT INTO decision_logs (
          created_at, trigger_kind, model, tier,
          prompt_tokens, cache_hit_tokens, thinking_tokens, completion_tokens,
          latency_ms, tools_json, speech, error, perception_preview
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        now,
        input.triggerKind.slice(0, 40),
        input.model.slice(0, 80),
        input.tier.slice(0, 16),
        Math.max(0, Math.round(input.promptTokens ?? 0)),
        Math.max(0, Math.round(input.cacheHitTokens ?? 0)),
        Math.max(0, Math.round(input.thinkingTokens ?? 0)),
        Math.max(0, Math.round(input.completionTokens ?? 0)),
        Math.max(0, Math.round(input.latencyMs ?? 0)),
        JSON.stringify((input.tools ?? []).slice(0, 8)),
        input.speech ? input.speech.slice(0, 240) : null,
        input.error ? input.error.slice(0, 200) : null,
        input.perceptionPreview ? input.perceptionPreview.slice(0, 600) : null,
      );
    this.db
      .prepare(
        `DELETE FROM decision_logs WHERE id NOT IN (
          SELECT id FROM decision_logs ORDER BY id DESC LIMIT ?
        )`,
      )
      .run(MAX_DECISION_LOGS);
  }

  getRecentDecisionLogs(limit = 30): DecisionLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM decision_logs ORDER BY id DESC LIMIT ?')
      .all(Math.max(1, Math.min(MAX_DECISION_LOGS, limit))) as unknown as DecisionLogRow[];
    return rows.map((r) => {
      let tools: string[] = [];
      try {
        const parsed = JSON.parse(r.tools_json || '[]');
        if (Array.isArray(parsed)) tools = parsed.filter((v): v is string => typeof v === 'string');
      } catch {
        tools = [];
      }
      return {
        id: r.id,
        createdAt: r.created_at,
        triggerKind: r.trigger_kind,
        model: r.model,
        tier: r.tier,
        promptTokens: r.prompt_tokens,
        cacheHitTokens: r.cache_hit_tokens,
        thinkingTokens: r.thinking_tokens,
        completionTokens: r.completion_tokens,
        latencyMs: r.latency_ms,
        tools,
        speech: r.speech,
        error: r.error,
        perceptionPreview: r.perception_preview,
      };
    });
  }

  getMemoryCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM memories').get() as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  getLifeSummary(): LifeSummaryRecord | null {
    const row = this.db
      .prepare('SELECT value, updated_at FROM resident_meta WHERE key = ?')
      .get('life_summary') as { value?: string; updated_at?: number } | undefined;
    if (!row?.value) return null;
    try {
      const parsed = JSON.parse(row.value) as { summary?: unknown; memoryCountAtBuild?: unknown };
      if (typeof parsed.summary !== 'string' || !parsed.summary.trim()) return null;
      return {
        summary: parsed.summary.trim(),
        memoryCountAtBuild: Number(parsed.memoryCountAtBuild ?? 0),
        updatedAt: Number(row.updated_at ?? 0),
      };
    } catch {
      return null;
    }
  }

  saveLifeSummary(summary: string, memoryCountAtBuild: number, nowMs = Date.now()): void {
    const trimmed = summary.trim().slice(0, 260);
    if (!trimmed) return;
    this.db
      .prepare(
        `INSERT INTO resident_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run('life_summary', JSON.stringify({ summary: trimmed, memoryCountAtBuild }), nowMs);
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
    const decisionLogs = this.getRecentDecisionLogs(40);
    const lifeSummary = this.getLifeSummary();
    return {
      residentId: this.residentId,
      retentionDays: this.retentionDays,
      lifeState: this.getLifeState(nowMs),
      lifeSummary,
      memoryCount: memories.length,
      decisionLogs,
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
        romance: Number(r.romance ?? 0),
        romanceCommitted: Boolean(r.romance_committed),
        romanceLabel: getRomanceLabel(
          Number(r.romance ?? 0),
          Boolean(r.romance_committed),
          Number(r.jealous_until_ms ?? 0) > nowMs,
        ),
        jealousyStrikes: Number(r.jealousy_strikes ?? 0),
        romanceNote: r.romance_note ?? null,
        favors: JSON.parse(r.favors_json || '[]'),
      })),
    };
  }

  close(): void {
    this.db.close();
  }
}
