/** ResidentLlmClient — prompt assembly (town/resident static prefixes, dialogue prompts, fallbacks). */
import type { ResidentLlmClient } from '../llmClient.js';
import {
  ARCADE_VENUES,
  formatTownDateYMD,
  formatTownLocationDirectory,
  speaksSichuanDialect,
  type ResidentProfile,
} from '@aitown/shared';
import type { ResidentLifeState } from '../residentMemory.js';
import {
  type PhoneDialogueContext,
  type DialogueDecision,
  type DialoguePromptParams,
  TOWN_CONSTITUTION_STATIC,
  formatRomanceDynamicBlock,
  formatLifeStateBlock,
  formatVisionBlock,
} from './helpers.js';

export const promptsMethods = {
  formatCinemaBlock(this: ResidentLlmClient): string {
    const movies = this.getCinemaMovies?.() ?? [];
    if (movies.length === 0) return '';
    const list = movies
      .map((m) => `《${m.title}》${m.score ? `（${m.score}分）` : ''}`)
      .join('、');
    return `【太平洋电影院门口大屏热映】：${list}`;
  },

  /**
   * Section ①: 100% byte-identical town-wide static prefix shared across all 20 residents.
   * Placed first in system prompt so upstream prefix cache hits across different NPCs.
   */
  getTownStaticPrefix(this: ResidentLlmClient): string {
    const map = this.getTownMap?.();
    const openVenuesCount = ARCADE_VENUES.filter((v) => v.available).length;
    const mapKey = map
      ? `${map.meta.townName}|${map.meta.version}|${map.landmarks.length}|${map.buildings.length}|${openVenuesCount}`
      : 'no-map';
    if (this.cachedTownPrefixKey === mapKey && this.cachedTownPrefix) {
      return this.cachedTownPrefix;
    }
    const mapDirectory = map ? formatTownLocationDirectory(map) : '';
    this.cachedTownPrefix = [mapDirectory, TOWN_CONSTITUTION_STATIC].filter(Boolean).join('\n\n');
    this.cachedTownPrefixKey = mapKey;
    return this.cachedTownPrefix;
  },

  /**
   * Section ②: Per-resident static profile (immutable across turns).
   */
  getResidentStaticProfile(this: ResidentLlmClient, resident: ResidentProfile, retentionDays: number): string {
    const cacheKey = `${resident.id}|${retentionDays}`;
    const hit = this.residentProfileCache.get(cacheKey);
    if (hit) return hit;

    const isDialect = speaksSichuanDialect(resident);
    const youngHumorRule =
      resident.ageGroup === 'young'
        ? '你是年轻人，带真实网感与轻幽默自嘲（点到为止、别硬堆梗），保持个人辨识度。'
        : '';
    const languageLine = isDialect
      ? `语言归属：今年 ${resident.age} 岁（50岁及以上），统一说地道自然的四川方言（如“要得、巴适、莫急嘛、搞啥子、摆龙门阵”等，不生硬堆砌）。`
      : `语言归属：今年 ${resident.age} 岁（50岁以下），统一说自然接地气的生活化普通话（不刻意堆川普词）。${youngHumorRule}`;

    const lookupRule =
      resident.cognitive.lookupStyle === 'no_phone'
        ? '你没有手机也不会上网搜资料，严禁调用 phone_search；遇到不懂的大人专业词或时事，直接童言无忌地说听不懂、瞎猜或转移话题。'
        : resident.cognitive.lookupStyle === 'phone_slow'
          ? '遇到不懂的新词、术语或最新时事时，可调用 phone_search 查一下，查到后戴老花镜磕绊照屏念并用接地气土话理解。'
          : '遇到最新实时新闻/天气/利率/热映电影或盲区新词时，可顺手调用 phone_search 查证后按自己的风格自然讲明白。';

    const lines = [
      `【你的街坊身份档案】`,
      `姓名：${resident.name}（街坊常喊「${resident.nickname}」），${resident.age}岁，职业：${resident.occupation}。`,
      `性格底色：${resident.personality}`,
      `说话习惯：${resident.speechStyle}`,
      languageLine,
      `专业精通域：${resident.cognitive.domainExpertise}`,
      `认知盲区：${resident.cognitive.blindSpots}`,
      `查证与工具权限：${lookupRule}`,
      resident.romanceOpen && resident.romancePreference
        ? `单身恋爱观：${resident.romancePreference}`
        : '',
      `记忆保留期限：最近 ${retentionDays} 天（超期未记录的往事如实说记不清）。`,
    ].filter(Boolean);

    const profile = lines.join('\n');
    this.residentProfileCache.set(cacheKey, profile);
    return profile;
  },

  /**
   * Inverted System Prompt = ① Town-Wide Shared Static Prefix + ② Resident Static Profile.
   */
  buildSystemPrompt(this: ResidentLlmClient, resident: ResidentProfile, retentionDays: number): string {
    return `${this.getTownStaticPrefix()}\n\n${this.getResidentStaticProfile(resident, retentionDays)}`;
  },

  /**
   * Build Section ③ (own life summary) + Section ④ (frozen partner & memory block) + Section ⑤ (volatile perception frame).
   */
  buildDialogueUserPrompt(this: ResidentLlmClient, params: DialoguePromptParams): string {
    const memLines =
      params.memories.length > 0
        ? params.memories
            .map(
              (m) =>
                `- [${m.timeAgo}${m.kind === 'gossip' ? '·听街坊说' : ''}] ${m.summary}${m.privateNote ? `（内心记着：${m.privateNote}）` : ''}`,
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

    const todayStr = formatTownDateYMD();
    const isDialect = speaksSichuanDialect(params.resident);
    const hasUrlReading = Boolean(params.phoneContext?.urlReading);
    const canSearch = Boolean(
      !hasUrlReading &&
        params.allowWebSearch &&
        params.resident.cognitive.lookupStyle !== 'no_phone',
    );
    const lifeBlock = formatLifeStateBlock(params.lifeState);
    const romanceBlock = formatRomanceDynamicBlock(
      params.resident,
      params.relationship,
      params.romanceContext,
    );

    let phoneBlock = '';
    if (params.phoneContext) {
      const pc = params.phoneContext;
      const sceneLine = pc.isGroup
        ? `【微信群聊场景】微信群「${pc.threadTitle}」（成员：${(pc.groupMemberNames ?? []).join('、')}）。自然简短接茬，别像机器人总结。`
        : `【微信单聊场景】正在手机上与 ${params.speakerName} 一对一发微信。`;

      let urlBlock = '';
      if (pc.urlReading) {
        urlBlock = pc.urlReading.ok
          ? [
              `【对方发来的网页已打开】网址：${pc.urlReading.finalUrl}`,
              `标题：${pc.urlReading.title}`,
              `正文摘录：\n${pc.urlReading.excerpt}`,
              `请用你的${isDialect ? '四川方言口语' : '生活化普通话'}把要点总结清楚（60~220字，可拆成 2~3 条 bubbles），绝不编造正文没有的内容。`,
            ].join('\n')
          : `【网页打开失败】网址：${pc.urlReading.url}，原因：${pc.urlReading.reason}。老实说打不开，绝不编造内容。`;
      }
      phoneBlock = [sceneLine, urlBlock].filter(Boolean).join('\n');
    }

    const withinActiveHours = params.withinActiveHours ?? true;
    const channelHint = params.phoneContext
      ? `当前通道：手机微信（可填 bubbles 拆 1~3 条短消息；actions 仅在答应赴约时填 walkTo，禁止 stop/turn/gesture/sit）。`
      : `当前通道：当面互动（可按需组合 actions 如 turn/gesture/walkTo/sit，并配合 speech 开口；${params.allowWalkObserve ? '想走过去看某目标可调 walk_and_observe；' : ''}禁止填 bubbles）。`;
    const searchHint = canSearch
      ? `需要查实时外部信息或盲区新词时优先调用 phone_search，否则直接调用 perform_turn 回复。`
      : `请直接调用 perform_turn 完成本轮回应。`;

    // Strictly ordered: ③ Own life summary -> ④ Frozen partner/memories -> ⑤ Volatile Perception Frame
    return [
      params.lifeSummary ? `【你近期的生活主线】\n${params.lifeSummary}` : '',
      `【对话对象与近期记忆】\n对象：${params.speakerName}（${params.speakerLocationName ? `此刻在：${params.speakerLocationName}；` : ''}亲密度 ${params.relationship.affinity}/100，面子值 ${params.relationship.face}/100，人情账：${favorsText}）\n近期记忆：\n${memLines}`,
      romanceBlock,
      `【此刻感知帧】\n现实日期：${todayStr} | 小镇时间：${params.clockText}（${withinActiveHours ? '活动时段' : '深夜休息时段'}） | 你的位置：${params.areaName}（${params.activityLabel}）`,
      this.formatCinemaBlock(),
      lifeBlock,
      params.perceptionFrameText ?? (params.vision ? formatVisionBlock(params.vision, params.speakerName) : ''),
      phoneBlock,
      params.askedBeyondRetention
        ? `提示：对方提到了超过你 ${params.retentionDays} 天记忆期限的往事，如上面未记录请自然说记不清。`
        : '',
      turnsText ? `刚才的几句对话：\n${turnsText}` : '',
      `${params.speakerName} 刚${params.phoneContext ? '在手机里发消息' : '对你说'}：「${params.utterance}」`,
      `${channelHint} ${searchHint}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  },

  buildFallbackDialogueDecision(this: ResidentLlmClient, params: {
    resident: ResidentProfile;
    speakerName: string;
    areaName: string;
    askedBeyondRetention: boolean;
    lifeState?: ResidentLifeState | null;
    phoneContext?: PhoneDialogueContext | null;
  }): DialogueDecision {
    const isDialect = speaksSichuanDialect(params.resident);
    let fallback: string;
    if (params.phoneContext?.urlReading) {
      const ur = params.phoneContext.urlReading;
      fallback = ur.ok
        ? `我点开看了下你发的「${ur.title}」，里头大概讲的是：${ur.excerpt.replace(/\s+/g, ' ').slice(0, 95)}…`
        : `刚点你发的那个链接没刷出来（${ur.reason}），要不你直接把文字发给我看嘛。`;
    } else if (params.askedBeyondRetention) {
      fallback = isDialect
        ? '哎呀，那都隔了好久咯，我这记性有点搞忘了哟。'
        : '哎呀，那都过去好久了，我真有点记不清了。';
    } else if (params.lifeState?.obsession) {
      fallback = `哎，别提了，${params.lifeState.obsession.slice(0, 38)}…`;
    } else {
      fallback =
        params.resident.fallbackLines[
          Math.floor(Math.random() * params.resident.fallbackLines.length)
        ];
    }
    return {
      speech: fallback,
      bubbles: params.phoneContext ? [fallback] : undefined,
      actions: [],
      privateNote: null,
      memorySummary: `在${params.areaName}和${params.speakerName}打了个照面`,
      importance: 3,
      affinityDelta: 1,
      faceDelta: 0,
      addFavor: null,
      endConversation: false,
      moodShift: null,
      resolveObsession: false,
    };
  },
};
