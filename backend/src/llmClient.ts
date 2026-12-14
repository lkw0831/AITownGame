import {
  BODY_CONDITION_LABELS,
  MOOD_LABELS,
  formatTownDateYMD,
  formatTownLocationDirectory,
  getRomanceLabel,
  speaksSichuanDialect,
  type MoodKind,
  type NowShowingMovie,
  type ResidentGestureKind,
  type ResidentProfile,
  type TownMap,
} from '@aitown/shared';
import type { MemoryEntry, ResidentLifeState, SocialRelationship } from './residentMemory.js';
import type { UrlReadResult } from './urlReader.js';

export type LlmTier = 'routine' | 'chat';
export type LlmLane = 'human' | 'background';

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
  /** Optional dedicated Dialogue LLM (chat tier); empty fields inherit from behavior LLM above. */
  chatBaseUrl?: string;
  chatApiKey?: string;
  chatModel?: string;
  /** Background/routine lane max concurrency (default 2). */
  maxConcurrent?: number;
  /** Human-interaction lane max concurrency (default 2). */
  maxChatConcurrent?: number;
  timeoutMs?: number;
}

export interface ResolvedLlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  chatBaseUrl: string;
  chatApiKey: string;
  chatModel: string;
}

export interface LlmCallMetrics {
  timestamp: number;
  residentId?: string;
  triggerKind: string;
  tier: LlmTier;
  model: string;
  promptTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  thinkingTokens: number;
  completionTokens: number;
  latencyMs: number;
  ok: boolean;
  error?: string;
  usedNativeTools?: boolean;
  toolNames?: string[];
}

export interface LlmCacheStatsSnapshot {
  calls: number;
  promptTokens: number;
  cacheHitTokens: number;
  thinkingTokens: number;
  completionTokens: number;
  hitRate: number;
  avgLatencyMs: number;
  byTier: Record<LlmTier, { calls: number; promptTokens: number; cacheHitTokens: number; hitRate: number }>;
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

export type ResidentMicroAction =
  | { type: 'stop' }
  | { type: 'turn'; target: string }
  | { type: 'gesture'; gesture: ResidentGestureKind }
  | { type: 'walkTo'; target: string }
  | { type: 'sit'; target?: string };

export interface DialogueDecision {
  speech: string;
  /** Optional 1-3 short sequential phone chat bubbles (single LLM call, zero extra tokens). */
  bubbles?: string[];
  /** Ordered embodied micro-actions emitted via perform_turn. */
  actions?: ResidentMicroAction[];
  privateNote: string | null;
  memorySummary: string | null;
  importance: number;
  affinityDelta: number;
  faceDelta: number;
  addFavor: string | null;
  endConversation: boolean;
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

export interface ChatTurnMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export type AgentToolStepResult =
  | {
      kind: 'perform_turn';
      decision: DialogueDecision;
      metrics: LlmCallMetrics | null;
      usedNativeTools: boolean;
    }
  | {
      kind: 'phone_search';
      query: string;
      holdSpeech: string;
      lookupMode: 'phone' | 'think';
      assistantMessage: ChatTurnMessage;
      toolCallId: string | null;
      metrics: LlmCallMetrics | null;
      usedNativeTools: boolean;
    }
  | {
      kind: 'walk_and_observe';
      target: string;
      holdSpeech: string;
      reason: string;
      assistantMessage: ChatTurnMessage;
      toolCallId: string | null;
      metrics: LlmCallMetrics | null;
      usedNativeTools: boolean;
    };

export interface IdleDecision {
  goToPlace: string | null;
  activityLabel: string | null;
  mutter: string | null;
  actions?: ResidentMicroAction[];
}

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
  /** 统一感知帧摘要，供听众批量海选直读 */
  perceptionSummary?: string;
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

export interface NearbyRelevanceVerdict {
  residentId: string;
  relevant: boolean;
  /** 无关但被吸引注意时的小动作；null = 没动作 */
  action: 'phone' | 'think' | null;
}

const VALID_MOODS: ReadonlySet<string> = new Set<MoodKind>([
  'happy',
  'calm',
  'annoyed',
  'upset',
  'angry',
  'exhausted',
]);

const VALID_GESTURES: ReadonlySet<string> = new Set<ResidentGestureKind>(['nod', 'wave', 'shake']);

const VALID_DATE_LANDMARKS: ReadonlySet<string> = new Set([
  'lm_hotpot_1f_hall',
  'lm_hotpot_2f_vip',
  'lm_mall_2f_cinema',
  'lm_teahouse_mj1',
  'lm_plaza_center',
]);

type ThinkingFieldKey = 'thinking' | 'enable_thinking' | 'reasoning_effort';

const ALL_THINKING_KEYS: ThinkingFieldKey[] = ['thinking', 'enable_thinking', 'reasoning_effort'];

const THINKING_KEY_VALUES: Record<ThinkingFieldKey, unknown> = {
  thinking: { type: 'disabled' },
  enable_thinking: false,
  reasoning_effort: 'none',
};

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

/**
 * Unified 3-tool schema sent identically for all 20 residents to preserve 100% prompt-cache prefix sharing.
 * Individual constraints (e.g. no_phone, phone chat disabling face-to-face micro-actions) are enforced
 * by resident profile rules and the backend ActionRunner.
 */
const RESIDENT_AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'perform_turn',
      description:
        '结束本轮思考，同时执行有序物理微动作、说出台词/发微信气泡并结算人情关系、情绪、赴约或跟随状态。',
      parameters: {
        type: 'object',
        properties: {
          actions: {
            type: 'array',
            description:
              '按先后执行的微动作队列（最多4项）。面对面可用 stop/turn/gesture/walkTo/sit；手机微聊仅可使用 walkTo（用于赴约）或留空。',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['stop', 'turn', 'gesture', 'walkTo', 'sit'] },
                target: {
                  type: 'string',
                  description: '对象名或地点名（如对方花名、地标名、"对方位置"、"附近活动"）',
                },
                gesture: { type: 'string', enum: ['nod', 'wave', 'shake'] },
              },
              required: ['type'],
            },
          },
          speech: { type: 'string', description: '嘴上说出的自然口语台词（纯动作不开口可留空）' },
          bubbles: {
            type: 'array',
            items: { type: 'string' },
            description: '仅微信/手机聊天可用：自然拆成 1~3 条短消息',
          },
          privateNote: { type: 'string', description: '内心暗记真实想法（绝不公开，15字内）' },
          memorySummary: { type: 'string', description: '一句话总结本轮（25字内）' },
          importance: { type: 'integer', description: '重要度 1~10' },
          affinityDelta: { type: 'integer', description: '亲密度变化 -10~10' },
          faceDelta: { type: 'integer', description: '面子值变化 -10~10' },
          addFavor: { type: 'string', description: '新增人情账（无则留空）' },
          endConversation: { type: 'boolean' },
          moodShift: {
            type: 'string',
            enum: ['', 'happy', 'calm', 'annoyed', 'upset', 'angry', 'exhausted'],
          },
          resolveObsession: { type: 'boolean' },
          strongHumanRequest: { type: 'boolean' },
          commitPlace: { type: 'string' },
          commitDelayMinutes: { type: 'integer' },
          commitActivity: { type: 'string' },
          followPlayer: { type: 'boolean' },
          stopFollow: { type: 'boolean' },
          romanceDelta: { type: 'integer' },
          romanceNote: { type: 'string' },
          acceptConfession: { type: 'boolean' },
          sootheJealousy: { type: 'boolean' },
          acceptDateLandmark: { type: 'string' },
          matchmakeImpression: {
            type: 'object',
            properties: {
              targetName: { type: 'string' },
              romanceDelta: { type: 'integer' },
              note: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'phone_search',
      description:
        '掏手机联网查实时新闻、天气、利率、新词或盲区信息。无手机居民禁止调用。调用后系统返回搜索结果并继续本轮思考。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '简短精准中文搜索词' },
          holdSpeech: { type: 'string', description: '掏手机前说的一句自然过渡语（10~28字）' },
          lookupMode: { type: 'string', enum: ['phone', 'think'] },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'walk_and_observe',
      description:
        '仅当你想亲自走过去看一眼（目标40米内，如看看门口谁来了、去看某店铺情况或走近对方确认）时调用。走近后系统返回新视野供你继续决定。',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: '要走过去看的人名或地标名' },
          holdSpeech: { type: 'string', description: '起身走过去时顺口嘀咕或说的一句短话（可选）' },
          reason: { type: 'string', description: '走过去看的目的（10字内）' },
        },
        required: ['target'],
      },
    },
  },
] as const;

