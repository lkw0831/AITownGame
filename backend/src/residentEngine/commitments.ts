/** ResidentEngine — Promises made in dialogue ("meet you at X in 3 minutes") and their life effects. */
import type { ResidentEngine } from '../residentEngine.js';
import { findBuildingFloorAtPoint, resolveResidentLandmark, type Landmark } from '@aitown/shared';
import { buildResolvedFeedPost } from '../lifeDirector.js';
import { extractSpeechDelayMinutes, type DialogueDecision } from '../llmClient.js';
import {
  type PendingCommitment,
  type ResidentRuntime,
  HURRY_DISTANCE_PX,
  FOLLOW_RE,
  STOP_FOLLOW_RE,
} from './helpers.js';

export const commitmentsMethods = {
  resolvePositionLandmark(
    this: ResidentEngine,
    pos: { x: number; y: number; floor: number } | null | undefined,
  ): Landmark | null {
    if (!pos) return null;
    const bldg = findBuildingFloorAtPoint(pos.x, pos.y, this.map);
    if (bldg) {
      const sameFloor = this.map.landmarks.filter(
        (l) => l.buildingId === bldg.buildingId && l.floor === pos.floor,
      );
      const pool =
        sameFloor.length > 0
          ? sameFloor
          : this.map.landmarks.filter((l) => l.buildingId === bldg.buildingId);
      if (pool.length > 0) {
        return pool.reduce((best, cur) =>
          Math.hypot(cur.x - pos.x, cur.y - pos.y) < Math.hypot(best.x - pos.x, best.y - pos.y)
            ? cur
            : best,
        );
      }
    }
    const floorLandmarks = this.map.landmarks.filter((l) => l.floor === pos.floor);
    if (floorLandmarks.length === 0) return null;
    return floorLandmarks.reduce((best, cur) =>
      Math.hypot(cur.x - pos.x, cur.y - pos.y) < Math.hypot(best.x - pos.x, best.y - pos.y)
        ? cur
        : best,
    );
  },

  resolveCommitmentDestination(this: ResidentEngine, params: {
    commitPlace: string | null;
    strongHumanRequest: boolean;
    withinActiveHours: boolean;
    fullSpeech: string;
    utterance: string;
    recentTurns: Array<{ speaker: string; text: string }>;
    speakerPos: { x: number; y: number; floor: number } | null;
    speakerLandmark: Landmark | null;
  }):
    | {
        kind: 'landmark';
        landmark: Landmark;
        source: 'llm' | 'speech_fallback' | 'strong_request';
      }
    | {
        kind: 'player';
        point: { x: number; y: number; floor: number };
        fallbackLandmark: Landmark | null;
        source: 'llm' | 'speech_fallback' | 'strong_request';
      }
    | {
        kind: 'nearby_move';
        run: boolean;
        source: 'llm' | 'speech_fallback' | 'strong_request';
      }
    | null {
    const RELATIVE_PLACE_RE =
      /对方位置|对方那|你那|他那|那边|这边|过来|找你|楼下|楼上|外面|外头|门口|东门|西门|南门|北门|出来|见你/;
    const NEARBY_MOVE_RE =
      /附近活动|附近(?:走|跑|逛|转)|跑[几两]步|走[几两]步|小跑|慢跑|转一圈|活动一下|动一[下动]/;
    const COME_TO_PLAYER_RE =
      /出来|下来|上来|过来|来找我|找我|在外面|在外头|在门口|在楼下|在楼上|见一面|出来一下|下来一下/;

    // 1. Explicit structured commitPlace from LLM
    if (params.commitPlace) {
      if (NEARBY_MOVE_RE.test(params.commitPlace)) {
        return {
          kind: 'nearby_move',
          run: /跑/.test(`${params.commitPlace} ${params.utterance}`),
          source: 'llm',
        };
      }
      if (RELATIVE_PLACE_RE.test(params.commitPlace)) {
        if (params.speakerPos) {
          return {
            kind: 'player',
            point: params.speakerPos,
            fallbackLandmark: params.speakerLandmark,
            source: 'llm',
          };
        }
        if (params.speakerLandmark) {
          return { kind: 'landmark', landmark: params.speakerLandmark, source: 'llm' };
        }
      }
      const direct = resolveResidentLandmark(params.commitPlace, this.map);
      if (direct) {
        // LLM 在微信里常顺手抄写 speakerLocationName；只要玩家话里没点具体地标且该地标就在玩家附近，就走向玩家真实坐标
        const utteranceLandmark = resolveResidentLandmark(params.utterance, this.map);
        const nearPlayer =
          params.speakerPos !== null &&
          direct.floor === params.speakerPos.floor &&
          Math.hypot(direct.x - params.speakerPos.x, direct.y - params.speakerPos.y) <=
            35 * this.pxPerMeter();
        if (
          params.speakerPos &&
          !utteranceLandmark &&
          (nearPlayer || params.speakerLandmark?.id === direct.id)
        ) {
          return {
            kind: 'player',
            point: params.speakerPos,
            fallbackLandmark: direct,
            source: 'llm',
          };
        }
        return { kind: 'landmark', landmark: direct, source: 'llm' };
      }
    }

    // 2. Strong human insistence (during 07:00-23:00) or deterministic verbal-promise safety net
    const speech = params.fullSpeech;
    const forcedByStrong = Boolean(params.strongHumanRequest && params.withinActiveHours);
    if (!forcedByStrong) {
      const REFUSAL_RE =
        /(?<!哪能|怎能|怎么会|不可能|不会)(?:不去|不去了|不出来|不过去|不下来|不跑)|去不了|来不了|出不来|没空|走不开|改天|下次|明天再|算了|太远了|懒得去|懒得动|待会再说|再说吧|太晚了|都睡了|不方便出去/;
      if (REFUSAL_RE.test(speech)) return null;

      const SELF_DEPART_RE =
        /(?:马上|立刻|现在|这哈|这就|待会|一会儿|等下|等哈|等我|忙完|弄完|理完|理到一半|收拾|甩了|喝完|做完).{0,16}(?:就?绕?过去|就?绕?过来|就?出来|就?出去|就?下来|就?上去|就?来|就?去|出发|动身|下楼|上楼|跑[几两]步|走[几两]步)|(?:行吧|好吧|好的|行|成|可以|没问题)[，,、\s]*(?:我)?(?:这就|马上|现在|待会|一会儿|等下|(?:\d{1,2}|[一二两三四五六七八九十])\s*分钟)?[，,、\s]*(?:我)?(?:从.{1,10})?(?:绕?过去|绕?过来|出来|出去|下楼|上楼|下来|上去|跑[几两]步|走[几两]步|来找你|去)|来了来了|这就来|这就去|这就出来|马上来|马上到|马上过去|马上出来|马上下来|甩了就过去|哪能不去|已经出门|出门了|走了走了|我(?:这就|这哈|现在|待会|一会儿|马上|等下|先)(?:从.{1,10})?(?:绕?过去|绕?过来|出来|出去|下楼|上楼|下来|上去|去那|来找你|找你)|我(?:从.{1,10})?(?:绕过去|绕过来|过去找你|过来找你|来找你)|(?:\d{1,2}|[一二两三四五六七八九十])\s*分钟.{0,14}(?:出发|绕?过去|绕?过来|出来|出去|下来|下楼|上去|上楼|到|去|来)/;
      // 玩家明确喊「过来/找我」且街坊自称「到了/在找你」时，若实际隔墙或未到跟前，仍补发走向玩家坐标
      const claimedArrivedForPlayer =
        params.speakerPos !== null &&
        COME_TO_PLAYER_RE.test(params.utterance) &&
        /到了|刚拐进|在门口|在路上|找过去|找你/.test(speech);
      if (!SELF_DEPART_RE.test(speech) && !claimedArrivedForPlayer) return null;
    }

    const source: 'speech_fallback' | 'strong_request' = forcedByStrong
      ? 'strong_request'
      : 'speech_fallback';
    const fromUtterance = resolveResidentLandmark(params.utterance, this.map);
    if (NEARBY_MOVE_RE.test(params.utterance) && !fromUtterance) {
      return {
        kind: 'nearby_move',
        run: /跑/.test(`${params.utterance} ${speech}`),
        source,
      };
    }
    const utteranceNearPlayer =
      !fromUtterance ||
      (params.speakerPos !== null &&
        fromUtterance.floor === params.speakerPos.floor &&
        Math.hypot(fromUtterance.x - params.speakerPos.x, fromUtterance.y - params.speakerPos.y) <=
          30 * this.pxPerMeter());
    if (params.speakerPos && COME_TO_PLAYER_RE.test(params.utterance) && utteranceNearPlayer) {
      return {
        kind: 'player',
        point: params.speakerPos,
        fallbackLandmark: params.speakerLandmark,
        source,
      };
    }
    if (fromUtterance) return { kind: 'landmark', landmark: fromUtterance, source };

    if (
      params.speakerPos &&
      /来找你|找你|绕过去|绕过来|出来|下楼|下来/.test(speech)
    ) {
      return {
        kind: 'player',
        point: params.speakerPos,
        fallbackLandmark: params.speakerLandmark,
        source,
      };
    }

    const fromSpeech = resolveResidentLandmark(speech, this.map);
    if (fromSpeech) return { kind: 'landmark', landmark: fromSpeech, source };

    for (let i = params.recentTurns.length - 1; i >= 0; i--) {
      const fromTurn = resolveResidentLandmark(params.recentTurns[i].text, this.map);
      if (fromTurn) return { kind: 'landmark', landmark: fromTurn, source };
    }
    if (params.speakerPos) {
      return {
        kind: 'player',
        point: params.speakerPos,
        fallbackLandmark: params.speakerLandmark,
        source,
      };
    }
    if (params.speakerLandmark) {
      return { kind: 'landmark', landmark: params.speakerLandmark, source };
    }
    return null;
  },

  executeCommitmentDeparture(
    this: ResidentEngine,
    r: ResidentRuntime,
    commitment: PendingCommitment,
    nowMs: number,
  ): void {
    r.talkingToName = null;
    r.talkingUntil = 0;
    r.actionPose = null;
    r.commitmentUntilMs = Math.max(r.commitmentUntilMs, nowMs + commitment.stayMinutes * 60_000);

    if (commitment.kind === 'nearby_move') {
      console.info(
        `[resident:commit] ${r.profile.nickname} nearby move (${commitment.activityLabel}${commitment.urgent ? ', running' : ''})`,
      );
      this.planResidentNearbyMove(r, commitment.activityLabel, Boolean(commitment.urgent));
      return;
    }

    if (commitment.kind === 'player') {
      const livePos = commitment.targetAccountId
        ? this.hooks.getPlayerPosition?.(commitment.targetAccountId)
        : null;
      const pt = livePos ?? commitment.fallbackPoint;
      if (pt) {
        const nearLm = this.resolvePositionLandmark(pt);
        r.hurrying = Boolean(
          commitment.urgent || Math.hypot(pt.x - r.x, pt.y - r.y) > HURRY_DISTANCE_PX,
        );
        console.info(
          `[resident:commit] ${r.profile.nickname} departing -> ${commitment.partnerName} (${Math.round(pt.x)},${Math.round(pt.y)} ${pt.floor}F${r.hurrying ? ', hurrying' : ''})`,
        );
        if (r.activeWalk) {
          this.cancelActiveWalk(r, '');
        }
        r.summonedOutdoorsUntilMs = Math.max(
          r.summonedOutdoorsUntilMs,
          nowMs + commitment.stayMinutes * 60_000,
        );
        const moved = this.planResidentToPoint(
          r,
          pt,
          nearLm?.name ?? commitment.landmarkName,
          commitment.activityLabel,
          commitment.landmarkId,
        );
        if (moved && commitment.targetAccountId) {
          r.activeWalk = {
            kind: 'player',
            targetId: commitment.targetAccountId,
            targetName: commitment.partnerName,
            floor: pt.floor,
            destX: r.destX,
            destY: r.destY,
            lastRepathAt: nowMs,
            awaitingPromise: false,
            stopLossM: 0,
          };
        }
        return;
      }
      if (!commitment.landmarkId) return;
    }

    if (!commitment.landmarkId) return;
    const endTotal = this.day * 1440 + this.minuteOfDay + commitment.stayMinutes;
    r.memory.updateLifeState(
      {
        overrideLandmarkId: commitment.landmarkId,
        overrideActivity: commitment.activityLabel,
        overrideUntilDay: Math.floor(endTotal / 1440),
        overrideUntilMinute: endTotal % 1440,
      },
      nowMs,
    );
    r.currentScheduleKey = `override_${commitment.landmarkId}_${commitment.activityLabel}`;
    const destLm = this.map.landmarks.find((l) => l.id === commitment.landmarkId);
    r.hurrying = Boolean(
      commitment.urgent ||
        (destLm && Math.hypot(destLm.x - r.x, destLm.y - r.y) > HURRY_DISTANCE_PX),
    );
    console.info(
      `[resident:commit] ${r.profile.nickname} departing -> ${commitment.landmarkName} (${commitment.activityLabel}${r.hurrying ? ', hurrying' : ''})`,
    );
    this.planResidentDestination(r, commitment.landmarkId, commitment.activityLabel);
  },

  applyDialogueCommitment(
    this: ResidentEngine,
    r: ResidentRuntime,
    decision: DialogueDecision,
    partnerName: string,
    nowMs: number,
    context?: {
      accountId?: string;
      utterance: string;
      recentTurns: Array<{ speaker: string; text: string }>;
      speakerPos?: { x: number; y: number; floor: number } | null;
      speakerLandmark: Landmark | null;
    },
  ): boolean {
    // 真人明确要求跟随 / 喊停：优先于任何赴约逻辑（关系不对付的街坊可以拒绝）
    if (context?.accountId) {
      const utterance = context.utterance ?? '';
      const hostile = r.memory.getFamiliarity(context.accountId) === '有点不对付';
      if (STOP_FOLLOW_RE.test(utterance) || decision.stopFollow) {
        r.followAccountId = null;
        this.hooks.onResidentsDirty();
      } else if ((FOLLOW_RE.test(utterance) || decision.followPlayer) && !hostile) {
        this.startFollowing(r, context.accountId, partnerName, nowMs);
        return true;
      }
    }

    const withinActiveHours = this.isActiveCommitmentHours();
    if (!withinActiveHours && !decision.commitPlace) {
      return false;
    }
    const fullSpeech =
      decision.bubbles && decision.bubbles.length > 0
        ? decision.bubbles.join(' ')
        : decision.speech;
    let resolved = this.resolveCommitmentDestination({
      commitPlace: decision.commitPlace ?? null,
      strongHumanRequest: Boolean(decision.strongHumanRequest),
      withinActiveHours,
      fullSpeech,
      utterance: context?.utterance ?? '',
      recentTurns: context?.recentTurns ?? [],
      speakerPos: context?.speakerPos ?? null,
      speakerLandmark: context?.speakerLandmark ?? null,
    });
    if (!resolved) return false;

    if (resolved.kind === 'landmark') {
      const lm = resolved.landmark;
      if (r.floor === lm.floor && Math.hypot(r.x - lm.x, r.y - lm.y) <= 120) {
        return false;
      }
    } else if (resolved.kind === 'player') {
      const pt = resolved.point;
      if (
        r.floor === pt.floor &&
        Math.hypot(r.x - pt.x, r.y - pt.y) <= 120 &&
        !this.isBuildingBetween(r.x, r.y, pt.x, pt.y)
      ) {
        if (/跑|走|动|转/.test(context?.utterance ?? '')) {
          resolved = {
            kind: 'nearby_move',
            run: /跑/.test(context?.utterance ?? ''),
            source: resolved.source,
          };
        } else {
          return false;
        }
      }
    }

    let delayMin = Math.max(0, Math.min(10, Math.round(decision.commitDelayMinutes ?? 0)));
    if (delayMin === 0) {
      const spokenMin = extractSpeechDelayMinutes(fullSpeech);
      if (spokenMin > 0) {
        delayMin = spokenMin;
      } else if (
        resolved.source === 'speech_fallback' &&
        /忙完|弄完|理到一半|理完|甩了就|喝完|收拾|待会|一会儿|等下|等哈/.test(fullSpeech) &&
        !/这哈就|现在就|立刻/.test(fullSpeech)
      ) {
        delayMin = 1;
      }
    }

    const defaultLabel =
      resolved.kind === 'landmark'
        ? `去${resolved.landmark.name}`
        : resolved.kind === 'nearby_move'
          ? resolved.run
            ? '附近慢跑几步'
            : '附近走动一下'
          : `去找${partnerName}`;
    const activityLabel = (decision.commitActivity?.trim() || defaultLabel).slice(0, 14);
    const commitment: PendingCommitment =
      resolved.kind === 'landmark'
        ? {
            kind: 'landmark',
            landmarkId: resolved.landmark.id,
            landmarkName: resolved.landmark.name,
            activityLabel,
            departAtMs: nowMs + delayMin * 60_000,
            stayMinutes: 30,
            partnerName,
            urgent: Boolean(decision.strongHumanRequest),
          }
        : resolved.kind === 'nearby_move'
          ? {
              kind: 'nearby_move',
              landmarkId: null,
              landmarkName: r.areaName,
              activityLabel,
              departAtMs: nowMs + delayMin * 60_000,
              stayMinutes: 2,
              partnerName,
              urgent: resolved.run,
            }
          : {
              kind: 'player',
              landmarkId: resolved.fallbackLandmark?.id ?? null,
              landmarkName: resolved.fallbackLandmark?.name ?? `${partnerName}那儿`,
              targetAccountId: context?.accountId,
              fallbackPoint: resolved.point,
              activityLabel,
              departAtMs: nowMs + delayMin * 60_000,
              stayMinutes: 15,
              partnerName,
              urgent: Boolean(decision.strongHumanRequest),
            };

    if (delayMin <= 0) {
      r.pendingCommitment = null;
      this.executeCommitmentDeparture(r, commitment, nowMs);
    } else {
      r.pendingCommitment = commitment;
      r.commitmentUntilMs = commitment.departAtMs + commitment.stayMinutes * 60_000;
      r.activityLabel = `${delayMin}分钟后出发`.slice(0, 14);
      this.hooks.onResidentsDirty();
      console.info(
        `[resident:commit] ${r.profile.nickname} scheduled -> ${commitment.landmarkName} (${commitment.kind}) in ${delayMin}m (${resolved.source})`,
      );
    }
    return true;
  },

  applyDialogueLifeEffect(
    this: ResidentEngine,
    r: ResidentRuntime,
    decision: DialogueDecision,
    nowMs: number,
    helperName?: string,
  ): void {
    if (!decision.moodShift && !decision.resolveObsession) return;
    if (decision.resolveObsession) {
      const prevLife = r.memory.getLifeState(nowMs, this.day, this.minuteOfDay);
      const hadObsession = Boolean(prevLife.obsession);
      const prevLandmark = prevLife.overrideLandmarkId;
      r.memory.updateLifeState(
        {
          mood: decision.moodShift ?? 'happy',
          moodUntilMs: nowMs + 90 * 60_000,
          obsession: null,
          obsessionKey: null,
          obsessionImportance: 0,
          obsessionUntilMs: 0,
          overrideLandmarkId: null,
          overrideActivity: null,
          overrideUntilDay: 0,
          overrideUntilMinute: 0,
        },
        nowMs,
      );
      r.currentScheduleKey = '';
      if (hadObsession && helperName) {
        this.publishFeedPost(
          buildResolvedFeedPost(
            r.profile.id,
            r.profile.nickname,
            helperName,
            r.areaName,
            prevLandmark,
          ),
        );
      }
      return;
    }
    if (decision.moodShift) {
      r.memory.updateLifeState(
        {
          mood: decision.moodShift,
          moodUntilMs: decision.moodShift === 'calm' ? 0 : nowMs + 90 * 60_000,
        },
        nowMs,
      );
    }
  },
};
