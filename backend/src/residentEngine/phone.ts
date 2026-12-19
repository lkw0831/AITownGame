/** ResidentEngine — Town phone: DMs, group chats, typing indicators and proactive group topics. */
import type { ResidentEngine } from '../residentEngine.js';
import {
  MAX_MENTION_RESPONDERS,
  PUBLIC_GROUP_ID,
  extractFirstHttpUrl,
  extractMentionedAccountIds,
  formatTownClock,
  hasResidentPhone,
  type PhoneMessage,
  type PhoneThread,
} from '@aitown/shared';
import { pickProactiveTopicSeed } from '../proactiveTopics.js';
import type { UrlReadResult } from '../urlReader.js';
import {
  PROACTIVE_GROUP_QUIET_MS,
  PROACTIVE_MENTION_PLAYER_PROB,
  BUBBLE_PAUSE_MIN_MS,
  BUBBLE_PAUSE_MAX_MS,
  type ResidentRuntime,
  MULTI_HUMAN_WINDOW_MS,
  MULTI_HUMAN_NPC_COOLDOWN_MS,
  MULTI_HUMAN_NPC_SPEAK_CHANCE,
} from './helpers.js';

export const phoneMethods = {
  /**
   * 0-Token natural group chat router:
   * - Explicit @mention or name call -> guaranteed reply (capped at MAX_MENTION_RESPONDERS = 3)
   * - Otherwise score members by active life events, expertise keywords, chatty hub role, & recent speakers
   *   and pick 1~2 natural responders so group chats never turn into 10-bot spam.
   */
  selectPhoneResponders(
    this: ResidentEngine,
    thread: PhoneThread,
    content: string,
    recentMsgs: PhoneMessage[],
    nowMs = Date.now(),
  ): { responderIds: string[]; explicitMentions: string[] } {
    // Real-player 1v1 chats and pure-human groups never trigger NPCs / LLM.
    if (thread.kind === 'player_dm') return { responderIds: [], explicitMentions: [] };
    const candidates = thread.memberIds
      .map((id) => this.residents.get(id))
      .filter((r): r is ResidentRuntime => Boolean(r && hasResidentPhone(r.profile)));

    if (candidates.length === 0) return { responderIds: [], explicitMentions: [] };
    if (thread.kind === 'dm') {
      return { responderIds: [candidates[0].profile.id], explicitMentions: [candidates[0].profile.id] };
    }

    const humanCandidates =
      thread.kind === 'public_group'
        ? this.db.listRegisteredPhoneContacts()
        : (thread.playerMembers ?? []);
    const mentionsHuman =
      extractMentionedAccountIds(content, humanCandidates, { requireAt: true }).length > 0;

    const explicit: string[] = [];
    for (const r of candidates) {
      const nick = r.profile.nickname;
      const name = r.profile.name;
      const shortAlias = nick.length >= 4 ? nick.slice(-2) : null;
      if (
        content.includes(`@${nick}`) ||
        content.includes(`@${name}`) ||
        content.includes(nick) ||
        content.includes(name) ||
        (shortAlias && (content.includes(`@${shortAlias}`) || content.includes(shortAlias)))
      ) {
        explicit.push(r.profile.id);
      }
    }
    if (explicit.length > 0) {
      return {
        responderIds: explicit.slice(0, MAX_MENTION_RESPONDERS),
        explicitMentions: explicit.slice(0, MAX_MENTION_RESPONDERS),
      };
    }
    // Explicitly talking to a real player: NPCs never butt in, even with a URL.
    if (mentionsHuman) return { responderIds: [], explicitMentions: [] };

    const recentSpeakerIds = new Set(
      recentMsgs
        .slice(-4)
        .filter((m) => m.senderKind === 'resident')
        .map((m) => m.senderId),
    );
    const hasUrl = Boolean(extractFirstHttpUrl(content));

    if (!hasUrl && this.isMultiHumanBurst(recentMsgs, nowMs)) {
      if (Math.random() >= MULTI_HUMAN_NPC_SPEAK_CHANCE) {
        return { responderIds: [], explicitMentions: [] };
      }
    }

    const scored = candidates.map((r) => {
      let score = Math.random() * 12;
      const life = r.memory.getLifeState(nowMs, this.day, this.minuteOfDay);
      if (life.obsession) score += 28;
      if (recentSpeakerIds.has(r.profile.id)) score += 18;
      if (
        r.profile.id === 'res_zhang_niangniang' ||
        r.profile.id === 'res_wang_laoban' ||
        r.profile.id === 'res_xiaobao'
      ) {
        score += 14;
      }
      // Keyword affinity against occupation & cognitive domain expertise
      const expertiseTokens = `${r.profile.occupation} ${r.profile.cognitive.domainExpertise}`
        .split(/[、，。,\s()（）/]+/)
        .filter((w) => w.length >= 2);
      for (const tok of expertiseTokens) {
        if (content.includes(tok)) {
          score += 24;
          break;
        }
      }
      // Tech/code links naturally attract Xiao Chen
      if (hasUrl && /github|arxiv|docs|ai|code|技术|代码|框架/i.test(content) && r.profile.id === 'res_chen_hao') {
        score += 35;
      }
      if (hasUrl && /银行|存款|利率|理财|防诈|骗/i.test(content) && (r.profile.id === 'res_sun_ting' || r.profile.id === 'res_zhou_pianjing')) {
        score += 30;
      }
      if (hasUrl && /医|药|养生|体检|病|健康/i.test(content) && r.profile.id === 'res_li_daifu') {
        score += 30;
      }
      return { id: r.profile.id, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const wantTwo = !hasUrl && scored.length >= 2 && (content.length >= 10 || Math.random() < 0.45);
    return {
      responderIds: scored.slice(0, wantTwo ? 2 : 1).map((s) => s.id),
      explicitMentions: [],
    };
  },

  /** ≥2 distinct humans chatting within the window AND an NPC spoke recently -> NPCs lay low. */
  isMultiHumanBurst(this: ResidentEngine, recentMsgs: PhoneMessage[], nowMs: number): boolean {
    const humanIds = new Set<string>();
    let lastResidentAt = -Infinity;
    for (const m of recentMsgs) {
      if (m.senderKind === 'player' && nowMs - m.createdAt <= MULTI_HUMAN_WINDOW_MS) {
        humanIds.add(m.senderId);
      } else if (m.senderKind === 'resident') {
        lastResidentAt = Math.max(lastResidentAt, m.createdAt);
      }
    }
    return (
      humanIds.size >= 2 && nowMs - lastResidentAt < MULTI_HUMAN_NPC_COOLDOWN_MS
    );
  },

  /**
   * Handle sending a Town Phone message (public group, custom group, or 1v1 DM).
   * Persists immediately and triggers natural staggered resident replies (incl. live SSRF-safe URL reading).
   */
  handlePhoneSendMessage(this: ResidentEngine, params: {
    accountId: string;
    displayName: string;
    threadId: string;
    content: string;
  }): {
    ok: boolean;
    error?: string;
    message?: PhoneMessage;
    repliesDone?: Promise<PhoneMessage[]>;
  } {
    const trimmed = params.content.trim();
    if (!trimmed) return { ok: false, error: '消息不能为空' };

    const thread = this.db.getPhoneThreadForAccount(params.accountId, params.threadId);
    if (!thread) return { ok: false, error: '会话不存在或无权访问' };

    this.markHumanActivity();
    const targetAccountIds = thread.kind === 'public_group' ? null : thread.playerMemberIds;

    const saved = this.db.savePhoneMessage({
      threadId: thread.id,
      senderKind: 'player',
      senderId: params.accountId,
      senderName: params.displayName,
      content: trimmed,
    });
    this.hooks.onPhoneMessage?.(saved, targetAccountIds);

    const repliesDone = this.dispatchPhoneReplies(thread, params.accountId, params.displayName, trimmed);
    return { ok: true, message: saved, repliesDone };
  },

  async dispatchPhoneReplies(
    this: ResidentEngine,
    thread: PhoneThread,
    accountId: string,
    displayName: string,
    content: string,
  ): Promise<PhoneMessage[]> {
    // One reply burst per thread; a concurrent message is queued (explicit @resident wins) instead of dropped.
    if (this.activePhoneThreads.has(thread.id)) {
      const pending = this.pendingPhoneTriggers.get(thread.id);
      const urgent = this.hasExplicitResidentMention(thread, content);
      if (!pending || urgent) {
        this.pendingPhoneTriggers.set(thread.id, { accountId, displayName, content });
      }
      return [];
    }
    this.activePhoneThreads.add(thread.id);

    const emitted: PhoneMessage[] = [];
    try {
      const recentMsgs = this.db.getPhoneMessages(thread.id, 10);
      const targetAccountIds = thread.kind === 'public_group' ? null : thread.playerMemberIds;
      const { responderIds } = this.selectPhoneResponders(thread, content, recentMsgs);
      if (responderIds.length === 0) return [];

      // Live, zero-cache URL read ONCE per message (shared across responders in group)
      const url = extractFirstHttpUrl(content);
      let urlReading: UrlReadResult | null = null;
      if (url) {
        const firstRes = this.residents.get(responderIds[0]);
        if (firstRes) {
          this.hooks.onPhoneTyping?.(
            {
              threadId: thread.id,
              residentId: firstRes.profile.id,
              residentName: firstRes.profile.nickname,
              typing: true,
            },
            targetAccountIds,
          );
          firstRes.actionPose = 'phone';
          this.hooks.onResidentsDirty();
        }
        urlReading = await this.urlReader(url);
      }

      const memberNames = thread.memberIds
        .map((id) => this.residents.get(id)?.profile.nickname)
        .filter((v): v is string => Boolean(v))
        .concat((thread.playerMembers ?? []).map((p) => p.displayName));

      const rollingTurns: Array<{ speaker: string; text: string }> = recentMsgs
        .slice(-6)
        .map((m) => ({ speaker: m.senderName, text: m.content }));

      for (let i = 0; i < responderIds.length; i++) {
        const resId = responderIds[i];
        const r = this.residents.get(resId);
        if (!r || !hasResidentPhone(r.profile)) continue;

        this.beginPhoneTyping(thread.id, r, targetAccountIds);

        try {
          await this.sleepPhoneTypingJitter(0.7, 0.7);

          const now = Date.now();
          const speakerPos = this.hooks.getPlayerPosition?.(accountId) ?? null;
          const speakerLandmark = this.resolvePositionLandmark(speakerPos);
          this.acquireActionSlot(r, 'commitment_or_phone');

          const episode = await this.runHumanReActEpisode({
            r,
            channel: 'phone',
            triggerKind: thread.kind === 'dm' ? 'phone_dm' : 'phone_group',
            accountId,
            displayName,
            utterance: content,
            speaker: speakerPos
              ? {
                  accountId,
                  displayName,
                  x: speakerPos.x,
                  y: speakerPos.y,
                  floor: speakerPos.floor,
                }
              : null,
            speakerLocationName: speakerLandmark?.name ?? null,
            recentTurns: rollingTurns.slice(-6),
            phoneContext: {
              threadTitle: thread.title,
              isGroup: thread.kind !== 'dm',
              groupMemberNames: memberNames,
              urlReading,
            },
            now,
          });
          const decision = episode.decision;
          const hadObsession = episode.hadObsession;

          const finishedAt = Date.now();
          r.lastSpokeAt = finishedAt;
          this.applyDialogueLifeEffect(r, decision, finishedAt, displayName);
          this.recordOutcome(r, accountId, displayName, decision);
          const speakerPosAfter = this.hooks.getPlayerPosition?.(accountId) ?? speakerPos;
          const committedMove = this.applyDialogueCommitment(
            r,
            decision,
            displayName,
            finishedAt,
            {
              accountId,
              utterance: content,
              recentTurns: rollingTurns.slice(-6),
              speakerPos: speakerPosAfter,
              speakerLandmark: this.resolvePositionLandmark(speakerPosAfter) ?? speakerLandmark,
            },
          );
          if (!committedMove && decision.actions && decision.actions.length > 0) {
            this.executeAgentActions(r, decision.actions, {
              channel: 'phone',
              speaker: speakerPosAfter
                ? {
                    accountId,
                    displayName,
                    x: speakerPosAfter.x,
                    y: speakerPosAfter.y,
                    floor: speakerPosAfter.floor,
                  }
                : null,
              now: finishedAt,
            });
          }
          this.applyRomanceOutcome({
            r,
            accountId,
            displayName,
            decision,
            resolvedObsessionBonus: Boolean(hadObsession && decision.resolveObsession),
            isPublicGroup: thread.id === PUBLIC_GROUP_ID,
            skipDateMove: committedMove,
            nowMs: finishedAt,
          });
          const familiarity = r.memory.getFamiliarity(accountId);
          this.hooks.onFamiliarityChange?.(accountId, r.profile.id, familiarity);

          const bubbles =
            decision.bubbles && decision.bubbles.length > 0 ? decision.bubbles : [decision.speech];
          await this.emitResidentPhoneBubbles({
            thread,
            resident: r,
            bubbles,
            targetAccountIds,
            emitted,
            rollingTurns,
          });
          this.maybeRefreshLifeSummaryAsync(r, finishedAt);
        } finally {
          this.clearPhoneTyping(thread.id, r, targetAccountIds, true);
        }
      }

      return emitted;
    } finally {
      this.finishPhoneThreadDispatch(thread);
    }
  },

  beginPhoneTyping(
    this: ResidentEngine,
    threadId: string,
    r: ResidentRuntime,
    targetAccountIds: string[] | null,
  ): void {
    this.hooks.onPhoneTyping?.(
      {
        threadId,
        residentId: r.profile.id,
        residentName: r.profile.nickname,
        typing: true,
      },
      targetAccountIds,
    );
    r.actionPose = 'phone';
    this.hooks.onResidentsDirty();
  },

  async sleepPhoneTypingJitter(this: ResidentEngine, baseFactor: number, spanFactor: number): Promise<void> {
    if (this.phoneTypingDelayMs <= 0) return;
    const jitter = Math.round(this.phoneTypingDelayMs * (baseFactor + Math.random() * spanFactor));
    await new Promise((resolve) => setTimeout(resolve, jitter));
  },

  clearPhoneTyping(
    this: ResidentEngine,
    threadId: string,
    r: ResidentRuntime,
    targetAccountIds: string[] | null,
    releaseSlot = false,
  ): void {
    r.actionPose = null;
    if (releaseSlot) this.releaseActionSlot(r, 'commitment_or_phone');
    this.hooks.onPhoneTyping?.(
      {
        threadId,
        residentId: r.profile.id,
        residentName: r.profile.nickname,
        typing: false,
      },
      targetAccountIds,
    );
    this.hooks.onResidentsDirty();
  },

  finishPhoneThreadDispatch(this: ResidentEngine, thread: PhoneThread): void {
    this.activePhoneThreads.delete(thread.id);
    const pending = this.pendingPhoneTriggers.get(thread.id);
    if (pending) {
      this.pendingPhoneTriggers.delete(thread.id);
      void this.dispatchPhoneReplies(
        thread,
        pending.accountId,
        pending.displayName,
        pending.content,
      );
    }
  },

  /**
   * Emit 1-3 human-like chunked phone bubbles sequentially from one resident turn,
   * keeping `phone:typing` active during the 0.8-2.2s inter-bubble pause (skipped when phoneTypingDelayMs === 0).
   */
  async emitResidentPhoneBubbles(this: ResidentEngine, params: {
    thread: PhoneThread;
    resident: ResidentRuntime;
    bubbles: string[];
    targetAccountIds: string[] | null;
    emitted: PhoneMessage[];
    rollingTurns: Array<{ speaker: string; text: string }>;
  }): Promise<void> {
    const clean = params.bubbles
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (clean.length === 0) return;

    for (let idx = 0; idx < clean.length; idx++) {
      if (idx > 0 && this.phoneTypingDelayMs > 0) {
        const pauseMs = Math.round(
          BUBBLE_PAUSE_MIN_MS + Math.random() * (BUBBLE_PAUSE_MAX_MS - BUBBLE_PAUSE_MIN_MS),
        );
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
      }
      const msg = this.db.savePhoneMessage({
        threadId: params.thread.id,
        senderKind: 'resident',
        senderId: params.resident.profile.id,
        senderName: params.resident.profile.nickname,
        content: clean[idx],
        createdAt: Date.now(),
      });
      params.emitted.push(msg);
      params.rollingTurns.push({ speaker: params.resident.profile.nickname, text: clean[idx] });
      this.hooks.onPhoneMessage?.(msg, params.targetAccountIds);
    }
  },

  /**
   * Active-only proactive group icebreaker: picks 1 quiet eligible group (public or online player's custom group),
   * has 1 resident start a diverse topic (occasionally @mentioning a familiar online player),
   * then allows 0-2 other group residents to chime in once before auto-stopping.
   */
  async runProactiveGroupTopic(
    this: ResidentEngine,
    now = Date.now(),
    options?: {
      threadId?: string;
      force?: boolean;
      mentionPlayer?: boolean;
      replyCount?: number;
      starterResidentId?: string;
    },
  ): Promise<PhoneMessage[]> {
    if (!options?.force && this.isDormant(now)) return [];

    const onlineAccountIds = this.onlinePlayers.map((p) => p.accountId);
    const eligibleGroups = this.db.listProactiveEligibleGroups(onlineAccountIds).filter((g) => {
      if (options?.threadId && g.id !== options.threadId) return false;
      if (this.activePhoneThreads.has(g.id)) return false;
      const hasAvailableResident = g.memberIds.some((id) => {
        const r = this.residents.get(id);
        return Boolean(r && hasResidentPhone(r.profile) && !r.thinking);
      });
      if (!hasAvailableResident) return false;
      if (!options?.force) {
        const latest = this.db.getPhoneMessages(g.id, 1);
        if (latest.length > 0 && now - latest[latest.length - 1].createdAt < PROACTIVE_GROUP_QUIET_MS) {
          return false;
        }
      }
      return true;
    });

    if (eligibleGroups.length === 0) return [];
    const thread = eligibleGroups[Math.floor(Math.random() * eligibleGroups.length)];
    const targetAccountIds = thread.kind === 'public_group' ? null : thread.playerMemberIds;

    this.activePhoneThreads.add(thread.id);
    const emitted: PhoneMessage[] = [];
    try {
      const availableResidents = thread.memberIds
        .map((id) => this.residents.get(id))
        .filter((r): r is ResidentRuntime => Boolean(r && hasResidentPhone(r.profile) && !r.thinking));
      if (availableResidents.length === 0) return [];

      const starter =
        (options?.starterResidentId
          ? availableResidents.find((r) => r.profile.id === options.starterResidentId)
          : undefined) ?? availableResidents[Math.floor(Math.random() * availableResidents.length)];

      const seed = pickProactiveTopicSeed(
        starter.profile,
        this.minuteOfDay / 60,
        this.recentProactiveSeedIds,
      );
      this.recentProactiveSeedIds.push(seed.id);
      if (this.recentProactiveSeedIds.length > 10) {
        this.recentProactiveSeedIds.splice(0, this.recentProactiveSeedIds.length - 10);
      }

      // ~25% chance to @mention an online player in this group (preferring familiar players)
      const groupOnlinePlayers =
        thread.kind === 'public_group'
          ? this.onlinePlayers
          : this.onlinePlayers.filter((p) => thread.playerMemberIds.includes(p.accountId));
      let mentionPlayerName: string | null = null;
      const shouldMention =
        groupOnlinePlayers.length > 0 &&
        (options?.mentionPlayer === true ||
          (options?.mentionPlayer !== false && Math.random() < PROACTIVE_MENTION_PLAYER_PROB));
      if (shouldMention) {
        const friendly = groupOnlinePlayers
          .map((p) => ({
            player: p,
            familiarity: starter.memory.getFamiliarity(p.accountId),
            affinity: starter.memory.getRelationship(p.accountId, p.displayName).affinity,
          }))
          .filter((entry) => entry.familiarity !== '有点不对付')
          .sort((a, b) => b.affinity - a.affinity);
        const pool = friendly.length > 0 ? friendly.slice(0, 3).map((e) => e.player) : groupOnlinePlayers;
        mentionPlayerName = pool[Math.floor(Math.random() * pool.length)].displayName;
      }

      const memberNames = thread.memberIds
        .map((id) => this.residents.get(id)?.profile.nickname)
        .filter((v): v is string => Boolean(v))
        .concat((thread.playerMembers ?? []).map((p) => p.displayName));

      const recentMsgs = this.db.getPhoneMessages(thread.id, 6);
      const rollingTurns: Array<{ speaker: string; text: string }> = recentMsgs.map((m) => ({
        speaker: m.senderName,
        text: m.content,
      }));
      const clockText = formatTownClock(this.getClockState(now));

      // Step 1: Starter opens the topic (1-2 chunked bubbles)
      this.hooks.onPhoneTyping?.(
        {
          threadId: thread.id,
          residentId: starter.profile.id,
          residentName: starter.profile.nickname,
          typing: true,
        },
        targetAccountIds,
      );
      starter.actionPose = 'phone';
      this.hooks.onResidentsDirty();
      let openerSpeech = '';
      try {
        if (this.phoneTypingDelayMs > 0) {
          const jitter = Math.round(this.phoneTypingDelayMs * (0.6 + Math.random() * 0.6));
          await new Promise((resolve) => setTimeout(resolve, jitter));
        }
        const opener = await this.llm.generateProactiveGroupOpener({
          resident: starter.profile,
          retentionDays: starter.memory.retentionDays,
          threadTitle: thread.title,
          groupMemberNames: memberNames,
          clockText,
          areaName: starter.areaName,
          activityLabel: starter.activityLabel,
          topicCategory: seed.category,
          topicAngle: seed.angle,
          fallbackBubbles: seed.fallbackBubbles,
          mentionPlayerName,
          recentTurns: rollingTurns.slice(-4),
          lifeState: starter.memory.getLifeState(Date.now(), this.day, this.minuteOfDay),
        });
        openerSpeech = opener.bubbles.join(' ');
        starter.lastSpokeAt = Date.now();
        starter.memory.addMemory({
          kind: 'event',
          summary: opener.memorySummary,
          importance: 4,
        });
        await this.emitResidentPhoneBubbles({
          thread,
          resident: starter,
          bubbles: opener.bubbles,
          targetAccountIds,
          emitted,
          rollingTurns,
        });
      } finally {
        starter.actionPose = null;
        this.hooks.onPhoneTyping?.(
          {
            threadId: thread.id,
            residentId: starter.profile.id,
            residentName: starter.profile.nickname,
            typing: false,
          },
          targetAccountIds,
        );
        this.hooks.onResidentsDirty();
      }

      // Step 2: 0-2 other group residents chime in once (strictly bounded, yields immediately if a player joins)
      const otherResidents = availableResidents.filter((r) => r.profile.id !== starter.profile.id);
      const desiredReplies =
        options?.replyCount !== undefined
          ? Math.max(0, Math.min(2, options.replyCount))
          : Math.floor(Math.random() * 3);
      const responders = otherResidents
        .sort(() => Math.random() - 0.5)
        .slice(0, Math.min(desiredReplies, otherResidents.length));

      for (const responder of responders) {
        if (this.pendingPhoneTriggers.has(thread.id)) break;
        if (!options?.force && this.isDormant(Date.now())) break;

        this.beginPhoneTyping(thread.id, responder, targetAccountIds);
        try {
          await this.sleepPhoneTypingJitter(0.8, 0.8);
          const turnNow = Date.now();
          const lastSpeaker = rollingTurns[rollingTurns.length - 1]?.speaker ?? starter.profile.nickname;
          const lastText = rollingTurns[rollingTurns.length - 1]?.text ?? openerSpeech;
          const rel = responder.memory.getRelationship(starter.profile.id, starter.profile.nickname);
          const decision = await this.llm.generateDialogue({
            resident: responder.profile,
            retentionDays: responder.memory.retentionDays,
            speakerName: lastSpeaker,
            speakerIsHuman: false,
            utterance: lastText,
            clockText: formatTownClock(this.getClockState(turnNow)),
            areaName: responder.areaName,
            activityLabel: responder.activityLabel,
            relationship: rel,
            memories: responder.memory.retrieve(lastText, starter.profile.id, 4, turnNow),
            askedBeyondRetention: false,
            recentTurns: rollingTurns.slice(-6),
            lifeState: responder.memory.getLifeState(turnNow, this.day, this.minuteOfDay),
            allowWebSearch: false,
            phoneContext: {
              threadTitle: thread.title,
              isGroup: true,
              groupMemberNames: memberNames,
              urlReading: null,
            },
          });
          responder.lastSpokeAt = Date.now();
          responder.memory.addMemory({
            kind: 'conversation',
            summary: `在「${thread.title}」群里接了${lastSpeaker}的话：${decision.speech.slice(0, 64)}`,
            partnerId: starter.profile.id,
            partnerName: starter.profile.nickname,
            importance: 4,
          });
          const replyBubbles =
            decision.bubbles && decision.bubbles.length > 0 ? decision.bubbles : [decision.speech];
          await this.emitResidentPhoneBubbles({
            thread,
            resident: responder,
            bubbles: replyBubbles.slice(0, 2),
            targetAccountIds,
            emitted,
            rollingTurns,
          });
        } finally {
          this.clearPhoneTyping(thread.id, responder, targetAccountIds);
        }
      }

      return emitted;
    } finally {
      this.finishPhoneThreadDispatch(thread);
    }
  },
};
