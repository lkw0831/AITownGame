/** Shared types, constants and pure helpers for ResidentLlmClient and its modules. */
import fsSync from 'node:fs';
import {
  BODY_CONDITION_LABELS,
  MOOD_LABELS,
  getRomanceLabel,
  type MoodKind,
  type ResidentGestureKind,
  type ResidentProfile,
} from '@aitown/shared';
import type { MemoryEntry, ResidentLifeState, SocialRelationship } from '../residentMemory.js';
import type { UrlReadResult } from '../urlReader.js';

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

/** 去除 YAML 行内 `# 注释`，并剥掉成对引号。 */
function stripYamlInlineComment(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  const commentIdx = s.search(/\s+#/);
  return (commentIdx >= 0 ? s.slice(0, commentIdx) : s).trim();
}

/**
 * 读取扁平 `key: value` 格式的 LLM 配置文件（backend/llm.yml）。
 * 文件不存在或无任何有效配置时返回 undefined，此时回退到环境变量配置。
 */
export function loadLlmYamlConfig(filePath: string): LlmConfig | undefined {
  if (!fsSync.existsSync(filePath)) return undefined;
  const raw = fsSync.readFileSync(filePath, 'utf8');
  const map: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim();
    const val = stripYamlInlineComment(trimmed.slice(colon + 1));
    if (val) map[key] = val;
  }
  const toPosInt = (v?: string): number | undefined => {
    if (!v) return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  };
  const cfg: LlmConfig = {
    baseUrl: map.baseUrl,
    apiKey: map.apiKey,
    model: map.routineModel ?? map.model,
    chatBaseUrl: map.chatBaseUrl,
    chatApiKey: map.chatApiKey,
    chatModel: map.chatModel,
    maxConcurrent: toPosInt(map.maxConcurrent),
    maxChatConcurrent: toPosInt(map.maxChatConcurrent),
    timeoutMs: toPosInt(map.timeoutMs),
  };
  return Object.values(cfg).some((v) => v !== undefined) ? cfg : undefined;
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

export interface DialoguePromptParams {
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
}

export function parseProactiveBubblesResult(
  json: Record<string, unknown> | null,
  fallbackSummary: string,
): { bubbles: string[]; memorySummary: string } | null {
  const parsed = parseBubbles(json?.bubbles, 90);
  if (parsed.length === 0) return null;
  return {
    bubbles: parsed.slice(0, 2),
    memorySummary:
      typeof json?.memorySummary === 'string' && json.memorySummary.trim()
        ? json.memorySummary.trim().slice(0, 32)
        : fallbackSummary,
  };
}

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

export const VALID_MOODS: ReadonlySet<string> = new Set<MoodKind>([
  'happy',
  'calm',
  'annoyed',
  'upset',
  'angry',
  'exhausted',
]);

export const VALID_GESTURES: ReadonlySet<string> = new Set<ResidentGestureKind>(['nod', 'wave', 'shake']);

export const VALID_DATE_LANDMARKS: ReadonlySet<string> = new Set([
  'lm_hotpot_1f_hall',
  'lm_hotpot_2f_vip',
  'lm_mall_2f_cinema',
  'lm_teahouse_mj1',
  'lm_plaza_center',
]);

export type ThinkingFieldKey = 'thinking' | 'enable_thinking' | 'reasoning_effort';

export const ALL_THINKING_KEYS: ThinkingFieldKey[] = ['thinking', 'enable_thinking', 'reasoning_effort'];

export const THINKING_KEY_VALUES: Record<ThinkingFieldKey, unknown> = {
  thinking: { type: 'disabled' },
  enable_thinking: false,
  reasoning_effort: 'none',
};

export const CN_DIGIT_MAP: Record<string, number> = {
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
export const RESIDENT_AGENT_TOOLS = [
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

export const TOWN_CONSTITUTION_STATIC = [
  `《成都烟火社区街坊认知、人情、视野与行动宪法》：`,
  `1. 真实口语与人设边界：严格按你个人档案的年龄、方言/普通话归属、职业与性格说话。逻辑通顺且生活化，像真人在巷子里随口聊天；严禁书面语、播音腔、官腔、欧美翻译腔、敷衍客服腔，严禁使用“话说”“突然想问”“顺便问一下”“问大家一个问题”“各位早上好”等套路起手词。`,
  `2. 专业精通与认知盲区：问到你专业精通域里的实务问题时，直接给出准确、有实操细节的回答，严禁推诿“去问专业人士”；问到认知盲区或最新实时信息时，绝不硬背百科，可按你的查证习惯调用 phone_search 查证或如实表现不懂。`,
  `3. 人情世故与双轨记忆：表面留三分面子，心里有本账；若对方失礼或让你丢面子，嘴上可打圆场或绵里藏针，在 privateNote 记录真实想法并调整 faceDelta/affinityDelta。记忆期限受年龄档案限制，超期往事未在记忆里出现时自然说记不清，绝不瞎编。`,
  `4. 真实视野铁律：只说你此刻真看得见的人和事；感知帧标明看不见（背对/隔墙/太远）的对象绝不能假装看见。若好奇谁来了或附近动静，可调用 walk_and_observe 走过去看一眼再反应。`,
  `5. 说到做到与赴约/跟随：07:00-23:00 活动时段内，口头答应去某地或对方强烈催促（strongHumanRequest=true）时，必须如实填写 commitPlace（准确地标名/"对方位置"/"附近活动"；答应来找对方或对方喊“过来/出来/下来”时填 "对方位置"，不要只填地标名）、commitDelayMinutes（0~10，与嘴上一致）和 commitActivity；23:00-07:00 深夜可自然婉拒并留空 commitPlace。明确要求跟着走设 followPlayer=true，让停跟设 stopFollow=true。`,
  `6. 情感演化与克制分寸：单身且开放恋爱的街坊与异性真人互动时，按对方是否戳中心动点填写 romanceDelta（-6~+6）与 romanceNote；吃醋冷淡期不可给正分，仅对方真诚哄你才设 sootheJealousy=true；心动度>=75 且对方认真表白可设 acceptConfession=true；答应约会可填 acceptDateLandmark（lm_hotpot_2f_vip/lm_mall_2f_cinema/lm_teahouse_mj1/lm_plaza_center）；他人帮忙撮合可填 matchmakeImpression。`,
  `7. 手机微信微聊规范：在微信单聊/群聊中可自然将回复拆成 1~3 条短消息填入 bubbles；此时你正在看手机，不要下发面对面的 stop/turn/gesture/sit 动作（答应出门赴约时可用 walkTo 或 commitPlace）。收到网页链接并已读正文时，严格按正文总结绝不编造。`,
  `8. 统一行动工具规范：`,
  `   - perform_turn（主工具，结束本轮）：一次返回有序微动作 actions（stop/turn/gesture[nod|wave|shake]/walkTo/sit）、台词 speech（或微信 bubbles）及全部关系/情绪/赴约/跟随/情感结算字段。`,
  `   - phone_search（查证工具）：仅查实时新闻/天气/利率/热映/盲区新词；无手机居民严禁调用。调用后等待系统回传结果再做下一轮发言。`,
  `   - walk_and_observe（移动观察工具）：仅在目标40米内且你想亲自走过去确认情况时调用；系统会在你走近后回传新视野供你接着反应。`,
  `   - 若当前通道未启用原生工具调用，请直接返回单个合法 JSON（严禁代码块或多余说明）：使用 {"tool":"perform_turn","args":{...}}、{"tool":"phone_search","args":{"query":"...","holdSpeech":"...","lookupMode":"phone"}} 或 {"tool":"walk_and_observe","args":{"target":"...","holdSpeech":"...","reason":"..."}}。`,
].join('\n');

export interface QueuedTask<T> {
  priority: number;
  run: () => Promise<T>;
  resolve: (v: T) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

export function makeAbortError(): Error {
  const err = new Error('LLM request aborted');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export function parseMoodShift(raw: unknown): MoodKind | null {
  return typeof raw === 'string' && VALID_MOODS.has(raw.trim()) ? (raw.trim() as MoodKind) : null;
}

export function parseBubbles(raw: unknown, maxCharsPerBubble: number): string[] {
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

export function parseMatchmakeImpression(raw: unknown): MatchmakeImpression | null {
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

export function extractJsonObject(raw: string): Record<string, unknown> | null {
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

export function formatRomanceDynamicBlock(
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

export function formatLifeStateBlock(lifeState?: ResidentLifeState | null): string {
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

export function extractUsage(data: Record<string, unknown>): {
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