const TOWN_CONSTITUTION_STATIC = [
  `《成都玉林社区街坊认知、人情、视野与行动宪法》：`,
  `1. 真实口语与人设边界：严格按你个人档案的年龄、方言/普通话归属、职业与性格说话。逻辑通顺且生活化，像真人在巷子里随口聊天；严禁书面语、播音腔、官腔、欧美翻译腔、敷衍客服腔，严禁使用“话说”“突然想问”“顺便问一下”“问大家一个问题”“各位早上好”等套路起手词。`,
  `2. 专业精通与认知盲区：问到你专业精通域里的实务问题时，直接给出准确、有实操细节的回答，严禁推诿“去问专业人士”；问到认知盲区或最新实时信息时，绝不硬背百科，可按你的查证习惯调用 phone_search 查证或如实表现不懂。`,
  `3. 人情世故与双轨记忆：表面留三分面子，心里有本账；若对方失礼或让你丢面子，嘴上可打圆场或绵里藏针，在 privateNote 记录真实想法并调整 faceDelta/affinityDelta。记忆期限受年龄档案限制，超期往事未在记忆里出现时自然说记不清，绝不瞎编。`,
  `4. 真实视野铁律：只说你此刻真看得见的人和事；感知帧标明看不见（背对/隔墙/太远）的对象绝不能假装看见。若好奇谁来了或附近动静，可调用 walk_and_observe 走过去看一眼再反应。`,
  `5. 说到做到与赴约/跟随：07:00-23:00 活动时段内，口头答应去某地或对方强烈催促（strongHumanRequest=true）时，必须如实填写 commitPlace（准确地标名/"对方位置"/"附近活动"）、commitDelayMinutes（0~10，与嘴上一致）和 commitActivity；23:00-07:00 深夜可自然婉拒并留空 commitPlace。明确要求跟着走设 followPlayer=true，让停跟设 stopFollow=true。`,
  `6. 情感演化与克制分寸：单身且开放恋爱的街坊与异性真人互动时，按对方是否戳中心动点填写 romanceDelta（-6~+6）与 romanceNote；吃醋冷淡期不可给正分，仅对方真诚哄你才设 sootheJealousy=true；心动度>=75 且对方认真表白可设 acceptConfession=true；答应约会可填 acceptDateLandmark（lm_hotpot_2f_vip/lm_mall_2f_cinema/lm_teahouse_mj1/lm_plaza_center）；他人帮忙撮合可填 matchmakeImpression。`,
  `7. 手机微信微聊规范：在微信单聊/群聊中可自然将回复拆成 1~3 条短消息填入 bubbles；此时你正在看手机，不要下发面对面的 stop/turn/gesture/sit 动作（答应出门赴约时可用 walkTo 或 commitPlace）。收到网页链接并已读正文时，严格按正文总结绝不编造。`,
  `8. 统一行动工具规范：`,
  `   - perform_turn（主工具，结束本轮）：一次返回有序微动作 actions（stop/turn/gesture[nod|wave|shake]/walkTo/sit）、台词 speech（或微信 bubbles）及全部关系/情绪/赴约/跟随/情感结算字段。`,
  `   - phone_search（查证工具）：仅查实时新闻/天气/利率/热映/盲区新词；无手机居民严禁调用。调用后等待系统回传结果再做下一轮发言。`,
  `   - walk_and_observe（移动观察工具）：仅在目标40米内且你想亲自走过去确认情况时调用；系统会在你走近后回传新视野供你接着反应。`,
  `   - 若当前通道未启用原生工具调用，请直接返回单个合法 JSON（严禁代码块或多余说明）：使用 {"tool":"perform_turn","args":{...}}、{"tool":"phone_search","args":{"query":"...","holdSpeech":"...","lookupMode":"phone"}} 或 {"tool":"walk_and_observe","args":{"target":"...","holdSpeech":"...","reason":"..."}}。`,
].join('\n');

