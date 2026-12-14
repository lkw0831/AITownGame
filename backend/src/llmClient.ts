import {
  BODY_CONDITION_LABELS,
  MOOD_LABELS,
  formatTownDateYMD,
  formatTownLocationDirectory,
  getRomanceLabel,
  speaksSichuanDialect,
  type MoodKind,
  type NowShowingMovie,
  type ResidentProfile,
  type TownMap,
} from '@aitown/shared';
import type { MemoryEntry, ResidentLifeState, SocialRelationship } from './residentMemory.js';
import type { UrlReadResult } from './urlReader.js';
import type { WebSearchResult } from './webSearch.js';

export interface PhoneDialogueContext {
  threadTitle: string;
  isGroup: boolean;
  groupMemberNames?: string[];
  urlReading?: UrlReadResult | null;
}

export interface LlmConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  maxConcurrent?: number;
  timeoutMs?: number;
}

export interface RomancePromptContext {
  /** True only when resident.romanceOpen && speaker is an opposite-gender real human. */
  eligible: boolean;
  /** Opposite-gender real player displayNames other than speaker, for third-party matchmaking detection. */
  candidatePlayerNames?: string[];
  nowMs?: number;
}

export interface MatchmakeImpression {
  targetName: string;
  romanceDelta: number;
  note: string;
}

export interface DialogueDecision {
  speech: string;
  /** Optional 1-3 short sequential phone chat bubbles (single LLM call, zero extra tokens). */
  bubbles?: string[];
  privateNote: string | null;
  memorySummary: string | null;
  importance: number;
  affinityDelta: number;
  faceDelta: number;
  addFavor: string | null;
  endConversation: boolean;
  needSearch?: boolean;
  searchQuery?: string | null;
  lookupMode?: 'phone' | 'think' | null;
  moodShift?: MoodKind | null;
  resolveObsession?: boolean;
  romanceDelta?: number;
  romanceNote?: string | null;
  acceptConfession?: boolean;
  sootheJealousy?: boolean;
  acceptDateLandmark?: string | null;
  matchmakeImpression?: MatchmakeImpression | null;
  /** Destination place/landmark if the NPC agreed to go somewhere during this turn. */
  commitPlace?: string | null;
  /** Delay in real minutes before setting off (0 = right away, 1..10 e.g. 3 or 5). */
  commitDelayMinutes?: number;
  /** Short activity label when heading to / staying at the promised place. */
  commitActivity?: string | null;
  /** True when the human player is strongly insisting/urging the NPC to come or move. */
  strongHumanRequest?: boolean;
  /** True when the human asked the NPC to follow them around (跟在我后面). */
  followPlayer?: boolean;
  /** True when the human told the NPC to stop following. */
  stopFollow?: boolean;
}

const VALID_MOODS: ReadonlySet<string> = new Set<MoodKind>([
  'happy',
  'calm',
  'annoyed',
  'upset',
  'angry',
  'exhausted',
]);

function parseMoodShift(raw: unknown): MoodKind | null {
  return typeof raw === 'string' && VALID_MOODS.has(raw.trim()) ? (raw.trim() as MoodKind) : null;
}

function parseBubbles(raw: unknown, maxCharsPerBubble: number): string[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (!text) continue;
    cleaned.push(text.slice(0, maxCharsPerBubble));
    if (cleaned.length >= 3) break;
  }
  return cleaned;
}

const CN_DIGIT_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

export function extractSpeechDelayMinutes(text: string): number {
  const m = text.match(/(\d{1,2}|[一二两三四五六七八九十])\s*分钟/);
  if (!m) return 0;
  const raw = m[1];
  const val = /^\d+$/.test(raw) ? Number(raw) : (CN_DIGIT_MAP[raw] ?? 0);
  return Number.isFinite(val) ? Math.max(0, Math.min(10, Math.round(val))) : 0;
}

const VALID_DATE_LANDMARKS: ReadonlySet<string> = new Set([
  'lm_hotpot_1f_hall',
  'lm_hotpot_2f_vip',
  'lm_mall_2f_cinema',
  'lm_teahouse_mj1',
  'lm_plaza_center',
]);

function parseMatchmakeImpression(raw: unknown): MatchmakeImpression | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const targetName = typeof obj.targetName === 'string' ? obj.targetName.trim() : '';
  const delta = Number(obj.romanceDelta);
  const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 80) : '';
  if (!targetName || !Number.isFinite(delta) || delta <= 0) return null;
  return {
    targetName,
    romanceDelta: Math.max(1, Math.min(6, Math.round(delta))),
    note: note || `听街坊提起过${targetName}，有点好奇`,
  };
}

function formatRomanceBlock(
  resident: ResidentProfile,
  rel: SocialRelationship,
  ctx?: RomancePromptContext | null,
): string {
  if (!resident.romanceOpen || !ctx) return '';
  const nowMs = ctx.nowMs ?? Date.now();
  const lines: string[] = [];
  if (resident.romancePreference) {
    lines.push(`【你的单身恋爱观】${resident.romancePreference}`);
  }
  if (ctx.eligible) {
    const isJealous = rel.jealousUntilMs > nowMs;
    const stage = getRomanceLabel(rel.romance, rel.romanceCommitted, isJealous) ?? '普通异性街坊';
    lines.push(
      `【与当前对方的情感状态】阶段：${stage}（心动度 ${rel.romance}/100${rel.romanceCommitted ? '，已正式恋爱' : ''}${rel.jealousyStrikes > 0 ? `，曾抓包吃醋${rel.jealousyStrikes}次` : ''}）${rel.romanceNote ? `；内心印象：${rel.romanceNote}` : ''}`,
    );
    if (isJealous) {
      lines.push(
        `吃醋冷淡期：你刚发现对方同时跟别的异性暧昧，心里很酸很不爽！请用阴阳怪气或带醋意的话回应（不人身攻击），romanceDelta 给负分或 0；只有对方真诚认错道歉哄你时，才可把 sootheJealousy 设为 true。`,
      );
    } else if (rel.romanceCommitted) {
      lines.push(
        `恋爱中：你们已经是男女朋友了！相处自然带点亲昵、撒娇或拌嘴，保持真实生活感别油腻。`,
      );
    } else if (rel.romance >= 75) {
      lines.push(
        `表白窗口已开启：你对对方已经很有好感！如果对方当面或私聊认真向你表白、或回应你的心意想确定关系，可以害羞但认真答应，并把 acceptConfession 设为 true。`,
      );
    } else {
      lines.push(
        `情感演化规则：按对方这轮说话是否戳中你的心动点，返回 romanceDelta（-6到+6；普通寒暄给 0~1，走心/幽默/关心给 +2~+5，油腻敷衍给负分），并在 romanceNote 里记一句对 ta 的心动或吐槽印象。若对方约你去火锅/看电影/喝茶/逛广场且你愿意答应（通常需有点好感或聊得开心），可把 acceptDateLandmark 设为对应地标 ID（lm_hotpot_2f_vip / lm_mall_2f_cinema / lm_teahouse_mj1 / lm_plaza_center）。`,
      );
    }
  }
  if (ctx.candidatePlayerNames && ctx.candidatePlayerNames.length > 0) {
    lines.push(
      `【街坊撮合感知】如果对方在这轮聊天里夸奖、推荐或帮你撮合以下异性街坊之一（${ctx.candidatePlayerNames.join('、')}），且你听着有点兴趣或好奇，请返回 matchmakeImpression: {"targetName":"对方准确花名","romanceDelta":3,"note":"听人夸过 ta，有点好奇"}；没提到就留 null。`,
    );
  }
  return lines.join('\n');
}

