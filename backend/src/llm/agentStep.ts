/** ResidentLlmClient — ReAct agent tool step and perform-turn decision parsing. */
import type { ResidentLlmClient } from '../llmClient.js';
import { speaksSichuanDialect, type ResidentProfile } from '@aitown/shared';
import {
  type LlmTier,
  type LlmLane,
  type LlmCallMetrics,
  type DialogueDecision,
  type ChatTurnMessage,
  type AgentToolStepResult,
  VALID_DATE_LANDMARKS,
  RESIDENT_AGENT_TOOLS,
  makeAbortError,
  parseMoodShift,
  parseBubbles,
  parseMicroActions,
  extractSpeechDelayMinutes,
  parseMatchmakeImpression,
  extractJsonObject,
  extractUsage,
} from './helpers.js';

export const agentStepMethods = {
  /**
   * Unified 3-tool ReAct step (`perform_turn` | `phone_search` | `walk_and_observe`).
   * Tries native OpenAI Function Calling first; if gateway rejects `tools` with 400/422,
   * caches that endpoint as JSON-mode and retries seamlessly with identical 3-tool semantics.
   */
  async runAgentToolStep(this: ResidentLlmClient, params: {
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
            this.recordFailureMetrics(
              { residentId: params.resident.id, triggerKind: params.triggerKind, tier: params.tier, model: endpoint.model },
              start,
              `HTTP ${res.status}: ${errBody.slice(0, 120)}`,
              usedNativeTools,
            );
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
          this.recordFailureMetrics(
            { residentId: params.resident.id, triggerKind: params.triggerKind, tier: params.tier, model: endpoint.model },
            start,
            err instanceof Error ? err.message : 'agent_step_failed',
            tryNative,
          );
          return null;
        } finally {
          cleanup();
        }
      },
      params.signal,
    );
  },

  parsePerformTurnDecision(
    this: ResidentLlmClient,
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
  },
};
