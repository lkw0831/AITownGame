/** ResidentEngine — Perception: what residents see and hear, and how actions are described to the LLM. */
import type { ResidentEngine } from '../residentEngine.js';
import { formatTownClock } from '@aitown/shared';
import type { PerceptionFrame } from '../agentPerception.js';
import {
  VISION_MAX_PEOPLE,
  scanSightings,
  whyCannotSee,
  type HiddenReason,
  type SightObserver,
  type SightTarget,
  type Sighting,
  type VisionAction,
} from '../residentVision.js';
import type { ResidentRuntime } from './helpers.js';

export const perceptionMethods = {
  /** 把楼体 footprint 换算到米空间，作为视线遮挡物（只算楼体） */
  rebuildVisionBlockers(this: ResidentEngine): void {
    this.visionBlockers = this.map.buildings
      .filter((b) => (b.basePolygon?.length ?? 0) >= 3)
      .map((b) => b.basePolygon!.map((p) => this.toMeters(p.x, p.y)));
  },

  describeResidentAction(this: ResidentEngine, r: ResidentRuntime): VisionAction {
    if (r.talkingToName) return '正在跟人说话';
    if (r.actionPose === 'phone') return '打电话';
    if (r.actionPose === 'think') return '托腮思考';
    if (r.seatSlotId) return '坐着';
    if (r.moving) return r.hurrying ? '奔跑' : '走路';
    return '站着';
  },

  /** 真人没有移动标记，用两次 1Hz 扫描之间的位移推断走/跑（只在扫描时更新采样） */
  describePlayerAction(
    this: ResidentEngine,
    accountId: string,
    pos: { u: number; w: number; seatSlotId?: string | null },
    now: number,
    updateSample: boolean,
  ): VisionAction {
    const prev = this.playerMoveSamples.get(accountId);
    if (updateSample) this.playerMoveSamples.set(accountId, { u: pos.u, w: pos.w, at: now });
    if (pos.seatSlotId) return '坐着';
    if (!prev) return '站着';
    const dt = (now - prev.at) / 1000;
    if (dt <= 0 || dt > 3) return '站着';
    const speed = Math.hypot(pos.u - prev.u, pos.w - prev.w) / dt;
    if (speed > 2.6) return '奔跑';
    if (speed > 0.4) return '走路';
    return '站着';
  },

  sightObserver(this: ResidentEngine, r: ResidentRuntime): SightObserver {
    const at = this.toMeters(r.x, r.y);
    return {
      u: at.u,
      w: at.w,
      floor: r.floor,
      yawRad: r.yawRad,
      distracted: r.actionPose === 'phone' || r.actionPose === 'think',
    };
  },

  /** 视野里的候选对象：同楼层、在户外的其它街坊与在线真人 */
  collectSightTargets(this: ResidentEngine, r: ResidentRuntime, now: number, updateSamples: boolean): SightTarget[] {
    const targets: SightTarget[] = [];
    for (const other of this.residents.values()) {
      if (other === r || other.floor !== r.floor) continue;
      if (this.isHiddenIndoors(other, now)) continue;
      const at = this.toMeters(other.x, other.y);
      targets.push({
        id: other.profile.id,
        name: other.profile.nickname,
        kind: 'resident',
        u: at.u,
        w: at.w,
        floor: other.floor,
        yawRad: other.yawRad,
        action: this.describeResidentAction(other),
      });
    }
    if (this.hooks.getPlayerPosition) {
      for (const p of this.onlinePlayers) {
        const pos = this.hooks.getPlayerPosition(p.accountId);
        if (!pos?.online || pos.floor !== r.floor) continue;
        const at = this.toMeters(pos.x, pos.y);
        targets.push({
          id: p.accountId,
          name: p.displayName,
          kind: 'player',
          u: at.u,
          w: at.w,
          floor: pos.floor,
          yawRad: pos.yawRad ?? 0,
          action: this.describePlayerAction(
            p.accountId,
            { ...at, seatSlotId: pos.seatSlotId },
            now,
            updateSamples,
          ),
        });
      }
    }
    return targets;
  },

  /** 街坊此刻看得见的人（实时计算，不依赖 1Hz 缓存） */
  scanSightingsFor(this: ResidentEngine, r: ResidentRuntime, now: number, updateSamples = false): Sighting[] {
    return scanSightings(
      this.sightObserver(r),
      this.collectSightTargets(r, now, updateSamples),
      this.visionBlockers,
    );
  },

  /** 统一感知帧（ADR 0019）：当面对话、手机微聊、12m 旁听筛选、自主唤醒与 F9 透视共用同一份事实源 */
  buildPerceptionFrame(
    this: ResidentEngine,
    r: ResidentRuntime,
    opts: {
      now: number;
      triggerSummary: string;
      speaker?: { accountId: string; displayName: string; x: number; y: number; floor: number } | null;
      freshVision?: boolean;
    },
  ): PerceptionFrame {
    const sightingsRaw = opts.freshVision
      ? this.scanSightingsFor(r, opts.now)
      : r.sightings;
    const sightings = opts.speaker
      ? sightingsRaw.filter((s) => !(s.kind === 'player' && s.id === opts.speaker!.accountId))
      : sightingsRaw;
    const speakerVisibility = opts.speaker
      ? this.speakerVisibility(r, opts.speaker)
      : undefined;
    const lifeState = r.memory.getLifeState(opts.now, this.day, this.minuteOfDay);
    const followPlayerName = r.followAccountId
      ? this.onlinePlayers.find((p) => p.accountId === r.followAccountId)?.displayName ?? null
      : null;
    const pendingCommitmentDesc = r.pendingCommitment
      ? `${r.pendingCommitment.landmarkName}(${r.pendingCommitment.activityLabel})`
      : null;
    const cutoff = opts.now - 90_000;
    const auditoryEvents = r.recentAuditory
      .filter((a) => a.at >= cutoff)
      .slice(-3)
      .map((a) => a.text);

    return {
      clockText: formatTownClock(this.getClockState(opts.now)),
      areaName: r.areaName,
      floor: r.floor,
      activityLabel: r.activityLabel,
      moving: r.moving,
      seatSlotId: r.seatSlotId,
      actionPose: r.actionPose,
      lifeState,
      followingPlayerName: followPlayerName,
      pendingCommitmentDesc,
      sightings: sightings.slice(0, VISION_MAX_PEOPLE),
      speakerVisibility,
      auditoryEvents,
      lastActions: r.lastActions.slice(-3),
      triggerSummary: opts.triggerSummary,
    };
  },

  pushLastAction(this: ResidentEngine, r: ResidentRuntime, text: string): void {
    const clean = text.trim().slice(0, 48);
    if (!clean) return;
    r.lastActions = [...r.lastActions.slice(-4), clean];
  },

  recordAuditory(this: ResidentEngine, r: ResidentRuntime, text: string, now = Date.now()): void {
    const clean = text.trim().slice(0, 64);
    if (!clean) return;
    r.recentAuditory = [...r.recentAuditory.filter((a) => now - a.at <= 90_000).slice(-3), { text: clean, at: now }];
  },

  /** 说话人（真人）在这位街坊眼里看不看得见；看不见时给出原因 */
  speakerVisibility(
    this: ResidentEngine,
    r: ResidentRuntime,
    speaker: { accountId: string; displayName: string; x: number; y: number; floor: number },
  ): { visible: boolean; reason: HiddenReason | null; distanceM: number } {
    const observer = this.sightObserver(r);
    const at = this.toMeters(speaker.x, speaker.y);
    const target: SightTarget = {
      id: speaker.accountId,
      name: speaker.displayName,
      kind: 'player',
      u: at.u,
      w: at.w,
      floor: speaker.floor,
      yawRad: 0,
      action: '站着',
    };
    const reason = whyCannotSee(observer, target, this.visionBlockers);
    return {
      visible: reason === null,
      reason,
      distanceM: Math.hypot(at.u - observer.u, at.w - observer.w),
    };
  },
};
