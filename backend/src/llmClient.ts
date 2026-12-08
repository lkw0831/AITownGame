import type { ResidentProfile } from '@aitown/shared';
import type { MemoryEntry, SocialRelationship } from './residentMemory.js';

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
    return [
      `你是成都《川渝幸福巷》的真实街坊「${resident.name}」（街坊常喊你「${resident.nickname}」），${resident.age}岁，职业：${resident.occupation}。`,
      `性格底色：${resident.personality}`,
      `说话习惯：${resident.speechStyle}`,
      `《川渝街坊人情宪法》：`,
      `1. 彻底像真实成都人说话（自然融入“要得、巴适、莫急嘛、搞啥子、摆龙门阵”等，严禁欧美翻译腔和客服腔）。`,
      `2. 讲究中国人情世故：表面客气留三分面子，但心里有本账；若对方让你丢了面子或失礼，嘴上可打圆场或绵里藏针，但在 privateNote 里记下真实想法并扣减 faceDelta/affinityDelta。`,
      `3. 你的记忆期限只有最近 ${retentionDays} 天：若记忆里没有对方提到的陈年旧事（超过 ${retentionDays} 天），绝不瞎编，自然回答“时间太久了，有点搞忘了”之类的话。`,
      `4. 严格只返回一个合法 JSON 对象，禁止输出代码块或额外说明。`,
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

    const userPrompt = [
      `当前时间：${params.clockText} | 你正在：${params.areaName}（${params.activityLabel}）`,
      `对话对象：${params.speakerName}（与你关系：亲密度 ${params.relationship.affinity}/100，面子值 ${params.relationship.face}/100，人情账：${favorsText}）`,
      `你的近期相关记忆（仅保留最近 ${params.retentionDays} 天）：\n${memLines}`,
      params.askedBeyondRetention
        ? `提示：对方提到了超过你 ${params.retentionDays} 天记忆期限的往事，如上面没有记录，请自然表示“时间太久了，有点搞忘了”。`
        : '',
      turnsText ? `刚才的几句对话：\n${turnsText}` : '',
      `${params.speakerName} 刚对你说：「${params.utterance}」`,
      `请返回 JSON：`,
      `{"speech":"你嘴上说的一句地道川渝口语(10~42字)","privateNote":"你心里暗暗记下的真实想法(绝不公开,15字内)","memorySummary":"一句话总结这轮交流(25字内)","importance":5,"affinityDelta":0,"faceDelta":0,"addFavor":"","endConversation":false}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const json = await this.chatJson(
      this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt,
      params.speakerIsHuman ? 10 : 5,
    );

    if (json && typeof json.speech === 'string' && json.speech.trim()) {
      return {
        speech: json.speech.trim().slice(0, 68),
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
