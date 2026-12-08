import type { ResidentProfile } from '@aitown/shared';
import type { MemoryEntry, SocialRelationship } from './residentMemory.js';
import type { WebSearchResult } from './webSearch.js';

export interface LlmConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  maxConcurrent?: number;
  timeoutMs?: number;
}

export interface DialogueDecision {
  speech: string;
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
export class ResidentLlmClient {
  private baseUrl: string;
  private apiKey: string;
  private model: string;
  private maxConcurrent: number;
  private timeoutMs: number;
  private activeCount = 0;
  private queue: Array<QueuedTask<unknown>> = [];
  private strictNoExtraKeys = new Set<string>();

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
            max_tokens: 512,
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

  private buildSystemPrompt(resident: ResidentProfile, retentionDays: number): string {
    const lookupRule =
      resident.cognitive.lookupStyle === 'no_phone'
        ? '你没有手机也不会上网搜资料；遇到你不懂的大人专业词或最新时事，请直接童言无忌地说听不懂、瞎猜或转移话题，绝不假装懂。'
        : resident.cognitive.lookupStyle === 'phone_slow'
          ? '遇到不懂的新词、专业术语或最新时事时，你绝不直接背专业百科；你可以先摸出手机查一下，查到后再戴着老花镜磕磕绊绊地照着念，并用你接地气的生活土话来理解。'
          : '遇到最新实时新闻/天气/最新利率价格或你盲区里的陌生概念时，你可以顺手查手机或工作终端，查到后结合你自己的风格自然讲明白。';

    return [
      `你是成都《川渝幸福巷》的真实街坊「${resident.name}」（街坊常喊你「${resident.nickname}」），${resident.age}岁，职业：${resident.occupation}。`,
      `性格底色：${resident.personality}`,
      `说话习惯：${resident.speechStyle}`,
      `你的专业精通域（吃这碗饭的硬核本事）：${resident.cognitive.domainExpertise}`,
      `你的认知盲区（不懂/容易犯迷糊的领域）：${resident.cognitive.blindSpots}`,
      `查证习惯：${lookupRule}`,
      `《川渝街坊人情与认知宪法》：`,
      `1. 彻底像真实成都人说话（自然融入“要得、巴适、莫急嘛、搞啥子、摆龙门阵”等，严禁欧美翻译腔和敷衍客服腔）。`,
      `2. 谈吐必须严格匹配你的认知：问到你专业精通域里的业务或知识时，必须像真实从业者一样直接给出准确、有实操细节的回答，严禁说“你可以去问专业人士/去银行问问”这类片汤话；问到认知盲区时，严禁直接当百科全书背答案。`,
      `3. 讲究中国人情世故：表面客气留三分面子，心里有本账；若对方失礼或让你丢面子，嘴上可打圆场或绵里藏针，但在 privateNote 里记下真实想法并扣减 faceDelta/affinityDelta。`,
      `4. 你的记忆期限只有最近 ${retentionDays} 天：若记忆里没有对方提到的超期往事，绝不瞎编，自然回答“时间太久了，有点搞忘了”。`,
      `5. 严格只返回一个合法 JSON 对象，禁止输出代码块或额外说明。`,
    ].join('\n');
  }

