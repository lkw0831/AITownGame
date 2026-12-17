/** ResidentEngine — Romance: relationship context, jealousy, co-seating dates and proactive DMs. */
import type { ResidentEngine } from '../residentEngine.js';
import {
  PUBLIC_GROUP_ID,
  RIDER_RESIDENT_ID,
  formatTownClock,
  hasResidentPhone,
  isRomanceEligible,
  type PhoneMessage,
  type PhoneThread,
  type RomanceLabel,
} from '@aitown/shared';
import type { DialogueDecision, RomancePromptContext } from '../llmClient.js';
import {
  type ResidentRuntime,
  type RomanceChangeEvent,
  CO_SEAT_RADIUS_PX,
  EYEWITNESS_RADIUS_PX,
  PROACTIVE_ROMANCE_PAIR_COOLDOWN_MS,
  JEALOUSY_RETRIGGER_COOLDOWN_MS,
  GOSSIP_WITNESS_IDS,
} from './helpers.js';

export const romanceMethods = {
  buildRomanceContext(
    this: ResidentEngine,
    r: ResidentRuntime,
    speakerAccountId: string,
    nowMs: number,
  ): RomancePromptContext | null {
    if (!r.profile.romanceOpen) return null;
    const accounts = this.db.listAccountsForRomance();
    const speaker = accounts.find((a) => a.id === speakerAccountId);
    const eligible = Boolean(speaker && isRomanceEligible(r.profile, speaker.gender));
    const candidatePlayerNames = accounts
      .filter((a) => a.id !== speakerAccountId && isRomanceEligible(r.profile, a.gender))
      .map((a) => a.displayName)
      .slice(0, 6);
    return { eligible, candidatePlayerNames, nowMs };
  },

  emitRomanceChangeIfNeeded(
    this: ResidentEngine,
    accountId: string,
    r: ResidentRuntime,
    prevLabel: RomanceLabel | null,
    nextLabel: RomanceLabel | null,
    justConfessed: boolean,
  ): void {
    if (prevLabel === nextLabel && !justConfessed) return;
    let event: RomanceChangeEvent | undefined;
    if (justConfessed || (nextLabel === '恋爱中' && prevLabel !== '恋爱中')) {
      event = {
        kind: 'confession',
        residentName: r.profile.nickname,
        detail: `你和${r.profile.nickname}正式在一起了`,
      };
    } else if (prevLabel === '吃醋中' && nextLabel !== '吃醋中') {
      event = {
        kind: 'soothed',
        residentName: r.profile.nickname,
        detail: `${r.profile.nickname}消气了，愿意继续好好聊`,
      };
    } else if (nextLabel && nextLabel !== '吃醋中') {
      event = {
        kind: 'stage',
        residentName: r.profile.nickname,
        detail: `你和${r.profile.nickname}的关系进入「${nextLabel}」`,
      };
    }
    this.hooks.onRomanceChange?.(accountId, r.profile.id, nextLabel, event);
  },

  applyRomanceOutcome(this: ResidentEngine, params: {
    r: ResidentRuntime;
    accountId: string;
    displayName: string;
    decision: DialogueDecision;
    resolvedObsessionBonus: boolean;
    isPublicGroup: boolean;
    skipDateMove?: boolean;
    nowMs: number;
  }): void {
    const {
      r,
      accountId,
      displayName,
      decision,
      resolvedObsessionBonus,
      isPublicGroup,
      skipDateMove,
      nowMs,
    } = params;
    if (!r.profile.romanceOpen) return;

    const accounts = this.db.listAccountsForRomance();
    const speaker = accounts.find((a) => a.id === accountId);

    // 1) Direct romance evolution with opposite-gender real human
    if (speaker && isRomanceEligible(r.profile, speaker.gender)) {
      const prevRel = r.memory.getRelationship(accountId, displayName);
      const prevLabel = r.memory.getRomanceLabel(accountId, nowMs);
      const totalDelta = (decision.romanceDelta ?? 0) + (resolvedObsessionBonus ? 12 : 0);
      const hasMutation =
        totalDelta !== 0 ||
        Boolean(decision.romanceNote) ||
        Boolean(decision.acceptConfession) ||
        Boolean(decision.sootheJealousy);

      if (hasMutation) {
        const nextRel = r.memory.applyRelationshipDelta({
          targetId: accountId,
          targetName: displayName,
          romanceDelta: totalDelta,
          romanceNote: decision.romanceNote,
          acceptConfession: decision.acceptConfession,
          sootheJealousy: decision.sootheJealousy,
          nowMs,
        });
        const nextLabel = r.memory.getRomanceLabel(accountId, nowMs);
        const justConfessed = !prevRel.romanceCommitted && nextRel.romanceCommitted;
        if (justConfessed) {
          r.memory.addMemory({
            kind: 'reflection',
            partnerId: accountId,
            partnerName: displayName,
            summary: `和${displayName}表白确认了心意，正式开始谈恋爱`,
            importance: 10,
            createdAt: nowMs,
          });
        }
        this.emitRomanceChangeIfNeeded(accountId, r, prevLabel, nextLabel, justConfessed);
      }

      // 2) Date invite acceptance -> walk to landmark for 30 minutes
      if (!skipDateMove && decision.acceptDateLandmark) {
        const lm = this.map.landmarks.find((l) => l.id === decision.acceptDateLandmark);
        if (lm) {
          this.executeCommitmentDeparture(
            r,
            {
              kind: 'landmark',
              landmarkId: lm.id,
              landmarkName: lm.name,
              activityLabel: `赴${displayName}的约`,
              departAtMs: nowMs,
              stayMinutes: 30,
              partnerName: displayName,
            },
            nowMs,
          );
        }
      }

      // 3) Public group flirt eyewitness check (Q3: real evidence in shared group)
      if (isPublicGroup && (decision.romanceDelta ?? 0) >= 3) {
        for (const other of this.findOtherAmbiguousResidents(accountId, r.profile.id)) {
          if (!hasResidentPhone(other.profile)) continue;
          this.triggerMultiTimingJealousy(
            other,
            accountId,
            displayName,
            `在街坊大群里当众跟${r.profile.nickname}眉来眼去`,
            nowMs,
          );
        }
      }
    }

    // 4) Third-party matchmaking propagation (capped at romance = 25 so it sparks interest naturally)
    const imp = decision.matchmakeImpression;
    if (imp) {
      const target =
        accounts.find((a) => a.id !== accountId && a.displayName === imp.targetName) ??
        accounts.find(
          (a) =>
            a.id !== accountId &&
            (a.displayName.includes(imp.targetName) || imp.targetName.includes(a.displayName)),
        );
      if (target && isRomanceEligible(r.profile, target.gender)) {
        const prevLabel = r.memory.getRomanceLabel(target.id, nowMs);
        r.memory.applyRelationshipDelta({
          targetId: target.id,
          targetName: target.displayName,
          romanceDelta: imp.romanceDelta,
          maxRomanceCap: 25,
          romanceNote: imp.note,
          nowMs,
        });
        r.memory.addMemory({
          kind: 'gossip',
          partnerId: target.id,
          partnerName: target.displayName,
          summary: `听${displayName}说起${target.displayName}：${imp.note}`,
          importance: 7,
          createdAt: nowMs,
        });
        const nextLabel = r.memory.getRomanceLabel(target.id, nowMs);
        this.emitRomanceChangeIfNeeded(target.id, r, prevLabel, nextLabel, false);
      }
    }
  },

  findOtherAmbiguousResidents(this: ResidentEngine, accountId: string, excludeResidentId: string): ResidentRuntime[] {
    const out: ResidentRuntime[] = [];
    for (const r of this.residents.values()) {
      if (!r.profile.romanceOpen || r.profile.id === excludeResidentId) continue;
      const rel = r.memory.getRelationship(accountId);
      if (rel.romance >= 35) out.push(r);
    }
    return out;
  },

  /**
   * Real-evidence jealousy trigger (no psychic omniscient detection).
   * Deducts romance, enters temporary cold-shoulder state, records memory, and sends a light-comedy DM.
   */
  triggerMultiTimingJealousy(
    this: ResidentEngine,
    jealousResident: ResidentRuntime,
    accountId: string,
    displayName: string,
    reason: string,
    nowMs = Date.now(),
  ): boolean {
    const key = `${accountId}:${jealousResident.profile.id}`;
    const lastAt = this.jealousyTriggeredAt.get(key) ?? 0;
    if (nowMs - lastAt < JEALOUSY_RETRIGGER_COOLDOWN_MS) return false;
    const cur = jealousResident.memory.getRelationship(accountId, displayName);
    if (cur.romance < 35 || cur.jealousUntilMs > nowMs) return false;

    this.jealousyTriggeredAt.set(key, nowMs);
    const repeat = cur.jealousyStrikes > 0;
    jealousResident.memory.applyRelationshipDelta({
      targetId: accountId,
      targetName: displayName,
      romanceDelta: repeat ? -22 : -16,
      triggerJealousyMs: repeat ? 2 * 3600_000 : 45 * 60_000,
      romanceNote: `发现${displayName}${reason.slice(0, 32)}，心里很不爽`,
      nowMs,
    });
    jealousResident.memory.addMemory({
      kind: 'event',
      partnerId: accountId,
      partnerName: displayName,
      summary: `吃醋抓包：发现${displayName}${reason}`,
      privateNote: repeat ? '又是老毛病，这人太花心了' : '嘴上不说，心里酸得很',
      importance: 9,
      createdAt: nowMs,
    });
    jealousResident.memory.updateLifeState(
      { mood: 'annoyed', moodUntilMs: nowMs + 45 * 60_000 },
      nowMs,
    );

    this.hooks.onRomanceChange?.(accountId, jealousResident.profile.id, '吃醋中', {
      kind: 'jealous',
      residentName: jealousResident.profile.nickname,
      detail: `${jealousResident.profile.nickname}吃醋了：${reason}`,
    });

    if (hasResidentPhone(jealousResident.profile)) {
      void this.sendProactiveRomanceDmInternal(jealousResident, accountId, displayName, 'jealous', reason, nowMs);
    }
    return true;
  },

  trackDeliveryMultiTimingSlip(
    this: ResidentEngine,
    accountId: string,
    displayName: string,
    recipient: ResidentRuntime,
    itemName: string,
    nowMs: number,
  ): void {
    const cutoff = nowMs - 24 * 3600_000;
    const prev = (this.recentRomanceDeliveries.get(accountId) ?? []).filter((d) => d.at >= cutoff);
    prev.push({
      residentId: recipient.profile.id,
      residentName: recipient.profile.nickname,
      itemName,
      at: nowMs,
    });
    this.recentRomanceDeliveries.set(accountId, prev.slice(-8));

    const distinctOtherIds = Array.from(
      new Set(prev.filter((d) => d.residentId !== recipient.profile.id).map((d) => d.residentId)),
    );
    if (distinctOtherIds.length === 0) return;

    const triggeredNames: string[] = [];
    for (const otherId of distinctOtherIds) {
      const other = this.residents.get(otherId);
      if (!other) continue;
      const ok = this.triggerMultiTimingJealousy(
        other,
        accountId,
        displayName,
        `今天刚给自己送完外卖，转头又给${recipient.profile.nickname}点了「${itemName}」（骑手阿飞说漏嘴了）`,
        nowMs,
      );
      if (ok) triggeredNames.push(other.profile.nickname);
    }

    if (triggeredNames.length > 0) {
      const rider = this.residents.get(RIDER_RESIDENT_ID);
      if (rider) {
        const msg = this.db.savePhoneMessage({
          threadId: PUBLIC_GROUP_ID,
          senderKind: 'resident',
          senderId: rider.profile.id,
          senderName: rider.profile.nickname,
          content: `刚给${recipient.profile.nickname}送完「${itemName}」回来，今天净跑${displayName}的暖心单了，一会儿给${triggeredNames[0]}送一会儿给${recipient.profile.nickname}送，老板生意照顾得真周到哈哈！`,
        });
        this.hooks.onPhoneMessage?.(msg, null);
      }
    }
  },

  /**
   * 0-Token 3D Co-Seating Date & Eyewitness Jealousy scan.
   * Publicly callable in tests so unit tests can verify deterministic progression without timers.
   */
  scanCoSeatingDates(this: ResidentEngine, nowMs = Date.now(), elapsedMs = 15_000): void {
    if (!this.hooks.getPlayerPosition) return;
    const activeKeys = new Set<string>();

    for (const p of this.onlinePlayers) {
      const pos = this.hooks.getPlayerPosition(p.accountId);
      if (!pos?.online || !pos.seatSlotId) continue;
      const account = this.db.getAccountById(p.accountId);
      if (!account) continue;

      for (const r of this.residents.values()) {
        if (!isRomanceEligible(r.profile, account.gender)) continue;
        if (!r.seatSlotId || r.floor !== pos.floor) continue;
        if (Math.hypot(r.x - pos.x, r.y - pos.y) > CO_SEAT_RADIUS_PX) continue;

        const pairKey = `${p.accountId}:${r.profile.id}`;
        activeKeys.add(pairKey);

        // 1) Accumulate co-seating date time (every coSeatTickMs -> romance +6, max 2/day)
        const daily = this.coSeatDailyCount.get(pairKey);
        const usedToday = daily && daily.day === this.day ? daily.count : 0;
        const nextMs = (this.coSeatAccumMs.get(pairKey) ?? 0) + elapsedMs;
        if (usedToday < 2 && nextMs >= this.coSeatTickMs) {
          this.coSeatAccumMs.set(pairKey, 0);
          this.coSeatDailyCount.set(pairKey, { day: this.day, count: usedToday + 1 });
          const prevLabel = r.memory.getRomanceLabel(p.accountId, nowMs);
          r.memory.applyRelationshipDelta({
            targetId: p.accountId,
            targetName: p.displayName,
            affinityDelta: 3,
            romanceDelta: 6,
            romanceNote: `在${r.areaName}并排坐着一块儿呆了会儿，气氛挺舒服的`,
            nowMs,
          });
          r.memory.addMemory({
            kind: 'event',
            partnerId: p.accountId,
            partnerName: p.displayName,
            summary: `和${p.displayName}一起坐在${r.areaName}约会聊天，感觉挺自然舒心`,
            importance: 7,
            createdAt: nowMs,
          });
          const nextLabel = r.memory.getRomanceLabel(p.accountId, nowMs);
          this.emitRomanceChangeIfNeeded(p.accountId, r, prevLabel, nextLabel, false);
        } else {
          this.coSeatAccumMs.set(pairKey, nextMs);
        }

        // 2) 3D Eyewitness jealousy check (same floor within 420px)
        const others = this.findOtherAmbiguousResidents(p.accountId, r.profile.id);
        for (const other of others) {
          const otherSaw =
            other.floor === pos.floor && Math.hypot(other.x - pos.x, other.y - pos.y) <= EYEWITNESS_RADIUS_PX;
          const gossipWitness = !otherSaw
            ? Array.from(this.residents.values()).find(
                (w) =>
                  GOSSIP_WITNESS_IDS.has(w.profile.id) &&
                  w.floor === pos.floor &&
                  Math.hypot(w.x - pos.x, w.y - pos.y) <= EYEWITNESS_RADIUS_PX,
              )
            : null;
          if (!otherSaw && !gossipWitness) continue;

          const reason = otherSaw
            ? `在${r.areaName}亲眼撞见你和${r.profile.nickname}并排坐在一起`
            : `${gossipWitness!.profile.nickname}在${r.areaName}撞见你和${r.profile.nickname}一起约会并传开了`;
          const triggered = this.triggerMultiTimingJealousy(
            other,
            p.accountId,
            p.displayName,
            reason,
            nowMs,
          );
          if (triggered && gossipWitness) {
            this.publishFeedPost({
              category: 'life_event',
              authorId: gossipWitness.profile.id,
              authorName: gossipWitness.profile.nickname,
              content: `刚才路过${r.areaName}，瞄到${p.displayName}和${r.profile.nickname}坐一块儿聊得正欢，咦，前两天不是还跟${other.profile.nickname}走得近嘛？`,
              landmarkId: null,
              residentIds: [gossipWitness.profile.id, r.profile.id, other.profile.id],
            });
          }
        }
      }
    }

    // Clear stale accumulators for pairs no longer co-seated
    for (const key of this.coSeatAccumMs.keys()) {
      if (!activeKeys.has(key)) this.coSeatAccumMs.delete(key);
    }
  },

  /** Active-only proactive 1v1 DM from an ambiguous/dating single NPC (0 tokens when dormant). */
  async runProactiveRomanceDm(this: ResidentEngine, nowMs = Date.now()): Promise<boolean> {
    if (this.isDormant(nowMs) || this.onlinePlayers.length === 0) return false;
    const candidates: Array<{ r: ResidentRuntime; accountId: string; displayName: string }> = [];
    for (const p of this.onlinePlayers) {
      const account = this.db.getAccountById(p.accountId);
      if (!account) continue;
      for (const r of this.residents.values()) {
        if (!isRomanceEligible(r.profile, account.gender) || !hasResidentPhone(r.profile)) continue;
        if (r.thinking) continue;
        const rel = r.memory.getRelationship(p.accountId, p.displayName);
        if (rel.romance < 35 || rel.jealousUntilMs > nowMs) continue;
        const pairKey = `${p.accountId}:${r.profile.id}`;
        const lastDm = this.proactiveRomanceDmAt.get(pairKey) ?? 0;
        if (nowMs - lastDm < PROACTIVE_ROMANCE_PAIR_COOLDOWN_MS) continue;
        candidates.push({ r, accountId: p.accountId, displayName: p.displayName });
      }
    }
    if (candidates.length === 0) return false;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    this.proactiveRomanceDmAt.set(`${picked.accountId}:${picked.r.profile.id}`, nowMs);
    await this.sendProactiveRomanceDmInternal(
      picked.r,
      picked.accountId,
      picked.displayName,
      'invite',
      undefined,
      nowMs,
    );
    return true;
  },

  async sendProactiveRomanceDmInternal(
    this: ResidentEngine,
    r: ResidentRuntime,
    accountId: string,
    displayName: string,
    kind: 'invite' | 'jealous',
    jealousReason: string | undefined,
    nowMs: number,
  ): Promise<void> {
    const dm = this.db.ensureDmThread(accountId, r.profile.id);
    if (!dm) return;
    const targetAccountIds = [accountId];
    const rel = r.memory.getRelationship(accountId, displayName);
    const lifeState = r.memory.getLifeState(nowMs, this.day, this.minuteOfDay);
    const clockText = formatTownClock(this.getClockState(nowMs));
    const generated = await this.llm.generateProactiveRomanceDm({
      resident: r.profile,
      retentionDays: r.memory.retentionDays,
      targetName: displayName,
      clockText,
      areaName: r.areaName,
      activityLabel: r.activityLabel,
      relationship: rel,
      kind,
      jealousReason,
      lifeState,
    });
    if (this.closed) return;
    const emitted: PhoneMessage[] = [];
    const rollingTurns: Array<{ speaker: string; text: string }> = [];
    await this.emitResidentPhoneBubbles({
      thread: dm,
      resident: r,
      bubbles: generated.bubbles,
      targetAccountIds,
      emitted,
      rollingTurns,
    });
    r.memory.addMemory({
      kind: 'conversation',
      partnerId: accountId,
      partnerName: displayName,
      summary: generated.memorySummary,
      importance: kind === 'jealous' ? 8 : 6,
      createdAt: nowMs,
    });
  },

  hasExplicitResidentMention(this: ResidentEngine, thread: PhoneThread, content: string): boolean {
    return thread.memberIds.some((id) => {
      const profile = this.residents.get(id)?.profile;
      if (!profile) return false;
      return content.includes(`@${profile.nickname}`) || content.includes(`@${profile.name}`);
    });
  },
};
