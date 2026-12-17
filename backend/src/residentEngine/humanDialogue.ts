/** ResidentEngine — Face-to-face conversations with human players (ReAct episodes, talk and nearby chat). */
import type { ResidentEngine } from '../residentEngine.js';
import {
  CHAT_NEARBY_RADIUS_PX,
  CHAT_WHISPER_RADIUS_PX,
  extractFirstHttpUrl,
  formatTownClock,
  type ChatChannel,
  type FamiliarityLabel,
} from '@aitown/shared';
import { isAbortError, type ChatTurnMessage, type DialogueDecision } from '../llmClient.js';
import { formatPerceptionFrame } from '../agentPerception.js';
import {
  REACT_EPISODE_TIMEOUT_MS,
  REACT_MAX_STEPS,
  REFLEX_MIN_SPEECH_GAP_MS,
  WALK_AND_OBSERVE_MAX_M,
  WALK_CHASE_STOP_LOSS_M,
} from '../actionRunner.js';
import { mentionsBeyondRetention } from '../residentMemory.js';
import type { UrlReadResult } from '../urlReader.js';
import type { ResidentRuntime } from './helpers.js';

export const humanDialogueMethods = {
  /**
   * Unified 3-Tool ReAct Episode Runner (ADR 0019):
   * Shared by face-to-face human talk (`channel: 'face'`) and phone chat (`channel: 'phone'`).
   * Uses `tier: 'chat'` + `lane: 'human'` with append-only prefix-cached tool turns (max 3 steps / 45s cap).
   */
  async runHumanReActEpisode(this: ResidentEngine, params: {
    r: ResidentRuntime;
    channel: 'face' | 'phone';
    triggerKind: string;
    accountId: string;
    displayName: string;
    utterance: string;
    speaker: { accountId: string; displayName: string; x: number; y: number; floor: number } | null;
    speakerLocationName: string | null;
    recentTurns: Array<{ speaker: string; text: string }>;
    phoneContext?: {
      threadTitle: string;
      isGroup: boolean;
      groupMemberNames: string[];
      urlReading: UrlReadResult | null;
    };
    speakChannel?: ChatChannel;
    signal?: AbortSignal;
    now: number;
  }): Promise<{ decision: DialogueDecision; hadObsession: boolean; aborted: boolean }> {
    const { r, channel, accountId, displayName, utterance, now } = params;
    const memories = r.memory.retrieve(utterance, accountId, 6, now);
    const askedBeyondRetention = mentionsBeyondRetention(utterance, r.memory.retentionDays);
    const rel = r.memory.getRelationship(accountId, displayName);
    const lifeState = r.memory.getLifeState(now, this.day, this.minuteOfDay);
    const hadObsession = Boolean(lifeState.obsession);
    const romanceContext = this.buildRomanceContext(r, accountId, now);
    const lifeSummary = r.memory.getLifeSummary()?.summary ?? null;

    const initialFrame = this.buildPerceptionFrame(r, {
      now,
      triggerSummary:
        channel === 'phone'
          ? `手机「${params.phoneContext?.threadTitle ?? '微聊'}」里${displayName}发来消息`
          : `真人${displayName}当面对你说话`,
      speaker: channel === 'face' ? params.speaker : null,
      freshVision: channel === 'face',
    });
    const perceptionText = formatPerceptionFrame(initialFrame);

    const allowWebSearch =
      r.profile.cognitive.lookupStyle !== 'no_phone' && !params.phoneContext?.urlReading;
    const allowWalkObserve = channel === 'face';

    const userPrompt = this.llm.buildDialogueUserPrompt({
      resident: r.profile,
      retentionDays: r.memory.retentionDays,
      lifeSummary,
      speakerName: displayName,
      speakerLocationName: params.speakerLocationName,
      withinActiveHours: this.isActiveCommitmentHours(),
      utterance,
      clockText: initialFrame.clockText,
      areaName: r.areaName,
      activityLabel: r.activityLabel,
      relationship: rel,
      memories,
      askedBeyondRetention,
      recentTurns: params.recentTurns,
      lifeState,
      perceptionFrameText: perceptionText,
      allowWebSearch,
      allowWalkObserve,
      romanceContext,
      phoneContext: params.phoneContext,
    });

    const fallbackInput = {
      resident: r.profile,
      speakerName: displayName,
      areaName: r.areaName,
      askedBeyondRetention,
      lifeState,
      phoneContext: params.phoneContext,
    };

    if (!this.llm.enabled) {
      return {
        decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
        hadObsession,
        aborted: false,
      };
    }

    const episodeDeadline = Date.now() + REACT_EPISODE_TIMEOUT_MS;
    const messages: ChatTurnMessage[] = [{ role: 'user', content: userPrompt }];
    let holdSpoken = false;
    let observedOnce = false;
    let searchedOnce = false;

    const emitHoldSpeech = (content: string) => {
      if (holdSpoken || !content) return;
      holdSpoken = true;
      r.lastSpokeAt = Date.now();
      this.hooks.onResidentSpeak({
        residentId: r.profile.id,
        displayName: r.profile.nickname,
        channel: params.speakChannel ?? 'whisper',
        floor: r.floor,
        x: r.x,
        y: r.y,
        content,
        targetAccountId: accountId,
        targetName: displayName,
      });
    };

    for (let step = 0; step < REACT_MAX_STEPS; step++) {
      if (params.signal?.aborted || this.closed) {
        return {
          decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
          hadObsession,
          aborted: true,
        };
      }

      const remainingMs = episodeDeadline - Date.now();
      const forceTerminal = step === REACT_MAX_STEPS - 1 || remainingMs <= 6_000;
      const stepRes = await this.llm.runAgentToolStep({
        resident: r.profile,
        retentionDays: r.memory.retentionDays,
        messages,
        tier: 'chat',
        lane: 'human',
        priority: 10,
        triggerKind: `${params.triggerKind}#${step + 1}`,
        speakerName: displayName,
        speakerIsHuman: true,
        utterance,
        areaName: r.areaName,
        isPhone: channel === 'phone',
        hasUrlReading: Boolean(params.phoneContext?.urlReading),
        allowWebSearch: !forceTerminal && allowWebSearch && !searchedOnce,
        allowWalkObserve: !forceTerminal && allowWalkObserve && !observedOnce,
        hasRomanceFields: Boolean(romanceContext?.eligible),
        signal: params.signal,
      });

      if (params.signal?.aborted || this.closed) {
        return {
          decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
          hadObsession,
          aborted: true,
        };
      }

      if (!stepRes) {
        return {
          decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
          hadObsession,
          aborted: false,
        };
      }

      if (stepRes.metrics) {
        const speechForLog =
          stepRes.kind === 'perform_turn'
            ? stepRes.decision.speech
            : stepRes.holdSpeech || null;
        r.memory.recordDecisionLog({
          triggerKind: `${params.triggerKind}#${step + 1}`,
          model: stepRes.metrics.model,
          tier: stepRes.metrics.tier,
          promptTokens: stepRes.metrics.promptTokens,
          cacheHitTokens: stepRes.metrics.cacheHitTokens,
          thinkingTokens: stepRes.metrics.thinkingTokens,
          completionTokens: stepRes.metrics.completionTokens,
          latencyMs: stepRes.metrics.latencyMs,
          tools: [
            stepRes.kind,
            ...(stepRes.kind === 'perform_turn' && stepRes.decision.actions
              ? stepRes.decision.actions.map((a) => `act:${a.type}`)
              : []),
          ],
          speech: speechForLog,
          error: stepRes.metrics.error ?? null,
          perceptionPreview: step === 0 ? perceptionText : null,
        });
      }

      if (stepRes.kind === 'perform_turn') {
        return { decision: stepRes.decision, hadObsession, aborted: false };
      }

      if (stepRes.kind === 'phone_search') {
        searchedOnce = true;
        let toolOutput: string;
        if (r.profile.cognitive.lookupStyle === 'no_phone') {
          toolOutput = '你平时不用手机上网查资料，请直接凭生活经验通过 perform_turn 回答对方。';
        } else {
          const lookupMode: 'phone' | 'think' = stepRes.lookupMode === 'think' ? 'think' : 'phone';
          r.actionPose = lookupMode;
          this.hooks.onResidentsDirty();
          if (channel === 'face') emitHoldSpeech(stepRes.holdSpeech);

          const maybeUrl = extractFirstHttpUrl(stepRes.query);
          if (maybeUrl) {
            const urlRes = await this.urlReader(maybeUrl).catch(() => null);
            this.pushLastAction(r, '看了网页链接');
            toolOutput = urlRes?.ok
              ? `网页标题：${urlRes.title ?? '无'}\n正文摘要：${(urlRes.excerpt ?? '').slice(0, 600)}`
              : `网页暂时打不开（${urlRes?.reason ?? '网络异常'}），请自然说明没刷出来并用 perform_turn 回复。`;
          } else {
            const hits = await this.webSearch(stepRes.query, 4).catch(() => []);
            this.pushLastAction(r, `查了“${stepRes.query.slice(0, 14)}”`);
            toolOutput =
              hits.length > 0
                ? hits
                    .map((h, idx) => `${idx + 1}. ${h.title}：${h.snippet.slice(0, 140)}`)
                    .join('\n')
                : `没查到“${stepRes.query}”的明确结果，请自然说句没查明白并用 perform_turn 回复。`;
          }
        }

        if (params.signal?.aborted) {
          return {
            decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
            hadObsession,
            aborted: true,
          };
        }

        messages.push(stepRes.assistantMessage);
        if (stepRes.toolCallId) {
          messages.push({
            role: 'tool',
            tool_call_id: stepRes.toolCallId,
            content: `${toolOutput}\n（现在请直接调用 perform_turn 完成回复与结算。）`,
          });
        } else {
          messages.push({
            role: 'user',
            content: `【查证结果】\n${toolOutput}\n请直接输出最终 perform_turn JSON 完成回复与结算。`,
          });
        }
        continue;
      }

      if (stepRes.kind === 'walk_and_observe') {
        let toolOutput: string;
        if (channel === 'phone') {
          toolOutput = '当前是手机微聊，不用当场走去观察；如果要赴约请直接在 perform_turn 里填 commitLandmark。';
        } else if (observedOnce) {
          toolOutput = '本回合已经走过去观察过一次了，请直接调用 perform_turn 回复对方。';
        } else {
          observedOnce = true;
          const resolved = this.resolveActionTarget(stepRes.target, params.speaker);
          if (!resolved) {
            toolOutput = `没找到目标“${stepRes.target}”，请直接调用 perform_turn 回复对方。`;
          } else {
            emitHoldSpeech(stepRes.holdSpeech);
            const walkBudgetMs = Math.max(4_000, Math.min(22_000, episodeDeadline - Date.now() - 8_000));
            const outcome = await this.startTrackedWalk(r, resolved, {
              maxDistM: WALK_AND_OBSERVE_MAX_M,
              awaitArrival: true,
              timeoutMs: walkBudgetMs,
              signal: params.signal,
            });
            if (params.signal?.aborted) {
              return {
                decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
                hadObsession,
                aborted: true,
              };
            }
            const postFrame = this.buildPerceptionFrame(r, {
              now: Date.now(),
              triggerSummary: outcome.arrived
                ? `刚走到${resolved.name}观察了一圈，现在向${displayName}汇报所见`
                : `尝试走去${resolved.name}未果（${outcome.reason}），现在回复${displayName}`,
              speaker: params.speaker,
              freshVision: true,
            });
            toolOutput = `${outcome.reason}\n此刻新的感知帧：\n${formatPerceptionFrame(postFrame)}\n（现在请直接调用 perform_turn 给出最终回复与结算。）`;
          }
        }

        messages.push(stepRes.assistantMessage);
        if (stepRes.toolCallId) {
          messages.push({
            role: 'tool',
            tool_call_id: stepRes.toolCallId,
            content: toolOutput,
          });
        } else {
          messages.push({
            role: 'user',
            content: `【走近观察结果】\n${toolOutput}\n请直接输出最终 perform_turn JSON 完成回复与结算。`,
          });
        }
      }
    }

    return {
      decision: this.llm.buildFallbackDialogueDecision(fallbackInput),
      hadObsession,
      aborted: false,
    };
  },

  /**
   * Direct human-to-resident conversation (hard-passthrough, never blocked by autonomous budget).
   * - Layer 0 (0-token reflex): immediately stops walking, turns toward human, shows thinking state.
   * - Q2 follow-up interruption: cancels any in-flight turn / un-spoken walk and silently merges follow-up.
   * - Q8/Q9: executes 3-tool ReAct Episode with moving-target stop-loss and ordered actions.
   */
  async handleHumanTalk(this: ResidentEngine, params: {
    accountId: string;
    displayName: string;
    residentId: string;
    utterance: string;
    speakerX: number;
    speakerY: number;
    speakerFloor: number;
    channel?: ChatChannel;
  }): Promise<{
    ok: boolean;
    error?: string;
    speech?: string;
    familiarity?: FamiliarityLabel;
  }> {
    this.markHumanActivity();
    const channel: ChatChannel = params.channel ?? 'whisper';
    const maxRange = channel === 'nearby' ? CHAT_NEARBY_RADIUS_PX : CHAT_WHISPER_RADIUS_PX;
    const r = this.residents.get(params.residentId);
    if (!r) return { ok: false, error: '没找到这位街坊' };
    if (r.floor !== params.speakerFloor) {
      return { ok: false, error: `${r.profile.nickname}在 ${r.floor}F，先上楼再聊吧` };
    }
    if (Math.hypot(r.x - params.speakerX, r.y - params.speakerY) > maxRange) {
      return { ok: false, error: `离${r.profile.nickname}有点远，再走近点吧` };
    }

    const reflexAtMs = Date.now();

    // Q2: Follow-up interruption — abort in-flight turn & un-spoken walk, silently merge utterances within 15s
    if (r.activeTurnAbort) {
      r.activeTurnAbort.abort();
      r.activeTurnAbort = null;
    }
    if (r.activeWalk) {
      this.cancelActiveWalk(r, '对方又说话了，先停下听');
    }
    r.activeTurnSeq += 1;
    const mySeq = r.activeTurnSeq;
    const abortController = new AbortController();
    r.activeTurnAbort = abortController;

    const recentBurst = r.pendingHumanUtterances.filter(
      (u) => u.accountId === params.accountId && reflexAtMs - u.at <= 15_000,
    );
    recentBurst.push({
      accountId: params.accountId,
      displayName: params.displayName,
      text: params.utterance,
      at: reflexAtMs,
    });
    r.pendingHumanUtterances = recentBurst.slice(-3);
    const mergedUtterance =
      r.pendingHumanUtterances.length > 1
        ? r.pendingHumanUtterances
            .map((u, idx) => (idx === 0 ? u.text : `（紧接着又补了一句）${u.text}`))
            .join('；')
        : params.utterance;

    // Layer 0 (0-token reflex): immediate stop + smooth turn toward human + acquire highest priority slot
    this.acquireActionSlot(r, 'human_interaction');
    this.facePoint(r, params.speakerX, params.speakerY);
    r.summonedOutdoorsUntilMs = Math.max(r.summonedOutdoorsUntilMs, reflexAtMs + 2 * 60_000);
    r.route = [];
    r.waypoints = [];
    r.moving = false;
    r.thinking = true;
    r.talkingToName = params.displayName;
    r.talkingUntil = reflexAtMs + 45_000;
    this.recordAuditory(r, `${params.displayName}说：“${params.utterance.slice(0, 40)}”`, reflexAtMs);
    this.hooks.onResidentsDirty();

    const speakerInfo = {
      accountId: params.accountId,
      displayName: params.displayName,
      x: params.speakerX,
      y: params.speakerY,
      floor: params.speakerFloor,
    };

    let finalDecision: DialogueDecision;
    let hadObsession = false;
    let aborted = false;
    try {
      const speakerLandmark = this.resolvePositionLandmark(
        this.hooks.getPlayerPosition?.(params.accountId) ?? {
          x: params.speakerX,
          y: params.speakerY,
          floor: params.speakerFloor,
        },
      );
      const episode = await this.runHumanReActEpisode({
        r,
        channel: 'face',
        triggerKind: channel === 'nearby' ? 'nearby_talk' : 'human_talk',
        accountId: params.accountId,
        displayName: params.displayName,
        utterance: mergedUtterance,
        speaker: speakerInfo,
        speakerLocationName: speakerLandmark?.name ?? null,
        recentTurns: r.recentTurns.slice(-4),
        speakChannel: channel,
        signal: abortController.signal,
        now: reflexAtMs,
      });
      finalDecision = episode.decision;
      hadObsession = episode.hadObsession;
      aborted = episode.aborted;
    } catch (err) {
      if (isAbortError(err) || abortController.signal.aborted || mySeq !== r.activeTurnSeq) {
        aborted = true;
        finalDecision = this.llm.buildFallbackDialogueDecision({
          resident: r.profile,
          speakerName: params.displayName,
          areaName: r.areaName,
          askedBeyondRetention: false,
          lifeState: r.memory.getLifeState(reflexAtMs, this.day, this.minuteOfDay),
        });
      } else {
        throw err;
      }
    } finally {
      if (r.activeTurnSeq === mySeq) {
        r.actionPose = null;
        r.thinking = false;
        if (r.activeTurnAbort === abortController) {
          r.activeTurnAbort = null;
        }
        this.hooks.onResidentsDirty();
      }
    }

    // Superseded by a newer follow-up message: exit silently without emitting stale speech
    if (aborted || r.activeTurnSeq !== mySeq || this.closed) {
      return { ok: true };
    }

    // Clear merged burst once this turn takes ownership of replying
    r.pendingHumanUtterances = [];

    // Reflex minimum natural turn-to-speak gap (only pads if LLM answered faster than 600ms)
    const elapsedSinceReflex = Date.now() - reflexAtMs;
    if (elapsedSinceReflex < REFLEX_MIN_SPEECH_GAP_MS) {
      await new Promise((resolve) => setTimeout(resolve, REFLEX_MIN_SPEECH_GAP_MS - elapsedSinceReflex));
      if (r.activeTurnSeq !== mySeq || abortController.signal.aborted || this.closed) {
        return { ok: true };
      }
    }

    // Q9: If perform_turn explicitly puts `walkTo(player)` first while player is >3.5m away, walk closer
    // with moving-target stop-loss; if player walks >20m away, abort & cancel un-spoken face-to-face speech!
    let preWalkCancelledSpeech = false;
    const firstAct = finalDecision.actions?.[0];
    let skipWalkToInActions = false;
    if (firstAct?.type === 'walkTo') {
      const target = this.resolveActionTarget(firstAct.target, speakerInfo);
      if (target && target.kind === 'player' && target.floor === r.floor) {
        const distM = Math.hypot(target.x - r.x, target.y - r.y) / this.pxPerMeter();
        if (distM > 3.5 && distM <= WALK_CHASE_STOP_LOSS_M) {
          skipWalkToInActions = true;
          const outcome = await this.startTrackedWalk(r, target, {
            maxDistM: WALK_CHASE_STOP_LOSS_M,
            awaitArrival: true,
            timeoutMs: 12_000,
            signal: abortController.signal,
          });
          if (r.activeTurnSeq !== mySeq || abortController.signal.aborted || this.closed) {
            return { ok: true };
          }
          if (!outcome.arrived) {
            preWalkCancelledSpeech = true;
          }
        }
      }
    }

    const finishedAt = Date.now();
    this.executeAgentActions(r, finalDecision.actions, {
      channel: 'face',
      speaker: speakerInfo,
      now: finishedAt,
      skipWalkTo: skipWalkToInActions,
    });

    if (preWalkCancelledSpeech) {
      // Q9 stop-loss triggered: do not emit un-spoken face-to-face speech into thin air
      this.releaseActionSlot(r, 'human_interaction');
      r.talkingToName = null;
      r.talkingUntil = 0;
      this.hooks.onResidentsDirty();
      return { ok: true };
    }

    r.lastSpokeAt = finishedAt;
    r.talkingUntil = finishedAt + 45_000;
    r.recentTurns = [
      ...r.recentTurns.slice(-4),
      { speaker: params.displayName, text: mergedUtterance },
      { speaker: r.profile.nickname, text: finalDecision.speech },
    ];

    this.applyDialogueLifeEffect(r, finalDecision, finishedAt, params.displayName);
    this.recordOutcome(r, params.accountId, params.displayName, finalDecision);
    const speakerPosAfter = this.hooks.getPlayerPosition?.(params.accountId) ?? {
      x: params.speakerX,
      y: params.speakerY,
      floor: params.speakerFloor,
    };
    const speakerLandmarkAfter = this.resolvePositionLandmark(speakerPosAfter);
    const committedMove = this.applyDialogueCommitment(
      r,
      finalDecision,
      params.displayName,
      finishedAt,
      {
        accountId: params.accountId,
        utterance: mergedUtterance,
        recentTurns: r.recentTurns.slice(-4),
        speakerPos: speakerPosAfter,
        speakerLandmark: speakerLandmarkAfter,
      },
    );
    this.applyRomanceOutcome({
      r,
      accountId: params.accountId,
      displayName: params.displayName,
      decision: finalDecision,
      resolvedObsessionBonus: Boolean(hadObsession && finalDecision.resolveObsession),
      isPublicGroup: false,
      skipDateMove: committedMove,
      nowMs: finishedAt,
    });
    const familiarity = r.memory.getFamiliarity(params.accountId);

    this.hooks.onResidentSpeak({
      residentId: r.profile.id,
      displayName: r.profile.nickname,
      channel,
      floor: r.floor,
      x: r.x,
      y: r.y,
      content: finalDecision.speech,
      targetAccountId: params.accountId,
      targetName: params.displayName,
    });
    this.hooks.onResidentsDirty();
    this.maybeRefreshLifeSummaryAsync(r, finishedAt);

    return { ok: true, speech: finalDecision.speech, familiarity };
  },

  /**
   * 真人当街大声说话（Q3）：
   * - 12m 内同楼层被直接点名（nickname/name）的街坊走硬直通，免筛选直接回应；
   * - 其余 12m 听众合并一次 routine-model `judgeNearbyRelevance` 批量筛选（带统一感知帧摘要），
   *   总共最多唤醒 3 位街坊（永不消耗自主预算）。
   */
  async handleHumanNearbyChat(this: ResidentEngine, params: {
    accountId: string;
    displayName: string;
    content: string;
    x: number;
    y: number;
    floor: number;
  }): Promise<void> {
    this.markHumanActivity();
    const now = Date.now();

    const namedResponders: ResidentRuntime[] = [];
    const listeners: Array<{ r: ResidentRuntime; affinity: number }> = [];
    for (const r of this.residents.values()) {
      if (r.floor !== params.floor) continue;
      if (Math.hypot(r.x - params.x, r.y - params.y) > CHAT_NEARBY_RADIUS_PX) continue;
      this.recordAuditory(r, `附近${params.displayName}大声说：“${params.content.slice(0, 36)}”`, now);
      const isNamed =
        params.content.includes(r.profile.nickname) || params.content.includes(r.profile.name);
      if (isNamed) {
        namedResponders.push(r);
        continue;
      }
      if (r.thinking) continue;
      const rel = r.memory.getRelationship(params.accountId, params.displayName);
      listeners.push({ r, affinity: rel.affinity });
    }

    const responderIds = namedResponders.slice(0, 3).map((r) => r.profile.id);
    const remainingSlots = Math.max(0, 3 - responderIds.length);

    if (remainingSlots > 0 && listeners.length > 0) {
      const speakerInfo = {
        accountId: params.accountId,
        displayName: params.displayName,
        x: params.x,
        y: params.y,
        floor: params.floor,
      };
      const verdicts = await this.llm.judgeNearbyRelevance({
        speakerName: params.displayName,
        utterance: params.content,
        clockText: formatTownClock(this.getClockState(now)),
        listeners: listeners.map(({ r, affinity }) => {
          const vis = this.speakerVisibility(r, speakerInfo);
          const frame = this.buildPerceptionFrame(r, {
            now,
            triggerSummary: `附近${Math.round(vis.distanceM)}m听到${params.displayName}大声说话`,
            speaker: speakerInfo,
          });
          return {
            residentId: r.profile.id,
            nickname: r.profile.nickname,
            occupation: r.profile.occupation,
            activityLabel: r.activityLabel,
            areaName: r.areaName,
            affinity,
            talkingToSpeaker: r.talkingToName === params.displayName,
            distanceM: vis.distanceM,
            seesSpeaker: vis.visible,
            speakerHiddenReason: vis.reason,
            perceptionSummary: formatPerceptionFrame(frame).replace(/\n/g, '｜').slice(0, 180),
          };
        }),
      });

      // 无关的人：不插话，但可能有个小动作（掏手机看 / 托腮琢磨）
      for (const v of verdicts) {
        if (v.relevant || !v.action) continue;
        const r = this.residents.get(v.residentId);
        if (!r) continue;
        r.actionPose = v.action;
        this.hooks.onResidentsDirty();
      }

      for (const v of verdicts.filter((item) => item.relevant).slice(0, remainingSlots)) {
        if (!responderIds.includes(v.residentId)) {
          responderIds.push(v.residentId);
        }
      }
    }

    if (responderIds.length === 0) return;

    await Promise.all(
      responderIds.map((residentId) =>
        this.handleHumanTalk({
          accountId: params.accountId,
          displayName: params.displayName,
          residentId,
          utterance: params.content,
          speakerX: params.x,
          speakerY: params.y,
          speakerFloor: params.floor,
          channel: 'nearby',
        }),
      ),
    );
  },
};