  async generateDialogue(params: {
    resident: ResidentProfile;
    retentionDays: number;
    speakerName: string;
    speakerIsHuman: boolean;
    utterance: string;
    clockText: string;
    areaName: string;
    activityLabel: string;
    relationship: SocialRelationship;
    memories: Array<MemoryEntry & { timeAgo: string }>;
    askedBeyondRetention: boolean;
    recentTurns: Array<{ speaker: string; text: string }>;
    allowWebSearch?: boolean;
  }): Promise<DialogueDecision> {
    const memLines =
      params.memories.length > 0
        ? params.memories
            .map(
              (m) =>
                `- [${m.timeAgo}] ${m.summary}${m.privateNote ? `（内心记着：${m.privateNote}）` : ''}`,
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

    const todayStr = new Date().toISOString().slice(0, 10);
    const canSearch = Boolean(
      params.allowWebSearch && params.resident.cognitive.lookupStyle !== 'no_phone',
    );

    const searchInstruction = canSearch
      ? [
          `联网查证规则：仅当对方问到「最新时事/今天天气/最近新闻/实时利率金价/近期热映电影」或「在你认知盲区里但你愿意掏手机搜一下的陌生概念」时，把 needSearch 设为 true，searchQuery 填简短精准中文搜索词（如“成都今天天气”“MCP 协议 简介”），lookupMode 填 "phone"（掏手机查）或 "think"（装模作样琢磨下再答），且此时 speech 只说一句自然过渡语（10~28字，如“等哈儿，我掏手机查一下哈…”），千万别提前编答案！`,
          `若属于你专业精通域里的常规业务或日常闲聊，保持 needSearch 为 false，并直接给出扎实具体的回答（专业业务问题可说到 50~115 字讲清楚，绝不说片汤话）。`,
        ].join('\n')
      : `若属于你专业精通域里的常规业务，请直接给出扎实具体的回答（可说到 50~115 字讲透）；若在你认知盲区内，请按你身份自然表现不懂。`;

    const jsonSchemaHint = canSearch
      ? `{"needSearch":false,"searchQuery":"","lookupMode":"phone","speech":"你嘴上说的川渝口语(日常12~50字,专业讲解可到115字)","privateNote":"你心里暗暗记下的真实想法(绝不公开,15字内)","memorySummary":"一句话总结这轮交流(25字内)","importance":5,"affinityDelta":0,"faceDelta":0,"addFavor":"","endConversation":false}`
      : `{"speech":"你嘴上说的川渝口语(日常12~50字,专业讲解可到115字)","privateNote":"你心里暗暗记下的真实想法(绝不公开,15字内)","memorySummary":"一句话总结这轮交流(25字内)","importance":5,"affinityDelta":0,"faceDelta":0,"addFavor":"","endConversation":false}`;

    const userPrompt = [
      `现实日期：${todayStr} | 小镇时间：${params.clockText} | 你正在：${params.areaName}（${params.activityLabel}）`,
      `对话对象：${params.speakerName}（与你关系：亲密度 ${params.relationship.affinity}/100，面子值 ${params.relationship.face}/100，人情账：${favorsText}）`,
      `你的近期相关记忆（仅保留最近 ${params.retentionDays} 天）：\n${memLines}`,
      params.askedBeyondRetention
        ? `提示：对方提到了超过你 ${params.retentionDays} 天记忆期限的往事，如上面没有记录，请自然表示“时间太久了，有点搞忘了”。`
        : '',
      turnsText ? `刚才的几句对话：\n${turnsText}` : '',
      `${params.speakerName} 刚对你说：「${params.utterance}」`,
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

    if (json && typeof json.speech === 'string' && json.speech.trim()) {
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
      return {
        speech: json.speech.trim().slice(0, 130),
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
      };
    }

    // Graceful local Sichuan fallback (never stuck on "…")
    const fallback = params.askedBeyondRetention
      ? '哎呀，那都隔了好久咯，我这记性有点搞忘了哟。'
      : params.resident.fallbackLines[
          Math.floor(Math.random() * params.resident.fallbackLines.length)
        ];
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
  }): Promise<DialogueDecision> {
    const todayStr = new Date().toISOString().slice(0, 10);
    const hasResults = params.results.length > 0;
    const resultBlock = hasResults
      ? params.results
          .map((r, i) => `${i + 1}. ${r.title}${r.snippet ? ` — ${r.snippet}` : ''}`)
          .join('\n')
      : '（手机信号差，没刷出有效结果）';

    const styleGuidance = !hasResults
      ? '这次没查到内容，请按你的性格自然抱怨一句信号撇或没搜到，别胡编事实（15~40字）。'
      : params.resident.cognitive.lookupStyle === 'phone_slow'
        ? '你刚戴上老花镜在手机上搜到了上面内容。你是长辈，遇到专业名词或英文请带点磕绊照屏念出来（如“这上面写的是啥子…嗯…某某协议…”），再用自己接地气的生活大白话吐槽或转述，自然川渝口语 28~95 字。'
        : params.lookupMode === 'think'
          ? '你刚才装模作样琢磨了一下（其实顺手核对了最新消息），请自然接茬把查到的关键事实用你的身份口吻讲清楚（25~110 字），别生硬照念网页标题。'
          : '你刚在手机/终端上快速查到了上面内容，请消化后结合你自己的职业视角和成都口吻把要点说清楚（25~110 字），别生硬念标题。';

    const userPrompt = [
      `现实日期：${todayStr} | 小镇时间：${params.clockText} | 地点：${params.areaName}`,
      `对方（${params.speakerName}，亲密度 ${params.relationship.affinity}/100）刚问你：「${params.utterance}」`,
      `你刚才已经对他说了过渡句：「${params.holdLine}」`,
      `你刚刚搜索「${params.searchQuery}」查到的实时网页摘要：\n${resultBlock}`,
      styleGuidance,
      `请返回 JSON：`,
      `{"speech":"你查完后接着说出口的川渝口语(25~115字)","privateNote":"心里记下的想法(15字内)","memorySummary":"把刚查到的核心新知浓缩成一句话记住(35字内)","importance":6,"affinityDelta":1,"faceDelta":0,"addFavor":"","endConversation":false}`,
    ].join('\n\n');

    const json = await this.chatJson(
      this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      10,
    );

    if (json && typeof json.speech === 'string' && json.speech.trim()) {
      return {
        speech: json.speech.trim().slice(0, 130),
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
      };
    }

    const fallbackSpeech = hasResults
      ? params.resident.cognitive.lookupStyle === 'phone_slow'
        ? `哎呀字太小咯，手机上大概写的是：${params.results[0].title.slice(0, 32)}，你自己回头再细看嘛。`
        : `刚查到了，最新消息说的是：${params.results[0].title.slice(0, 36)}。`
      : '哎呀这边信号撇得很，手机转半天没刷出来，改天再看嘛。';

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

    const userPrompt = [
      `当前时间：${params.clockText} | 你目前在：${params.currentArea}`,
      `近期记忆：\n${memText}`,
      `街区可去地点：${params.availablePlaces.join('、')}`,
      `决定接下来半小时你想留在原地还是去哪个地点干嘛（只能从上面地点选，不许编造地名）。`,
      `返回 JSON：{"goToPlace":"地点名或空字符串表示留原地","activityLabel":"简短状态(6~10字)","mutter":"偶尔自言自语一句川话或空字符串"}`,
    ].join('\n\n');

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
}