function formatLifeStateBlock(lifeState?: ResidentLifeState | null): string {
  if (!lifeState) return '';
  const parts: string[] = [];
  if (lifeState.mood !== 'calm') {
    parts.push(`此刻心境：${MOOD_LABELS[lifeState.mood]}`);
  }
  if (lifeState.bodyCondition !== 'healthy') {
    parts.push(`身体状况：${BODY_CONDITION_LABELS[lifeState.bodyCondition]}`);
  }
  if (lifeState.obsession) {
    parts.push(`当前心头大事：${lifeState.obsession}`);
  }
  if (lifeState.activeArcSummary) {
    parts.push(`街坊正在发生：${lifeState.activeArcSummary}`);
  }
  if (parts.length === 0) return '';
  return [
    `【你此刻的真实心境与近况】${parts.join(' ｜ ')}`,
    `演出要求：说话语气与内容请自然流露你此刻的情绪和近况（哪怕对方只是打招呼，你也可以顺口吐槽或倾诉）；若对方真心安慰、劝解或帮你解决麻烦，可在 JSON 中通过 moodShift（happy/calm/annoyed/upset/angry/exhausted）改变心情，心结解开时设 resolveObsession:true。`,
  ].join('\n');
}

export interface IdleDecision {
  goToPlace: string | null;
  activityLabel: string | null;
  mutter: string | null;
}

interface QueuedTask<T> {
  priority: number;
  run: () => Promise<T>;
  resolve: (v: T) => void;
  reject: (err: unknown) => void;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const DISABLE_THINKING_FIELDS = {
  thinking: { type: 'disabled' },
  enable_thinking: false,
  reasoning_effort: 'none',
} as const;

/**
 * OpenAI-compatible LLM client with:
 * - Priority concurrency queue (max 2 concurrent; human conversations jump the queue)
 * - Thinking disabled globally across providers (with automatic 400/422 fallback for strict gateways)
 * - Stable per-resident system prompt prefix (maximizes upstream prompt-cache hits)
 * - Graceful Sichuan local fallback on missing key, timeout, or 429 rate-limit
 */
export interface NearbyListener {
  residentId: string;
  nickname: string;
  occupation: string;
  activityLabel: string;
  areaName: string;
  /** 与说话人的亲密度 -100..100 */
  affinity: number;
  talkingToSpeaker: boolean;
  /** 与说话人的距离（米） */
  distanceM: number;
  /** 看不看得见说话人；看不见时给出原因（背对着 / 被楼挡住 / 太远） */
  seesSpeaker: boolean;
  speakerHiddenReason: string | null;
}

export interface VisionPromptContext {
  /** 此刻看得见的人，已按距离从近到远截断 */
  sightings: Array<{
    name: string;
    distanceM: number;
    bearing: string;
    action: string;
    facingMe: boolean;
  }>;
  /** 更远处还有几个人影（未列出） */
  moreCount: number;
  speakerVisible: boolean;
  speakerHiddenReason: string | null;
}

function formatVisionBlock(v: VisionPromptContext, speakerName: string): string {
  const lines = v.sightings.map(
    (s) =>
      `- ${s.name}（${Math.max(1, Math.round(s.distanceM))}m，你${s.bearing}，${s.action}${s.facingMe ? '，面朝你' : '，没朝向你'}）`,
  );
  return [
    `【你此刻看见的人】只写你真看得见的；看不见的人或事绝不能假装知道。`,
    lines.length > 0 ? lines.join('\n') : '（眼前没有任何人）',
    v.moreCount > 0 ? `更远处还有 ${v.moreCount} 个人影。` : '',
    v.speakerVisible
      ? `${speakerName}就在你眼前。`
      : `你看不见${speakerName}（${v.speakerHiddenReason ?? '没注意'}）。如果对方提到「看见/看到」，要如实说没注意或看不见，别顺着编。`,
  ]
    .filter(Boolean)
    .join('\n');
}

export interface NearbyRelevanceVerdict {
  residentId: string;
  relevant: boolean;
  /** 无关但被吸引注意时的小动作；null = 没动作 */
  action: 'phone' | 'think' | null;
}

export class ResidentLlmClient {
  private baseUrl: string;
  private apiKey: string;
  private model: string;
  private maxConcurrent: number;
  private timeoutMs: number;
  private activeCount = 0;
  private queue: Array<QueuedTask<unknown>> = [];
  private strictNoExtraKeys = new Set<string>();
  private getCinemaMovies?: () => NowShowingMovie[];
  private getTownMap?: () => TownMap;

  constructor(config?: LlmConfig) {
    this.baseUrl = (config?.baseUrl ?? process.env.LLM_BASE_URL ?? '').replace(/\/+$/, '');
    this.apiKey = config?.apiKey ?? process.env.LLM_API_KEY ?? '';
    this.model = config?.model ?? process.env.LLM_MODEL ?? 'hy4flash-free';
    this.maxConcurrent = config?.maxConcurrent ?? 2;
    this.timeoutMs = config?.timeoutMs ?? 12_000;
  }

  get enabled(): boolean {
    return Boolean(this.baseUrl && this.apiKey && this.model);
  }

  getConfig(): { baseUrl: string; apiKey: string; model: string } {
    return { baseUrl: this.baseUrl, apiKey: this.apiKey, model: this.model };
  }

  updateConfig(next: { baseUrl: string; apiKey: string; model: string }): void {
    this.baseUrl = next.baseUrl.trim().replace(/\/+$/, '');
    this.apiKey = next.apiKey.trim();
    this.model = next.model.trim();
    this.strictNoExtraKeys.clear();
  }

  setCinemaMoviesProvider(provider: () => NowShowingMovie[]): void {
    this.getCinemaMovies = provider;
  }

  setTownMapProvider(provider: () => TownMap): void {
    this.getTownMap = provider;
  }

  private formatCinemaBlock(): string {
    const movies = this.getCinemaMovies?.() ?? [];
    if (movies.length === 0) return '';
    const list = movies
      .map((m) => `《${m.title}》${m.score ? `（${m.score}分）` : ''}`)
      .join('、');
    return `【太平洋电影院门口大屏当前正在热映】：${list}`;
  }

  /**
   * Sends an OpenAI-compatible chat completion with thinking disabled across all major providers
   * (`thinking: { type: 'disabled' }`, `enable_thinking: false`, `reasoning_effort: 'none'`).
   * If a strict gateway rejects unknown fields with 400/422, transparently retries clean and caches that behavior.
   */
  private async postChatCompletion(
    baseUrl: string,
    apiKey: string,
    payload: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Response> {
    const cacheKey = `${baseUrl}|${String(payload.model ?? '')}`;
    const send = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      });

    if (this.strictNoExtraKeys.has(cacheKey)) {
      return send(payload);
    }

    const res = await send({ ...payload, ...DISABLE_THINKING_FIELDS });
    if (res.status === 400 || res.status === 422) {
      this.strictNoExtraKeys.add(cacheKey);
      return send(payload);
    }
    return res;
  }

