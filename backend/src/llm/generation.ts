/** ResidentLlmClient — high-level generation calls (dialogue, idle decisions, summaries, proactive messages, street notes). */
import type { ResidentLlmClient } from '../llmClient.js';
import { getRomanceLabel, speaksSichuanDialect, type ResidentProfile } from '@aitown/shared';
import type { MemoryEntry, ResidentLifeState, SocialRelationship } from '../residentMemory.js';
import {
  type LlmTier,
  type LlmLane,
  type LlmCallMetrics,
  type DialogueDecision,
  type DialoguePromptParams,
  parseProactiveBubblesResult,
  type IdleDecision,
  type NearbyListener,
  type NearbyRelevanceVerdict,
  parseMicroActions,
  formatLifeStateBlock,
} from './helpers.js';

export const generationMethods = {
  /**
   * Batch relevance screening for nearby 12m loud speech (always uses `routine` flash model in `human` lane for fast turn-around).
   */
  async judgeNearbyRelevance(this: ResidentLlmClient, params: {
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
    const systemPrompt = `${this.getTownStaticPrefix()}\n\n你是成都烟火社区的街坊群像裁判。请基于每位听众的真实视野、状态与关系，快速判断大声说话跟谁有关。严格只返回一个合法 JSON。`;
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
  },

  /**
   * Single-turn dialogue helper (used for NPC-to-NPC chatter & simple turns without ReAct loop).
   */
  async generateDialogue(
    this: ResidentLlmClient,
    params: Omit<DialoguePromptParams, 'allowWalkObserve'> & {
      speakerIsHuman: boolean;
      signal?: AbortSignal;
    },
  ): Promise<DialogueDecision> {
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
  },

  /**
   * Autonomous / salience-driven idle decision (`routine` flash model, `background` lane).
   */
  async generateIdleDecision(this: ResidentLlmClient, params: {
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
  },

  /**
   * Async lazy refresh of a resident's ~200-char own life-arc summary (`routine` flash model, `background` lane).
   */
  async refreshLifeSummary(this: ResidentLlmClient, params: {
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

    const { json } = await this.residentChatJson({
      resident: params.resident,
      retentionDays: params.retentionDays,
      userPrompt,
      tier: 'routine',
      priority: 1,
      triggerKind: 'life_summary_refresh',
      temperature: 0.4,
    });
    const summary = typeof json?.summary === 'string' ? json.summary.trim().slice(0, 240) : '';
    return summary || null;
  },

  /**
   * Proactive group opener (`routine` flash model, `background` lane).
   */
  async generateProactiveGroupOpener(this: ResidentLlmClient, params: {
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

    const { json } = await this.residentChatJson({
      resident: params.resident,
      retentionDays: params.retentionDays,
      userPrompt,
      tier: 'routine',
      priority: 2,
      triggerKind: 'proactive_group_opener',
    });
    const parsed = parseProactiveBubblesResult(
      json,
      `在群「${params.threadTitle}」聊了${params.topicCategory}`,
    );
    if (parsed) return parsed;

    const fb = params.fallbackBubbles.slice(0, 2);
    if (params.mentionPlayerName && fb.length > 0) {
      fb[0] = `@${params.mentionPlayerName} ${fb[0]}`;
    }
    return {
      bubbles: fb.length > 0 ? fb : ['群里有人在没？忙啥呢都在'],
      memorySummary: `在群「${params.threadTitle}」聊了${params.topicCategory}`,
    };
  },

  /**
   * Proactive 1v1 romance DM to a human player (`chat` dialogue model, `background` lane).
   */
  async generateProactiveRomanceDm(this: ResidentLlmClient, params: {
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

    const { json } = await this.residentChatJson({
      resident: params.resident,
      retentionDays: params.retentionDays,
      userPrompt,
      tier: 'chat',
      priority: 4,
      triggerKind: `proactive_romance_${params.kind}`,
    });
    const parsed = parseProactiveBubblesResult(
      json,
      params.kind === 'jealous'
        ? `吃醋给${params.targetName}发消息质问`
        : `主动给${params.targetName}发微信聊天`,
    );
    if (parsed) return parsed;

    const fallbackBubbles =
      params.kind === 'jealous'
        ? [
            `听说你最近挺忙的嘛，${params.jealousReason ? params.jealousReason.slice(0, 24) : '行程排得挺满啊'}`,
            '那行，你先忙你的，我不打扰咯🙃',
          ]
        : params.relationship.romanceCommitted
          ? ['忙完了没呀，我这会儿刚歇口气', '晚上要不要一起去老成都火锅吃一顿？']
          : ['刚刷手机突然想到你，你这会儿忙不忙？', '要是有空，晚点一起去附近逛逛或者看场电影呗'];

    return {
      bubbles: fallbackBubbles,
      memorySummary:
        params.kind === 'jealous'
          ? `吃醋给${params.targetName}发消息质问`
          : `主动给${params.targetName}发微信聊天`,
    };
  },

  /**
   * Street Note authoring (`routine` flash model, `background` lane; shares exact town+resident prefix!).
   */
  async generateStreetNote(this: ResidentLlmClient, params: {
    resident: ResidentProfile;
    retentionDays?: number;
    clockText: string;
    landmarkName: string | null;
    eventSummary?: string;
    persona?: { role: string; topic: string };
  }): Promise<{ title: string; body: string; tags: string[] } | null> {
    const task = params.persona
      ? [
          `【街坊笔记发帖】你是成都烟火社区里的${params.persona.role}，发一篇关于「${params.persona.topic}」的图文笔记。`,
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
    return { title, body, tags: tags.length > 0 ? tags : ['街坊日常'] };
  },

  /**
   * Street Note comment (`routine` flash model, `background` lane; shares exact town+resident prefix!).
   */
  async generateStreetNoteComment(this: ResidentLlmClient, params: {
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
  },
};
