import type { NowShowingMovie, ResidentProfile, TownMap } from '@aitown/shared';
import {
  type LlmTier,
  type LlmLane,
  type LlmConfig,
  type ResolvedLlmConfig,
  type LlmCallMetrics,
  type LlmCacheStatsSnapshot,
  type ChatTurnMessage,
  type ThinkingFieldKey,
  ALL_THINKING_KEYS,
  THINKING_KEY_VALUES,
  type QueuedTask,
  makeAbortError,
  extractJsonObject,
  extractUsage,
} from './llm/helpers.js';
import { applyMixins } from './mixins.js';
import { promptsMethods } from './llm/prompts.js';
import { agentStepMethods } from './llm/agentStep.js';
import { generationMethods } from './llm/generation.js';
export { isAbortError, extractSpeechDelayMinutes, loadLlmYamlConfig, type LlmConfig, type LlmCacheStatsSnapshot, type RomancePromptContext, type ResidentMicroAction, type DialogueDecision, type ChatTurnMessage } from './llm/helpers.js';

type ResidentLlmClientModules = typeof promptsMethods &
  typeof agentStepMethods &
  typeof generationMethods;

// Domain methods live in ./llm/*.ts and are installed on the prototype below.
export interface ResidentLlmClient extends ResidentLlmClientModules {}

export class ResidentLlmClient {
  baseUrl: string;
  apiKey: string;
  model: string;
  chatBaseUrl: string;
  chatApiKey: string;
  chatModel: string;
  maxBgConcurrent: number;
  maxHumanConcurrent: number;
  timeoutMs: number;

  humanActive = 0;
  humanQueue: Array<QueuedTask<unknown>> = [];
  bgActive = 0;
  bgQueue: Array<QueuedTask<unknown>> = [];

  thinkingFieldsCache = new Map<string, ThinkingFieldKey[]>();
  nativeToolsUnsupported = new Set<string>();
  cachedTownPrefixKey = '';
  cachedTownPrefix = '';
  residentProfileCache = new Map<string, string>();

  getCinemaMovies?: () => NowShowingMovie[];
  getTownMap?: () => TownMap;

  stats = {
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

  recordMetrics(m: LlmCallMetrics): void {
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
  }

  recordFailureMetrics(
    base: { residentId?: string; triggerKind: string; tier: LlmTier; model: string },
    startMs: number,
    error: string,
    usedNativeTools?: boolean,
  ): LlmCallMetrics {
    const metrics: LlmCallMetrics = {
      timestamp: Date.now(),
      ...base,
      promptTokens: 0,
      cacheHitTokens: 0,
      cacheMissTokens: 0,
      thinkingTokens: 0,
      completionTokens: 0,
      latencyMs: Date.now() - startMs,
      ok: false,
      usedNativeTools,
      error,
    };
    this.recordMetrics(metrics);
    return metrics;
  }

  withThinkingKeys(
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
  async postChatCompletion(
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

  enqueue<T>(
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
      // Keep the queue sorted by priority (desc) with FIFO among equals, without re-sorting on every enqueue.
      let insertAt = queue.length;
      while (insertAt > 0 && queue[insertAt - 1].priority < priority) insertAt -= 1;
      queue.splice(insertAt, 0, task);
      this.pumpLane(lane);
    });
  }

  pumpLane(lane: LlmLane): void {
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

  combineSignals(external?: AbortSignal, timeoutMs = this.timeoutMs): {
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

  async chatJson(params: {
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
            const metrics = this.recordFailureMetrics(
              { residentId: params.residentId, triggerKind: params.triggerKind, tier: params.tier, model: endpoint.model },
              start,
              `HTTP ${res.status}: ${errBody.slice(0, 120)}`,
            );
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
          const metrics = this.recordFailureMetrics(
            { residentId: params.residentId, triggerKind: params.triggerKind, tier: params.tier, model: endpoint.model },
            start,
            err instanceof Error ? err.message : 'request_failed',
          );
          return { json: null, metrics };
        } finally {
          cleanup();
        }
      },
      params.signal,
    );
  }

  adaptMessagesForJsonFallback(messages: ChatTurnMessage[]): Array<{ role: string; content: string }> {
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

  residentChatJson(params: {
    resident: ResidentProfile;
    retentionDays: number;
    userPrompt: string;
    tier: LlmTier;
    priority: number;
    triggerKind: string;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ json: Record<string, unknown> | null; metrics: LlmCallMetrics | null }> {
    return this.chatJson({
      systemPrompt: this.buildSystemPrompt(params.resident, params.retentionDays),
      userPrompt: params.userPrompt,
      tier: params.tier,
      lane: 'background',
      priority: params.priority,
      triggerKind: params.triggerKind,
      residentId: params.resident.id,
      maxTokens: params.maxTokens ?? 320,
      temperature: params.temperature,
    });
  }

}

applyMixins(ResidentLlmClient, [
  promptsMethods,
  agentStepMethods,
  generationMethods,
]);