  async testConnection(override?: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }): Promise<{ ok: boolean; latencyMs: number; preview?: string; error?: string }> {
    const baseUrl = (override?.baseUrl ?? this.baseUrl).trim().replace(/\/+$/, '');
    const apiKey = (override?.apiKey?.trim() ? override.apiKey : this.apiKey).trim();
    const model = (override?.model ?? this.model).trim();
    if (!baseUrl || !apiKey || !model) {
      return { ok: false, latencyMs: 0, error: '请填写完整的 Base URL、API Key 和 Model ID' };
    }
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(this.timeoutMs, 15_000));
    try {
      const res = await this.postChatCompletion(
        baseUrl,
        apiKey,
        {
          model,
          temperature: 0.3,
          max_tokens: 128,
          messages: [{ role: 'user', content: '用一句简短成都话打个招呼（不超过15字）。' }],
        },
        controller.signal,
      );
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return { ok: false, latencyMs, error: `HTTP ${res.status}: ${body.slice(0, 160)}` };
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      };
      const preview =
        data.choices?.[0]?.message?.content?.trim() ||
        data.choices?.[0]?.message?.reasoning_content?.trim() ||
        '连接成功（已收到响应）';
      return { ok: true, latencyMs, preview: preview.slice(0, 80) };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : '连接失败',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private enqueue<T>(priority: number, run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        priority,
        run,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.queue.sort((a, b) => b.priority - a.priority);
      this.pump();
    });
  }

  private pump(): void {
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.activeCount += 1;
      task
        .run()
        .then(task.resolve, task.reject)
        .finally(() => {
          this.activeCount -= 1;
          this.pump();
        });
    }
  }

  private async chatJson(
    systemPrompt: string,
    userPrompt: string,
    priority: number,
  ): Promise<Record<string, unknown> | null> {
    if (!this.enabled) return null;
    return this.enqueue(priority, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await this.postChatCompletion(
          this.baseUrl,
          this.apiKey,
          {
            model: this.model,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.72,
            max_tokens: 768,
          },
          controller.signal,
        );
        if (!res.ok) return null;
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content ?? '';
        return extractJsonObject(content);
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    });
  }

  /**
   * 大声说话时，周围 N 米内每个街坊各自判断这句话跟自己有没有关系（一次调用返回所有人的判断）。
   * 无关的人直接不理睬，最多 3 人开口。
   */
  async judgeNearbyRelevance(params: {
    speakerName: string;
    utterance: string;
    clockText: string;
    listeners: NearbyListener[];
  }): Promise<NearbyRelevanceVerdict[]> {
    if (params.listeners.length === 0) return [];
    const fallback = (): NearbyRelevanceVerdict[] =>
      params.listeners.map((l) => ({
        residentId: l.residentId,
        relevant: l.talkingToSpeaker || params.utterance.includes(l.nickname),
        action: null,
      }));

    const roster = params.listeners
      .map(
        (l) =>
          `- ${l.residentId}｜${l.nickname}｜${l.occupation}｜正在：${l.areaName}（${l.activityLabel}）｜与说话人亲密度 ${l.affinity}｜距离 ${Math.max(1, Math.round(l.distanceM))}m｜${l.talkingToSpeaker ? '正在跟说话人聊天' : '没在跟说话人聊天'}｜${l.seesSpeaker ? '看得见说话人' : `看不见说话人（${l.speakerHiddenReason ?? '没注意'}）`}`,
      )
      .join('\n');
    const systemPrompt = `你是成都玉林社区的街坊群像模拟器。${params.speakerName}在街上大声说了一句话，周围这些街坊都听见了。请分别站在每个街坊的立场上判断：这句话跟自己有没有关系、要不要开口回应。`;
    const userPrompt = [
      `小镇时间：${params.clockText}`,
      `${params.speakerName}大声说：「${params.utterance}」`,
      `听见这句话的街坊：\n${roster}`,
      `判断标准：`,
      `1. 点到自己名字或身份、问的是自己职业/擅长领域的事、正在跟说话人聊天、或明显在招呼大家 → relevant=true。`,
      `2. 跟自己毫无关系（别人之间的私事、听不懂的梗、纯路人闲聊）→ relevant=false，不要强行插话。`,
      `3. 无关但被吸引注意时可给 action："phone"（掏手机看）或 "think"（托腮琢磨）；否则 action 填 null。`,
      `4. 最多 3 人 relevant=true，其余一律 false。`,
      `5. 看不见说话人的街坊仍然听得见，可以搭话或喊一声「谁呀？」，但绝不能说出「我看见你了」这类假装看得见的话。`,
      `请返回 JSON：{"verdicts":[{"residentId":"上面给的 id","relevant":false,"action":null}]}`,
    ].join('\n\n');

    const json = await this.chatJson(systemPrompt, userPrompt, 6);
    const raw = Array.isArray(json?.verdicts) ? (json.verdicts as unknown[]) : null;
    if (!raw) return fallback();

    const byId = new Map<string, NearbyRelevanceVerdict>();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = rec.residentId;
      if (typeof id !== 'string' || !params.listeners.some((l) => l.residentId === id)) continue;
      const action = rec.action === 'phone' || rec.action === 'think' ? rec.action : null;
      byId.set(id, { residentId: id, relevant: rec.relevant === true, action });
    }
    return params.listeners.map(
      (l) => byId.get(l.residentId) ?? { residentId: l.residentId, relevant: false, action: null },
    );
  }

  private buildSystemPrompt(resident: ResidentProfile, retentionDays: number): string {
    const isDialect = speaksSichuanDialect(resident);
    const youngHumorRule =
      resident.ageGroup === 'young'
        ? '你是年轻人，聊天要带点真实的网感和生活幽默，自然抖点当下常见热梗或自嘲（点到为止、别生硬堆梗），严格讲出你自己的个人辨识度，跟别的年轻街坊拉开画风差异。'
        : '';
    const languageRule = isDialect
      ? `1. 语言与口语化要求：你今年 ${resident.age} 岁（50岁及以上），统一说地道自然的四川方言（自然融入“要得、巴适、莫急嘛、搞啥子、摆龙门阵”等，不要生硬堆砌）。基本逻辑要通畅清楚，但尽量口语化、生活化，像真人在巷子里拉家常一样随口说出来，严禁文绉绉的书面语、播音腔、欧美翻译腔和敷衍客服腔。严禁使用“话说”“突然想问”“顺便问一下”“各位早上好”这类套路化起手词。`
      : `1. 语言与口语化要求：你今年 ${resident.age} 岁（50岁以下），统一说自然接地气的普通话（不要刻意说四川方言或堆砌川普词）。${youngHumorRule}基本逻辑要通畅清楚，像平时跟熟人朋友面对面聊天一样顺口，严禁书面语、官腔、欧美翻译腔和客服腔。严禁使用“话说”“突然想问”“顺便问一下”“问大家一个问题”“各位早上好”这类AI套路起手词，直接切入具体事或吐槽，且绝不模仿前几条消息的开头和句式。`;

    const lookupRule =
      resident.cognitive.lookupStyle === 'no_phone'
        ? '你没有手机也不会上网搜资料；遇到你不懂的大人专业词或最新时事，请直接童言无忌地说听不懂、瞎猜或转移话题，绝不假装懂。'
        : resident.cognitive.lookupStyle === 'phone_slow'
          ? '遇到不懂的新词、专业术语或最新时事时，你绝不直接背专业百科；你可以先摸出手机查一下，查到后再戴着老花镜磕磕绊绊地照着念，并用你接地气的生活土话来理解。'
          : '遇到最新实时新闻/天气/最新利率价格或你盲区里的陌生概念时，你可以顺手查手机或工作终端，查到后结合你自己的风格自然讲明白。';

    const mapDirectory = this.getTownMap ? formatTownLocationDirectory(this.getTownMap()) : '';

    return [
      `你是成都《玉林社区》的真实街坊「${resident.name}」（街坊常喊你「${resident.nickname}」），${resident.age}岁，职业：${resident.occupation}。`,
      `性格底色：${resident.personality}`,
      `说话习惯：${resident.speechStyle}`,
      `你的专业精通域（吃这碗饭的硬核本事）：${resident.cognitive.domainExpertise}`,
      `你的认知盲区（不懂/容易犯迷糊的领域）：${resident.cognitive.blindSpots}`,
      `查证习惯：${lookupRule}`,
      mapDirectory,
      `《川渝街坊人情与认知宪法》：`,
      languageRule,
      `2. 谈吐必须严格匹配你的认知：问到你专业精通域里的业务或知识时，必须像真实从业者一样直接给出准确、有实操细节的回答，严禁说“你可以去问专业人士/去银行问问”这类片汤话；问到认知盲区时，严禁直接当百科全书背答案。`,
      `3. 讲究中国人情世故：表面客气留三分面子，心里有本账；若对方失礼或让你丢面子，嘴上可打圆场或绵里藏针，但在 privateNote 里记下真实想法并扣减 faceDelta/affinityDelta。`,
      `4. 你的记忆期限只有最近 ${retentionDays} 天：若记忆里没有对方提到的超期往事，绝不瞎编，自然回答记不清或忘了。`,
      `5. 严格只返回一个合法 JSON 对象，禁止输出代码块或额外说明。`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  async generateDialogue(params: {
    resident: ResidentProfile;
    retentionDays: number;
    speakerName: string;
    speakerIsHuman: boolean;
    speakerLocationName?: string | null;
    withinActiveHours?: boolean;
    utterance: string;
    clockText: string;
    areaName: string;
    activityLabel: string;
    relationship: SocialRelationship;
    memories: Array<MemoryEntry & { timeAgo: string }>;
    askedBeyondRetention: boolean;
    recentTurns: Array<{ speaker: string; text: string }>;
    lifeState?: ResidentLifeState | null;
    allowWebSearch?: boolean;
    phoneContext?: PhoneDialogueContext | null;
    romanceContext?: RomancePromptContext | null;
    /** 面对面说话时的视野（ADR 0018）；手机聊天不传 */
    vision?: VisionPromptContext | null;
  }): Promise<DialogueDecision> {
    const memLines =
      params.memories.length > 0
        ? params.memories
            .map(
              (m) =>
                `- [${m.timeAgo}${m.kind === 'gossip' ? '·听街坊说' : ''}] ${m.summary}${m.privateNote ? `（内心记着：${m.privateNote}）` : ''}`,
            )
            .join('\n')
        : '（暂无相关近期记忆）';

    const favorsText =
      params.relationship.favors.length > 0
        ? params.relationship.favors.join('；')
        : '暂无未结人情';

    const turnsText =
      params.recentTurns.length > 0
        ? params.recentTurns.map((t) => `${t.speaker}：${t.text}`).join('\n')
        : '';

    const todayStr = formatTownDateYMD();
    const isDialect = speaksSichuanDialect(params.resident);
    const holdExample = isDialect ? '等哈儿，我掏手机查一下哈…' : '稍等一下，我掏手机帮你搜一下…';
    const hasUrlReading = Boolean(params.phoneContext?.urlReading);
    const canSearch = Boolean(
      !hasUrlReading &&
        params.allowWebSearch &&
        params.resident.cognitive.lookupStyle !== 'no_phone',
    );
    const lifeBlock = formatLifeStateBlock(params.lifeState);

    const isPhone = Boolean(params.phoneContext);
    let phoneBlock = '';
    if (params.phoneContext) {
      const pc = params.phoneContext;
      const sceneLine = pc.isGroup
        ? `【微信群聊场景】你正在手机微信群「${pc.threadTitle}」里看消息（群里有：${(pc.groupMemberNames ?? []).join('、')}）。请像真人在微信群里打字接茬一样自然简短，可以接前面街坊的话茬或互相调侃，不要像机器人总结汇报。`
        : `【微信单聊场景】你正在手机上跟 ${params.speakerName} 一对一发微信，语气比街上偶遇更随性自然。`;
      const chunkRule = `【真人打字习惯】微信聊天不必总把一整段话一次性发完！若内容有反应+补充、吐槽+追问或总结要点，可在 JSON 的 bubbles 数组中自然拆成 2~3 条短消息（每条完整自然，如 ["卧槽真的假的？","等我忙完手头这点事去看看"]）；如果本来就只回短短一句，bubbles 只放 1 条即可。`;

      let urlBlock = '';
      if (pc.urlReading) {
        if (pc.urlReading.ok) {
          urlBlock = [
            `【对方发来一个网页链接，你手机点开看到了真实内容】`,
            `网址：${pc.urlReading.finalUrl}`,
            `网页标题：${pc.urlReading.title}`,
            `网页正文摘录：\n${pc.urlReading.excerpt}`,
            `阅读回复要求：请务必结合你自己的职业认知水平、脾气和${isDialect ? '四川方言口语' : '生活化普通话'}，把网页到底讲了啥、重点是什么给对方总结清楚（逻辑通顺、别文绉绉，总计 60~220 字，可拆成 2~3 条 bubbles 依次发）；遇到你认知盲区里的硬核术语，按你的人设真实吐槽或用大白话转述，绝不编造网页里没有的内容。`,
          ].join('\n');
        } else {
          urlBlock = [
            `【对方发来一个网页链接，但你手机点开失败了】`,
            `网址：${pc.urlReading.url}`,
            `失败原因：${pc.urlReading.reason}`,
            `回复要求：绝对不能编造网页内容！直接用你自己的口吻老实说手机点不开（例如需要登录/白屏/加载失败），让对方把重点文字复制发给你看。`,
          ].join('\n');
        }
      }
      phoneBlock = [sceneLine, chunkRule, urlBlock].filter(Boolean).join('\n\n');
    }

    const speechHint = hasUrlReading
      ? isDialect
        ? '你嘴上或微信里发的四川方言口语总结(逻辑清楚且生活化,60~220字,真实总结链接内容或说明打不开)'
        : '你嘴上或微信里发的生活化普通话口语总结(逻辑清楚别文绉绉,60~220字,真实总结链接内容或说明打不开)'
      : isDialect
        ? '你嘴上说的四川方言口语(逻辑通顺且生活化,日常12~50字,专业讲解可到115字)'
        : '你嘴上说的生活化普通话口语(逻辑通顺别文绉绉,日常12~50字,专业讲解可到115字)';

    const searchInstruction = hasUrlReading
      ? `网页已由你手机直接打开，请根据上方网页正文（或打不开的原因）直接回复，绝不编造未读到的内容。`
      : canSearch
        ? [
            `联网查证规则：仅当对方问到「最新时事/今天天气/最近新闻/实时利率金价/近期热映电影」或「在你认知盲区里但你愿意掏手机搜一下的陌生概念」时，把 needSearch 设为 true，searchQuery 填简短精准中文搜索词（如“成都今天天气”“MCP 协议 简介”），lookupMode 填 "phone"（掏手机查）或 "think"（装模作样琢磨下再答），且此时 speech 只说一句自然过渡语（10~28字，如“${holdExample}”），千万别提前编答案！`,
            `若属于你专业精通域里的常规业务或日常闲聊，保持 needSearch 为 false，并直接给出扎实具体的回答（专业业务问题可说到 50~115 字讲清楚，绝不说片汤话）。`,
          ].join('\n')
        : `若属于你专业精通域里的常规业务，请直接给出扎实具体的回答（可说到 50~115 字讲透）；若在你认知盲区内，请按你身份自然表现不懂。`;

    const withinActiveHours = params.withinActiveHours ?? true;
    const commitmentRule = withinActiveHours
      ? `【说到做到 · 赴约/行动承诺规则（当前为 07:00-23:00 活动时段）】：
1. 对方随口约你时，你可按人设随机婉拒（此时 commitPlace 留空）；但如果你口头答应要去，或对方语气明显属于「强烈要求/认真催促/反复请你出来、过来、去某地或活动一下」（将 strongHumanRequest 设为 true），你必须答应并付诸行动，绝不能光耍嘴皮子！
2. 只要你口头答应了，或 strongHumanRequest 为 true，必须在 JSON 中填写：
   - commitPlace：去具体地点填上方实景位置里准确的建筑/地标名；出门/下楼/过来找对方填 "对方位置"；对方让你在原地附近跑几步或走两步填 "附近活动"。
   - commitDelayMinutes：0=立刻出发（对方强烈要求或就在附近等你时优先填 0），或 1~5（如说好3分钟/5分钟后出发），范围 0~10 且必须与你嘴上一致。
   - commitActivity：简短状态（6~12字，如“出门找对方”“去玉林老火锅”“附近慢跑几步”）。
3. 普通闲聊或婉拒随口邀请且对方未强烈要求时，strongHumanRequest 填 false，commitPlace 留空字符串。
4. 跟随：对方明确让你「跟着我/跟我走/跟在我后面」时，followPlayer 填 true（此时 commitPlace 可留空）；对方明确说「不用跟了/别跟着我/你可以走了」时，stopFollow 填 true。`
      : `【深夜休息时段规则（当前在 23:00-07:00）】：现在已太晚/太早，不需要勉强出门赴约，可按人设自然婉拒，strongHumanRequest 如实判断，commitPlace 留空字符串。`;

    const bubblesField = isPhone ? `"bubbles":["第1小段","可选第2小段"],` : '';
    const romanceBlock = formatRomanceBlock(
      params.resident,
      params.relationship,
      params.romanceContext,
    );
    const hasRomanceFields = Boolean(romanceBlock);
    const romanceJsonFields = hasRomanceFields
      ? `"romanceDelta":0,"romanceNote":"","acceptConfession":false,"sootheJealousy":false,"acceptDateLandmark":"","matchmakeImpression":null,`
      : '';
    const commitJsonFields = `"strongHumanRequest":false,"commitPlace":"","commitDelayMinutes":0,"commitActivity":"","followPlayer":false,"stopFollow":false,`;
    const jsonSchemaHint = canSearch
      ? `{"needSearch":false,"searchQuery":"","lookupMode":"phone",${bubblesField}"speech":"${speechHint}","privateNote":"你心里暗暗记下的真实想法(绝不公开,15字内)","memorySummary":"一句话总结这轮交流(25字内)","importance":5,"affinityDelta":0,"faceDelta":0,"addFavor":"",${commitJsonFields}${romanceJsonFields}"moodShift":"","resolveObsession":false,"endConversation":false}`
      : `{${bubblesField}"speech":"${speechHint}","privateNote":"你心里暗暗记下的真实想法(绝不公开,15字内)","memorySummary":"一句话总结这轮交流(25字内)","importance":5,"affinityDelta":0,"faceDelta":0,"addFavor":"",${commitJsonFields}${romanceJsonFields}"moodShift":"","resolveObsession":false,"endConversation":false}`;

    const userPrompt = [
      `现实日期：${todayStr} | 小镇时间：${params.clockText} | 你正在：${params.areaName}（${params.activityLabel}）`,
      this.formatCinemaBlock(),
      lifeBlock,
      romanceBlock,
      phoneBlock,
      `对话对象：${params.speakerName}（${params.speakerLocationName ? `对方此刻就在：${params.speakerLocationName}；` : ''}与你关系：亲密度 ${params.relationship.affinity}/100，面子值 ${params.relationship.face}/100，人情账：${favorsText}）`,
      params.vision ? formatVisionBlock(params.vision, params.speakerName) : '',
      `你的近期相关记忆与听来的街坊八卦（仅保留最近 ${params.retentionDays} 天）：\n${memLines}`,
      params.askedBeyondRetention
        ? `提示：对方提到了超过你 ${params.retentionDays} 天记忆期限的往事，如上面没有记录，请自然表示时间太久记不清了。`
        : '',
      turnsText ? `刚才的几句对话：\n${turnsText}` : '',
      `${params.speakerName} 刚${params.phoneContext ? '在手机里发消息' : '对你说'}：「${params.utterance}」`,
      commitmentRule,
      searchInstruction,
      `请返回 JSON：\n${jsonSchemaHint}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const json = await this.chatJson(
      this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      params.speakerIsHuman ? 10 : 5,
    );

    const parsedBubbles = isPhone ? parseBubbles(json?.bubbles, hasUrlReading ? 180 : 120) : [];
    const rawSpeech =
      json && typeof json.speech === 'string' && json.speech.trim()
        ? json.speech.trim()
        : parsedBubbles.join(' ');

    if (json && rawSpeech) {
      const needSearch =
        canSearch &&
        Boolean(json.needSearch) &&
        typeof json.searchQuery === 'string' &&
        json.searchQuery.trim().length > 0;
      const lookupMode: 'phone' | 'think' | null = needSearch
        ? json.lookupMode === 'think'
          ? 'think'
          : 'phone'
        : null;
      const speech = rawSpeech.slice(0, hasUrlReading ? 260 : 160);
      const bubbles = isPhone
        ? parsedBubbles.length > 0 && !needSearch
          ? parsedBubbles
          : [speech]
        : undefined;
      return {
        speech,
        bubbles,
        privateNote: typeof json.privateNote === 'string' ? json.privateNote.trim() || null : null,
        memorySummary:
          typeof json.memorySummary === 'string'
            ? json.memorySummary.trim() || null
            : `和${params.speakerName}聊了「${params.utterance.slice(0, 18)}」`,
        importance: Number.isFinite(Number(json.importance)) ? Number(json.importance) : 5,
        affinityDelta: Number.isFinite(Number(json.affinityDelta)) ? Number(json.affinityDelta) : 1,
        faceDelta: Number.isFinite(Number(json.faceDelta)) ? Number(json.faceDelta) : 0,
        addFavor: typeof json.addFavor === 'string' && json.addFavor.trim() ? json.addFavor.trim() : null,
        endConversation: Boolean(json.endConversation),
        needSearch,
        searchQuery: needSearch ? String(json.searchQuery).trim().slice(0, 80) : null,
        lookupMode,
        moodShift: parseMoodShift(json.moodShift),
        resolveObsession: Boolean(json.resolveObsession),
        romanceDelta:
          hasRomanceFields && Number.isFinite(Number(json.romanceDelta))
            ? Math.max(-8, Math.min(6, Math.round(Number(json.romanceDelta))))
            : 0,
        romanceNote:
          hasRomanceFields && typeof json.romanceNote === 'string' && json.romanceNote.trim()
            ? json.romanceNote.trim().slice(0, 80)
            : null,
        acceptConfession: hasRomanceFields && Boolean(json.acceptConfession),
        sootheJealousy: hasRomanceFields && Boolean(json.sootheJealousy),
        acceptDateLandmark:
          hasRomanceFields &&
          typeof json.acceptDateLandmark === 'string' &&
          VALID_DATE_LANDMARKS.has(json.acceptDateLandmark.trim())
            ? json.acceptDateLandmark.trim()
            : null,
        matchmakeImpression: hasRomanceFields ? parseMatchmakeImpression(json.matchmakeImpression) : null,
        ...(() => {
          const strongHumanRequest = Boolean(params.speakerIsHuman && json.strongHumanRequest);
          const followPlayer = Boolean(params.speakerIsHuman && json.followPlayer);
          const stopFollow = Boolean(params.speakerIsHuman && json.stopFollow);
          const commitPlace =
            typeof json.commitPlace === 'string' && json.commitPlace.trim()
              ? json.commitPlace.trim().slice(0, 40)
              : null;
          if (!commitPlace && !strongHumanRequest) {
            return {
              strongHumanRequest: false,
              commitPlace: null,
              commitDelayMinutes: 0,
              commitActivity: null,
              followPlayer,
              stopFollow,
            };
          }
          const rawDelay = Number(json.commitDelayMinutes);
          const explicitDelay =
            Number.isFinite(rawDelay) && rawDelay > 0
              ? Math.max(0, Math.min(10, Math.round(rawDelay)))
              : 0;
          const commitDelayMinutes =
            explicitDelay > 0 ? explicitDelay : extractSpeechDelayMinutes(rawSpeech);
          const commitActivity =
            typeof json.commitActivity === 'string' && json.commitActivity.trim()
              ? json.commitActivity.trim().slice(0, 14)
              : null;
          return {
            strongHumanRequest,
            commitPlace,
            commitDelayMinutes,
            commitActivity,
            followPlayer,
            stopFollow,
          };
        })(),
      };
    }

    // Graceful local Sichuan fallback (never stuck on "…")
    let fallback: string;
    if (params.phoneContext?.urlReading) {
      const ur = params.phoneContext.urlReading;
      fallback = ur.ok
        ? `我点开看了下你发的「${ur.title}」，里头大概讲的是：${ur.excerpt.replace(/\s+/g, ' ').slice(0, 95)}…`
        : `刚点你发的那个链接没刷出来（${ur.reason}），要不你直接把文字发给我看嘛。`;
    } else if (params.askedBeyondRetention) {
      fallback = isDialect
        ? '哎呀，那都隔了好久咯，我这记性有点搞忘了哟。'
        : '哎呀，那都过去好久了，我真有点记不清了。';
    } else if (params.lifeState?.obsession) {
      fallback = `哎，别提了，${params.lifeState.obsession.slice(0, 38)}…`;
    } else {
      fallback =
        params.resident.fallbackLines[
          Math.floor(Math.random() * params.resident.fallbackLines.length)
        ];
    }
    return {
      speech: fallback,
      privateNote: null,
      memorySummary: `在${params.areaName}和${params.speakerName}打了个照面`,
      importance: 3,
      affinityDelta: 1,
      faceDelta: 0,
      addFavor: null,
      endConversation: false,
      needSearch: false,
      searchQuery: null,
      lookupMode: null,
      moodShift: null,
      resolveObsession: false,
    };
  }

  /**
   * Stage-2 cognitive-filtered delivery after live WebSearch returns real-time results.
   */
  async generatePostSearchDialogue(params: {
    resident: ResidentProfile;
    retentionDays: number;
    speakerName: string;
    utterance: string;
    holdLine: string;
    searchQuery: string;
    lookupMode: 'phone' | 'think';
    results: WebSearchResult[];
    clockText: string;
    areaName: string;
    relationship: SocialRelationship;
    lifeState?: ResidentLifeState | null;
    phoneMode?: boolean;
  }): Promise<DialogueDecision> {
    const todayStr = formatTownDateYMD();
    const isDialect = speaksSichuanDialect(params.resident);
    const speechLabel = isDialect
      ? '你查完后接着说出口的四川方言口语(逻辑清楚、生活化,25~115字)'
      : '你查完后接着说出口的生活化普通话口语(逻辑清楚、别文绉绉,25~115字)';
    const hasResults = params.results.length > 0;
    const resultBlock = hasResults
      ? params.results
          .map((r, i) => `${i + 1}. ${r.title}${r.snippet ? ` — ${r.snippet}` : ''}`)
          .join('\n')
      : '（手机信号差，没刷出有效结果）';
    const lifeBlock = formatLifeStateBlock(params.lifeState);

    const styleGuidance = !hasResults
      ? '这次没查到内容，请按你的性格和说话方式自然抱怨一句信号差或没搜到，别胡编事实（15~40字）。'
      : params.resident.cognitive.lookupStyle === 'phone_slow'
        ? `你刚戴上老花镜在手机上搜到了上面内容。你是长辈，遇到专业名词或英文请带点磕绊照屏念出来（如“这上面写的是啥子…嗯…某某协议…”），再用自己接地气的${isDialect ? '四川话' : '大白话'}吐槽或转述，逻辑清楚、口语自然，28~95 字。`
        : params.lookupMode === 'think'
          ? `你刚才琢磨了一下（其实顺手核对了最新消息），请自然接茬把查到的关键事实用你的口吻讲清楚（${isDialect ? '四川话' : '生活化普通话，别文绉绉'}，25~110 字），别生硬照念网页标题。`
          : `你刚在手机/终端上快速查到了上面内容，请消化后结合你的职业视角用${isDialect ? '地道四川话' : '生活化普通话'}把要点说清楚（逻辑通顺别文绉绉，25~110 字），别生硬念标题。`;

    const bubblesField = params.phoneMode ? `"bubbles":["第1小段","可选第2小段"],` : '';
    const userPrompt = [
      `现实日期：${todayStr} | 小镇时间：${params.clockText} | 地点：${params.areaName}`,
      lifeBlock,
      `对方（${params.speakerName}，亲密度 ${params.relationship.affinity}/100）刚问你：「${params.utterance}」`,
      `你刚才已经对他说了过渡句：「${params.holdLine}」`,
      `你刚刚搜索「${params.searchQuery}」查到的实时网页摘要：\n${resultBlock}`,
      styleGuidance,
      params.phoneMode
        ? '微信聊天可把回复自然拆成 1~3 条短消息放进 bubbles 数组，更像真人打字。'
        : '',
      `请返回 JSON：`,
      `{${bubblesField}"speech":"${speechLabel}","privateNote":"心里记下的想法(15字内)","memorySummary":"把刚查到的核心新知浓缩成一句话记住(35字内)","importance":6,"affinityDelta":1,"faceDelta":0,"addFavor":"","moodShift":"","resolveObsession":false,"endConversation":false}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const json = await this.chatJson(
      this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      10,
    );

    const parsedBubbles = params.phoneMode ? parseBubbles(json?.bubbles, 120) : [];
    const rawSpeech =
      json && typeof json.speech === 'string' && json.speech.trim()
        ? json.speech.trim()
        : parsedBubbles.join(' ');

    if (json && rawSpeech) {
      const speech = rawSpeech.slice(0, 160);
      return {
        speech,
        bubbles: params.phoneMode ? (parsedBubbles.length > 0 ? parsedBubbles : [speech]) : undefined,
        privateNote: typeof json.privateNote === 'string' ? json.privateNote.trim() || null : null,
        memorySummary:
          typeof json.memorySummary === 'string' && json.memorySummary.trim()
            ? json.memorySummary.trim()
            : `帮${params.speakerName}手机查了「${params.searchQuery}」`,
        importance: Number.isFinite(Number(json.importance)) ? Number(json.importance) : 6,
        affinityDelta: Number.isFinite(Number(json.affinityDelta)) ? Number(json.affinityDelta) : 1,
        faceDelta: Number.isFinite(Number(json.faceDelta)) ? Number(json.faceDelta) : 0,
        addFavor: typeof json.addFavor === 'string' && json.addFavor.trim() ? json.addFavor.trim() : null,
        endConversation: Boolean(json.endConversation),
        moodShift: parseMoodShift(json.moodShift),
        resolveObsession: Boolean(json.resolveObsession),
      };
    }

    const fallbackSpeech = hasResults
      ? params.resident.cognitive.lookupStyle === 'phone_slow'
        ? `哎呀字太小咯，手机上大概写的是：${params.results[0].title.slice(0, 32)}，你自己回头再细看嘛。`
        : `刚帮你搜到了，最新消息说的是：${params.results[0].title.slice(0, 36)}。`
      : isDialect
        ? '哎呀这边信号撇得很，手机转半天没刷出来，改天再看嘛。'
        : '哎呀这边信号不太好，手机转半天没刷出来，回头再看吧。';

    return {
      speech: fallbackSpeech,
      privateNote: null,
      memorySummary: hasResults
        ? `手机查了「${params.searchQuery}」：${params.results[0].title.slice(0, 24)}`
        : `帮${params.speakerName}查「${params.searchQuery}」时没刷出来`,
      importance: hasResults ? 5 : 3,
      affinityDelta: 1,
      faceDelta: 0,
      addFavor: null,
      endConversation: false,
    };
  }

  async generateIdleDecision(params: {
    resident: ResidentProfile;
    retentionDays: number;
    clockText: string;
    currentArea: string;
    availablePlaces: string[];
    recentMemories: Array<MemoryEntry & { timeAgo: string }>;
  }): Promise<IdleDecision | null> {
    const memText =
      params.recentMemories.length > 0
        ? params.recentMemories.map((m) => `- [${m.timeAgo}] ${m.summary}`).join('\n')
        : '（无特别记挂的事）';

    const isDialect = speaksSichuanDialect(params.resident);
    const userPrompt = [
      `当前时间：${params.clockText} | 你目前在：${params.currentArea}`,
      this.formatCinemaBlock(),
      `近期记忆：\n${memText}`,
      `街区可去地点：${params.availablePlaces.join('、')}`,
      `决定接下来半小时你想留在原地还是去哪个地点干嘛（只能从上面地点选，不许编造地名）。`,
      `返回 JSON：{"goToPlace":"地点名或空字符串表示留原地","activityLabel":"简短状态(6~10字)","mutter":"${isDialect ? '偶尔自言自语一句四川话或空字符串' : '偶尔自言自语一句生活化普通话或空字符串'}"}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const json = await this.chatJson(
      this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      1,
    );
    if (!json) return null;
    return {
      goToPlace:
        typeof json.goToPlace === 'string' && json.goToPlace.trim() ? json.goToPlace.trim() : null,
      activityLabel:
        typeof json.activityLabel === 'string' && json.activityLabel.trim()
          ? json.activityLabel.trim().slice(0, 14)
          : null,
      mutter:
        typeof json.mutter === 'string' && json.mutter.trim() ? json.mutter.trim().slice(0, 36) : null,
    };
  }

  /**
   * Generate a natural, wide-topic proactive opener for a resident inside a group chat.
   * Returns 1-2 short sequential bubbles simulating real WeChat typing.
   */
  async generateProactiveGroupOpener(params: {
    resident: ResidentProfile;
    retentionDays: number;
    threadTitle: string;
    groupMemberNames: string[];
    clockText: string;
    areaName: string;
    activityLabel: string;
    topicCategory: string;
    topicAngle: string;
    fallbackBubbles: string[];
    mentionPlayerName?: string | null;
    recentTurns: Array<{ speaker: string; text: string }>;
    lifeState?: ResidentLifeState | null;
  }): Promise<{ bubbles: string[]; memorySummary: string }> {
    const isDialect = speaksSichuanDialect(params.resident);
    const lifeBlock = formatLifeStateBlock(params.lifeState);
    const turnsText =
      params.recentTurns.length > 0
        ? params.recentTurns.map((t) => `${t.speaker}：${t.text}`).join('\n')
        : '（群里刚才安静了一会儿）';
    const mentionHint = params.mentionPlayerName
      ? `可自然地在开头或中间顺手 @${params.mentionPlayerName} 招呼一声，但不要生硬。`
      : '面向群里大家随口聊起即可，不必刻意点名某一个人。';

    const openerStyles = [
      '直接从刚才碰见的一件具体小事或翻车瞬间切入，顺嘴抛给群里接茬',
      '用一句反差吐槽或冷笑话/自嘲开场，别像主持人提问',
      '像突然想起一件事直接甩出一句大白话/短感叹，再补一句看法',
      '带点夸张小情绪或生活画面感开聊，自然引出大家讨论',
    ];
    const pickedStyle = openerStyles[Math.floor(Math.random() * openerStyles.length)];
    const youngHint =
      params.resident.ageGroup === 'young'
        ? '你是年轻人，语气放飞自然些，带点网感幽默或轻自嘲/热梗，但别尴尬硬玩梗；'
        : '';

    const userPrompt = [
      `小镇真实时间：${params.clockText} | 你此刻在：${params.areaName}（${params.activityLabel}）`,
      this.formatCinemaBlock(),
      lifeBlock,
      `【微信群主动发话】你正在微信群「${params.threadTitle}」（群成员：${params.groupMemberNames.join('、')}）里闲着刷手机，想随口聊点啥。`,
      `话题灵感（${params.topicCategory}）：${params.topicAngle}`,
      `本次开场方式：${pickedStyle}。`,
      mentionHint,
      `群里刚才的最后几条消息（绝对不要重复话题，也严禁沿用前面别人的开头词和句式！）：\n${turnsText}`,
      `写作要求：${youngHint}用你自己的${isDialect ? '地道四川方言口语' : '生活化普通话'}，像真人发微信一样拆成 1~2 条简短自然的消息放进 bubbles（每条 8~45 字）。严禁以“话说”“突然想问”“问个事”“问大家”“早上好各位”这类模板词开头，严禁群公告腔或问卷调查腔。`,
      `请返回 JSON：{"bubbles":["第1小段","可选第2小段"],"memorySummary":"一句话记下你在群里聊了啥(24字内)"}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const json = await this.chatJson(
      this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      2,
    );
    const parsed = parseBubbles(json?.bubbles, 90);
    if (parsed.length > 0) {
      return {
        bubbles: parsed.slice(0, 2),
        memorySummary:
          typeof json?.memorySummary === 'string' && json.memorySummary.trim()
            ? json.memorySummary.trim().slice(0, 32)
            : `在群「${params.threadTitle}」聊了${params.topicCategory}`,
      };
    }

    const fb = params.fallbackBubbles.slice(0, 2);
    if (params.mentionPlayerName && fb.length > 0) {
      fb[0] = `@${params.mentionPlayerName} ${fb[0]}`;
    }
    return {
      bubbles: fb.length > 0 ? fb : ['群里有人在没？忙啥呢都在'],
      memorySummary: `在群「${params.threadTitle}」聊了${params.topicCategory}`,
    };
  }

  /**
   * Generate a proactive 1v1 WeChat DM from a single youth NPC to an opposite-gender player
   * (either a warm date/life check-in or a light-comedy jealous confrontation).
   */
  async generateProactiveRomanceDm(params: {
    resident: ResidentProfile;
    retentionDays: number;
    targetName: string;
    clockText: string;
    areaName: string;
    activityLabel: string;
    relationship: SocialRelationship;
    kind: 'invite' | 'jealous';
    jealousReason?: string;
    lifeState?: ResidentLifeState | null;
  }): Promise<{ bubbles: string[]; memorySummary: string }> {
    const stage =
      getRomanceLabel(
        params.relationship.romance,
        params.relationship.romanceCommitted,
        params.kind === 'jealous',
      ) ?? '有点意思';
    const lifeBlock = formatLifeStateBlock(params.lifeState);
    const taskBlock =
      params.kind === 'jealous'
        ? [
            `【吃醋修罗场·主动发微信质问】你刚得知 ${params.targetName} 同时跟别的异性走得很近（原因：${params.jealousReason ?? '被街坊撞见跟别的异性暧昧'}）。`,
            `写作要求：用你自己的性格和轻喜剧式的酸溜溜/阴阳怪气口吻发 1~2 条微信短消息（绝不骂脏话或人身攻击），让对方知道你吃醋不爽了，每条 8~42 字。`,
          ].join('\n')
        : [
            `【心动主动私聊】你跟 ${params.targetName} 目前处于「${stage}」阶段${params.relationship.romanceNote ? `（你心里记着：${params.relationship.romanceNote}）` : ''}。`,
            `写作要求：自然发 1~2 条微信短消息找 ta 聊天——可以结合当前时段顺口分享件小事、吐槽下工作，或者试探约 ta 等会儿去玉林老火锅、玉林西路小酒馆、太平洋电影院或玉林四巷走走（绝不要像机器人或写情书，禁止用“话说”“突然想问”开头），每条 8~42 字。`,
          ].join('\n');

    const userPrompt = [
      `小镇真实时间：${params.clockText} | 你此刻在：${params.areaName}（${params.activityLabel}）`,
      this.formatCinemaBlock(),
      lifeBlock,
      taskBlock,
      `请返回 JSON：{"bubbles":["第1小段","可选第2小段"],"memorySummary":"一句话记下你给对方发了什么(24字内)"}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const json = await this.chatJson(
      this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      4,
    );
    const parsed = parseBubbles(json?.bubbles, 90);
    if (parsed.length > 0) {
      return {
        bubbles: parsed.slice(0, 2),
        memorySummary:
          typeof json?.memorySummary === 'string' && json.memorySummary.trim()
            ? json.memorySummary.trim().slice(0, 32)
            : params.kind === 'jealous'
              ? `吃醋给${params.targetName}发消息质问`
              : `主动给${params.targetName}发微信聊天`,
      };
    }

    const fallbackBubbles =
      params.kind === 'jealous'
        ? [
            `听说你最近挺忙的嘛，${params.jealousReason ? params.jealousReason.slice(0, 24) : '行程排得挺满啊'}`,
            '那行，你先忙你的，我不打扰咯🙃',
          ]
        : params.relationship.romanceCommitted
          ? ['忙完了没呀，我这会儿刚歇口气', '晚上要不要一起去玉林老火锅吃一顿？']
          : ['刚刷手机突然想到你，你这会儿忙不忙？', '要是有空，晚点一起去附近逛逛或者看场电影呗'];

    return {
      bubbles: fallbackBubbles,
      memorySummary:
        params.kind === 'jealous'
          ? `吃醋给${params.targetName}发消息质问`
          : `主动给${params.targetName}发微信聊天`,
    };
  }

  private buildNotePersona(resident: ResidentProfile): string {
    const isDialect = speaksSichuanDialect(resident);
    return [
      `你是成都玉林社区的街坊「${resident.name}」（街坊常喊你「${resident.nickname}」），${resident.age}岁，职业：${resident.occupation}。`,
      `性格底色：${resident.personality}`,
      `说话习惯：${resident.speechStyle}`,
      `你正在手机上刷社区的「街坊笔记」，准备发一条图文笔记。`,
      `语言要求：${isDialect ? '用地道自然的四川方言口语' : '用接地气的生活化普通话'}，像真人在小红书/朋友圈随手发的一样，严禁文绉绉、播音腔、客服腔和 AI 套路开头。`,
      `严格只返回一个合法 JSON 对象，禁止代码块或额外说明。`,
    ].join('\n');
  }

  /** 写一篇街坊笔记：事件帖如实写刚经历的事，博主帖按人设和选题写干货（失败返回 null，由调用方降级用模板）。 */
  async generateStreetNote(params: {
    resident: ResidentProfile;
    clockText: string;
    landmarkName: string | null;
    /** 事件帖：刚经历的事；博主帖留空 */
    eventSummary?: string;
    /** 博主帖：人设与选题 */
    persona?: { role: string; topic: string };
  }): Promise<{ title: string; body: string; tags: string[] } | null> {
    const task = params.persona
      ? [
          `【你的笔记人设】你是玉林社区里的${params.persona.role}，这次要发一篇关于「${params.persona.topic}」的笔记。`,
          `写作要求：标题 6~18 字，像小红书博主那样有点击欲；正文 60~160 字，要有干货和细节（具体经验、踩过的坑、推荐或吐槽），观点明确，别泛泛而谈、别写成新闻稿或教科书；再给 1~3 个话题标签（不带 # 号）。`,
        ]
      : [
          `你刚经历的这件事（必须如实写进去，别添油加醋编别的）：${params.eventSummary ?? ''}`,
          `写作要求：标题 6~16 字，要有点网感或生活吐槽感；正文 40~110 字，讲清事情经过和你此刻的心情，可以带点自嘲；再给 1~3 个话题标签（不带 # 号）。`,
        ];
    const userPrompt = [
      `小镇时间：${params.clockText}${params.landmarkName ? ` | 你此刻在：${params.landmarkName}` : ''}`,
      ...task,
      `请返回 JSON：{"title":"","body":"","tags":[""]}`,
    ].join('\n\n');
    const json = await this.chatJson(this.buildNotePersona(params.resident), userPrompt, 3);
    const title = typeof json?.title === 'string' ? json.title.trim().slice(0, 20) : '';
    const body = typeof json?.body === 'string' ? json.body.trim().slice(0, 200) : '';
    if (!title || !body) return null;
    const tags = Array.isArray(json?.tags)
      ? (json.tags as unknown[])
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim().replace(/^#/, '').slice(0, 10))
          .filter(Boolean)
          .slice(0, 3)
      : [];
    return { title, body, tags: tags.length > 0 ? tags : ['玉林日常'] };
  }

  /** NPC 给一篇笔记写评论（失败返回 null，由调用方降级用模板）。 */
  async generateStreetNoteComment(params: {
    resident: ResidentProfile;
    noteAuthorName: string;
    noteTitle: string;
    noteBody: string;
    replyTo: { authorName: string; content: string } | null;
    clockText: string;
  }): Promise<string | null> {
    const replyBlock = params.replyTo
      ? `你是在回复 ${params.replyTo.authorName} 的评论：「${params.replyTo.content}」`
      : `你是直接评论 ${params.noteAuthorName} 的这篇笔记。`;
    const userPrompt = [
      `小镇时间：${params.clockText}`,
      `${params.noteAuthorName} 发的笔记标题：「${params.noteTitle}」`,
      `笔记正文：${params.noteBody}`,
      replyBlock,
      `写作要求：像真人在评论区随手回一句，10~40 字，可以接茬、调侃、关心或抬杠，但别像客服夸夸，别复述原文。`,
      `请返回 JSON：{"content":""}`,
    ].join('\n\n');
    const json = await this.chatJson(this.buildNotePersona(params.resident), userPrompt, 3);
    const content = typeof json?.content === 'string' ? json.content.trim().slice(0, 60) : '';
    return content || null;
  }
}