interface QueuedTask<T> {
  priority: number;
  run: () => Promise<T>;
  resolve: (v: T) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

function makeAbortError(): Error {
  const err = new Error('LLM request aborted');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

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

export function parseMicroActions(raw: unknown, isPhone: boolean): ResidentMicroAction[] {
  if (!Array.isArray(raw)) return [];
  const out: ResidentMicroAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const type = typeof rec.type === 'string' ? rec.type.trim() : '';
    if (isPhone && type !== 'walkTo') continue;
    if (type === 'stop') {
      out.push({ type: 'stop' });
    } else if (type === 'turn') {
      const target = typeof rec.target === 'string' ? rec.target.trim().slice(0, 40) : '';
      if (target) out.push({ type: 'turn', target });
    } else if (type === 'gesture') {
      const gesture = typeof rec.gesture === 'string' ? rec.gesture.trim() : '';
      if (VALID_GESTURES.has(gesture)) {
        out.push({ type: 'gesture', gesture: gesture as ResidentGestureKind });
      }
    } else if (type === 'walkTo') {
      const target = typeof rec.target === 'string' ? rec.target.trim().slice(0, 40) : '';
      if (target) out.push({ type: 'walkTo', target });
    } else if (type === 'sit') {
      const target = typeof rec.target === 'string' ? rec.target.trim().slice(0, 40) : '';
      out.push(target ? { type: 'sit', target } : { type: 'sit' });
    }
    if (out.length >= 4) break;
  }
  return out;
}

export function extractSpeechDelayMinutes(text: string): number {
  const m = text.match(/(\d{1,2}|[一二两三四五六七八九十])\s*分钟/);
  if (!m) return 0;
  const raw = m[1];
  const val = /^\d+$/.test(raw) ? Number(raw) : (CN_DIGIT_MAP[raw] ?? 0);
  return Number.isFinite(val) ? Math.max(0, Math.min(10, Math.round(val))) : 0;
}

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

function formatRomanceDynamicBlock(
  resident: ResidentProfile,
  rel: SocialRelationship,
  ctx?: RomancePromptContext | null,
): string {
  if (!resident.romanceOpen || !ctx) return '';
  const nowMs = ctx.nowMs ?? Date.now();
  const lines: string[] = [];
  if (ctx.eligible) {
    const isJealous = rel.jealousUntilMs > nowMs;
    const stage = getRomanceLabel(rel.romance, rel.romanceCommitted, isJealous) ?? '普通异性街坊';
    lines.push(
      `【与当前对方的情感状态】阶段：${stage}（心动度 ${rel.romance}/100${rel.romanceCommitted ? '，已正式恋爱' : ''}${rel.jealousyStrikes > 0 ? `，曾抓包吃醋${rel.jealousyStrikes}次` : ''}）${rel.romanceNote ? `；内心印象：${rel.romanceNote}` : ''}`,
    );
    if (isJealous) {
      lines.push(`吃醋冷淡期：心里很酸，请带醋意或阴阳怪气回应（不人身攻击），仅对方真诚道歉才设 sootheJealousy=true。`);
    } else if (rel.romanceCommitted) {
      lines.push(`恋爱中：已是男女朋友，相处自然带点亲昵、撒娇或拌嘴，别油腻。`);
    } else if (rel.romance >= 75) {
      lines.push(`表白窗口已开启：对方若认真表白可害羞答应并设 acceptConfession=true。`);
    }
  }
  if (ctx.candidatePlayerNames && ctx.candidatePlayerNames.length > 0) {
    lines.push(
      `【街坊撮合感知】若对方夸奖或撮合以下异性街坊之一（${ctx.candidatePlayerNames.join('、')}）且你感兴趣，填写 matchmakeImpression。`,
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
  return `【此刻心境与近况】${parts.join(' ｜ ')}`;
}

export function formatVisionBlock(v: VisionPromptContext, speakerName?: string): string {
  const lines = v.sightings.map(
    (s) =>
      `- ${s.name}（${Math.max(1, Math.round(s.distanceM))}m，你${s.bearing}，${s.action}${s.facingMe ? '，面朝你' : '，没朝向你'}）`,
  );
  return [
    `【此刻视野】`,
    lines.length > 0 ? lines.join('\n') : '（眼前没有任何人）',
    v.moreCount > 0 ? `更远处还有 ${v.moreCount} 个人影。` : '',
    speakerName
      ? v.speakerVisible
        ? `${speakerName}就在你眼前。`
        : `你看不见${speakerName}（${v.speakerHiddenReason ?? '没注意'}），严禁假装看见。`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function extractUsage(data: Record<string, unknown>): {
  promptTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  thinkingTokens: number;
  completionTokens: number;
} {
  const usage = (data.usage && typeof data.usage === 'object'
    ? (data.usage as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const promptDetails = (usage.prompt_tokens_details && typeof usage.prompt_tokens_details === 'object'
    ? (usage.prompt_tokens_details as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const completionDetails = (usage.completion_tokens_details &&
  typeof usage.completion_tokens_details === 'object'
    ? (usage.completion_tokens_details as Record<string, unknown>)
    : {}) as Record<string, unknown>;

  const promptTokens = Number(usage.prompt_tokens ?? 0) || 0;
  const cacheHitTokens =
    Number(promptDetails.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0) || 0;
  const cacheMissTokens =
    Number(usage.prompt_cache_miss_tokens ?? Math.max(0, promptTokens - cacheHitTokens)) || 0;
  const thinkingTokens =
    Number(completionDetails.reasoning_tokens ?? usage.reasoning_tokens ?? 0) || 0;
  const completionTokens = Number(usage.completion_tokens ?? 0) || 0;

  return { promptTokens, cacheHitTokens, cacheMissTokens, thinkingTokens, completionTokens };
}

/**
 * OpenAI-compatible dual-tier LLM client for AITownGame:
 * - Dual-tier routing: `routine` (behavior/autonomy flash model) vs `chat` (dedicated dialogue LLM; blank inherits routine)
 * - Inverted prompt-cache prefix: 100% byte-identical town static prefix + constitution + 3-tool spec across all 20 residents
 * - Isolated concurrency lanes (2 human-interaction slots + 2 background slots) with AbortSignal cancellation
 * - Per-field thinking-disable negotiation (`thinking`, `enable_thinking`, `reasoning_effort`)
 * - Native Function Calling for 3 composite tools with automatic same-schema JSON fallback
 */
export class ResidentLlmClient {
  private baseUrl: string;
  private apiKey: string;
  private model: string;
  private chatBaseUrl: string;
  private chatApiKey: string;
  private chatModel: string;
  private maxBgConcurrent: number;
  private maxHumanConcurrent: number;
  private timeoutMs: number;

  private humanActive = 0;
  private humanQueue: Array<QueuedTask<unknown>> = [];
  private bgActive = 0;
  private bgQueue: Array<QueuedTask<unknown>> = [];

  private thinkingFieldsCache = new Map<string, ThinkingFieldKey[]>();
  private nativeToolsUnsupported = new Set<string>();
  private cachedTownPrefixKey = '';
  private cachedTownPrefix = '';
  private residentProfileCache = new Map<string, string>();

  private getCinemaMovies?: () => NowShowingMovie[];
  private getTownMap?: () => TownMap;
  private metricsListener?: (metrics: LlmCallMetrics) => void;

  private stats = {
    calls: 0,
    promptTokens: 0,
    cacheHitTokens: 0,
    thinkingTokens: 0,
    completionTokens: 0,
    totalLatencyMs: 0,
    byTier: {
      routine: { calls: 0, promptTokens: 0, cacheHitTokens: 0 },
      chat: { calls: 0, promptTokens: 0, cacheHitTokens: 0 },
    },
  };

  constructor(config?: LlmConfig) {
    this.baseUrl = (config?.baseUrl ?? process.env.LLM_BASE_URL ?? '').replace(/\/+$/, '');
    this.apiKey = config?.apiKey ?? process.env.LLM_API_KEY ?? '';
    this.model = config?.model ?? process.env.LLM_MODEL ?? 'hy4flash-free';
    this.chatBaseUrl = (config?.chatBaseUrl ?? process.env.LLM_CHAT_BASE_URL ?? '').replace(/\/+$/, '');
    this.chatApiKey = config?.chatApiKey ?? process.env.LLM_CHAT_API_KEY ?? '';
    this.chatModel = config?.chatModel ?? process.env.LLM_CHAT_MODEL ?? '';
    this.maxBgConcurrent = Math.max(1, config?.maxConcurrent ?? 2);
    this.maxHumanConcurrent = Math.max(1, config?.maxChatConcurrent ?? 2);
    this.timeoutMs = config?.timeoutMs ?? 15_000;
  }

  get enabled(): boolean {
    return Boolean(this.baseUrl && this.apiKey && this.model);
  }

  get chatConfigured(): boolean {
    return Boolean(this.chatBaseUrl || this.chatApiKey || this.chatModel);
  }

  getConfig(): ResolvedLlmConfig {
    return {
      baseUrl: this.baseUrl,
      apiKey: this.apiKey,
      model: this.model,
      chatBaseUrl: this.chatBaseUrl,
      chatApiKey: this.chatApiKey,
      chatModel: this.chatModel,
    };
  }

  updateConfig(next: Partial<ResolvedLlmConfig>): void {
    if (typeof next.baseUrl === 'string') this.baseUrl = next.baseUrl.trim().replace(/\/+$/, '');
    if (typeof next.apiKey === 'string') this.apiKey = next.apiKey.trim();
    if (typeof next.model === 'string') this.model = next.model.trim();
    if (typeof next.chatBaseUrl === 'string') {
      this.chatBaseUrl = next.chatBaseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof next.chatApiKey === 'string') this.chatApiKey = next.chatApiKey.trim();
    if (typeof next.chatModel === 'string') this.chatModel = next.chatModel.trim();
    this.thinkingFieldsCache.clear();
    this.nativeToolsUnsupported.clear();
  }

  resolveEndpoint(tier: LlmTier): { baseUrl: string; apiKey: string; model: string } {
    if (tier === 'chat') {
      return {
        baseUrl: this.chatBaseUrl || this.baseUrl,
        apiKey: this.chatApiKey || this.apiKey,
        model: this.chatModel || this.model,
      };
    }
    return { baseUrl: this.baseUrl, apiKey: this.apiKey, model: this.model };
  }

  setCinemaMoviesProvider(provider: () => NowShowingMovie[]): void {
    this.getCinemaMovies = provider;
  }

  setTownMapProvider(provider: () => TownMap): void {
    this.getTownMap = provider;
    this.cachedTownPrefixKey = '';
  }

  setMetricsListener(listener: (metrics: LlmCallMetrics) => void): void {
    this.metricsListener = listener;
  }

  getCacheStats(): LlmCacheStatsSnapshot {
    const rate = (hit: number, prompt: number) =>
      prompt > 0 ? Math.round((hit / prompt) * 1000) / 10 : 0;
    return {
      calls: this.stats.calls,
      promptTokens: this.stats.promptTokens,
      cacheHitTokens: this.stats.cacheHitTokens,
      thinkingTokens: this.stats.thinkingTokens,
      completionTokens: this.stats.completionTokens,
      hitRate: rate(this.stats.cacheHitTokens, this.stats.promptTokens),
      avgLatencyMs:
        this.stats.calls > 0 ? Math.round(this.stats.totalLatencyMs / this.stats.calls) : 0,
      byTier: {
        routine: {
          ...this.stats.byTier.routine,
          hitRate: rate(this.stats.byTier.routine.cacheHitTokens, this.stats.byTier.routine.promptTokens),
        },
        chat: {
          ...this.stats.byTier.chat,
          hitRate: rate(this.stats.byTier.chat.cacheHitTokens, this.stats.byTier.chat.promptTokens),
        },
      },
    };
  }

  private recordMetrics(m: LlmCallMetrics): void {
    this.stats.calls += 1;
    this.stats.promptTokens += m.promptTokens;
    this.stats.cacheHitTokens += m.cacheHitTokens;
    this.stats.thinkingTokens += m.thinkingTokens;
    this.stats.completionTokens += m.completionTokens;
    this.stats.totalLatencyMs += m.latencyMs;
    const bucket = this.stats.byTier[m.tier];
    bucket.calls += 1;
    bucket.promptTokens += m.promptTokens;
    bucket.cacheHitTokens += m.cacheHitTokens;
    this.metricsListener?.(m);
  }

  private formatCinemaBlock(): string {
    const movies = this.getCinemaMovies?.() ?? [];
    if (movies.length === 0) return '';
    const list = movies
      .map((m) => `《${m.title}》${m.score ? `（${m.score}分）` : ''}`)
      .join('、');
    return `【太平洋电影院门口大屏热映】：${list}`;
  }

  /**
   * Section ①: 100% byte-identical town-wide static prefix shared across all 20 residents.
   * Placed first in system prompt so upstream prefix cache hits across different NPCs.
   */
  private getTownStaticPrefix(): string {
    const map = this.getTownMap?.();
    const mapKey = map
      ? `${map.meta.townName}|diorama|${map.landmarks.length}|${map.buildings.length}`
      : 'no-map';
    if (this.cachedTownPrefixKey === mapKey && this.cachedTownPrefix) {
      return this.cachedTownPrefix;
    }
    const mapDirectory = map ? formatTownLocationDirectory(map) : '';
    this.cachedTownPrefix = [mapDirectory, TOWN_CONSTITUTION_STATIC].filter(Boolean).join('\n\n');
    this.cachedTownPrefixKey = mapKey;
    return this.cachedTownPrefix;
  }

  /**
   * Section ②: Per-resident static profile (immutable across turns).
   */
  private getResidentStaticProfile(resident: ResidentProfile, retentionDays: number): string {
    const cacheKey = `${resident.id}|${retentionDays}`;
    const hit = this.residentProfileCache.get(cacheKey);
    if (hit) return hit;

    const isDialect = speaksSichuanDialect(resident);
    const youngHumorRule =
      resident.ageGroup === 'young'
        ? '你是年轻人，带真实网感与轻幽默自嘲（点到为止、别硬堆梗），保持个人辨识度。'
        : '';
    const languageLine = isDialect
      ? `语言归属：今年 ${resident.age} 岁（50岁及以上），统一说地道自然的四川方言（如“要得、巴适、莫急嘛、搞啥子、摆龙门阵”等，不生硬堆砌）。`
      : `语言归属：今年 ${resident.age} 岁（50岁以下），统一说自然接地气的生活化普通话（不刻意堆川普词）。${youngHumorRule}`;

    const lookupRule =
      resident.cognitive.lookupStyle === 'no_phone'
        ? '你没有手机也不会上网搜资料，严禁调用 phone_search；遇到不懂的大人专业词或时事，直接童言无忌地说听不懂、瞎猜或转移话题。'
        : resident.cognitive.lookupStyle === 'phone_slow'
          ? '遇到不懂的新词、术语或最新时事时，可调用 phone_search 查一下，查到后戴老花镜磕绊照屏念并用接地气土话理解。'
          : '遇到最新实时新闻/天气/利率/热映电影或盲区新词时，可顺手调用 phone_search 查证后按自己的风格自然讲明白。';

    const lines = [
      `【你的街坊身份档案】`,
      `姓名：${resident.name}（街坊常喊「${resident.nickname}」），${resident.age}岁，职业：${resident.occupation}。`,
      `性格底色：${resident.personality}`,
      `说话习惯：${resident.speechStyle}`,
      languageLine,
      `专业精通域：${resident.cognitive.domainExpertise}`,
      `认知盲区：${resident.cognitive.blindSpots}`,
      `查证与工具权限：${lookupRule}`,
      resident.romanceOpen && resident.romancePreference
        ? `单身恋爱观：${resident.romancePreference}`
        : '',
      `记忆保留期限：最近 ${retentionDays} 天（超期未记录的往事如实说记不清）。`,
    ].filter(Boolean);

    const profile = lines.join('\n');
    this.residentProfileCache.set(cacheKey, profile);
    return profile;
  }

  /**
   * Inverted System Prompt = ① Town-Wide Shared Static Prefix + ② Resident Static Profile.
   */
  buildSystemPrompt(resident: ResidentProfile, retentionDays: number): string {
    return `${this.getTownStaticPrefix()}\n\n${this.getResidentStaticProfile(resident, retentionDays)}`;
  }

  private withThinkingKeys(
    payload: Record<string, unknown>,
    keys: ThinkingFieldKey[],
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...payload };
    for (const k of keys) {
      out[k] = THINKING_KEY_VALUES[k];
    }
    return out;
  }

  /**
   * Per-field thinking-disable negotiation:
   * - Sends all 3 fields first; if gateway rejects with 400/422, drops only rejected keys or probes individually
   *   and caches the winning subset per `baseUrl|model` (instead of all-or-nothing stripping).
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

    const cached = this.thinkingFieldsCache.get(cacheKey);
    if (cached) {
      return send(this.withThinkingKeys(payload, cached));
    }

    const firstRes = await send(this.withThinkingKeys(payload, ALL_THINKING_KEYS));
    if (firstRes.status !== 400 && firstRes.status !== 422) {
      if (firstRes.ok) this.thinkingFieldsCache.set(cacheKey, [...ALL_THINKING_KEYS]);
      return firstRes;
    }

    const errText = await firstRes.text().catch(() => '');
    // If tools caused the 400/422, return a synthetic response so caller handles tool fallback cleanly
    if (payload.tools && /tool|function_call/i.test(errText) && !/think|reasoning/i.test(errText)) {
      return new Response(errText, { status: firstRes.status, statusText: firstRes.statusText });
    }

    const rejected = ALL_THINKING_KEYS.filter((k) => errText.includes(k));
    const candidates: ThinkingFieldKey[][] = [];
    if (rejected.length > 0 && rejected.length < ALL_THINKING_KEYS.length) {
      candidates.push(ALL_THINKING_KEYS.filter((k) => !rejected.includes(k)));
    }
    candidates.push(['enable_thinking'], ['thinking'], ['reasoning_effort'], []);

    const tried = new Set<string>([ALL_THINKING_KEYS.join(',')]);
    let lastRes: Response = new Response(errText, {
      status: firstRes.status,
      statusText: firstRes.statusText,
    });
    for (const subset of candidates) {
      if (signal.aborted) throw makeAbortError();
      const sig = subset.join(',');
      if (tried.has(sig)) continue;
      tried.add(sig);
      const res = await send(this.withThinkingKeys(payload, subset));
      if (res.status !== 400 && res.status !== 422) {
        if (res.ok) this.thinkingFieldsCache.set(cacheKey, subset);
        return res;
      }
      lastRes = res;
    }
    this.thinkingFieldsCache.set(cacheKey, []);
    return lastRes;
  }

  async testConnection(override?: {
    tier?: LlmTier;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }): Promise<{ ok: boolean; latencyMs: number; preview?: string; error?: string }> {
    const tier: LlmTier = override?.tier === 'chat' ? 'chat' : 'routine';
    const fallback = this.resolveEndpoint(tier);
    const baseUrl = (override?.baseUrl?.trim() || fallback.baseUrl).replace(/\/+$/, '');
    const apiKey = (override?.apiKey?.trim() || fallback.apiKey).trim();
    const model = (override?.model?.trim() || fallback.model).trim();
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

  private enqueue<T>(
    lane: LlmLane,
    priority: number,
    run: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) return Promise.reject(makeAbortError());
    return new Promise<T>((resolve, reject) => {
      const queue = lane === 'human' ? this.humanQueue : this.bgQueue;
      const task: QueuedTask<unknown> = {
        priority,
        run,
        resolve: resolve as (v: unknown) => void,
        reject,
        signal,
      };
      if (signal) {
        const onAbort = () => {
          const idx = queue.indexOf(task);
          if (idx >= 0) {
            queue.splice(idx, 1);
            reject(makeAbortError());
          }
        };
        task.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }
      queue.push(task);
      queue.sort((a, b) => b.priority - a.priority);
      this.pumpLane(lane);
    });
  }

  private pumpLane(lane: LlmLane): void {
    const isHuman = lane === 'human';
    const queue = isHuman ? this.humanQueue : this.bgQueue;
    const limit = isHuman ? this.maxHumanConcurrent : this.maxBgConcurrent;
    while ((isHuman ? this.humanActive : this.bgActive) < limit && queue.length > 0) {
      const task = queue.shift()!;
      if (task.signal && task.onAbort) {
        task.signal.removeEventListener('abort', task.onAbort);
      }
      if (task.signal?.aborted) {
        task.reject(makeAbortError());
        continue;
      }
      if (isHuman) this.humanActive += 1;
      else this.bgActive += 1;

      task
        .run()
        .then(task.resolve, task.reject)
        .finally(() => {
          if (isHuman) this.humanActive -= 1;
          else this.bgActive -= 1;
          this.pumpLane(lane);
        });
    }
  }

  private combineSignals(external?: AbortSignal, timeoutMs = this.timeoutMs): {
    signal: AbortSignal;
    cleanup: () => void;
  } {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const signal = external
      ? AbortSignal.any([external, timeoutController.signal])
      : timeoutController.signal;
    return {
      signal,
      cleanup: () => clearTimeout(timer),
    };
  }

  private async chatJson(params: {
    systemPrompt: string;
    userPrompt: string;
    tier: LlmTier;
    lane: LlmLane;
    priority: number;
    triggerKind: string;
    residentId?: string;
    maxTokens?: number;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<{ json: Record<string, unknown> | null; metrics: LlmCallMetrics | null }> {
    const endpoint = this.resolveEndpoint(params.tier);
    if (!endpoint.baseUrl || !endpoint.apiKey || !endpoint.model) {
      return { json: null, metrics: null };
    }
    return this.enqueue(
      params.lane,
      params.priority,
      async () => {
        const start = Date.now();
        const { signal, cleanup } = this.combineSignals(params.signal);
        try {
          const res = await this.postChatCompletion(
            endpoint.baseUrl,
            endpoint.apiKey,
            {
              model: endpoint.model,
              messages: [
                { role: 'system', content: params.systemPrompt },
                { role: 'user', content: params.userPrompt },
              ],
              temperature: params.temperature ?? 0.72,
              max_tokens: params.maxTokens ?? 768,
            },
            signal,
          );
          const latencyMs = Date.now() - start;
          if (!res.ok) {
            const errBody = await res.text().catch(() => '');
            const metrics: LlmCallMetrics = {
              timestamp: Date.now(),
              residentId: params.residentId,
              triggerKind: params.triggerKind,
              tier: params.tier,
              model: endpoint.model,
              promptTokens: 0,
              cacheHitTokens: 0,
              cacheMissTokens: 0,
              thinkingTokens: 0,
              completionTokens: 0,
              latencyMs,
              ok: false,
              error: `HTTP ${res.status}: ${errBody.slice(0, 120)}`,
            };
            this.recordMetrics(metrics);
            return { json: null, metrics };
          }
          const data = (await res.json()) as Record<string, unknown>;
          const usage = extractUsage(data);
          const choices = Array.isArray(data.choices)
            ? (data.choices as Array<{ message?: { content?: string } }>)
            : [];
          const content = choices[0]?.message?.content ?? '';
          const parsed = extractJsonObject(content);
          const metrics: LlmCallMetrics = {
            timestamp: Date.now(),
            residentId: params.residentId,
            triggerKind: params.triggerKind,
            tier: params.tier,
            model: endpoint.model,
            ...usage,
            latencyMs,
            ok: Boolean(parsed),
            error: parsed ? undefined : 'invalid_json',
          };
          this.recordMetrics(metrics);
          return { json: parsed, metrics };
        } catch (err) {
          if (params.signal?.aborted) throw makeAbortError();
          const metrics: LlmCallMetrics = {
            timestamp: Date.now(),
            residentId: params.residentId,
            triggerKind: params.triggerKind,
            tier: params.tier,
            model: endpoint.model,
            promptTokens: 0,
            cacheHitTokens: 0,
            cacheMissTokens: 0,
            thinkingTokens: 0,
            completionTokens: 0,
            latencyMs: Date.now() - start,
            ok: false,
            error: err instanceof Error ? err.message : 'request_failed',
          };
          this.recordMetrics(metrics);
          return { json: null, metrics };
        } finally {
          cleanup();
        }
      },
      params.signal,
    );
  }

  /**
   * Unified 3-tool ReAct step (`perform_turn` | `phone_search` | `walk_and_observe`).
   * Tries native OpenAI Function Calling first; if gateway rejects `tools` with 400/422,
   * caches that endpoint as JSON-mode and retries seamlessly with identical 3-tool semantics.
   */
  async runAgentToolStep(params: {
    resident: ResidentProfile;
    retentionDays: number;
    messages: ChatTurnMessage[];
    tier: LlmTier;
    lane: LlmLane;
    priority: number;
    triggerKind: string;
    speakerName: string;
    speakerIsHuman: boolean;
    utterance: string;
    areaName: string;
    isPhone: boolean;
    hasUrlReading: boolean;
    allowWebSearch: boolean;
    allowWalkObserve: boolean;
    hasRomanceFields: boolean;
    signal?: AbortSignal;
  }): Promise<AgentToolStepResult | null> {
    const endpoint = this.resolveEndpoint(params.tier);
    if (!endpoint.baseUrl || !endpoint.apiKey || !endpoint.model) return null;
    const endpointKey = `${endpoint.baseUrl}|${endpoint.model}`;
    const systemPrompt = this.buildSystemPrompt(params.resident, params.retentionDays);

    return this.enqueue(
      params.lane,
      params.priority,
      async () => {
        const start = Date.now();
        const { signal, cleanup } = this.combineSignals(params.signal, Math.max(this.timeoutMs, 18_000));
        const tryNative = !this.nativeToolsUnsupported.has(endpointKey);

        try {
          const fullMessages: ChatTurnMessage[] = [
            { role: 'system', content: systemPrompt },
            ...params.messages,
          ];

          let res: Response;
          let usedNativeTools = tryNative;

          if (tryNative) {
            res = await this.postChatCompletion(
              endpoint.baseUrl,
              endpoint.apiKey,
              {
                model: endpoint.model,
                messages: fullMessages,
                tools: RESIDENT_AGENT_TOOLS,
                tool_choice: 'required',
                temperature: 0.72,
                max_tokens: 900,
              },
              signal,
            );
            if (res.status === 400 || res.status === 422) {
              this.nativeToolsUnsupported.add(endpointKey);
              usedNativeTools = false;
              res = await this.postChatCompletion(
                endpoint.baseUrl,
                endpoint.apiKey,
                {
                  model: endpoint.model,
                  messages: this.adaptMessagesForJsonFallback(fullMessages),
                  temperature: 0.72,
                  max_tokens: 900,
                },
                signal,
              );
            }
          } else {
            res = await this.postChatCompletion(
              endpoint.baseUrl,
              endpoint.apiKey,
              {
                model: endpoint.model,
                messages: this.adaptMessagesForJsonFallback(fullMessages),
                temperature: 0.72,
                max_tokens: 900,
              },
              signal,
            );
          }

          const latencyMs = Date.now() - start;
          if (!res.ok) {
            const errBody = await res.text().catch(() => '');
            this.recordMetrics({
              timestamp: Date.now(),
              residentId: params.resident.id,
              triggerKind: params.triggerKind,
              tier: params.tier,
              model: endpoint.model,
              promptTokens: 0,
              cacheHitTokens: 0,
              cacheMissTokens: 0,
              thinkingTokens: 0,
              completionTokens: 0,
              latencyMs,
              ok: false,
              usedNativeTools,
              error: `HTTP ${res.status}: ${errBody.slice(0, 120)}`,
            });
            return null;
          }

          const data = (await res.json()) as Record<string, unknown>;
          const usage = extractUsage(data);
          const choices = Array.isArray(data.choices)
            ? (data.choices as Array<{
                message?: {
                  content?: string | null;
                  tool_calls?: Array<{
                    id?: string;
                    type?: string;
                    function?: { name?: string; arguments?: string };
                  }>;
                };
              }>)
            : [];
          const msg = choices[0]?.message;

          let toolName = 'perform_turn';
          let toolArgs: Record<string, unknown> | null = null;
          let toolCallId: string | null = null;
          let assistantMessage: ChatTurnMessage = { role: 'assistant', content: msg?.content ?? '' };

          const firstCall = Array.isArray(msg?.tool_calls) ? msg.tool_calls[0] : undefined;
          if (firstCall?.function?.name) {
            toolName = firstCall.function.name.trim();
            toolCallId = firstCall.id ?? `call_${Date.now()}`;
            toolArgs = extractJsonObject(firstCall.function.arguments ?? '{}');
            assistantMessage = {
              role: 'assistant',
              content: msg?.content ?? null,
              tool_calls: [
                {
                  id: toolCallId,
                  type: 'function',
                  function: {
                    name: toolName,
                    arguments: firstCall.function.arguments ?? '{}',
                  },
                },
              ],
            };
          } else if (typeof msg?.content === 'string' && msg.content.trim()) {
            const parsed = extractJsonObject(msg.content);
            if (parsed) {
              if (
                typeof parsed.tool === 'string' &&
                parsed.args &&
                typeof parsed.args === 'object'
              ) {
                toolName = parsed.tool.trim();
                toolArgs = parsed.args as Record<string, unknown>;
              } else {
                toolName = 'perform_turn';
                toolArgs = parsed;
              }
            }
          }

          if (!toolArgs) {
            this.recordMetrics({
              timestamp: Date.now(),
              residentId: params.resident.id,
              triggerKind: params.triggerKind,
              tier: params.tier,
              model: endpoint.model,
              ...usage,
              latencyMs,
              ok: false,
              usedNativeTools,
              error: 'empty_tool_args',
            });
            return null;
          }

          const metrics: LlmCallMetrics = {
            timestamp: Date.now(),
            residentId: params.resident.id,
            triggerKind: params.triggerKind,
            tier: params.tier,
            model: endpoint.model,
            ...usage,
            latencyMs,
            ok: true,
            usedNativeTools,
            toolNames: [toolName],
          };
          this.recordMetrics(metrics);

          // Gate phone_search by resident capability & allowWebSearch
          if (
            toolName === 'phone_search' &&
            params.allowWebSearch &&
            params.resident.cognitive.lookupStyle !== 'no_phone' &&
            typeof toolArgs.query === 'string' &&
            toolArgs.query.trim()
          ) {
            const isDialect = speaksSichuanDialect(params.resident);
            const defaultHold = isDialect
              ? '等哈儿，我掏手机帮你查一下哈…'
              : '稍等一下，我掏手机帮你搜一下…';
            const holdSpeech =
              typeof toolArgs.holdSpeech === 'string' && toolArgs.holdSpeech.trim()
                ? toolArgs.holdSpeech.trim().slice(0, 48)
                : defaultHold;
            const lookupMode: 'phone' | 'think' =
              toolArgs.lookupMode === 'think' ? 'think' : 'phone';
            return {
              kind: 'phone_search',
              query: toolArgs.query.trim().slice(0, 80),
              holdSpeech,
              lookupMode,
              assistantMessage,
              toolCallId,
              metrics,
              usedNativeTools,
            };
          }

          // Gate walk_and_observe by channel & budget flag
          if (
            toolName === 'walk_and_observe' &&
            params.allowWalkObserve &&
            !params.isPhone &&
            typeof toolArgs.target === 'string' &&
            toolArgs.target.trim()
          ) {
            const holdSpeech =
              typeof toolArgs.holdSpeech === 'string' && toolArgs.holdSpeech.trim()
                ? toolArgs.holdSpeech.trim().slice(0, 40)
                : '';
            const reason =
              typeof toolArgs.reason === 'string' && toolArgs.reason.trim()
                ? toolArgs.reason.trim().slice(0, 20)
                : '过去看一眼';
            return {
              kind: 'walk_and_observe',
              target: toolArgs.target.trim().slice(0, 40),
              holdSpeech,
              reason,
              assistantMessage,
              toolCallId,
              metrics,
              usedNativeTools,
            };
          }

          const decision = this.parsePerformTurnDecision(toolArgs, {
            speakerName: params.speakerName,
            speakerIsHuman: params.speakerIsHuman,
            utterance: params.utterance,
            isPhone: params.isPhone,
            hasUrlReading: params.hasUrlReading,
            hasRomanceFields: params.hasRomanceFields,
          });
          if (!decision) return null;

          return {
            kind: 'perform_turn',
            decision,
            metrics,
            usedNativeTools,
          };
        } catch (err) {
          if (params.signal?.aborted) throw makeAbortError();
          this.recordMetrics({
            timestamp: Date.now(),
            residentId: params.resident.id,
            triggerKind: params.triggerKind,
            tier: params.tier,
            model: endpoint.model,
            promptTokens: 0,
            cacheHitTokens: 0,
            cacheMissTokens: 0,
            thinkingTokens: 0,
            completionTokens: 0,
            latencyMs: Date.now() - start,
            ok: false,
            usedNativeTools: tryNative,
            error: err instanceof Error ? err.message : 'agent_step_failed',
          });
          return null;
        } finally {
          cleanup();
        }
      },
      params.signal,
    );
  }

  private adaptMessagesForJsonFallback(messages: ChatTurnMessage[]): Array<{ role: string; content: string }> {
    return messages.map((m) => {
      if (m.role === 'tool') {
        return { role: 'user', content: `【工具执行回执】\n${m.content ?? ''}` };
      }
      if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
        const tc = m.tool_calls[0];
        return {
          role: 'assistant',
          content: JSON.stringify({
            tool: tc.function.name,
            args: extractJsonObject(tc.function.arguments) ?? {},
          }),
        };
      }
      return { role: m.role, content: m.content ?? '' };
    });
  }

  private parsePerformTurnDecision(
    json: Record<string, unknown>,
    ctx: {
      speakerName: string;
      speakerIsHuman: boolean;
      utterance: string;
      isPhone: boolean;
      hasUrlReading: boolean;
      hasRomanceFields: boolean;
    },
  ): DialogueDecision | null {
    const parsedBubbles = ctx.isPhone ? parseBubbles(json.bubbles, ctx.hasUrlReading ? 180 : 120) : [];
    const rawSpeech =
      typeof json.speech === 'string' && json.speech.trim()
        ? json.speech.trim()
        : parsedBubbles.join(' ');
    const actions = parseMicroActions(json.actions, ctx.isPhone);
    if (!rawSpeech && actions.length === 0) return null;

    const speech = rawSpeech.slice(0, ctx.hasUrlReading ? 260 : 160);
    const bubbles = ctx.isPhone
      ? parsedBubbles.length > 0
        ? parsedBubbles
        : speech
          ? [speech]
          : undefined
      : undefined;

    const strongHumanRequest = Boolean(ctx.speakerIsHuman && json.strongHumanRequest);
    const followPlayer = Boolean(ctx.speakerIsHuman && json.followPlayer);
    const stopFollow = Boolean(ctx.speakerIsHuman && json.stopFollow);
    let commitPlace =
      typeof json.commitPlace === 'string' && json.commitPlace.trim()
        ? json.commitPlace.trim().slice(0, 40)
        : null;
    if (!commitPlace && ctx.isPhone) {
      const walkAction = actions.find((a) => a.type === 'walkTo');
      if (walkAction && walkAction.type === 'walkTo') commitPlace = walkAction.target;
    }

    const rawDelay = Number(json.commitDelayMinutes);
    const explicitDelay =
      Number.isFinite(rawDelay) && rawDelay > 0
        ? Math.max(0, Math.min(10, Math.round(rawDelay)))
        : 0;
    const commitDelayMinutes =
      commitPlace || strongHumanRequest
        ? explicitDelay > 0
          ? explicitDelay
          : extractSpeechDelayMinutes(rawSpeech)
        : 0;
    const commitActivity =
      (commitPlace || strongHumanRequest) &&
      typeof json.commitActivity === 'string' &&
      json.commitActivity.trim()
        ? json.commitActivity.trim().slice(0, 14)
        : null;

    return {
      speech,
      bubbles,
      actions,
      privateNote: typeof json.privateNote === 'string' ? json.privateNote.trim() || null : null,
      memorySummary:
        typeof json.memorySummary === 'string' && json.memorySummary.trim()
          ? json.memorySummary.trim().slice(0, 48)
          : ctx.utterance
            ? `和${ctx.speakerName}聊了「${ctx.utterance.slice(0, 18)}」`
            : null,
      importance: Number.isFinite(Number(json.importance)) ? Number(json.importance) : 5,
      affinityDelta: Number.isFinite(Number(json.affinityDelta)) ? Number(json.affinityDelta) : 1,
      faceDelta: Number.isFinite(Number(json.faceDelta)) ? Number(json.faceDelta) : 0,
      addFavor:
        typeof json.addFavor === 'string' && json.addFavor.trim() ? json.addFavor.trim() : null,
      endConversation: Boolean(json.endConversation),
      moodShift: parseMoodShift(json.moodShift),
      resolveObsession: Boolean(json.resolveObsession),
      romanceDelta:
        ctx.hasRomanceFields && Number.isFinite(Number(json.romanceDelta))
          ? Math.max(-8, Math.min(6, Math.round(Number(json.romanceDelta))))
          : 0,
      romanceNote:
        ctx.hasRomanceFields && typeof json.romanceNote === 'string' && json.romanceNote.trim()
          ? json.romanceNote.trim().slice(0, 80)
          : null,
      acceptConfession: ctx.hasRomanceFields && Boolean(json.acceptConfession),
      sootheJealousy: ctx.hasRomanceFields && Boolean(json.sootheJealousy),
      acceptDateLandmark:
        ctx.hasRomanceFields &&
        typeof json.acceptDateLandmark === 'string' &&
        VALID_DATE_LANDMARKS.has(json.acceptDateLandmark.trim())
          ? json.acceptDateLandmark.trim()
          : null,
      matchmakeImpression: ctx.hasRomanceFields
        ? parseMatchmakeImpression(json.matchmakeImpression)
        : null,
      strongHumanRequest,
      commitPlace,
      commitDelayMinutes,
      commitActivity,
      followPlayer,
      stopFollow,
    };
  }

  /**
   * Build Section ③ (own life summary) + Section ④ (frozen partner & memory block) + Section ⑤ (volatile perception frame).
   */
  buildDialogueUserPrompt(params: {
    resident: ResidentProfile;
    retentionDays: number;
    lifeSummary?: string | null;
    speakerName: string;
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
    allowWalkObserve?: boolean;
    phoneContext?: PhoneDialogueContext | null;
    romanceContext?: RomancePromptContext | null;
    vision?: VisionPromptContext | null;
    perceptionFrameText?: string | null;
  }): string {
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
    const hasUrlReading = Boolean(params.phoneContext?.urlReading);
    const canSearch = Boolean(
      !hasUrlReading &&
        params.allowWebSearch &&
        params.resident.cognitive.lookupStyle !== 'no_phone',
    );
    const lifeBlock = formatLifeStateBlock(params.lifeState);
    const romanceBlock = formatRomanceDynamicBlock(
      params.resident,
      params.relationship,
      params.romanceContext,
    );

    let phoneBlock = '';
    if (params.phoneContext) {
      const pc = params.phoneContext;
      const sceneLine = pc.isGroup
        ? `【微信群聊场景】微信群「${pc.threadTitle}」（成员：${(pc.groupMemberNames ?? []).join('、')}）。自然简短接茬，别像机器人总结。`
        : `【微信单聊场景】正在手机上与 ${params.speakerName} 一对一发微信。`;

      let urlBlock = '';
      if (pc.urlReading) {
        urlBlock = pc.urlReading.ok
          ? [
              `【对方发来的网页已打开】网址：${pc.urlReading.finalUrl}`,
              `标题：${pc.urlReading.title}`,
              `正文摘录：\n${pc.urlReading.excerpt}`,
              `请用你的${isDialect ? '四川方言口语' : '生活化普通话'}把要点总结清楚（60~220字，可拆成 2~3 条 bubbles），绝不编造正文没有的内容。`,
            ].join('\n')
          : `【网页打开失败】网址：${pc.urlReading.url}，原因：${pc.urlReading.reason}。老实说打不开，绝不编造内容。`;
      }
      phoneBlock = [sceneLine, urlBlock].filter(Boolean).join('\n');
    }

    const withinActiveHours = params.withinActiveHours ?? true;
    const channelHint = params.phoneContext
      ? `当前通道：手机微信（可填 bubbles 拆 1~3 条短消息；actions 仅在答应赴约时填 walkTo，禁止 stop/turn/gesture/sit）。`
      : `当前通道：当面互动（可按需组合 actions 如 turn/gesture/walkTo/sit，并配合 speech 开口；${params.allowWalkObserve ? '想走过去看某目标可调 walk_and_observe；' : ''}禁止填 bubbles）。`;
    const searchHint = canSearch
      ? `需要查实时外部信息或盲区新词时优先调用 phone_search，否则直接调用 perform_turn 回复。`
      : `请直接调用 perform_turn 完成本轮回应。`;

    // Strictly ordered: ③ Own life summary -> ④ Frozen partner/memories -> ⑤ Volatile Perception Frame
    return [
      params.lifeSummary ? `【你近期的生活主线】\n${params.lifeSummary}` : '',
      `【对话对象与近期记忆】\n对象：${params.speakerName}（${params.speakerLocationName ? `此刻在：${params.speakerLocationName}；` : ''}亲密度 ${params.relationship.affinity}/100，面子值 ${params.relationship.face}/100，人情账：${favorsText}）\n近期记忆：\n${memLines}`,
      romanceBlock,
      `【此刻感知帧】\n现实日期：${todayStr} | 小镇时间：${params.clockText}（${withinActiveHours ? '活动时段' : '深夜休息时段'}） | 你的位置：${params.areaName}（${params.activityLabel}）`,
      this.formatCinemaBlock(),
      lifeBlock,
      params.perceptionFrameText ?? (params.vision ? formatVisionBlock(params.vision, params.speakerName) : ''),
      phoneBlock,
      params.askedBeyondRetention
        ? `提示：对方提到了超过你 ${params.retentionDays} 天记忆期限的往事，如上面未记录请自然说记不清。`
        : '',
      turnsText ? `刚才的几句对话：\n${turnsText}` : '',
      `${params.speakerName} 刚${params.phoneContext ? '在手机里发消息' : '对你说'}：「${params.utterance}」`,
      `${channelHint} ${searchHint}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  buildFallbackDialogueDecision(params: {
    resident: ResidentProfile;
    speakerName: string;
    areaName: string;
    askedBeyondRetention: boolean;
    lifeState?: ResidentLifeState | null;
    phoneContext?: PhoneDialogueContext | null;
  }): DialogueDecision {
    const isDialect = speaksSichuanDialect(params.resident);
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
      bubbles: params.phoneContext ? [fallback] : undefined,
      actions: [],
      privateNote: null,
      memorySummary: `在${params.areaName}和${params.speakerName}打了个照面`,
      importance: 3,
      affinityDelta: 1,
      faceDelta: 0,
      addFavor: null,
      endConversation: false,
      moodShift: null,
      resolveObsession: false,
    };
  }

  /**
   * Batch relevance screening for nearby 12m loud speech (always uses `routine` flash model in `human` lane for fast turn-around).
   */
  async judgeNearbyRelevance(params: {
    speakerName: string;
    utterance: string;
    clockText: string;
    listeners: NearbyListener[];
    signal?: AbortSignal;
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
          `- ${l.residentId}｜${l.nickname}（${l.occupation}）｜在${l.areaName}（${l.activityLabel}）｜亲密度 ${l.affinity}｜距离 ${Math.max(1, Math.round(l.distanceM))}m｜${l.talkingToSpeaker ? '正与对方聊天' : '未在聊'}｜${l.seesSpeaker ? '看得见说话人' : `看不见（${l.speakerHiddenReason ?? '没注意'}）`}${l.perceptionSummary ? `｜感知：${l.perceptionSummary}` : ''}`,
      )
      .join('\n');
    const systemPrompt = `${this.getTownStaticPrefix()}\n\n你是成都玉林社区的街坊群像裁判。请基于每位听众的真实视野、状态与关系，快速判断大声说话跟谁有关。严格只返回一个合法 JSON。`;
    const userPrompt = [
      `小镇时间：${params.clockText}`,
      `${params.speakerName}大声说：「${params.utterance}」`,
      `听见这句话的街坊：\n${roster}`,
      `判断标准：`,
      `1. 点到自己名字/身份、问的是自己职业领域、正在跟对方聊、或明显招呼大家 → relevant=true。`,
      `2. 别人私事、无关闲聊 → relevant=false，勿强行插话。`,
      `3. 无关但被吸引注意可给 action："phone" 或 "think"，否则 null。`,
      `4. 最多 3 人 relevant=true，其余一律 false。`,
      `返回 JSON：{"verdicts":[{"residentId":"上面给的 id","relevant":false,"action":null}]}`,
    ].join('\n\n');

    const { json } = await this.chatJson({
      systemPrompt,
      userPrompt,
      tier: 'routine',
      lane: 'human',
      priority: 6,
      triggerKind: 'nearby_relevance',
      signal: params.signal,
    });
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

  /**
   * Single-turn dialogue helper (used for NPC-to-NPC chatter & simple turns without ReAct loop).
   */
  async generateDialogue(params: {
    resident: ResidentProfile;
    retentionDays: number;
    lifeSummary?: string | null;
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
    vision?: VisionPromptContext | null;
    perceptionFrameText?: string | null;
    signal?: AbortSignal;
  }): Promise<DialogueDecision> {
    const userPrompt = this.buildDialogueUserPrompt({
      ...params,
      allowWalkObserve: false,
    });
    const tier: LlmTier = params.speakerIsHuman ? 'chat' : 'routine';
    const lane: LlmLane = params.speakerIsHuman ? 'human' : 'background';
    const step = await this.runAgentToolStep({
      resident: params.resident,
      retentionDays: params.retentionDays,
      messages: [{ role: 'user', content: userPrompt }],
      tier,
      lane,
      priority: params.speakerIsHuman ? 10 : 4,
      triggerKind: params.phoneContext ? 'phone_dialogue' : params.speakerIsHuman ? 'human_talk' : 'npc_chat',
      speakerName: params.speakerName,
      speakerIsHuman: params.speakerIsHuman,
      utterance: params.utterance,
      areaName: params.areaName,
      isPhone: Boolean(params.phoneContext),
      hasUrlReading: Boolean(params.phoneContext?.urlReading),
      allowWebSearch: false,
      allowWalkObserve: false,
      hasRomanceFields: Boolean(params.resident.romanceOpen && params.romanceContext),
      signal: params.signal,
    });
    if (step?.kind === 'perform_turn') return step.decision;
    return this.buildFallbackDialogueDecision(params);
  }

  /**
   * Autonomous / salience-driven idle decision (`routine` flash model, `background` lane).
   */
  async generateIdleDecision(params: {
    resident: ResidentProfile;
    retentionDays: number;
    lifeSummary?: string | null;
    clockText: string;
    currentArea: string;
    availablePlaces: string[];
    recentMemories: Array<MemoryEntry & { timeAgo: string }>;
    perceptionFrameText?: string | null;
    salienceReason?: string | null;
    signal?: AbortSignal;
  }): Promise<{ decision: IdleDecision | null; metrics: LlmCallMetrics | null }> {
    const memText =
      params.recentMemories.length > 0
        ? params.recentMemories.map((m) => `- [${m.timeAgo}] ${m.summary}`).join('\n')
        : '（无特别记挂的事）';

    const isDialect = speaksSichuanDialect(params.resident);
    const userPrompt = [
      params.lifeSummary ? `【你近期的生活主线】\n${params.lifeSummary}` : '',
      `【近期记忆】\n${memText}`,
      `【此刻感知帧】\n当前时间：${params.clockText} | 你目前在：${params.currentArea}${params.salienceReason ? ` | 触发原因：${params.salienceReason}` : ''}`,
      this.formatCinemaBlock(),
      params.perceptionFrameText ?? '',
      `街区可去地点：${params.availablePlaces.join('、')}`,
      `请决定你此刻的自然反应：留在原地、顺手做个小动作（如朝熟人点头/挥手），或去某个地点干嘛（只能从上面地点选，不许编造地名）。保持克制真实，不要无故大喊大叫。`,
      `返回 JSON：{"goToPlace":"地点名或空字符串","activityLabel":"简短状态(6~10字)","mutter":"${isDialect ? '偶尔简短自言自语或跟附近熟人自然打招呼(可留空)' : '偶尔简短自言自语或跟附近熟人自然打招呼(可留空)'}","actions":[{"type":"turn|gesture|sit|walkTo|stop","target":"可选对象","gesture":"nod|wave|shake"}]}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { json, metrics } = await this.chatJson({
      systemPrompt: this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      tier: 'routine',
      lane: 'background',
      priority: 2,
      triggerKind: params.salienceReason ? `salience:${params.salienceReason}` : 'autonomous_idle',
      residentId: params.resident.id,
      maxTokens: 320,
      signal: params.signal,
    });
    if (!json) return { decision: null, metrics };
    return {
      decision: {
        goToPlace:
          typeof json.goToPlace === 'string' && json.goToPlace.trim() ? json.goToPlace.trim() : null,
        activityLabel:
          typeof json.activityLabel === 'string' && json.activityLabel.trim()
            ? json.activityLabel.trim().slice(0, 14)
            : null,
        mutter:
          typeof json.mutter === 'string' && json.mutter.trim() ? json.mutter.trim().slice(0, 36) : null,
        actions: parseMicroActions(json.actions, false),
      },
      metrics,
    };
  }

  /**
   * Async lazy refresh of a resident's ~200-char own life-arc summary (`routine` flash model, `background` lane).
   */
  async refreshLifeSummary(params: {
    resident: ResidentProfile;
    retentionDays: number;
    prevSummary: string | null;
    recentMemories: Array<MemoryEntry & { timeAgo: string }>;
    lifeState?: ResidentLifeState | null;
  }): Promise<string | null> {
    if (params.recentMemories.length === 0) return null;
    const memLines = params.recentMemories
      .slice(0, 16)
      .map((m) => `- [${m.timeAgo}] ${m.summary}${m.privateNote ? `（心里：${m.privateNote}）` : ''}`)
      .join('\n');
    const userPrompt = [
      params.prevSummary ? `【旧版生活主线摘要】\n${params.prevSummary}` : '',
      formatLifeStateBlock(params.lifeState),
      `【最近发生的事】\n${memLines}`,
      `请用第一人称把你最近的生活状态、挂念的事和常打交道的人浓缩成一段 120~200 字的简练中文主线摘要（用于后续所有对话和行动的稳定记忆底稿）。只返回 JSON：{"summary":"..."}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { json } = await this.chatJson({
      systemPrompt: this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      tier: 'routine',
      lane: 'background',
      priority: 1,
      triggerKind: 'life_summary_refresh',
      residentId: params.resident.id,
      maxTokens: 320,
      temperature: 0.4,
    });
    const summary = typeof json?.summary === 'string' ? json.summary.trim().slice(0, 240) : '';
    return summary || null;
  }

  /**
   * Proactive group opener (`routine` flash model, `background` lane).
   */
  async generateProactiveGroupOpener(params: {
    resident: ResidentProfile;
    retentionDays: number;
    lifeSummary?: string | null;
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
      ? `可自然顺手 @${params.mentionPlayerName} 招呼一声。`
      : '面向群里大家随口聊起即可。';

    const openerStyles = [
      '直接从刚才碰见的一件具体小事或翻车瞬间切入，顺嘴抛给群里接茬',
      '用一句反差吐槽或冷笑话/自嘲开场，别像主持人提问',
      '像突然想起一件事直接甩出一句大白话/短感叹，再补一句看法',
      '带点夸张小情绪或生活画面感开聊，自然引出大家讨论',
    ];
    const pickedStyle = openerStyles[Math.floor(Math.random() * openerStyles.length)];

    const userPrompt = [
      params.lifeSummary ? `【你近期的生活主线】\n${params.lifeSummary}` : '',
      `小镇真实时间：${params.clockText} | 你此刻在：${params.areaName}（${params.activityLabel}）`,
      this.formatCinemaBlock(),
      lifeBlock,
      `【微信群主动发话】微信群「${params.threadTitle}」（成员：${params.groupMemberNames.join('、')}）。`,
      `话题灵感（${params.topicCategory}）：${params.topicAngle}；开场方式：${pickedStyle}。${mentionHint}`,
      `群里最后几条消息（切勿重复话题或模仿开头句式）：\n${turnsText}`,
      `请用${isDialect ? '地道四川方言口语' : '生活化普通话'}拆成 1~2 条简短自然消息（每条 8~45 字），返回 JSON：{"bubbles":["第1小段","可选第2小段"],"memorySummary":"24字内总结"}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { json } = await this.chatJson({
      systemPrompt: this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      tier: 'routine',
      lane: 'background',
      priority: 2,
      triggerKind: 'proactive_group_opener',
      residentId: params.resident.id,
      maxTokens: 320,
    });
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
   * Proactive 1v1 romance DM to a human player (`chat` dialogue model, `background` lane).
   */
  async generateProactiveRomanceDm(params: {
    resident: ResidentProfile;
    retentionDays: number;
    lifeSummary?: string | null;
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
        ? `【吃醋修罗场·主动私聊】得知 ${params.targetName} 同时跟别的异性走得很近（${params.jealousReason ?? '被街坊撞见'}）。用轻喜剧酸溜溜/阴阳怪气口吻发 1~2 条短消息（不骂脏话，每条 8~42 字）。`
        : `【心动主动私聊】你跟 ${params.targetName} 目前处于「${stage}」阶段${params.relationship.romanceNote ? `（印象：${params.relationship.romanceNote}）` : ''}。自然发 1~2 条微信短消息聊天或试探约去火锅/电影/逛巷子（每条 8~42 字，别写情书）。`;

    const userPrompt = [
      params.lifeSummary ? `【你近期的生活主线】\n${params.lifeSummary}` : '',
      `小镇真实时间：${params.clockText} | 你此刻在：${params.areaName}（${params.activityLabel}）`,
      this.formatCinemaBlock(),
      lifeBlock,
      taskBlock,
      `请返回 JSON：{"bubbles":["第1小段","可选第2小段"],"memorySummary":"24字内总结"}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { json } = await this.chatJson({
      systemPrompt: this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      tier: 'chat',
      lane: 'background',
      priority: 4,
      triggerKind: `proactive_romance_${params.kind}`,
      residentId: params.resident.id,
      maxTokens: 320,
    });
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

  /**
   * Street Note authoring (`routine` flash model, `background` lane; shares exact town+resident prefix!).
   */
  async generateStreetNote(params: {
    resident: ResidentProfile;
    retentionDays?: number;
    clockText: string;
    landmarkName: string | null;
    eventSummary?: string;
    persona?: { role: string; topic: string };
  }): Promise<{ title: string; body: string; tags: string[] } | null> {
    const task = params.persona
      ? [
          `【街坊笔记发帖】你是玉林社区里的${params.persona.role}，发一篇关于「${params.persona.topic}」的图文笔记。`,
          `要求：标题 6~18 字有点击欲；正文 60~160 字有具体干货/踩坑/吐槽细节；给 1~3 个不带 # 的标签。`,
        ]
      : [
          `【街坊笔记发帖】你刚经历的事（如实写，勿编造）：${params.eventSummary ?? ''}`,
          `要求：标题 6~16 字带生活吐槽感；正文 40~110 字讲清经过与心情；给 1~3 个不带 # 的标签。`,
        ];
    const userPrompt = [
      `小镇时间：${params.clockText}${params.landmarkName ? ` | 你此刻在：${params.landmarkName}` : ''}`,
      ...task,
      `返回 JSON：{"title":"","body":"","tags":[""]}`,
    ].join('\n\n');
    const { json } = await this.chatJson({
      systemPrompt: this.buildSystemPrompt(params.resident, params.retentionDays ?? 20),
      userPrompt,
      tier: 'routine',
      lane: 'background',
      priority: 3,
      triggerKind: 'street_note',
      residentId: params.resident.id,
      maxTokens: 420,
    });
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

  /**
   * Street Note comment (`routine` flash model, `background` lane; shares exact town+resident prefix!).
   */
  async generateStreetNoteComment(params: {
    resident: ResidentProfile;
    retentionDays?: number;
    noteAuthorName: string;
    noteTitle: string;
    noteBody: string;
    replyTo: { authorName: string; content: string } | null;
    clockText: string;
  }): Promise<string | null> {
    const replyBlock = params.replyTo
      ? `回复 ${params.replyTo.authorName} 的评论：「${params.replyTo.content}」`
      : `直接评论 ${params.noteAuthorName} 的笔记。`;
    const userPrompt = [
      `【街坊笔记评论】小镇时间：${params.clockText}`,
      `${params.noteAuthorName} 标题：「${params.noteTitle}」\n正文：${params.noteBody}`,
      replyBlock,
      `像真人在评论区随手回一句，10~40 字，可接茬/调侃/关心/抬杠，别复述原文。返回 JSON：{"content":""}`,
    ].join('\n\n');
    const { json } = await this.chatJson({
      systemPrompt: this.buildSystemPrompt(params.resident, params.retentionDays ?? 20),
      userPrompt,
      tier: 'routine',
      lane: 'background',
      priority: 3,
      triggerKind: 'street_note_comment',
      residentId: params.resident.id,
      maxTokens: 200,
    });
    const content = typeof json?.content === 'string' ? json.content.trim().slice(0, 60) : '';
    return content || null;
  }
}
