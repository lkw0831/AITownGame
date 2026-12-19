/** ResidentEngine — Resident-to-resident social life: greetings, salience heartbeat, NPC conversations and gossip. */
import type { ResidentEngine } from '../residentEngine.js';
import { RIDER_RESIDENT_ID, formatTownClock, resolveResidentLandmark } from '@aitown/shared';
import { buildSecondhandGossip } from '../lifeDirector.js';
import {
  PLAYER_FOCUS_LOD_M,
  SALIENCE_SIGHTING_RANGE_M,
  formatPerceptionFrame,
  isWithinPlayerFocusLod,
} from '../agentPerception.js';
import { canPreemptSlot } from '../actionRunner.js';
import { VISION_GREET_RANGE_M } from '../residentVision.js';
import type { ResidentLifeState } from '../residentMemory.js';
import {
  PROACTIVE_GROUP_MIN_INTERVAL_MS,
  PROACTIVE_GROUP_MAX_INTERVAL_MS,
  type ResidentRuntime,
  PAIR_COOLDOWN_MS,
  GREET_COOLDOWN_MS,
  pickGreetingLine,
  PROACTIVE_ROMANCE_DM_MIN_MS,
  PROACTIVE_ROMANCE_DM_MAX_MS,
} from './helpers.js';

export const socialMethods = {
  /** Q10: Lazy routine-model refresh of a resident's ~200-char own life-arc summary snapshot. */
  maybeRefreshLifeSummaryAsync(this: ResidentEngine, r: ResidentRuntime, now = Date.now()): void {
    if (r.lifeSummaryRefreshing || this.closed || this.isDormant(now) || !this.llm.enabled) return;
    const total = r.memory.getMemoryCount();
    const existing = r.memory.getLifeSummary();
    const shouldRefresh =
      (total >= 5 && !existing) ||
      (existing !== null && total - existing.memoryCountAtBuild >= 8);
    if (!shouldRefresh) return;

    r.lifeSummaryRefreshing = true;
    const recentMemories = r.memory.retrieve('', null, 12, now);
    const lifeState = r.memory.getLifeState(now, this.day, this.minuteOfDay);
    void this.llm
      .refreshLifeSummary({
        resident: r.profile,
        retentionDays: r.memory.retentionDays,
        prevSummary: existing?.summary ?? null,
        recentMemories,
        lifeState,
      })
      .then((summary) => {
        if (summary && !this.closed) {
          r.memory.saveLifeSummary(summary, total, Date.now());
        }
      })
      .catch(() => {
        // Non-critical background snapshot refresh
      })
      .finally(() => {
        r.lifeSummaryRefreshing = false;
      });
  },

  /** 街坊看得见玩家（8m 内、玩家面朝自己、无遮挡）时主动打招呼（0 token 模板，每人每玩家 10 分钟冷却） */
  scanProactiveGreetings(this: ResidentEngine, now: number): void {
    if (this.onlinePlayers.length === 0 || !this.hooks.getPlayerPosition) return;
    for (const p of this.onlinePlayers) {
      const pos = this.hooks.getPlayerPosition(p.accountId);
      if (!pos?.online) continue;
      for (const r of this.residents.values()) {
        if (r.thinking || r.talkingToName || r.floor !== pos.floor) continue;
        if (now - (r.greetedAt[p.accountId] ?? 0) < GREET_COOLDOWN_MS) continue;
        if (this.isHiddenIndoors(r, now)) continue;
        // 看得见才打招呼：玩家在 8m 内、双方互相看得见（街坊视野锥 + 玩家面朝街坊 + 无楼体遮挡）
        const seen = r.sightings.find((s) => s.kind === 'player' && s.id === p.accountId);
        if (!seen || seen.distanceM > VISION_GREET_RANGE_M || !seen.facingMe) continue;
        r.greetedAt[p.accountId] = now;
        const from = this.toMeters(r.x, r.y);
        const to = this.toMeters(pos.x, pos.y);
        if (Math.hypot(to.u - from.u, to.w - from.w) > 1e-4) {
          r.yawRad = Math.atan2(to.u - from.u, to.w - from.w);
        }
        this.hooks.onResidentSpeak({
          residentId: r.profile.id,
          displayName: r.profile.nickname,
          channel: 'nearby',
          floor: r.floor,
          x: r.x,
          y: r.y,
          content: pickGreetingLine(r.profile.age, p.displayName, r.areaName),
          targetAccountId: p.accountId,
          targetName: p.displayName,
        });
        this.hooks.onResidentsDirty();
      }
    }
  },

  nextProactiveRomanceDelayMs(this: ResidentEngine): number {
    return (
      PROACTIVE_ROMANCE_DM_MIN_MS +
      Math.round(Math.random() * (PROACTIVE_ROMANCE_DM_MAX_MS - PROACTIVE_ROMANCE_DM_MIN_MS))
    );
  },

  nextProactiveDelayMs(this: ResidentEngine): number {
    return (
      PROACTIVE_GROUP_MIN_INTERVAL_MS +
      Math.round(Math.random() * (PROACTIVE_GROUP_MAX_INTERVAL_MS - PROACTIVE_GROUP_MIN_INTERVAL_MS))
    );
  },

  /**
   * Player-Focus LOD (42m) + Salience + Budget Gate autonomous loop (ADR 0019 / Q6):
   * - Only evaluates residents within 42m of online players (outside 42m: 0 autonomous LLM tokens).
   * - Restrained realism: sighting an approaching player triggers at most 1 reaction per 4 minutes,
   *   then stays naturally calm.
   * - Enforces per-resident (6/hr) & global (4/min) autonomous budgets (never touches human interaction).
   */
  async runSalienceHeartbeat(this: ResidentEngine, now: number): Promise<void> {
    if (this.isDormant(now) || this.residentOrder.length === 0 || !this.llm.enabled) return;

    const playerPositions: Array<{ accountId: string; displayName: string; x: number; y: number; floor: number; online: boolean }> = [];
    for (const p of this.onlinePlayers) {
      const pos = this.hooks.getPlayerPosition?.(p.accountId);
      if (pos?.online) {
        playerPositions.push({
          accountId: p.accountId,
          displayName: p.displayName,
          x: pos.x,
          y: pos.y,
          floor: pos.floor,
          online: true,
        });
      }
    }
    if (playerPositions.length === 0) return;

    const ppm = this.pxPerMeter();
    const eligible: Array<{
      r: ResidentRuntime;
      salienceScore: number;
      triggerKind: 'salience_sighting' | 'salience_idle';
      triggerSummary: string;
      sightedPlayerId?: string;
      sightedPlayerPos?: { accountId: string; displayName: string; x: number; y: number; floor: number };
    }> = [];

    const total = this.residentOrder.length;
    const startIdx = this.salienceCursor++ % total;
    for (let offset = 0; offset < total; offset++) {
      const id = this.residentOrder[(startIdx + offset) % total];
      const r = this.residents.get(id);
      if (
        !r ||
        r.moving ||
        r.thinking ||
        r.talkingToName ||
        r.activeWalk ||
        r.pendingCommitment ||
        now < r.commitmentUntilMs ||
        this.isHiddenIndoors(r, now) ||
        !canPreemptSlot(r.actionSlot, 'autonomous')
      ) {
        continue;
      }
      if (r.profile.id === RIDER_RESIDENT_ID && this.activeDelivery) continue;
      if (!isWithinPlayerFocusLod(r, playerPositions, ppm, PLAYER_FOCUS_LOD_M)) continue;

      const life = r.memory.getLifeState(now, this.day, this.minuteOfDay);
      if (life.overrideLandmarkId) continue;

      // Priority 1: newly spotted a player within restrained gaze range (14m, 4-min cooldown per player)
      const freshPlayerSighting = r.sightings.find(
        (s) =>
          s.kind === 'player' &&
          s.distanceM <= SALIENCE_SIGHTING_RANGE_M &&
          this.salienceGate.canReactToPlayerSighting(r.profile.id, s.id, now),
      );
      if (freshPlayerSighting && this.salienceGate.canSpendAutonomous(r.profile.id, now, true)) {
        const pPos = playerPositions.find((p) => p.accountId === freshPlayerSighting.id);
        eligible.push({
          r,
          salienceScore: 100 - freshPlayerSighting.distanceM,
          triggerKind: 'salience_sighting',
          triggerSummary: `在视线里看到真人${freshPlayerSighting.name}（约${Math.round(freshPlayerSighting.distanceM)}m，${freshPlayerSighting.action}），可克制地决定是否打个招呼、招招手或继续忙自己的`,
          sightedPlayerId: freshPlayerSighting.id,
          sightedPlayerPos: pPos,
        });
        continue;
      }

      // Priority 2: ordinary ambient autonomous decision inside player focus LOD
      if (this.salienceGate.canSpendAutonomous(r.profile.id, now, false)) {
        eligible.push({
          r,
          salienceScore: 10,
          triggerKind: 'salience_idle',
          triggerSummary: '在当前区域闲着，根据此刻所见决定要不要换个小活动、做个动作或溜达一下',
        });
      }
    }

    if (eligible.length === 0) return;
    eligible.sort((a, b) => b.salienceScore - a.salienceScore);
    const chosen = eligible[0];
    const r = chosen.r;

    if (!this.acquireActionSlot(r, 'autonomous')) return;
    this.salienceGate.recordAutonomous(r.profile.id, now);
    if (chosen.sightedPlayerId) {
      this.salienceGate.markPlayerSightingReacted(r.profile.id, chosen.sightedPlayerId, now);
    }

    try {
      const frame = this.buildPerceptionFrame(r, {
        now,
        triggerSummary: chosen.triggerSummary,
        freshVision: true,
      });
      const perceptionText = formatPerceptionFrame(frame);
      const recentMemories = r.memory.retrieve(r.areaName, null, 4, now);
      const availablePlaces = this.map.landmarks.map((l) => l.name);
      const { decision, metrics } = await this.llm.generateIdleDecision({
        resident: r.profile,
        retentionDays: r.memory.retentionDays,
        lifeSummary: r.memory.getLifeSummary()?.summary ?? null,
        clockText: frame.clockText,
        currentArea: r.areaName,
        availablePlaces,
        recentMemories,
        perceptionFrameText: perceptionText,
        salienceReason: chosen.triggerSummary,
      });

      if (metrics) {
        r.memory.recordDecisionLog({
          triggerKind: chosen.triggerKind,
          model: metrics.model,
          tier: metrics.tier,
          promptTokens: metrics.promptTokens,
          cacheHitTokens: metrics.cacheHitTokens,
          thinkingTokens: metrics.thinkingTokens,
          completionTokens: metrics.completionTokens,
          latencyMs: metrics.latencyMs,
          tools: [
            ...(decision?.actions?.map((a) => `idle:${a.type}`) ?? []),
            ...(decision?.goToPlace ? [`goTo:${decision.goToPlace}`] : []),
          ],
          speech: decision?.mutter ?? null,
          error: metrics.error ?? null,
          perceptionPreview: perceptionText,
        });
      }

      if (
        !decision ||
        this.closed ||
        this.isDormant() ||
        r.thinking ||
        r.talkingToName ||
        r.pendingCommitment ||
        Date.now() < r.commitmentUntilMs
      ) {
        return;
      }

      if (decision.activityLabel) {
        r.activityLabel = decision.activityLabel;
        this.hooks.onResidentsDirty();
      }
      if (decision.actions && decision.actions.length > 0) {
        this.executeAgentActions(r, decision.actions, {
          channel: 'autonomous',
          speaker: chosen.sightedPlayerPos ?? null,
          now: Date.now(),
        });
      }
      if (decision.goToPlace) {
        const target = resolveResidentLandmark(decision.goToPlace, this.map);
        if (target && target.name !== r.areaName) {
          this.planResidentDestination(
            r,
            target.id,
            decision.activityLabel ?? `去${target.name}`,
          );
          this.pushLastAction(r, `溜达去${target.name}`);
        }
      }
      if (decision.mutter && now - r.lastSpokeAt >= 45_000) {
        r.lastSpokeAt = Date.now();
        // Record autonomous resident thoughts/events in private memory only; never push unsolicited chat spam
        r.memory.addMemory({
          kind: 'event',
          summary: `在${r.areaName}${r.activityLabel}时念叨：“${decision.mutter}”`,
          importance: 4,
        });
      }
      this.maybeRefreshLifeSummaryAsync(r, Date.now());
    } finally {
      this.releaseActionSlot(r, 'autonomous');
    }
  },

  async tryAutonomousNpcChat(this: ResidentEngine, now: number): Promise<void> {
    if (this.isDormant(now)) return;
    const list = Array.from(this.residents.values()).filter(
      (r) => !r.moving && !r.thinking && !r.talkingToName,
    );
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.floor !== b.floor) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) > 210) continue;

        const pairKey = [a.profile.id, b.profile.id].sort().join('::');
        const nextAllowed = this.pairCooldowns.get(pairKey) ?? 0;
        if (now < nextAllowed) continue;

        this.pairCooldowns.set(pairKey, now + PAIR_COOLDOWN_MS);
        await this.runNpcConversation(a, b);
        return;
      }
    }
  },

  faceEachOther(this: ResidentEngine, a: ResidentRuntime, b: ResidentRuntime): void {
    const isoA = this.toMeters(a.x, a.y);
    const isoB = this.toMeters(b.x, b.y);
    if (!a.seatSlotId) a.yawRad = Math.atan2(isoB.u - isoA.u, isoB.w - isoA.w);
    if (!b.seatSlotId) b.yawRad = Math.atan2(isoA.u - isoB.u, isoA.w - isoB.w);
  },

  /** Trigger a background NPC-to-NPC conversation (recorded to both residents' memories, never pushed to players). */
  async runNpcEncounterBetween(this: ResidentEngine, idA: string, idB: string): Promise<boolean> {
    const a = this.residents.get(idA);
    const b = this.residents.get(idB);
    if (!a || !b || a === b) return false;
    await this.runNpcConversation(a, b);
    return true;
  },

  async runNpcConversation(this: ResidentEngine, a: ResidentRuntime, b: ResidentRuntime): Promise<void> {
    this.faceEachOther(a, b);
    const now = Date.now();
    a.talkingToName = b.profile.nickname;
    b.talkingToName = a.profile.nickname;
    a.talkingUntil = now + 45_000;
    b.talkingUntil = now + 45_000;

    const history: Array<{ speaker: string; text: string }> = [];
    const clockText = formatTownClock(this.getClockState(now));
    const lifeA = a.memory.getLifeState(now, this.day, this.minuteOfDay);
    const lifeB = b.memory.getLifeState(now, this.day, this.minuteOfDay);

    // Background NPC-to-NPC exchange never sets r.thinking so it never leaks a fake
    // "正在想怎么回你…" state to players or blocks direct human talk.
    try {
      // Turn 1: A opens casually to B (vents about hot life event / mini-arc when present!)
      const openPrompt = lifeA.obsession
        ? `（你们正好在${a.areaName}碰面，主动和${b.profile.nickname}打声招呼，顺口聊聊你此刻正挂念的事）`
        : `（你们正好在${a.areaName}碰面，主动和${b.profile.nickname}打声招呼聊两句）`;
      const openDecision = await this.llm.generateDialogue({
        resident: a.profile,
        retentionDays: a.memory.retentionDays,
        speakerName: b.profile.nickname,
        speakerIsHuman: false,
        utterance: openPrompt,
        clockText,
        areaName: a.areaName,
        activityLabel: a.activityLabel,
        relationship: a.memory.getRelationship(b.profile.id, b.profile.nickname),
        memories: a.memory.retrieve(b.profile.nickname, b.profile.id, 4),
        askedBeyondRetention: false,
        recentTurns: [],
        lifeState: lifeA,
      });
      if (this.closed) return;
      a.lastSpokeAt = Date.now();
      history.push({ speaker: a.profile.nickname, text: openDecision.speech });

      // Turn 2: B replies to A
      const replyDecision = await this.llm.generateDialogue({
        resident: b.profile,
        retentionDays: b.memory.retentionDays,
        speakerName: a.profile.nickname,
        speakerIsHuman: false,
        utterance: openDecision.speech,
        clockText,
        areaName: b.areaName,
        activityLabel: b.activityLabel,
        relationship: b.memory.getRelationship(a.profile.id, a.profile.nickname),
        memories: b.memory.retrieve(openDecision.speech, a.profile.id, 4),
        askedBeyondRetention: false,
        recentTurns: history,
        lifeState: lifeB,
      });
      if (this.closed) return;
      b.lastSpokeAt = Date.now();

      // Persist full NPC-to-NPC exchange in backend memories so players only learn about it if they ask
      const aSummary =
        openDecision.memorySummary ??
        `在${a.areaName}遇到${b.profile.nickname}聊了几句：我说“${openDecision.speech.slice(0, 50)}”，${b.profile.nickname}回“${replyDecision.speech.slice(0, 50)}”`;
      const bSummary =
        replyDecision.memorySummary ??
        `在${b.areaName}遇到${a.profile.nickname}聊了几句：${a.profile.nickname}说“${openDecision.speech.slice(0, 50)}”，我回“${replyDecision.speech.slice(0, 50)}”`;
      this.recordOutcome(a, b.profile.id, b.profile.nickname, {
        ...openDecision,
        memorySummary: aSummary,
      });
      this.recordOutcome(b, a.profile.id, a.profile.nickname, {
        ...replyDecision,
        memorySummary: bSummary,
      });

      // Organic street gossip propagation (0 extra tokens!): salient life twists become secondhand rumors
      this.recordSecondhandGossip(b, a, lifeA);
      this.recordSecondhandGossip(a, b, lifeB);
    } finally {
      a.talkingUntil = Date.now() + 8_000;
      b.talkingUntil = Date.now() + 8_000;
      this.hooks.onResidentsDirty();
    }
  },

  recordOutcome(
    this: ResidentEngine,
    r: ResidentRuntime,
    partnerId: string,
    partnerName: string,
    decision: {
      privateNote: string | null;
      memorySummary: string | null;
      importance: number;
      affinityDelta: number;
      faceDelta: number;
      addFavor: string | null;
    },
  ): void {
    if (decision.memorySummary || decision.privateNote) {
      r.memory.addMemory({
        kind: 'conversation',
        partnerId,
        partnerName,
        summary: decision.memorySummary ?? `和${partnerName}聊了几句`,
        privateNote: decision.privateNote,
        importance: decision.importance,
      });
    }
    r.memory.applyRelationshipDelta({
      targetId: partnerId,
      targetName: partnerName,
      affinityDelta: decision.affinityDelta,
      faceDelta: decision.faceDelta,
      addFavor: decision.addFavor,
    });
  },

  recordSecondhandGossip(
    this: ResidentEngine,
    listener: ResidentRuntime,
    speaker: ResidentRuntime,
    life: ResidentLifeState,
  ): void {
    if (!life.obsession || life.obsessionImportance < 7) return;
    const rumor = buildSecondhandGossip(speaker.profile.nickname, life.obsessionKey, life.obsession);
    const isGossipHub =
      listener.profile.id === 'res_zhang_niangniang' ||
      listener.profile.id === 'res_wang_laoban';
    listener.memory.addGossipIfNew({
      sourceId: speaker.profile.id,
      sourceName: speaker.profile.nickname,
      dedupToken: life.obsessionKey ?? rumor.slice(0, 20),
      summary: rumor,
      importance: isGossipHub ? 9 : 7,
    });
  },
};
